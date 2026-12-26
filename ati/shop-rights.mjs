// What the shop itself lets a team's account call, read from the shop's own code. A contract of ours can allow a
// call the shop refuses: the first data change a person said yes to (21 Dec 2026) stopped on exactly that. So the
// contract, the stand-in shop and a newly drafted kind of step are all held to what is read here.
import { readFileSync } from "node:fs"
import { join } from "node:path"

const FILE = "backend/apps/backend/src/lib/harbour-rules.ts"
const read = (root) => { try { return readFileSync(join(root, FILE), "utf8") } catch { return null } }
const HERE = new URL("..", import.meta.url).pathname

/** What a team may call, as [[method, RegExp]], or null when the shop's code is not here or does not name the team. */
export function shopRights(team, root = HERE) {
  const text = read(root)
  const start = text?.indexOf("export const TEAM_RIGHTS") ?? -1
  if (start < 0 || !/^[a-z-]{2,40}$/.test(team)) return null
  const at = text.slice(start).search(new RegExp(`^\\s*(?:"${team}"|${team}):\\s*\\[`, "m"))
  if (at < 0) return null
  // A regular expression as the shop's code writes it: a slash inside [ ] does not end it.
  const from = start + at, end = text.indexOf("\n  ],", from)
  const rights = [...text.slice(from, end < 0 ? undefined : end).matchAll(/\[\s*"([A-Z*]+)"\s*,\s*\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+)\/\s*\]/g)].map((m) => [m[1], new RegExp(m[2])])
  return rights.length ? rights : null
}

/** The details of a product a team may change, as the shop's code lists them, or null. */
export function productDetails(root = HERE) {
  const list = read(root)?.match(/export const PRODUCT_DETAILS = \[([^\]]*)\]/)?.[1]
  return list ? [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]) : null
}

/** May a team take a product off sale? Since the shop's code says so (SHOP change of 26 Dec 2026): a change of the status, by itself. */
export const mayTakeOffSale = (root = HERE) => /export function productChangeError/.test(read(root) ?? "")

export const allowed = (rights, method, path) => rights.some(([m, pattern]) => (m === "*" || m === String(method).toUpperCase()) && pattern.test(path))

/** A path of a contract with a made-up id where it takes one. In the shop a product's id starts with prod_. */
const sample = (path) => path.replace(/\{[^}]+\}/g, "prod_01EXAMPLE")

/** The calls a contract allows that the shop's own rights refuse, such as "POST /admin/products/{id}". */
export function missingRights(contract, rights) {
  const out = []
  for (const [path, methods] of Object.entries(contract?.operations ?? {})) for (const m of Array.isArray(methods) ? methods : []) if (!allowed(rights, m, sample(path))) out.push(`${String(m).toUpperCase()} ${path}`)
  return out
}
