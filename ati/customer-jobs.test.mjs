import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkJob, makeJobs, visitLines } from "./customer-jobs.mjs"
import { WATCH, eventsOf, lookBack } from "./watch.mjs"

const NOW = new Date("2027-01-02T10:00:00Z")
const visit = (id, words = "What can my son eat at the party?", over = {}) => ({ id, at: NOW.toISOString(), made_up: true, shelf: ["Pasta"], did: words ? [{ did: "ask", words, answer: "No part does that." }] : [{ did: "basket", items: [{ title: "Pasta", quantity: 1 }], total: 2 }, { did: "order", items: [{ title: "Pasta", quantity: 1 }], total: 2 }], ended: words ? "left" : "ordered", basket: [], ...over })
const JOB = { when: "my son goes to a party", want: "to know he can eat there", so: "I can let him just join in", in_the_way: "The shop could not tell.", words: ["my son eat at the party"] }
const answer = (o) => JSON.stringify(o)

function world(visits, replies, { sure = { shown: 0.9, undone: 0.9, progress: 0.9 }, ...more } = {}) {
  const w = { asks: [], checks: [], log: [], visits, sure, file: join(mkdtempSync(join(tmpdir(), "harbour-jobs-")), "customer-jobs.json"), replies: [...replies] }
  w.make = () => makeJobs({
    file: w.file, traces: () => w.visits, now: () => NOW, log: (l) => w.log.push(l),
    ask: async (q) => { w.asks.push(q); const r = w.replies.shift(); if (r instanceof Error) throw r; return answer(r) },
    check: async (q) => { w.checks.push(q); if (!w.sure) throw new Error("down"); return w.sure }, ...more,
  })
  w.j = w.make()
  return w
}

