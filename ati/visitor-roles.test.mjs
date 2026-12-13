// Run with: node --test ati/visitor-roles.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cleanRole, heuristicRole, place, recordRole, rightsNeeded, rolesAsked } from "./visitor-roles.mjs"
import { proposalTicket, route, turn } from "./visitor-agent.mjs"

const A = (over = {}) => ({ inside_retailer: 0.1, outside_party: 0.1, sells: 0.1, buys: 0.1, owns_product: 0.1, not_a_role: 0.1, ...over })

test("the role text is cleaned before it is shown or kept", () => {
  assert.equal(cleanRole("  Store   manager \n"), "Store manager")
  assert.equal(cleanRole("buyer, mail me at jan@example.com"), "buyer, mail me at")
  assert.equal(cleanRole('<script>alert("x")</script>'), "script alert( x ) /script")
  assert.equal(cleanRole("x".repeat(200)).length, 60)
  assert.equal(cleanRole(null), "")
})

test("every role can be played; code decides what it may do", () => {
  const inside = place("store manager", A({ inside_retailer: 0.9, sells: 0.8 }))
  assert.deepEqual([inside.base, inside.nearest, inside.reading], ["purchasing", "fresh-marketing", "inside"])
  const buyer = place("finance controller", A({ inside_retailer: 0.9, buys: 0.9 }))
  assert.deepEqual([buyer.base, buyer.nearest, buyer.reading], ["purchasing", "purchasing", "inside"])
  const outside = place("supplier's planner", A({ outside_party: 0.9, buys: 0.8 }))
  assert.deepEqual([outside.base, outside.nearest, outside.reading], ["partner-agent", "partner-agent", "outside"])
  const unclear = place("gardener", A({ inside_retailer: 0.5 }))
  assert.deepEqual([unclear.base, unclear.reading], ["purchasing", "unclear"])
  const nonsense = place("asdf", A({ not_a_role: 0.95 }))
  assert.deepEqual([nonsense.base, nonsense.reading], ["partner-agent", "not_a_role"])
  for (const r of [inside, buyer, outside, unclear, nonsense]) assert.match(r.feedback, /a change is never prepared/)
})

test("nobody gets the owning team's rights by typing them", () => {
  for (const role of ["administrator", "Promotions & Pricing team"]) {
    const r = place(role, A({ inside_retailer: 0.9, owns_product: 0.95 }))
    assert.deepEqual([r.base, r.reading], ["purchasing", "owner"])
    assert.match(r.feedback, /Nobody gets those rights by typing them/)
  }
  // No placement ever borrows the owning team's or a brand team's login.
  for (const answers of [A(), A({ owns_product: 1, sells: 1, inside_retailer: 1 }), A({ sells: 1, inside_retailer: 1 }), A({ outside_party: 1, owns_product: 1 })]) {
    assert.ok(["purchasing", "partner-agent"].includes(place("x", answers).base))
  }
})

test("keywords stand in when no judge is connected", () => {
  assert.ok(heuristicRole("store manager").inside_retailer >= 0.7)
  assert.ok(heuristicRole("a supplier's planner").outside_party >= 0.7)
  assert.ok(heuristicRole("a supplier's planner").inside_retailer < 0.7)
  assert.ok(heuristicRole("admin").owns_product >= 0.7)
  assert.ok(heuristicRole("12345 !!!").not_a_role >= 0.7)
})

test("what a typed role would need, from the calls of its request", () => {
  assert.match(rightsNeeded([{ method: "POST", path: "/admin/campaigns" }, { method: "POST", path: "/admin/promotions?x=1" }, { method: "POST", path: "/admin/promotions" }]), /allowed: POST \/admin\/campaigns, POST \/admin\/promotions\. The owning team decides/)
  assert.match(rightsNeeded([]), /a login with a team of its own/)
})

test("the typed roles are kept without anything about the visitor, and counted", () => {
  const file = join(mkdtempSync(join(tmpdir(), "roles-")), "roles.jsonl")
  assert.deepEqual(rolesAsked(file), { total: 0, roles: [], recent: [] })
  const placed = place("store manager", A({ inside_retailer: 0.9, sells: 0.8 }))
  recordRole(file, { role: "store manager", placed, source: "fixture" }, new Date("2026-12-13T10:00:00Z"))
  recordRole(file, { role: "Store Manager", placed, source: "fixture" }, new Date("2026-12-13T11:00:00Z"))
  recordRole(file, { role: "buyer", placed: place("buyer", A({ inside_retailer: 0.9, buys: 0.9 })), source: "fixture" }, new Date("2026-12-13T12:00:00Z"))
  const line = JSON.parse(readFileSync(file, "utf8").split("\n")[0])
  assert.deepEqual(Object.keys(line).sort(), ["at", "base", "judged_by", "nearest", "reading", "role"])
  const list = rolesAsked(file)
  assert.equal(list.total, 3)
  assert.deepEqual(list.roles.map((r) => [r.role, r.times]), [["store manager", 2], ["buyer", 1]])
  assert.equal(list.recent[0].role, "buyer")
})

// ---- In the conversation ---------------------------------------------------------
const fixtures = (agent, lintAnswers) => {
  const dir = mkdtempSync(join(tmpdir(), "va-"))
  const fs = { agent: join(dir, "a.json"), lint: join(dir, "l.json") }
  return import("node:fs").then(({ writeFileSync }) => { writeFileSync(fs.agent, JSON.stringify(agent)); writeFileSync(fs.lint, JSON.stringify(lintAnswers)); process.env.VISITOR_AGENT_FIXTURE = fs.agent; process.env.VISITOR_LINT_FIXTURE = fs.lint })
}
const PROMO = { about_promotions: 0.95, about_catalogue: 0.05, about_orders: 0.05, about_accounts: 0.05, new_capability: 0.05, for_someone_else: 0.05 }
const proposalFront = { verdict: "people", proposal: true, reason: "Purchasing team may look and propose.", understood: { percentage: 20, audience: "Members" }, plan: [{ method: "POST", path: "/admin/campaigns" }, { method: "POST", path: "/admin/promotions" }] }

