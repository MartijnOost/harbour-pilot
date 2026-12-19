import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeRulesAgent, about, CONSEQUENCES, ANSWER } from "./rules-agent.mjs"

const item = { id: "q1", name: "Promotions that run together", question: "May promotions together give more than the highest discount?", why: "A member got 37% off against a limit of 30%.", today: "yes", from: "a QA finding", if_yes: "They may add up.", if_no: "Together they stay within the highest discount." }
const view = {
  service: { label: "Promotions & Pricing" },
  rules: [{ name: "Maximum discount", rule: "A promotion gives at most the highest discount.", setting: "30%", checked: 12 }],
  waiting: [item, { id: "q2", name: "Stacking promotions", question: "Should two promotions add up beyond 30%?" }],
  other_services: ["Orders, picking and delivery"],
}
const file = () => join(mkdtempSync(join(tmpdir(), "agent-")), "a.json")
const reply = (o) => async () => JSON.stringify(o)
const good = { if_yes: [{ point: "A member can keep getting 37% off while the limit per promotion stays 30%.", touches: "customers" }], if_no: [{ point: "The shop's code has to add up promotions before it accepts one.", touches: "the shop's code" }], related: [{ id: "q2", why: "It asks the same thing in other words." }, { id: "gone", why: "Not open." }] }

test("the agent is given the decision, the rules in force and the other open decisions, and nothing about people", () => {
  const a = about(item, { ...view, people: [{ name: "Martijn" }] })
  assert.deepEqual(Object.keys(a), ["service", "decision", "rules_in_force", "other_open_decisions", "other_services"])
  assert.deepEqual(a.other_open_decisions, [{ id: "q2", name: "Stacking promotions", question: "Should two promotions add up beyond 30%?" }])
  assert.doesNotMatch(JSON.stringify(a), /Martijn/)
})

test("its instructions say: no favourite, only what it is given, no number of its own", () => {
  for (const text of [CONSEQUENCES, ANSWER]) assert.match(text, /Name no favourite[^]*|Use no number that is not in what you are given/)
  assert.match(CONSEQUENCES, /Name no favourite and give no advice/)
  assert.match(ANSWER, /decide nothing: the people choose/)
})

test("what each rule would change is worked out once and kept until the decision changes", async () => {
  let calls = 0
  const f = file()
  const agent = makeRulesAgent({ file: f, model: async () => { calls++; return JSON.stringify(good) }, now: () => new Date("2026-12-19T10:00:00Z") })
  const [status, body] = await agent.consequences(item, view)
  assert.equal(status, 200)
  assert.deepEqual(body.if_yes, [{ point: good.if_yes[0].point, touches: "customers" }])
  assert.deepEqual(body.related, [{ id: "q2", name: "Stacking promotions", why: "It asks the same thing in other words." }], "only a decision that is really open is linked")
  await agent.consequences(item, view)
  assert.equal(calls, 1)
  assert.equal((await makeRulesAgent({ file: f, model: async () => { calls++; return "{}" } }).consequences(item, view))[0], 200, "kept over a restart")
  assert.equal(calls, 1)
  await agent.consequences({ ...item, if_no: "Another wording." }, view)
  assert.equal(calls, 2, "a changed draft rule is worked out again")
})

test("two people opening the same decision cause one piece of work", async () => {
  let calls = 0
  const agent = makeRulesAgent({ file: file(), model: async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return JSON.stringify(good) } })
  const [a, b] = await Promise.all([agent.consequences(item, view), agent.consequences(item, view)])
  assert.deepEqual([a[0], b[0], calls], [200, 200, 1])
})

test("a point with a number the desk does not hold is left out", async () => {
  const agent = makeRulesAgent({ file: file(), model: reply({ ...good, if_yes: [{ point: "This costs 4,200 euro a month in margin.", touches: "customers" }, ...good.if_yes] }) })
  const [, body] = await agent.consequences(item, view)
  assert.deepEqual(body.if_yes.map((p) => p.point), [good.if_yes[0].point])
})

test("at most four points a rule, and an unknown label is dropped", async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ point: `Point number ${"abcdefg"[i]} about the shop.`, touches: "made up" }))
  const [, body] = await makeRulesAgent({ file: file(), model: reply({ if_yes: many, if_no: many }) }).consequences(item, view)
  assert.deepEqual([body.if_yes.length, body.if_yes[0].touches, body.related], [4, "", []])
})

test("without a model, with a limit, or with an unreadable reply it says so and keeps nothing", async () => {
  assert.deepEqual(await makeRulesAgent({ file: file() }).consequences(item, view), [503, { error: "The rules agent is not connected here." }])
  assert.equal((await makeRulesAgent({ file: file(), model: async () => { throw Object.assign(new Error("x"), { limit: true }) } }).consequences(item, view))[0], 429)
  const broken = makeRulesAgent({ file: file(), model: async () => "sorry" })
  assert.equal((await broken.consequences(item, view))[0], 502)
  assert.equal(broken.held(item, view), null)
  assert.equal((await makeRulesAgent({ file: file(), model: reply({ if_yes: [], if_no: good.if_no }) }).consequences(item, view))[0], 502)
})

test("it answers a question from what the desk holds, and holds back an answer with a figure of its own", async () => {
  let got
  const agent = makeRulesAgent({ file: file(), model: async (system, user) => { got = JSON.parse(user); return JSON.stringify({ say: "Promotions that already run keep their 30% limit each." }) } })
  assert.deepEqual(await agent.answer(item, view, "  ", []), [400, { error: "Type your question first." }])
  const [status, body] = await agent.answer(item, view, "What happens to promotions that already run?", [{ who: "person", text: "Earlier question" }, { who: "agent", text: "Earlier answer" }])
  assert.deepEqual([status, body], [200, { say: "Promotions that already run keep their 30% limit each." }])
  assert.deepEqual([got.question, got.conversation.map((m) => m.who)], ["What happens to promotions that already run?", ["person", "you"]])
  const [, held] = await makeRulesAgent({ file: file(), model: reply({ say: "About 250 promotions are affected." }) }).answer(item, view, "How many promotions?", [])
  assert.equal(held.held_back, true)
  assert.doesNotMatch(held.say, /250/)
})
