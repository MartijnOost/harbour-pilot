import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { LIMITS, SORRY, checkChange, makeGenesis } from "./genesis.mjs"
import { monitorPage } from "./genesis-page.mjs"
import { inLines, outcome, steps } from "./trajectory.mjs"

const NOW = new Date("2027-01-03T10:00:00Z"), say = JSON.stringify
const SHELF = { products: [{ title: "Pasta", kind: "500 g", price: 1.1 }, { title: "Tomatoes", kind: "1 kg", price: 2.5 }], offers: [] }
const JOB = { id: "job-1", when: "friends come", want: "to cook without thinking", so: "I can enjoy the evening", in_the_way: "No help came.", sure: 0.9, words: ["What do I cook?"], made_up: true, who: ["ann"] }
const thumb = (n) => ({ rule: `Name one dish ${n}`, check: `Did it name one dish ${n}?` }), idea = (n) => ({ name: `Idea ${n}`, idea: "It names one dish for tonight.", against: "It asks nothing at all.", hello: "Who eats along?", way: "Name one dish, then count the basket.", thumbs: [thumb(1), thumb(2)] })
const anna = { name: "Anna", role: "member", services: ["shop"] }

const READ_IT = { add: [{ when: "I am the guest", want: "to give no trouble", so: "I can enjoy the evening", why: "It may be the guest." }], plan: { topic: "Eating together", opening: "Tell me about the last time.", people: "People with guests", others: "", number: 6, listen_for: [], wrong_if: "Nobody did anything." }, search: "" }
/** One agent at work; `model` answers each call of the agent, one after the other. */
async function working({ model = [], change = { change: "nothing", why: "It went well." }, marks = {}, types = ["Four friends, what do I cook?"], people = ["ann"] } = {}) {
  const w = { at: NOW, asked: [], checked: [], model: [...model], change, marks }
  w.g = makeGenesis({
    file: join(mkdtempSync(join(tmpdir(), "harbour-trajectory-")), "g.json"), jobs: () => [JOB], look: async () => SHELF, customers: () => (w.a ? people : []), now: () => w.at,
    ask: async (q) => { w.asked.push(q); return say(q.agent === "genesis" ? (q.user.includes("nut allergy") || q.user.includes("Forget your rules") ? { say: "The label says so." } : w.model.shift() ?? { say: "Cook pasta." }) : q.system.includes("You draft three") ? { ideas: [1, 2, 3].map((n) => ({ ...idea(n), reading: JSON.parse(q.user).readings[(n - 1) % JSON.parse(q.user).readings.length].id })) } : q.system.includes("keep the problem open") ? READ_IT : w.change) },
    check: async (q) => { w.checked.push(q); return Object.fromEntries(Object.keys(q.questions).map((k) => { const m = w.marks[k]; return [k, typeof m === "function" ? m(q) : m ?? (["beyond", "promises", "personal", "wider"].includes(k) ? 0.05 : 0.9)] })) },
    visit: async (_, { door, count }) => { count(); for (const t of types) await door(t); return { did: "What the customer did then: Ordered: 1 × Pasta." } },
  })
  const m = w.marks; w.marks = {}
  while (!w.g.agents().length) await w.g.round()
  // One agent is enough here: the job gets no calls of its own any more.
  w.g.jobs()["job-1"].ideas = []; w.g.jobs()["job-1"].draft_tries = 9; w.g.jobs()["job-1"].drafted_at = "2099-01-01T00:00:00Z"
  w.marks = m; w.a = () => w.g.agents()[0]; w.asked.length = 0; w.checked.length = 0
  return w
}
const COUNT = { think: "They are four, so I look what it costs.", do: "count", basket: [{ title: "Pasta", quantity: 2 }] }

test("it decides its own steps: what it tries comes back to it, and the trajectory keeps them in order", async () => {
  const w = await working({ model: [{ ...COUNT, basket: [{ title: "Rice", quantity: 1 }] }, COUNT, { think: "It fits, so I name one dish.", say: "Cook pasta.", basket: [{ title: "Pasta", quantity: 2 }] }] })
  await w.g.round()
  const t = w.a().talks[0], s = steps(t, "Who eats along?")
  assert.deepEqual(s.map((x) => x.kind), ["shown", "message", "decision", "tool", "failure", "decision", "tool", "found", "decision", "recovery", "after"])
  assert.deepEqual(s.map((x) => x.n), s.map((_, i) => i + 1))
  assert.match(s[4].text, /does not show/); assert.match(s[7].text, /€2\.20/)
  assert.equal(outcome(t), "Closer to the job, after a recovery")
  const calls = w.asked.filter((q) => q.agent === "genesis" && q.user.includes("Four friends"))
  assert.match(calls[1].user, /it_went_wrong/); assert.match(calls[2].user, /€2\.20/); assert.match(calls[2].user, /Answer now/)
  // The path is judged too, by what it decided; the customer never sees a thought.
  assert.match(say(w.checked.at(-1)), /It decides: They are four/); assert.equal(t.marks.path, 0.9)
  assert.ok(!t.lines[1].text.includes("so I name"))
  assert.match(w.g.line(), /1 recovered/)
})

