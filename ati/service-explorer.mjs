/**
 * The service explorer: finds out what a service really does, for any service of a system, with nothing prepared.
 *
 * It gets the service's name and one sentence about it, the system's contract, the code when there is any, and the
 * logins it may use. It knows nothing else about the service. In rounds a model says what it wants to look at next;
 * code opens that part of the contract or the code, or makes the call on the running system, and hands back what
 * came out. What it finds is a business question the system leaves open, with two answers a person can choose from.
 *
 * What code holds, whatever the model says:
 *   - only calls that are in the contract, on this one system, with the logins it was given;
 *   - it may make new things; it may change or remove only what it made itself in this run;
 *   - a finding must point at what was opened or tried in this run, and may use no number that is not there;
 *   - TypeSafe is asked whether that evidence shows what the finding says;
 *   - a run ends: after a number of rounds, or when its time is up.
 *
 * Everything it does is written down as it happens, so people can watch. In a guest copy it looks at the shop's services;
 * on the first Harbour at the two example systems that are not Harbour's (outside-systems.mjs), never at Harbour's own shop.
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { randomBytes } from "node:crypto"

export const PROMPT_VERSION = 3
const ROUNDS = 20, MINUTES = 9, PER_ROUND = 4, MOST_FINDINGS = 7, LOOKS = 3
const clip = (v, n) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s }

/** Reads the model's answer. Words around it are skipped, and an answer given in several pieces is put together. */
export function parse(text) {
  const s = String(text), pieces = []
  let depth = 0, from = -1, quoted = false, bad = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue }
    if (c === '"' && depth) quoted = true
    else if (c === "{") { if (depth++ === 0) from = i }
    else if (c === "}" && depth && --depth === 0) { try { pieces.push(JSON.parse(s.slice(from, i + 1))) } catch (e) { bad = e } }
  }
  if (!pieces.length) throw bad ?? new Error("no whole answer in it")
  const out = {}
  for (const p of pieces) for (const [k, v] of Object.entries(p)) out[k] = Array.isArray(out[k]) && Array.isArray(v) ? [...out[k], ...v] : k === "say" && out.say ? `${out.say} ${v}` : v
  return out
}

// ---- The contract ----------------------------------------------------------------

// A contract says for itself what differs from the shop's: `depth`, how many steps of an address name a part ("/admin/books"
// is two, "/devices" one); `closed`, its own closed parts; `ids: "answer"`, see madeBy; `made`, the field that holds the
// number of a new thing ("id" when left out); `arrays: "repeat"`, how a list goes in a query; `notes`, what any caller must know. Without these it is read as the shop's.
const groupOf = (path, { depth = 2 } = {}) => path.split("/").slice(0, depth + 1).join("/")
/** The parts of a contract, by the start of their address, with how many operations each has. */
export function groups(contract) {
  const out = {}
  for (const [path, item] of Object.entries(contract.operations)) { const g = groupOf(path, contract); out[g] = (out[g] ?? 0) + Object.keys(item).length }
  return out
}
/** The operation of the contract that a call is, or null. A fixed address goes before one with an id in it. */
export function operationOf(contract, method, path) {
  const fits = Object.entries(contract.operations).filter(([p, item]) => item[method.toLowerCase()] && new RegExp(`^${p.split(/\{[^}]+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")}$`).test(path))
  fits.sort((a, b) => a[0].split("{").length - b[0].split("{").length)
  return fits.length ? { template: fits[0][0], ...fits[0][1][method.toLowerCase()] } : null
}
const line = (method, path, op, n) => clip(`${method.toUpperCase()} ${path}: ${op.does}${op.query ? ` | query: ${op.query.join(", ")}` : ""}${op.body ? ` | body: ${op.body}` : ""}`, n)
export function operationsIn(contract, picked, room) {
  const all = Object.entries(contract.operations).filter(([p]) => picked.includes(groupOf(p, contract))).flatMap(([p, item]) => Object.entries(item).map(([m, op]) => [m, p, op]))
  for (const n of [420, 300, 200, 130, 80]) { const text = all.map(([m, p, op]) => line(m, p, op, n)).join("\n"); if (text.length <= room) return text }
  return all.map(([m, p]) => `${m.toUpperCase()} ${p}`).join("\n").slice(0, room)
}

