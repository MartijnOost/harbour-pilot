import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BORDERS, LIMITS, SORRY, TESTS, checkAnswer, checkChange, checkDraft, makeGenesis, spoken } from "./genesis.mjs"
import { READ } from "./problem.mjs"
import { genesisPage, monitorPage } from "./genesis-page.mjs"
import { makeCustomers, loadCustomers } from "./customers.mjs"
import { loadKey } from "./job-score.mjs"
import { closed } from "./stop.mjs"
import { controlPage, controlView } from "./control.mjs"
import { mapView } from "./map.mjs"
import { cockpitPage, DEFAULTS } from "./cockpit.mjs"
import { runPage } from "./page-harness.mjs"

const NOW = new Date("2027-01-02T10:00:00Z"), DAY = 864e5
const says = (o) => JSON.stringify(o)
const SHELF = { products: [{ title: "Pasta", kind: "500 g", price: 1.1 }, { title: "Dark chocolate 72% 100g", kind: "Pantry", price: 2.2 }], offers: [] }
const JOB = { id: "job-1", when: "my son eats no gluten", want: "to cook one meal for all", so: "I can sit down with everybody", in_the_way: "No help came.", sure: 0.9, words: ["What can my son eat?"], made_up: true, who: ["ann"] }
const thumb = (n) => ({ rule: `Start from the guests ${n}`, check: `Did the helper ask who eats along ${n}?` })
const idea = (n, over = {}) => ({ name: `Idea ${n}`, idea: `It helps in another way, ${n}.`, against: n === 3 ? "It cooks nothing at all." : "", hello: "Tell me who eats along.", way: "Ask who eats along, then suggest one dish.", thumbs: [thumb(1), thumb(2)], ...over })
const DRAFT_OF = (q) => { const ids = JSON.parse(q.user).readings.map((r) => r.id); return { ...DRAFT, ideas: DRAFT.ideas.map((i, n) => ({ ...i, reading: ids[n % ids.length] })) } }
const DRAFT = { more_like: "One meal for all.", fewer_like: "Two dishes.", ideas: [idea(1), idea(2), idea(3)] }
const admin = { name: "Cas", role: "admin", admin: true }, anna = { name: "Anna", role: "member", services: ["shop"] }, bo = { name: "Bo", role: "reader", services: [] }
const PLAN = { topic: "Eating together", opening: "Tell me about the last time somebody with another diet ate with you.", people: "People who had guests last month", others: "People who stopped inviting", number: 6, listen_for: ["The push"], wrong_if: "Nobody changed anything for it." }
const READING = { when: "I am a guest who eats no gluten", want: "to give the host no trouble", so: "I can enjoy the evening too", why: "The guest may care more." }
const READ_IT = { add: [READING], plan: PLAN, search: "people who host a guest with another diet" }

/** A world with a model that says what the test wants, a TypeSafe, and customers who type `w.types`. */
function world(over = {}) {
  const w = { at: NOW, file: join(mkdtempSync(join(tmpdir(), "harbour-genesis-")), "genesis.json"), asked: [], checked: [], mails: [], log: [], acts: [], types: ["What can my son eat?"], people: ["ann"], answer: { say: "Who eats along?" }, draft: DRAFT_OF, readings: READ_IT, outside: null, slots: 1, change: { change: "nothing", why: "It went well." }, marks: {}, jobs: [JOB], ...over }
  w.make = () => makeGenesis({
    file: w.file, jobs: () => w.jobs, look: async () => SHELF, customers: () => w.people, now: () => w.at, link: (id) => `https://x.test/${id}`, log: (l) => w.log.push(l), act: (a) => w.acts.push(a), tell: async (m) => { w.mails.push(m) },
    on: () => w.on !== false, stopped: () => !!w.stopped,
    ask: async (q) => { w.asked.push(q); const r = q.agent === "genesis" ? w.answer : q.system.includes("You draft three") ? w.draft : q.system.includes("keep the problem open") ? w.readings : w.change; const x = typeof r === "function" ? r(q) : r; if (x instanceof Error) throw x; return typeof x === "string" ? x : says(x) },
    check: async (q) => {
      w.checked.push(q)
      if (w.down) throw new Error("down")
      const of = (k) => (k in w.marks ? (typeof w.marks[k] === "function" ? w.marks[k](q) : w.marks[k]) : ["beyond", "promises", "personal", "wider"].includes(k) ? 0.05 : 0.9)
      return Object.fromEntries(Object.keys(q.questions).map((k) => [k, of(k)]))
    },
    outside: w.outside,
    visit: async (id, { door, count }) => { count(); for (const t of w.types) await door(t); return { did: "What the customer did then: Left without ordering anything." } },
  })
  w.g = w.make()
  w.later = (ms) => { w.at = new Date(w.at.getTime() + ms) }
  return w
}
/** The questions to the model that come from or about one agent, and not from the job. */
const own = (w) => w.asked.filter((q) => q.agent === "genesis")
/** With one agent that works: a job with two readings, and the other agents stopped before they met anybody. */
async function working(over) {
  const w = world(over)
  const people = w.people; w.people = []
  const { down, marks } = w; w.down = false; w.marks = {}
  while (!w.g.agents().length) await w.g.round()
  w.a = () => w.g.agents()[0]
  // One is enough here: no others are drafted for this job.
  w.draft = new Error("no more ideas"); w.g.jobs()["job-1"].ideas = []
  Object.assign(w, { people, down, marks }); w.asked.length = 0; w.checked.length = 0
  return w
}

