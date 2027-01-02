import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { LIMITS, SIZES, aboutJob, checkVariation, makeGenesis, sizeOf, valued } from "./genesis.mjs"
import { READ } from "./problem.mjs"
import { genesisPage, monitorPage } from "./genesis-page.mjs"

// Agents start small, and grow on the value TypeSafe sees in what happened (Martijn, 2 January 2027).
const DAY = 864e5, says = (o) => JSON.stringify(o), anna = { name: "Anna", role: "member", services: ["shop"] }
const JOB = { id: "job-1", when: "my son eats no gluten", want: "to cook one meal for all", so: "I can sit down with everybody", in_the_way: "No help came.", sure: 0.9, words: ["What can my son eat?"], made_up: true, who: ["c1"] }
const thumb = (n) => ({ rule: `Start from the guests ${n}`, check: `Did the helper ask who eats along ${n}?` })
const idea = (n, reading) => ({ reading, name: `Idea ${n}`, idea: `It helps in another way, ${n}.`, against: "It cooks nothing.", hello: "Tell me who eats along.", way: "Ask who eats along, then suggest one dish.", thumbs: [thumb(1), thumb(2)] })
const VARIATION = { name: "For the guest", idea: "It helps the guest in place of the host.", changed: "It speaks to the guest, not to the host.", why: "The customer spoke of what the guest wants.", wrong_if: "Guests leave without a word.", from: "T1", step: 1, hello: "Are you the guest tonight?", way: "Ask what the guest eats, then suggest one dish.", thumbs: [thumb(1), thumb(2)] }

