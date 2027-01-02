/** The problem side of a Genesis job: readings, evidence, value, effort and the interview plan (problem.mjs). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { READ, READINGS, answered, behind, checkPlan, checkReadings, checkStory, knownOf, placeQuestions, placed, shares, turnOf, valueQuestions } from "./problem.mjs"

const says = JSON.stringify
const S = { when: "my son eats no gluten", want: "to cook one meal", so: "I can sit down with everybody" }
const PLAN = { topic: "Eating together", opening: "Tell me about the last time it happened.", people: "People who had guests", others: "People who stopped", number: 6, listen_for: ["a", "b", "c", "d", "e"], wrong_if: "Nobody changed anything." }
const r = (id, level, over = {}) => ({ id, ...S, open: true, value: { level }, ...over })
const e = (kind, readings) => ({ kind, readings, says: "Somebody cooks twice." })

test("a reading is a whole story that ends with what becomes possible", () => {
  assert.deepEqual(checkStory({ when: "When I cook", want: "I want to rest", so: "so that I can enjoy it." }), { when: "I cook", want: "to rest", so: "I can enjoy it" })
  for (const bad of [{ so: "" }, { so: "I can not fail" }, { when: "see www.example.com" }, { want: "x" }]) assert.equal(checkStory({ ...S, ...bad }), null, says(bad))
})

test("the interview plan asks about what happened, never about a wish", () => {
  assert.equal(checkPlan(PLAN).listen_for.length, 4)
  assert.equal(checkPlan({ ...PLAN, listen_for: "one\n\ntwo" }).listen_for.length, 2)
  for (const bad of [{ opening: "Would you use a helper for this?" }, { opening: "What would you pay?" , number: 0 }, { number: 99 }, { wrong_if: "" }, { topic: "a@b.example.com" }]) assert.equal(checkPlan({ ...PLAN, ...bad }), null, says(bad))
  assert.match(READINGS, /one time that really happened/)
})

test("the model's reply: new readings in their form, no double one, and only general words for the web", () => {
  const now = [{ ...r("r1"), ...S }], other = { ...S, when: "I am the guest", why: "It may be the guest." }
  const c = (o, first) => checkReadings(typeof o === "string" ? o : says(o), { readings: now, first })
  const ok = c({ add: [S, other, { ...S, so: "" }], plan: PLAN, search: "people who cook for a guest" }, true)
  assert.deepEqual([ok.add.length, ok.plan.number, ok.search], [1, 6, "people who cook for a guest"])
  assert.equal(c({ add: [other], plan: PLAN, search: "what Jan Peeters cooks" }, true).search, null)
  for (const bad of ["no", { add: [S], plan: PLAN }, { add: [other], plan: {} }]) assert.ok(c(bad, true).wrong, says(bad))
  assert.equal(c({ add: [other, { ...other, when: "I cook late" }] }).add.length, 1, "later one at a time")
  assert.deepEqual(c({ close: { id: "r1", why: "Nobody has it." } }).close, { id: "r1", why: "Nobody has it." })
  assert.equal(c({ close: { id: "r7", why: "Nobody has it." } }).close, null)
})

test("TypeSafe places what a stranger wrote: for, against, or neither; without all answers nothing is placed", () => {
  const l = [r("r1"), r("r2"), r("r3")], p = { r1_for: 0.9, r1_against: 0.1, r2_for: 0.1, r2_against: 0.8, r3_for: 0.5, r3_against: 0.5 }
  assert.deepEqual(Object.keys(placeQuestions(e("web"), l).questions).sort(), Object.keys(p).sort())
  assert.deepEqual(placed(p, l), { r1: 1, r2: -1 })
  assert.equal(placed({ ...p, r3_for: undefined }, l), null)
})

test("the four answers on value are complete or not there, and made-up customers are never said to be real people", () => {
  assert.equal(answered({ often: 0.9 }), false); assert.equal(answered({ often: 0.9, matters: 0, effort: 1, poor: 0.5 }), true)
  const j = { job: { in_the_way: "No help came." }, evidence: [e("told", { r1: 1 }), e("web", { r1: -1 }), e("web", { r2: 1 })] }
  assert.deepEqual(valueQuestions(j, r("r1")).state.people_told, ["For, a real person: Somebody cooks twice.", "Against, on the web: Somebody cooks twice."])
})

test("the effort: the same share for every open job, and how well it is known is counted", () => {
  const job = (level, evidence = []) => ({ readings: [r("r1", level), r("r2", "low")], evidence })
  assert.deepEqual(shares({ a: job("high"), b: job("low"), c: job("low") }, 90), { a: 30, b: 30, c: 30 }, "no estimate sorts them")
  const known = (l) => knownOf(job("high", l))
  assert.deepEqual([known([]), known([e("web", { r1: 1 })]), known([e("told", { r1: 1 })]), known([e("told", { r1: 1 }), e("told", { r1: 1 })]), known([e("told", { r1: 1 }), e("told", { r1: -1 })])], [0, 1, 2, 3, 0])
  assert.deepEqual(behind(job("high", [e("told", { r1: -1 }), e("web", { r1: 1 })]), "r1"), { real: 0, real_no: 1, web: 1, web_no: 0 })
})

test("whose turn it is: what is being tried stays, then the least tried; two at most", () => {
  const j = { readings: [r("r1", "low"), r("r2", "high"), r("r3", "middle")] }, turn = (agents) => turnOf(j, agents).map((x) => x.id)
  assert.deepEqual(turn([]), ["r1", "r2"]); assert.equal(READ.ideas, 2)
  assert.deepEqual(turn([{ reading: "r2", state: "works" }, { reading: "r3", state: "stopped" }]), ["r2", "r1"])
})