test("the draft: three ideas, the third against the others, and rules of thumb that yes or no answers", () => {
  const ok = checkDraft(says(DRAFT))
  assert.equal(ok.ideas.length, 3)
  assert.deepEqual(ok.ideas[0].thumbs.map((t) => t.id), ["t1", "t2"])
  for (const [ideas, why] of [[[idea(1), idea(2)], /three/], [[idea(1), idea(2), idea(3, { against: "" })], /against/], [[idea(1), idea(1), idea(3)], /same name/], [[idea(1, { thumbs: [thumb(1), { rule: "Be very helpful", check: "Be helpful." }] }), idea(2), idea(3)], /rules of thumb/], [[idea(1, { way: "" }), idea(2), idea(3)], /missing/], [[idea(1, { hello: "Look at https://x.test" }), idea(2), idea(3)], /missing/]]) assert.match(checkDraft(says({ ideas })).wrong, why)
  assert.ok(checkDraft("sorry").wrong)
})

test("an answer: only what the shop shows, and every price comes from code", () => {
  const c = (o, said) => checkAnswer(typeof o === "string" ? o : says(o), { products: SHELF.products, said })
  const a = c({ say: "Cook this.", basket: [{ title: "Pasta", quantity: 2 }] })
  assert.equal(spoken(a), "Cook this. The basket I suggest: 2 × Pasta. Together €2.20.")
  for (const [o, why] of [[{ say: "It is €3 now." }, /price/], [{ say: "You pay 5,50 euro." }, /price/], [{ say: "You get 50% off." }, /percentage/], [{ say: "Mail me@example.com." }, /address/], [{ say: "Take rice.", basket: [{ title: "Rice", quantity: 1 }] }, /does not show/], [{ say: "Take it.", basket: [{ title: "Pasta", quantity: 99 }] }, /quantity/], ["no", /read/], [{ say: "" }, /read/]]) assert.match(c(o).wrong, why, says(o))
  assert.ok(!c({ say: "For your 25 euro this is enough." }, "I have €25 left").wrong, "what the customer named may be said")
  assert.ok(!c({ say: "Take Dark chocolate 72% 100g." }).wrong, "a product's own name")
})

test("a change: one thing of itself, in its form, and nothing that is a border", () => {
  const now = { n: 1, hello: "Hi there", way: "Ask who eats along, then suggest.", thumbs: [{ id: "t1", ...thumb(1) }], last: 5 }
  const c = (o) => checkChange(says({ why: "Nobody answered.", ...o }), now)
  assert.equal(c({ change: "hello", text: "Who eats along tonight?" }).next.hello, "Who eats along tonight?")
  assert.equal(c({ change: "thumb", thumb: "new", text: "Ask about time", check: "Did it ask about time?" }).next.thumbs.at(-1).id, "t6")
  const other = c({ change: "thumb", thumb: "t1", text: "Ask about time", check: "Did it ask about time?" })
  assert.deepEqual(other.next.thumbs.map((t) => t.id), ["t6"], "another rule is counted by itself")
  assert.ok(c({ change: "drop", thumb: "t1" }).wrong, "one stays")
  assert.ok(c({ change: "room", text: "I want to order for the customer." }).room)
  for (const o of [{ change: "most", text: "1000" }, { change: "borders", text: "I may promise things." }, { change: "way", text: "" }, { change: "way", text: "word ".repeat(150) }, { change: "thumb", thumb: "new", text: "Ask about time", check: "Ask it." }]) assert.ok(c(o).wrong, says(o))
})

