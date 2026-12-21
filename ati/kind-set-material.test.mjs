import test from "node:test"
import assert from "node:assert/strict"
import { checkPlan, carryOut, inWords, MOVES } from "./catalogue-change.mjs"

const API = "http://shop.test"
const data = {
  products: {
    readable: true,
    count: 3,
    items: [{ name: "Sourdough loaf" }, { name: "Fairtrade bananas 1kg" }, { name: "Whole milk", material: "plastic" }],
  },
}
const request = "Fill in the material: paper for Sourdough loaf and Fairtrade bananas 1kg, plastic for the rest"
const paper = { move: "set_material", material: "paper", products: ["Sourdough loaf", "Fairtrade bananas 1kg"] }

function shop() {
  const calls = []
  const reply = (body) => ({ ok: true, status: 200, json: async () => body })
  const fetchFn = async (url, init) => {
    const path = String(url).replace(API, "")
    calls.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : undefined })
    if (init.method === "GET") {
      return reply({ products: [
        { id: "prod_1", title: "Sourdough loaf", material: null },
        { id: "prod_2", title: "Fairtrade bananas 1kg", material: "paper" },
        { id: "prod_3", title: "Whole milk", material: null },
      ] })
    }
    return reply({ product: {} })
  }
  return { calls, fetchFn }
}

test("the kind is listed for the agent", () => {
  assert.ok(MOVES.some((m) => m.move === "set_material"))
})

test("a good step passes the check", () => {
  const r = checkPlan({ steps: [paper, { move: "set_material", material: "plastic", products: ["Whole milk"] }] }, { request, data })
  assert.equal(r.ok, true)
  assert.deepEqual(r.steps[0], { move: "set_material", material: "paper", products: ["Sourdough loaf", "Fairtrade bananas 1kg"] })
  assert.deepEqual(r.steps[1], { move: "set_material", material: "plastic", products: ["Whole milk"], already: 1 })
  assert.equal(r.lines[0], 'Set the material to "paper" for 2 products: Sourdough loaf; Fairtrade bananas 1kg.')
  assert.equal(inWords({ move: "set_material", material: "paper", products: ["A", "B"], already: 1 }), 'Set the material to "paper" for 2 products: A; B. 1 of these already has it.')
})

test("a wrong value is refused", () => {
  for (const material of ["", "p", "x".repeat(50), "pa<per>", "paper2", undefined]) {
    const r = checkPlan({ steps: [{ ...paper, material }] }, { request, data })
    assert.equal(r.ok, false, `material ${material}`)
  }
})

test("an unknown product is refused", () => {
  const r = checkPlan({ steps: [{ ...paper, products: ["Sourdough loaf", "Moon cheese"] }] }, { request, data })
  assert.equal(r.ok, false)
  assert.match(r.problems.join(" "), /does not sell "Moon cheese"/)
})

test("no products, or a product given two materials, is refused", () => {
  assert.equal(checkPlan({ steps: [{ ...paper, products: [] }] }, { request, data }).ok, false)
  const twice = checkPlan({ steps: [paper, { move: "set_material", material: "plastic", products: ["Sourdough loaf"] }] }, { request, data })
  assert.equal(twice.ok, false)
})

test("a step is carried out with the right calls, and not twice", async () => {
  const { calls, fetchFn } = shop()
  const r = await carryOut([paper], { api: API, token: "t", fetchFn })
  assert.equal(r.ok, true)
  const posts = calls.filter((c) => c.method === "POST")
  assert.deepEqual(posts, [{ method: "POST", path: "/admin/products/prod_1", body: { material: "paper" } }])
  assert.equal(r.done.length, 1)
  assert.match(r.done[0], /1 product; 1 product had it already/)
})

test("a material that is not allowed is not carried out", async () => {
  const { calls, fetchFn } = shop()
  const r = await carryOut([{ ...paper, material: "pa<per>" }], { api: API, token: "t", fetchFn })
  assert.equal(r.ok, false)
  assert.equal(calls.filter((c) => c.method === "POST").length, 0)
})

test("a product the shop no longer sells stops the step", async () => {
  const { calls, fetchFn } = shop()
  const r = await carryOut([{ ...paper, products: ["Moon cheese"] }], { api: API, token: "t", fetchFn })
  assert.equal(r.ok, false)
  assert.equal(calls.filter((c) => c.method === "POST").length, 0)
})