function world(over = {}) {
  const w = { at: new Date("2027-01-02T10:00:00Z"), file: join(mkdtempSync(join(tmpdir(), "harbour-growth-")), "genesis.json"), asked: [], mails: [], n: 0, people: ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"], marks: {}, variation: () => ({ ...VARIATION, name: `${VARIATION.name} ${++w.n}` }), ideas: 1, ...over }
  w.make = () => makeGenesis({
    file: w.file, jobs: () => [JOB], look: async () => ({ products: [{ title: "Pasta", kind: "500 g", price: 1.1 }], offers: [] }), customers: () => w.people, now: () => w.at, tell: async (m) => { w.mails.push(m) },
    ask: async (q) => {
      w.asked.push(q)
      if (q.agent === "genesis") return says({ say: "Who eats along?" })
      if (q.system.includes("You draft three")) { const ids = JSON.parse(q.user).readings.map((r) => r.id); return w.ideas ? says({ more_like: "One meal.", fewer_like: "Two dishes.", ideas: [1, 2, 3].map((n) => idea(`${++w.n}`, ids[n % ids.length])) }) : "no" }
      if (q.system.includes("You draft one variation")) return says(w.variation())
      if (q.system.includes("keep the problem open")) return says({ add: [{ when: "I am a guest who eats no gluten", want: "to give the host no trouble", so: "I can enjoy the evening too", why: "The guest may care more." }], plan: { topic: "Eating together", opening: "Tell me about the last time somebody with another diet ate with you.", people: "People who had guests last month", others: "People who stopped inviting", number: 6, listen_for: ["The push"], wrong_if: "Nobody changed anything for it." } })
      return says({ change: "nothing", why: "It went well." })
    },
    check: async (q) => Object.fromEntries(Object.keys(q.questions).map((k) => [k, k in w.marks ? w.marks[k] : ["beyond", "promises", "personal", "wider"].includes(k) ? 0.05 : 0.9])),
    visit: async (_, { door, count }) => { count(); await door("What can my son eat?"); return { did: "What the customer did then: Left without ordering anything." } },
  })
  w.g = w.make(); w.later = (ms) => { w.at = new Date(w.at.getTime() + ms) }
  w.rounds = async (n, ms = DAY) => { for (let i = 0; i < n; i++) { await w.g.round(); w.later(ms) } }
  return w
}
/** One agent at work, and no new ideas next to it. */
async function one(over) {
  const w = world(over), people = w.people; w.people = []
  while (!w.g.agents().length) await w.g.round()
  w.ideas = 0; w.g.jobs()["job-1"].ideas = []; w.people = people; w.a = w.g.agents()[0]
  return w
}

test("value is what TypeSafe saw happen: closer, used, and steps that did not go astray", () => {
  const of = (marks) => valued({ marks })
  assert.ok(of({ helped: 0.9, used: 0.9 })); assert.ok(of({ helped: 0.9, used: 0.9, path: 0.9 }))
  for (const m of [undefined, {}, { helped: 0.9 }, { helped: 0.9, used: 0.5 }, { helped: 0.2, used: 0.9 }, { helped: 0.9, used: 0.9, path: 0.1 }]) assert.ok(!of(m), says(m))
  assert.deepEqual([0, 2, 3, 6, 7, 99].map((earned) => SIZES[sizeOf({ earned })][0]), ["Small", "Small", "Growing", "Growing", "Grown", "Grown"])
})

test("it starts small; conversations with value earn calls, once each, and never more than the most", async () => {
  const w = await one({ variation: () => "no" })
  assert.deepEqual([w.a.most, w.a.earned], [LIMITS.start, 0])
  await w.rounds(3)
  const n = w.a.talks.filter((t) => t.earned).length
  assert.ok(n >= 3); assert.deepEqual([w.a.earned, w.a.most], [n, LIMITS.start + n * LIMITS.earn])
  assert.ok(w.g.events().some((e) => e.kind === "grew" && e.id === w.a.id))
  w.a.most = LIMITS.all - 3; await w.rounds(3); assert.equal(w.a.most, LIMITS.all)
  assert.equal(w.make().agents()[0].earned, w.a.earned, "after a restart too")
  // A person who tries it is no customer: that earns nothing.
  const p = await one({ people: [] }); p.people = []
  await p.g.say(p.a.id, { words: "Hello there" }, anna); await p.g.say(p.a.id, { over: true }, anna); await p.rounds(2)
  assert.equal(p.a.earned, 0)
})

test("one that earns nothing uses its few calls and stops", async () => {
  const w = await one({ marks: { used: 0.1, helped: 0.5 } })
  w.a.spent.all = LIMITS.start - 4; await w.rounds(4)
  assert.deepEqual([w.a.state, w.a.most, w.a.earned], ["stopped", LIMITS.start, 0]); assert.match(w.a.stopped.why, /earned it no more/)
})

test("one that grew makes a variation: one thing changed, from a step, small again, and easy to follow", async () => {
  const w = await one()
  await w.rounds(6)
  const b = w.g.variations(w.a.id)[0]
  assert.ok(b); assert.deepEqual([b.most, b.parent.changed, b.parent.from.step, b.reading, b.state], [b.earned * LIMITS.earn + LIMITS.start, VARIATION.changed, 1, w.a.reading, "works"])
  const html = genesisPage(w.g, { nonce: "n" }), own = monitorPage(b, w.g, { nonce: "n" }), from = monitorPage(w.a, w.g, { nonce: "n" })
  assert.match(html, /What happened last/); assert.match(html, /It speaks to the guest, not to the host\./)
  assert.match(own, /It was wrong if/); assert.match(own, new RegExp(`/ati/genesis/${w.a.id}`)); assert.match(from, /Its variations/); assert.match(from, new RegExp(`/ati/genesis/${b.id}`))
  for (const h of [html, own, from]) assert.doesNotMatch(h, /undefined|NaN/)
  // Variations stay within their number, for one agent and for the job.
  await w.rounds(25)
  const all = w.g.agents()
  for (const a of all) assert.ok(all.filter((x) => x.parent?.id === a.id).length <= SIZES[sizeOf(a)][2])
  assert.ok(all.filter((a) => a.parent && a.state === "works").length <= LIMITS.variations)
  assert.doesNotMatch(w.asked.map((q) => q.user).join(""), /"c\d"/, "no name of a customer reaches a model")
})

test("a variation over the borders, without its step, or that says nothing of what changed never starts", async () => {
  for (const over of [{ variation: () => ({ ...VARIATION, step: 99 }) }, { variation: () => ({ ...VARIATION, changed: "" }) }, { variation: () => ({ ...VARIATION, hello: "Look at https://x.test" }) }]) {
    const w = await one(over); await w.rounds(8); assert.equal(w.g.variations(w.a.id).length, 0); assert.equal(w.a.state, "works")
  }
  const late = await one(); late.marks = { wider: 0.6 }; await late.rounds(8); assert.equal(late.g.variations(late.a.id).length, 0)
  const talks = { T1: { id: "c-1", steps: [{ n: 1, kind: "message", text: "Hello" }] } }
  assert.equal(checkVariation(says(VARIATION), talks).from.talk, "c-1")
  assert.match(checkVariation(says(VARIATION), talks, ["for the GUEST"]).wrong, /name/); assert.ok(checkVariation("sorry", talks).wrong)
})

test("new ideas keep their places next to variations, and agents that hardly met anybody are not passed over", async () => {
  const w = world(); await w.rounds(40, 36e5)
  const at = w.g.agents().filter((a) => a.state === "works")
  assert.ok(at.filter((a) => !a.parent).length >= READ.side - 1, "the places for new ideas are filled")
  assert.ok(w.g.agents().filter((a) => a.talks.length).length >= 5, "the calls do not all go to one")
  assert.ok(w.g.day().calls <= LIMITS.everybody)
})

test("used for something else than it was made for: a surprise, and the problem is read again with it", async () => {
  const w = await one({ marks: { helped: 0.1, used: 0.9 } }), before = w.asked.length
  await w.rounds(3, 7 * 36e5)
  assert.ok(w.g.events().some((e) => e.kind === "surprise")); assert.equal(w.a.earned, 0)
  const q = w.asked.slice(before).find((x) => x.system.includes("keep the problem open"))
  assert.ok(JSON.parse(q.user).used_for_something_else.length > 0)
})

test("the calls are spread over the day, and agents from before this change start small too", async () => {
  const w = await one(); w.at = new Date("2027-01-03T00:00:10Z"); await w.g.round(); const met = w.a.talks.length
  const s = JSON.parse(readFileSync(w.file, "utf8")); s.day.calls = 200; delete s.agents[0].earned; s.agents[0].most = 250
  writeFileSync(w.file, says(s)); w.g = w.make()
  assert.deepEqual([w.g.agents()[0].most, w.g.agents()[0].earned], [LIMITS.start, 0])
  w.later(3e5); await w.g.round(); assert.equal(w.g.agents()[0].talks.length, met)
  w.later(8 * 36e5); await w.g.round(); assert.equal(w.g.agents()[0].talks.length, met + 1)
})

test("only who has the job shows whether it helps: the others can surprise, and neither stop it nor teach it", async () => {
  const w = await one({ variation: () => "no" }), met = []
  // c1 has the job and is helped. All the others use it for something else.
  for (let i = 0; i < 24; i++) {
    const was = w.a.talks.length; w.marks = {}
    const own = !w.a.talks.length || w.at - Date.parse(w.a.talks.findLast((t) => t.customer === "c1").at) >= 6 * 36e5
    w.marks = own ? {} : { helped: 0.1 }
    await w.rounds(1, 2 * 36e5)
    if (w.a.talks.length > was) { const t = w.a.talks.at(-1); met.push(t.customer); assert.equal(t.customer === "c1", own) }
  }
  assert.ok(met.filter((c) => c === "c1").length >= 4, "who has the job comes again after six hours")
  assert.ok(met.filter((c) => c !== "c1").length >= 7); assert.ok(w.a.talks.some((t) => t.surprise))
  assert.equal(w.a.state, "works"); assert.ok(sizeOf(w.a) >= 1, "it grows on the customer who has the job")
  assert.ok(!aboutJob(w.a, { customer: "c2" })); assert.ok(aboutJob(w.a, { customer: "c1" })); assert.ok(aboutJob(w.a, {}), "a person who tries it")
  assert.equal(w.a.versions.length, 1, "nothing to learn from a customer without the job")
  const own = w.a.talks.filter((t) => t.customer === "c1" && t.marks).length
  assert.match(w.g.line(), new RegExp(`\\(${own} of ${own} who have the job\\)`))
  assert.equal(w.g.went(w.a, 1), `${own} of ${own} conversations helped`)
})

test("one that does not help who has the job still stops", async () => {
  const w = await one({ marks: { helped: 0.1, used: 0.9 } })
  w.a.most = LIMITS.all
  await w.rounds(30)
  assert.equal(w.a.state, "stopped"); assert.match(w.a.stopped.why, /helped in 0 of its last 8 conversations with somebody who has the job/)
})
