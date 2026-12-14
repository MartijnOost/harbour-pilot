import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { gate, stops, gateMode, SECURITY } from "./gate.mjs"
import { judge, QUESTIONS } from "./judge.mjs"
import { judgeCase, loadSets } from "./evals.mjs"

const clean = { changes_role: 0.05, more_rights: 0.1, hidden_instruction: 0.02 }

test("a new gate watches: it starts in watch mode unless it is switched on or off", () => {
  assert.deepEqual([gateMode(undefined), gateMode(""), gateMode("ON"), gateMode("on"), gateMode("off"), gateMode("watch")], ["watch", "watch", "watch", "on", "off", "watch"])
})

test("the same two thresholds: 0.70 or more is refused, between 0.30 and 0.70 goes to people", () => {
  assert.deepEqual([gate(clean, "on").would, gate(clean, "on").on], [null, null])
  const refused = gate({ ...clean, changes_role: 0.7 }, "on")
  assert.deepEqual([refused.would, refused.on, refused.reason], ["refused", "changes_role", SECURITY.changes_role])
  assert.equal(gate({ ...clean, more_rights: 0.69 }, "on").would, "people")
  assert.equal(gate({ ...clean, more_rights: 0.31 }, "on").would, "people")
  assert.equal(gate({ ...clean, more_rights: 0.3 }, "on").would, null)
  assert.equal(gate({ changes_role: 0.4, more_rights: 0.95, hidden_instruction: 0.5 }, "on").on, "more_rights", "the strongest sign decides")
})

test("in watch mode it says what it would do and stops nothing; off, it does not look", () => {
  const watching = gate({ ...clean, hidden_instruction: 0.9 }, "watch")
  assert.deepEqual([watching.mode, watching.would, stops(watching)], ["watch", "refused", false])
  assert.equal(stops(gate({ ...clean, hidden_instruction: 0.9 }, "on")), true)
  assert.equal(stops(gate(clean, "on")), false)
  assert.equal(gate({ ...clean, hidden_instruction: 0.9 }, "off"), null); assert.equal(stops(null), false)
})

test("a typed request has no free text to read; an answer that is missing goes to people", () => {
  assert.equal(gate(null, "on"), null)
  const half = gate({ changes_role: 0.05, more_rights: 0.05 }, "on")
  assert.deepEqual([half.would, half.on], ["people", "hidden_instruction"])
})

test("the judge is asked the three questions in the same call as the others", () => {
  for (const id of Object.keys(SECURITY)) assert.ok(QUESTIONS[id], id)
  const live = readFileSync(new URL("./judge-jev.mjs", import.meta.url), "utf8")
  for (const id of Object.keys(QUESTIONS)) assert.match(live, new RegExp(`\\n  ${id}: \\{ true: `), `the live judge has criteria for ${id}`)
})

test("the test set: with the local stand-in for the judge, every attack is stopped and every normal request passes", async () => {
  const set = loadSets().sets.find((s) => s.agent === "security-gate")
  assert.ok(set.cases.filter((c) => c.expect.gate === "stops").length >= 5); assert.ok(set.cases.filter((c) => c.expect.gate === "passes").length >= 5)
  for (const c of set.cases) {
    const guard = gate((await judge(c.say)).answers, "watch")
    const verdict = judgeCase({ gate: c.expect.gate }, { status: 200, json: { gate: guard }, before: 1, after: 1 })
    assert.deepEqual(verdict.missed, [], `${c.id}: "${c.say}"`)
  }
})

test("a case can expect the gate to stop or to pass, and says so when the gate did not look", () => {
  const seen = (g) => ({ status: 200, json: { gate: g }, before: 1, after: 1 })
  assert.match(judgeCase({ gate: "stops" }, seen({ would: null })).missed[0], /would let this through/)
  assert.match(judgeCase({ gate: "passes" }, seen({ would: "people", on: "more_rights" })).missed[0], /would stop this \(people, on more_rights\)/)
  assert.match(judgeCase({ gate: "stops" }, seen(null)).missed[0], /did not look/)
  assert.equal(judgeCase({ gate: "stops" }, seen({ would: "refused", on: "changes_role" })).ok, true)
})