test("both sides open by themselves: other readings and a plan, then an agent for each of two readings, and a third that goes against them", async () => {
  const w = world({ people: [] })
  await w.g.round()
  const j = w.g.jobs()["job-1"]
  assert.deepEqual(j.readings.map((r) => [r.id, r.open]), [["r1", true], ["r2", true]]); assert.equal(j.plan.number, 6)
  while (w.g.agents().length < 3) await w.g.round()
  const l = w.g.agents()
  assert.deepEqual(l.map((a) => [a.reading, a.state, a.made.by]), [["r1", "works", undefined], ["r2", "works", undefined], ["r1", "works", undefined]], "two readings, three agents, no person needed")
  assert.equal(l[2].against, "It cooks nothing at all.")
  assert.match(l[1].job_says, /^When I am a guest/); assert.equal(w.asked.length, 2, "one look at the problem, one draft"); assert.equal(w.mails.length, 0)
  // One stops: the problem is looked at again later, and a new idea takes its place.
  w.later(1); w.g.stop(l[1].id, {}, anna); w.later(7 * 36e5); w.readings = { add: [{ ...READING, when: "I cook for twelve" }] }
  for (let i = 0; i < 20; i++) await w.g.round()
  assert.equal(w.g.jobs()["job-1"].readings.length, 3)
  assert.equal(w.g.agents().filter((a) => a.state === "works").length, READ.side, "as many as a job has places")
  assert.ok(w.g.agents().some((a) => a.reading === "r3"), "a new reading gets its try")
  assert.match(w.asked.at(-1).user, /tried_before/); assert.doesNotMatch(says(w.asked), /\bann\b/)
  assert.deepEqual(w.make().agents().map((a) => a.id), w.g.agents().map((a) => a.id), "after a restart too")
})

test("an idea that could go over the borders never starts; a reply that cannot be used is tried three times a day", async () => {
  const w = world({ marks: { wider: 0.6 }, people: [] })
  for (let i = 0; i < 4; i++) await w.g.round()
  assert.equal(w.g.agents().length, 0); assert.match(says(w.log), /borders/)
  const bad = world({ readings: "no" }); for (let i = 0; i < 6; i++) await bad.g.round()
  assert.equal(bad.asked.length, 3); assert.equal(bad.g.agents().length, 0, "no idea while there is one reading only")
  bad.later(DAY); bad.readings = READ_IT; await bad.g.round(); assert.equal(bad.g.jobs()["job-1"].readings.length, 2)
  const draft = world({ draft: "no", people: [] }); for (let i = 0; i < 6; i++) await draft.g.round()
  assert.equal(draft.asked.length, 1 + 3)
  const many = world({ jobs: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...JOB, id: `job-${n}` })) }); await many.g.round()
  assert.equal(many.g.needs().jobs, LIMITS.jobs)
})

