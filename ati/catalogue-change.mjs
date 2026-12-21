/**
 * A change to the catalogue's data: prepared by an agent, decided by a person, carried out by code.
 *
 * When a request needs the shop's data to change (a collection made, a category removed), no code
 * changes and nothing is released. The developer agent prepares the change as a short list of steps.
 * Each step is one of a few kinds that code knows how to carry out. Code checks the steps against the
 * shop as it is at that moment: every product named must be sold, a category that goes must be empty,
 * and no name may come from anywhere but the request or the shop's own data.
 *
 * A person on the Catalogue and stock team then says yes or no. Only after a yes does code make the
 * calls: with that team's own rights, and only calls from the team's cut of the contract
 * (catalogue-contract.json). Everything is checked again at that moment, because the shop may have
 * changed while the request waited.
 */
import { readFileSync } from "node:fs"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
export const CONTRACT = JSON.parse(readFileSync(new URL("./catalogue-contract.json", import.meta.url), "utf8"))
const MAX_STEPS = 12

/** The kinds of step that can be prepared. This is what the developer agent is told it may use. */
export const MOVES = [
  { move: "collection", title: "", products: ["exact titles of products the shop sells"], does: "Makes a collection with this title and puts the named products in it. A product is in one collection at most, so it leaves the one it was in." },
  { move: "category", name: "", products: ["exact titles of products the shop sells"], does: "Makes a category customers can see and puts the named products in it. A product can be in several categories." },
  { move: "remove_category", name: "", does: "Removes a category. Only one that holds no products and has no categories under it." },
  { move: "set_material", material: "short text, for example paper", products: ["exact titles of products the shop sells"], does: "Sets the material of the named products to this text (letters only, at most 40 characters). Nothing else about the products changes. A product that has this material already is left as it is." },
]

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} &',.%-]{1,47}$/u
const MATERIAL = /^\p{L}[\p{L} ,'&-]{1,39}$/u
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`

function inContract(contract, method, path) {
  const bare = path.split("?")[0]
  const methods = Object.entries(contract.operations).find(([p]) => new RegExp(`^${p.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(bare))?.[1]
  return !!methods?.includes(method.toLowerCase())
}

/** One step in plain words, for the person who decides. */
export function inWords(step) {
  const list = step.products?.length ? `: ${step.products.join("; ")}` : ""
  if (step.move === "collection") return `${step.exists ? `Put ${plural(step.products.length, "product")} in the collection "${step.title}", which is there already` : `Make the collection "${step.title}"${step.products.length ? ` and put ${plural(step.products.length, "product")} in it` : ", with no products in it yet"}`}${list}.${step.moves_out ? ` ${plural(step.moves_out, "product")} of these ${step.moves_out === 1 ? "leaves" : "leave"} the collection ${step.moves_out === 1 ? "it is" : "they are"} in now.` : ""}`
  if (step.move === "category") return `${step.exists ? `Put ${plural(step.products.length, "product")} in the category "${step.name}", which is there already` : `Make the category "${step.name}", for customers to see${step.products.length ? `, and put ${plural(step.products.length, "product")} in it` : ", with no products in it yet"}`}${list}.`
  if (step.move === "set_material") return `Set the material to "${step.material}" for ${plural(step.products.length, "product")}${list}.${step.already ? ` ${step.already} of these already ${step.already === 1 ? "has" : "have"} it.` : ""}`
  return `Remove the category "${step.name}". It holds no products.`
}

/**
 * The agent's steps, held to what must be exact. One problem and the whole plan is refused: a person should
 * never be asked to say yes to half of what was meant.
 *   data   what the shop holds now, as the system explorer read it (system-picture.mjs)
 * Returns { ok, steps, lines, problems }.
 */
