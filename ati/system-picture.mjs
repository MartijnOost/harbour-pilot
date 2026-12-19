/**
 * The system explorer: a picture of the shop, read from the system itself.
 *
 * It starts where the customer is, at the pages of the shop front, and follows the code down:
 * which parts a page shows, what each part reads from the backend and through which function,
 * and for how long the shop keeps what it read. Then it asks the running shop what it holds at
 * this moment, the way the shop front itself asks, and looks up where that data is set up in
 * the code.
 *
 * Nobody writes any of this down by hand, and no model is asked: it is all read by code. So it
 * is exact, it covers every page and every kind of data the shop touches, and it is redone
 * whenever it is asked for. Agents use it to know how the system works before they propose
 * anything (change-request.mjs). People can read it at /ati/picture.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs"
import { join, relative, dirname, normalize } from "node:path"
import { REPO } from "./code-explorer.mjs"

const OUT = new URL("./system-picture.json", import.meta.url)
const VERSION = 1
/** Where the shop front and the backend's own code live in the repository. */
export const SHOP_ROOT = "backend/apps/storefront"
export const SHOP = `${SHOP_ROOT}/src`
export const BACKEND = "backend/apps/backend/src"
const CODE = /\.(ts|tsx|js|jsx|mjs)$/
const SKIP = /(^|\/)(node_modules|__tests__|\.next|dist|admin)(\/|$)|\.d\.ts$|\.(test|spec)\.[jt]sx?$/

function walk(repo, dir) {
  const out = []
  const go = (d) => {
    for (const name of readdirSync(d)) {
      const path = join(d, name)
      const rel = relative(repo, path)
      if (SKIP.test(rel)) continue
      if (statSync(path).isDirectory()) go(path)
      else if (CODE.test(name)) out.push(rel)
    }
  }
  if (existsSync(join(repo, dir))) go(join(repo, dir))
  return out.sort()
}

/** The files of the shop front that hold code a change could touch, as paths in the repository. */
export const shopFrontFiles = (repo = REPO) => walk(repo, SHOP).filter((f) => /\.(ts|tsx)$/.test(f))

const lineOf = (text, index) => text.slice(0, index).split("\n").length

// ---- Reading one file: what it imports, what it exports, what it asks the backend ---------------