test("a draft is held to the customer's own words, letter for letter, and to its form", () => {
  const v = visit("v-1")
  assert.deepEqual(checkJob(answer(JOB), v).job.words, JOB.words)
  assert.match(checkJob(answer({ ...JOB, words: ["my son is ill"] }), v).wrong, /did not type/)
  assert.match(checkJob(answer({ ...JOB, words: [] }), v).wrong, /none of the customer's words/)
  assert.match(checkJob(answer({ ...JOB, want: "to feed 12 children" }), v).wrong, /number/)
  assert.match(checkJob(answer({ ...JOB, so: "I can see www.example.com" }), v).wrong, /address/)
  assert.match(checkJob(answer({ ...JOB, so: "" }), v).wrong, /missing/)
  assert.match(checkJob(answer({ same_as: "job-x", words: JOB.words }), v).wrong, /not found before/)
  assert.match(checkJob("no", v).wrong, /could not be read/)
  assert.equal(checkJob(answer({ ...JOB, words: [] }), visit("v-2", null)).wrong, undefined, "a customer who typed nothing cannot be quoted")
  assert.equal(checkJob(answer({ nothing_missing: "They got it." }), v).nothing, "They got it.")
})

test("a visit is read once, and a job that is sure enough starts a look", async () => {
  const w = world([visit("v-1")], [JOB])
  await w.j.run(); await w.j.run(); await w.make().run()
  assert.deepEqual([w.asks.length, w.checks.length], [1, 1])
  const [e] = w.j.events()
  assert.match(e.says, /When my son goes to a party, I want to know he can eat there, so I can let him just join in\./)
  assert.deepEqual([e.quotes, e.times, e.made_up], [JOB.words, 1, 1])
  assert.equal(eventsOf({ jobs: [e] }, WATCH, NOW).job.length, 1)
  assert.equal(eventsOf({ jobs: [e] }, { ...WATCH, made_up: false }, NOW).job.length, 0)
  const off = lookBack({ jobs: [e] }, { ...WATCH, starts: { ...WATCH.starts, job: false } }, NOW)
  assert.equal(off.looks, 0)
})

test("the lowest answer of TypeSafe counts, and below the bar nothing happens with the job", async () => {
  const w = world([visit("v-1")], [JOB], { sure: { shown: 0.95, undone: 0.2, progress: 0.9 } })
  await w.j.run()
  assert.equal(w.j.of("v-1").sure, 0.2)
  assert.deepEqual(w.j.events(), [])
})

test("when TypeSafe is down the job waits, and is looked at later without the model", async () => {
  const w = world([visit("v-1")], [JOB], { sure: null })
  await w.j.run()
  assert.equal(w.j.of("v-1").sure, null)
  w.sure = { shown: 1, undone: 1, progress: 1 }
  await w.j.run()
  assert.deepEqual([w.asks.length, w.j.events().length], [1, 1])
})

test("another customer with the same job counts with it, and a customer who misses nothing starts nothing", async () => {
  const w = world([visit("v-1")], [JOB])
  await w.j.run()
  const [{ id }] = w.j.all()
  w.visits = [...w.visits, visit("v-2", "My daughter is allergic"), visit("v-3", null)]
  w.replies = [{ same_as: id, words: ["daughter is allergic"] }, { nothing_missing: "Pasta was there and was ordered." }]
  await w.j.run()
  assert.deepEqual([w.j.all().length, w.j.all()[0].visits, w.j.events()[0].times], [1, 2, 2])
  assert.equal(w.j.of("v-3").outcome, "nothing")
  assert.match(w.asks.at(-1).user, new RegExp(id))
})

test("a reply that cannot be used is asked three times at most, and a limit counts for nothing", async () => {
  const w = world([visit("v-1")], Array(9).fill({ ...JOB, words: ["made up"] }))
  for (let i = 0; i < 5; i++) await w.j.run()
  assert.equal(w.asks.length, 3)
  assert.equal(w.j.of("v-1").outcome, "failed")
  const l = world([visit("v-1")], [Object.assign(new Error("limit"), { limit: true }), JOB])
  await l.j.run()
  assert.equal(l.j.of("v-1"), null)
  await l.j.run()
  assert.equal(l.j.events().length, 1)
  const s = world([visit("v-1")], [JOB], { stopped: () => true })
  await s.j.run()
  assert.equal(s.asks.length, 0)
})

test("a visit in lines says what was asked, answered, ordered and left", () => {
  assert.deepEqual(visitLines(visit("v-1")), ['Typed to the shop: "What can my son eat at the party?" The shop answered: "No part does that."', "Left without ordering anything."])
  assert.deepEqual(visitLines(visit("v-2", null)), ["Put in the basket: 1 × Pasta.", "Ordered: 1 × Pasta."])
})

test("a job ends with what the customer can do then, said positively", () => {
  const v = visit("v-1"), so = (t, more = {}) => checkJob(answer({ ...JOB, so: t, ...more }), v)
  for (const t of ["he joins in", "I do not have to search", "I can not fail", "I can know he can eat there"]) assert.match(so(t).wrong, /can do then/, t)
  assert.equal(so("so I can let him join in").job.so, "I can let him join in")
  assert.equal(so("that I can let him join in").job.so, "I can let him join in")
})

test("a job from before this is read again once, keeps its number, and starts no second look", async () => {
  const w = world([visit("v-1")], [JOB])
  await w.j.run()
  const kept = JSON.parse(readFileSync(w.file, "utf8")), [key] = w.j.events().map((e) => e.key)
  kept.jobs[0].so = "he can just join in"
  writeFileSync(w.file, JSON.stringify(kept))
  w.j = w.make(); w.replies = [JOB]
  await w.j.run(); await w.j.run()
  assert.deepEqual([w.asks.length, w.checks.length, w.j.all().length], [2, 2, 1])
  assert.equal(JSON.parse(w.asks[1].user).jobs_found_before.length, 0)
  assert.deepEqual(w.j.events().map((e) => e.key), [key]); assert.equal(w.j.all()[0].so, JOB.so)
  // Nothing better found: what was there stays, and it is tried three times at most.
  kept.jobs[0].so = "he can just join in"; writeFileSync(w.file, JSON.stringify(kept))
  w.j = w.make(); w.asks.length = 0; w.replies = Array(9).fill({ nothing_missing: "He got it." })
  for (let i = 0; i < 5; i++) await w.j.run()
  assert.deepEqual([w.asks.length, w.j.all()[0].so, w.j.of("v-1").outcome], [3, "he can just join in", "job"])
})
