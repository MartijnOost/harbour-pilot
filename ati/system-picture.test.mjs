import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { tmpdir } from "node:os"
import { importsOf, exportsOf, callsIn, routeOf, shopFront, shopFrontFiles, profile, liveData, setUpIn, wordsOf, inCode, inData, inLines, look, SHOP } from "./system-picture.mjs"

/** A small shop front and backend, enough to follow a page down to what it reads. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "picture-"))
  const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) }
  put("backend/apps/storefront/tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@lib/*": ["./src/lib/*"], "@modules/*": ["./src/modules/*"] } } }))
  put(`${SHOP}/app/[countryCode]/(main)/page.tsx`, `import { Metadata } from "next"
import Featured from "@modules/home/featured"
import { listCollections } from "@lib/data/collections"
import type { Thing } from "@lib/data/categories"
export const revalidate = 60
export default async function Home() {
  const { collections } = await listCollections()
  return <Featured collections={collections} />
}
`)
  put(`${SHOP}/app/[countryCode]/(main)/layout.tsx`, `import Footer from "@modules/layout/footer"
export default function Layout(props) { return <>{props.children}<Footer /></> }
`)
  put(`${SHOP}/app/[countryCode]/(main)/cart/page.tsx`, `import { addToCart } from "@lib/data/cart"
export const dynamic = "force-dynamic"
export default function Cart() { return <form action={addToCart} /> }
`)
  put(`${SHOP}/app/[countryCode]/(main)/terms/page.tsx`, `export default function Terms() { return <p>Terms</p> }\n`)
  put(`${SHOP}/modules/home/featured.tsx`, `import { listProducts } from "@lib/data/products"
export default async function Featured({ collections }) { const p = await listProducts(); return <ul>{p.length}</ul> }
`)
  put(`${SHOP}/modules/layout/footer.tsx`, `import { listCategories } from "../../lib/data/categories"
export default async function Footer() {
  const categories = await listCategories()
  return <footer><span>Medusa Store</span><a href="https://example.com">Medusa</a></footer>
}
`)
  put(`${SHOP}/lib/data/cookies.ts`, `export const getCacheOptions = async (tag: string) => ({ tags: [tag] })\nexport const getCacheTag = async (tag: string) => tag\n`)
  put(`${SHOP}/lib/data/collections.ts`, `import { sdk } from "@lib/config"
import { getCacheOptions } from "./cookies"
export const listCollections = async () => {
  const next = { ...(await getCacheOptions("collections")) }
  return sdk.client.fetch("/store/collections", { query: { fields: "*products" }, next, cache: "force-cache" })
}
export const retrieveCollection = async (id: string) =>
  sdk.client.fetch(\`/store/collections/\${id}\`, { cache: "no-store" })
`)
  put(`${SHOP}/lib/data/products.ts`, `import { getCacheOptions } from "./cookies"
export const listProducts = async () => {
  const next = { ...(await getCacheOptions("products")), revalidate: 30 }
  return sdk.client.fetch("/store/products", { next, cache: "force-cache" })
}
`)
  put(`${SHOP}/lib/data/categories.ts`, `export type Thing = { id: string }
export const listCategories = async () =>
  sdk.client.fetch("/store/product-categories", { cache: "no-store" })
`)
  put(`${SHOP}/lib/data/cart.ts`, `"use server"
import { revalidateTag } from "next/cache"
import { getCacheTag } from "./cookies"
export async function addToCart() {
  await sdk.client.fetch(\`/store/carts/\${id}/line-items\`, { method: "POST" })
  await sdk.store.cart.update(id, {})
  await sdk.store.category.list()
  revalidateTag(await getCacheTag("carts"))
}
export async function updateLocale() {
  revalidateTag(await getCacheTag("collections"))
}
`)
  put(`${SHOP}/lib/data/thing.test.ts`, `export const x = "/store/never"\n`)
  put(`${SHOP}/types/global.d.ts`, `declare const y: number\n`)
  put("backend/apps/backend/src/scripts/seed.ts", `// Dairy comes first\nconst PRODUCTS = [\n  ["Whole milk 1L", "milk", "Dairy"],\n  ["Sourdough loaf", "bread", "Bakery"],\n]\n`)
  return dir
}

test("what a file imports, exports and asks the backend", () => {
  const imports = importsOf(`import A from "./a"\nimport { b, c as d, type E } from "@lib/b"\nimport type { F } from "./types"\nimport * as g from "../g"\nimport "./side"\nexport { h } from "./h"\nconst lazy = () => import("./lazy")\n`)
  assert.deepEqual(imports.map((i) => [i.from, i.names]), [["./a", "*"], ["@lib/b", ["b", "c"]], ["../g", "*"], ["./side", "*"], ["./h", "*"], ["./lazy", "*"]])
  assert.equal(imports[0].local, "A")
  const fns = exportsOf(`const hidden = 1\nexport const one = async () => 1\n\nexport async function two() {}\nexport default function Three() {}\n`)
  assert.deepEqual(fns.map((f) => [f.name, f.line]), [["one", 2], ["two", 4], ["Three", 5]])
  const calls = callsIn('fetch("/store/collections", { cache: "force-cache" })\nfetch(`/store/carts/${id}/line-items`, { method: "POST" })\nfetch("/store/products", { next: { revalidate: 30 }, cache: "force-cache" })\nfetch("/store/regions", { cache: "no-store" })\nfetch("/store/harbour/banners?x=1")\nsdk.store.category.list()\nsdk.store.cart.update(id)\nsdk.auth.login()', 10)
  assert.deepEqual(calls.map((c) => [c.thing, c.change, c.kept, c.line]), [
    ["collections", false, "no end date", 10], ["carts", true, null, 11], ["products", false, "30 seconds", 12], ["regions", false, "not kept", 13], ["harbour/banners", false, "the page decides", 14],
    ["category", false, "the page decides", 15], ["cart", true, null, 16], ["auth", true, null, 17],
  ])
  assert.deepEqual(calls.map((c) => c.list), [true, false, true, true, false, true, false, false])
  // How long an answer is kept can be said in the object the call is handed by name. It is read from there too.
  const kept = (code) => callsIn(code)[0].kept
  assert.equal(kept('const next = { ...(await getCacheOptions("collections")) }\nreturn fetch("/store/collections", { query, next, cache: "force-cache" })'), "no end date")
  assert.equal(kept('const next = { ...(await getCacheOptions("collections")), revalidate: 60 }\nreturn fetch("/store/collections", { query, next, cache: "force-cache" })'), "60 seconds")
  assert.equal(kept('const options = { tags: ["a"], revalidate: FIVE_MINUTES }\nreturn fetch("/store/collections", { next: options, cache: "force-cache" })'), "a set time (FIVE_MINUTES)")
  assert.equal(kept('const next = { revalidate: 60 }\nconst other = { revalidate: 5 }\nreturn fetch("/store/collections", { cache: "force-cache" })'), "no end date", "an object the call is not handed says nothing about it")
  assert.equal(kept('return fetch("/store/collections", { next: { ...next, revalidate: 0 }, cache: "force-cache" })'), "not kept")
  assert.equal(kept('return fetch("/store/collections", { next: { revalidate: false }, cache: "force-cache" })'), "no end date")
  assert.equal(callsIn('const next = { revalidate: 60 }\nfetch("/store/a", { next: { revalidate: 30 } })\nfetch("/store/b", { cache: "force-cache" })')[1].kept, "no end date", "what the call before it said is not its own")
  assert.equal(routeOf(`${SHOP}/app/[countryCode]/(main)/page.tsx`), "/")
  assert.equal(routeOf(`${SHOP}/app/[countryCode]/(main)/account/@dashboard/orders/details/[id]/page.tsx`), "/account/orders/details/[id]")
})

test("a page is followed down: the parts it shows, what they read, how long it is kept, and what makes the shop ask again", () => {
  const dir = repo()
  const shop = shopFront(dir)
  assert.equal(shop.files, 11, "test files and type declarations are not code a page runs")
  assert.deepEqual(shop.pages.map((p) => p.route), ["/", "/cart", "/terms"])
  const home = shop.pages[0]
  assert.equal(home.built, "built again every 60 seconds")
  assert.deepEqual(home.shows, [{ name: "Featured", file: "modules/home/featured.tsx" }])
  assert.deepEqual(home.reads, [
    { thing: "collections", kept: "no end date", through: ["listCollections in lib/data/collections.ts"], read_again_only_after: ["updateLocale in lib/data/cart.ts"] },
    { thing: "products", kept: "30 seconds", through: ["listProducts in lib/data/products.ts"] },
  ], "only the function the page imports by name counts, and a type import reads nothing")
  assert.deepEqual(home.changes, [])
  const cart = shop.pages[1]
  assert.equal(cart.built, "built for each visit"); assert.deepEqual(cart.changes, ["carts"], "the shop's client says \"cart\"; it is named as the backend names it, once")
  assert.deepEqual(cart.reads, [{ thing: "product-categories", kept: "the page decides", through: ["addToCart in lib/data/cart.ts"] }])
  assert.deepEqual(shop.pages[2].reads, [])
  assert.deepEqual(shop.shared.map((l) => [l.around, l.parts.map((p) => [p.name, p.reads.map((r) => `${r.thing}: ${r.kept}`)])]), [["every page under /", [["Footer", ["product-categories: not kept"]]]]])
  assert.deepEqual(shop.lists.map((l) => [l.thing, l.kept, l.fields]), [["collections", "no end date", "*products"], ["product-categories", "not kept", null], ["products", "30 seconds", null]])
  assert.deepEqual(shop.lists[0].read_in, [{ file: "lib/data/collections.ts", function: "listCollections", line: 5, kept: "no end date", read_again_only_after: ["updateLocale in lib/data/cart.ts"] }])
  assert.deepEqual(shopFrontFiles(dir).filter((f) => f.includes("lib/data")).length, 5)
})

test("what the running shop holds, made small: names, what every item has in common, and how the items are grouped", async () => {
  const products = [
    { id: "p1", title: "Whole milk 1L", handle: "milk", subtitle: "Dairy", collection_id: null, thumbnail: "https://x/y.png", created_at: "2026", variants: [{ title: "Default" }], description: "Fresh" },
    { id: "p2", title: "Yoghurt", handle: "yoghurt", subtitle: "Dairy", collection_id: null, variants: [{ title: "Default" }] },
    { id: "p3", title: "Sourdough loaf", handle: "bread", subtitle: "Bakery", collection_id: null, variants: [{ title: "Default" }] },
  ]
  const p = profile(products, 3)
  assert.deepEqual(p, { count: 3, items: [{ name: "Whole milk 1L", handle: "milk", subtitle: "Dairy" }, { name: "Yoghurt", handle: "yoghurt", subtitle: "Dairy" }, { name: "Sourdough loaf", handle: "bread", subtitle: "Bakery" }], every_item: { collection: "none", variants: ["Default"] }, groups: { subtitle: { Dairy: 2, Bakery: 1 } } })
  assert.equal(profile(Array.from({ length: 70 }, (_, i) => ({ title: `P${i}` })), 70).shown, 60)
  // The shop is asked the way the shop front asks: with its key and its fields. A list that needs a customer says so.
  const asked = []
  const fetchFn = async (url, init) => {
    asked.push([url.replace("http://shop", ""), init.headers["x-publishable-api-key"]])
    if (url.includes("/store/products") && url.includes("fields=")) return { status: 400, json: async () => ({ message: "region needed" }) }
    if (url.includes("/store/products")) return { status: 200, json: async () => ({ products, count: 3 }) }
    if (url.includes("/store/product-categories")) return { status: 200, json: async () => ({ product_categories: [{ id: "c1", name: "Shirts", products: [] }], count: 1 }) }
    if (url.includes("/store/orders")) return { status: 401, json: async () => ({}) }
    throw new Error("down")
  }
  const data = await liveData({ lists: [{ thing: "products", fields: "*variants.calculated_price" }, { thing: "product-categories", fields: "*products" }, { thing: "orders" }, { thing: "collections" }], api: "http://shop", key: "pk_1", fetchFn })
  assert.deepEqual(asked.slice(0, 3), [["/store/products?limit=100&fields=*variants.calculated_price", "pk_1"], ["/store/products?limit=100", "pk_1"], ["/store/product-categories?limit=100&fields=*products", "pk_1"]])
  assert.equal(data.products.count, 3); assert.deepEqual(data["product-categories"].items, [{ name: "Shirts", products: 0 }])
  assert.deepEqual(data.orders, { readable: false, why: "the shop answered 401 without a customer or a cart" })
  assert.deepEqual(data.collections, { readable: false, why: "the shop did not answer" })
  const dir = repo()
  assert.deepEqual(setUpIn(data, dir), { products: [{ file: "backend/apps/backend/src/scripts/seed.ts", names: 2, of: 3, lines: "3-4" }] })
})

test("the words of a request are looked up in the code and in what the shop holds", () => {
  assert.deepEqual(wordsOf('Remove the Medusa links from the footer, and make the tab title "Harbour Fresh" instead of "Medusa Store".'), ["Harbour Fresh", "Medusa Store", "Medusa"])
  assert.deepEqual(wordsOf("On the home page, please show the products grouped by aisle (Dairy, Bakery, Produce and so on). Shop is a common word."), ["Dairy", "Bakery", "Produce"])
  assert.deepEqual(wordsOf("Remove the clothing categories Shirts, Merch and Pants from our shop."), ["Shirts", "Merch", "Pants"])
  assert.deepEqual(wordsOf("make the page nicer"), [])
  const dir = repo()
  const hits = inCode(["Medusa Store", "Medusa", "Dairy", "Nowhere"], dir)
  assert.deepEqual(hits.map((h) => [h.word, h.file.replace(`${SHOP}/`, ""), h.line]), [["Medusa Store", "modules/layout/footer.tsx", 4], ["Dairy", "backend/apps/backend/src/scripts/seed.ts", 3]], "a line with the longer name is found under that name, and a comment is no place a word lives")
  const data = { products: { items: [{ name: "Whole milk 1L", handle: "dairy", subtitle: "Dairy" }, { name: "Yoghurt", subtitle: "Dairy" }] }, "product-categories": { items: [{ name: "Dairy", products: ["Whole milk 1L"] }] }, orders: { readable: false } }
  assert.deepEqual(inData(["Dairy", "Whole milk 1L", "Bakery"], data), [
    { word: "Dairy", thing: "products", field: "subtitle", items: 2 }, { word: "Dairy", thing: "product-categories", field: "name", items: 1 },
    { word: "Whole milk 1L", thing: "products", field: "name", items: 1 }, { word: "Whole milk 1L", thing: "product-categories", field: "products", items: 1 },
  ])
})

test("the picture in lines says the same, and fits what a model can be handed", async () => {
  const dir = repo()
  const fetchFn = async (url) => url.includes("/store/collections") ? { status: 200, json: async () => ({ collections: [], count: 0 }) }
    : url.includes("/store/products") ? { status: 200, json: async () => ({ products: [{ title: "Whole milk 1L", subtitle: "Dairy", collection_id: null }, { title: "Sourdough loaf", subtitle: "Bakery", collection_id: null }], count: 2 }) }
    : { status: 401, json: async () => ({}) }
  const seen = await look({ repo: dir, api: "http://shop", key: "pk", fetchFn })
  const text = inLines(seen)
  assert.match(text, /^THE SHOP FRONT'S PAGES/)
  assert.match(text, /\n\/: app\/\[countryCode\]\/\(main\)\/page\.tsx; built again every 60 seconds; shows Featured \(modules\/home\/featured\.tsx\); reads collections \(kept: no end date\), products \(kept: 30 seconds\)\n/)
  assert.match(text, /\n\/terms: app\/\[countryCode\]\/\(main\)\/terms\/page\.tsx; .*; reads nothing\n/)
  assert.match(text, /every page under \/ \(app\/\[countryCode\]\/\(main\)\/layout\.tsx\): Footer \(modules\/layout\/footer\.tsx\) reads product-categories \(kept: not kept\)/)
  assert.match(text, /"no end date" means it does not ask again by itself, however often the page is built/)
  assert.match(text, /\ncollections: listCollections in lib\/data\/collections\.ts line 5, kept: no end date, asks again only after updateLocale in lib\/data\/cart\.ts\n/)
  assert.match(text, /\ncollections: 0\.\nproducts: 2\. Every one: collection none\.\n - Whole milk 1L \[subtitle Dairy\]\n - Sourdough loaf \[subtitle Bakery\]\nNot readable without a customer or a cart: product-categories\./)
  assert.match(text, /WHERE THAT DATA IS SET UP IN THE CODE\nproducts: backend\/apps\/backend\/src\/scripts\/seed\.ts lines 3-4 \(2 of 2 names\)/)
  // When it does not fit, pages that read nothing go first, and it never runs over.
  const tight = inLines(seen, { budget: text.length - 10 })
  assert.ok(tight.length <= text.length - 10); assert.doesNotMatch(tight, /\/terms:/); assert.match(tight, /Pages that read nothing from the backend are left out\./)
  assert.ok(inLines(seen, { budget: 300 }).length <= 300)
})
