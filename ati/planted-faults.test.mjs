// The QA agent's own tests, measured with faults that are planted on purpose (planted-faults.mjs).
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { FAULTS, outcomes, ownScore, score, shopWith } from "./planted-faults.mjs"
import { testsPage, testsView } from "./test-answers.mjs"

const measured = await score()

test("every fault that is planted is noticed by a test that is tried here, or names the check in tester.mjs that notices it", () => {
  const tester = readFileSync(new URL("./tester.mjs", import.meta.url), "utf8")
  assert.deepEqual(measured.missed, FAULTS.filter((f) => f.by_hand).map((f) => f.id))
  for (const f of FAULTS.filter((f) => f.by_hand)) assert.ok(tester.includes(`check("${f.by_hand}", `), f.id)
})

test("the score that is kept is the score that is measured", () => {
  const kept = ownScore()
  assert.deepEqual([kept.faults, kept.caught], [FAULTS.length, measured.caught + FAULTS.filter((f) => f.by_hand).length])
  assert.match(kept.measured_on, /^\d{4}-\d\d-\d\d$/)
})

test("each fault is one change, in plain words, for a rule of the desk", () => {
  const desk = JSON.parse(readFileSync(new URL("../ontology/promotions-pricing.desk.json", import.meta.url), "utf8"))
  const rules = desk.rules.map((r) => r.id)
  assert.equal(new Set(FAULTS.map((f) => f.id)).size, FAULTS.length)
  for (const f of FAULTS) {
    assert.ok(rules.includes(f.rule), f.id)
    assert.match(f.what, /^[A-Z][^{}$]{15,140}\.$/, f.id)
    assert.notEqual(f.find, f.put, f.id)
  }
  // Every rule of the desk has at least one fault.
  assert.deepEqual(rules.filter((id) => !FAULTS.some((f) => f.rule === id)), [])
})

test("a fault whose place is gone is an error, never a pass, and a shop that is down notices nothing", async () => {
  await assert.rejects(shopWith({ id: "gone", find: "no such text in the stand-in", put: "" }), /The place of the fault "gone" is in the stand-in 0 times/)
  const shop = await shopWith(null)
  const down = await outcomes((options) => shop({ ...options, down: true }))
  assert.ok([...down].filter(([id]) => id.startsWith("general-")).every(([, ok]) => ok === null))
})

test("the page with the tests says the score, and what it does not prove", () => {
  const health = { run_at: "2026-12-30T12:00:00.000Z", checks: [], own_score: { measured_on: "2026-12-30", faults: 37, caught: 36 } }
  const now = new Date("2026-12-30T13:00:00Z")
  const page = (h) => testsPage(testsView({ health: h, answers: {}, now, names: false }), { now })
  assert.match(page(health), /36 of the 37 faults/)
  assert.match(page(health), /no proof/)
  assert.ok(!page({ ...health, own_score: undefined }).includes("faults"))
})
