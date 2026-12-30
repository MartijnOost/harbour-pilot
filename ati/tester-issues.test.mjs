/**
 * The public GitHub issues follow test first: a failing check is a question to a person before it is a finding, so an
 * issue is opened only after "the test is right". Until 30 Dec 2026 every failing check got an issue, also one a person
 * had called wrong. Held here: what opens and closes an issue, that it happens once, and that the job runs this code.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { plan, run, stateOf, issueFor, MARK, CLOSED, LABEL, HEALTH } from "../.github/scripts/tester-issues.mjs"

const RUN = "2026-12-30T17:05:06.339Z"
const check = (id, over = {}) => ({ id, kind: "rule", owner: "Promotions & Pricing", title: `The rule ${id} holds`, status: "fail", evidence: "The shop accepted what the rule refuses.", first_failed: "2026-12-06T13:02:42.219Z", ...over })
const report = (checks) => ({ run_at: RUN, summary: { checks: checks.length }, checks })
const issue = (number, id) => ({ number, body: `${MARK(id)}\n**Owning team:** Promotions & Pricing` })

test("where a check stands comes from the report, and from nothing else", () => {
  assert.equal(stateOf({ status: "pass" }), "holds")
  for (const asked of ["waiting", "to fix", "parked", "set aside"]) assert.equal(stateOf({ status: "fail", asked }), asked)
  // An older report, or a word this job does not know: it says nothing, so nothing follows.
  assert.equal(stateOf({ status: "fail" }), null)
  assert.equal(stateOf({ status: "fail", asked: "holds" }), null)
  assert.equal(stateOf({ status: "fail", asked: "anything" }), null)
  assert.equal(stateOf(undefined), null)
})

test("an issue is opened only after the answer that the test is right", () => {
  const checks = [check("a", { asked: "waiting" }), check("b", { asked: "to fix" }), check("c", { asked: "parked" }), check("d", { asked: "set aside" }), check("e", { status: "pass" }), check("f")]
  const acts = plan(report(checks), [])
  assert.deepEqual(acts.map((a) => [a.do, a.check]), [["open", "b"]])
  const [made] = acts
  assert.equal(made.title, "[rule] The rule b holds")
  assert.deepEqual(made.labels, [LABEL, "rule"])
  assert.ok(made.body.startsWith(MARK("b")), "the issue carries the check's mark, so the job finds it again")
  assert.match(made.body, /\*\*Owning team:\*\* Promotions & Pricing/)
  assert.match(made.body, /\*\*Failing since:\*\* 2026-12-06 13:02 UTC/)
  assert.match(made.body, /The shop accepted what the rule refuses\./)
  assert.match(made.body, /answered that the test is right, so it is a finding/)
  assert.match(made.body, /https:\/\/transformaitive\.com\/harbour-under-the-hood#health/)
})

test("a finding that has its issue gets no second one", () => {
  assert.deepEqual(plan(report([check("b", { asked: "to fix" })]), [issue(7, "b")]), [])
  // The mark is the whole name: the issue of b-2 is not the issue of b.
  assert.deepEqual(plan(report([check("b", { asked: "to fix" }), check("b-2", { asked: "to fix" })]), [issue(7, "b-2")]).map((a) => a.check), ["b"])
})

test("an issue closes when its check holds again, and when it is no finding any more", () => {
  const open = [issue(1, "holds"), issue(2, "wrong"), issue(3, "later"), issue(4, "back"), issue(5, "right")]
  const checks = [check("holds", { status: "pass" }), check("wrong", { asked: "set aside" }), check("later", { asked: "parked" }), check("back", { asked: "waiting" }), check("right", { asked: "to fix" })]
  const acts = plan(report(checks), open)
  assert.deepEqual(acts.map((a) => [a.do, a.number, a.reason]), [["close", 1, "completed"], ["close", 2, "not_planned"], ["close", 3, "not_planned"], ["close", 4, "not_planned"]])
  assert.match(acts[0].comment, /The check holds again\. \(the QA agent's run of 2026-12-30 17:05 UTC\)/)
  assert.match(acts[1].comment, /answered that this test is wrong, so it is no finding/)
  assert.match(acts[2].comment, /right, but not now\. It is asked again later/)
  assert.match(acts[3].comment, /waits for a named person's answer/)
  for (const a of acts) assert.ok(a.comment.startsWith(CLOSED), "every closing comment carries the mark that it was written")
})

test("a failing check the report says nothing about opens nothing and closes nothing", () => {
  // The report of a server from before test first has no word on where a failing check stands.
  assert.deepEqual(plan(report([check("old"), check("other")]), [issue(9, "old")]), [])
})

test("an issue whose check left the report closes, but only when the report is whole", () => {
  const open = [issue(11, "explore-gone"), issue(12, "stays")]
  const whole = report([check("stays", { asked: "to fix" })])
  assert.deepEqual(plan(whole, open).map((a) => [a.do, a.number, a.reason]), [["close", 11, "not_planned"]])
  assert.match(plan(whole, open)[0].comment, /no longer in the QA agent's report/)
  // A report that says it has more checks than it holds was cut short: it closes nothing.
  assert.deepEqual(plan({ ...whole, summary: { checks: 58 } }, open), [])
  // An issue with the label that is not one of this job's (no mark) is left alone.
  assert.deepEqual(plan(whole, [{ number: 13, body: "Somebody's own note with the label." }, { number: 14, body: null }]), [{ do: "open", check: "stays", ...issueFor(whole.checks[0]) }])
})

test("no report, no checks: nothing happens", () => {
  for (const health of [null, undefined, {}, { summary: null, checks: [] }, { summary: { checks: 0 }, checks: [] }, { checks: [check("a", { asked: "to fix" })] }, { summary: { checks: 1 }, checks: "no list" }])
    assert.deepEqual(plan(health, [issue(1, "a")]), [], JSON.stringify(health))
})

test("what goes into a public issue: a title cut at a word, and no call to somebody on GitHub", () => {
  const long = check("long", { asked: "to fix", title: `Explored: ${"a promotion of ninety percent for members ".repeat(12)}`, evidence: `Tried as @harbour-team and @someone, by fresh@harbour.test. ${"word ".repeat(1200)}` })
  const made = issueFor(long)
  assert.ok(made.title.length <= 240, `${made.title.length} characters`)
  assert.match(made.title, /(members|percent|promotion|ninety|for|of|a)…$/, "cut at a word")
  assert.doesNotMatch(made.body, /(^|[^\w`\u200b])@\w/m, "no @name that GitHub would take for a person")
  assert.match(made.body, /fresh@harbour\.test/, "an address inside a word stays as it is")
  assert.ok(made.body.length < 5000)
  // A kind that is no plain word does not become a label.
  assert.deepEqual(issueFor(check("k", { kind: "Rule: x, y" })).labels, [LABEL])
  // A day that cannot be read is said so, not guessed.
  assert.match(issueFor(check("d", { first_failed: "not a day" })).body, /\*\*Failing since:\*\* unknown/)
})

/** A stand-in for GitHub and for the report: keeps the issues, their comments, and every call that was made. */
function github(health, issues, { failOn = null } = {}) {
  const calls = []
  const comments = new Map()
  let next = 100
  const answer = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })
  const ask = async (url, { method = "GET", body, headers } = {}) => {
    if (url === HEALTH) return answer(health)
    const path = url.replace("https://api.github.com/repos/Owner/repo", "")
    calls.push(`${method} ${path}`)
    assert.equal(headers.authorization, "Bearer made-up-for-the-test")
    if (failOn && failOn(method, path)) return answer({ message: "no" }, 502)
    const sent = body ? JSON.parse(body) : null
    let m
    if (method === "GET" && path.startsWith("/issues?")) {
      assert.match(path, /state=open&labels=tester&per_page=100&page=\d+/)
      const page = Number(/page=(\d+)/.exec(path.replace("per_page", ""))[1])
      return answer(issues.filter((i) => i.state !== "closed").slice((page - 1) * 100, page * 100))
    }
    if (method === "POST" && path === "/issues") { const made = { number: next++, ...sent, state: "open" }; issues.push(made); return answer(made, 201) }
    if ((m = /^\/issues\/(\d+)\/comments/.exec(path))) {
      const list = comments.get(Number(m[1])) ?? []
      if (method === "GET") return answer(list)
      comments.set(Number(m[1]), [...list, { body: sent.body }])
      return answer({}, 201)
    }
    if (method === "PATCH" && (m = /^\/issues\/(\d+)$/.exec(path))) { Object.assign(issues.find((i) => i.number === Number(m[1])), sent); return answer({}) }
    throw new Error(`the test knows no ${method} ${path}`)
  }
  return { ask, calls, comments, issues }
}
const ENV = { GITHUB_REPOSITORY: "Owner/repo", GITHUB_TOKEN: "made-up-for-the-test" }