/** What a file imports: [{ from, names }]. `names` is the list of named imports, or "*" for the whole module. */
export function importsOf(text) {
  const out = []
  for (const m of text.matchAll(/(?:^|\n)\s*import\s+(type\s+)?([^'";]*?)\s+from\s+["']([^"']+)["']/g)) {
    if (m[1]) continue // types only: nothing runs
    const clause = m[2]
    const braces = /\{([^}]*)\}/.exec(clause)
    const named = braces ? braces[1].split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type ")).map((n) => n.split(/\s+as\s+/)[0].trim()) : []
    const whole = /\*\s+as\s+/.test(clause) || /^[A-Za-z_$][\w$]*/.test(clause.replace(/\{[^}]*\}/, "").trim())
    const local = /^([A-Za-z_$][\w$]*)/.exec(clause.trim())?.[1] ?? null
    out.push({ from: m[3], names: whole ? "*" : named, local })
  }
  for (const m of text.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g)) out.push({ from: m[1], names: "*", local: null })
  for (const m of text.matchAll(/export\s+(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g)) out.push({ from: m[1], names: "*", local: null })
  for (const m of text.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) out.push({ from: m[1], names: "*", local: null })
  return out
}

/** The exported functions of a file, each with the piece of text that is its own. */
export function exportsOf(text) {
  const starts = [...text.matchAll(/(?:^|\n)export\s+(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)?|const\s+([A-Za-z_$][\w$]*)\s*=)/g)]
  // A match can begin at the line break before "export": the function's own text begins at the word.
  const at = (m) => m.index + (text[m.index] === "\n" ? 1 : 0)
  return starts.map((m, i) => ({ name: m[1] ?? m[2] ?? "default", at: at(m), line: lineOf(text, at(m)), text: text.slice(at(m), starts[i + 1] ? at(starts[i + 1]) : text.length) }))
}

/** A path of the shop's public interface as one word: "/store/carts/${id}/line-items" is about "carts". */
function thingOf(path) {
  const parts = path.replace(/^\/store\//, "").split(/[/?]/).filter((p) => p && !/[${}]/.test(p))
  if (!parts.length) return null
  return ["harbour", "custom"].includes(parts[0]) && parts[1] ? `${parts[0]}/${parts[1]}` : parts[0]
}

/** The object a name was last given before a place in the text: `const next = { ... }`. Empty when there is none. */
function declared(text, name, before) {
  const found = [...text.slice(0, before).matchAll(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*\\{`, "g"))].pop()
  if (!found) return ""
  let depth = 0
  for (let i = found.index + found[0].length - 1; i < before; i++) {
    if (text[i] === "{") depth++
    else if (text[i] === "}" && --depth === 0) return text.slice(found.index, i + 1)
  }
  return ""
}

/**
 * What a piece of code asks the backend: [{ thing, path, line, change, kept, fields }].
 *   change   true when it changes something there (a POST or DELETE, or a create/update/delete of the shop's client)
 *   kept     for how long the shop keeps the answer: "no end date", "60 seconds", "not kept", or "the page decides"
 */
export function callsIn(text, firstLine = 1) {
  const out = []
  const direct = [...text.matchAll(/["'`](\/store\/[^"'`\s?]*)/g)]
  direct.forEach((m, i) => {
    const thing = thingOf(m[1])
    if (!thing) return
    // What belongs to this call: up to the next address, and never more than a screenful.
    const scope = text.slice(m.index, Math.min(direct[i + 1]?.index ?? text.length, m.index + 700))
    const change = /method:\s*["'`](POST|DELETE|PUT|PATCH)["'`]/i.test(scope)
    const cache = /cache:\s*["'`](force-cache|no-store|no-cache)["'`]/.exec(scope)?.[1]
    // How long it is kept is said with the call, or in the object the call is handed by name (`next`, or `next: options`).
    const handed = /\bnext\s*:\s*([A-Za-z_$][\w$]*)\s*[,}\n]/.exec(scope)?.[1] ?? (/[{,]\s*next\s*[,}\n]/.test(scope) ? "next" : null)
    const time = /revalidate:\s*(\d+|[A-Za-z_$][\w$.]*)/.exec(scope)?.[1] ?? (handed ? /revalidate:\s*(\d+|[A-Za-z_$][\w$.]*)/.exec(declared(text, handed, m.index))?.[1] : undefined)
    const timed = time === undefined || time === "false" ? null : /^\d+$/.test(time) ? (Number(time) === 0 ? "not kept" : `${time} seconds`) : `a set time (${time})`
    const kept = change ? null : cache === "force-cache" ? timed ?? "no end date" : cache ? "not kept" : timed ?? "the page decides"
    const fields = /fields:\s*\n?\s*["'`]([^"'`]+)["'`]/.exec(scope)?.[1] ?? null
    out.push({ thing, path: m[1].replace(/\$\{[^}]*\}/g, "{id}"), line: firstLine + lineOf(text, m.index) - 1, change, kept, list: !/[${}]/.test(m[1]) && m[1].split("/").length === 3, ...(fields ? { fields: fields.trim() } : {}) })
  })
  for (const m of text.matchAll(/sdk\.(store|auth)\.(\w+)(?:\.(\w+))?/g)) {
    const [, area, a, b] = m
    if (area === "auth") { out.push({ thing: "auth", path: `sdk.auth.${a}`, line: firstLine + lineOf(text, m.index) - 1, change: true, kept: null, list: false }); continue }
    if (!b) continue
    out.push({ thing: a, sdk: true, path: `sdk.store.${a}.${b}`, line: firstLine + lineOf(text, m.index) - 1, change: !/^(list|retrieve|get)/.test(b), kept: /^(list|retrieve|get)/.test(b) ? "the page decides" : null, list: /^list/.test(b) })
  }
  return out
}

// ---- The shop front: pages, the parts they show, and what they read -----------------------------

/** How the shop front's own settings name its folders ("@lib/*" and so on), read from its tsconfig. */
function aliases(repo) {
  try {
    const paths = JSON.parse(readFileSync(join(repo, SHOP_ROOT, "tsconfig.json"), "utf8")).compilerOptions?.paths ?? {}
    return Object.entries(paths).map(([from, [to]]) => [from.replace(/\*$/, ""), normalize(join(SHOP_ROOT, String(to).replace(/\*$/, "")))])
  } catch { return [] }
}

/** The address a customer sees for a page file: "/" for the home page, "/products/[handle]" and so on. */
export function routeOf(file) {
  const parts = relative(`${SHOP}/app`, dirname(file)).split("/").filter((p) => p && p !== "[countryCode]" && !/^\(.*\)$/.test(p) && !p.startsWith("@"))
  return "/" + parts.join("/")
}

export function shopFront(repo = REPO) {
  const files = walk(repo, SHOP)
  const known = new Set(files)
  const alias = aliases(repo)
  const text = Object.fromEntries(files.map((f) => [f, readFileSync(join(repo, f), "utf8")]))
  const resolve = (spec, from) => {
    let base = null
    if (spec.startsWith(".")) base = normalize(join(dirname(from), spec))
    else { const a = alias.find(([prefix]) => spec.startsWith(prefix)); if (a) base = normalize(join(a[1], spec.slice(a[0].length))) }
    if (!base) return null
    return [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`].find((c) => known.has(c)) ?? null
  }
  // Per file: its imports inside the shop front, its exported functions, and what each asks the backend.
  const info = {}
  for (const f of files) {
    const fns = exportsOf(text[f])
    const names = fns.map((x) => x.name)
    // A call is read inside the function it stands in: what that function hands it by name is its own.
    const inFns = new Map(fns.map((x) => [x.name, callsIn(x.text, x.line)]))
    const byLine = new Map([...inFns.values()].flat().map((c) => [c.line, c]))
    info[f] = {
      imports: importsOf(text[f]).map((i) => ({ ...i, file: resolve(i.from, f) })).filter((i) => i.file),
      calls: callsIn(text[f]).map((c) => byLine.get(c.line) ?? c),
      fns: Object.fromEntries(fns.map((x) => [x.name, {
        line: x.line, calls: inFns.get(x.name),
        uses: names.filter((n) => n !== x.name && new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\s*\\(`).test(x.text)),
        // The labels under which this function keeps what it read, and whether it makes a label stale again.
        labels: [...x.text.matchAll(/\w*[Cc]ache\w*\(\s*["'`]([\w-]+)["'`]/g)].map((m) => m[1]),
        freshens: /\brevalidateTag\s*\(/.test(x.text),
      }])),
    }
  }
  // The shop's client names things in the singular ("category"); addresses name them as the backend does.
  const addressed = new Set(Object.values(info).flatMap((i) => i.calls.filter((c) => !c.sdk).map((c) => c.thing)))
  const named = (thing) => {
    const plural = thing.endsWith("y") ? `${thing.slice(0, -1)}ies` : `${thing}s`
    return addressed.has(plural) ? plural : [...addressed].find((t) => t.endsWith(`-${plural}`)) ?? plural
  }
  // A call can stand in the file's list and in its function's list: it is named once.
  const renamed = new Set()
  for (const i of Object.values(info)) for (const c of [...i.calls, ...Object.values(i.fns).flatMap((x) => x.calls)]) if (c.sdk && !renamed.has(c)) { renamed.add(c); c.thing = named(c.thing) }

  // Everything a file asks the backend, itself and through what it imports. From a file with functions of its
  // own that ask the backend, only the functions that were imported by name count.
  const memo = new Map()
  const reach = (file, names = "*", seen = new Set()) => {
    const key = `${file}|${names === "*" ? "*" : [...names].sort().join(",")}`
    if (memo.has(key)) return memo.get(key)
    if (seen.has(file)) return { calls: [], files: [] }
    seen.add(file)
    const i = info[file]
    const calls = [], reached = new Set([file])
    const own = (name, done = new Set()) => {
      const fn = i.fns[name]
      if (!fn || done.has(name)) return
      done.add(name)
      for (const c of fn.calls) calls.push({ ...c, file, through: name })
      for (const other of fn.uses) own(other, done)
    }
    const asking = Object.values(i.fns).some((x) => x.calls.length)
    if (names !== "*" && asking && names.some((n) => i.fns[n])) for (const n of names) own(n)
    else for (const c of i.calls) calls.push({ ...c, file, through: Object.entries(i.fns).find(([, x]) => x.calls.some((y) => y.line === c.line))?.[0] ?? null })
    for (const dep of i.imports) {
      const sub = reach(dep.file, dep.names, new Set(seen))
      calls.push(...sub.calls)
      for (const f of sub.files) reached.add(f)
    }
    const out = { calls, files: [...reached] }
    memo.set(key, out)
    return out
  }
  const short = (f) => f.replace(`${SHOP}/`, "")
  // What makes the shop read something again before its time: the functions that make its label stale.
  const freshenedBy = (file, name) => {
    const labels = new Set(info[file]?.fns[name]?.labels ?? [])
    if (!labels.size) return []
    const out = []
    for (const [f, i] of Object.entries(info)) for (const [n, fn] of Object.entries(i.fns)) if (fn.freshens && !(f === file && n === name) && fn.labels.some((l) => labels.has(l))) out.push(`${n} in ${short(f)}`)
    return out
  }
  // What a page or part reads and changes, one line per thing.
  const summary = (calls) => {
    const reads = new Map(), changes = new Set()
    for (const c of calls) {
      if (c.change) { changes.add(c.thing); continue }
      const r = reads.get(c.thing) ?? { thing: c.thing, kept: new Set(), through: new Set(), again: new Set() }
      if (c.kept) r.kept.add(c.kept)
      if (c.through) { r.through.add(`${c.through} in ${short(c.file)}`); if (c.kept && c.kept !== "not kept") for (const g of freshenedBy(c.file, c.through)) r.again.add(g) }
      reads.set(c.thing, r)
    }
    return {
      reads: [...reads.values()].map((r) => ({ thing: r.thing, kept: [...r.kept].sort().join(" or ") || "the page decides", through: [...r.through].slice(0, 3), ...(r.kept.has("no end date") ? { read_again_only_after: r.again.size ? [...r.again].slice(0, 3).concat(r.again.size > 3 ? [`and ${r.again.size - 3} more`] : []) : ["nothing in the shop front"] } : {}) })).sort((a, b) => a.thing.localeCompare(b.thing)),
      changes: [...changes].filter((t) => t !== "auth").sort(),
    }
  }
  // The parts a page shows: the components it imports by a name of its own.
  const shows = (file) => info[file].imports.filter((i) => i.local && /^[A-Z]/.test(i.local) && /\/modules\//.test(i.file)).map((i) => ({ name: i.local, file: short(i.file), ...summary(reach(i.file, i.names).calls) }))
  const setting = (file) => {
    const seconds = /export\s+const\s+revalidate\s*=\s*(\d+)/.exec(text[file])?.[1]
    const dynamic = /export\s+const\s+dynamic\s*=\s*["']([\w-]+)["']/.exec(text[file])?.[1]
    return seconds ? `built again every ${seconds} seconds` : dynamic === "force-dynamic" ? "built for each visit" : dynamic ? `built ahead (${dynamic})` : "built for each visit, unless nothing on it depends on the visitor"
  }
  const pages = files.filter((f) => /\/app\/.*\/page\.tsx$/.test(f) || /\/app\/page\.tsx$/.test(f)).map((f) => {
    const r = reach(f)
    return { route: routeOf(f), file: short(f), built: setting(f), shows: shows(f).map(({ name, file }) => ({ name, file })), ...summary(r.calls), files: r.files.map(short).sort() }
  }).sort((a, b) => a.route.localeCompare(b.route))
  const shared = files.filter((f) => /\/app\/.*layout\.tsx$/.test(f) || /\/app\/layout\.tsx$/.test(f)).map((f) => ({ around: `every page under ${routeOf(f)}`, file: short(f), parts: shows(f), files: reach(f).files.map(short).sort() }))
  // The lists the shop front reads: what to ask the running shop for, and with which fields the shop front asks.
  const lists = new Map()
  for (const [file, i] of Object.entries(info)) for (const [name, fn] of Object.entries(i.fns)) for (const c of fn.calls) {
    if (!c.list || c.change || c.sdk) continue
    const l = lists.get(c.thing) ?? { thing: c.thing, kept: new Set(), fields: null, read_in: [] }
    if (c.kept) l.kept.add(c.kept)
    if (c.fields && (!l.fields || c.fields.length > l.fields.length)) l.fields = c.fields
    l.read_in.push({ file: short(file), function: name, line: c.line, kept: c.kept, ...(c.kept === "no end date" ? { read_again_only_after: freshenedBy(file, name).slice(0, 3) } : {}) })
    lists.set(c.thing, l)
  }
  return { pages, shared, lists: [...lists.values()].map((l) => ({ ...l, kept: [...l.kept].sort().join(" or ") })).sort((a, b) => a.thing.localeCompare(b.thing)), files: files.length }
}

// ---- The running shop: what it holds at this moment ---------------------------------------------

const telling = (key, value) => typeof value === "string" && value.length > 0 && value.length <= 48 && key !== "id" && !/(_at|_id|thumbnail|description)$/.test(key) && !/^https?:\/\//.test(value)
export const nameOf = (item) => [item?.title, item?.name, item?.code, item?.handle, item?.id].find((v) => typeof v === "string" && v) ?? ""

/** One list as the shop answers it, made small: how many, their names, and what the items have in common. */
export function profile(items, count) {
  const list = items.slice(0, 60).map((item) => {
    const out = { name: nameOf(item) }
    for (const [key, value] of Object.entries(item ?? {})) {
      if (["title", "name"].includes(key) && value === out.name) continue
      if (telling(key, value)) out[key] = value
      else if (/_id$/.test(key)) { const what = key.replace(/_id$/, ""); if (out[what] === undefined || out[what] === "set") out[what] = value ? out[what] ?? "set" : "none" }
      else if (Array.isArray(value)) out[key] = value.length && value.every((v) => nameOf(v)) && value.length <= 12 ? value.map(nameOf) : value.length
      else if (value && typeof value === "object" && nameOf(value)) out[key] = nameOf(value)
    }
    return out
  })
  // What every item has in common is said once. A field that takes a few different values says how the items are grouped.
  const all = {}, groups = {}
  for (const key of new Set(list.flatMap((i) => Object.keys(i)))) {
    if (key === "name" || key === "handle" || list.length < 2) continue
    const values = list.map((i) => JSON.stringify(i[key] ?? null))
    const distinct = [...new Set(values)]
    if (distinct.length === 1) { all[key] = JSON.parse(distinct[0]); for (const i of list) delete i[key] }
    else if (distinct.length <= 8 && distinct.length < values.length && list.every((i) => typeof i[key] === "string")) groups[key] = Object.fromEntries(distinct.map((v) => [JSON.parse(v), values.filter((x) => x === v).length]))
  }
  return { count: typeof count === "number" ? count : items.length, ...(items.length > 60 ? { shown: 60 } : {}), items: list, ...(Object.keys(all).length ? { every_item: all } : {}), ...(Object.keys(groups).length ? { groups } : {}) }
}

/**
 * Asks the running shop for each list the shop front reads, through the shop's public interface and with the
 * fields the shop front itself asks for. Only reads. A list that needs more than the public key says so.
 */
export async function liveData({ lists, api = process.env.HARBOUR_API ?? "http://localhost:9000", key = process.env.HARBOUR_SHOP_KEY ?? "", fetchFn = fetch } = {}) {
  const out = {}
  for (const l of lists ?? []) {
    const ask = async (fields) => {
      const url = `${api}/store/${l.thing}?limit=100${fields ? `&fields=${encodeURIComponent(fields)}` : ""}`
      const r = await fetchFn(url, { headers: { "x-publishable-api-key": key }, signal: AbortSignal.timeout(8000) })
      return { status: r.status, json: await r.json().catch(() => null) }
    }
    try {
      let r = await ask(l.fields)
      if (r.status !== 200 && l.fields) r = await ask(null)
      if (r.status !== 200) { out[l.thing] = { readable: false, why: `the shop answered ${r.status} without a customer or a cart` }; continue }
      const items = r.json?.[l.thing.replace(/-/g, "_").split("/").pop()] ?? Object.values(r.json ?? {}).find(Array.isArray)
      if (!Array.isArray(items)) { out[l.thing] = { readable: false, why: "the answer held no list" }; continue }
      out[l.thing] = profile(items, r.json?.count)
    } catch { out[l.thing] = { readable: false, why: "the shop did not answer" } }
  }
  return out
}

// ---- Where the data is set up, and where words occur --------------------------------------------

/** Where the running shop's data is set up in the code: the files that hold its names, each as a quoted text. */
export function setUpIn(data, repo = REPO) {
  const files = walk(repo, BACKEND).map((f) => ({ file: f, lines: readFileSync(join(repo, f), "utf8").split("\n") }))
  const out = {}
  for (const [thing, d] of Object.entries(data ?? {})) {
    const names = [...new Set((d.items ?? []).map((i) => i.name).filter((n) => n && n.length >= 3))]
    if (!names.length) continue
    const found = []
    for (const f of files) {
      const hits = names.map((n) => f.lines.findIndex((line) => [`"${n}"`, `'${n}'`, `\`${n}\``].some((q) => line.includes(q)))).filter((i) => i >= 0)
      if (hits.length) found.push({ file: f.file, names: hits.length, of: names.length, lines: `${Math.min(...hits) + 1}-${Math.max(...hits) + 1}` })
    }
    if (found.length) out[thing] = found.sort((a, b) => b.names - a.names).slice(0, 3)
  }
  return out
}

/** The words of a request worth looking up: what stands in quotes, and names written with a capital. */
export function wordsOf(request) {
  const text = String(request ?? "")
  const out = new Set()
  for (const m of text.matchAll(/["“']([^"”']{2,40})["”']/g)) out.add(m[1].trim())
  // Runs of capitalised words ("Harbour Fresh"), and single ones that do not merely open a sentence.
  for (const m of text.matchAll(/(?:^|[^\p{L}\p{N}])((?:\p{Lu}[\p{L}\p{N}'-]+)(?:\s+\p{Lu}[\p{L}\p{N}'-]+)*)/gu)) {
    const run = m[1], opens = m.index === 0 || /[.!?:]\s*$/.test(text.slice(0, m.index + (m[0].length - run.length)))
    const words = run.split(/\s+/)
    // A word that only opens a sentence is no name; what follows it in the same run still is.
    const kept = opens ? words.slice(1) : words
    if (kept.length > 1) out.add(kept.join(" "))
    else if (kept.length === 1 && kept[0].length >= 4) out.add(kept[0])
  }
  return [...out].slice(0, 12)
}

/** Where words occur in the code of the shop front and the backend: [{ word, file, line, text }]. Text people read comes first. */
export function inCode(words, repo = REPO) {
  const files = [...walk(repo, SHOP), ...walk(repo, BACKEND)].map((f) => ({ file: f, lines: readFileSync(join(repo, f), "utf8").split("\n") }))
  const out = []
  for (const word of words) {
    // A line that holds a longer word from the list is found under that one.
    const longer = words.filter((w) => w !== word && w.includes(word))
    const whole = new RegExp(`(^|[^\\p{L}\\p{N}_])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}_])`, "u")
    const hits = []
    for (const f of files) f.lines.forEach((text, i) => { if (whole.test(text) && !longer.some((w) => text.includes(w)) && !/^\s*(\/\/|\*|\/\*|import\b)/.test(text)) hits.push({ word, file: f.file, line: i + 1, text: text.trim().slice(0, 140), shown: /["'`>]/.test(text) ? 0 : 1 }) })
    // A few per word, spread over files, and what a customer reads before what only code reads.
    const byFile = new Map()
    for (const h of hits.sort((a, b) => a.shown - b.shown)) { const n = byFile.get(h.file) ?? 0; if (n < 2) { byFile.set(h.file, n + 1); out.push({ word: h.word, file: h.file, line: h.line, text: h.text }) } }
  }
  const perWord = new Map()
  return out.filter((h) => { const n = perWord.get(h.word) ?? 0; perWord.set(h.word, n + 1); return n < 8 })
}

/** Where words occur in the running shop's data: [{ word, thing, field, items }]. */
export function inData(words, data) {
  const out = []
  for (const word of words) for (const [thing, d] of Object.entries(data ?? {})) {
    const fields = new Map()
    for (const item of d.items ?? []) for (const [field, value] of Object.entries(item)) {
      const values = Array.isArray(value) ? value : [value]
      if (field !== "handle" && values.some((v) => typeof v === "string" && v.toLowerCase() === word.toLowerCase())) fields.set(field, (fields.get(field) ?? 0) + 1)
    }
    for (const [field, items] of fields) out.push({ word, thing, field, items })
  }
  return out
}

// ---- The picture in lines, as an agent reads it --------------------------------------------------

const KEPT = "\"kept\" says for how long the shop front keeps an answer of the backend before it asks again. \"no end date\" means it does not ask again by itself, however often the page is built: it asks again only after what the line names. \"not kept\" means it asks at every visit."

/**
 * The picture as plain lines: the same facts, small enough to hand to a model whole.
 * When it does not fit the budget, the pages that read nothing from the backend are left out first.
 * `about`: files of the shop front. Then only the pages that use one of them are listed.
 */
export function inLines(seen, { budget = 14000, about = [] } = {}) {
  const { data, set_up_in } = seen
  const using = about.length ? seen.shop.pages.filter((p) => p.files.some((f) => about.includes(f))) : seen.shop.pages
  const shop = { ...seen.shop, pages: using }
  const reads = (list) => list.map((r) => `${r.thing} (kept: ${r.kept})`).join(", ")
  const part = (x) => `${x.name} (${x.file})${x.reads?.length ? ` reads ${reads(x.reads)}` : ""}${x.changes?.length ? `, changes ${x.changes.join(", ")}` : ""}`
  const sections = []
  sections.push([`THE SHOP FRONT'S PAGES (address: file; how it is built; the parts it shows; what it reads from the backend)${about.length ? `. Only the ${using.length} of ${seen.shop.pages.length} pages that use the files named below are listed.` : ""}`, shop.pages.map((p) => `${p.route}: ${p.file}; ${p.built}${p.shows.length ? `; shows ${p.shows.map((x) => `${x.name} (${x.file})`).join(", ")}` : ""}${p.reads.length ? `; reads ${reads(p.reads)}` : "; reads nothing"}${p.changes.length ? `; changes ${p.changes.join(", ")}` : ""}`)])
  sections.push(["PARTS AROUND EVERY PAGE", shop.shared.flatMap((l) => l.parts.filter((x) => x.reads.length || x.changes.length || /layout\//.test(x.file)).map((x) => `${l.around} (${l.file}): ${part(x)}`))])
  sections.push([`HOW THE SHOP FRONT READS EACH LIST. ${KEPT}`, shop.lists.map((l) => `${l.thing}: ${l.read_in.map((r) => `${r.function} in ${r.file} line ${r.line}, kept: ${r.kept ?? "not kept"}${r.read_again_only_after ? `, asks again only after ${r.read_again_only_after.length ? r.read_again_only_after.join(" or ") : "nothing in the shop front"}` : ""}`).join("; ")}`)])
  const held = []
  const closed = Object.entries(data ?? {}).filter(([, d]) => d.readable === false).map(([thing]) => thing)
  for (const [thing, d] of Object.entries(data ?? {})) {
    if (d.readable === false) continue
    const every = Object.entries(d.every_item ?? {}).map(([k, v]) => `${k} ${Array.isArray(v) ? (v.length ? v.join(", ") : "none") : v}`).join("; ")
    const groups = Object.entries(d.groups ?? {}).map(([k, g]) => `grouped by ${k}: ${Object.entries(g).map(([name, n]) => `${name} ${n}`).join(", ")}`).join(". ")
    held.push(`${thing}: ${d.count}${d.shown ? ` (the first ${d.shown} shown)` : ""}.${every ? ` Every one: ${every}.` : ""}${groups ? ` ${groups[0].toUpperCase()}${groups.slice(1)}.` : ""}`)
    for (const item of d.items ?? []) {
      const rest = Object.entries(item).filter(([k]) => k !== "name" && k !== "handle").map(([k, v]) => `${k} ${Array.isArray(v) ? (v.length ? v.join(", ") : "none") : v}`).join("; ")
      held.push(` - ${item.name}${rest ? ` [${rest}]` : ""}`)
    }
  }
  if (closed.length) held.push(`Not readable without a customer or a cart: ${closed.join(", ")}.`)
  sections.push(["WHAT THE RUNNING SHOP HOLDS NOW (asked a moment ago, the way the shop front asks)", held])
  sections.push(["WHERE THAT DATA IS SET UP IN THE CODE", Object.entries(set_up_in ?? {}).map(([thing, found]) => `${thing}: ${found.map((f) => `${f.file} lines ${f.lines} (${f.names} of ${f.of} names)`).join("; ")}`)])
  // The pages are the longest part: when it does not fit, pages that read nothing go first.
  let text = sections.filter(([, lines]) => lines.length).map(([title, lines]) => `${title}\n${lines.join("\n")}`).join("\n\n")
  if (text.length > budget) {
    sections[0][1] = sections[0][1].filter((l) => !l.endsWith("reads nothing"))
    sections[0][0] += " Pages that read nothing from the backend are left out."
    text = sections.filter(([, lines]) => lines.length).map(([title, lines]) => `${title}\n${lines.join("\n")}`).join("\n\n")
  }
  return text.length > budget ? `${text.slice(0, budget - 40).replace(/\n[^\n]*$/, "")}\n(the rest did not fit)` : text
}

// ---- The picture --------------------------------------------------------------------------------

export function picture() {
  try { return existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null } catch { return null }
}

/** The picture as it is now: the code as it stands and the shop as it answers. Nothing is stored. */
export async function look({ repo = REPO, ...live } = {}) {
  const shop = shopFront(repo)
  const data = await liveData({ lists: shop.lists, ...live })
  return { shop, data, set_up_in: setUpIn(data, repo) }
}

/** Looks again and keeps the picture, with the moment it last changed. Run by the QA agent's round. */
export async function explore({ now, repo = REPO, ...live } = {}) {
  try {
    const seen = await look({ repo, ...live })
    const based_on = createHash("sha1").update(JSON.stringify([VERSION, seen])).digest("hex").slice(0, 12)
    const previous = picture()
    const changed = previous?.based_on !== based_on
    writeFileSync(OUT, JSON.stringify({ version: VERSION, explored_at: now, changed_at: changed ? now : previous.changed_at, based_on, read_from: "the shop front's code, the running shop's public interface and the backend's code", ...seen }, null, 1))
    return { changed, based_on, pages: seen.shop.pages.length, files: seen.shop.files, lists: Object.fromEntries(Object.entries(seen.data).map(([thing, d]) => [thing, d.readable === false ? "not readable" : d.count])) }
  } catch (error) {
    return { error: String(error.message ?? error).slice(0, 160) }
  }
}
