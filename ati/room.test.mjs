/**
 * A check that cannot be tried, because real promotions leave no room for the QA agent's trial, is "not checked": it
 * does not hold, does not fail, and nobody is asked. A shop that refuses too much is still found out.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { NOT_CHECKED, allPromotions, noRoom } from "./room.mjs"
import { promotionShop } from "./standin-promotions.mjs"
import { secondLook, withRuns } from "./wavers.mjs"
import { keepBack } from "./kept-back.mjs"
import { countsOf, makeTestAnswers, stateOf, testsCount, testsPage, testsView } from "./test-answers.mjs"
import { controlView } from "./control.mjs"
import { scoreboard } from "./evals.mjs"
import { plan } from "../.github/scripts/tester-issues.mjs"

const NOW = new Date("2026-12-31T00:01:00Z")
const at = (days) => new Date(NOW.getTime() + days * 864e5).toISOString()
const FRESH = { attribute: "sales_channel_id", operator: "in", values: ["sc_fresh"] }
const MEMBERS = { attribute: "customer.groups.id", operator: "in", values: ["cusgroup_members"] }
const body = (code, value, { from = at(-1), to = at(2), rules = [FRESH, MEMBERS], method = {} } = {}) => ({
  code, type: "standard", status: "active", is_automatic: true, rules,
  campaign: { name: code, campaign_identifier: code.toLowerCase(), starts_at: from, ends_at: to },
  application_method: { type: "percentage", value, target_type: "items", allocation: "across", ...method },
})
const TRIAL = "TESTER-MJABCDEF-1"
// The two promotions of 31 December 2026: 2 and 3 January, Belgian time.
const WEEKEND = { from: "2027-01-01T23:00:00.000Z", to: "2027-01-03T22:59:59.000Z" }
const REAL = [body("FRESH-MEMBERS-25-20270102-WY2P", 25, WEEKEND), body("FRESH-MEMBERS-5-20270102-BFTC", 5, WEEKEND)]

/** Makes the real promotions in the stand-in shop, tries the trial, and says what the QA agent makes of it. */
async function tried(real, trial, now = NOW) {
  const shop = promotionShop({ now })
  for (const b of real) assert.equal((await shop.admin(shop.tokens.fresh, "POST", "/admin/promotions", b)).status, 200)
  const answer = await shop.admin(shop.tokens.fresh, "POST", "/admin/promotions", trial)
  return { answer, why: noRoom({ answer, trial, promotions: real, max: 30, now }) }
}

test("real promotions that leave no room are why a check could not be tried, in plain words", async () => {
  const { answer, why } = await tried(REAL, body(TRIAL, 10))
  assert.equal(answer.status, 400)
  assert.equal(why, "Not checked: there is no room for a trial promotion of 10%. Together, promotions may give at most 30%, and 2 that run or are planned give 30% (FRESH-MEMBERS-25-20270102-WY2P: 25%, FRESH-MEMBERS-5-20270102-BFTC: 5%). So the shop was right to refuse the trial. The last of them ends on 3 January 2027.")
  assert.match((await tried([REAL[0]], body(TRIAL, 10))).why, /one that runs or is planned gives 25%/)
})

test("where there is room the trial is made, and there is nothing to explain", async () => {
  const early = new Date(NOW.getTime() - 3 * 36e5) // the evening before, when the trial ended just before 2 January
  const day = (n) => new Date(early.getTime() + n * 864e5).toISOString()
  const { answer, why } = await tried(REAL, body(TRIAL, 10, { from: day(-1), to: day(2) }), early)
  assert.deepEqual([answer.status, why], [200, null])
})

test("a shop that refuses while there is room is a failure, whatever its words say", () => {
  const says = (message, over = {}) => ({ status: 400, json: { type: "not_allowed", message }, ...over })
  const together = says("Together with a promotion that can apply to the same products for the same customers in that period (X: 25%), this would give 35%. Promotions together may give at most 30%.")
  const ask = (answer, promotions, trial = body(TRIAL, 10)) => noRoom({ answer, trial, promotions, max: 30, now: NOW })
  assert.ok(ask(together, REAL), "the same words, and no room")
  assert.equal(ask(together, []), null, "no promotion at all")
  assert.equal(ask(together, null), null, "the list could not be read")
  assert.equal(ask(together, [body("X", 20)]), null, "20% and 10% fit")
  assert.equal(ask(together, [body("X", 25, { from: at(5), to: at(6) })]), null, "another period")
  assert.equal(ask(together, [body("X", 25, { from: at(-3), to: at(-0.5) })]), null, "it ended")
  assert.equal(ask(together, [{ ...body("X", 25), status: "draft" }]), null, "a draft")
  assert.equal(ask(together, [body("X", 25, { rules: [{ ...FRESH, values: ["sc_market"] }] })]), null, "another brand")
  assert.equal(ask(together, [body("X", 25, { rules: [FRESH, { ...MEMBERS, values: ["cusgroup_another"] }] })]), null, "other customers")
  assert.equal(ask(together, [body("TESTER-MJABCDEF-2", 25)]), null, "only a trial the QA agent left itself")
  assert.equal(ask(says("A promotion must belong to a campaign with an end date."), REAL), null, "refused for something else")
  assert.equal(ask({ ...together, status: 502 }, REAL), null, "the shop was down")
  assert.equal(ask(together, REAL, body(TRIAL, 31)), null, "above the maximum by itself")
})