test("the job does it once: a second run finds everything in line", async () => {
  const health = report([check("right", { asked: "to fix" }), check("wrong", { asked: "set aside" }), check("fine", { status: "pass" }), check("asks", { asked: "waiting" })])
  const hub = github(health, [{ ...issue(2, "wrong"), state: "open" }, { ...issue(3, "fine"), state: "open" }, { number: 4, body: MARK("pr"), state: "open", pull_request: {} }])
  const lines = []
  const did = await run({ env: ENV, fetch: hub.ask, log: (l) => lines.push(l) })
  assert.deepEqual(did, ["opened #100 for right", "closed #2", "closed #3"])
  assert.equal(hub.issues.find((i) => i.number === 2).state_reason, "not_planned")
  assert.equal(hub.issues.find((i) => i.number === 3).state_reason, "completed")
  assert.equal(hub.issues.find((i) => i.number === 4).state, "open", "a pull request with the label is not an issue of this job")
  assert.equal(hub.comments.get(2).length, 1)
  // The same report again: nothing is written.
  const before = hub.calls.length
  assert.deepEqual(await run({ env: ENV, fetch: hub.ask, log: (l) => lines.push(l) }), [])
  assert.deepEqual(hub.calls.slice(before), ["GET /issues?state=open&labels=tester&per_page=100&page=1"])
  assert.equal(lines.at(-1), "The issues are in line with the QA agent's report.")
  assert.equal(hub.issues.filter((i) => i.state === "open" && !i.pull_request).length, 1)
})

