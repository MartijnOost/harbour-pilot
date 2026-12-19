// Turns each proposal of the developer agent into a branch and a draft pull request.
// The backlog comes first: a proposal without a ticket on the team's board is skipped, and the
// pull request names its ticket. It never merges: a person on the team reviews and decides.
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync, existsSync } from "node:fs"

const [, , file] = process.argv
const { proposals = [] } = JSON.parse(readFileSync(file, "utf8"))
const repo = process.env.GITHUB_REPOSITORY
const token = process.env.TOKEN
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
const quiet = (...args) => { try { git(...args); return true } catch { return false } }
const api = (path, init = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json" } })

// The agent may only touch the code behind the interface.
// For a change request also: the shop's own pages, and the script that sets up its data.
const ALLOWED = /^(backend\/apps\/backend\/src\/(lib|api)\/[A-Za-z0-9_.\/-]+\.(ts|js)|backend\/apps\/storefront\/src\/[A-Za-z0-9_.\/()\[\]-]+\.(ts|tsx)|backend\/apps\/backend\/src\/scripts\/seed-harbour\.ts)$/

const TICKET = /^[A-Z][A-Z0-9]{1,9}-[0-9]{1,9}$/
const BOARD = "https://transformaitive.atlassian.net/browse/"

for (const p of proposals) {
  if (typeof p.ticket !== "string" || !TICKET.test(p.ticket)) { console.log(`Skipped ${p.finding_id}: it has no ticket on the board yet.`); continue }
  const branch = `agent-fix/${String(p.finding_id).toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60)}`
  if (!ALLOWED.test(p.file) || p.file.includes("..") || !existsSync(p.file)) { console.log(`Skipped ${p.finding_id}: ${p.file} is outside what the agent may change.`); continue }
  git("checkout", "-q", "-B", branch, "origin/main")
  let text = readFileSync(p.file, "utf8")
  let applies = Array.isArray(p.edits) && p.edits.length > 0 && p.edits.length <= 4
  for (const e of applies ? p.edits : []) {
    if (typeof e.find !== "string" || typeof e.replace !== "string" || text.split(e.find).length !== 2) { applies = false; break }
    text = text.replace(e.find, () => e.replace)
  }
  if (!applies) { console.log(`Skipped ${p.finding_id}: the change no longer applies to main.`); continue }
  writeFileSync(p.file, text)
  // A syntax check only; it does not run the code.
  let syntax = "not checked"
  try { execFileSync("npx", ["--yes", "esbuild", p.file, "--log-level=error", "--outfile=/tmp/agent-fix-check.js"], { stdio: "pipe" }); syntax = "passes" } catch (error) { syntax = `FAILS: ${String(error.stderr ?? error.message).slice(0, 300)}` }
  git("add", p.file)
  git("-c", "user.name=Harbour developer agent", "-c", "user.email=developer-agent@harbour.test", "commit", "-q", "-m", `Proposed fix: ${p.finding}`.slice(0, 120))
  if (quiet("rev-parse", "--verify", "-q", `origin/${branch}`) && quiet("diff", "--quiet", "HEAD", `origin/${branch}`, "--", p.file)) { console.log(`${branch} already has this proposal.`) }
  else { git("push", "-q", "--force", "origin", branch); console.log(`Pushed ${branch}.`) }

  const open = await (await api(`/pulls?state=open&head=${repo.split("/")[0]}:${branch}`)).json()
  if (Array.isArray(open) && open.length) { console.log(`Pull request #${open[0].number} is open for ${branch}.`); continue }
  const body = [
    `<!-- developer-agent:${p.finding_id} -->`,
    `**Ticket:** [${p.ticket}](${BOARD}${p.ticket}). The team prioritises this there; this draft is the suggested change for it.`,
    "", p.request ? `**Change request:** ${p.seen}` : `**Finding:** ${p.finding}`,
    ...(p.request ? [] : ["", "**What was seen**", p.seen || "(no evidence recorded)"]),
    "", "**What this changes**", p.explanation || "(no explanation given)",
    ...(p.also_affects ? ["", "**Also affects**", p.also_affects] : []),
    "", `**Syntax check:** ${syntax}. The code was not run and no tests were run.`,
    "", `Drafted by the Harbour developer agent from ${p.request ? "the request and the code" : "the finding, the rules the team confirmed and the code"}. It is a draft: an engineer on the team takes it over, changes or replaces it, and the team reviews and tests it like any other work. Nothing is deployed until this is merged${p.request ? "." : "; after that the QA agent checks within the hour whether the finding holds."}`,
  ].join("\n")
  const made = await api("/pulls", { method: "POST", body: JSON.stringify({ title: `${p.ticket}: Proposed fix: ${p.finding}`.slice(0, 120), head: branch, base: "main", body, draft: true }) })
  const json = await made.json().catch(() => ({}))
  if (made.ok) {
    console.log(`Opened pull request #${json.number}.`)
    await api(`/issues/${json.number}/labels`, { method: "POST", body: JSON.stringify({ labels: ["developer-agent"] }) }).catch(() => {})
  } else console.log(`The branch is pushed, but the pull request could not be opened (${made.status}: ${json.message ?? ""}). Open it here: https://github.com/${repo}/compare/main...${branch}`)
}
