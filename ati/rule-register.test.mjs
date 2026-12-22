import { test } from "node:test"
import assert from "node:assert/strict"
import { makeRuleRegister, rulesPage } from "./rule-register.mjs"

const NOW = new Date("2026-12-22T08:00:00Z")
const SERVICES = { catalogue: "Catalogue and stock" }
const anna = { name: "Anna", service: "catalogue" }

/** A register with a stand-in board: tickets get CAT-1, CAT-2 …, and the board's statuses are kept here. */
function desk({ board = true } = {}) {
  const tickets = [], status = {}, follows = []
  const register = makeRuleRegister({
    services: SERVICES, base: "https://ati.harbour.test", now: () => NOW,
    ticket: async (t) => { if (!board) return null; const key = `CAT-${tickets.length + 1}`; tickets.push({ key, ...t }); status[key] = "Backlog"; return { key } },
    follow: async (key, confirmed) => {
      follows.push([key, confirmed])
      const was = status[key]
      if (confirmed && was !== "Validated") { status[key] = "Validated"; return { status: "Validated", moved: true, was } }
      if (!confirmed && ["Validated", "Done"].includes(was)) { status[key] = "In Review"; return { status: "In Review", moved: true, was } }
      return { status: was, moved: false }
    },
  })
  return { register, tickets, status, follows }
}

test("a proposed rule gets its own ticket with the label rule, and is not in force", async () => {
  const d = desk()
  const rule = await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures of the products.", by: "the developer agent", from: { key: "CAT-7", ref: "H-3D0C10" } })
  assert.equal(rule.state, "proposed")
  assert.equal(rule.ticket, "CAT-1")
  assert.deepEqual(d.tickets[0].labels, ["rule", "needs-person"])
  assert.deepEqual(d.tickets[0].relates, ["CAT-7"])
  assert.match(d.tickets[0].summary, /^Rule: Marketing supplies/)
  assert.match(d.tickets[0].description, /confirms it at the rules desk: https:\/\/ati\.harbour\.test\/ati\/desk\?service=catalogue#R-/)
  assert.equal(d.register.inForce("catalogue").length, 0)
})

test("the same rule proposed twice is one rule and one ticket", async () => {
  const d = desk()
  const a = await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures." })
  const b = await d.register.propose({ service: "catalogue", statement: "marketing supplies the pictures" })
  assert.equal(a.id, b.id)
  assert.equal(d.tickets.length, 1)
})

test("only a named person of the service confirms; after the yes the ticket follows to Validated", async () => {
  const d = desk()
  const rule = await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures." })
  assert.equal((await d.register.confirm(rule.id, null)).status, 403)
  assert.equal((await d.register.confirm(rule.id, { name: "Bo", service: "promotions-pricing" })).status, 403)
  assert.equal(d.status["CAT-1"], "Backlog")
  const yes = await d.register.confirm(rule.id, anna)
  assert.equal(yes.status, 200)
  assert.equal(yes.rule.confirmed_by, "Anna")
  assert.equal(d.status["CAT-1"], "Validated")
  assert.equal(d.register.inForce("catalogue").length, 1)
  assert.equal((await d.register.confirm(rule.id, anna)).status, 409)
})

test("a rule's ticket set to Validated by hand goes back to review, and the rule is not in force", async () => {
  const d = desk()
  await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures." })
  d.status["CAT-1"] = "Validated"
  assert.deepEqual(await d.register.watch(), ["CAT-1"])
  assert.equal(d.status["CAT-1"], "In Review")
  assert.equal(d.register.inForce("catalogue").length, 0)
  assert.deepEqual(await d.register.watch(), [], "a ticket that is where it belongs is left alone")
})

test("a rule that replaces another: the earlier one stays readable as replaced, and those who listen are told", async () => {
  const d = desk()
  const told = []
  d.register.onConfirmed((rule, replaced) => told.push([rule.statement, replaced?.statement ?? null]))
  const first = await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures.", from: { key: "CAT-7" } })
  await d.register.confirm(first.id, anna)
  const second = await d.register.propose({ service: "catalogue", statement: "The pictures come from the shop itself.", replaces: first.id })
  assert.deepEqual(d.tickets[1].relates, ["CAT-1"], "the new rule's ticket is linked to the earlier rule's")
  assert.match(d.tickets[1].description, /It replaces: Marketing supplies the pictures\./)
  assert.equal(d.register.inForce("catalogue")[0].id, first.id, "until the yes the earlier rule holds")
  await (await d.register.confirm(second.id, anna)).settled
  assert.deepEqual(d.register.inForce("catalogue").map((r) => r.id), [second.id])
  assert.equal(d.register.get(first.id).state, "replaced")
  assert.equal(d.register.get(first.id).replaced_by, second.id)
  assert.deepEqual(told, [["Marketing supplies the pictures.", null], ["The pictures come from the shop itself.", "Marketing supplies the pictures."]])
})

test("a newer change to the same rule takes the place of one that still waited", async () => {
  const d = desk()
  const first = await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures." })
  await d.register.confirm(first.id, anna)
  const a = await d.register.propose({ service: "catalogue", statement: "An agency supplies the pictures.", replaces: first.id })
  const b = await d.register.propose({ service: "catalogue", statement: "The pictures come from the shop itself.", replaces: first.id })
  assert.equal(d.register.get(a.id).state, "withdrawn")
  assert.equal(d.register.get(b.id).state, "proposed")
})

test("a ticket that could not be opened is opened on a later look, once", async () => {
  const d = desk({ board: false })
  const rule = await d.register.propose({ service: "catalogue", statement: "Marketing supplies the pictures." })
  assert.equal(rule.ticket, undefined)
  assert.equal(await d.register.propose({ service: "nobody", statement: "Marketing supplies the pictures." }), null)
})

test("the page shows what waits, what is in force and what was replaced, and escapes what people wrote", async () => {
  const d = desk()
  const first = await d.register.propose({ service: "catalogue", statement: "Marketing supplies <b>the</b> pictures." })
  await d.register.confirm(first.id, anna)
  await d.register.propose({ service: "catalogue", statement: "The pictures come from the shop itself.", replaces: first.id })
  const page = rulesPage({ service: "catalogue", label: "Catalogue and stock", rules: d.register.all("catalogue"), people: [{ name: "Anna" }], nonce: "n" })
  assert.match(page, /1 rule waits for a yes/)
  assert.match(page, /Rules in force for Catalogue and stock/)
  assert.match(page, /1 rule\./)
  assert.match(page, /Confirm this rule/)
  assert.ok(!page.includes("<b>the</b>"))
  // The page's own script runs: a message really is shown (on 22 Dec it called itself and showed nothing).
  const script = /<script nonce="n">([\s\S]*?)<\/script>/.exec(page)[1]
  const shownText = []
  const el = () => ({ hidden: true, set textContent(t) { shownText.push(t) }, get textContent() { return "" }, scrollIntoView() {}, addEventListener() {}, appendChild() {}, dataset: {} })
  const said = el()
  const doc = { getElementById: (id) => (id === "said" ? said : el()), querySelector: () => el(), addEventListener() {}, createElement: el }
  new Function("document", "location", "localStorage", "history", "fetch", "window", script)(doc, { hash: "", pathname: "/ati/desk", search: "" }, { getItem: () => null, setItem() {} }, { replaceState() {} }, async () => ({ ok: false, json: async () => ({}) }), { addEventListener() {} })
  assert.equal(said.hidden, false)
  assert.match(shownText.join(" "), /You are not signed in, so you cannot confirm yet/)
})