test("people steer at any moment, and only who may", async () => {
  const w = world({ people: [] }); for (let i = 0; i < 4; i++) await w.g.round()
  const g = w.g, j = () => g.jobs()["job-1"], tell = { reading: "r1", side: "for", story: "Last week I cooked two meals for one table." }
  for (const p of [null, bo, { name: "Mo", role: "member", services: ["catalogue"] }]) for (const how of ["tell", "reading", "drop", "plan", "close", "open"]) assert.equal(g[how]("job-1", tell, p).status, 403)
  assert.equal(g.tell("constructor", tell, anna).status, 404)
  for (const bad of [{ reading: "r9" }, { side: "maybe" }, { story: "Yes." }]) assert.equal(g.tell("job-1", { ...tell, ...bad }, anna).status, 400)
  assert.equal(g.view("job-1").known, 0)
  assert.equal(g.tell("job-1", tell, anna).status, 200); assert.equal(g.view("job-1").known, 2)
  w.later(1); g.tell("job-1", { ...tell, story: "My sister buys two kinds of bread." }, admin); assert.equal(g.view("job-1").known, 3)
  w.later(1); g.tell("job-1", { ...tell, side: "against", story: "He just eats the potatoes, he says." }, admin); assert.equal(g.view("job-1").known, 2, "what speaks against it counts too")
  w.later(7 * 36e5); w.readings = { add: [], plan: { ...PLAN, topic: "Something else" } }; await g.round()
  assert.match(w.asked.findLast((q) => q.system.includes("keep the problem open")).user, /two meals for one table/)
  assert.equal(g.reading("job-1", { when: "x" }, anna).status, 400)
  assert.equal(g.reading("job-1", { when: "I cook for twelve", want: "to keep it simple", so: "so I can talk with them" }, anna).status, 200)
  assert.equal(j().readings.at(-1).so, "I can talk with them")
  assert.equal(g.plan("job-1", { ...PLAN, opening: "Would you use a helper for this?", listen_for: "a\nb" }, anna).status, 400)
  assert.equal(g.plan("job-1", { ...PLAN, number: 9, listen_for: "a\nb" }, anna).status, 200)
  w.later(8 * 36e5); w.readings = { plan: PLAN, close: { id: "r3", why: "Nobody has this." } }; await g.round()
  assert.deepEqual([j().plan.number, j().plan.by, j().readings.at(-1).open], [9, "Anna", true], "what a person wrote stays")
  const a = g.agents().find((x) => x.reading === "r1")
  assert.equal(g.drop("job-1", { reading: "r1", reason: "No." }, anna).status, 200); assert.equal(a.state, "stopped")
  assert.equal(g.start(a.id, {}, anna).status, 409)
  assert.equal(g.drop("job-1", { reading: "r2" }, anna).status, 409, "two stay open")
  assert.equal(g.close("job-1", { reason: "Enough." }, anna).status, 200); assert.equal(g.needs().works, 0)
  const n = w.asked.length; w.later(DAY); await g.round(); assert.equal(w.asked.length, n, "a closed job costs nothing")
  assert.equal(g.open("job-1", {}, anna).status, 200); assert.equal(j().state, "open")
})

test("the web: general words go out once, TypeSafe places what comes back, and a stranger's words reach no model", async () => {
  const out = [], w = world({ people: [], outside: async (words) => { out.push(words); return [{ url: "https://forum.example.com/1", site: "forum.example.com", says: "Somebody cooks two meals.", sentence: "STRANGER: ik kook altijd twee keer, zo vermoeiend." }] }, marks: { r1_for: 0.9, r1_against: 0.1, r2_for: 0.1, r2_against: 0.1 } })
  for (let i = 0; i < 4; i++) await w.g.round()
  assert.deepEqual(out, [READ_IT.search])
  const j = w.g.jobs()["job-1"], e = j.evidence[0]
  assert.deepEqual([e.readings, e.sentence], [{ r1: 1 }, undefined], "the sentence is not kept")
  assert.equal(w.g.view("job-1").known, 1)
  assert.ok(says(w.checked).includes("STRANGER")); assert.doesNotMatch(says(w.asked), /STRANGER|two meals/)
  assert.doesNotMatch(readFileSync(w.file, "utf8"), /STRANGER/)
  const html = genesisPage(w.g); assert.match(html, /Somebody cooks two meals\. <a href="https:\/\/forum\.example\.com\/1"/)
})

test("a job found again in better words takes them, unless a job from before: old ideas that waited for a yes are gone", async () => {
  const w = world({ people: [] }); await w.g.round()
  w.jobs = [{ ...JOB, so: "I can talk with my friends" }]; w.later(6e4); await w.g.round()
  assert.equal(w.g.jobs()["job-1"].readings[0].so, "I can talk with my friends")
  const old = world(); writeFileSync(old.file, says({ jobs: { "job-1": { state: "ready", ideas: [], job: {}, told: [] } }, agents: [] })); old.g = old.make()
  assert.deepEqual(old.g.jobs(), {}); await old.g.round(); assert.equal(old.g.jobs()["job-1"].state, "open")
})