test("a run that was cut off after the comment does not write the comment again", async () => {
  const health = report([check("wrong", { asked: "set aside" })])
  let broken = true
  const hub = github(health, [{ ...issue(2, "wrong"), state: "open" }], { failOn: (method) => broken && method === "PATCH" })
  await assert.rejects(run({ env: ENV, fetch: hub.ask, log: () => {} }), /GitHub answered 502 on PATCH \/issues\/2/)
  assert.equal(hub.comments.get(2).length, 1)
  assert.equal(hub.issues[0].state, "open")
  broken = false
  assert.deepEqual(await run({ env: ENV, fetch: hub.ask, log: () => {} }), ["closed #2"])
  assert.equal(hub.comments.get(2).length, 1, "looked again, did not write again")
  assert.equal(hub.issues[0].state, "closed")
})

test("more than a hundred open issues are all read", async () => {
  const checks = Array.from({ length: 130 }, (_, i) => check(`c${i}`, { asked: "to fix" }))
  const hub = github(report(checks), checks.map((c, i) => ({ ...issue(i + 1, c.id), state: "open" })))
  assert.deepEqual(await run({ env: ENV, fetch: hub.ask, log: () => {} }), [])
  assert.deepEqual(hub.calls, ["GET /issues?state=open&labels=tester&per_page=100&page=1", "GET /issues?state=open&labels=tester&per_page=100&page=2"])
})

test("without its settings, or without the report, the job stops and changes nothing", async () => {
  await assert.rejects(run({ env: {}, fetch: async () => { throw new Error("asked anyway") }, log: () => {} }), /GITHUB_REPOSITORY and GITHUB_TOKEN are needed/)
  const calls = []
  const down = async (url) => { calls.push(url); return { ok: false, status: 503, json: async () => ({}) } }
  await assert.rejects(run({ env: ENV, fetch: down, log: () => {} }), /The QA agent's report answered 503/)
  assert.deepEqual(calls, [HEALTH])
})

test("the job on GitHub runs this code, with rights for issues only", () => {
  const job = readFileSync(new URL("../.github/workflows/tester-issues.yml", import.meta.url), "utf8")
  assert.match(job, /run: node \.github\/scripts\/tester-issues\.mjs/)
  assert.match(job, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/)
  assert.match(job, /permissions:\n  contents: read\n  issues: write\njobs:/)
  assert.doesNotMatch(job, /issues\.create|github-script|status === "fail"/, "the rule is in one place, the script")
  assert.match(job, /cron: "17 \* \* \* \*"/)
})