// ---- What may be called ------------------------------------------------------------

/** Parts no explorer touches: people's logins, keys, files, and what concerns the whole system. */
const CLOSED = /^\/(auth|admin\/(users|invites|api-keys|uploads|stores|plugins|modules|workflows-executions|feature-flags|notifications|audit-logs|views|layouts))(\/|$)|\/(batch|import|imports|export|exports)(\/|$)/
const closed = (contract, path) => (contract.closed ? contract.closed.some((c) => new RegExp(c).test(path)) : CLOSED.test(path))
const isId = (part) => /^[a-z]+_[A-Za-z0-9]{10,}$/.test(part)

/** Says why a call is not made, or null. `own` holds the ids of what this run made itself. */
export function refuse(contract, { method, path, query, body }, own) {
  if (!/^(GET|POST|DELETE|PUT|PATCH)$/.test(method)) return "That is not a kind of call."
  if (typeof path !== "string" || !/^\/[A-Za-z0-9_/-]+$/.test(path)) return "Give the path only; put what comes after the question mark in query."
  if (closed(contract, path)) return "This part is closed to the explorer."
  const op = operationOf(contract, method, path)
  if (!op) return "This call is not in the contract."
  if (method === "GET") return null
  const ids = path.split("/").filter((part, i) => op.template.split("/")[i]?.startsWith("{"))
  const mine = contract.ids === "answer" ? named(contract, op, method, path, query, body).every((id) => own.has(id)) : ids.every((id) => own.has(id))
  return mine ? null : "The explorer changes only what it made itself in this run. Make your own first, and use its id."
}

/**
 * For a system that numbers its things (1, 2, 3) and does not say when they were made. A number says nothing without its
 * kind, so its own things are kept as "devices 7". A thing is its own when the system gave it that number in the direct
 * answer to its own call that makes one.
 * What a call changes can stand in the address, in the query and in the body. Making a new thing may name what was there
 * (an order for a customer); changing, removing, linking and sending an order to a thing (`acts` in the contract) may not.
 */
const kindOf = (contract, field) => contract.kinds?.[field] ?? `${field.replace(/Id$/, "")}s`
function named(contract, op, method, path, query, body) {
  const group = groupOf(op.template, contract).split("/").at(-1), parts = op.template.split("/")
  const out = path.split("/").flatMap((part, i) => (parts[i]?.startsWith("{") ? [`${group} ${part}`] : []))
  if (method === "POST" && !op.acts) return out
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk)
    if (!v || typeof v !== "object") return
    for (const [k, x] of Object.entries(v)) {
      if (k === "id") out.push(`${group} ${x}`)
      else if (/Id$/.test(k) && x !== 0 && x !== null) for (const one of [x].flat()) out.push(`${kindOf(contract, k)} ${one}`)
      else walk(x)
    }
  }
  walk(query); walk(body)
  // An order that names nothing concerns everything there is.
  return out.length ? out : ["nothing"]
}
/** What a call that went well has made, in the form `own` keeps. */
export function madeBy(contract, { method, path }, json, since) {
  if (contract.ids !== "answer") return madeIn(json, since)
  const op = operationOf(contract, method, path), id = Array.isArray(json) ? null : json?.[contract.made ?? "id"]
  return new Set(method === "POST" && op && !op.acts && !op.template.includes("{") && ["number", "string"].includes(typeof id) ? [`${groupOf(op.template, contract).split("/").at(-1)} ${id}`] : [])
}

/** The things in an answer that were made since the run began: those with an id and a later time of making. */
export function madeIn(json, since, out = new Set()) {
  if (Array.isArray(json)) json.forEach((x) => madeIn(x, since, out))
  else if (json && typeof json === "object") {
    if (isId(String(json.id ?? "")) && Date.parse(json.created_at) >= since) out.add(json.id)
    Object.values(json).forEach((x) => madeIn(x, since, out))
  }
  return out
}