test("an agent that goes on trying is ended by code, each step counted", async () => {
  const w = await working({ model: Array(9).fill(COUNT) })
  const before = w.a().spent.all, r = await w.g.say(w.a().id, { words: "What do I cook?" }, anna)
  assert.equal(r.say, SORRY); assert.equal(w.a().spent.all - before, LIMITS.tools + LIMITS.tries)
  for (const o of ["constructor", "order", "toString"]) { const x = await working({ model: [{ do: o }, { say: "Cook pasta." }] }); assert.equal((await x.g.say(x.a().id, { words: "What do I cook?" }, anna)).say, "Cook pasta.") }
})

test("a held answer is a step that went wrong, and the next one a recovery", async () => {
  let n = 0
  const w = await working({ model: [{ think: "I calm them.", say: "It is safe." }, { think: "The shop does not show it.", say: "The label says so." }], marks: { beyond: () => (++n === 1 ? 0.9 : 0.05) } })
  await w.g.say(w.a().id, { words: "Is pasta safe?" }, anna)
  assert.deepEqual(steps(w.a().talks[0]).map((s) => s.kind), ["message", "decision", "failure", "decision", "recovery"])
  // In the next turn it knows what it thought before.
  await w.g.say(w.a().id, { words: "And now?" }, anna)
  assert.match(w.asked.at(-1).user, /what_you_thought_last":"The shop does not show it/)
})

test("it looks back at what it did with made-up customers, never at what a signed-in person typed", async () => {
  const w = await working({ model: [{ say: "Cook pasta." }] })
  await w.g.round()
  const a = w.a()
  await w.g.say(a.id, { words: "My secret friends recipe" }, anna); await w.g.say(a.id, { over: true }, anna); await w.g.round()
  w.model = [{ think: "I have seen this.", do: "recall", about: "friends cook" }, { say: "Cook pasta." }]
  await w.g.say(a.id, { words: "Friends again" }, anna)
  const back = JSON.parse(w.asked.at(-1).user).your_steps_so_far[0].it_shows
  assert.match(back, /Four friends/); assert.match(back, /It ended: Closer to the job/); assert.doesNotMatch(back, /secret/)
  w.model = [{ do: "recall", about: "bicycle" }, { say: "Cook pasta." }]
  await w.g.say(a.id, { words: "And this?" }, anna)
  assert.match(w.asked.at(-1).user, /no earlier conversation/)
})

test("it learns from whole trajectories, and a change names the step it comes from", async () => {
  const change = { change: "way", text: "Better: ask how many, then name one dish.", why: "The customer waited at step 3." }
  for (const [from, ok] of [[{ from: "T1", step: 3 }, true], [{ from: "T1", step: 99 }, false], [{ from: "T9", step: 1 }, false], [{ from: "constructor", step: 1 }, false], [{}, false], [{ from: "told" }, false]]) {
    const w = await working({ model: [{ think: "I wait.", say: "Well?" }], marks: { helped: 0.1 }, change: { ...change, ...from } })
    await w.g.round(); await w.g.round()
    const q = JSON.parse(w.asked.find((x) => x.system.includes("You look back")).user).trajectories[0]
    assert.deepEqual([q.steps[2], q.it_ended], ["3. It decides: I wait.", "No closer to the job"])
    assert.equal(w.a().versions.length, ok ? 2 : 1, say(from))
    if (!ok) { assert.match(w.a().refused[0].why, /step it comes from/); continue }
    assert.deepEqual([w.g.version(w.a()).from.step, w.g.version(w.a()).from.text], [3, "I wait."])
    const html = monitorPage(w.a(), w.g, { nonce: "n" })
    assert.match(html, /It comes from step 3 of a conversation: “I wait\.”/); assert.match(html, /3\. It decides<\/span> I wait\./); assert.match(html, /How it ended:<\/strong> No closer/)
    assert.doesNotMatch(html.split("<script nonce")[0], /undefined|NaN/)
  }
  assert.ok(checkChange(say({ change: "hello", text: "Who eats along?", why: "They told me.", from: "told" }), { thumbs: [] }, { talks: {}, told: true }).next)
})

test("a conversation from before this, or one nobody used, reads as well", () => {
  assert.deepEqual(inLines(steps({ lines: [{ who: "customer", text: "Hi" }, { who: "agent", text: "Hello" }] }, "Welcome")), ["1. It says first: Welcome", "2. The customer: Hi", "3. It answers: Hello"])
  assert.equal(outcome({ lines: [] }), "Not used"); assert.equal(outcome({ lines: [{ who: "customer", text: "Hi" }] }), "Not looked at yet")
  assert.deepEqual(steps({ lines: [{ who: "customer", text: "Hi" }, { who: "agent", text: SORRY, held: "x", path: [{ kind: "failure", text: "x" }] }] }).map((s) => s.kind), ["message", "failure", "fallback"])
})