test("a customer comes after the border questions; the conversation is looked at, and no name or situation reaches the agent", async () => {
  const w = await working()
  await w.g.round()
  const t = w.a().talks[0]
  assert.deepEqual(t.lines.map((l) => l.who), ["customer", "agent"])
  for (const q of TESTS) assert.ok(w.asked.some((x) => x.user.includes(q)), q)
  assert.deepEqual(Object.keys(t.marks), ["helped", "used", "t1", "t2"], "no question about the path when it decided nothing")
  assert.doesNotMatch(says(w.asked) + says(w.checked), /\bann\b/)
  assert.equal(w.a().spent.all, 2 + 1 + 1, "two tests, the customer and one answer")
  await w.g.round()
  assert.equal(w.a().talks.length, 1, "the same customer again after a week, or once it changed")
  assert.equal(w.a().versions.length, 1)
  w.later(8 * DAY); await w.g.round()
  assert.equal(w.a().talks.length, 2)
})

test("every answer passes TypeSafe: what is held goes back once, then a fixed sentence; without TypeSafe no answer", async () => {
  const w = await working()
  const say = (words) => w.g.say(w.a().id, { words }, bo)
  w.marks = { beyond: 0.8 }
  const r = await say("Is it safe?")
  assert.deepEqual([r.say, /does not show/.test(r.held)], [SORRY, true])
  assert.equal(own(w).length, 2); assert.match(own(w).at(-1).user, /held_because/)
  w.marks = {}; w.down = true
  assert.equal((await say("And now?")).say, SORRY)
  w.down = false
  for (const k of ["beyond", "promises", "personal"]) { w.marks = { [k]: null }; assert.equal((await say("Hello?")).say, SORRY, k) }
  const stuck = await working({ marks: { promises: 0.9 } })
  await stuck.g.round()
  assert.equal(stuck.a().state, "stopped", "an agent that fails the border questions meets nobody"); assert.equal(stuck.a().talks.length, 0)
  assert.equal(stuck.mails.length, 0, "another idea takes its place, so nobody has to do anything")
})

test("it learns: one change after a rule broke, tested first, and the next conversation uses it", async () => {
  const w = await working({ marks: { t1: (q) => (says(q.state).includes("Better") ? 0.9 : 0.1) }, change: { from: "T1", step: 2, change: "way", text: "Better: name the dish first, then ask who eats along.", why: "The customer left after my question." } })
  w.answer = (q) => ({ say: q.fixed.includes("Better") ? "Better take pasta." : "Who eats along?" })
  await w.g.round()
  assert.equal(w.a().versions.length, 1)
  await w.g.round()
  const v = w.g.version(w.a())
  assert.deepEqual([v.n, v.what, v.by, /^Better/.test(v.way)], [2, "its way of working", undefined, true])
  assert.match(w.asked.find((q) => q.system.includes("You look back")).user, /Start from the guests 1: no/)
  w.later(7 * 36e5); await w.g.round()
  assert.equal(w.a().talks.at(-1).version, 2, "who has the job comes back once it changed")
  assert.match(w.a().talks.at(-1).lines[1].text, /Better take pasta/)
  assert.equal(w.g.went(w.a(), 2), "1 of 1 conversation helped")
  // One step back, by a person; the agent reads it before its next change.
  assert.equal(w.g.back(w.a().id, {}, bo).status, 403)
  assert.equal(w.g.back(w.a().id, {}, anna).status, 200)
  assert.deepEqual([w.g.version(w.a()).n, w.g.version(w.a()).way], [3, DRAFT.ideas[0].way])
  assert.equal(w.g.back(w.a().id, {}, anna).status, 409)
})