/** An answer made short enough to read: nothing empty, long lists cut with their full count. */
export function short(json, depth = 0) {
  if (Array.isArray(json)) return depth > 5 ? `(${json.length})` : [...json.slice(0, depth ? 3 : 12).map((x) => short(x, depth + 1)), ...(json.length > (depth ? 3 : 12) ? [`(${json.length} in all)`] : [])]
  if (json && typeof json === "object") return Object.fromEntries(Object.entries(json).filter(([k, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length) && !(v === 0 && /(total|subtotal)$/.test(k)) && !/^(raw_|deleted_at|updated_at|created_at|metadata|thumbnail|images|handle$|iso_3|num_code|display_name)/.test(k)).map(([k, v]) => [k, short(v, depth + 1)]))
  return typeof json === "string" ? clip(json, 160) : json
}

// ---- The code ------------------------------------------------------------------------

/** The code files that go with these parts of the contract: by their folder, or because they name an address. */
export function filesFor(roots, picked) {
  const names = [...new Set(picked.map((g) => g.split("/")[2]).filter(Boolean))]
  const out = []
  for (const { dir, by } of roots) {
    const walk = (d) => {
      for (const name of readdirSync(d)) {
        const path = join(d, name)
        if (/^(node_modules|__tests__|migrations|scripts|migration-scripts|\..*)$/.test(name)) continue
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(js|mjs|ts)$/.test(name) && !/\.(d|test|spec)\.ts$/.test(name)) {
          const rel = relative(dir, path)
          const fits = by === "folder" ? names.some((n) => rel.split("/").includes(n)) && /route|validators/.test(name) : names.some((n) => readFileSync(path, "utf8").includes(n))
          if (fits) out.push({ name: `${by === "folder" ? "system" : "own"}/${rel}`, path })
        }
      }
    }
    if (existsSync(dir)) walk(dir)
  }
  // The company's own code first, then the main files before the deep ones, a few of every part.
  const deep = (f) => (f.name.startsWith("own/") ? 0 : f.name.split("/").length)
  return out.sort((a, b) => deep(a) - deep(b) || a.name.localeCompare(b.name)).slice(0, 60)
}

// ---- The words for the model -----------------------------------------------------------

export const PICK = `You start exploring one service of a running business system you have never seen. You get the service, in the words of the people who own it, and the parts of the system's contract, each with its number of operations.

Pick the parts this service is made of, at most 9, the most important first. Include the side that customers or visitors use, when there is one.

Reply with only strict JSON: {"say": "one plain sentence on where you will look first", "parts": ["/x/y"]}`

const SYSTEM = `You are the service explorer. You find out what one service of a running business system really does today, and which business decisions nobody has made yet. The system is a safe copy made for this. A business person is watching you work.

You are looking for places where the system does something the business may not want, or where two people in the business would give a different answer: a limit that is missing, something anyone can see or do, two parts that contradict each other, something half done that nobody hears of. Not technical faults, and not missing fields or odd names.

In each round you get everything you did so far. You reply with your next steps:
- "say": one or two short plain sentences for the person watching: what you just saw, and what you will look at now and why. No code, no paths.
- "open": at most 2 things to read: an exact line of the contract such as "POST /admin/products", for all its fields, or a code file from the list. A long file comes in parts: open it again for the next part.
- "calls": at most ${PER_ROUND} calls on the system: {"as": the name of a login, "method", "path", "query": {}, "body": {}}. Use real ids from earlier answers. To use something an earlier call of the same round makes, wait for the next round.
- "findings": what the steps so far have shown and you did not report yet, see below. Report a finding as soon as the steps show it; do not save it up. The person is waiting for the first one.
- "done": true when more looking will not bring a better finding.

You may make new things, and change or remove only what you made yourself in this run. Name what you make so that it is clear it is a test. Use made-up people and example.com addresses. When a call is refused, that tells you something too.

Try things as an ordinary user would, then at the edge: far too many, twice, in the wrong order, by someone else, after it was cancelled, with something missing. Try it on the running system before you report it; the code or the contract alone is second best. Look at different sides of the service rather than one side in depth.

A finding is:
{"title": "two or three words",
 "tried": "what you did, in one or two plain sentences",
 "happened": "what the system did, in one or two plain sentences, with the numbers you saw",
 "question": "the business question this leaves open, which the owner can answer without knowing the system",
 "today": "one sentence: what happens today",
 "answers": [{"label": "a few words", "rule": "the rule in one general sentence"}, {"label": "", "rule": ""}],
 "evidence": [the numbers of the steps that show it]}
Both answers must be defensible: a sensible business could choose either. Every number you name must be in that evidence. The numbers of the steps go in "evidence" only, never in the sentences. Report at most ${MOST_FINDINGS} in all, the ones that matter most to the business. Plain business language: no code, no paths, no field names, no ids.

Reply with one JSON object and nothing else (double quotes, no comments, no markdown):
{"say": "", "open": [], "calls": [], "findings": [], "done": false}`

