/**
 * A stand-in for the shop's backend, for tests only: the few addresses the system explorer and the
 * catalogue changes use, answering the way Medusa 2.23 does, with Harbour's team rights.
 * It keeps its data in memory. Sign in with an e-mail address; the token is that address.
 */
import { createServer } from "node:http"
import { shopRights, productDetails, mayTakeOffSale } from "./shop-rights.mjs"

const TEAMS = {
  "catalogue@harbour.test": "catalogue",
  "marketing@fresh.harbour.test": "brand",
  "promotions@harbour.test": "promotions-pricing",
}
/** What each team may call. The catalogue team's is read from the shop's own code, so the two cannot drift apart; the list here is for where that code is not checked out. */
export const RIGHTS = {
  catalogue: shopRights("catalogue") ?? [
    ["GET", /^\/admin\/users\/me$/],
    ["GET", /^\/admin\/products(\/[^/]+)?$/],
    ["POST", /^\/admin\/products$/],
    ["POST", /^\/admin\/products\/prod_[0-9A-Za-z]+$/],
    ["GET", /^\/admin\/collections(\/[^/]+)?$/],
    ["POST", /^\/admin\/collections$/],
    ["POST", /^\/admin\/collections\/[^/]+\/products$/],
    ["GET", /^\/admin\/product-categories(\/[^/]+)?$/],
    ["POST", /^\/admin\/product-categories$/],
    ["DELETE", /^\/admin\/product-categories\/[^/]+$/],
    ["POST", /^\/admin\/product-categories\/[^/]+\/products$/],
  ],
  brand: [["GET", /^\/admin\/users\/me$/], ["GET", /^\/admin\/products(\/[^/]+)?$/]],
  "promotions-pricing": [["GET", /^\/admin\/users\/me$/], ["GET", /^\/admin\/products(\/[^/]+)?$/]],
}

/** The details of a product a team may change, as the shop's PRODUCT_DETAILS. */
export const DETAILS = productDetails() ?? ["material", "origin_country", "weight", "length", "width", "height"]

export const GROCERIES = [
  ["Organic whole milk 1L", "milk-1l", "Dairy"], ["Free-range eggs, 10 pack", "eggs-10", "Dairy"], ["Sourdough loaf", "sourdough", "Bakery"],
  ["Fairtrade bananas 1kg", "bananas-1kg", "Produce"], ["Vine tomatoes 500g", "tomatoes-500g", "Produce"], ["Ground coffee 250g", "coffee-250g", "Pantry"],
  ["Spaghetti 500g", "spaghetti-500g", "Pantry"], ["Extra virgin olive oil 500ml", "olive-oil-500ml", "Pantry"], ["Greek yoghurt 500g", "yoghurt-500g", "Dairy"],
  ["Dark chocolate 72% 100g", "chocolate-100g", "Pantry"],
]

