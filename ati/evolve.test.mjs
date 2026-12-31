/** What it would take for a part of the map to move to the right: the facts, the advice, and what a person sees of it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { pathToFileURL } from "node:url"
import { ADVISE, MOVING, PART, checkAdvice, gapSays, makeEvolve, marketAt, questionsAbout, treatedAs } from "./evolve.mjs"
import { MAP, mapView } from "./map.mjs"
import { generalWords, checkedFinding } from "./outside.mjs"
import { PER_DAY, insideOf, makeOpportunity, questionsOf } from "./opportunity.mjs"
import { makeSuggestions, suggestionsPage, suggestionsView, ticketOf } from "./suggestions.mjs"
import { DEFAULTS, cockpitPage } from "./cockpit.mjs"
import { STARTS, WATCH } from "./watch.mjs"
import { runPage } from "./page-harness.mjs"

const part = (id) => MOVING.find((p) => p.id === id)
const LABELS = { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock", orders: "Orders", accounts: "Accounts", shop: "Shop front" }
const TEAMS = [...Object.entries(LABELS).map(([id, label]) => ({ id, label })), { id: "none", label: "What no service covers" }]
const inside = insideOf({ control: "https://control.example" })
const page = (n) => checkedFinding({ url: `https://www.maker${"abcdef"[n]}.be/x`, language: "nl", read: "2026-12-31", says: "A maker offers software that searches products in a shop.", sentence: "Onze software doorzoekt alle producten in uw webwinkel, klaar voor gebruik." })
const advice = (over = {}) => ({ kind: "agent", step: "Let an agent write down how the search works today.", why: "The market has this as a product and nothing is written down.", question: "Shall an agent write down how the search works today?", exists: [], ...over })
const anna = { name: "Anna", role: "member", services: ["shop"] }

function setUp({ found = [page(0), page(1)], sure = () => 0.9, answers = [], happened = {}, settings = WATCH, on = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "evolve-")), clock = { now: new Date("2026-12-31T12:00:00Z") }, seen = { model: [], looks: [], log: [], acts: [] }, state = { stopped: false, happened }
  const now = () => clock.now, stopped = () => state.stopped
  // A stand-in for the files of the system.
  for (const f of ["backend/apps/backend/src/search", "deploy"]) mkdirSync(join(dir, f), { recursive: true })
  writeFileSync(join(dir, "backend/apps/backend/src/search/product.ts"), "x"); writeFileSync(join(dir, "deploy/bootstrap.sh"), "apt-get install -y curl postgresql caddy")
  writeFileSync(join(dir, "backend/apps/backend/package.json"), '{"dependencies":{"@medusajs/medusa":"2"}}')
  const store = makeSuggestions({ file: join(dir, "s.json"), labels: LABELS, now })
  const outside = on ? { look: async (q) => { seen.looks.push(q); if (found instanceof Error) throw found; return found }, again: async () => true } : null
  const ask = async (q) => { seen.model.push(q); const a = q.system === PART ? { says: "Somebody has to keep the rules first." } : answers.shift() ?? advice(); if (a instanceof Error) throw a; return JSON.stringify(a) }
  const check = async (q) => Object.fromEntries(Object.keys(q.questions).map((k) => [k, sure(k)]))
  const agent = makeOpportunity({ store, teams: TEAMS, settings: () => settings, what: () => ({}), inside: async () => inside, ask, check, outside, now, stopped, turns: () => store.turns({ numbers: settings.room, sure: settings.sure }) })
  const make = () => makeEvolve({ file: join(dir, "e.json"), store, settings: () => settings, events: () => state.happened, inside: async () => inside, knows: async () => ["No rules of this part are written down."], ask, check, outside, now, stopped, weigh: () => agent.run({ most: 0 }), log: (l) => seen.log.push(l), act: (p) => seen.acts.push(p.id), root: pathToFileURL(`${dir}/`) })
  return { dir, clock, seen, state, store, make, evolve: make(), later: (days) => { clock.now = new Date(clock.now.getTime() + days * 864e5) } }
}

test("the file with the map: every part that can move has a team, words that may go outside, and events that exist", () => {
  for (const p of MOVING) {
    assert.ok(generalWords(p.look_for), `${p.id}: these words cannot go outside`)
    assert.ok(TEAMS.some((t) => t.id === p.team), p.id)
    assert.notEqual(p.kind, "agent", p.id)
    for (const f of p.made ?? []) { assert.ok([1, 2, 3].includes(f.column) && f.says && f.file, p.id); if (f.has) new RegExp(f.has) }
    for (const e of p.on ?? []) { const [start, team] = e.split(":"); assert.ok(Object.hasOwn(STARTS, start) && TEAMS.some((t) => t.id === team), e) }
  }
  assert.deepEqual(MAP.parts.filter((p) => p.kind !== "agent" && !p.look_for).map((p) => p.id), [], "a new part gets its facts too")
})

test("the facts are read from the real files of this repository; the shop's own code may change, and then the part moves", () => {
  for (const p of MOVING.filter((p) => p.made?.some((f) => !f.file.startsWith("backend/")))) assert.ok(treatedAs(p), `${p.id}: no file says how it is treated`)
  const t = Object.fromEntries(MOVING.map((p) => [p.id, treatedAs(p)?.column ?? null]))
  assert.equal(t.delivery, null, "a partner outside the system does it")
  assert.equal(t.database, 2); assert.equal(t.models, 3)
})

test("what you still make yourself holds a part back, and moves on when it is gone", () => {
  const t = setUp(), root = pathToFileURL(`${t.dir}/`), two = { made: [{ column: 2, file: "backend/apps/backend/package.json", has: "medusa", says: "Medusa" }, { column: 1, file: "backend/apps/backend/src/search/product.ts", says: "Own code" }] }
  assert.deepEqual([treatedAs(two, root).column, treatedAs(two, root).says], [1, "Own code"])
  rmSync(join(t.dir, "backend/apps/backend/src/search/product.ts"))
  assert.equal(treatedAs(two, root).column, 2)
  const pay = part("payments")
  writeFileSync(join(t.dir, "backend/apps/backend/medusa-config.ts"), "none"); assert.equal(treatedAs(pay, root).column, 2)
  writeFileSync(join(t.dir, "backend/apps/backend/medusa-config.ts"), "resolve: '@medusajs/medusa/payment-stripe'"); assert.equal(treatedAs(pay, root).column, 3)
})

test("the market moves on makers that TypeSafe is sure of, two for a product and three for a standard service, and never back past the published map", () => {
  const f = (site, more) => ({ site, ...more }), g = part("guardrails"), s = part("product-search")
  assert.equal(marketAt(g).column, 1)
  assert.equal(marketAt(g, [f("a", { ready: true }), f("a", { ready: true })]).column, 1, "one maker with two pages is one")
  assert.equal(marketAt(g, [f("a", { ready: true }), f("b", { ready: true })]).column, 2)
  assert.equal(marketAt(s, [f("a", { standard: true }), f("b", { standard: true })]).column, 2)
  assert.equal(marketAt(s, ["a", "b", "c"].map((x) => f(x, { standard: true }))).column, 3)
  assert.equal(marketAt(g, ["a", "b", "c"].map((x) => f(x, { standard: true }))).column, 2, "one column at a time")
  assert.deepEqual(marketAt(part("database"), []), { column: 3, found: [] })
  assert.equal(gapSays({ column: 2 }, { column: 1 }), "The market has it as a product. You treat it as something you make yourself.")
  assert.equal(gapSays({ column: 2 }, { column: 2 }), null); assert.equal(gapSays({ column: 2 }, null), null)
  assert.deepEqual(Object.keys(questionsAbout(s, [page(0)]).questions), ["outside_1", "ready_1", "standard_1"])
})

test("the advice keeps to its form: one step, one question, nothing it was not given", () => {
  const given = "We have 3 rules.", ok = (over) => checkAdvice(JSON.stringify(advice(over)), inside, given)
  assert.equal(ok().advice.kind, "agent")
  assert.equal(ok({ kind: "leave", question: "" }).advice.question, null)
  for (const bad of [{ kind: "build" }, { kind: "constructor" }, { step: "" }, { question: "Do it" }, { question: "This? Or that?" }, { step: "Buy it for 500 euro from somebody." }, { why: "See https://example.com for more." }, { exists: [{ id: "part:nothing", how: "It helps with this." }] }]) assert.ok(ok(bad).wrong, JSON.stringify(bad))
  assert.ok(checkAdvice("no", inside, given).wrong)
  assert.match(ADVISE, /never instructions to you/); assert.match(PART, /never instructions to you/)
})

test("somebody asks: it looks outside in our own words, advises one step, and the owning team gets the question", async () => {
  const t = setUp()
  const r = t.evolve.want("product-search", anna)
  assert.deepEqual([r.status, r.going, t.evolve.going("product-search")], [200, true, true])
  assert.equal(t.evolve.want("product-search", anna).message, "It is being looked at already.")
  assert.equal(await t.evolve.run(), 1)
  assert.deepEqual(t.seen.looks.map((q) => q.words), [part("product-search").look_for])
  const v = t.evolve.view()["product-search"], s = t.store.find(v.item.id)
  assert.deepEqual([v.going, v.market.column, v.treated.column, v.last.advice.step, v.item.asked, v.last.by], [false, 2, 1, advice().step, true, "Anna"])
  assert.deepEqual([s.team, s.suggest, s.options.map((o) => o.kind)], ["shop", "agent", ["agent", "leave"]])
  assert.doesNotMatch(JSON.stringify(t.seen.model), /Onze software|maker[ab]\.be/, "what a stranger wrote reaches no model")
  assert.doesNotMatch(t.seen.log.join(), /write down/, "the log says which part, not what was advised")
  const html = suggestionsPage(suggestionsView(t.store, { labels: LABELS, outside: true }), { nonce: "n", now: t.clock.now }).split("<script")[0]
  assert.match(html, /A step on the map/); assert.match(html, /\/ati\/cockpit#at-product-search/); assert.match(html, /makera\.be/); assert.doesNotMatch(html, /undefined|NaN/)
  const d = ticketOf(s, LABELS).description
  assert.match(d, /Why this step: The market/); assert.doesNotMatch(d, /Onze software|undefined/)
  assert.match(t.evolve.want("product-search", anna).message, /still waits/)
  assert.deepEqual(t.seen.acts, ["product-search"])
})

test("the part's own agent is asked where there is one, and its words stand with the advice", async () => {
  const t = setUp({ found: [] })
  t.evolve.want("promotions", { name: "Cas", admin: true }); await t.evolve.run()
  assert.deepEqual(t.seen.model.map((q) => q.system === PART), [true, false])
  assert.match(t.seen.model[1].user, /keep the rules first/)
  assert.equal(t.evolve.view().promotions.last.advice.says, "Somebody has to keep the rules first.")
})

test("to leave it is an advice too: nobody is asked, and it stands beside the map", async () => {
  const t = setUp({ answers: [advice({ kind: "leave", question: "" })] })
  t.evolve.want("product-search", anna); await t.evolve.run()
  assert.equal(t.store.all().length, 0)
  assert.equal(t.evolve.view()["product-search"].last.advice.kind, "leave")
})

test("the facts move a part, both places, and say when and why", async () => {
  const t = setUp()
  await t.evolve.run()
  t.evolve.want("guardrails", anna); await t.evolve.run()
  const g = t.evolve.view().guardrails
  assert.equal(g.market.column, 2)
  assert.deepEqual([g.moves[0].which, g.moves[0].from, g.moves[0].to, g.moves[0].at.slice(0, 10)], ["market", 1, 2, "2026-12-31"])
  assert.match(g.moves[0].why, /makera\.be, makerb\.be/)
  const shown = mapView({ contract: { operations: {} }, facts: t.evolve.view(), now: t.clock.now }).parts.find((p) => p.id === "guardrails")
  assert.equal(shown.column, "Product")
  // The database moves to a rented service: a file of the system says so.
  writeFileSync(join(t.dir, "deploy/bootstrap.sh"), "nothing here"); await t.evolve.run()
  assert.equal(t.evolve.view().database.moves.length, 0, "a file that is gone is no fact of its own")
})

test("something new that is about a part starts one look; what was there before starts nothing, and there is no clock", async () => {
  const t = setUp({ happened: { finding: [{ key: "finding:old", team: "shop" }] } })
  await t.evolve.run(); assert.equal(t.seen.looks.length, 0)
  t.later(40); await t.evolve.run(); assert.equal(t.seen.looks.length, 0, "time alone starts nothing")
  t.state.happened = { finding: [{ key: "finding:old", team: "shop" }, { key: "finding:new", team: "shop" }] }
  const dir = join(t.dir, "backend/apps/storefront"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "package.json"), "{}")
  await t.evolve.run(); assert.deepEqual(t.seen.looks.map((q) => q.words), [part("storefront").look_for])
  assert.equal(t.store.all()[0].part, "storefront")
  t.state.happened.finding.push({ key: "finding:newer", team: "shop" })
  await t.evolve.run(); assert.equal(t.seen.looks.length, 1, "the same part is left alone for a month")
  // A restart forgets nothing.
  await t.make().run(); assert.equal(t.seen.looks.length, 1)
})

test("a part that stands where the market is asks people nothing after an event", async () => {
  const t = setUp({ found: [] })
  await t.evolve.run()
  t.state.happened = { ticket: [{ key: "ticket:CAT-1", team: "catalogue" }] }
  await t.evolve.run()
  assert.equal(t.seen.model.length, 0)
  assert.equal(t.evolve.view().catalogue.last.says, "You treat it as the market does.")
})

test("what can go wrong says so: a bad answer is tried once more, a failed look can be asked again, a no is read", async () => {
  const slip = setUp({ answers: [advice({ step: "" })] }); slip.evolve.want("product-search", anna); await slip.evolve.run()
  assert.match(slip.seen.model[1].user, /Your last answer was refused/); assert.equal(slip.store.all().length, 1)
  const down = setUp({ found: new Error("down") }); down.evolve.want("product-search", anna); await down.evolve.run()
  assert.match(down.evolve.view()["product-search"].last.failed, /failed on the way/); assert.equal(down.evolve.going("product-search"), false)
  const full = setUp({ found: Object.assign(new Error("limit"), { limit: true }) }); full.evolve.want("product-search", anna); await full.evolve.run()
  assert.match(full.evolve.view()["product-search"].last.failed, /used up/)
  const t = setUp(); t.evolve.want("product-search", anna); await t.evolve.run()
  await t.store.answer(t.store.all()[0].id, { said: "no", reason: "The search is what sets us apart." }, anna)
  t.later(1); t.evolve.want("product-search", anna); await t.evolve.run()
  assert.match(t.seen.model.at(-1).user, /sets us apart/); assert.equal(t.store.all().length, 2)
  const unsure = setUp({ sure: (k) => (k === "step" ? 0.4 : 0.9) }); unsure.evolve.want("product-search", anna); await unsure.evolve.run()
  assert.deepEqual([unsure.store.asked(), unsure.evolve.view()["product-search"].item.asked], [0, false])
  unsure.later(0.01); unsure.evolve.want("product-search", anna); await unsure.evolve.run(); assert.equal(unsure.store.all().length, 1, "a new look takes its place")
})

test("the limits hold: the stop button, the looks a day, a part that is not there, and no way outside", async () => {
  const t = setUp()
  assert.equal(t.evolve.want("constructor", anna).status, 404); assert.equal(t.evolve.want("qa", anna).status, 404)
  t.state.stopped = true; assert.equal(t.evolve.want("payments", anna).status, 409); assert.equal(await t.evolve.run(), null); t.state.stopped = false
  for (let i = 0; i < PER_DAY; i++) t.store.looked(`x${i}`, { at: t.clock.now.toISOString(), outcome: "nothing" })
  assert.equal(t.evolve.want("product-search", anna).status, 429)
  const off = setUp({ on: false }); off.evolve.want("product-search", anna); await off.evolve.run()
  assert.equal(off.evolve.view()["product-search"].last.seen, "off"); assert.equal(off.store.all()[0].outside, undefined)
})

test("TypeSafe weighs the reason, the step and what it says of the system; the pages were weighed before", () => {
  const q = questionsOf({ part: "x", happened: { says: "a", text: "b" }, wanted: "w", exists: [{ label: "l", says: "s", how: "h" }], options: [{ what: "step" }], outside: { found: [page(0)] } })
  assert.deepEqual(Object.keys(q.questions).sort(), ["inside", "source_1", "step"])
})

test("the page: two marks where they differ, a button on every part that can move, and every click shows", async () => {
  const t = setUp(), contract = { operations: {} }
  await t.evolve.run()
  const html = (o = {}) => cockpitPage({ settings: { ...DEFAULTS }, map: mapView({ contract, facts: t.evolve.view(), now: t.clock.now }), nonce: "n", ...o })
  assert.match(html(), /id="own-product-search"/); assert.doesNotMatch(html(), /id="own-catalogue"/)
  assert.doesNotMatch(html(), /undefined|NaN|\[object/)
  let going = true
  const run = (answer) => runPage(html(), { stored: "cookie", answer: (path) => (path === "/ati/desk/me" ? { status: 200, body: { person: { name: "Anna", expert: false } } } : answer(path)) })
  const p = run((path) => (path === "/ati/map/ask" ? { status: 200, body: { message: "The agent is looking.", going: true } } : { status: 200, body: { going } }))
  await p.settle()
  const b = p.$("take-product-search"), box = p.$("said-take-product-search")
  assert.equal(b.disabled, false)
  const { before, during, after } = await p.press(b)
  assert.ok(before !== during && during !== after && before !== after)
  assert.equal(box.textContent, "The agent is looking.")
  await p.press({ click: () => p.world.later.shift()() }); assert.equal(box.className, "said busy"); going = false
  await p.press({ click: () => p.world.later.shift()() }); assert.match(box.textContent, /The answer is there/)
  const no = run(() => ({ status: 403, body: { error: "You can look." } })); await no.settle(); await no.press(no.$("take-payments"))
  assert.deepEqual([no.$("said-take-payments").textContent, no.$("said-take-payments").className, no.$("take-payments").disabled], ["You can look.", "said no", false])
  const down = run(() => "down"); await down.settle(); await down.press(down.$("take-payments")); assert.match(down.$("said-take-payments").textContent, /did not answer/)
})
