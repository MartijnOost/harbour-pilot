// Keeps one public GitHub issue for each finding of Harbour's QA agent.
//
// Test first (30 Dec 2026): a check that fails is a question to a person before it is a finding. Only the answer "the
// test is right" makes a finding, so only then an issue is opened. An issue closes when its check holds again, and also
// when it is no finding any more: the test was called wrong, it was parked, the answer was taken back, or the check
// left the report.
//
// The issues of this repository are for anyone. An issue says where a check stands and what the QA agent saw, as the
// report at /ati/health does. It never says who answered or why: the report does not hold that either.
import { pathToFileURL } from "node:url"

export const HEALTH = "https://ati.harbour.transformaitive.nl/ati/health"
const REPORT = "https://transformaitive.com/harbour-under-the-hood#health"
export const LABEL = "tester"
export const MARK = (id) => `<!-- tester:${id} -->`
/** On every closing comment, so a run that was cut off after the comment does not write it a second time. */
export const CLOSED = "<!-- tester:closed -->"

const STATES = ["waiting", "to fix", "parked", "set aside"]
/** Where a check stands in the report: "holds", what was answered on it, or null when the report does not say. */
export const stateOf = (check) => (check?.status === "pass" ? "holds" : check?.status === "fail" && STATES.includes(check.asked) ? check.asked : null)

/** Why an issue closes, per state that is no finding. "holds" is done; the others are closed as not planned. */
const WHY = {
  holds: "The check holds again.",
  "set aside": "A named person answered that this test is wrong, so it is no finding.",
  parked: "A named person answered: right, but not now. It is asked again later, so it is no open finding now.",
  waiting: "This test waits for a named person's answer. It is a finding only when they say that the test is right.",
  gone: "This check is no longer in the QA agent's report.",
}

/** Cut at a word, never inside one. */
const cut = (text, most) => {
  const s = String(text ?? "").replace(/\s+/g, " ").trim()
  if (s.length <= most) return s
  const at = s.lastIndexOf(" ", most - 1)
  return `${s.slice(0, at > most / 2 ? at : most - 1).replace(/[\s,;:.]+$/, "")}…`
}
/** Text from the report goes into a public issue: an @ at the start of a word must not call somebody on GitHub. */
const plain = (text) => String(text ?? "").replace(/(^|[^\w`])@(?=\w)/g, "$1@\u200b")
const when = (iso) => (Number.isNaN(Date.parse(iso)) ? "unknown" : new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC")

/** The issue for a finding. */
export function issueFor(check) {
  return {
    title: plain(cut(`[${check.kind}] ${check.title}`, 240)),
    labels: [LABEL, ...(typeof check.kind === "string" && /^[a-z][a-z-]{1,30}$/.test(check.kind) ? [check.kind] : [])],
    body: [
      MARK(check.id),
      `**Owning team:** ${plain(cut(check.owner, 80))}`,
      `**Kind:** ${plain(cut(check.kind, 40))}`,
      `**Failing since:** ${when(check.first_failed)}`,
      "",
      "**What the QA agent saw**",
      plain(cut(check.evidence, 4000)),
      "",
      "A check that fails is a question to a person first. A named person answered that the test is right, so it is a finding.",
      "This issue closes by itself when the check holds again, or when that answer changes.",
      `The QA agent's report: ${REPORT}`,
    ].join("\n"),
  }
}

/**
 * What has to happen to bring the issues in line with the report: nothing where they already are.
 * `open` holds the open issues with the label: { number, body }.
 */
export function plan(health, open = []) {
  const checks = health?.checks
  if (!health?.summary || !Array.isArray(checks) || !checks.length) return []
  const run = when(health.run_at)
  const close = (issue, why) => ({ do: "close", number: issue.number, reason: why === "holds" ? "completed" : "not_planned", comment: `${CLOSED}\n${WHY[why]} (the QA agent's run of ${run})` })
  const of = (id) => open.filter((i) => String(i.body ?? "").includes(MARK(id)))
  const acts = []
  for (const check of checks) {
    const state = stateOf(check), issues = of(check.id)
    if (state === "to fix") { if (!issues.length) acts.push({ do: "open", check: check.id, ...issueFor(check) }) }
    else if (state) for (const issue of issues) acts.push(close(issue, state))
    // A failing check the report says nothing about: an older report. Nothing is opened and nothing is closed.
  }
  // An issue whose check left the report. Only when the report is whole: a report that was cut short closes nothing.
  if (health.summary.checks === checks.length) {
    const ids = new Set(checks.map((c) => c.id))
    for (const issue of open) {
      const id = /<!-- tester:(?!closed -->)([^\s>]+) -->/.exec(String(issue.body ?? ""))?.[1]
      if (id && !ids.has(id)) acts.push(close(issue, "gone"))
    }
  }
  return acts
}

/** Does the plan on GitHub. Returns what it did, in words. */
export async function run({ env = process.env, fetch: ask = fetch, log = console.log } = {}) {
  const repo = env.GITHUB_REPOSITORY, token = env.GITHUB_TOKEN
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are needed")
  const github = async (method, path, body) => {
    const r = await ask(`https://api.github.com/repos/${repo}${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    if (!r.ok) throw new Error(`GitHub answered ${r.status} on ${method} ${path}`)
    return r.json()
  }
  const report = await ask(HEALTH)
  if (!report.ok) throw new Error(`The QA agent's report answered ${report.status}`)
  const health = await report.json()
  const open = []
  for (let page = 1; page <= 20; page++) {
    const got = await github("GET", `/issues?state=open&labels=${LABEL}&per_page=100&page=${page}`)
    open.push(...got.filter((i) => !i.pull_request))
    if (got.length < 100) break
  }
  const did = []
  for (const act of plan(health, open)) {
    if (act.do === "open") {
      const made = await github("POST", "/issues", { title: act.title, labels: act.labels, body: act.body })
      did.push(`opened #${made.number} for ${act.check}`)
    } else {
      // Look before writing: a run that stopped between the comment and the closing has left the comment there.
      const said = await github("GET", `/issues/${act.number}/comments?per_page=100`)
      if (!said.some((c) => String(c.body ?? "").includes(CLOSED))) await github("POST", `/issues/${act.number}/comments`, { body: act.comment })
      await github("PATCH", `/issues/${act.number}`, { state: "closed", state_reason: act.reason })
      did.push(`closed #${act.number}`)
    }
  }
  log(did.length ? did.join("\n") : "The issues are in line with the QA agent's report.")
  return did
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().catch((e) => { console.error(e.message); process.exit(1) })
