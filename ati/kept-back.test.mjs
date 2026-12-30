/**
 * A check a person wrote, or an example of a rule, that shows a way past a rule: the open report says that there is
 * one and not which (Martijn's choice of 30 Dec 2026 for proposed tests, followed for the older checks).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { keepBack, withWords, BROKEN, BROKEN_SEEN } from "./kept-back.mjs"
import { keptNow, readKept, forReport, forDraft, WITHHELD } from "./proposed-tests.mjs"
import { testsView, testsPage } from "./test-answers.mjs"
import { tryExample } from "./rule-examples.mjs"
import { deskView } from "./desk.mjs"
import { deskRegister } from "./desk.mjs"
import { explore } from "./explorer.mjs"
import { askGeneral } from "./general-questions.mjs"
import { promotionShop } from "./standin-promotions.mjs"

const T0 = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(T0) + n * 36e5).toISOString()
const tmp = () => join(mkdtempSync(join(tmpdir(), "kept-back-")), "kept.json")
const TITLE = "A promotion above 30% is refused", SEEN = "Expected 400, the API answered 200 and created promotion TESTER-X-1"
const past = (over = {}) => ({ id: "rule-max-percentage", kind: "rule", owner: "Promotions & Pricing", title: TITLE, status: "fail", evidence: SEEN, past: true, first_failed: T0, last_run: T0, ...over })
const holds = { id: "contract-list", kind: "contract", owner: "Promotions & Pricing", title: "The list answers", status: "pass", evidence: null, first_failed: null, last_run: T0 }
const tellsNothing = (v) => { for (const t of [TITLE, SEEN, "rule-max-percentage", "30%", "TESTER-X"]) assert.ok(!JSON.stringify(v).includes(t), t) }

test("the report gets a name and sentences that say nothing, and the words stay for the team", () => {
  const file = tmp()
  const { checks, words } = keepBack([holds, past()], { file, now: T0 })
  assert.deepEqual(checks[0], holds)
  const c = checks[1]
  assert.match(c.id, /^finding-[0-9a-f]{10}$/)
  assert.deepEqual({ ...c, id: 0 }, { id: 0, kind: "rule", owner: "Promotions & Pricing", title: BROKEN, status: "fail", evidence: BROKEN_SEEN, withheld: true, first_failed: T0, last_run: T0 })
  tellsNothing(checks)
  assert.deepEqual(words[c.id], { title: TITLE, evidence: SEEN })
  for (const text of [BROKEN, BROKEN_SEEN]) assert.match(text, /^[A-Z].{20,220}\.$/)
})

test("the name stays the same over the runs, so an answer holds, and the date it began too", () => {
  const file = tmp()
  const one = keepBack([past()], { file, now: T0 }).checks[0]
  const two = keepBack([past({ first_failed: hour(1), last_run: hour(1) })], { file, now: hour(1) }).checks[0]
  assert.deepEqual([two.id, two.first_failed, two.last_run], [one.id, T0, hour(1)])
  // It holds again: its own name and words are for anyone, and nothing of it is kept as open.
  const good = past({ status: "pass", evidence: null, past: undefined, first_failed: null })
  assert.equal(keepBack([good], { file, now: hour(2) }).checks[0].title, TITLE)
  assert.equal(keptNow(file).tests.length, 0)
  const back = keepBack([past({ first_failed: hour(3) })], { file, now: hour(3) }).checks[0]
  assert.deepEqual([back.id, back.first_failed], [one.id, hour(3)])
})

test("a check that fails without an opening shows its words as before", () => {
  const plain = past({ past: undefined, evidence: "Expected 400, the API answered 502" })
  assert.deepEqual(keepBack([plain], { file: tmp(), now: T0 }), { checks: [plain], words: {} })
})

test("a list that cannot be read or written gives nothing away", () => {
  const file = tmp()
  writeFileSync(file, "{ not json")
  const { checks, words } = keepBack([past()], { file, now: T0 })
  tellsNothing(checks)
  assert.equal(words[checks[0].id].title, TITLE)
  assert.equal(readFileSync(file, "utf8"), "{ not json", "a file that cannot be read is not overwritten")
})

test("signed-in people read the words on the page; without a sign-in nobody does", () => {
  const file = tmp()
  const { checks } = keepBack([past()], { file, now: T0 })
  const view = (names) => testsView({ health: { run_at: T0, checks }, now: new Date(T0), kept: keptNow(file), names })
  assert.deepEqual([view(true).waiting[0].title, view(true).waiting[0].seen], [TITLE, SEEN])
  assert.deepEqual([view(true).proposed.length, view(true).in_turn], [0, 0], "it is a check, no proposed test")
  tellsNothing(view(false))
  assert.ok(!testsPage(view(false), { now: new Date(T0) }).includes("above 30%"))
})

test("the explorer and the general tests leave the list as it is", async () => {
  const file = tmp()
  const id = keepBack([past()], { file, now: T0 }).checks[0].id
  await explore({ admin: async () => ({ status: 400, json: {} }), remove: async () => {}, now: hour(1), answers: {}, file, tokens: {}, ids: {}, iso: () => T0, tried: [], rules: [], model: async () => "[]", judge: async () => 0 })
  const shop = promotionShop({ now: T0 })
  await askGeneral({ ...shop, now: hour(1), file, again: { tries: 1, pause: 1 } })
  assert.equal(readKept(file).kept_back["rule-max-percentage"].hidden, id)
})

test("the rules desk, which takes a sign-in, still says of an example that it is not true", () => {
  const file = tmp()
  const example = { id: "above", situation: "S.", action: "A.", result: "R." }
  const { checks } = keepBack([past({ id: "example-together-limit-above" })], { file, now: T0 })
  const desk = (health) => deskView({ register: deskRegister(), examples: { "together-limit": [example] }, health }).rules.find((r) => r.id === "together-limit").examples[0]
  assert.equal(desk({ checks }).held, null)
  assert.deepEqual([desk(withWords({ checks }, file)).held, desk(withWords({ checks }, file)).got], [false, SEEN])
  assert.equal(withWords(null, file), null)
})

test("what the QA agent observed of it is not in the report either, nor in the draft anyone can read", () => {
  const seen = [{ tried: "create a promotion of 31%", as: "a brand team", api: 200, said: "accepted", past: true }, { tried: "read the list", as: "a brand team", api: 200, said: "accepted" }]
  assert.deepEqual(forReport(seen), [{ tried: WITHHELD, as: "a brand team", api: 200, said: null }, seen[1]])
  assert.deepEqual(forDraft(seen), [seen[1]])
})

test("an example shows a way past its rule only when the shop did what must be refused", async () => {
  const example = (expect, value) => ({ run: { kind: "promotion", running: [], make: { brand: "fresh", value, days: [1, 5] }, expect } })
  const tryOn = async (e, how = {}) => { const shop = promotionShop({ now: T0, ...how }); return tryExample(e, { ...shop, now: new Date(T0), again: { tries: 1, pause: 1 } }) }
  assert.equal((await tryOn(example("refused", 45), { max: 60 })).past, true)
  assert.equal((await tryOn(example("allowed", 45))).past, undefined)
  assert.equal((await tryOn(example("refused", 45))).past, undefined)
})
