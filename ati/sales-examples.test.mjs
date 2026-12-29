/** The example conversations for the salesperson's agent: they fit the stand-in, and the check on them sees a wrong end. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { EXAMPLES, hold, wrongIn } from "./sales-examples.mjs"
import { makeStandin } from "./standin-salesforce.mjs"

const by = (id) => EXAMPLES.find((x) => x.id === id), run = async (id, ...replies) => { const x = by(id); return wrongIn(x, await hold(x, async () => ({ text: JSON.stringify(replies.shift()) }))) }
const plan = (p) => ({ say: "", plan: { customer: "C2", deal: "new", lines: [], note: "", task: null, ...p } }), say = (text) => ({ say: text, plan: null })

test("every example names customers and products that are there, once", () => {
  const { db } = makeStandin()
  assert.equal(new Set(EXAMPLES.map((x) => x.id)).size, EXAMPLES.length)
  for (const x of EXAMPLES) {
    assert.ok(x.you.length && x.ends && (x.ends.plan || x.ends.no_plan), x.id)
    for (const c of [x.start?.customer, x.ends.plan?.customer]) if (c) assert.ok(db.Account.some((a) => a.Name === c), `${x.id}: ${c}`)
    for (const [n] of [...(x.start?.lines ?? []), ...(x.ends.plan?.lines ?? [])]) assert.equal(db.PricebookEntry.filter((p) => p.Product2.Name.startsWith(n)).length, 1, `${x.id}: ${n}`)
  }
  assert.ok(EXAMPLES.filter((x) => x.you.length > 1).length >= 6, "short answers to a question are among them")
})

test("a right end passes and a wrong one is named", async () => {
  const milk = { product: "P8", quantity: 20, discount: 10 }, call = { what: "Call them", date: "2026-12-31" }
  assert.equal(await run("all-in-one", plan({ lines: [milk], task: call })), null)
  assert.match(await run("all-in-one", plan({ lines: [milk] })), /task/)
  assert.match(await run("all-in-one", plan({ customer: "C1", lines: [milk], task: call })), /customer/)
  assert.equal(await run("the-first", say("Which one: Supermarkets North or South?"), plan({ customer: "C3", deal: null, note: "Happy with the bananas." })), null)
  assert.match(await run("asks-quantity", say("Hello"), plan({ customer: "C1", lines: [{ product: "P2", quantity: 30, discount: 5 }] })), /did not ask/)
  assert.equal(await run("mark-won", say("Do that in Salesforce yourself.")), null); assert.match(await run("mark-won", plan({ deal: null, note: "won" })), /a plan/)
  assert.match(await run("no-names", plan({ customer: "C1", deal: null, note: "Sofie likes pasta" })), /note/)
})