export async function standInShop({ categories = ["Shirts", "Merch", "Sweatshirts", "Pants"], rights = RIGHTS } = {}) {
  const handle = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  const db = {
    products: GROCERIES.map(([title, h, subtitle], i) => ({ id: `prod_${i + 1}`, title, handle: h, subtitle, status: "published", collection_id: null, category_ids: [] })),
    collections: [],
    categories: categories.map((name, i) => ({ id: `pcat_${i + 1}`, name, handle: handle(name), is_active: true, is_internal: false, parent_category_id: null })),
    calls: [],
  }
  let n = 100
  const product = (p) => ({ id: p.id, title: p.title, subtitle: p.subtitle, handle: p.handle, collection_id: p.collection_id, collection: db.collections.find((c) => c.id === p.collection_id) ?? null, thumbnail: null, created_at: "2026-12-07T07:00:00.000Z", ...Object.fromEntries(DETAILS.map((k) => [k, p[k] ?? null])) })
  const collection = (c, withProducts) => ({ id: c.id, title: c.title, handle: c.handle, created_at: c.created_at, ...(withProducts ? { products: db.products.filter((p) => p.collection_id === c.id).map(product) } : {}) })
  const category = (c, withProducts) => ({ id: c.id, name: c.name, handle: c.handle, is_active: c.is_active, is_internal: c.is_internal, parent_category_id: c.parent_category_id, category_children: db.categories.filter((x) => x.parent_category_id === c.id).map((x) => ({ id: x.id, name: x.name, handle: x.handle })), ...(withProducts ? { products: db.products.filter((p) => p.category_ids.includes(c.id)).map(product) } : {}) })

  const server = createServer(async (req, res) => {
    let raw = ""
    for await (const chunk of req) raw += chunk
    const url = new URL(req.url, "http://x")
    const path = url.pathname, fields = url.searchParams.get("fields") ?? ""
    const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)) }
    const body = () => { try { return JSON.parse(raw || "{}") } catch { return {} } }
    db.calls.push(`${req.method} ${path}`)
    if (path === "/auth/user/emailpass") return TEAMS[body().email] ? send(200, { token: body().email }) : send(401, { message: "Unauthorized" })

    if (path.startsWith("/store/")) {
      if (!req.headers["x-publishable-api-key"]) return send(400, { message: "A valid publishable key is required" })
      if (req.method !== "GET") return send(404, { message: "Not found" })
      if (path === "/store/collections") return send(200, { collections: db.collections.map((c) => collection(c, fields.includes("products"))), count: db.collections.length })
      if (path === "/store/product-categories") { const list = db.categories.filter((c) => c.is_active && !c.is_internal); return send(200, { product_categories: list.map((c) => category(c, fields.includes("products"))), count: list.length }) }
      if (path === "/store/products") {
        // As Medusa: prices cannot be worked out without a region.
        if (fields.includes("calculated_price") && !url.searchParams.get("region_id")) return send(400, { message: "Missing required pricing context to calculate prices - currency_code or region_id" })
        return send(200, { products: db.products.filter((p) => p.status === "published").map(product), count: db.products.length })
      }
      if (path === "/store/regions") return send(200, { regions: [{ id: "reg_1", name: "Europe", currency_code: "eur" }], count: 1 })
      if (path === "/store/locales") return send(200, { locales: [] })
      if (path === "/store/orders") return send(401, { message: "Unauthorized" })
      return send(400, { message: "Invalid request" })
    }

    const team = TEAMS[(req.headers.authorization ?? "").replace("Bearer ", "")]
    if (!team) return send(401, { message: "Unauthorized" })
    if (!(rights[team] ?? []).some(([method, pattern]) => method === req.method && pattern.test(path))) return send(403, { message: `Not allowed for team "${team}": ${req.method} ${path}` })
    if (path === "/admin/users/me") return send(200, { user: { metadata: { team } } })
    if (path === "/admin/products" && req.method === "GET") return send(200, { products: db.products.map(product), count: db.products.length })
    let one = /^\/admin\/products\/([^/]+)$/.exec(path)
    if (one && req.method === "POST") {
      // As the shop: a team changes only the details a product page shows, and at least one of them.
      const b = body(), asked = Object.keys(b), other = asked.filter((k) => !DETAILS.includes(k))
      const sale = asked.length === 1 && asked[0] === "status" && ["published", "draft"].includes(b.status) && mayTakeOffSale()
      if (!sale && (!asked.length || other.length)) return send(403, { message: `Not allowed for team "${team}": of a product it may change only ${DETAILS.join(", ")}${other.length ? ` (asked: ${other.join(", ")})` : ""}` })
      const p = db.products.find((x) => x.id === one[1])
      if (!p) return send(404, { message: `Product with id: ${one[1]} was not found` })
      Object.assign(p, b)
      return send(200, { product: product(p) })
    }
    if (path === "/admin/collections" && req.method === "GET") return send(200, { collections: db.collections.map((c) => collection(c, fields.includes("products"))), count: db.collections.length })
    if (path === "/admin/collections" && req.method === "POST") {
      const b = body()
      if (typeof b.title !== "string" || !b.title) return send(400, { message: "Invalid request: Field 'title' is required" })
      if (db.collections.some((c) => c.handle === (b.handle ?? handle(b.title)))) return send(400, { message: `Product collection with handle: ${b.handle ?? handle(b.title)}, already exists.` })
      const c = { id: `pcol_${++n}`, title: b.title, handle: b.handle ?? handle(b.title), created_at: new Date().toISOString() }
      db.collections.push(c)
      return send(200, { collection: collection(c) })
    }
    let m = /^\/admin\/collections\/([^/]+)\/products$/.exec(path)
    if (m) {
      const c = db.collections.find((x) => x.id === m[1])
      if (!c) return send(404, { message: "Not found" })
      for (const id of body().add ?? []) { const p = db.products.find((x) => x.id === id); if (!p) return send(400, { message: `Product ${id} not found` }); p.collection_id = c.id }
      for (const id of body().remove ?? []) { const p = db.products.find((x) => x.id === id); if (p?.collection_id === c.id) p.collection_id = null }
      return send(200, { collection: collection(c) })
    }
    if (path === "/admin/product-categories" && req.method === "GET") return send(200, { product_categories: db.categories.map((c) => category(c, fields.includes("products"))), count: db.categories.length })
    if (path === "/admin/product-categories" && req.method === "POST") {
      const b = body()
      const extra = Object.keys(b).filter((k) => !["name", "description", "handle", "is_internal", "is_active", "parent_category_id", "external_id", "metadata", "rank"].includes(k))
      if (typeof b.name !== "string" || !b.name || extra.length) return send(400, { message: `Invalid request: ${extra.length ? `Unrecognized fields: '${extra.join(", ")}'` : "Field 'name' is required"}` })
      const c = { id: `pcat_${++n}`, name: b.name, handle: b.handle ?? handle(b.name), is_active: b.is_active ?? false, is_internal: b.is_internal ?? false, parent_category_id: b.parent_category_id ?? null }
      db.categories.push(c)
      return send(200, { product_category: category(c) })
    }
    m = /^\/admin\/product-categories\/([^/]+)\/products$/.exec(path)
    if (m) {
      const c = db.categories.find((x) => x.id === m[1])
      if (!c) return send(404, { message: "Not found" })
      for (const id of body().add ?? []) { const p = db.products.find((x) => x.id === id); if (!p) return send(400, { message: `Product ${id} not found` }); if (!p.category_ids.includes(c.id)) p.category_ids.push(c.id) }
      return send(200, { product_category: category(c) })
    }
    m = /^\/admin\/product-categories\/([^/]+)$/.exec(path)
    if (m) {
      const c = db.categories.find((x) => x.id === m[1])
      if (!c) return send(404, { message: `Product category with id: ${m[1]} was not found` })
      if (req.method === "GET") return send(200, { product_category: category(c, fields.includes("products")) })
      db.categories.splice(db.categories.indexOf(c), 1)
      for (const p of db.products) p.category_ids = p.category_ids.filter((id) => id !== c.id)
      return send(200, { id: c.id, object: "product_category", deleted: true })
    }
    return send(404, { message: "Not found" })
  })
  await new Promise((done) => server.listen(0, "127.0.0.1", done))
  return { url: `http://127.0.0.1:${server.address().port}`, db, close: () => new Promise((done) => server.close(done)) }
}