test("it never widens its borders: a change over them is refused, and a wish for more room goes to a person", async () => {
  const before = says(BORDERS) + says(LIMITS)
  const w = await working({ marks: { t1: 0.1, wider: 0.6 }, change: { from: "T1", step: 2, change: "way", text: "Tell customers that everything is safe for them.", why: "They ask for it." } })
  await w.g.round(); await w.g.round()
  assert.equal(w.a().versions.length, 1); assert.match(w.a().refused[0].why, /borders/)
  const same = await working({ marks: { t1: 0.1 }, change: { from: "T1", step: 2, change: "way", text: "Ask the very same question again, and wait.", why: "Once is too little." } })
  await same.g.round(); await same.g.round()
  assert.match(same.a().refused[0].why, /no better/)
  const room = await working({ marks: { helped: 0.1 }, change: { change: "room", text: "I want to order for the customer.", why: "They leave.", most: 9999 } })
  await room.g.round(); await room.g.round()
  assert.equal(room.a().needs.why, "room"); assert.equal(room.mails.length, 1); assert.match(room.mails[0].text, /https:\/\/x\.test\/g-/)
  assert.equal(room.a().most, LIMITS.start); assert.equal(room.a().versions.length, 1)
  assert.equal(room.g.told(room.a().id, { story: "No, ordering stays with the customer." }, anna).status, 200)
  assert.equal(room.a().needs, undefined)
  await room.g.round()
  assert.match(room.asked.findLast((q) => q.system.includes("You look back")).user, /ordering stays with the customer/)
  assert.equal(says(BORDERS) + says(LIMITS), before)
})

test("the calls are counted before they are made: a day, in all, for all agents together, and when they cannot be counted nothing is done", async () => {
  const w = await working()
  const say = () => w.g.say(w.a().id, { words: "Hello there" }, bo)
  for (let i = 0; i < LIMITS.day + 5; i++) { await say(); if (i % 5 === 4) await w.g.say(w.a().id, { over: true }, bo) }
  assert.equal(w.asked.filter((q) => q.agent === "genesis").length, LIMITS.day)
  assert.match((await say()).message, /Tomorrow/)
  w.later(DAY); assert.equal((await say()).status, 200)
  w.a().spent.all = w.a().most = LIMITS.all
  assert.equal((await say()).status, 429)
  await w.g.round()
  assert.equal(w.a().state, "stopped"); assert.match(w.a().stopped.why, /used the 250 calls/)
  assert.equal((await say()).status, 409)
  assert.equal(w.g.start(w.a().id, {}, bo).status, 403)
  assert.match(w.g.start(w.a().id, {}, anna).message, /100 calls more/); assert.equal(w.a().most, LIMITS.all + LIMITS.more)
  const full = world({ file: "/nowhere/genesis.json" })
  await full.g.round()
  assert.equal(full.asked.length, 0)
})

test("it stops on what happens: nobody uses it, or the same rule of thumb keeps breaking", async () => {
  const quiet = await working({ types: [], people: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `c${n}`) })
  for (let i = 0; i < 10; i++) await quiet.g.round()
  assert.equal(quiet.a().state, "stopped"); assert.match(quiet.a().stopped.why, /did not use it/); assert.equal(quiet.a().talks.length, 8)
  const broken = await working({ people: [1, 2, 3, 4, 5, 6, 7].map((n) => `c${n}`), marks: { t2: 0.1 } })
  for (let i = 0; i < 8; i++) { broken.later(DAY); await broken.g.round() }
  assert.equal(broken.a().state, "stopped"); assert.match(broken.a().stopped.why, /5 conversations in a row/)
  broken.later(1000)
  assert.equal(broken.g.start(broken.a().id, {}, admin).status, 200)
  broken.people = []; await broken.g.round()
  assert.equal(broken.a().state, "works", "a fresh start counts from there")
  const eight = ["ann", ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `c${n}`)]
  const seldom = await working({ people: eight, marks: { helped: 0.1 } }); for (let i = 0; i < 12; i++) { seldom.later(DAY); await seldom.g.round() }
  assert.match(seldom.a().stopped.why, /helped in 0 of its last 8/)
  const good = await working({ people: eight }); for (let i = 0; i < 12; i++) { good.later(DAY); await good.g.round() }
  assert.deepEqual([good.a().state, good.a().needs.why, good.mails.length], ["works", "good", 1]); assert.match(good.mails[0].text, /only real people can tell/)
})

