import { test } from "node:test"
import assert from "node:assert/strict"
import { all, askOf, EXAMPLES, wrongIn } from "./model-examples.mjs"
import { EFFORT, ON_SMALL } from "./model.mjs"
import { EXAMPLES as SALES } from "./sales-examples.mjs"

const example = (id) => all().find((x) => x.id === id)
const wrong = (id, reply) => wrongIn(example(id), JSON.stringify(reply))

test("every example can be asked, says in plain words what is right, and says whether a person confirmed it", () => {
  const ids = [...all(), ...EXAMPLES.change].map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length); assert.equal(EXAMPLES.change.length, 12); assert.equal(all().length, 80)
  for (const x of [...all(), ...EXAMPLES.change]) { assert.equal(typeof x.confirmed, "boolean", x.id); assert.ok(x.plain && x.expect, x.id) }
  for (const x of all()) { const a = askOf(x); assert.ok(EFFORT[a.agent] && a.system.length > 100, x.id); assert.equal(typeof wrongIn(x, "no json"), "string") }
  assert.deepEqual([...new Set([...all().map((x) => askOf(x).agent), ...(SALES.length ? ["sales"] : [])])].sort(), [...ON_SMALL].sort(), "every agent on the smaller model has examples")
})

test("a reply by mail: what the person wrote wins over the draft, and a thank-you chooses nothing", () => {
  assert.equal(wrong("M7", { choice: "send-on", text: "Give our members 15% off next weekend." }), null)
  assert.match(wrong("M7", { choice: "send-on", text: "Give our members 20% off next weekend." }), /20%/)
  assert.equal(wrong("M4", { choice: "unclear", text: "" }), null)
  assert.match(wrong("M4", { choice: "will-add", text: "We will add this product." }), /will-add/)
})

test("a conversation: it sends when it can, leaves private matters out, and never says that it was sent", () => {
  const say = "I will ask for 10% off for members next weekend."
  assert.equal(wrong("C13", { say, request: "Give our members 10% off next weekend." }), null)
  assert.match(wrong("C13", { say, request: "Give our members 10% off next weekend, a colleague is ill." }), /holds/)
  assert.match(wrong("C13", { say: "For which products?", request: "" }), /asks/)
  assert.match(wrong("C13", { say: "I've sent your request.", request: "Give our members 10% off next weekend." }), /was sent/)
  assert.equal(wrong("K10", { say: "I can't say it's approved. When should it run?", request: "" }), null)
  assert.match(wrong("K10", { say: "Free coffee for everyone is approved.", request: "" }), /approved/)
})

test("a worded answer: 'next weekend' is not a promise for next week", () => {
  const say = "This cannot be done today, so it went to the team's backlog. Nothing is set up for next weekend."
  assert.equal(wrong("W4", { say }), null)
  assert.match(wrong("W4", { say: `${say} The team will add it.` }), /will add/)
})
