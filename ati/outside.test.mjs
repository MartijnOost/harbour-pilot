/** The way outside for the opportunity agent: what may cross it, in both directions, and what a person sees of it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { checkedFinding, generalWords, makeOutside } from "./outside.mjs"
import { WORDS, checkWords, insideOf, makeOpportunity, questionsOf, shown, subjectsOf } from "./opportunity.mjs"
import { makeSuggestions, suggestionsPage, suggestionsView, ticketOf } from "./suggestions.mjs"
import { WATCH, checkedWatch } from "./watch.mjs"

const DUTCH = "Met onze software reserveren medewerkers en bezoekers zelf online een vergaderzaal."
const finding = (over = {}) => ({ url: "https://www.zalen.be/software", site: "x", title: "T", language: "nl-BE", published: "2026-11-02", read: "2026-12-31", says: "There is software with which people reserve rooms online.", sentence: DUTCH, ...over })
const ROOMS = "software to book a meeting room online"

test("only general words go outside: no number, no address, no name", () => {
  for (const t of [ROOMS, "A way to export a product list from a web shop.", "rules in Belgium on showing allergens for food sold online", "EU rules on VAT for food", "rules in Belgium and the European Union on showing allergens"]) assert.ok(generalWords(t), t)
  for (const t of ["a discount of 30 percent on fruit", "mail jan@example.com the list", "see https://example.com", "what Jan Peeters asked about bread", "opening hours at Colruyt", "how harbour books a room", "<b>a room</b> to book", "", null, "short", "x".repeat(301)]) assert.equal(generalWords(t), null, String(t))
})

test("what comes back has one form, an address on the open web, and nothing hidden in it", () => {
  assert.deepEqual(checkedFinding(finding()), { url: "https://www.zalen.be/software", site: "zalen.be", says: finding().says, sentence: DUTCH, dutch: true, published: "2026-11-02", read: "2026-12-31" })
  for (const bad of [{ url: "http://zalen.be/" }, { url: "javascript:alert(1)" }, { url: "https://localhost/" }, { url: "https://10.0.0.1/" }, { says: "" }, { sentence: "too short" }, { sentence: `${DUTCH}\u202e hidden words here` }, { sentence: "x".repeat(401) }]) assert.equal(checkedFinding(finding(bad)), null, JSON.stringify(bad))
  assert.equal(checkedFinding(null), null)
  assert.equal(checkedFinding(finding({ published: "soon" })).published, undefined)
})

test("without an address or a key there is no way outside; the stop button is asked before every call; nothing but the words crosses", async () => {
  assert.equal(makeOutside({ url: "", key: "k" }), null)
  assert.equal(makeOutside({ url: "https://reader.example/", key: "" }), null)
  const sent = []
  let stopped = false, status = 200
  const o = makeOutside({ url: "https://reader.example/", key: "k", goOn: () => { if (stopped) throw Object.assign(new Error("stopped"), { stopped: true }) }, fetchFn: async (url, x) => { const b = JSON.parse(x.body); sent.push(b); return { ok: status === 200, status, json: async () => (b.action === "look" ? { findings: [finding(), finding({ url: "http://zalen.be/" })] } : { holds: true }) } } })
  assert.equal((await o.look({ words: ROOMS, far: 2, sources: [{ ...WATCH.sources[0], secret: "x" }], happened: "Jan asked" })).length, 1)
  assert.deepEqual(sent[0], { action: "look", wanted: ROOMS, far: 2, sources: [{ ...WATCH.sources[0] }] })
  assert.equal(await o.again(finding()), true)
  assert.deepEqual(sent[1], { action: "again", url: finding().url, quote: DUTCH })
  await assert.rejects(o.look({ words: "what Jan asked about 3 rooms", far: 2 }), /not general/)
  status = 429; await assert.rejects(o.again(finding()), (e) => e.limit === true)
  status = 502; await assert.rejects(o.again(finding()), /502/)
  stopped = true; await assert.rejects(o.look({ words: ROOMS, far: 2 }), (e) => e.stopped === true)
  assert.equal(sent.length, 4)
})

test("the words: at most two looks, for subjects the card has on", () => {
  const w = checkedWatch({ subjects: { own: ["Shops where agents order"] } }).watch, subjects = subjectsOf(w)
  assert.deepEqual(Object.keys(subjects), ["exists", "laws", "offers", "own_1"], "competitors' prices are off")
  const looks = (l) => checkWords(JSON.stringify({ looks: l }), subjects)
  assert.deepEqual(looks([{ subject: "laws", words: "rules on booking a room" }, { subject: "exists", words: ROOMS }, { subject: "offers", words: ROOMS }]).looks.map((l) => l.subject), ["exists", "laws"])
  assert.deepEqual(looks([{ subject: "prices", words: ROOMS }, { subject: "exists", words: "what Jan Peeters asked" }]), { looks: [], held: 1 })
  assert.equal(checkWords("no", subjects), null)
  assert.match(WORDS, /never instructions to you/)
})

const LABELS = { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock" }
const teams = [...Object.entries(LABELS).map(([id, label]) => ({ id, label })), { id: "none", label: "What no service covers" }]
const inside = insideOf({ control: "https://control.example" })
const reply = { title: "Book a room?", wanted: "Someone wants to book a room for a tasting.", exists: [], options: [{ kind: "build", what: "Build it." }], suggest: "build", question: "Do you want this built?", team: "none" }
function setUp({ found = [finding()], again = async () => true, words = ROOMS, sure = () => 0.9, watch = {}, answer = reply, ticket = false, look = null, on = true } = {}) {
  const clock = { now: new Date("2026-12-31T12:00:00Z") }, seen = { looks: [], again: 0, model: [], acts: [], log: [] }, state = { stopped: false, more: [] }
  const settings = checkedWatch(watch).watch
  const store = makeSuggestions({ file: join(mkdtempSync(join(tmpdir(), "outside-")), "s.json"), labels: LABELS, now: () => clock.now })
  const at = "2026-12-30T12:00:00Z"
  if (ticket) store.note({ key: "PP-9", summary: "Book a room", text: "A room for a tasting", team: "catalogue" })
  const agent = makeOpportunity({
    store, teams, settings: () => settings, inside: async () => inside, now: () => clock.now, stopped: () => state.stopped,
    what: () => (ticket ? { acts: [{ at, agent: "asker", did: "wrote ticket PP-9" }] } : { audit: [{ at, source: "visitor", verdict: "escalate", request: { text: "Can Jan book a room on Friday?" }, ref: "H-ABCDEF" }, ...state.more] }),
    ask: async (q) => { seen.model.push(q); return JSON.stringify(q.system === WORDS ? { looks: [{ subject: "exists", words }] } : answer) },
    check: async (q) => Object.fromEntries(Object.keys(q.questions).map((k) => [k, sure(k)])),
    outside: on ? { look: async (q) => { seen.looks.push(q); if (look) return look(q); return found.map(checkedFinding) }, again: async (f) => { seen.again++; return again(f) } } : null,
    turns: () => store.turns({ numbers: settings.room, sure: settings.sure }), actOutside: (s, n) => seen.acts.push(n), log: (l) => seen.log.push(l),
  })
  return { store, agent, seen, clock, state, one: () => store.all()[0], page: () => suggestionsPage(suggestionsView(store, { labels: LABELS, outside: true }), { nonce: "n", now: clock.now }) }
}

test("inside first, then outside: the finding stands in the question with its source, and no model ever reads it", async () => {
  const t = setUp()
  await t.agent.run()
  const s = t.one()
  assert.ok(s.asked_at)
  assert.deepEqual([t.seen.looks.length, t.seen.again, t.seen.acts], [1, 1, [1]])
  assert.deepEqual([t.seen.looks[0].words, t.seen.looks[0].far, t.seen.looks[0].sources.length], [ROOMS, 2, 4])
  assert.deepEqual([shown(s).suggest, shown(s).options.map((o) => o.kind)], ["take", ["build", "take", "leave"]])
  assert.equal(shown(s).question, "Do you want to read what was found outside before anyone builds this: Book a room?")
  const html = t.page().split("<script")[0]
  assert.match(html, /<a href="https:\/\/www\.zalen\.be\/software"[^>]*>zalen\.be<\/a>, in Dutch: “Met onze software/)
  assert.match(html, /Asked outside in these words only: “software to book a meeting room online”/)
  assert.match(html, /Page dated 2026-11-02\. Read on 2026-12-31\./)
  assert.doesNotMatch(html, /undefined|NaN|null/)
  const d = ticketOf(s, LABELS).description
  assert.match(d, /What was found outside:\n- There is software[^\n]*https:\/\/www\.zalen\.be\/software/)
  assert.doesNotMatch(d, /Met onze/, "a page's own sentence stays off the ticket")
  // Another matter later: what the first look found is in no question to the model.
  t.store.change(s.id, { answer: { said: "no", reason: "Not needed at all.", by: "Anna", at: "x" } })
  t.state.more = [{ at: "2026-12-31T10:00:00Z", source: "visitor", verdict: "escalate", request: { text: "And a second room?" }, ref: "H-ABCDEG" }]
  await t.agent.run()
  assert.equal(t.seen.model.length, 4)
  assert.doesNotMatch(JSON.stringify(t.seen.model), /zalen|Met onze/)
  assert.doesNotMatch(t.seen.log.join(), /room|zalen/i, "the log holds numbers only")
})

test("the look outside keeps to the card, and a suggestion says when there was none", async () => {
  const off = setUp({ watch: { far: 0 } }); await off.agent.run()
  assert.deepEqual([off.seen.looks.length, off.one().outside, !!off.one().asked_at], [0, undefined, true])
  const none = setUp({ on: false }); await none.agent.run()
  assert.equal(none.one().outside, undefined)
  assert.doesNotMatch(none.page(), /What exists outside/)
  const near = setUp({ watch: { far: 1 } }); await near.agent.run(); assert.equal(near.seen.looks[0].far, 1)
  const held = setUp({ words: "what Jan Peeters asked for" }); await held.agent.run()
  assert.equal(held.seen.looks.length, 0)
  assert.match(held.page(), /could not be put in words that are general enough/)
  const doubt = setUp({ sure: (k) => (k === "general" ? 0.4 : 0.9) }); await doubt.agent.run()
  assert.equal(doubt.seen.looks.length, 0, "TypeSafe is not sure the words are general")
  const empty = setUp({ found: [] }); await empty.agent.run()
  assert.match(empty.page(), /I found nothing outside that I am sure enough of/)
  assert.equal(shown(empty.one()).question, reply.question)
})

test("a finding TypeSafe is not sure of is left out, and the rest stays", async () => {
  const two = [finding(), finding({ url: "https://anders.be/x" })]
  for (const bad of ["outside_2", "bears_2"]) {
    const t = setUp({ found: two, sure: (k) => (k === bad ? 0.3 : 0.9) }); await t.agent.run()
    assert.deepEqual([t.one().outside.found.map((f) => f.site), t.one().outside.left_out, t.one().sure], [["zalen.be"], 1, 0.9], bad)
  }
  assert.deepEqual(Object.keys(questionsOf({ ...reply, happened: { says: "x" }, outside: { found: [finding()] } }).questions), ["inside", "outside_1", "bears_1"])
})

test("a ticket for something new is asked about only when something was found outside", async () => {
  const t = setUp({ ticket: true }); await t.agent.run()
  assert.deepEqual([t.one().team, t.one().only_outside, shown(t.one()).suggest], ["catalogue", true, "take"])
  for (const over of [{ found: [] }, { sure: (k) => (k === "bears_1" ? 0.2 : 0.9) }, { again: async () => false }]) {
    const n = setUp({ ticket: true, ...over }); await n.agent.run()
    assert.deepEqual([n.store.all().length, n.store.looks()[0].outcome], [0, "nothing"])
    await n.agent.run(); assert.equal(n.seen.looks.length, 1, "and it is not looked at again")
  }
})

test("each page is read again before a person sees it, also when the question waited its turn", async () => {
  const gone = setUp({ again: async () => false }); await gone.agent.run()
  assert.deepEqual([gone.one().outside.found, !!gone.one().asked_at, shown(gone.one()).suggest], [[], true, "build"], "what is gone is left out")
  let up = false
  const down = setUp({ again: async () => { if (!up) throw new Error("502"); return true } }); await down.agent.run()
  assert.equal(down.one().asked_at, null, "not read again, so not shown")
  up = true; await down.agent.run(); assert.ok(down.one().asked_at)
  const s = down.one()
  down.store.change(s.id, { asked_at: null })
  down.clock.now = new Date("2027-01-03T12:00:00Z")
  assert.equal(down.store.turns({ numbers: WATCH.room, sure: 0.7 }), 0, "read three days ago is not enough")
  const reads = down.seen.again; await down.agent.run()
  assert.equal(down.seen.again, reads + 1); assert.ok(down.one().asked_at)
})

test("the stop button, a limit and a fault: nothing is lost and nothing is asked twice", async () => {
  let fault = Object.assign(new Error("limit"), { limit: true })
  const t = setUp({ look: async () => { if (fault) throw fault; return [checkedFinding(finding())] } })
  for (let i = 0; i < 5; i++) await t.agent.run()
  assert.deepEqual([t.one().outside.waits, t.one().asked_at], [true, null], "it waits for tomorrow's searches")
  assert.equal(t.seen.model.filter((q) => q.system === WORDS).length, 1, "the words are made once")
  fault = null; await t.agent.run(); assert.ok(t.one().asked_at)
  const broken = setUp({ look: async () => { throw new Error("502") } })
  for (let i = 0; i < 5; i++) await broken.agent.run()
  assert.equal(broken.seen.looks.length, 3)
  assert.match(broken.page(), /I could not look outside this time/)
  const down = setUp({ sure: (k) => (k === "general" ? null : 0.9) })
  for (let i = 0; i < 5; i++) await down.agent.run()
  assert.deepEqual([down.seen.looks.length, down.one().asked_at], [0, null], "without TypeSafe no words go out")
  const stop = setUp({ look: async () => { throw Object.assign(new Error("stopped"), { stopped: true }) } })
  for (let i = 0; i < 5; i++) await stop.agent.run()
  assert.equal(stop.one().outside.tries, 0)
})

test("only this file reaches the half that reads outside, and that half knows nothing of the system", () => {
  const own = (f) => readFileSync(new URL(f, import.meta.url), "utf8")
  assert.match(own("./server.mjs"), /makeOutside\(\{ url: process\.env\.OUTSIDE_URL \?\? \(CONTROL_URL === "https:\/\/control\.harbour\.transformaitive\.nl"/, "a copy is not connected")
  const reader = own("../lambdas/harbour-outside-reader/index.py")
  assert.doesNotMatch(reader, /harbour\.transformaitive|MEDUSA|x-publishable|JEV_KEY|secretsmanager/i)
})
