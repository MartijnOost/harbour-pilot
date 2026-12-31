/** What the opportunity agent asks people: whose turn it is, who may answer, what an answer does, and what a page shows. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { makeSuggestions, suggestionsPage, suggestionsView, ticketOf } from "./suggestions.mjs"
import { queuesNow, takeTurns, testsInQueue } from "./proposed-tests.mjs"
import { suggested } from "./team-queue.mjs"
import { firstQuestions } from "./opportunity.mjs"
import { controlPage, controlView } from "./control.mjs"
import { runPage } from "./page-harness.mjs"

const LABELS = { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock", shop: "Shop front" }
const numbers = { start: 2, quick: 7, late: 7 }
const anna = { name: "Anna", role: "member", services: ["catalogue"] }, admin = { name: "Cas", role: "admin", admin: true, services: [] }, reader = { name: "Dee", role: "reader", services: [] }
const tmp = (name = "suggestions.json") => join(mkdtempSync(join(tmpdir(), "suggestions-")), name)
const item = (id, over = {}) => ({
  id, kind: "suggestion", start: "no_part", team: "catalogue", sure: 0.9, title: "Products in a file", wanted: "Someone wants the products in a file.",
  happened: { says: "A request that no part of the system could take.", quotes: ["All products in a <b>file</b>?"], ref: "H-ABCDEF" },
  exists: [{ id: "call:x", label: "The shop's software", says: "Export Products", url: "https://example.org/contract", how: "It can export the products." }],
  options: [{ kind: "use", what: "Use the export." }, { kind: "leave", what: "Leave it as it is." }], suggest: "use", question: "Do you want the products in a file?", ...over,
})
function setUp(over = {}) {
  const clock = { now: new Date("2026-12-31T12:00:00Z") }, board = [], cards = [], file = tmp()
  const store = makeSuggestions({ file, labels: LABELS, now: () => clock.now, ticket: async (t) => { board.push(t); return board.down ? { created: false } : { created: true, key: `CAT-${board.length}` } }, card: (subject, p) => { cards.push([subject, p.name]); return { status: 200, message: "ok" } }, ...over })
  return { store, clock, board, cards, file, days: (n) => { clock.now = new Date(clock.now.getTime() + n * 864e5) }, turns: (more = {}) => store.turns({ numbers, sure: 0.7, ...more }) }
}

test("a question comes in front of its team when it is sure enough and there is room, next to the tests of the QA agent", () => {
  const t = setUp()
  for (const id of ["a", "b", "c"]) t.store.add(item(id))
  t.store.add(item("low", { sure: 0.5, team: "shop" })); t.store.add(item("unasked", { sure: null, team: "shop" }))
  assert.equal(t.turns({ first: (team) => team === "catalogue" }), 0, "a way past a rule waits its turn there: that one goes first")
  assert.equal(t.turns({ others: () => [{ id: "t1", team: "catalogue", at: "2026-12-31T09:00:00Z" }] }), 1, "a proposed test takes one of the two places")
  assert.equal(t.turns(), 1)
  assert.equal(t.turns(), 0, "full")
  assert.deepEqual([t.store.asked(), t.store.waiting(0.7)], [2, 2])
  assert.deepEqual(suggested(t.file).map((e) => e.team), ["catalogue", "catalogue"])
  // And the other way round: what is asked here takes room from the QA agent's tests.
  const p = (id) => ({ id, p: 0.8, open: true, seen: 2, first_found: "2026-12-30T12:00:00Z", owner: "Catalogue & stock" })
  const mine = p("x"), team = queuesNow({ file: tmp("e.json"), now: "2026-12-31T12:00:00Z", teams: LABELS, numbers, others: suggested(t.file) }).find((q) => q.team === "catalogue")
  assert.deepEqual([team.waiting, team.room], [2, 2])
  const others = suggested(t.file).map((e) => ({ ...e, team: "promotions-pricing" }))
  mine.owner = "Promotions & Pricing"
  assert.deepEqual(takeTurns({ probes: [mine] }, {}, "2026-12-31T12:00:00Z", numbers, others), { asked: 0, in_turn: 1 })
  const file = tmp("explorer.json")
  writeFileSync(file, JSON.stringify({ probes: [{ ...mine, asked_at: undefined, claim: "A wish", role: "fresh", body: {} }] }))
  assert.deepEqual([...testsInQueue({ now: "2026-12-31T12:00:00Z", file })?.first ?? []], ["promotions-pricing"])
})

test("who may answer: a team member of the team it is asked of, or an admin; nobody else learns anything", async () => {
  const t = setUp()
  t.store.add(item("a")); t.store.add(item("n", { team: "none" })); t.store.add(item("wait", { sure: 0.1 })); t.turns()
  assert.equal((await t.store.answer("nothing", { said: "explore" }, null)).status, 403)
  assert.equal((await t.store.answer("a", { said: "explore" }, reader)).status, 403)
  assert.equal((await t.store.answer("a", { said: "explore" }, { ...anna, services: ["shop"] })).status, 403)
  assert.match((await t.store.answer("n", { said: "explore" }, anna)).message, /an admin answers/)
  assert.equal((await t.store.answer("wait", { said: "explore" }, admin)).status, 404)
  assert.equal(t.board.length, 0)
  assert.equal((await t.store.answer("n", { said: "explore" }, admin)).status, 200)
  assert.equal(t.board[0].product, "none")
})

test("explore it: one ticket with what exists, tried again until it is there and never twice", async () => {
  const t = setUp()
  t.store.add(item("a")); t.turns()
  t.board.down = true
  assert.match((await t.store.answer("a", { said: "explore" }, anna)).done[0], /not on the board yet/)
  t.board.down = false
  await t.store.retry(); await t.store.retry()
  assert.equal(t.board.length, 2)
  assert.equal(t.store.find("a").answer.ticket, "CAT-2")
  assert.match(t.board[1].description, /Read this before working anything out:\n- The shop's software\. It can export the products\..*https:\/\/example\.org\/contract/)
  assert.doesNotMatch(JSON.stringify(t.board), /Anna/, "no name on the board")
  assert.equal((await t.store.answer("a", { said: "no", reason: "On second thoughts, no." }, anna)).status, 409)
  assert.equal(t.store.back("a", anna).status, 409)
  assert.match(ticketOf(item("z", { exists: [] }), LABELS).description, /found nothing in the system/)
})

test("no takes a reason, not now a day; on that day it waits its turn again, and an answer can be taken back", async () => {
  const t = setUp()
  t.store.add(item("a")); t.store.add(item("b")); t.turns()
  assert.equal((await t.store.answer("a", { said: "no" }, anna)).status, 400)
  assert.equal((await t.store.answer("a", { said: "no", reason: "We send this file every Monday." }, anna)).status, 200)
  for (const until of [undefined, "2026-12-31", "2026-02-30", "2029-01-01"]) assert.equal((await t.store.answer("b", { said: "later", until }, anna)).status, 400, String(until))
  assert.equal((await t.store.answer("b", { said: "later", until: "2027-01-05" }, anna)).status, 200)
  assert.equal(t.store.asked(), 0)
  t.days(3); assert.equal(t.turns(), 0)
  t.days(3); assert.equal(t.turns(), 1)
  assert.equal(t.store.find("b").before.by, "Anna")
  assert.equal(t.store.back("a", null).status, 403)
  assert.equal(t.store.back("a", anna).status, 200)
  assert.equal(t.turns(), 1)
  const again = makeSuggestions({ file: t.file, labels: LABELS, now: () => t.clock.now })
  assert.equal(again.asked(), 2, "it is there after a restart")
})

test("another team knows better: the question goes to that team's queue", async () => {
  const t = setUp()
  t.store.add(item("a")); t.turns()
  assert.equal((await t.store.answer("a", { said: "else", to: "catalogue" }, anna)).status, 400)
  assert.equal((await t.store.answer("a", { said: "else", to: "shop" }, anna)).status, 200)
  assert.deepEqual([t.store.find("a").team, t.store.asked(), t.turns()], ["shop", 0, 1])
  assert.equal((await t.store.answer("a", { said: "explore" }, anna)).status, 403, "it is another team's now")
})

test("the first questions are asked once, and a yes puts the line on the card only by somebody who may change it", async () => {
  const t = setUp()
  const qs = firstQuestions({ max: 30, days: 31, medusa: "2.0.0", agent_interface: true }).map((q) => ({ ...q, team: "catalogue" })).slice(0, 2)
  t.store.first(qs); t.store.first(qs)
  assert.equal(t.store.all().length, 2)
  t.turns()
  assert.match((await t.store.answer(qs[0].id, { said: "yes" }, anna)).done[0], /expert of the cockpit/)
  assert.equal(t.cards.length, 0)
  assert.equal((await t.store.answer(qs[0].id, { said: "card" }, anna)).status, 403)
  assert.equal((await t.store.answer(qs[0].id, { said: "card" }, { name: "Bo", role: "member", services: ["cockpit"] })).status, 200)
  assert.equal((await t.store.answer(qs[0].id, { said: "card" }, admin)).status, 409)
  assert.match((await t.store.answer(qs[1].id, { said: "yes" }, admin)).done.join(" "), /Nothing reads outside yet/)
  assert.deepEqual(t.cards, [[qs[0].subject, "Bo"], [qs[1].subject, "Cas"]])
  assert.equal((await t.store.answer(qs[1].id, { said: "explore" }, admin)).status, 409)
})

test("a file that cannot be read is left alone: nothing is asked again, and an answer that cannot be kept is no answer", async () => {
  const file = tmp()
  writeFileSync(file, "{ half")
  const store = makeSuggestions({ file, labels: LABELS })
  assert.deepEqual([store.broken(), store.open("k", 3)], [true, false])
  store.first(firstQuestions({ max: 30, days: 31 })); store.add(item("a"))
  assert.equal(readFileSync(file, "utf8"), "{ half")
  assert.match(suggestionsPage(suggestionsView(store, { labels: LABELS })), /cannot be read/)
})

test("the page: the words are shown as text, and without a sign-in only numbers", async () => {
  const t = setUp()
  t.store.add(item("a")); t.store.add(item("low", { sure: 0.3 })); t.turns()
  t.store.looked("k", { at: "2026-12-31T12:00:00Z", what: "a request", outcome: "suggestion" })
  const html = suggestionsPage(suggestionsView(t.store, { labels: LABELS }), { nonce: "n", now: t.clock.now })
  assert.doesNotMatch(html.split("<script")[0], /<b>file|undefined|NaN|null/)
  assert.match(html, /1 question waits for an answer/)
  assert.match(html, /1 is not shown, because TypeSafe was not sure enough/)
  assert.match(html, /<a href="https:\/\/example\.org\/contract"/)
  const guest = suggestionsView(t.store, { labels: LABELS, names: false, works: false })
  assert.doesNotMatch(JSON.stringify(guest) + suggestionsPage(guest, { nonce: "n" }), /Products in a|Anna|H-ABCDEF/)
  const view = (suggestions) => controlPage(controlView({ services: LABELS, settings: { sure: 0.7, doubt: 0.3, does: 2 }, suggestions }), { nonce: "n" })
  assert.match(view({ waiting: 1, in_turn: 2 }), /href="\/ati\/suggestions"[^]*1 question waits for an answer[^]*2 more wait their turn/)
  assert.doesNotMatch(view(null), /Opportunity agent/)
})

test("every click shows: each answer, the line for the card, and taking an answer back", async () => {
  const t = setUp(), first = { ...firstQuestions({ max: 30, days: 31 })[0], team: "shop" }
  for (const id of ["open", "done"]) t.store.add(item(id))
  t.store.first([first, { ...first, id: "first-done" }]); t.turns()
  await t.store.answer("done", { said: "no", reason: "We send this file every Monday." }, anna)
  await t.store.answer("first-done", { said: "yes" }, { name: "Bo", role: "member", services: ["shop"] })
  const html = suggestionsPage(suggestionsView(t.store, { labels: LABELS }), { nonce: "n", now: t.clock.now })
  const all = [["explore", "open"], ["no", "open"], ["later", "open"], ["else", "open"], ["yes", first.id], ["back", "done"], ["card", "first-done"]]
  assert.deepEqual([...new Set([...html.matchAll(/data-say="(\w+)" data-id/g)].map((m) => m[1]))].sort(), all.map(([s]) => s).sort(), "a new button gets its line here")
  for (const [say, id] of all) {
    const words = new RegExp(`data-say="${say}" data-id="${id}">([^<]+)<`).exec(html)?.[1]
    assert.ok(words, `${say} on ${id}`)
    for (const how of ["ok", "refused", "down"]) {
      const page = runPage(html, { answer: (p) => (p === "/ati/desk/me" ? { status: 200, body: { person: { name: "Anna" } } } : how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "Recorded.", done: ["It stays."] } } : { status: 403, body: { error: "Not yours." } }) })
      await page.settle()
      const b = page.el("", { props: { textContent: words, dataset: { say, id } }, closest: { "button[data-say]": "self" } }), said = page.$(`said-${id}`)
      const sent = () => page.calls.filter(([p]) => p.startsWith("/ati/suggestions/"))
      if (say === "later") { await page.clickOn(b); assert.match(said.textContent, /Choose the day/); assert.equal(sent().length, 0) }
      page.$(`r-${id}`).value = "Because."; page.$(`u-${id}`).value = "2027-01-15"; page.$(`e-${id}`).value = "shop"
      const before = page.seen(), going = page.clickOn(b)
      await new Promise((r) => setImmediate(r))
      const during = page.seen()
      assert.notEqual(during, before); assert.equal(said.className, "said busy"); assert.equal(b.disabled, true)
      await page.settle(); await going
      assert.notEqual(page.seen(), during, `${say} (${how})`)
      assert.deepEqual(sent(), [say === "back" ? ["/ati/suggestions/back", { id }] : ["/ati/suggestions/answer", { id, said: say, ...(say === "no" ? { reason: "Because." } : say === "later" ? { until: "2027-01-15" } : say === "else" ? { to: "shop" } : {}) }]])
      assert.equal(said.className, how === "ok" ? "said ok" : "said no"); assert.equal(b.disabled, how === "ok")
      if (how === "ok") { said.children.at(-1).click(); assert.equal(page.world.location.reloads, 1) }
    }
  }
})
