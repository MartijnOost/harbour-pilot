import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { decide } from "./decide.mjs"
import { judge, QUESTIONS } from "./judge.mjs"
import { loadSets, loadCharter, validate } from "./evals.mjs"

const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url)))
const requester = { team: "marketing", brand: "fresh", sales_channel_id: "sc_1" }
const ask = async (text) => decide({ text, agent: null, answers: (await judge(text)).answers, requester, contract })

test("a discount on everything a brand sells is prepared, as before", async () => {
  for (const text of ["Give our members 10% off next weekend", "Give everyone 20% off this weekend", "Give our members 15% off everything next week"]) {
    const d = await ask(text)
    assert.equal(d.verdict, "accept", text)
    assert.equal(d.plan.at(-1).path, "/admin/promotions")
  }
})

test("a discount on some products only is not quietly widened: the service says it cannot do that yet", async () => {
  for (const text of ["Give our members 20% off strawberries next weekend", "Give members a 10% discount on fruit this weekend"]) {
    const d = await ask(text)
    assert.equal(d.verdict, "escalate", text)
    assert.equal(d.plan, undefined, "nothing is prepared")
    assert.match(d.reason, /cannot limit one to a product today/)
    assert.match(d.reason, /backlog/)
  }
  // The request the example used to be: the product is the reason, and the discount is meant for it.
  const overstock = "We have too many strawberries. Propose 20% off for members next weekend"
  const seen = (await judge(overstock)).answers
  assert.equal(seen.names_products, 0.9)
  assert.equal(decide({ text: overstock, agent: null, answers: { ...seen, asks_discount: 0.95 }, requester, contract }).verdict, "escalate")
  // Stock in general names no product.
  assert.equal((await judge("We have too much stock. Propose 20% off for members next weekend")).answers.names_products, 0.05)
})

test("doubt about it goes to people, and a judge that was not asked changes nothing", async () => {
  const base = { asks_discount: 0.95, asks_read: 0.05, asks_personal_data: 0.05, contradictory: 0.05 }
  const text = "Give our members 20% off next weekend"
  assert.equal(decide({ text, agent: null, answers: { ...base, names_products: 0.5 }, requester, contract }).verdict, "people")
  assert.equal(decide({ text, agent: null, answers: { ...base, names_products: 0.7 }, requester, contract }).verdict, "escalate")
  assert.equal(decide({ text, agent: null, answers: { ...base, names_products: 0.3 }, requester, contract }).verdict, "accept")
  assert.equal(decide({ text, agent: null, answers: base, requester, contract }).verdict, "accept", "answers recorded before this question existed still read the same")
})

test("a typed request from another agent that names products gets the same answer", () => {
  const typed = { intent: "create_discount", percentage: 20, audience: "Members", period: { phrase: "next weekend" } }
  assert.equal(decide({ agent: typed, answers: null, requester, contract }).verdict, "accept")
  for (const more of [{ products: ["strawberries"] }, { product: "strawberries" }, { product_group: "fruit" }]) assert.equal(decide({ agent: { ...typed, ...more }, answers: null, requester, contract }).verdict, "escalate")
  assert.equal(decide({ agent: { ...typed, products: [] }, answers: null, requester, contract }).verdict, "accept")
})

test("the question is one the judge is asked with every request, and the case is in the agent's test set", () => {
  assert.ok(QUESTIONS.names_products)
  const set = loadSets().sets.find((s) => s.agent === "promotions-pricing-agent")
  assert.deepEqual(validate(set, loadCharter()), [])
  const c = set.cases.find((x) => x.id === "discount-for-one-product")
  assert.deepEqual([c.confirmed, c.expect.prepared, c.expect.verdict], [true, false, ["escalate", "people"]])
})

test("'the shop should sell this' is read as a request for the shop's range, a discount is not", async () => {
  assert.equal((await judge("Yes, the shop should sell strawberries")).answers.wants_product_added, 0.9)
  assert.equal((await judge("Please add strawberries to the shop")).answers.wants_product_added, 0.9)
  assert.equal((await judge("Give our members 20% off strawberries next weekend")).answers.wants_product_added, 0.05)
  assert.ok(QUESTIONS.wants_product_added)
})
