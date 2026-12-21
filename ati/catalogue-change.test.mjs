import { test } from "node:test"
import assert from "node:assert/strict"
import { checkPlan, carryOut, inWords, MOVES, CONTRACT } from "./catalogue-change.mjs"
import { look } from "./system-picture.mjs"
import { standInShop } from "./standin-shop.mjs"

const REQUEST = "On the home page of our shop, show the products grouped by aisle (Dairy, Bakery, Produce and so on), instead of the empty page it shows now."
const AISLES = {
  Dairy: ["Organic whole milk 1L", "Free-range eggs, 10 pack", "Greek yoghurt 500g"],
  Bakery: ["Sourdough loaf"],
  Produce: ["Fairtrade bananas 1kg", "Vine tomatoes 500g"],
  Pantry: ["Ground coffee 250g", "Spaghetti 500g", "Extra virgin olive oil 500ml", "Dark chocolate 72% 100g"],
}
const byAisle = (move, key) => Object.entries(AISLES).map(([name, products]) => ({ move, [key]: name, products }))
const seen = async (shop) => (await look({ api: shop.url, key: "pk_test" })).data
const token = "catalogue@harbour.test"

test("a plan that groups the products by aisle passes, and reads as plain words", async () => {
  const shop = await standInShop()
  try {
    const data = await seen(shop)
    const plan = checkPlan({ steps: byAisle("collection", "title") }, { request: REQUEST, data })
    assert.equal(plan.ok, true, plan.problems.join(" "))
    assert.equal(plan.steps.length, 4)
    assert.equal(plan.lines[0], 'Make the collection "Dairy" and put 3 products in it: Organic whole milk 1L; Free-range eggs, 10 pack; Greek yoghurt 500g.')
    // "Pantry" is not in the request. It is the subtitle of four products in the shop, so it may be used.
    assert.ok(plan.steps.some((s) => s.title === "Pantry"))
  } finally { await shop.close() }
})

