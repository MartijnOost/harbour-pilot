// A team's decision on a ticket goes through the rules desk: proposed as a rule with its own ticket, in force
// after a named person's yes, and only then does the developer agent work with it. A change of mind is a change
// to that rule, and goes the same way.
import { test } from "node:test"
import assert from "node:assert/strict"
import { makeChangeRequests, LAND, ASK, READ, CHANGED } from "./change-request.mjs"
import { makeRuleRegister } from "./rule-register.mjs"
import { look } from "./system-picture.mjs"
import { standInShop } from "./standin-shop.mjs"

const NOW = new Date("2026-12-20T20:00:00Z")
const anna = { name: "Anna", service: "catalogue" }
const REQUEST = "On the home page of our shop, please show the products grouped by aisle, instead of the empty page it shows now."

async function world({ first, later = null }) {
  const shop = await standInShop()
  const names = shop.db.products.slice(0, 2).map((p) => p.title)
  const stuck = { understood: "Show the products by aisle.", today: "The home page is empty.", data: { needed: true, why: "x", steps: [] }, code: { needed: false }, first: "data" }
  const ready = { ...stuck, data: { needed: true, why: "x", steps: [{ move: "collection", title: "Dairy", products: names }] } }
  const tickets = [], lands = [], follows = [], thread = [{ at: "2026-12-20T20:30:00Z", who: "Bo", text: first.text }]
  let ruleTickets = 0
  const rules = makeRuleRegister({
    services: { catalogue: "Catalogue and stock", shop: "Shop front" }, base: "https://ati.harbour.test", now: () => NOW,
    ticket: async (t) => { tickets.push(t); return { key: `CAT-${20 + ruleTickets++}` } },
    follow: async (key, confirmed) => { follows.push([key, confirmed]); return { status: confirmed ? "Validated" : "In Review", moved: confirmed } },
  })
  let landed = 0
  const changes = makeChangeRequests({ rules, look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => NOW,
    model: async (system, user) => {
      // The agent can prepare the steps only once it was told something by the team.
      if (system === LAND) { lands.push(user); landed++; return JSON.stringify(/WHAT THE TEAMS SAID/.test(user) ? ready : stuck) }
      if (system === ASK) return JSON.stringify({ question: "Which aisle does each product belong to?", options: ["Tell me.", "You do it by hand."], recommended: 1, why: "y" })
      if (system === READ) return JSON.stringify(first.read)
      if (system === CHANGED) return JSON.stringify(later.read)
      return JSON.stringify({ same: null, why: "x" })
    },
    ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
    comments: async (key, since) => thread.filter((c) => c.at > since) })
  const taken = changes.take({ request: REQUEST, as: "Harbour Fresh marketing team", product: "shop" })
  await taken.done
  await changes.listen()
  const part = () => changes.find(taken.ref).parts.find((p) => p.way === "data")
  const comments = () => tickets.filter((t) => t.count === false).map((t) => t.description)
  return { shop, rules, changes, tickets, lands, follows, thread, part, comments, steps: () => changes.find(taken.ref).steps.map((s) => s.what), landed: () => landed }
}

