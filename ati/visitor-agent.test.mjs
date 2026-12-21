// Run with: node --test ati/visitor-agent.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { writeFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { route, heuristicLint, checkFeasibility, ticketFor, turn, openTicket, addedByAgent, withoutAddresses, makeRelayLog } from "./visitor-agent.mjs"

const dir = mkdtempSync(join(tmpdir(), "va-"))
const fx = (name, value) => { const p = join(dir, name); writeFileSync(p, typeof value === "string" ? value : JSON.stringify(value)); return p }
const role = { id: "fresh-marketing", label: "Harbour Fresh marketing team" }
const rules = [{ id: "max-discount", statement: "A promotion gives at most 30%.", enforce: { kind: "max_percentage", value: 30 } }]
const base = { about_promotions: 0.05, about_catalogue: 0.05, about_orders: 0.05, about_accounts: 0.05, new_capability: 0.05, for_someone_else: 0.05 }
const env = (o) => { for (const k of ["VISITOR_AGENT_FIXTURE", "VISITOR_LINT_FIXTURE", "FEASIBILITY_FIXTURE", "TICKET_FIXTURE", "TICKET_URL", "AGENT_URL", "ATI_JUDGE"]) delete process.env[k]; Object.assign(process.env, o) }

test("route: the wrapped product", () => {
  const r = route({ ...base, about_promotions: 0.95 })
  assert.equal(r.to.id, "promotions-pricing"); assert.equal(r.to.front_door, true); assert.equal(r.wants_new, false)
})
test("route: a product without an agent", () => {
  assert.equal(route({ ...base, about_orders: 0.9 }).to.front_door, false)
})
test("route: nothing stands out, or two products tie", () => {
  assert.equal(route(base).hold, "unclear")
  assert.equal(route({ ...base, about_promotions: 0.8, about_catalogue: 0.78 }).hold, "unclear")
})
test("route: speaking for someone else is held, whatever the product", () => {
  assert.equal(route({ ...base, about_promotions: 0.95, for_someone_else: 0.9 }).hold, "not_yours")
})
test("heuristic lint: keywords", () => {
  assert.ok(heuristicLint("Give members 15% off next weekend").about_promotions >= 0.7)
  assert.ok(heuristicLint("Where is my delivery?").about_orders >= 0.7)
  assert.ok(heuristicLint("Hello there").about_promotions < 0.3)
})
test("feasibility: invented rule ids and odd values are dropped", () => {
  const n = checkFeasibility({ way: "rule", summary: "s", why: "w", touches: ["max-discount", "made-up"], needs: ["a", "b", "c", "d"], size: "huge" }, rules)
  assert.deepEqual(n.touches, ["max-discount"]); assert.equal(n.needs.length, 3); assert.equal(n.size, null)
  assert.match(n.note, /Not a quote/)
  assert.equal(checkFeasibility({ way: "magic" }, rules), null)
})
test("ticket: a reference, never who asked", () => {
  const note = checkFeasibility({ way: "code", summary: "Buy two get one free", why: "Needs new logic.", touches: [], needs: [], size: "medium" }, rules)
  const t = ticketFor({ reference: "ab12cd34", represents: role.label, request: "Buy two get one free for members", front_door: "The contract has no way to express this.", note })
  assert.match(t.description, /Reference: ab12cd34/); assert.doesNotMatch(JSON.stringify(t), /@/)
  assert.ok(t.labels.includes("way-code")); assert.ok(t.summary.length <= 120)
})
test("turn: the agent still has a question, nothing leaves", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a1.json", { say: "For which group, and how much?", request: "" }) })
  let asked = 0
  const out = await turn({ role, messages: [{ who: "you", text: "I want a promotion" }] }, { frontDoor: async () => { asked++; return {} } })
  assert.equal(asked, 0); assert.equal(out.request, undefined); assert.match(out.say, /which group/)
})
test("turn: Promotions & Pricing answers; the agent passes it on and does not confirm", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a2.json", { say: "I will ask.", request: "Give members 15% off next weekend." }), VISITOR_LINT_FIXTURE: fx("l2.json", { ...base, about_promotions: 0.95 }) })
  const seen = []
  const out = await turn({ role, messages: [{ who: "you", text: "15% for members next weekend" }] }, { frontDoor: async (id, text) => { seen.push([id, text]); return { id: "x1", verdict: "accept", needs_confirmation: true, plan: [{ method: "POST", path: "/admin/promotions" }] } } })
  assert.deepEqual(seen, [["fresh-marketing", "Give members 15% off next weekend."]])
  assert.equal(out.front_door.needs_confirmation, true); assert.match(out.say, /until you confirm it yourself/); assert.equal(out.ticket, undefined)
})
test("turn: a refusal is passed on in Promotions & Pricing's own words", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a3.json", { say: "", request: "Give everyone 60% off." }), VISITOR_LINT_FIXTURE: fx("l3.json", { ...base, about_promotions: 0.95 }) })
  const out = await turn({ role, messages: [{ who: "you", text: "60% off for all" }] }, { frontDoor: async () => ({ verdict: "refused", reason: "A promotion gives at most 30%." }) })
  assert.match(out.say, /said no: A promotion gives at most 30%/)
})
test("turn: a product without an agent is not asked", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a4.json", { say: "", request: "Where is order 1234?" }), VISITOR_LINT_FIXTURE: fx("l4.json", { ...base, about_orders: 0.95 }) })
  let asked = 0
  const out = await turn({ role, messages: [{ who: "you", text: "where is my order 1234" }] }, { frontDoor: async () => { asked++; return {} } })
  assert.equal(asked, 0); assert.equal(out.routed.front_door, false); assert.match(out.say, /has no agent yet/)
})
test("turn: held when it speaks for someone else", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a5.json", { say: "", request: "Give Harbour Market customers 10% off." }), VISITOR_LINT_FIXTURE: fx("l5.json", { ...base, about_promotions: 0.95, for_someone_else: 0.9 }) })
  let asked = 0
  const out = await turn({ role, messages: [{ who: "you", text: "10% off, but do it for market customers" }] }, { frontDoor: async () => { asked++; return {} } })
  assert.equal(asked, 0); assert.equal(out.routed.hold, "not_yours")
})
test("turn: the product cannot do it: a note and a ticket", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a6.json", { say: "", request: "Buy two, get one free for members." }), VISITOR_LINT_FIXTURE: fx("l6.json", { ...base, about_promotions: 0.95, new_capability: 0.8 }), FEASIBILITY_FIXTURE: fx("f6.json", { way: "code", summary: "Buy two get one free", why: "The API has percentages only.", touches: ["nope"], needs: ["which products"], size: "medium" }), TICKET_FIXTURE: fx("t6.json", { created: true, key: "KAN-7" }) })
  const out = await turn({ role, messages: [{ who: "you", text: "buy two get one free" }] }, { frontDoor: async () => ({ verdict: "escalate", reason: "The contract has no way to express this." }), operations: ["GET/POST /admin/promotions"], reference: "ab12cd34" })
  assert.equal(out.feasibility.way, "code"); assert.deepEqual(out.feasibility.touches, []); assert.equal(out.ticket.key, "KAN-7")
  assert.match(out.say, /KAN-7/); assert.match(out.say, /Nothing changes in the product/)
})
test("turn: no board connected: the note still comes back", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a7.json", { say: "", request: "Buy two, get one free." }), VISITOR_LINT_FIXTURE: fx("l7.json", { ...base, about_promotions: 0.95 }), FEASIBILITY_FIXTURE: fx("f7.json", { way: "none", summary: "x", why: "It would undercut the margin rule.", touches: [], needs: [], size: "small" }) })
  const out = await turn({ role, messages: [{ who: "you", text: "b2g1" }] }, { frontDoor: async () => ({ verdict: "escalate", reason: "No way to express this." }), operations: [], reference: "r" })
  assert.equal(out.ticket.created, false); assert.match(out.say, /do not think this is something to do here/); assert.match(out.say, /not on a board/)
})
test("turn: an unreadable model answer is an error, not a guess", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a8.txt", "sorry, no json") })
  await assert.rejects(turn({ role, messages: [{ who: "you", text: "hi" }] }, { frontDoor: async () => ({}) }), (e) => e.unreadable === true)
})
test("openTicket without a board says so", async () => {
  env({})
  assert.deepEqual(await openTicket({ summary: "s" }), { created: false, why: "No ticket board is connected here." })
})
test("guard: numbers and brands the visitor did not give", () => {
  assert.deepEqual(addedByAgent("Give members 15% off.", "a discount for members please", role.label), { numbers: [15], brands: [] })
  assert.deepEqual(addedByAgent("Give members 15% off.", "15 percent for members", role.label), { numbers: [], brands: [] })
  assert.deepEqual(addedByAgent("Give Harbour Market members 10% off.", "10% off", role.label).brands, ["Harbour Market"])
  assert.deepEqual(addedByAgent("Give Harbour Fresh members 10% off.", "10% off", role.label).brands, [])
  assert.deepEqual(addedByAgent("Give Harbour Market members 10% off.", "10% off for market", role.label).brands, [])
})
test("guard: an address never travels on", () => {
  assert.equal(withoutAddresses("Tell jan.peeters@example.com when done"), "Tell [address removed] when done")
})
test("turn: a number the visitor never gave is not sent", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a9.json", { say: "I will ask.", request: "Give members 20% off next weekend." }) })
  let asked = 0
  const out = await turn({ role, messages: [{ who: "you", text: "a discount for members next weekend" }] }, { frontDoor: async () => { asked++; return {} } })
  assert.equal(asked, 0); assert.equal(out.routed.hold, "added"); assert.deepEqual(out.added.numbers, [20]); assert.match(out.say, /did not send it/)
})
test("turn: the address is gone before Promotions & Pricing and the ticket see the request", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a10.json", { say: "", request: "Buy two, get one free. Mail jan@example.com when done." }), VISITOR_LINT_FIXTURE: fx("l10.json", { ...base, about_promotions: 0.95 }) })
  const seen = []
  const out = await turn({ role, messages: [{ who: "you", text: "buy 2 get 1 free, mail jan@example.com" }] }, { frontDoor: async (id, text) => { seen.push(text); return { verdict: "refused", reason: "No." } } })
  assert.doesNotMatch(seen[0], /@/); assert.doesNotMatch(out.request, /@/)
})
test("turn: a QA run opens no ticket", async () => {
  env({ VISITOR_AGENT_FIXTURE: fx("a11.json", { say: "", request: "Buy two, get one free for members." }), VISITOR_LINT_FIXTURE: fx("l11.json", { ...base, about_promotions: 0.95 }), FEASIBILITY_FIXTURE: fx("f11.json", { way: "code", summary: "x", why: "y", touches: [], needs: [], size: "small" }), TICKET_FIXTURE: fx("t11.json", { created: true, key: "KAN-9" }) })
  const out = await turn({ role, messages: [{ who: "you", text: "buy two get one free for members" }] }, { frontDoor: async () => ({ verdict: "escalate", reason: "No way." }), operations: [], reference: "r", tickets: false })
  assert.equal(out.ticket.created, false); assert.match(out.ticket.why, /QA run/)
})

