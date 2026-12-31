/** The opportunity agent, the half that knows the system: from an event to a question, and what code and TypeSafe hold back. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { PER_DAY, askOf, checkReply, earlier, firstQuestions, insideOf, makeOpportunity, questionsOf, shopFacts, surenessOf } from "./opportunity.mjs"
import { makeSuggestions } from "./suggestions.mjs"
import { WATCH, checkedWatch } from "./watch.mjs"
import { loadCharter, loadSets } from "./evals.mjs"
import { ROOM } from "./model.mjs"

const NOW = new Date("2026-12-31T12:00:00Z")
const ago = (days) => new Date(NOW.getTime() - days * 864e5).toISOString()
const LABELS = { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock", orders: "Orders, picking and delivery", shop: "Shop front" }
const teams = [...Object.entries(LABELS).map(([id, label]) => ({ id, label })), { id: "none", label: "What no service covers" }]
const inside = insideOf({ control: "https://control.example", services: [{ id: "orders", label: "Orders", about: "It takes orders.", front_door: false }], rules: [{ id: "max", name: "Maximum discount", statement: "At most the maximum discount.", setting: "Maximum discount: 30%", service: "promotions-pricing" }], tickets: [{ key: "PP-3", summary: "Export of prices", team: "promotions-pricing" }] })
const EXPORT = "call:post /admin/products/export"
const reply = (over = {}) => ({ title: "Products in a file", wanted: "Someone wants the products in a file.", exists: [{ id: EXPORT, how: "It can export the products." }], options: [{ kind: "use", what: "Use the export of the shop's software." }, { kind: "leave", what: "Leave it as it is." }], suggest: "use", question: "Do you want people to get the products in a file?", team: "catalogue", ...over })
const event = { start: "no_part", key: "no_part:1", says: "A request that no part of the system could take.", quotes: ["Can we get all products in a file?"], short: "x" }

test("what exists comes from the system itself, each with its own words and a web address", () => {
  const ids = inside.map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const x of inside) assert.ok(x.says && x.label && /^https:\/\//.test(x.url), x.id)
  assert.match(inside.find((x) => x.id === "service:orders").says, /It has no agent yet\./)
  assert.match(inside.find((x) => x.id === "rule:max").says, /Maximum discount: 30%/)
  assert.ok(ids.includes("ticket:PP-3") && ids.includes("part:agent-interface") && ids.includes(EXPORT))
  assert.ok(!ids.some((id) => id.startsWith("call:delete")))
})

test("the model gets all of the system's own things and the calls that share a word, within the room there is", () => {
  const q = askOf({ ...event, text: "x".repeat(5000) }, inside, { teams, asked: Array.from({ length: 40 }, (_, i) => ({ id: `op-${i}`, title: "t".repeat(90) })), refused: Array.from({ length: 40 }, () => ({ title: "t".repeat(90), reason: "r".repeat(300) })) })
  assert.ok(q.fixed.length + q.user.length < ROOM, `${q.fixed.length + q.user.length} characters`)
  for (const x of inside.filter((x) => !x.call)) assert.ok(q.fixed.includes(JSON.stringify(x.id)), x.id)
  assert.ok(q.user.split("inside_other_calls")[0].includes(EXPORT), "the call about products and exports is in full")
  assert.ok(q.user.includes("Can we get all products in a file?"))
})

test("code holds the reply to what the system has, to its form, and to the numbers it was given", () => {
  const read = (r, e = event, more = {}) => checkReply(typeof r === "string" ? r : JSON.stringify(r), e, inside, { teams, asked: [{ id: "op-1", title: "Earlier" }], given: "30 days", ...more })
  const { suggestion } = read(`Here it is:\n${JSON.stringify(reply())}`)
  assert.equal(suggestion.exists[0].says, inside.find((x) => x.id === EXPORT).says, "the system's words are code's, not the model's")
  assert.match(suggestion.exists[0].url, /^https:/)
  assert.equal(suggestion.team, "catalogue")
  assert.equal(read(reply(), { ...event, team: "shop" }).suggestion.team, "shop", "where the event says whose it is, that holds")
  assert.equal(read(reply({ team: "made-up" })).suggestion.team, "none")
  const wrong = {
    "a part that does not exist": reply({ exists: [{ id: "part:time-machine", how: "It does it." }] }), "no question": reply({ question: "Tell me." }), "two questions": reply({ question: "This? Or that?" }),
    "a number nobody gave": reply({ wanted: "Someone wants 400 products in a file." }), "an address": reply({ question: "Shall I mail jan@example.com?" }), "a link": reply({ wanted: "See https://example.com" }),
    "a path": reply({ options: [{ kind: "use", what: "Call /admin/products/export." }, { kind: "leave", what: "Leave it." }] }), "an option it does not give": reply({ suggest: "build" }), "using what is not there": reply({ exists: [] }), "no title": reply({ title: "" }),
  }
  for (const [what, r] of Object.entries(wrong)) assert.ok(read(r).wrong, what)
  assert.ok(read("I cannot say").wrong)
  assert.ok(read({ same_as: "op-9" }).wrong)
  assert.deepEqual(read({ same_as: "op-1" }), { same_as: "op-1" })
  assert.match(read({ nothing_to_ask: "It went well." }).nothing, /went well/)
  const none = reply({ exists: [], options: [{ kind: "build", what: "Build it." }], suggest: "build" })
  assert.deepEqual(read(none).suggestion.options.map((o) => o.kind), ["build", "leave"], "leaving it is always an option")
  assert.match(read(none, { ...event, start: "ticket" }).nothing, /Nothing in the system/, "a ticket for something new needs no question")
})

test("TypeSafe is asked about the fact inside and about each part, and the lowest answer counts", async () => {
  const s = { ...checkReply(JSON.stringify(reply()), event, inside, { teams }).suggestion, happened: { says: event.says, quotes: event.quotes } }
  const { state, questions } = questionsOf(s)
  assert.deepEqual(Object.keys(questions), ["inside", "source_1"])
  assert.match(state.part_1, /Export Products/)
  assert.equal(state.claim_1, "It can export the products.")
  assert.equal(await surenessOf(s, async () => ({ inside: 0.95, source_1: 0.62 })), 0.62)
  assert.equal(await surenessOf(s, async () => ({ inside: 0.95, source_1: null })), null, "a missing answer is no answer")
})

const ask = (text, verdict = "escalate", over = {}) => ({ at: ago(2), source: "visitor", verdict, request: { text }, ref: "H-ABCDEF", ...over })
function setUp({ logs = {}, answer = async () => JSON.stringify(reply()), sure = 0.9, watch = {}, free = () => 1, more = {} } = {}) {
  const file = join(mkdtempSync(join(tmpdir(), "opportunity-")), "suggestions.json"), calls = { model: [], acts: [], turns: 0, logged: [] }
  const settings = checkedWatch(watch).watch
  const store = makeSuggestions({ file, labels: LABELS, now: () => NOW })
  const agent = makeOpportunity({
    store, what: () => logs, settings: () => settings, inside: async () => inside, teams, free, now: () => NOW,
    ask: async (q) => { calls.model.push(q); return answer(q) }, check: async (q) => { if (sure === "down") throw new Error("down"); return Object.fromEntries(Object.keys(q.questions).map((k) => [k, sure])) },
    turns: () => { calls.turns++; store.turns({ numbers: settings.room, sure: settings.sure }) }, act: (e) => calls.acts.push(e.start), log: (l) => calls.logged.push(l), ...more,
  })
  return { file, store, agent, calls }
}

test("one event, one look, one question; the same thing is not looked at again", async () => {
  const t = setUp({ logs: { audit: [ask("Can we get all products in a file?"), ask("can we get all products in a file")] } })
  assert.deepEqual(await t.agent.run({ most: 5 }), { suggestion: 1 })
  const [s] = t.store.all()
  assert.deepEqual([s.team, s.sure, !!s.asked_at, s.happened.quotes.length, s.happened.ref], ["promotions-pricing", 0.9, true, 1, "H-ABCDEF"])
  await t.agent.run({ most: 5 })
  assert.deepEqual([t.calls.model.length, t.store.all().length, t.calls.acts], [1, 1, ["no part"].map(() => "no_part")])
  assert.doesNotMatch(t.calls.logged.join(), /products|file/, "the log holds numbers, not what was asked")
  const again = makeSuggestions({ file: t.file, labels: LABELS, now: () => NOW })
  assert.equal(again.open(s.start && Object.keys(JSON.parse(readFileSync(t.file, "utf8")).looked)[0], 3), false, "also after a restart")
})

test("what is off on the card starts nothing; neither does a full queue, the stop button or the limit of a day", async () => {
  const logs = { audit: [ask("Can you print labels?")] }
  for (const watch of [{ starts: { no_part: false } }, { subjects: { exists: false } }]) { const t = setUp({ logs, watch }); await t.agent.run(); assert.equal(t.calls.model.length, 0, JSON.stringify(watch)) }
  const full = setUp({ logs, free: () => 0 }); await full.agent.run(); assert.equal(full.calls.model.length, 0)
  const stopped = setUp({ logs, more: { stopped: () => true } }); assert.equal(await stopped.agent.run(), null); assert.equal(stopped.calls.model.length + stopped.calls.turns, 0)
  const many = setUp({ logs: { audit: Array.from({ length: 30 }, (_, i) => ask(`Wish ${"abcdefghijklmnopqrstuvwxyzABCD"[i]} ${i}`)) }, answer: async () => JSON.stringify({ nothing_to_ask: "Settled." }) })
  await many.agent.run({ most: 30 })
  assert.equal(many.calls.model.length, PER_DAY)
  const low = setUp({ logs, sure: 0.4 }); await low.agent.run()
  assert.deepEqual([low.store.all()[0].sure, low.store.all()[0].asked_at], [0.4, null], "TypeSafe was not sure: nobody sees it")
})

test("a look that fails on the way is tried again, three times at most; without a model or TypeSafe nothing is lost", async () => {
  const logs = { audit: [ask("Can we get all products in a file?")] }
  const bad = setUp({ logs, answer: async () => "no" })
  for (let i = 0; i < 5; i++) await bad.agent.run()
  assert.deepEqual([bad.calls.model.length, bad.store.all().length], [3, 0])
  const limit = setUp({ logs, answer: async () => { throw Object.assign(new Error("limit"), { limit: true }) } })
  for (let i = 0; i < 5; i++) await limit.agent.run()
  assert.equal(limit.store.looks().length, 0, "today's limit is no failed look")
  const down = setUp({ logs, sure: "down" })
  await down.agent.run(); await down.agent.run()
  assert.deepEqual([down.calls.model.length, down.store.all()[0].sure, down.store.all()[0].asked_at], [1, null, null], "it waits for TypeSafe, and the model is not asked twice")
})

test("a ticket is looked at with its words; one from before the agent, one that is kept back, and what the assessing agent did start nothing", async () => {
  const acts = [{ at: ago(1), agent: "asker", did: "wrote ticket PP-9" }, { at: ago(1), agent: "asker", did: "wrote ticket PP-8" }, { at: ago(1), agent: "opportunity", did: "wrote ticket PP-7" }]
  const t = setUp({ logs: { acts } })
  t.store.note({ key: "PP-9", summary: "Products in a file", text: "Mail it to jan@example.com", team: "catalogue" })
  await t.agent.run({ most: 5 })
  assert.equal(t.calls.model.length, 1)
  assert.doesNotMatch(t.calls.model[0].user, /example\.com/)
  assert.deepEqual([t.store.all()[0].team, t.store.all()[0].happened.ticket], ["catalogue", "PP-9"])
  const said = { f: { id: "f", said: "right", by: "Anna", how: "signed in", at: ago(9) } }
  const kept = setUp({ logs: { checks: [{ id: "f", status: "fail", title: "Hidden", owner: "Promotions & Pricing", first_failed: ago(20), withheld: true }], answers: said } })
  await kept.agent.run(); assert.equal(kept.calls.model.length, 0)
  const file = join(mkdtempSync(join(tmpdir(), "old-")), "assessed.json")
  writeFileSync(file, JSON.stringify({ assessed: { b6a5b0ae4b: true }, recommendations: [{ title: "One", ticket: "TRA-1" }] }))
  assert.equal(earlier(file).recommendations.length, 1)
  assert.equal(earlier(file).has({ quotes: [] }), false)
  assert.deepEqual(earlier(join(tmpdir(), "nothing.json")).recommendations, [])
})

test("the same matter again joins the question that is there, and a person's no is read", async () => {
  let n = 0
  const t = setUp({ logs: { audit: [ask("Products in a file"), ask("All products as a list")] }, answer: async () => JSON.stringify(n++ ? { same_as: t.store.all()[0].id } : reply()) })
  await t.agent.run({ most: 2 })
  assert.deepEqual([t.store.all().length, t.store.all()[0].also.length], [1, 1])
  await t.store.answer(t.store.all()[0].id, { said: "no", reason: "We send this file every Monday." }, { name: "Anna", admin: true })
  const next = setUp({ logs: { audit: [ask("Again a file")] }, more: { store: t.store } })
  await next.agent.run()
  assert.match(next.calls.model[0].user, /every Monday/)
})

test("the first questions stand on facts that code read, and their lines fit on the card", () => {
  const facts = { max: 30, days: 31, medusa: "2.23.2", agent_interface: true }
  const all = firstQuestions(facts, { control: "https://control.example" })
  assert.equal(all.length, 5)
  assert.match(all[0].knows, /at most 30% and a campaign of at most 31 days/)
  for (const q of all) { assert.doesNotMatch(JSON.stringify(q), /[{}]\w+}|undefined|null/, q.id); assert.match(q.source.url, /^https:/); assert.ok(LABELS[q.team]) }
  assert.equal(checkedWatch({ subjects: { own: all.map((q) => q.subject) } }).ok, true)
  assert.deepEqual(firstQuestions({ max: 30, days: 31, medusa: null, agent_interface: false }).map((q) => q.id), ["first-offers", "first-delivery", "first-releasing"], "a fact that is not there is not asked about")
  assert.deepEqual(shopFacts(new URL("file:///nowhere/")), { medusa: null, agent_interface: false })
})

test("its test set is valid, and nothing in this half reaches outside", () => {
  assert.deepEqual(loadSets().problems, [])
  const set = loadSets().sets.find((s) => s.agent === "opportunity-agent")
  assert.ok(set.cases.length >= 10 && loadCharter())
  for (const f of ["opportunity.mjs", "suggestions.mjs"]) assert.doesNotMatch(readFileSync(new URL(`./${f}`, import.meta.url), "utf8").split("export function suggestionsPage")[0], /fetch\(|node:https?|callModel/, f)
  assert.equal(WATCH.subjects.exists, true)
})
