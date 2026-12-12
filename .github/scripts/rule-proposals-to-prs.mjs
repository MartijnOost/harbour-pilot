// Turns each rule change the team asked for into a branch and a pull request on the rules file.
// It never merges: a person on the team reviews and decides, and merging is confirming the rule.
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"

const [, , file] = process.argv
const { proposals = [] } = JSON.parse(readFileSync(file, "utf8"))
const repo = process.env.GITHUB_REPOSITORY
const token = process.env.TOKEN
const RULES = "ontology/promotions-pricing.rules.json"
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
const quiet = (...args) => { try { git(...args); return true } catch { return false } }
const api = (path, init = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json" } })
// What a person typed ends up in a pull request: no mentions, no markup.
const plain = (v, n) => String(v ?? "").replace(/[`<>@#\[\]|*_]/g, " ").replace(/\s+/g, " ").trim().slice(0, n)

for (const p of proposals.slice(0, 5)) {
  if (typeof p?.rule_id !== "string" || !/^[a-z0-9-]{1,40}$/.test(p.rule_id)) { console.log("Skipped a proposal without a usable rule id."); continue }
  const value = p?.to?.value
  const statement = plain(p?.to?.statement, 200)
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100 || !statement.includes(String(value))) { console.log(`Skipped ${p.rule_id}: the value or the statement cannot be enforced as written.`); continue }

  const branch = `rule-change/${p.rule_id}`
  git("checkout", "-q", "-B", branch, "origin/main")
  const data = JSON.parse(readFileSync(RULES, "utf8"))
  const rule = (data.rules ?? []).find((r) => r.id === p.rule_id)
  if (!rule) { console.log(`Skipped ${p.rule_id}: main has no such rule.`); continue }
  if (rule.enforce.value === value && rule.statement === statement) { console.log(`${p.rule_id}: main already says this.`); continue }
  const before = { statement: rule.statement, value: rule.enforce.value }
  // Only these two fields change; what kind of rule it is stays as the team confirmed it.
  rule.statement = statement
  rule.enforce.value = value
  writeFileSync(RULES, JSON.stringify(data, null, 2) + "\n")
  // The same check that runs on every pull request, from main, before anything is pushed.
  try { execFileSync("node", ["/tmp/check-rules.mjs", RULES], { stdio: "pipe" }) } catch (error) { console.log(`Skipped ${p.rule_id}: ${String(error.stderr ?? error.message).slice(0, 300)}`); git("checkout", "-q", "--", RULES); continue }
  git("add", RULES)
  git("-c", "user.name=Harbour front door", "-c", "user.email=front-door@harbour.test", "commit", "-q", "-m", `Rule change asked by the team: ${statement}`.slice(0, 120))
  if (quiet("rev-parse", "--verify", "-q", `origin/${branch}`) && quiet("diff", "--quiet", "HEAD", `origin/${branch}`, "--", RULES)) console.log(`${branch} already has this change.`)
  else { git("push", "-q", "--force", "origin", branch); console.log(`Pushed ${branch}.`) }

  const title = `Rule change: ${statement}`.slice(0, 120)
  const body = [
    `<!-- rule-change:${p.rule_id} -->`,
    "**Asked by the team, in their words**", `> ${plain(p.asked, 400) || "(not recorded)"}`,
    "", "**What the AI took it to mean**", plain(p.understood, 300) || "(not recorded)",
    "", "**What changes**",
    `- Now: ${before.statement} (the API enforces ${before.value})`,
    `- After merging: ${statement} (the API enforces ${value})`,
    "", "The AI worded the rule. Code took the value from the request: it had to be a number the team member wrote, and the statement has to state that same number. No code changes.",
    "", "**Merging this pull request is confirming the rule.** It is live within five minutes, and within the hour the QA agent checks the API against the new value. Closing it without merging leaves the rule as it is.",
  ].join("\n")
  const open = await (await api(`/pulls?state=open&head=${repo.split("/")[0]}:${branch}`)).json()
  if (Array.isArray(open) && open.length) {
    await api(`/pulls/${open[0].number}`, { method: "PATCH", body: JSON.stringify({ title, body }) }).catch(() => {})
    console.log(`Pull request #${open[0].number} is open for ${branch}; updated.`)
    continue
  }
  const made = await api("/pulls", { method: "POST", body: JSON.stringify({ title, head: branch, base: "main", body }) })
  const json = await made.json().catch(() => ({}))
  if (made.ok) {
    console.log(`Opened pull request #${json.number}.`)
    await api(`/issues/${json.number}/labels`, { method: "POST", body: JSON.stringify({ labels: ["rule-change"] }) }).catch(() => {})
  } else console.log(`The branch is pushed, but the pull request could not be opened (${made.status}: ${json.message ?? ""}). Open it here: https://github.com/${repo}/compare/main...${branch}`)
}
