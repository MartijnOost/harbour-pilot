/**
 * A test that fails in one run and holds in the next is set apart: it wavers, and is no question to people.
 * What it never excuses: the shop did what a rule says it must refuse. Once is enough for that.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { secondLook, withRuns, RUNS_KEPT, MANY, ASK_AFTER_DAYS } from "./wavers.mjs"
import { stateOf, countsOf, testsView, testsPage, testsCount } from "./test-answers.mjs"
import { plan } from "../.github/scripts/tester-issues.mjs"

const T0 = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(T0) + n * 36e5).toISOString()
const check = (id, status = "pass", over = {}) => ({ id, kind: "flow", owner: "Promotions & Pricing", title: `Test ${id}`, status, evidence: status === "fail" ? "It answered 502" : null, first_failed: status === "fail" ? T0 : null, last_run: T0, ...over })
const said = (id, what) => ({ id, said: what, by: "Anna", how: "signed in", at: T0, ...(what === "wrong" ? { reason: "This is no rule of ours." } : {}) })
/** Runs over time: "p" holds, "f" fails twice, "w" fails and holds at the second try. Returns the check after each run. */
function runs(story, over = {}) {
  let previous = [], out = []
  for (const [i, c] of [...story].entries()) {
    const now = check("a", c === "p" ? "pass" : "fail", { ...over, last_run: hour(i), ...(c === "w" ? { second: "held" } : {}) })
    previous = withRuns([now], previous, hour(i))
    out.push(previous[0])
  }
  return out
}

test("a failing check is tried once more at the end of the run, and what the second try shows counts", async () => {
  const tried = []
  const again = { a: async () => { tried.push("a"); return { ok: true } }, b: async () => { tried.push("b"); return { ok: false, evidence: "Still 502" } }, c: async () => { throw new Error("no answer") } }
  const got = await secondLook([check("a", "fail"), check("b", "fail"), check("c", "fail"), check("d", "fail"), check("e")], again)
  assert.deepEqual(tried, ["a", "b"], "one that holds is not tried again")
  assert.equal(got[0].second, "held")
  assert.equal(got[0].status, "fail", "it did fail in this run")
  assert.match(got[0].evidence, /^It failed, and held when it was tried again in the same run\. What it showed first: It answered 502$/)
  assert.deepEqual([got[1].evidence, got[1].second], ["Still 502", undefined])
  assert.match(got[2].evidence, /could not run: no answer/)
  assert.deepEqual([got[3], got[4]], [check("d", "fail"), check("e")], "without a way to try it again it stays as it is")
})

test("a way past a rule is not tried again, and a second try that shows one counts", async () => {
  let tries = 0
  const again = { a: async () => { tries++; return { ok: true } }, b: async () => ({ ok: false, evidence: "It made the promotion", past: true }) }
  const got = await secondLook([check("a", "fail", { past: true }), check("b", "fail")], again)
  assert.equal(tries, 0)
  assert.deepEqual([got[0].past, got[0].second], [true, undefined])
  assert.deepEqual([got[1].past, got[1].evidence], [true, "It made the promotion"])
  // Nor is it called wavering by what earlier runs showed.
  assert.equal(runs("pfpf", { past: true }).at(-1).wavers, undefined)
  assert.equal(runs("pfpf", { withheld: true }).at(-1).wavers, undefined)
})

test("when many fail at once the system is down, and nothing is tried again", async () => {
  const many = Array.from({ length: MANY + 1 }, (_, i) => check(`x${i}`, "fail"))
  let tries = 0
  const again = Object.fromEntries(many.map((c) => [c.id, async () => { tries++; return { ok: true } }]))
  assert.deepEqual(await secondLook(many, again), many)
  assert.equal(tries, 0)
  await secondLook(many.slice(1), again)
  assert.equal(tries, MANY)
})

test("it wavers when it held on the second try, or went from holding to failing twice in six runs", () => {
  assert.equal(runs("pw").at(-1).wavers, true)
  assert.equal(runs("pf").at(-1).wavers, undefined, "failing once more is a question at once")
  assert.equal(runs("pfpf").at(-1).wavers, true)
  assert.equal(runs("pfpff").at(-1).wavers, true)
  assert.equal(runs("pfp").at(-1).wavers, undefined, "it holds now")
  assert.equal(runs("ffff").at(-1).wavers, undefined)
  assert.equal(runs("pfpfffff").at(-1).wavers, undefined, "failing on and on is no wavering: it becomes a question")
  assert.equal(runs("pppppppppp").at(-1).runs, "p".repeat(RUNS_KEPT))
  // The first run after this came live has no history yet.
  assert.deepEqual(withRuns([check("a", "fail")], [check("a")], T0)[0].runs, "f")
})

test("since when it wavers is kept while it goes on, also through a run in which it holds", () => {
  const list = runs("pwpw")
  assert.deepEqual(list.map((c) => c.wavers_since ?? null), [null, hour(1), hour(1), hour(1)])
  assert.equal(runs("pw" + "p".repeat(RUNS_KEPT)).at(-1).wavers_since, undefined, "it held long enough")
})

test("a test that wavers is no question, unless a person answered or it goes on for a week", () => {
  const c = runs("pw").at(-1), soon = new Date(hour(5)), later = new Date(Date.parse(hour(1)) + ASK_AFTER_DAYS * 864e5)
  assert.equal(stateOf(c, undefined, soon), "wavers")
  assert.equal(stateOf(c, said("a", "right"), soon), "to fix")
  assert.equal(stateOf(c, said("a", "wrong"), soon), "set aside")
  assert.equal(stateOf(c, undefined, later), "waiting")
  assert.deepEqual(countsOf([c, check("b", "fail")], {}, soon), { waiting: 1, to_fix: 0, parked: 0, set_aside: 0, wavers: 1, not_checked: 0 })
})

test("the page shows it in a part of its own, and it is not among the tests that wait", () => {
  const c = runs("pw").at(-1), now = new Date(hour(5))
  const view = testsView({ health: { run_at: hour(1), checks: [c] }, now })
  assert.deepEqual([view.waiting.length, view.wavers.map((t) => t.id)], [0, ["a"]])
  const page = testsPage(view, { now })
  assert.match(page, /No test waits for an answer/)
  assert.match(page, /<h2>Wavering<\/h2>/)
  assert.match(page, /What the QA agent saw: <\/span>It answered 502/)
  assert.match(page, /wavers since 2026-12-30/)
  assert.equal(testsCount(view).wavers, 1)
  assert.equal(testsCount(view).waiting, 0)
})

test("the job for the public issues opens and closes nothing for a test that wavers", () => {
  const c = { ...runs("pw").at(-1), asked: "wavers" }
  const health = { run_at: hour(1), summary: { checks: 1 }, checks: [c] }
  assert.deepEqual(plan(health, []), [])
  assert.deepEqual(plan(health, [{ number: 4, body: "<!-- tester:a -->" }]), [])
})

test("the QA agent's script looks a second time before it decides where a check stands", () => {
  const tester = readFileSync(new URL("./tester.mjs", import.meta.url), "utf8")
  const at = (text) => { const i = tester.indexOf(text); assert.ok(i > 0, text); return i }
  assert.ok(at("await secondLook(") < at("keepBack("))
  assert.ok(at("keepBack(") < at("withRuns("))
  assert.ok(at("withRuns(") < at("await develop("))
})