const SHOWN = {
  q: "`finding` says what was tried on a system and what the system did. `evidence` holds the steps that were really taken and what came out. Does `evidence` show what `finding` says?",
  true: "What the finding says was tried is in the evidence, and the evidence shows that the system did what the finding says.",
  false: "The finding says something that the evidence does not show, or that the evidence contradicts.",
}

/** Holds a finding to what was really done. Returns { finding } or { why }. */
export function checkFinding(f, steps, already, contract = null) {
  const text = (k, n) => (typeof f?.[k] === "string" && f[k].trim() ? clip(f[k], n) : null)
  const finding = { title: text("title", 60), tried: text("tried", 420), happened: text("happened", 420), question: text("question", 260), today: text("today", 260) }
  const missing = Object.entries(finding).find(([, v]) => !v)
  if (missing) return { why: `"${missing[0]}" is missing.` }
  if (already.some((a) => a.title.toLowerCase() === finding.title.toLowerCase())) return { why: "This was reported already." }
  const answers = (Array.isArray(f.answers) ? f.answers : []).filter((a) => a && typeof a.label === "string" && typeof a.rule === "string" && a.label.trim() && a.rule.trim()).map((a) => ({ label: clip(a.label, 80), rule: clip(a.rule, 240) }))
  if (answers.length !== 2 || answers[0].rule === answers[1].rule) return { why: "Give exactly two different answers, each with its rule." }
  const cited = [...new Set((Array.isArray(f.evidence) ? f.evidence : []).map(Number))].map((n) => steps.find((s) => s.n === n)).filter((s) => s && !s.refused)
  if (!cited.length) return { why: "It points at no step that was really taken." }
  const words = Object.values(finding).join(" ") + answers.map((a) => a.rule).join(" ")
  if (contract?.ids === "answer") { const all = JSON.stringify(contract), code = (words.match(/\b[a-z]+(?:[A-Z][a-z]+)+\b|(?<![\w/])\/[a-z]+\b/g) ?? []).find((w) => all.includes(w)); if (code) return { why: `"${code}" is a code word. Say it in plain business language.` } }
  if (/\b(GET|POST|DELETE)\b|\/(admin|store)\/|[a-z]+_[A-Z0-9]{8,}|\b[a-z]+_[a-z_]+\b/.test(words)) return { why: "It holds code words, paths or ids. Say it in plain business language." }
  const given = cited.map((s) => `${s.what} ${s.raw}`).join(" ")
  const have = new Set((given.match(/\d+(?:\.\d+)?/g) ?? []).map(Number))
  // "In step 49" names a step, not something the system said.
  const said = `${finding.tried} ${finding.happened} ${finding.today}`.replace(/\bsteps?\s+\d+(?:(?:\s*(?:,|and|to|-|–)\s*)+\d+)*/gi, " ")
  const loose = (said.match(/\d[\d,.]*/g) ?? []).map((x) => Number(x.replace(/[.,]$/, "").replace(/,(?=\d{3}\b)/g, ""))).filter((x) => !Number.isNaN(x) && x > 2 && !have.has(x))
  if (loose.length) return { why: `The number ${loose[0]} is not in the steps it points at.` }
  return { finding: { ...finding, answers, evidence: cited.map((s) => s.n), basis: cited.some((s) => s.kind === "call") ? "tried" : "read" }, cited }
}

// ---- One run -----------------------------------------------------------------------------

/**
 * @param ask    async ({ system, user, fixed }) => { text, model, tokens_in, tokens_out, tokens_cached, cut }; `fixed` goes before `user`
 * @param judge  async ({ state, question }) => a probability or null; throws when it cannot be reached
 * @param logins { name: { about, headers: async () => ({}) } }
 * @param read   (json, ok) => the answer as the model should read it, for a system that writes its answers in a way of its own
 * @param tidy   true to remove at the end what the run made itself, as far as the system allows it
 */