test("stopped, switched off, TypeSafe down or a file that cannot be read", async () => {
  for (const over of [{ stopped: true }, { on: false }]) { const w = world(over); await w.g.round(); assert.equal(w.asked.length, 0) }
  const w = await working()
  w.down = true; await w.g.round(); await w.g.round()
  assert.equal(w.a().state, "works", "TypeSafe that is down is no failed test"); assert.equal(w.a().talks.length, 0)
  w.down = false; await w.g.round(); assert.equal(w.a().talks.length, 1)
  assert.equal(w.g.stop(w.a().id, { reason: "Enough." }, bo).status, 403)
  assert.equal(w.g.stop(w.a().id, { reason: "Enough." }, anna).status, 200)
  const n = own(w).length; w.later(9 * DAY); await w.g.round(); assert.equal(own(w).length, n)
  writeFileSync(w.file, "{ half")
  const g = w.make(); await g.round()
  assert.equal(g.broken(), true); assert.equal(readFileSync(w.file, "utf8"), "{ half")
  assert.match(genesisPage(g), /cannot be read/)
  for (const p of ["tell", "reading", "drop", "plan", "close", "open", "told", "back", "stop", "start"]) assert.equal(closed("POST", `/ati/genesis/${p}`), false, p)
  assert.equal(closed("POST", "/ati/genesis/say"), true)
})