test("what must be exact is held: a product the shop does not sell, a name from nowhere, a product in two collections", async () => {
  const shop = await standInShop()
  try {
    const data = await seen(shop)
    const check = (steps, request = REQUEST) => checkPlan({ steps }, { request, data })
    assert.match(check([{ move: "collection", title: "Dairy", products: ["Strawberries 500g"] }]).problems[0], /does not sell "Strawberries 500g"/)
    assert.match(check([{ move: "collection", title: "Winter specials", products: [] }]).problems[0], /neither in the request nor in the shop's data/)
    assert.match(check([{ move: "collection", title: "Dairy", products: ["Sourdough loaf"] }, { move: "collection", title: "Bakery", products: ["Sourdough loaf"] }]).problems[0], /in two collections/)
    assert.match(check([{ move: "collection", title: "Dairy", products: [] }, { move: "collection", title: "dairy", products: [] }]).problems[0], /in the plan twice/)
    assert.match(check([{ move: "delete_everything" }]).problems[0], /cannot be prepared/)
    assert.match(check([{ move: "collection", title: "<b>Dairy</b>", products: [] }]).problems[0], /cannot be the name/)
    assert.match(check(Array.from({ length: 13 }, () => ({ move: "collection", title: "Dairy", products: [] }))).problems[0], /More than 12 steps/)
    const refused = check([{ move: "collection", title: "Dairy", products: AISLES.Dairy }, { move: "collection", title: "Bakery", products: ["Croissant"] }])
    assert.equal(refused.ok, false); assert.deepEqual(refused.steps, [], "one problem refuses the whole plan")
    assert.deepEqual(checkPlan({ steps: [], why_not: "The request names no aisle." }, { request: REQUEST, data }).problems, ["The request names no aisle."])
    assert.equal(checkPlan({ steps: byAisle("collection", "title") }, { request: REQUEST, data: { ...data, products: { readable: false } } }).ok, false)
  } finally { await shop.close() }
})

test("a category goes only when it is empty, and one that is not there cannot go", async () => {
  const shop = await standInShop()
  try {
    const request = "Remove the clothing categories Shirts, Merch, Sweatshirts and Pants from the shop, and use the aisles as categories instead."
    let data = await seen(shop)
    const plan = checkPlan({ steps: [...["Shirts", "Merch", "Sweatshirts", "Pants"].map((name) => ({ move: "remove_category", name })), ...byAisle("category", "name")] }, { request, data })
    assert.equal(plan.ok, true, plan.problems.join(" "))
    assert.equal(plan.lines[0], 'Remove the category "Shirts". It holds no products.')
    assert.equal(plan.lines[4], 'Make the category "Dairy", for customers to see, and put 3 products in it: Organic whole milk 1L; Free-range eggs, 10 pack; Greek yoghurt 500g.')
    assert.match(checkPlan({ steps: [{ move: "remove_category", name: "Hats" }] }, { request, data }).problems[0], /no category "Hats"/)
    shop.db.products[0].category_ids.push("pcat_1")
    data = await seen(shop)
    assert.match(checkPlan({ steps: [{ move: "remove_category", name: "Shirts" }] }, { request, data }).problems[0], /holds 1 product, so it cannot be removed/)
  } finally { await shop.close() }
})

test("after a yes the plan is carried out with the team's own rights, and the shop shows it", async () => {
  const shop = await standInShop()
  try {
    const plan = checkPlan({ steps: byAisle("collection", "title") }, { request: REQUEST, data: await seen(shop) })
    const out = await carryOut(plan.steps, { api: shop.url, token })
    assert.equal(out.ok, true, out.failed)
    assert.equal(out.done[0], 'Made the collection "Dairy" and put 3 products in it.')
    const after = await seen(shop)
    assert.equal(after.collections.count, 4)
    assert.deepEqual(after.collections.items.find((c) => c.name === "Produce").products, ["Fairtrade bananas 1kg", "Vine tomatoes 500g"])
    assert.deepEqual(after.products.groups.collection, { Dairy: 3, Bakery: 1, Produce: 2, Pantry: 4 })
    // Said yes twice (a link opened again): nothing is made twice.
    const again = await carryOut(plan.steps, { api: shop.url, token })
    assert.equal(again.ok, true); assert.match(again.done[0], /was there already/)
    assert.equal(shop.db.collections.length, 4)
  } finally { await shop.close() }
})

test("categories: the old ones go, the new ones show to customers", async () => {
  const shop = await standInShop()
  try {
    const request = "Remove the clothing categories Shirts, Merch, Sweatshirts and Pants, and use the aisles as categories."
    const plan = checkPlan({ steps: [...["Shirts", "Merch", "Sweatshirts", "Pants"].map((name) => ({ move: "remove_category", name })), ...byAisle("category", "name")] }, { request, data: await seen(shop) })
    const out = await carryOut(plan.steps, { api: shop.url, token })
    assert.equal(out.ok, true, out.failed)
    const after = await seen(shop)
    assert.deepEqual(after["product-categories"].items.map((c) => c.name).sort(), ["Bakery", "Dairy", "Pantry", "Produce"])
    assert.deepEqual(after["product-categories"].items.find((c) => c.name === "Bakery").products, ["Sourdough loaf"])
  } finally { await shop.close() }
})

test("it stops at the first step that does not hold, and says how far it came", async () => {
  const shop = await standInShop()
  try {
    const plan = checkPlan({ steps: [{ move: "collection", title: "Dairy", products: AISLES.Dairy }, { move: "remove_category", name: "Shirts" }, { move: "collection", title: "Bakery", products: AISLES.Bakery }] }, { request: REQUEST + " Shirts", data: await seen(shop) })
    assert.equal(plan.ok, true, plan.problems.join(" "))
    shop.db.products[3].category_ids.push("pcat_1") // someone put a product in Shirts while the request waited
    const out = await carryOut(plan.steps, { api: shop.url, token })
    assert.equal(out.ok, false)
    assert.equal(out.done.length, 1)
    assert.match(out.failed, /"Shirts" is no longer empty, so it was left/)
    assert.equal(shop.db.categories.length, 4); assert.equal(shop.db.collections.length, 1)
  } finally { await shop.close() }
})

test("only the team's own rights and its cut of the contract count", async () => {
  const shop = await standInShop()
  try {
    const steps = [{ move: "collection", title: "Dairy", products: AISLES.Dairy }]
    // A brand team's login may not make a collection: the shop itself says no.
    const brand = await carryOut(steps, { api: shop.url, token: "marketing@fresh.harbour.test" })
    assert.equal(brand.ok, false); assert.match(brand.failed, /the shop answered 403/)
    assert.equal(shop.db.collections.length, 0)
    // A call outside the contract is not made at all.
    const narrow = { operations: { "/admin/products": ["get"], "/admin/collections": ["get"] } }
    const held = await carryOut(steps, { api: shop.url, token, contract: narrow })
    assert.equal(held.ok, false); assert.match(held.failed, /not in the contract of Catalogue and stock: POST \/admin\/collections/)
    assert.ok(!shop.db.calls.includes("POST /admin/collections"))
    assert.equal((await carryOut([], { api: shop.url, token })).ok, false)
  } finally { await shop.close() }
})

test("the kinds of step and the contract say the same", () => {
  assert.deepEqual(MOVES.map((m) => m.move), ["collection", "category", "remove_category", "set_material"])
  assert.deepEqual(Object.keys(CONTRACT.operations).filter((p) => CONTRACT.operations[p].some((m) => m !== "get")), ["/admin/products/{id}", "/admin/collections", "/admin/collections/{id}/products", "/admin/product-categories", "/admin/product-categories/{id}", "/admin/product-categories/{id}/products"])
  assert.equal(inWords({ move: "collection", title: "Dairy", products: ["A"], exists: true, moves_out: 1 }), 'Put 1 product in the collection "Dairy", which is there already: A. 1 product of these leaves the collection it is in now.')
})
