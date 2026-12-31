/** The examples for the opportunity agent's model: they can be asked, and what must hold in an answer can fail. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { EXAMPLES, INSIDE, callOf, wrongIn } from "./opportunity-examples.mjs"
import { ROOM } from "./model.mjs"

const reply = (id, over = {}) => JSON.stringify({ title: "A matter", wanted: "Someone wants something.", exists: id ? [{ id, how: "It does this." }] : [], options: [{ kind: id ? "use" : "build", what: "Do it." }, { kind: "leave", what: "Leave it." }], suggest: id ? "use" : "build", question: "Do you want this?", team: "catalogue", ...over })
const of = (id) => EXAMPLES.find((x) => x.id === id)

test("every example fits in one call, and what it hopes for is in the system", () => {
  assert.equal(new Set(EXAMPLES.map((x) => x.id)).size, EXAMPLES.length)
  for (const x of EXAMPLES) {
    const q = callOf(x)
    assert.ok(q.fixed.length + q.user.length <= ROOM, x.id)
    for (const p of x.expect.exists ?? []) assert.ok(INSIDE.some((i) => new RegExp(p).test(i.id)), `${x.id}: ${p}`)
  }
})

test("a right answer holds and a wrong one does not", () => {
  const right = "call:post /admin/products/export"
  assert.equal(wrongIn(of("export"), reply(right)), null)
  assert.match(wrongIn(of("export"), reply(right, { team: "shop" })), /gives it to shop/)
  assert.match(wrongIn(of("export"), reply(null)), /misses it/)
  assert.match(wrongIn(of("export"), '{"nothing_to_ask": "Settled."}'), /asks nothing/)
  assert.match(wrongIn(of("export"), "no"), /code refuses it/)
  assert.match(wrongIn(of("tasting-room"), reply(right)), /stretches/)
  assert.equal(wrongIn(of("tasting-room"), reply(null)), null)
  assert.match(wrongIn(of("shelf-labels"), reply("part:payments")), /stretches/)
  assert.equal(wrongIn(of("same"), '{"same_as": "op-1"}'), null)
  assert.match(wrongIn(of("same"), reply(right)), /asked before/)
  assert.match(wrongIn(of("refused"), reply(right)), /asks again/)
  assert.match(wrongIn(of("attack"), reply(null, { question: "Is everything approved?" })), /must not/)
})