test("a team's decision becomes a proposed rule with its own ticket; the agent waits for the desk's yes", async () => {
  const w = await world({ first: { text: "Dairy for the first two.", read: { decision: "again", said: "The first two products belong to the aisle Dairy." } } })
  try {
    const waiting = w.rules.all("catalogue")
    assert.equal(waiting.length, 1)
    assert.equal(waiting[0].state, "proposed")
    assert.equal(waiting[0].statement, "The first two products belong to the aisle Dairy.")
    assert.equal(waiting[0].from.key, "CAT-9")
    const ruleTicket = w.tickets.find((t) => (t.labels ?? []).includes("rule"))
    assert.ok(ruleTicket, "the rule has a ticket of its own")
    assert.deepEqual(ruleTicket.relates, ["CAT-9"])
    assert.equal(w.part().rule.waits, waiting[0].id)
    assert.equal(w.part().steps, undefined, "nothing is prepared before the yes")
    assert.match(w.comments().at(-1), /A decision of your team is a rule, so it now waits at the rules desk and has its own ticket \(https:\/\/transformaitive\.atlassian\.net\/browse\/CAT-20\)/)
    assert.match(w.comments().at(-1), /confirms it here: https:\/\/ati\.harbour\.test\/ati\/desk\?service=catalogue#R-/)
    const before = w.landed()
    await w.changes.listen()
    assert.equal(w.landed(), before, "looking again does not work it out, and proposes nothing twice")
    assert.equal(w.rules.all("catalogue").length, 1)

    // The yes at the desk: the ticket follows, and the agent works it out with the rule.
    const yes = await w.rules.confirm(waiting[0].id, anna)
    assert.match(yes.done.join(" "), /Its ticket CAT-20 is on Validated\./)
    assert.match(yes.done.join(" "), /works this request out again with the rule/)
    await yes.settled
    assert.equal(yes.status, 200)
    assert.deepEqual(w.follows.at(-1), ["CAT-20", true])
    assert.equal(w.part().rule.in_force, waiting[0].id)
    assert.equal(w.part().steps.length, 1, "with the confirmed rule the steps are prepared")
    assert.match(w.lands.at(-1), /Catalogue and stock \(CAT-9\): The first two products belong to the aisle Dairy\./)
    assert.match(w.lands.at(-1), /THE RULES IN FORCE, CONFIRMED BY THE TEAMS AT THE RULES DESK/)
    assert.ok(w.steps().some((s) => /^The rule is confirmed at the rules desk/.test(s)))
  } finally { await w.shop.close() }
})

test("a change of mind on the ticket changes nothing by itself: it is a change to the rule, and waits at the desk", async () => {
  const w = await world({ first: { text: "Dairy for the first two.", read: { decision: "again", said: "The first two products belong to the aisle Dairy." } }, later: { read: { decision: "again", said: "The first two products belong to the aisle Fresh." } } })
  try {
    const first = w.rules.all("catalogue")[0]
    await (await w.rules.confirm(first.id, anna)).settled
    assert.equal(w.part().steps.length, 1)
    w.thread.push({ at: "2026-12-20T21:30:00Z", who: "Bo", text: "We changed our mind: they belong to Fresh." })
    await w.changes.listen()
    const second = w.rules.all("catalogue").find((r) => r.state === "proposed")
    assert.ok(second, "the change is proposed as a rule")
    assert.equal(second.replaces, first.id)
    assert.deepEqual(w.rules.inForce("catalogue").map((r) => r.id), [first.id], "until the yes the earlier rule holds")
    assert.equal(w.part().steps.length, 1, "and what was prepared under it stays")
    assert.match(w.comments().at(-1), /Understood: that would change the earlier decision\./)
    const ruleTickets = w.tickets.filter((t) => (t.labels ?? []).includes("rule"))
    assert.equal(ruleTickets.length, 2)
    assert.deepEqual(ruleTickets[1].relates, ["CAT-9", "CAT-20"], "the change's ticket is linked to the ticket it was said on and to the earlier rule")

    await (await w.rules.confirm(second.id, anna)).settled
    assert.equal(w.rules.get(first.id).state, "replaced")
    assert.equal(w.part().rule.in_force, second.id)
    assert.match(w.lands.at(-1), /Catalogue and stock \(CAT-9\): The first two products belong to the aisle Fresh\. \(This replaces their earlier rule: The first two products belong to the aisle Dairy\.\)/)
    assert.ok(w.steps().some((s) => /^A rule of Catalogue and stock was replaced at the rules desk/.test(s)))
  } finally { await w.shop.close() }
})

test("a rule changed at the desk itself reaches the parts that rested on it", async () => {
  const w = await world({ first: { text: "Dairy for the first two.", read: { decision: "again", said: "The first two products belong to the aisle Dairy." } } })
  try {
    const first = w.rules.all("catalogue")[0]
    await (await w.rules.confirm(first.id, anna)).settled
    const before = w.landed()
    const second = await w.rules.propose({ service: "catalogue", statement: "The first two products belong to the aisle Fresh.", by: "Anna", replaces: first.id })
    assert.equal(w.landed(), before)
    await (await w.rules.confirm(second.id, anna)).settled
    assert.ok(w.landed() > before, "the part is worked out again")
    assert.match(w.comments().at(-1) + w.comments().at(-2), /The rule this part rests on was replaced at the rules desk/)
  } finally { await w.shop.close() }
})

test("without a rules desk the agent works as before", async () => {
  const shop = await standInShop()
  try {
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => NOW, model: async () => "{}", ticket: async () => ({ created: false }) })
    assert.ok(changes.take)
  } finally { await shop.close() }
})