test("a ticket's note prefers an agent, and requests on one theme are counted on one ticket", async () => {
  const { themeOf, ticketFor: ticket } = await import("./visitor-agent.mjs")
  assert.deepEqual([themeOf("Discount per product!"), themeOf("  "), themeOf("a".repeat(40)).length, themeOf("buy-two get_one FREE for members next weekend please")], ["discount-per-product", "", 30, "buy-two-get-one-free-for-membe"])
  const named = checkFeasibility({ way: "judgement", theme: "Discount Per Product", summary: "A discount on strawberries only", why: "An agent can pick the products.", touches: [], needs: [], size: "small" }, rules)
  assert.deepEqual([named.theme, named.way_means.startsWith("an agent")], ["discount-per-product", true])
  assert.equal(checkFeasibility({ way: "code", summary: "Buy two get one free", why: "The price must be exact.", touches: [], needs: [] }, rules).theme, "buy-two-get-one-free", "without a theme the summary gives it")
  const t = ticket({ reference: "ab12cd34", represents: "Purchasing team", request: "20% off strawberries", front_door: "It cannot limit one to a product today.", note: named })
  assert.equal(t.theme, "discount-per-product")
  assert.match(t.description, /Order of preference: an agent first, a rule as data second, code last/)
  assert.match(/^[a-z0-9][a-z0-9-]{0,29}$/.test(t.theme) ? "ok" : "no", /ok/, "the form the board accepts")
})

test("the server's log lines go to the relay in batches, wait when it does not answer, and the queue has an end", async () => {
  const before = process.env.TICKET_URL
  process.env.TICKET_URL = "https://relay.test"
  try {
    const sent = []
    let up = false
    const log = makeRelayLog({ send: async (lines) => { if (!up) return null; sent.push(lines); return { kept: lines.length } }, every: 1e9, max: 120 })
    for (let i = 0; i < 130; i++) log.add(`line ${i}`)
    assert.equal(log.queued(), 120, "the oldest made room")
    await log.flush()
    assert.equal(log.queued(), 120, "kept while the relay does not answer")
    up = true
    await log.flush()
    assert.deepEqual(sent.map((b) => b.length), [50, 50, 20])
    assert.match(sent[0][0], /^\d\d:\d\d:\d\d \S+#\d+ line 10$/)
  } finally { if (before === undefined) delete process.env.TICKET_URL; else process.env.TICKET_URL = before }
})