export function checkPlan(reply, { request, data }) {
  const raw = Array.isArray(reply?.steps) ? reply.steps : []
  if (!raw.length) return { ok: false, steps: [], lines: [], problems: [clip(reply?.why_not, 300) || "No steps were prepared."] }
  const problems = []
  const problem = (text) => { if (problems.length < 4 && !problems.includes(text)) problems.push(text) }
  if (raw.length > MAX_STEPS) problem(`More than ${MAX_STEPS} steps.`)
  const readable = (thing) => data?.[thing] && data[thing].readable !== false
  const byName = (thing) => new Map((readable(thing) ? data[thing].items : []).map((i) => [String(i.name).toLowerCase(), i]))
  if (!readable("products")) problem("The shop's products could not be read, so the products named could not be checked.")
  else if ((data.products.count ?? 0) > data.products.items.length) problem("The shop sells more products than could be read at once, so the products named could not all be checked.")
  const products = byName("products"), collections = byName("collections"), categories = byName("product-categories")
  // What every item of a list has in common is kept once for the list, not on each item.
  const field = (thing, item, key) => item?.[key] ?? data?.[thing]?.every_item?.[key]
  // A name may come from the request or from the shop's own data, and from nowhere else.
  const said = String(request ?? "").toLowerCase()
  const inShop = new Set()
  for (const d of Object.values(data ?? {})) for (const item of [...(d.items ?? []), d.every_item ?? {}]) for (const v of Object.values(item)) for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string") inShop.add(x.toLowerCase())
  const named = (text, what) => {
    const n = clip(text, 60)
    if (!NAME.test(n)) { problem(`"${clip(text, 40)}" cannot be the name of a ${what}.`); return null }
    if (!said.includes(n.toLowerCase()) && !inShop.has(n.toLowerCase())) { problem(`The name "${n}" stands neither in the request nor in the shop's data.`); return null }
    return n
  }
  const sold = (list) => {
    if (!Array.isArray(list)) return []
    if (list.length > 60) problem("More than sixty products in one step.")
    const out = []
    for (const title of list.slice(0, 60)) {
      const p = products.get(String(title).toLowerCase())
      if (!p) problem(`The shop does not sell "${clip(title, 50)}".`)
      else if (!out.includes(p.name)) out.push(p.name)
    }
    return out
  }
  const steps = [], seen = new Set(), placed = new Map(), materials = new Map()
  for (const s of raw.slice(0, MAX_STEPS)) {
    if (s?.move === "collection") {
      const title = named(s.title ?? s.name, "collection")
      if (!title) continue
      if (seen.has(`collection:${title.toLowerCase()}`)) { problem(`The collection "${title}" is in the plan twice.`); continue }
      seen.add(`collection:${title.toLowerCase()}`)
      const list = sold(s.products)
      for (const p of list) { if (placed.has(p)) problem(`"${p}" is put in two collections. A product is in one collection at most.`); placed.set(p, title) }
      const there = collections.get(title.toLowerCase())
      const moves_out = list.filter((p) => { const now = field("products", products.get(p.toLowerCase()), "collection"); return typeof now === "string" && now !== "none" && now.toLowerCase() !== title.toLowerCase() }).length
      steps.push({ move: "collection", title: there?.name ?? title, products: list, ...(there ? { exists: true } : {}), ...(moves_out ? { moves_out } : {}) })
    } else if (s?.move === "category") {
      const name = named(s.name ?? s.title, "category")
      if (!name) continue
      if (seen.has(`category:${name.toLowerCase()}`)) { problem(`The category "${name}" is in the plan twice.`); continue }
      seen.add(`category:${name.toLowerCase()}`)
      const there = categories.get(name.toLowerCase())
      steps.push({ move: "category", name: there?.name ?? name, products: sold(s.products), ...(there ? { exists: true } : {}) })
    } else if (s?.move === "remove_category") {
      const there = categories.get(String(s.name ?? s.title ?? "").toLowerCase())
      if (!there) { problem(`The shop has no category "${clip(s?.name ?? s?.title, 40)}" to remove.`); continue }
      if (seen.has(`category:${there.name.toLowerCase()}`)) { problem(`The category "${there.name}" is in the plan twice.`); continue }
      seen.add(`category:${there.name.toLowerCase()}`)
      const count = (v) => (Array.isArray(v) ? v.length : v)
      const holds = count(field("product-categories", there, "products")), under = count(field("product-categories", there, "category_children"))
      if (typeof holds !== "number") { problem(`It could not be read whether the category "${there.name}" holds products.`); continue }
      if (holds > 0) { problem(`The category "${there.name}" holds ${plural(holds, "product")}, so it cannot be removed here.`); continue }
      if (typeof under === "number" && under > 0) { problem(`The category "${there.name}" has categories under it, so it cannot be removed here.`); continue }
      steps.push({ move: "remove_category", name: there.name })
    } else if (s?.move === "set_material") {
      const material = clip(s.material, 60)
      if (!MATERIAL.test(material)) { problem(`"${clip(s.material, 40)}" cannot be a material: letters only, at most 40 characters.`); continue }
      if (!Array.isArray(s.products) || !s.products.length) { problem(`No products were named for the material "${material}".`); continue }
      const list = sold(s.products)
      for (const p of list) { if (materials.has(p)) problem(`"${p}" is given a material twice.`); materials.set(p, material) }
      const already = list.filter((p) => field("products", products.get(p.toLowerCase()), "material") === material).length
      steps.push({ move: "set_material", material, products: list, ...(already ? { already } : {}) })
    } else problem(`A step of a kind that cannot be prepared: ${clip(s?.move, 30) || "none given"}.`)
  }
  if (problems.length) return { ok: false, steps: [], lines: [], problems }
  return { ok: true, steps, lines: steps.map(inWords), problems: [] }
}

