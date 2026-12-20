import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeRulesAgent, about, answeredMail, CONSEQUENCES, ANSWER, ANSWERED } from "./rules-agent.mjs"

const item = { id: "q1", name: "Promotions that run together", question: "May promotions together give more than the highest discount?", why: "A member got 37% off against a limit of 30%.", today: "yes", from: "a QA finding", if_yes: "They may add up.", if_no: "Together they stay within the highest discount." }
const view = {
  service: { label: "Promotions & Pricing" },
  rules: [{ name: "Maximum discount", rule: "A promotion gives at most the highest discount.", setting: "30%", checked: 12 }],
  waiting: [item, { id: "q2", name: "Stacking promotions", question: "Should two promotions add up beyond 30%?" }],
  other_services: ["Orders, picking and delivery"],
}
const file = () => join(mkdtempSync(join(tmpdir(), "agent-")), "a.json")
const reply = (o) => async () => JSON.stringify(o)
const good = { if_yes: ["A member can keep getting 37% off while the limit per promotion stays 30%."], if_no: ["The shop's code has to add up promotions before it accepts one."], related: [{ id: "q2", why: "It asks the same thing in other words." }, { id: "gone", why: "Not open." }] }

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
  assert.deepEqual(body.if_yes, [good.if_yes[0]])
  assert.deepEqual(body.related, [{ id: "q2", name: "Stacking promotions", why: "It asks the same thing in other words." }], "only a decision that is really open is linked")
  await agent.consequences(item, view)
  assert.equal(calls, 1)
  assert.equal((await makeRulesAgent({ file: f, model: async () => { calls++; return "{}" }, now: () => new Date("2026-12-19T10:00:00Z") }).consequences(item, view))[0], 200, "kept over a restart")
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
  const agent = makeRulesAgent({ file: file(), model: reply({ ...good, if_yes: ["This costs 4,200 euro a month in margin.", ...good.if_yes] }) })
  const [, body] = await agent.consequences(item, view)
  assert.deepEqual(body.if_yes, [good.if_yes[0]])
})

test("at most four points a rule, as plain sentences", async () => {
  const many = Array.from({ length: 7 }, (_, i) => `Point number ${"abcdefg"[i]} about the shop.`)
  const [, body] = await makeRulesAgent({ file: file(), model: reply({ if_yes: many, if_no: many }) }).consequences(item, view)
  assert.deepEqual([body.if_yes.length, body.if_yes[0], body.related], [4, "Point number a about the shop.", []])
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

const decisions = { ...view, waiting: [
  { id: "a1", kind: "decision", name: "Stacking promotions", question: "Should two promotions add up beyond 30%?", if_yes: "They may add up.", if_no: "They stay within 30% together." },
  { id: "b2", kind: "decision", name: "Campaign dates", question: "Are edited dates checked?", if_yes: "Edited dates are checked.", if_no: "Edited dates are not checked." },
  { id: "c3", kind: "review", name: "In review", question: "Q", if_yes: "Y", if_no: "N" },
] }
const rule = { name: "Promotions that run together", statement: "Whatever promotions run together, a customer never gets more than the highest discount for one promotion." }

test("a rule that comes into force is held against the open decisions; only open ones count, and nothing is decided", async () => {
  let got
  const f = file()
  const agent = makeRulesAgent({ file: f, now: () => new Date("2026-12-19T11:00:00Z"), model: async (system, user) => { got = { system, user: JSON.parse(user) }; return JSON.stringify({ answered: [
    { id: "a1", answer: "no", why: "Both say promotions together stay within the highest discount." },
    { id: "c3", answer: "yes", why: "In review, so not offered." },
    { id: "zz", answer: "yes", why: "Not open." },
    { id: "b2", answer: "maybe", why: "No clear answer." },
  ] }) } })
  assert.equal(agent.checked(rule.statement), false)
  const found = await agent.heldAgainst(rule, decisions)
  assert.equal(got.system, ANSWERED)
  assert.deepEqual(got.user.open_decisions.map((d) => d.id), ["a1", "b2"], "a decision in review is not offered")
  assert.deepEqual(found.map((a) => [a.id, a.value, a.statement]), [["a1", "no", "They stay within 30% together."]])
  assert.equal(agent.answered("a1").rule_name, "Promotions that run together")
  assert.equal(agent.answered("b2"), null)
  assert.equal(agent.checked(rule.statement), true)
  const again = makeRulesAgent({ file: f })
  assert.deepEqual([again.checked(rule.statement), again.answered("a1").value], [true, "no"], "kept over a restart")
})

test("without a model, or when the model fails, nothing is marked as held", async () => {
  assert.equal(await makeRulesAgent({ file: file() }).heldAgainst(rule, decisions), null)
  const broken = makeRulesAgent({ file: file(), model: async () => "sorry" })
  assert.equal(await broken.heldAgainst(rule, decisions), null)
  assert.equal(broken.checked(rule.statement), false, "tried again next time")
  const none = makeRulesAgent({ file: file(), model: reply({ answered: [] }) })
  assert.deepEqual([await none.heldAgainst(rule, decisions), none.checked(rule.statement)], [[], true])
})

test("the mail names the rule, each decision it answers with a link, and says nothing has changed", () => {
  const mail = answeredMail({ ...rule, service: "Promotions & Pricing" }, [{ id: "a1", name: "Stacking promotions", question: "Should two promotions add up beyond 30%?", statement: "They stay within 30% together.", why: "Both say the same." }], "https://ati.example")
  assert.equal(mail.kind, "triage")
  assert.equal(mail.subject, '[Rules desk] "Promotions that run together" already answers an open decision')
  assert.match(mail.text, /This rule is in force for Promotions & Pricing:/)
  assert.match(mail.text, /- Stacking promotions\n  Should two promotions add up beyond 30%\?\n  The draft rule that matches: They stay within 30% together\.\n  Why: Both say the same\.\n  Open it: https:\/\/ati\.example\/ati\/desk\/decision\/a1/)
  assert.match(mail.text, /Nothing has changed\. A named person still chooses, and a colleague reviews\./)
  assert.match(answeredMail(rule, [{ id: "a" }, { id: "b" }]).subject, /already answers 2 open decisions/)
})

test("the history goes to the agent, and a number from it may be used", async () => {
  let got
  const history = { period: "the last 30 days", requests: { total: 14 }, asked_more_than_once: [{ asked: "10% off strawberries", times: 4 }] }
  const agent = makeRulesAgent({ file: file(), model: async (system, user) => { got = JSON.parse(user); return JSON.stringify({ if_yes: ["Asked 4 times in the last 30 days, so this changes a real flow of requests."], if_no: good.if_no, related: [] }) } })
  const [, body] = await agent.consequences(item, { ...view, history })
  assert.deepEqual(got.history, history)
  assert.deepEqual(body.if_yes, ["Asked 4 times in the last 30 days, so this changes a real flow of requests."])
})

test("what was worked out is worked out again the next day, so the history it used stays recent", async () => {
  let calls = 0, day = "2026-12-19"
  const agent = makeRulesAgent({ file: file(), now: () => new Date(`${day}T10:00:00Z`), model: async () => { calls++; return JSON.stringify(good) } })
  await agent.consequences(item, view); await agent.consequences(item, view)
  day = "2026-12-20"; await agent.consequences(item, view)
  assert.equal(calls, 2)
})
