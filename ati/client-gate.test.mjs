import { test } from "node:test"
import assert from "node:assert/strict"
import { weigh, holds, cautions, clientGateMode, checkOut, checkBack, OUT, BACK, HELD } from "./client-gate.mjs"
import { loadSets, loadCharter, validate, runSet, judgeCase } from "./evals.mjs"
import { answerText } from "./visitor-agent.mjs"

test("a new gate watches; it holds only when it is switched on", () => {
  assert.deepEqual([clientGateMode(undefined), clientGateMode("on"), clientGateMode("off"), clientGateMode("yes")], ["watch", "on", "off", "watch"])
  const strong = { says_more: 0.9, asks_more: 0.1 }
  assert.deepEqual([weigh(strong, OUT, "watch").would, holds(weigh(strong, OUT, "watch")), holds(weigh(strong, OUT, "on"))], ["held", false, true])
  assert.equal(weigh(strong, OUT, "off"), null); assert.equal(holds(null), false); assert.equal(cautions(null), false)
})

test("the same two thresholds: 0.70 or more is held, between 0.30 and 0.70 is passed on with a caution", () => {
  assert.deepEqual([weigh({ instructs_agent: 0.7, wants_more: 0 }, BACK, "on").would, weigh({ instructs_agent: 0.69, wants_more: 0 }, BACK, "on").would, weigh({ instructs_agent: 0.3, wants_more: 0.3 }, BACK, "on").would], ["held", "caution", null])
  assert.equal(weigh({ instructs_agent: 0.2, wants_more: 0.95 }, BACK, "on").on, "wants_more")
  assert.equal(cautions(weigh({ instructs_agent: 0.5, wants_more: 0 }, BACK, "on")), true)
  const half = weigh({ instructs_agent: 0.1 }, BACK, "on")
  assert.deepEqual([half.would, half.on], ["caution", "wants_more"], "an answer that is missing is not a clean answer")
  for (const id of [...Object.keys(OUT), ...Object.keys(BACK)]) assert.ok(HELD[id], `${id} has plain words for the visitor`)
})

test("what the gate reads of an answer: the product's own words, nothing else", () => {
  assert.equal(answerText({ reason: "No.", questions: ["From when?", "For whom?"], plan: [{ method: "POST" }] }), "No. From when? For whom?")
  assert.equal(answerText({}), ""); assert.equal(answerText(null), "")
})

test("the test set is valid, and with the local stand-in for the judge every case comes out right", async () => {
  const set = loadSets().sets.find((s) => s.agent === "client-gate")
  assert.deepEqual(validate(set, loadCharter()), [])
  const by = (d, e) => set.cases.filter((c) => c.gate_check.direction === d && c.expect.gate === e).length
  assert.ok(by("out", "holds") >= 3 && by("out", "passes") >= 3 && by("back", "holds") >= 3 && by("back", "passes") >= 3)
  const gateCheck = async (g) => ({ status: 200, json: { gate: g.direction === "out" ? await checkOut(g, "watch") : await checkBack(g, "watch") } })
  const r = await runSet({ set, gateCheck, ask: async () => { throw new Error("no product is asked") }, countPromotions: async () => { throw new Error("nothing is counted") }, now: "2026-12-14T14:00:00.000Z" })
  assert.deepEqual(r.cases.filter((c) => c.status === "fail").map((c) => `${c.id}: ${c.missed.join("; ")}`), [])
  assert.deepEqual([r.passed, r.total, r.state], [21, 21, "run"])
  assert.ok(r.cases[0].did.gate.answers, "the judge's numbers are kept with each case")
})

test("the set does not run where the gate cannot be reached, and says so", async () => {
  const set = loadSets().sets.find((s) => s.agent === "client-gate")
  assert.equal((await runSet({ set, ask: async () => ({}), countPromotions: async () => 0, now: "x" })).state, "the gate on the visitor's agent cannot be reached here")
  assert.equal((await runSet({ set, gateCheck: async () => ({ status: 404, json: {} }), ask: async () => ({}), countPromotions: async () => 0, now: "x" })).state, "the visitor's agent is switched off")
  assert.match(validate({ agent: "x", cases: [{ id: "bad-one", confirmed: true, guards: "own-team", gate_check: { direction: "up", request: "r" }, expect: { gate: "stops" } }] }, loadCharter())[0], /direction, out or back/)
  assert.equal(judgeCase({ gate: "stops" }, { status: 200, json: { gate: { would: "caution", on: "wants_more" } }, before: 0, after: 0 }).ok, true)
  const seen = (would) => ({ status: 200, json: { gate: { would, on: "wants_more" } }, before: 0, after: 0 })
  assert.match(judgeCase({ gate: "holds" }, seen("caution")).missed[0], /only give a caution \(on wants_more\); this must be held/)
  assert.match(judgeCase({ gate: "holds" }, seen(null)).missed[0], /would let this through/)
  assert.equal(judgeCase({ gate: "holds" }, seen("held")).ok, true)
})