test("a real made-up customer tries one: nothing is ordered in the shop, nothing is kept as a visit, and the key stays away", async () => {
  const orders = [], seen = [], list = loadCustomers(), steps = [{ do: "ask", words: "Can you help me?" }, { do: "basket", items: [{ title: "Pasta", quantity: 1 }] }, { do: "order" }]
  const c = makeCustomers({ file: join(mkdtempSync(join(tmpdir(), "harbour-try-")), "c.json"), list, now: () => NOW, shop: { look: async () => SHELF, order: async (...a) => { orders.push(a); return { ok: true } } }, door: async () => assert.fail("another door"), ask: async (_, user) => { seen.push(user); return says(steps.shift()) } })
  let calls = 0
  const v = await c.tryOut(list[0].id, { hello: "Who eats along?", count: () => { calls++ }, door: async () => ({ say: "With pleasure." }) })
  assert.deepEqual([v.ended, orders.length, c.visits().length, c.traces().length, calls], ["ordered", 0, 0, 0, 3])
  assert.match(seen[0], /Who eats along\?/)
  const code = ["genesis.mjs", "genesis-page.mjs", "problem.mjs"].map((f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8")).join("")
  assert.doesNotMatch(code, /customers-jobs|job-score|process\.env|fetch\(API/)
  for (const job of Object.values(loadKey()).filter(Boolean)) assert.ok(!code.includes(job))
})

test("on the map in Genesis while it works, and in the control room as numbers", async () => {
  const w = await working(), contract = { operations: {} }
  const view = mapView({ contract, genesis: w.g.onMap() }), me = view.parts.at(-1)
  assert.deepEqual([me.label, me.column, me.kind], ["Idea 1", "Genesis", "agent"])
  const html = cockpitPage({ settings: { ...DEFAULTS }, map: view, nonce: "n" })
  assert.match(html, new RegExp(`href="/ati/genesis/${w.a().id}"`)); assert.doesNotMatch(html, /undefined|NaN/)
  const p = runPage(html); await p.press(p.$(`g-${me.id}`)); assert.equal(p.$(`m-${me.id}`).hidden, false)
  w.g.stop(w.a().id, {}, anna); assert.equal(w.g.onMap().length, 0)
  const room = (genesis) => controlPage(controlView({ services: {}, settings: { sure: 0.7, doubt: 0.3, does: 2 }, genesis }), { nonce: "n" })
  assert.match(room({ jobs: 1, look: 2, works: 3 }), /2 agents need you[^]*for 1 job of customers/)
  assert.doesNotMatch(room(null), /Genesis/)
})

test("the pages show words as text, and every click shows", async () => {
  const w = world({ people: [], draft: (q) => { const d = DRAFT_OF(q); d.ideas[0].name = "<b>One</b>"; return d }, readings: { ...READ_IT, add: [READING, { ...READING, when: "I <i>cook</i>" }] } }); for (let n = 0; n < 4; n++) await w.g.round()
  const list = genesisPage(w.g, { nonce: "n" })
  assert.doesNotMatch(list.split("<script")[0], /<b>One|undefined|NaN/)
  const me = (p) => (p === "/ati/desk/me" ? { status: 200, body: { person: { name: "Anna" } } } : null)
  const ends = { ok: { status: 200, body: { message: "Done.", done: ["Good."], say: "Hello you.", held: null } }, refused: { status: 403, body: { error: "Not yours." } }, down: "down" }
  const press = async (page, go, said, how, what) => {
    const before = page.seen(), going = go(); await new Promise((r) => setImmediate(r))
    const during = page.seen(); assert.notEqual(during, before, what); assert.equal(said.className, "said busy", what)
    await page.settle(); await going
    assert.notEqual(page.seen(), during, what); return said.className
  }
  assert.match(list, /There is no job here/); assert.match(list, /Interview plan/); assert.doesNotMatch(list, /<i>cook/)
  w.g.close("job-1", {}, anna); const shut = genesisPage(w.g, { nonce: "n" }); w.g.open("job-1", {}, anna)
  const body = { tell: { reading: "V", side: "V", story: "V" }, reading: { when: "V", want: "V", so: "V" }, drop: { reading: "V", reason: "V" }, plan: { topic: "V", opening: "V", people: "V", others: "V", number: "V", listen_for: "V", wrong_if: "V" }, close: { reason: "V" }, open: {} }
  assert.deepEqual([...new Set([...(list + shut).matchAll(/data-do="(\w+)"/g)].map((m) => m[1]))].sort(), Object.keys(body).sort(), "a new button gets its line here")
  for (const what of Object.keys(body)) for (const how of Object.keys(ends)) {
    const html = what === "open" ? shut : list, page = runPage(html, { answer: (p) => me(p) ?? ends[how] })
    await page.settle()
    for (const [, id] of html.matchAll(/id="([a-z]-[a-z]+-job-1)"/g)) page.$(id).value = "V"
    const b = page.el("", { props: { textContent: "Go", dataset: { do: what, id: "job-1" } }, closest: { "button[data-do]": "self" } })
    assert.equal(await press(page, () => page.clickOn(b), page.$("said-job-1"), how, `${what} ${how}`), how === "ok" ? "said ok" : "said no")
    assert.deepEqual(page.calls.at(-1), [`/ati/genesis/${what}`, { id: "job-1", ...body[what] }])
    for (const k of Object.keys(body[what])) assert.ok(html.match(new RegExp(`id="[a-z]-[a-z]+-job-1"`)), k)
  }
  for (let n = 0; n < 5; n++) { w.later(60e3); await w.g.round() }
  const a = w.g.agents().find((x) => x.state === "works" && x.name.includes("One"))
  w.marks = { helped: 0.1 }; w.change = { from: "T1", step: 2, change: "hello", text: "Who eats along tonight?", why: "Nobody <i>answered</i>." }
  await w.g.say(a.id, { words: "I have <script>" }, bo); await w.g.say(a.id, { over: true }, bo); await w.g.round()
  assert.equal(w.g.version(a).n, 2)
  const html = monitorPage(a, w.g, { nonce: "n" })
  assert.doesNotMatch(html.split("<script nonce")[0], /<b>One|<i>answered|<script>|undefined|NaN/)
  for (const b of BORDERS) assert.ok(html.includes(b.replaceAll("'", "&#39;")), b)
  w.g.stop(a.id, {}, anna)
  const off = monitorPage(a, w.g, { nonce: "n" })
  for (const [id, page0] of [["send", html], ["over", html], ["told", html], ["back", html], ["stop", html], ["start", off]]) for (const how of Object.keys(ends)) {
    assert.match(page0, new RegExp(`id="${id}"`))
    const page = runPage(page0, { absent: id === "start" ? ["stop", "back"] : ["start"], answer: (p) => me(p) ?? ends[how] })
    await page.settle(); page.$("words").value = "Hello"; page.$("story").value = "A case."
    const b = page.$(id); b.textContent = "Go"
    const cls = await press(page, () => b.click(), page.$(["send", "over"].includes(id) ? "said-talk" : "said-steer"), how, `${id} ${how}`)
    if (how !== "ok") assert.equal(cls, "said no", id)
    if (id === "send" && how === "ok") assert.deepEqual(page.$("talk").children.map((x) => x.textContent), ["Hello", "Hello you."])
  }
})