/**
 * Carries out a checked plan, after a person's yes: one call at a time, with the team's own rights.
 * It stops at the first step that does not hold and says how far it came. A step that was already done
 * (the collection is there, the category is gone) is not done twice.
 * Returns { ok, done: [what happened, in plain words], failed? }.
 */
export async function carryOut(steps, { api, token, fetchFn = fetch, contract = CONTRACT }) {
  const done = []
  const call = async (method, path, body) => {
    if (!inContract(contract, method, path)) throw new Error(`this call is not in the contract of Catalogue and stock: ${method} ${path.split("?")[0]}`)
    const r = await fetchFn(api + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) })
    const json = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(`the shop answered ${r.status}${json?.message ? ` (${clip(json.message, 140)})` : ""}`)
    return json
  }
  const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase()
  try {
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) throw new Error("there was no checked plan to carry out")
    const products = new Map(((await call("GET", "/admin/products?limit=200&fields=id,title")).products ?? []).map((p) => [String(p.title).toLowerCase(), p.id]))
    for (const step of steps) {
      const ids = (step.products ?? []).map((title) => {
        const id = products.get(String(title).toLowerCase())
        if (!id) throw new Error(`the shop no longer has a product "${clip(title, 50)}"`)
        return id
      })
      if (step.move === "collection") {
        let c = ((await call("GET", "/admin/collections?limit=200")).collections ?? []).find((x) => same(x.title, step.title))
        const made = !c
        if (!c) c = (await call("POST", "/admin/collections", { title: step.title })).collection
        if (!c?.id) throw new Error(`the collection "${step.title}" was not made`)
        if (ids.length) await call("POST", `/admin/collections/${c.id}/products`, { add: ids })
        done.push(`${made ? "Made the collection" : "The collection was there already:"} "${step.title}"${ids.length ? `${made ? " and put" : ". Put"} ${plural(ids.length, "product")} in it` : ""}.`)
      } else if (step.move === "category") {
        let c = ((await call("GET", "/admin/product-categories?limit=200")).product_categories ?? []).find((x) => same(x.name, step.name))
        const made = !c
        // A category is only shown to customers when it is active and not for internal use.
        if (!c) c = (await call("POST", "/admin/product-categories", { name: step.name, is_active: true, is_internal: false })).product_category
        if (!c?.id) throw new Error(`the category "${step.name}" was not made`)
        if (ids.length) await call("POST", `/admin/product-categories/${c.id}/products`, { add: ids })
        done.push(`${made ? "Made the category" : "The category was there already:"} "${step.name}"${ids.length ? `${made ? " and put" : ". Put"} ${plural(ids.length, "product")} in it` : ""}.`)
      } else if (step.move === "remove_category") {
        const c = ((await call("GET", `/admin/product-categories?limit=200&fields=${encodeURIComponent("*products,*category_children")}`)).product_categories ?? []).find((x) => same(x.name, step.name))
        if (!c) { done.push(`The category "${step.name}" was gone already.`); continue }
        if (!Array.isArray(c.products)) throw new Error(`it could not be read whether the category "${step.name}" is empty, so it was left`)
        if (c.products.length || (c.category_children ?? []).length) throw new Error(`the category "${step.name}" is no longer empty, so it was left`)
        await call("DELETE", `/admin/product-categories/${c.id}`)
        done.push(`Removed the category "${step.name}".`)
      } else if (step.move === "set_material") {
        if (!MATERIAL.test(String(step.material ?? ""))) throw new Error("the plan held a material that is not allowed")
        const now = new Map(((await call("GET", "/admin/products?limit=200&fields=id,title,material")).products ?? []).map((p) => [p.id, p.material]))
        let changed = 0
        for (const id of ids) {
          if (now.get(id) === step.material) continue
          await call("POST", `/admin/products/${id}`, { material: step.material })
          changed++
        }
        done.push(`Set the material "${step.material}" on ${plural(changed, "product")}${ids.length - changed ? `; ${plural(ids.length - changed, "product")} had it already` : ""}.`)
      } else throw new Error("the plan held a step of a kind that cannot be carried out")
    }
    return { ok: true, done }
  } catch (error) {
    return { ok: false, done, failed: clip(error.message ?? error, 220) }
  }
}