test("the shop's own form of a rule's values is read too, and the whole list is asked for", async () => {
  const asShop = REAL.map((p) => ({ ...p, rules: p.rules.map((r) => ({ ...r, values: r.values.map((value) => ({ value })) })) }))
  const { answer } = await tried(REAL, body(TRIAL, 10))
  assert.ok(noRoom({ answer, trial: body(TRIAL, 10), promotions: asShop, max: 30, now: NOW }))
  const all = Array.from({ length: 130 }, (_, i) => ({ code: `P${i}` }))
  const paged = async (_t, _m, path) => { const from = Number(/offset=(\d+)/.exec(path)[1]); return { status: 200, json: { promotions: all.slice(from, from + 100) } } }
  assert.equal((await allPromotions(paged, "t")).length, 130)
  assert.equal(await allPromotions(async () => ({ status: 502, json: null }), "t"), null)
})

const check = (id, status, over = {}) => ({ id, kind: "flow", owner: "Promotions & Pricing", title: `Test ${id}`, status, evidence: status === "pass" ? null : `Why ${id}`, first_failed: status === "fail" ? at(-1) : null, last_run: at(0), ...over })
const LIST = [check("a", "pass"), check("b", "fail"), check("c", NOT_CHECKED)]

test("it does not hold, does not fail, and nobody is asked, also when it was answered before", () => {
  const right = { c: { id: "c", said: "right", by: "Anna", how: "signed in", at: at(-1) } }
  assert.equal(stateOf(LIST[2], right.c, NOW), NOT_CHECKED)
  assert.deepEqual(countsOf(LIST, right, NOW), { waiting: 1, to_fix: 0, parked: 0, set_aside: 0, wavers: 0, not_checked: 1 })
  const view = testsView({ health: { run_at: at(0), checks: LIST }, now: NOW })
  assert.deepEqual([view.checks, view.holds, view.holding.length, view.waiting.length, view.not_checked.length], [3, 1, 1, 1, 1])
  assert.equal(testsCount(view).not_checked, 1)
  const page = testsPage(view, { now: NOW })
  assert.match(page, /1 of 3 checks hold, and 1 could not be checked\./)
  assert.match(page, /<h2>Not checked<\/h2>[\s\S]*Why c[\s\S]*Test c/)
  assert.doesNotMatch(page, /data-id="c"/, "no button to answer it")
  assert.doesNotMatch(testsPage(testsView({ health: { checks: LIST.slice(0, 2) }, now: NOW }), { now: NOW }), /Not checked/)
  const answers = makeTestAnswers({ file: join(mkdtempSync(join(tmpdir(), "room-")), "answers.json"), given: {}, now: () => NOW })
  assert.equal(answers.answer(LIST[2], { said: "right" }, { name: "Anna", role: "admin" }).status, 409)
  assert.equal(controlView({ services: {}, settings: { does: 0 }, tests: testsCount(view) }).tests.not_checked, 1)
})

test("a public issue is not opened or closed by a run that could not try the check", () => {
  const health = { run_at: at(0), summary: { checks: 1 }, checks: [LIST[2]] }
  assert.deepEqual(plan(health, []), [])
  assert.deepEqual(plan(health, [{ number: 1, body: "<!-- tester:c -->" }]), [])
})

test("it says nothing of an agent's score", () => {
  const board = scoreboard({ results: [], checks: [check("ati-a", "pass"), check("ati-b", NOT_CHECKED)], charter: {} })
  const with_ = board.agents.filter((a) => a.from_checks)
  assert.ok(with_.length)
  for (const a of with_) assert.deepEqual([a.passed, a.total], [1, 1])
})

test("a run without a try leaves the check's history as it was, and a second try can find that there was no room", async () => {
  const [kept] = withRuns([LIST[2]], [check("c", "pass", { runs: "ppfp" })], at(0))
  assert.deepEqual([kept.runs, kept.status, kept.wavers], ["ppfp", NOT_CHECKED, undefined])
  const [again] = await secondLook([LIST[1]], { b: async () => ({ ok: null, evidence: "No room" }) })
  assert.deepEqual([again.status, again.evidence], [NOT_CHECKED, "No room"])
})

test("a way past a rule that was found stays open while the check cannot be tried", () => {
  const file = join(mkdtempSync(join(tmpdir(), "room-")), "explorer.json")
  const first = keepBack([check("c", "fail", { past: true, evidence: "It was accepted" })], { file, now: at(0) })
  const next = keepBack([check("c", NOT_CHECKED)], { file, now: at(1) })
  assert.equal(next.checks[0].id, first.checks[0].id)
  assert.deepEqual([next.checks[0].status, next.checks[0].withheld], ["fail", true])
  assert.equal(next.words[next.checks[0].id].evidence, "It was accepted")
  assert.equal(keepBack([check("c", "pass")], { file, now: at(2) }).checks[0].status, "pass")
})