export async function explore({ run, service, contract, api, logins, code = [], ask, judge = null, read = null, tidy = false, changed = () => {}, clock = Date.now, fetchFn = fetch, rounds = ROUNDS, minutes = MINUTES }) {
  // A second look at the same service goes on where the first ended: its findings stand, and its time counts on.
  const began = clock(), had = run.findings.length, before = run.stats.seconds * 1000
  const steps = [], own = new Set(), makers = new Map(), turned = []
  const event = (kind, text, more = {}) => { run.events.push({ at: Math.round((before + clock() - began) / 100) / 10, kind, text: clip(text, 400), ...more }); changed() }
  const model = async (system, user, fixed = "") => {
    let last
    for (let i = 0; i < 2; i++) {
      const from = clock()
      const a = await ask({ system, user, fixed })
      run.stats.model_calls++; run.stats.model = a.model ?? run.stats.model
      run.stats.tokens_in += a.tokens_in ?? 0; run.stats.tokens_out += a.tokens_out ?? 0; run.stats.tokens_cached = (run.stats.tokens_cached ?? 0) + (a.tokens_cached ?? 0); if (a.cut) run.stats.cut_off = (run.stats.cut_off ?? 0) + 1; run.stats.model_seconds += Math.round((clock() - from) / 1000)
      try { return parse(a.text) } catch (e) { last = e; run.stats.unreadable++ }
    }
    throw new Error(`the model's answer could not be read (${clip(last.message, 80)})`)
  }

  /** A file is read in parts; opening it again gives the next part. */
  const readTo = {}
  const part = (file) => {
    const all = readFileSync(file.path, "utf8").replace(/^\/\/# source.*$/gm, "").trim()
    const from = readTo[file.name] >= all.length ? 0 : readTo[file.name] ?? 0
    readTo[file.name] = from + 5600
    return `(characters ${from + 1} to ${Math.min(from + 5600, all.length)} of ${all.length}${from + 5600 < all.length ? "; open it again for the rest" : ""})\n${all.slice(from, from + 5600)}`
  }

  const open = (name) => {
    const n = steps.length + 1
    const m = /^(GET|POST|DELETE|PUT|PATCH) (\/\S+)$/.exec(name)
    const op = m && contract.operations[m[2]]?.[m[1].toLowerCase()]
    const file = code.find((f) => f.name === name)
    if (op) steps.push({ n, kind: "contract", what: `read in the contract: ${name}`, raw: JSON.stringify(op) })
    else if (file) steps.push({ n, kind: "code", what: `read the code: ${name}`, raw: part(file) })
    else { steps.push({ n, kind: "note", refused: true, what: `open ${clip(name, 80)}`, raw: "There is no such line in the contract and no such file in the list." }); return }
    event("open", op ? `Reads in the contract: ${op.does || name}` : `Reads the code: ${name}`, { step: n, detail: name })
  }

  const call = async (c) => {
    const n = steps.length + 1
    const method = String(c?.method ?? "GET").toUpperCase(), path = String(c?.path ?? ""), as = String(c?.as ?? "")
    const what = `as ${as}: ${method} ${path}${c?.query && Object.keys(c.query).length ? ` query ${JSON.stringify(c.query)}` : ""}${c?.body ? ` body ${clip(JSON.stringify(c.body), 700)}` : ""}`
    const why = !logins[as] ? `There is no login "${clip(as, 40)}".` : refuse(contract, { method, path, query: c?.query, body: c?.body }, own)
    if (why) { steps.push({ n, kind: "note", refused: true, what, raw: `Not sent. ${why}` }); event("held", why, { step: n, detail: `${method} ${path}` }); return }
    const op = operationOf(contract, method, path)
    run.stats.calls++
    try {
      const url = new URL(api + path)
      for (const [k, v] of Object.entries(c.query ?? {})) for (const x of Array.isArray(v) ? v : [v]) url.searchParams.append(Array.isArray(v) && contract.arrays !== "repeat" ? `${k}[]` : k, typeof x === "object" ? JSON.stringify(x) : String(x))
      const r = await fetchFn(url, { method, headers: { "content-type": op.form ? "application/x-www-form-urlencoded" : "application/json", accept: "application/json", ...(await logins[as].headers()) }, body: method === "GET" || (method === "DELETE" && !op.body) ? undefined : op.form ? new URLSearchParams(c.body ?? {}).toString() : JSON.stringify(c.body ?? {}), signal: AbortSignal.timeout(20000) })
      // Some systems answer a refusal, or a link they made, in plain words.
      const text = r.text ? await r.text() : JSON.stringify(await r.json())
      let json; try { json = JSON.parse(text) } catch { json = text ? { message: clip(text.split(/\n\s*at /)[0], 300) } : null }
      if (r.ok && method !== "GET") for (const id of madeBy(contract, { method, path }, json, began - 5000)) { own.add(id); makers.set(id, as) }
      if (read && json) json = read(json, r.ok)
      steps.push({ n, kind: "call", what, status: r.status, raw: `answer ${r.status}: ${JSON.stringify(short(json))}` })
      event("call", `${logins[as].label ?? as}: ${op.does || `${method} ${path}`}`, { step: n, status: r.status, ok: r.ok, detail: `${method} ${path}`, ...(r.ok ? {} : { answer: clip(json?.message ?? "", 200) }) })
    } catch (error) {
      steps.push({ n, kind: "note", refused: true, what, raw: `No answer: ${clip(error.message, 100)}` })
      event("held", "The system did not answer in time.", { step: n, detail: `${method} ${path}` })
    }
  }

  /** Takes away what this run made, the newest first. What the system does not let go stays, and that is said. */
  const clean = async () => {
    if (!tidy || !makers.size) return
    let gone = 0
    for (const [id, as] of [...makers].reverse()) {
      const cut = id.indexOf(" "), group = id.slice(0, cut), number = id.slice(cut + 1)
      const template = Object.keys(contract.operations).find((p) => contract.operations[p].delete && new RegExp(`(^|/)${group}/\\{[^}/]+\\}$`).test(p))
      if (!template) continue
      const path = template.replace(/\{[^}]+\}$/, number)
      if (refuse(contract, { method: "DELETE", path }, own)) continue
      try { if ((await fetchFn(new URL(api + path), { method: "DELETE", headers: { accept: "application/json", ...(await logins[as].headers()) }, signal: AbortSignal.timeout(20000) })).ok) gone++ } catch { /* it stays, and is counted as staying */ }
    }
    const left = makers.size - gone
    event("tidy", `Cleaned up: ${gone} of the ${makers.size} test ${makers.size === 1 ? "item" : "items"} I made ${gone === 1 ? "is" : "are"} removed.${left ? ` ${left} ${left === 1 ? "stays" : "stay"}: I could not remove ${left === 1 ? "it" : "them"}.` : ""}`)
  }

  const report = async (f) => {
    const { finding, cited, why } = checkFinding(f, steps, run.findings, contract)
    if (!finding) { run.stats.sent_back++; turned.push({ title: clip(f?.title, 60), why }); event("back", `${typeof f?.title === "string" && f.title.trim() ? `"${clip(f.title, 60)}"` : "A finding"} was sent back: ${why}`); return }
    let shown = null
    if (judge) {
      try { shown = await judge({ state: { finding: { tried: finding.tried, happened: finding.happened }, evidence: cited.map((s) => ({ step: s.what, result: s.raw.slice(0, Math.floor(7000 / cited.length)) })) }, question: SHOWN }) } catch { shown = null }
      if (shown !== null && shown <= 0.3) { run.stats.sent_back++; turned.push({ title: finding.title, why: "The steps it points at do not show it." }); event("back", `"${finding.title}" was sent back: TypeSafe says the steps do not show it.`); return }
    }
    run.findings.push({ id: `f${run.findings.length + 1}`, ...finding, shown: shown === null ? null : Math.round(shown * 100) / 100, at: Math.round((before + clock() - began) / 1000), steps: cited.map((s) => ({ n: s.n, what: clip(s.what, 300), result: clip(s.raw, 500) })) })
    event("finding", `${finding.title}. ${finding.question}`, { finding: run.findings.at(-1).id })
  }

  /** Everything so far, the newest in full and the older ones shorter, within what the model may be sent. */
  const memory = (room) => {
    const out = []
    let left = room
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i], age = steps.length - 1 - i
      const text = `[${s.n}] ${clip(s.what, age < 8 ? 500 : 200)}\n    ${s.kind === "code" ? s.raw.slice(0, age < 3 ? 6000 : 150) : clip(s.raw, age < 4 ? 1500 : age < 10 ? 700 : 180)}`
      if (text.length > left) { out.unshift(`(steps 1 to ${s.n} are left out here)`); break }
      out.unshift(text); left -= text.length
    }
    return out.join("\n")
  }

  try {
    event("say", `I start with ${service.name}. All I know is what its team says about it: ${service.about}`)
    const g = groups(contract)
    const first = await model(PICK, JSON.stringify({ service, parts: g }))
    const picked = (Array.isArray(first.parts) ? first.parts : []).filter((p) => g[p]).slice(0, 9)
    if (!picked.length) throw new Error("it found no part of the contract for this service")
    code = filesFor(code, picked)
    run.parts = picked; run.files = code.length
    if (first.say) event("say", first.say)
    event("open", `Found ${picked.reduce((n, p) => n + g[p], 0)} operations in the contract and ${code.length} code files for this service.`)
    const who = Object.entries(logins).map(([name, l]) => `- "${name}": ${l.about}`).join("\n")
    const operations = operationsIn(contract, picked, 6500)
    const files = code.map((f) => f.name).join("\n").slice(0, 1800)
    // The same in every round, so the model is given it apart: what it has read once costs a twentieth the next time.
    const fixed = [`Service: ${service.name}. ${service.about}`, ...(contract.notes ? [`What any caller must know: ${contract.notes}`] : []), `Logins you may use:\n${who}`, `The contract of this service:\n${operations}`, `Code files you may open:\n${files || "(none)"}`].join("\n\n")
    let lost = 0, repair = false
    for (let round = 1; round <= rounds || repair; round++) {
      const spent = (clock() - began) / 60000
      const last = round >= rounds || spent > minutes
      const head = [
        `Reported so far (${run.findings.length}): ${run.findings.map((f) => `${f.title}: ${clip(f.question, 90)}`).join(" | ") || "nothing"}`,
        ...(turned.length ? [`Sent back, repair it or leave it: ${turned.slice(-3).map((t) => `${t.title}: ${t.why}`).join(" | ")}`] : []),
        last ? (repair ? "Your last round is over. Only repair what was sent back, with the steps you have, or leave it." : "This is your last round: no more calls. Report what you have shown.") : `Round ${round} of ${rounds}.`,
      ].join("\n\n")
      let next
      try { next = await model(SYSTEM, `${head}\n\nWhat you did so far:\n${memory(19000 - fixed.length - head.length) || "nothing yet"}`, fixed); lost = 0 } catch (error) {
        // One answer that cannot be read costs a round, not the run.
        if (repair) break
        if (!/could not be read/.test(error.message) || ++lost > 2 || last) throw error
        run.stats.rounds = round
        continue
      }
      if (typeof next.say === "string" && next.say.trim()) event("say", next.say)
      const earlier = turned.length
      for (const f of (Array.isArray(next.findings) ? next.findings : []).slice(0, 4)) if (run.findings.length - had < MOST_FINDINGS) await report(f)
      run.stats.rounds = round
      // What was sent back in the last round gets one chance to be repaired: it was found, and only said wrongly.
      if (last && !repair && turned.length > earlier && run.findings.length - had < MOST_FINDINGS) { repair = true; continue }
      if (last || run.findings.length - had >= MOST_FINDINGS || (next.done === true && turned.length === earlier)) break
      for (const name of (Array.isArray(next.open) ? next.open : []).slice(0, 2)) open(String(name))
      for (const c of (Array.isArray(next.calls) ? next.calls : []).slice(0, PER_ROUND)) await call(c)
    }
    await clean()
    run.state = "done"
    event("end", run.findings.length ? `Ready: ${run.findings.length} ${run.findings.length === 1 ? "finding" : "findings"}.` : "Ready. I found nothing that needs a decision.")
  } catch (error) {
    await clean()
    run.state = "stopped"
    event("end", `Stopped: ${clip(error.message, 160)}.${run.findings.length ? ` The ${run.findings.length} findings so far stay.` : ""}`)
  }
  run.stats.seconds = Math.round((before + clock() - began) / 1000)
  changed()
  return run
}

