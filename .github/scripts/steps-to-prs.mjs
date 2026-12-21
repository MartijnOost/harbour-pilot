// Turns each kind of step the developer agent drafted into a draft pull request in this repository.
// Two runs, in two jobs:
//   evaluate  applies each draft to a fresh copy and runs the whole test suite on it, with no key and no settings in
//             reach: the draft is code a model wrote. Prints what it found as JSON.
//   open      applies the same drafts again, pushes each as a branch and opens a draft pull request that says what
//             the evaluation found. It never merges: a new kind of step widens what the agent may change in the shop.
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, writeFileSync, existsSync } from "node:fs"

const [, , mode, file, evaluated] = process.argv
const { steps = [] } = JSON.parse(readFileSync(file, "utf8"))
const FILES = ["ati/catalogue-change.mjs", "ati/catalogue-contract.json", "ati/catalogue-change.test.mjs"]
const TEST = /^ati\/kind-[a-z][a-z-]{1,40}\.test\.mjs$/
const BRANCH = /^agent-step\/k-[0-9a-f]{6}$/
const TICKET = /^[A-Z][A-Z0-9]{1,9}-[0-9]{1,9}$/
const BOARD = "https://transformaitive.atlassian.net/browse/"
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
const quiet = (...args) => { try { git(...args); return true } catch { return false } }

/** Applies one draft to the working copy; returns the files it wrote, or why it does not apply. */
function apply(s) {
  if (!BRANCH.test(s.branch ?? "") || !TEST.test(s.test_file ?? "") || existsSync(s.test_file)) return { why: "it names a branch or a test file it may not" }
  const changes = Array.isArray(s.changes) ? s.changes : []
  if (!changes.length || changes.some((c) => !FILES.includes(c?.file)) || new Set(changes.map((c) => c.file)).size !== changes.length) return { why: "it changes a file outside what a kind of step may touch" }
  const texts = []
  for (const c of changes) {
    let text = readFileSync(c.file, "utf8")
    for (const e of Array.isArray(c.edits) ? c.edits.slice(0, 6) : []) {
      if (typeof e?.find !== "string" || typeof e?.replace !== "string" || text.split(e.find).length !== 2) return { why: `it no longer applies to ${c.file} on main` }
      text = text.replace(e.find, () => e.replace)
    }
    texts.push([c.file, text])
  }
  if (typeof s.test !== "string" || s.test.length > 12000) return { why: "its test is missing" }
  for (const [f, t] of texts) writeFileSync(f, t)
  writeFileSync(s.test_file, s.test)
  return { files: [...texts.map(([f]) => f), s.test_file] }
}
const reset = (files) => { quiet("checkout", "-q", "--", "."); for (const f of files ?? []) if (TEST.test(f)) quiet("rm", "-q", "--cached", "--ignore-unmatch", f), spawnSync("rm", ["-f", f]) }

if (mode === "evaluate") {
  const out = {}
  for (const s of steps) {
    if (!BRANCH.test(s.branch ?? "")) continue
    // A draft that already has its branch was evaluated and opened before.
    if (git("ls-remote", "origin", `refs/heads/${s.branch}`)) { console.error(`${s.branch} is open already.`); continue }
    const a = apply(s)
    if (a.why) { out[s.id] = { applies: false, why: a.why }; continue }
    // The draft's code runs here with nothing in reach: no settings, no key.
    const run = spawnSync("node", ["--test", "ati/*.test.mjs"], { encoding: "utf8", shell: "/bin/bash", timeout: 240e3, env: { PATH: process.env.PATH, HOME: "/tmp" } })
    const text = `${run.stdout ?? ""}\n${run.stderr ?? ""}`
    const count = (k) => Number((text.match(new RegExp(`^# ${k} (\\d+)`, "m")) ?? [])[1] ?? 0)
    const failed = [...text.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1].slice(0, 160)).slice(0, 8)
    const own = spawnSync("node", ["--test", s.test_file], { encoding: "utf8", timeout: 60e3, env: { PATH: process.env.PATH, HOME: "/tmp" } })
    const ownText = `${own.stdout ?? ""}`
    out[s.id] = { applies: true, pass: count("pass"), fail: count("fail"), failed, timed_out: run.error?.code === "ETIMEDOUT", own_pass: Number((ownText.match(/^# pass (\d+)/m) ?? [])[1] ?? 0), own_fail: Number((ownText.match(/^# fail (\d+)/m) ?? [])[1] ?? 0) }
    reset(a.files)
  }
  console.log(JSON.stringify(out))
} else if (mode === "open") {
  const results = JSON.parse(evaluated || "{}")
  const repo = process.env.GITHUB_REPOSITORY
  const api = (path, init = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { authorization: `Bearer ${process.env.TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json" } })
  for (const s of steps) {
    const e = results[s.id]
    if (!e) continue
    if (!e.applies) { console.log(`Skipped ${s.id}: ${e.why}.`); continue }
    git("checkout", "-q", "-B", s.branch, "origin/main")
    const a = apply(s)
    if (a.why) { console.log(`Skipped ${s.id}: ${a.why}.`); continue }
    git("add", "--", ...a.files)
    const tickets = (s.tickets ?? []).filter((t) => TICKET.test(t))
    git("-c", "user.name=Harbour developer agent", "-c", "user.email=developer-agent@harbour.test", "commit", "-q", "-m", `${tickets.join(", ")}${tickets.length ? ": " : ""}A new kind of step: ${s.move}`.slice(0, 120))
    git("push", "-q", "origin", s.branch)
    const green = e.fail === 0 && e.pass > 0 && !e.timed_out && e.own_pass > 0 && e.own_fail === 0
    const body = [
      `<!-- developer-agent-step:${s.id} -->`,
      `**What was missing:** a step to ${String(s.need ?? "").replace(/^(a step to |to )/i, "")}`,
      `**Asked for by:** ${(s.asked_by ?? []).map((r) => `[${r}](https://ati.harbour.transformaitive.nl/ati/ref/${r})`).join(", ")}${tickets.length ? `, on ${tickets.map((t) => `[${t}](${BOARD}${t})`).join(", ")}` : ""}`,
      "", "**What this adds**", s.explanation || "(not said)",
      "", "**What the agent can change in the shop with this, that it could not before**", s.widens || "(not said)",
      "", `**Evaluation:** ${green ? "passes" : "FAILS"}. The whole test suite ran on this draft: ${e.pass} passed, ${e.fail} failed${e.timed_out ? ", and it ran out of time" : ""}. Its own test: ${e.own_pass} passed, ${e.own_fail} failed.`,
      ...(e.failed?.length ? ["", "Failed:", ...e.failed.map((f) => `- ${f}`)] : []),
      "", "The tests use a stand-in for the shop. Whether the calls are right for the real shop shows only after the merge, on the first request that uses this kind.",
      "", "Drafted by the Harbour developer agent because it could not prepare a change with the kinds of step it has. It is a draft: merging it lets the agent prepare this kind of change; a person of Catalogue and stock still says yes to each one.",
    ].join("\n")
    const made = await api("/pulls", { method: "POST", body: JSON.stringify({ title: `${green ? "" : "[tests fail] "}New kind of step for the developer agent: ${s.move}`, head: s.branch, base: "main", body, draft: true }) })
    const json = await made.json().catch(() => ({}))
    console.log(made.ok ? `Opened pull request #${json.number} for ${s.id}.` : `The branch is pushed, but the pull request could not be opened (${made.status}).`)
    if (made.ok) await api(`/issues/${json.number}/labels`, { method: "POST", body: JSON.stringify({ labels: ["developer-agent"] }) }).catch(() => {})
  }
}
