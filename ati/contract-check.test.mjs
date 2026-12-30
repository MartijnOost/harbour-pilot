/**
 * The contract check names every difference once, by its place and without the number of an item, so that the same
 * difference reads the same on every run and a person's answer can hold for exactly what that person saw.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { makeContractCheck } from "./contract-check.mjs"

const spec = {
  components: { schemas: {
    Thing: { type: "object", required: ["id", "kind"], properties: { id: { type: "string" }, kind: { type: "string", enum: ["a", "b"] }, note: { type: "string" }, free: { type: "string", nullable: true }, size: { type: "number" }, on: { type: "boolean" }, parts: { type: "array", items: { $ref: "#/components/schemas/Part" } }, owner: { oneOf: [{ type: "string" }, { type: "object", required: ["id"], properties: { id: { type: "string" } } }] } } },
    Part: { type: "object", required: ["id"], properties: { id: { type: "string" }, weight: { type: "number" } } },
  } },
  paths: {
    "/things": { get: { responses: { 200: { content: { "application/json": { schema: { allOf: [{ type: "object", required: ["count"], properties: { count: { type: "number" } } }, { type: "object", properties: { things: { type: "array", items: { $ref: "#/components/schemas/Thing" } } } }] } } } } } } },
    "/nothing": { get: { responses: { 204: {} } } },
  },
}
const { check, differences } = makeContractCheck(spec)
const ok = { id: "1", kind: "a", note: "n", free: null, size: 2, on: true, parts: [{ id: "p", weight: 1 }], owner: "team" }
const list = (...things) => ({ status: 200, json: { count: things.length, things } })

test("an answer as the contract says holds", () => {
  assert.deepEqual(check("GET", "/things", list(ok, { ...ok, owner: { id: "o" } })), { ok: true })
})

test("every difference is named once, by its place, without the number of the item", () => {
  const got = check("GET", "/things", list({ ...ok, note: null }, { ...ok, note: null, parts: [{ weight: "heavy" }, { id: "p2", weight: null }] }, { id: "3", size: "big", on: "yes", kind: "c", owner: 7 }))
  assert.equal(got.ok, false)
  assert.deepEqual(got.differences, [
    'things[].kind: "c" is not one of the contract\'s values',
    "things[].note: null, contract says string",
    "things[].on: string, contract says boolean",
    "things[].owner: matches none of the contract's alternatives",
    "things[].parts[].id: missing, contract says required",
    "things[].parts[].weight: null, contract says number",
    "things[].parts[].weight: string, contract says number",
    "things[].size: string, contract says number",
  ])
  assert.equal(got.evidence, `${got.differences.slice(0, 5).join("; ")}; and 3 more`)
  assert.ok(!/\[\d/.test(got.evidence))
})

test("the same difference reads the same whatever comes first in the list", () => {
  const a = { ...ok, note: null }, b = { ...ok, parts: [{ id: "p" }, { weight: 2 }] }
  assert.deepEqual(differences(list(a, b, ok).json, spec.paths["/things"].get.responses[200].content["application/json"].schema), differences(list(ok, b, a).json, spec.paths["/things"].get.responses[200].content["application/json"].schema))
})

test("a call that failed, or one the contract has no answer for, is a finding without differences to accept", () => {
  const down = check("GET", "/things", { status: 500, json: { message: "boom" } })
  assert.deepEqual([down.ok, down.differences], [false, undefined])
  assert.match(down.evidence, /GET \/things answered 500: \{"message":"boom"\}/)
  const none = check("GET", "/nothing", { status: 200, json: {} })
  assert.deepEqual([none.ok, none.differences], [false, undefined])
  assert.match(none.evidence, /The contract has no 200 answer for GET \/nothing/)
  assert.match(check("GET", "/no-such-path", { status: 200, json: {} }).evidence, /has no 200 answer/)
  const shape = check("GET", "/things", { status: 200, json: { things: "none" } })
  assert.deepEqual(shape.differences, ["count: missing, contract says required", "things: string, contract says array"])
})

test("the real contract: every list the QA agent checks has an answer to hold against", () => {
  const real = makeContractCheck(JSON.parse(readFileSync(new URL("./harbour-contract.openapi.json", import.meta.url), "utf8")))
  for (const path of ["/admin/promotions", "/admin/campaigns", "/admin/customer-groups", "/admin/price-lists", "/admin/products", "/store/harbour/banners", "/store/harbour/rules"]) {
    const got = real.check("GET", path, { status: 200, json: {} })
    assert.doesNotMatch(got.evidence ?? "", /has no 200 answer/, path)
  }
})