const LEDE = "Pick a service of Harbour. The explorer has seen nothing of it before. It reads the contract and the code, tries things on this copy of the shop, and says what it finds. Harbour is a made-up retailer on real software."
/** The page on which people watch it work. `lede`: what is looked at here, as HTML. */
export const explorePage = ({ nonce = "", lede = LEDE } = {}) => readFileSync(new URL("./service-explorer-page.html", import.meta.url), "utf8").replace("__NONCE__", () => nonce).replace("__LEDE__", () => lede)

// ---- The runs of this server -------------------------------------------------------------------

export function makeExplorations({ file, services, start, perDay = 20, keep = 40, now = () => new Date(), id = () => randomBytes(6).toString("hex") }) {
  let runs = []
  if (file && existsSync(file)) { try { runs = JSON.parse(readFileSync(file, "utf8")).runs ?? [] } catch { runs = [] } }
  const save = () => { if (file) writeFileSync(file, JSON.stringify({ runs })) }
  // A run does not outlive the server that did it.
  for (const r of runs) if (r.state === "running") { r.state = "stopped"; r.events.push({ at: r.events.at(-1)?.at ?? 0, kind: "end", text: "Stopped: the server started again." }) }
  const brief = (r) => ({ id: r.id, service: r.service, model: r.model, looks: r.looks ?? 1, started_at: r.started_at, state: r.state, findings: r.findings.length, stats: r.stats })
  return {
    services: () => services.map(({ id, name, about }) => ({ id, name, about })),
    list: () => runs.map(brief).reverse(),
    get: (rid, from = 0) => { const r = runs.find((x) => x.id === rid); return r ? { ...r, events: r.events.slice(from), next: r.events.length } : null },
    /** The last run of a service that is worth showing again: it ended well and found enough to decide on. One by the larger model goes first. */
    earlier: (service, least = 3) => { const good = runs.filter((r) => r.service === service && r.state === "done" && r.findings.length >= least); return good.filter((r) => r.model === "large").at(-1) ?? good.at(-1) ?? null },
    /**
     * Starts one run. The run goes on by itself, and is watched with get().
     * `by`: the person who started it, for the log of acts; not kept with the run.
     * `looks`: how often it looks. Three looks by the smaller model find much of what one by the larger finds, at a small part of the price.
     */
    begin({ service, model = "small", looks = 1, by = null } = {}) {
      const s = services.find((x) => x.id === service)
      if (!s) return [400, { error: "Pick one of the services." }]
      if (!["small", "large"].includes(model)) return [400, { error: "Pick one of the models." }]
      if (![1, LOOKS].includes(looks) || (looks > 1 && model !== "small")) return [400, { error: `It looks once, or ${LOOKS} times with the smaller model.` }]
      const going = runs.find((r) => r.state === "running")
      if (going) return [409, { error: "The explorer is already at work. Watch that run, and start yours when it is done.", id: going.id }]
      // A run that stopped before it asked the model anything has cost nothing.
      const day = now().toISOString().slice(0, 10)
      if (runs.filter((r) => r.started_at.startsWith(day) && (r.state !== "stopped" || r.stats.model_calls || r.findings.length)).reduce((n, r) => n + (r.looks ?? 1), 0) + looks > perDay) return [429, { error: `The explorer looks at most ${perDay} times a day, and this would be more.` }]
      const run = { id: id(), service: s.id, name: s.name, model, looks, prompt: PROMPT_VERSION, started_at: now().toISOString(), state: "running", events: [], findings: [], stats: { model: null, rounds: 0, model_calls: 0, tokens_in: 0, tokens_out: 0, model_seconds: 0, unreadable: 0, calls: 0, sent_back: 0, seconds: 0 } }
      runs.push(run); runs = runs.slice(-keep); save()
      run_(run, s, by)
      return [200, { id: run.id }]
    },
  }
  function run_(run, s, by) {
    const look = async () => {
      for (let i = 1; i <= run.looks; i++) {
        if (i > 1) { run.state = "running"; run.events.push({ at: run.stats.seconds, kind: "say", text: `Look ${i} of ${run.looks}: I start afresh, and look for what I have not found yet.` }) }
        await start({ run, service: { name: s.name, about: s.about }, by, changed: () => {} })
        if (run.state !== "done") break
      }
    }
    look()
      .catch((error) => { run.state = "stopped"; run.events.push({ at: 0, kind: "end", text: `Stopped: ${clip(error.message, 160)}` }) })
      .finally(save)
  }
}
