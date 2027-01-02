import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { LIMITS, PLAY, loadCustomers, makeCustomers } from "./customers.mjs"
import { makeJobs } from "./customer-jobs.mjs"
import { loadKey } from "./job-score.mjs"
import { recordUnplaced, unplacedAsked } from "./unplaced.mjs"
import { WATCH, eventsOf } from "./watch.mjs"

const NOW = new Date("2027-01-02T10:00:00Z"), DAY = 864e5
const file = (name) => join(mkdtempSync(join(tmpdir(), "harbour-customers-")), name)
const SHELF = [{ title: "Pasta", kind: "500 g", price: 2 }, { title: "Cheese", kind: "200 g", price: 5 }]
const says = (o) => JSON.stringify(o)

/** A world with a shop, a door and a customer who does what the list says. */
function world(steps, { list = [{ id: "ann", name: "Ann, 41", situation: "My son cannot have gluten." }], order = () => ({ ok: true }), door = () => ({ say: "We do not know that." }), ...more } = {}) {
  const w = { asks: [], orders: [], doors: [], acts: [], log: [], at: NOW, file: file("customers.json"), steps: [...steps] }
  w.make = (over = {}) => makeCustomers({
    file: w.file, list, now: () => w.at, act: (a) => w.acts.push(a), log: (l) => w.log.push(l),
    shop: { look: async () => ({ products: SHELF, offers: [] }), order: async (items, who) => { w.orders.push({ items, who }); return order(items) } },
    ask: async (system, user) => { w.asks.push({ system, user }); const s = w.steps.shift(); if (s instanceof Error) throw s; return typeof s === "string" ? s : says(s ?? { do: "leave", thought: "I go." }) },
    door: async (q) => { w.doors.push(structuredClone(q)); return door(q) }, ...more, ...over,
  })
  w.c = w.make()
  return w
}

test("a customer looks, asks, orders, and what the shop could see is kept", async () => {
  const w = world([{ do: "ask", words: "What can my son eat?" }, { do: "basket", items: [{ title: "Cheese", quantity: 2 }, { title: "Bread", quantity: 1 }] }, { do: "order" }])
  const v = await w.c.round()
  assert.deepEqual(v.did.map((d) => d.did), ["ask", "basket", "order"])
  assert.equal(v.ended, "ordered")
  assert.deepEqual(w.orders[0].items, [{ title: "Cheese", quantity: 2 }], "only what the shop has")
  assert.equal(w.doors[0].messages[0].text, "What can my son eat?")
  assert.equal(w.acts.length, 1)
  assert.match(w.asks[1].user, /We do not know that/, "it hears the answer")
  const [t] = w.c.traces()
  assert.equal(t.made_up, true)
  assert.doesNotMatch(says(t), /ann\b|Ann|cannot have gluten|thought|situation/)
})

test("an answer in a word: a customer picks one of the choices, and goes on in the same conversation", async () => {
  let n = 0
  const w = world([{ do: "ask", words: "Can it come every week?" }, { do: "pick", choice: "Orders" }, { do: "ask", words: "yes" }, { do: "leave", thought: "I go to the market." }],
    { door: () => (n++ ? { say: "Nobody can do that yet." } : { say: "Which part?", choices: [{ id: "orders", label: "Orders" }, { id: "none", label: "None" }] }) })
  const v = await w.c.round()
  assert.deepEqual(w.doors.map((d) => [d.messages.length, d.product ?? null]), [[1, null], [1, "orders"], [4, null]])
  assert.equal(w.doors[2].messages.at(-1).text, "yes")
  assert.equal(v.thought, "I go to the market.")
  assert.doesNotMatch(says(w.c.traces()), /market/)
})

test("code holds the limits: money, questions and steps", async () => {
  const rich = world([{ do: "basket", items: [{ title: "Pasta", quantity: 1 }, { title: "Cheese", quantity: 999 }] }, { do: "order" }])
  const v = await rich.c.round()
  assert.deepEqual(rich.orders[0].items, [{ title: "Pasta", quantity: 1 }], `${LIMITS.each} cheeses cost more than ${LIMITS.spends} euro`)
  assert.equal(v.did[0].total, 2)
  const chatty = world(Array(20).fill({ do: "ask", words: "And now?" }))
  assert.equal((await chatty.c.round()).ended, "left")
  assert.deepEqual([chatty.doors.length, chatty.asks.length], [LIMITS.asks, LIMITS.steps])
  const empty = world([{ do: "order" }, "no json", { do: "pick", choice: "x" }])
  await empty.c.round()
  assert.equal(empty.orders.length, 0, "an empty basket is not ordered")
})

test("a customer comes once, again after a week, and at once with another situation", async () => {
  const w = world([])
  assert.ok(await w.c.round())
  assert.equal(await w.c.round(), null)
  assert.equal(await w.make().round(), null, "also after a restart")
  assert.ok(await w.make({ list: [{ id: "ann", name: "Ann, 41", situation: "I moved house." }] }).round())
  w.at = new Date(NOW.getTime() + 8 * DAY)
  assert.ok(await w.make().round())
})