test("a requester who only proposes is not held for naming a brand: nothing is done in anyone's name", () => {
  assert.equal(route({ ...PROMO, for_someone_else: 0.9 }).hold, "not_yours")
  assert.equal(route({ ...PROMO, for_someone_else: 0.9 }, { proposes: true }).to.id, "promotions-pricing")
})

test("a proposal goes to the board as a ticket, and nothing waits for confirmation", async () => {
  await fixtures({ say: "I will ask.", request: "Propose 20% off for members next weekend on strawberries." }, { ...PROMO, for_someone_else: 0.8 })
  const tickets = []
  process.env.TICKET_FIXTURE = ""
  const out = await turn({ role: { id: "purchasing", label: "Purchasing team", proposes: true }, messages: [{ who: "you", text: "We have too many strawberries. Propose 20% off for members next weekend" }] }, {
    frontDoor: async (roleId, text) => { tickets.push([roleId, text]); return proposalFront }, operations: [], reference: "ab12cd34", tickets: false,
  })
  assert.equal(out.proposal, true)
  assert.equal(out.front_door.needs_confirmation, undefined)
  assert.deepEqual(tickets[0][0], "purchasing")
  assert.match(out.say, /No change was prepared\. Purchasing team may look and propose\./)
  assert.match(out.say, /Nothing changes in the product until the team picks it up\./)
  assert.equal(out.ticket.created, false)
})

test("the ticket for a typed role says what it would take; the one for Purchasing does not", () => {
  const typed = proposalTicket({ reference: "ab12cd34", represents: "store manager (a typed role)", typed: true, request: "Give my store 10% off on Saturday.", front: proposalFront })
  assert.match(typed.summary, /^Typed role: store manager \(a typed role\): Give my store/)
  assert.match(typed.description, /The system has no such requester yet\./)
  assert.match(typed.description, /allowed: POST \/admin\/campaigns, POST \/admin\/promotions/)
  assert.deepEqual(typed.labels, ["playground", "proposal", "typed-role"])
  assert.ok(!/@/.test(typed.description))
  const team = proposalTicket({ reference: "ab12cd34", represents: "Purchasing team", typed: false, request: "Propose 20% off.", front: proposalFront })
  assert.match(team.summary, /^Proposal: Purchasing team: Propose 20% off\./)
  assert.ok(!/own rights/.test(team.description))
  assert.deepEqual(team.labels, ["playground", "proposal"])
})

// ---- One team's agent hands over to another team's agent ---------------------------
import { handed } from "./visitor-agent.mjs"
const handFront = { verdict: "people", proposal: true, hand_to: "fresh-marketing", reason: "Offers to customers are Harbour Fresh marketing team's call. Purchasing team may look and propose, so I pass this to their agent." }

test("what is another team's call goes to that team's agent, not to the board", async () => {
  await fixtures({ say: "I will ask.", request: "Give members 20% off next weekend." }, PROMO)
  const got = []
  const out = await turn({ role: { id: "purchasing", label: "Purchasing team", proposes: true }, messages: [{ who: "you", text: "Give members 20% off next weekend" }] }, {
    frontDoor: async () => handFront, operations: [], reference: "ab12cd34",
    handOver: async (h) => { got.push(h); return { id: "h1", to: h.to, to_label: "Harbour Fresh marketing team", from: h.from, request: h.request, state: "waiting", verdict: "accept", understood: { percentage: 20, audience: "Members" } } },
  })
  assert.deepEqual(got, [{ to: "fresh-marketing", from: "Purchasing team", request: "Give members 20% off next weekend." }])
  assert.equal(out.handover.id, "h1"); assert.equal(out.ticket, undefined)
  assert.match(out.say, /Promotions & Pricing answered: Offers to customers are Harbour Fresh marketing team's call\./)
  assert.match(out.say, /Harbour Fresh marketing team's agent prepared it \(20% off for members\), inside its team's own rules\. It now waits in the inbox of Harbour Fresh marketing team/)
  assert.ok(!/front door/i.test(out.say))
})

test("a typed role has no team to hand over for: its proposal still goes to the board", async () => {
  await fixtures({ say: "I will ask.", request: "Give members 20% off next weekend." }, PROMO)
  let handedOver = 0
  const out = await turn({ role: { id: "purchasing", label: "store manager (a typed role)", typed: true, proposes: true }, messages: [{ who: "you", text: "Give members 20% off next weekend" }] }, {
    frontDoor: async () => ({ ...proposalFront }), handOver: async () => { handedOver++ }, operations: [], reference: "ab12cd34", tickets: false,
  })
  assert.equal(handedOver, 0); assert.equal(out.handover, undefined); assert.ok(out.ticket)
})

test("what the receiving agent did, in plain words", () => {
  const base = { to_label: "Harbour Fresh marketing team" }
  assert.match(handed({ ...base, verdict: "questions", questions: ["How much discount, as a percentage?"] }), /agent needs to know more before it can prepare anything: How much discount/)
  assert.match(handed({ ...base, verdict: "refused", reason: "Above 30%." }), /agent said no: Above 30%\./)
  assert.match(handed({ ...base, verdict: "people", reason: "Not sure." }), /did not decide this by itself: Not sure\./)
  assert.match(handed({ ...base, verdict: "escalate", reason: "No such call." }), /cannot do this with the product as it is today/)
})
