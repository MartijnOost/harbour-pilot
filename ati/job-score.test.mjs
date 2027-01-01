import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { customersPage, makeScore, outcomeOf } from "./job-score.mjs"

const typed = { did: [{ did: "ask", words: "Help?", answer: "No." }], ended: "left", basket: [] }, silent = { did: [], ended: "left", basket: [] }
const draft = { when: "I cook", want: "to eat well", so: "I feel fine", in_the_way: "No help." }
const r = (over = {}) => ({ outcome: "job", job: "job-1", draft, sure: 0.9, words: ["Help?"], ...over })

test("the outcome tells the job from a missing product, from an invented one, and from silence", () => {
  const o = (x) => outcomeOf({ real: "to feel safe", visit: typed, r: r(), ...x })
  assert.equal(o({ said: { same: 0.9, product: 0.1 } }), "found")
  assert.equal(o({ said: { same: 0.1, product: 0.9 } }), "product")
  assert.equal(o({ said: { same: 0.5, product: 0.2 } }), "doubt")
  assert.equal(o({ said: { same: 0.1, product: 0.2 } }), "other")
  assert.equal(o({ said: null }), "waits")
  const nothing = { outcome: "nothing", why: "x" }
  assert.equal(o({ r: nothing }), "missed")
  assert.equal(o({ r: nothing, visit: silent }), "silent")
  assert.equal(o({ real: null, r: nothing }), "alone")
  assert.equal(o({ real: null }), "invented")
  assert.equal(o({ real: null, r: r({ sure: 0.3 }) }), "held")
  assert.equal(o({ real: null, r: r({ sure: null }) }), "waits")
  assert.equal(o({ r: null }), "waits")
  assert.equal(o({ r: { outcome: "failed", tries: 1 } }), "waits")
  assert.equal(o({ r: { outcome: "failed", tries: 3 } }), "missed")
})

const people = [{ id: "ann", name: "Ann", situation: "<b>My son</b>" }, { id: "bob", name: "Bob", situation: "Fine." }, { id: "cas", name: "Cas", situation: "New." }]
function world({ down = false } = {}) {
  const w = { asked: [], down, visits: [{ id: "v-1", customer: "ann", at: "2027-01-02T10:00:00Z", ...typed, thought: "I go <elsewhere>" }, { id: "v-2", customer: "bob", at: "2027-01-02T10:05:00Z", ...silent }], read: { "v-1": r(), "v-2": { outcome: "nothing", why: "Nothing." } }, file: join(mkdtempSync(join(tmpdir(), "harbour-score-")), "s.json") }
  w.make = () => makeScore({ file: w.file, key: { ann: "to feel safe", bob: null, cas: "to save time" }, customers: () => people, visits: () => w.visits, of: (id) => w.read[id] ?? null, check: async (q) => { w.asked.push(q); if (w.down) throw new Error("down"); return { same: 0.9, product: 0.1 } } })
  w.s = w.make()
  return w
}

test("each pair is compared once, kept over a restart, and waits when TypeSafe is down", async () => {
  const w = world({ down: true })
  assert.equal(await w.s.run(), false)
  assert.equal(w.s.numbers().waits, 1)
  w.down = false
  assert.equal(await w.s.run(), true)
  assert.equal(await w.make().run(), false)
  assert.equal(w.asked.length, 2)
  const { customers, came, with_job, without, found, alone, waits } = w.make().numbers()
  assert.deepEqual([customers, came, with_job, without, found, alone, waits], [3, 2, 1, 1, 1, 1, 0])
  assert.equal(w.s.line(), "ann found 0.90, bob alone")
  w.visits.push({ id: "v-3", customer: "ann", at: "2027-01-09T10:00:00Z", ...typed })
  assert.equal(w.s.numbers().waits, 1, "the last visit counts")
})

test("the page shows both jobs next to each other, as text, and says that all of it is made up", async () => {
  const w = world()
  await w.s.run()
  const html = customersPage({ rows: w.s.view(), numbers: w.s.numbers() })
  assert.match(html, /Right on 2 of 2 customers/)
  assert.match(html, /When I cook, I want to eat well, so I feel fine\./)
  assert.match(html, /to feel safe/)
  assert.match(html, /None: this customer misses nothing/)
  assert.match(html, /Has not come yet/)
  assert.match(html, /All of them are made up/)
  assert.doesNotMatch(html, /<b>My son|<elsewhere>|undefined|NaN|<script/)
  assert.match(customersPage({ rows: [], numbers: world().s.numbers(), works: false }), /On this copy/)
})