test("a visit that went wrong is not made again at once, and no order is made twice after a restart", async () => {
  const w = world([new Error("boom"), new Error("boom"), new Error("boom")])
  assert.equal(await w.c.round(), null)
  assert.match(w.log[0], /could not finish the visit: boom/)
  assert.equal(await w.make().round(), null, "not at once")
  assert.equal(w.asks.length, 1)
  for (let i = 1; i < 3; i++) { w.at = new Date(w.at.getTime() + 31 * 6e4); await w.c.round() }
  w.at = new Date(w.at.getTime() + 31 * 6e4)
  await w.c.round()
  assert.equal(w.asks.length, 3, "after three tries it waits a day")
  w.at = new Date(w.at.getTime() + DAY)
  assert.ok(await w.c.round())
})

test("nobody comes while the agents are stopped, while made-up customers do not count, or with a file that cannot be read", async () => {
  for (const over of [{ stopped: () => true }, { on: () => false }]) { const w = world([], over); assert.equal(await w.c.round(), null); assert.equal(w.asks.length, 0) }
  const w = world([])
  writeFileSync(w.file, "{ broken")
  assert.equal(await w.make().round(), null)
  assert.equal(readFileSync(w.file, "utf8"), "{ broken")
})

test("every customer has a place in the key, and some miss nothing", () => {
  const list = loadCustomers(), key = loadKey()
  assert.deepEqual(list.map((c) => c.id).sort(), Object.keys(key).sort())
  assert.ok(Object.values(key).filter((j) => j === null).length >= 2)
  for (const c of list) { assert.ok(c.name && c.situation); assert.deepEqual(Object.keys(c).filter((k) => !["id", "name", "situation", "spends"].includes(k)), [], "nothing of the job stands with the customer") }
})

test("the key never reaches the one who plays the customer, nor the opportunity agent", async () => {
  const key = Object.values(loadKey()).filter(Boolean), list = loadCustomers()
  const w = world([], { list }), sent = []
  w.steps = list.flatMap(() => [{ do: "ask", words: "Can you help me?" }, { do: "leave", thought: "My own thought." }])
  for (const _ of list) assert.ok(await w.c.round())
  const j = makeJobs({ file: file("customer-jobs.json"), traces: w.c.traces, now: () => NOW, ask: async (q) => { sent.push(q); return says({ when: "I shop", want: "to eat well", so: "I can feel fine all day", in_the_way: "No help came.", words: ["Can you help me?"] }) }, check: async (q) => { sent.push(q); return { shown: 1, undone: 1, progress: 1 } } })
  for (let i = 0; i < 3; i++) await j.run()
  assert.equal(sent.length, 2 * list.length)
  const all = says(w.asks) + says(w.doors) + says(sent) + says(j.events())
  for (const job of key) assert.ok(!all.includes(says(job).slice(1, -1)), job)
  for (const c of list) { assert.ok(!says(sent).includes(c.situation)); assert.ok(!says(sent).includes(c.name)) }
  assert.ok(!says(sent).includes("My own thought"))
  // Only the comparison opens the key, and only the server and its page's tests use the comparison.
  const dir = new URL(".", import.meta.url), code = readdirSync(dir).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")), read = (f) => readFileSync(new URL(f, dir), "utf8")
  assert.deepEqual(code.filter((f) => read(f).includes("customers-jobs.json")), ["job-score.mjs"])
  assert.deepEqual(code.filter((f) => /from "\.\/job-score\.mjs"/.test(read(f))), ["server.mjs"])
  assert.doesNotMatch(PLAY, /opportunity|job to be done/i)
})

test("what a made-up customer asked carries a mark, is not in the team's list, and starts no look of its own", () => {
  const f = file("unplaced.jsonl")
  const entry = { request: "Can it come every week?", role: "customer", label: "A customer", kind: "none", product: null }
  recordUnplaced(f, { ...entry, made_up: true, visit: "v-1" }, NOW)
  recordUnplaced(f, { ...entry, request: "A real question" }, NOW)
  const lines = readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l))
  assert.deepEqual([lines[0].made_up, lines[0].visit, "made_up" in lines[1]], [true, "v-1", false])
  const shown = says(unplacedAsked(f))
  assert.match(shown, /A real question/)
  assert.doesNotMatch(shown, /every week/)
  assert.deepEqual(eventsOf({ unplaced: lines }, WATCH, NOW).no_part.map((e) => e.request), ["A real question"])
  const loose = [{ ...lines[0], visit: undefined }]
  assert.equal(eventsOf({ unplaced: loose }, WATCH, NOW).no_part[0].made_up, 1)
  assert.equal(eventsOf({ unplaced: loose }, { ...WATCH, made_up: false }, NOW).no_part.length, 0)
  const asked = { at: NOW.toISOString(), source: "agent", verdict: "escalate", request: { text: "Can it come every week?" }, visit: "v-1" }
  assert.equal(eventsOf({ audit: [asked] }, WATCH, NOW).no_part.length, 0)
})
