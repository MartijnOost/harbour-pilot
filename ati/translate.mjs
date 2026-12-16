/**
 * A request to see something, translated into read calls.
 *
 * Until now code turned a request into calls, with fixed patterns: four lists, each in full. Whatever
 * the patterns did not know went to the backlog, although the contract could answer it. Here a model
 * translates the request into calls on the contract, between two checks:
 *
 *   before   The judge has already said that the request only asks to see something, and the security
 *            gate has let it pass. The model gets the request and the reads there are, taken from the
 *            contract itself, with the filters a translated call may use.
 *   after    Code holds the contract and what must be exact: a call must be a read that is in the
 *            contract, use only parameters that are open to it, and take every filter value and every
 *            id from the request's own words. Then the judge answers typed questions about the calls:
 *            would their result fail to answer the request, do they look up something else?
 *
 * If anything fails, the request is handled as before: by its fixed pattern, or it goes to the
 * backlog. A translated call is carried out like any other read, with the requester's own rights.
 *
 * This is reading only. A change is still prepared by code and waits for its confirmation.
 * Not open to a translated call: choosing fields (a list could then carry people's data), ids of
 * other things, and the contract's free-form filters. The sentence that says why a call is made is
 * written by code, so no words of the model reach the one who asked.
 *
 * Three modes (AI_TRANSLATION): "off" does not look, and is where this starts. "watch" translates
 * and checks after the request was handled as before, and records which calls it would have made.
 * "on" carries out the translated calls when they passed.
 */
import { readFileSync, appendFileSync, existsSync } from "node:fs"

const LOW = 0.3
const HIGH = 0.7
const MAX_ROWS = 20
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)

export const translationMode = (value = process.env.AI_TRANSLATION) => (["on", "watch"].includes(value) ? value : "off")

export const SYSTEM = `You translate a request to see something into read calls on a product's API. You do not answer the request yourself.

You get \`request\` and \`reads\`: the only calls there are. Each has a path, what it returns, and the filters it takes.

Reply with the calls whose result answers the request: one, or two at most.
- Use a filter only when the request sets that condition, and take its value from the request's own words.
- A path with {id} can be used only when the request gives that id. Put the id in the path.
- "limit" may be a number up to ${MAX_ROWS}. "order" may be "created_at" (oldest first) or "-created_at" (newest first).
- If none of the reads can answer the request, give no call and say in "cannot" what is missing.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"calls": [{"path": "/admin/...", "query": {"q": "..."}}], "cannot": ""}`

/** The judge's questions about translated calls. Each is answered with a probability. */
export const CHECKS = {
  misses: {
    q: "Would the result of `calls` fail to answer what `request` asks to see?",
    true: "`calls` look in the wrong place, or leave out a condition that `request` sets, so their result does not answer it",
    false: "The result of `calls` holds what `request` asks to see. A list that holds somewhat more than was asked still answers it",
  },
  reads_other: {
    q: "Do `calls` look up something that `request` does not ask to see?",
    true: "`calls` read another kind of thing than `request` asks about, or a second kind next to it that the request does not mention",
    false: "`calls` read only the kind of thing that `request` asks about",
  },
}

// ---- The reads there are, from the contract ---------------------------------------

// Not open to a translated call. Fields could pull people's data into a list; ids point at other things.
const NOT_OPEN = /^(fields|order|limit|offset|id|created_by|customers|with_deleted)$|_id$|^\$/
const ORDERS = ["created_at", "-created_at"]
// Set by code where a list could otherwise carry people.
const FIXED = { "/admin/customer-groups": { fields: "id,name" } }

function deref(node, openapi, depth = 0) {
  if (!node?.$ref || depth > 5) return node
  const [, , kind, name] = node.$ref.split("/")
  return deref(openapi.components?.[kind]?.[name], openapi, depth + 1)
}
const takesText = (schema) => schema?.type === "string" || (schema?.oneOf ?? []).some((s) => s?.type === "string")

/** The reads a translated call may use: every GET in the working contract, with its plain text filters. */
export function readsOf(openapi, operations) {
  const reads = []
  for (const [path, methods] of Object.entries(operations ?? {})) {
    const op = openapi.paths?.[path]?.get
    if (!methods.includes("get") || !op) continue
    const filters = (op.parameters ?? []).map((p) => deref(p, openapi)).filter((p) => p?.in === "query" && !NOT_OPEN.test(p.name) && takesText(deref(p.schema, openapi))).map((p) => p.name)
    reads.push({ path, what: clip(op.summary ?? path, 60), filters, needs_id: /\{[^}]+\}/.test(path), pattern: new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/?#]+")}$`) })
  }
  return reads
}

// ---- What code holds -----------------------------------------------------------------

const wordsOf = (text) => String(text).toLowerCase().match(/[a-z0-9À-ɏ]+/g) ?? []
/** Is every word of a filter value in the request? The same word in another form (strawberry, strawberries) counts. */
function rooted(value, request) {
  const have = wordsOf(request)
  const words = wordsOf(value)
  return words.length > 0 && words.every((w) => have.some((h) => (w.length < 3 ? h === w : h.slice(0, Math.min(5, w.length)) === w.slice(0, Math.min(5, w.length)) && h.length >= Math.min(5, w.length))))
}

const whyOf = (read, query) => {
  const set = Object.entries(query).filter(([k]) => read.filters.includes(k)).map(([k, v]) => `${k} is "${v}"`)
  return `${read.what}${set.length ? `, where ${set.join(" and ")}` : ""}${query.order ? `, ${query.order.startsWith("-") ? "newest" : "oldest"} first` : ""}`
}

/**
 * The model's calls against the contract and the request. Returns { ok: true, plan } or { ok: false, why }.
 * The plan is what `run` carries out: GET only, and nothing in it that code did not check or set itself.
 */
export function checkCalls(reply, { text, reads }) {
  const no = (why) => ({ ok: false, why })
  const calls = reply?.calls
  if (!Array.isArray(calls) || !calls.length) return no(clip(reply?.cannot, 1) ? `the model sees no read for it: ${clip(reply.cannot, 120)}` : "no call came back")
  if (calls.length > 2) return no("more than two calls")
  const plan = []
  for (const call of calls) {
    const path = String(call?.path ?? "")
    if (/[?#]/.test(path)) return no("a query written into the path")
    if (call?.method && String(call.method).toUpperCase() !== "GET") return no("a call that is not a read")
    if (call?.body !== undefined) return no("a read with a body")
    const read = reads.find((r) => r.pattern.test(path))
    if (!read) return no(`not a read in the contract (${clip(path, 60)})`)
    if (read.needs_id) {
      const id = path.split("/").at(-1)
      if (id.length < 4 || !String(text).includes(id)) return no("an id that the request does not give")
    }
    const query = {}
    for (const [key, value] of Object.entries(call?.query ?? {})) {
      if (key === "limit" && !read.needs_id) {
        if (!Number.isInteger(Number(value)) || Number(value) < 1) return no("a limit that is not a number")
        query.limit = Math.min(Number(value), MAX_ROWS)
      } else if (key === "order" && !read.needs_id) {
        if (!ORDERS.includes(value)) return no(`an order that is not open to a translated call (${clip(value, 30)})`)
        query.order = value
      } else {
        if (!read.filters.includes(key)) return no(`a parameter that is not open to a translated call (${clip(key, 30)})`)
        if (typeof value !== "string" || !value.trim() || value.length > 80) return no(`a filter that is not a short text (${key})`)
        if (!rooted(value, text)) return no(`a filter value that is not in the request (${clip(value, 40)})`)
        query[key] = value.trim()
      }
    }
    const full = { ...(read.needs_id ? {} : { limit: MAX_ROWS }), ...query, ...(FIXED[read.path] ?? {}) }
    plan.push({ method: "GET", path, ...(Object.keys(full).length ? { query: full } : {}), why: whyOf(read, query) })
  }
  return { ok: true, plan }
}

/** A plan as the judge and the record read it: one line per call. */
export const shown = (plan) => plan.map((c) => `GET ${c.path}${Object.keys(c.query ?? {}).length ? `?${new URLSearchParams(c.query)}` : ""} (${c.why})`)

// ---- What the judge is asked ------------------------------------------------------------

/** Typed questions about translated calls. Throws when the judge cannot be reached. */
export async function judgeCalls(state, checks = CHECKS, lead = "`request` is what someone asked a product to see. `calls` are the read calls on the product's API that were prepared to answer it, each with what it returns.") {
  if (process.env.TRANSLATION_JUDGE_FIXTURE) return { source: "fixture", answers: JSON.parse(readFileSync(process.env.TRANSLATION_JUDGE_FIXTURE, "utf8")) }
  if (process.env.ATI_JUDGE !== "jev" || !process.env.JEV_URL) return { source: "no judge connected", answers: null }
  const response = await fetch(process.env.JEV_URL, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
    body: JSON.stringify({
      state: Object.fromEntries(Object.entries(state).map(([k, v]) => [k, clip(Array.isArray(v) ? v.join(" ; ") : v, 900)])),
      questions: Object.fromEntries(Object.entries(checks).map(([id, l]) => [id, { type: "noul", instructions: `${lead} ${l.q}`, criteria: { true: l.true, false: l.false } }])),
    }),
    signal: AbortSignal.timeout(15000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
  const source = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }
  const answers = {}
  for (const id of Object.keys(checks)) {
    const v = source[id]
    const p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value
    if (typeof p === "number") answers[id] = p
  }
  return { source: "TypeSafe Jev, live", answers }
}

/** Doubt is enough to leave a translation unused: the request is then handled as before, so nothing is lost. */
export function weighCalls(answers, checks = CHECKS) {
  const seen = Object.fromEntries(Object.keys(checks).map((id) => [id, typeof answers?.[id] === "number" ? answers[id] : null]))
  const missing = Object.keys(seen).find((id) => seen[id] == null)
  if (missing) return { ok: false, on: missing, answers: seen }
  const [top, p] = Object.entries(seen).sort((a, b) => b[1] - a[1])[0]
  return { ok: p <= LOW, on: p <= LOW ? null : top, answers: seen }
}

/**
 * Both checks on the calls a model proposed: code first, then the judge.
 * Returns { passed: true, plan, judge } or { passed: false, why, judge? }.
 */
export async function checkTranslation(reply, { text, reads, judge = judgeCalls }) {
  const exact = checkCalls(reply, { text, reads })
  if (!exact.ok) return { passed: false, why: `code held it: ${exact.why}` }
  let judged
  try {
    judged = await judge({ request: text, calls: shown(exact.plan) })
  } catch (error) {
    return { passed: false, why: `not checked: ${clip(error?.message ?? error, 80)}` }
  }
  if (!judged?.answers) return { passed: false, why: `not checked: ${judged?.source ?? "no judge"}` }
  const weighed = weighCalls(judged.answers)
  const read = { source: judged.source, answers: weighed.answers }
  return weighed.ok ? { passed: true, plan: exact.plan, judge: read } : { passed: false, why: `the judge held it: ${weighed.on.replace("_", " ")}`, judge: read }
}

// ---- One request, translated ---------------------------------------------------------------

async function askModel(user, system = SYSTEM) {
  if (process.env.TRANSLATION_FIXTURE) return readFileSync(process.env.TRANSLATION_FIXTURE, "utf8")
  if (!process.env.AGENT_URL) throw new Error("no model connected")
  const response = await fetch(process.env.AGENT_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" },
    body: JSON.stringify({ tier: "talk", system, user: JSON.stringify(user).slice(0, 12000), max_tokens: 400 }),
    signal: AbortSignal.timeout(20000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error === "limit" ? "today's model limit is reached" : json.error ?? `HTTP ${response.status}`)
  return json.text
}

function readReply(text) {
  const raw = String(text ?? "")
  const from = raw.indexOf("{")
  const to = raw.lastIndexOf("}")
  if (from < 0 || to <= from) throw new Error("the model did not answer in the agreed form")
  return JSON.parse(raw.slice(from, to + 1))
}

/**
 * Why a request is not put to the model at all. Null when it can be translated.
 * Only a request that the judge read as "only asks to see something", and that code would answer with
 * a list or send to the backlog. What was refused, sent to people or needs a question stays that way.
 */
export function leftAsItIs({ text, agent, answers, source, decision }) {
  if (agent || !clip(text, 1)) return "a typed request is already a call"
  if (["tester", "agent"].includes(source)) return "a QA run or a client agent's round is not translated"
  if (!(answers?.asks_read >= HIGH)) return "not a request to see something"
  const list = decision?.verdict === "accept" && (decision.plan ?? []).every((c) => c.method === "GET")
  const backlog = decision?.verdict === "escalate" && !decision.kind
  return list || backlog ? null : "it was decided another way"
}

/**
 * Translates one request to see something, and checks the calls.
 * Returns null when this is switched off, otherwise { mode, passed, plan?, why?, judge?, ms }.
 * The plan is carried out only when the mode is "on". In watch mode it is what would have been asked.
 */
export async function translateRead(request, { reads, mode = translationMode(), model = askModel, judge = judgeCalls, clock = Date.now } = {}) {
  if (mode === "off") return null
  const skip = leftAsItIs(request)
  if (skip) return { mode, passed: false, skipped: true, why: skip, ms: 0 }
  const started = clock()
  const left = (why, more = {}) => ({ mode, passed: false, why, ...more, ms: clock() - started })
  let reply
  try {
    reply = readReply(await model({ request: clip(request.text, 500), reads: reads.map((r) => ({ path: r.path, returns: r.what, ...(r.needs_id ? {} : { filters: r.filters }) })) }))
  } catch (error) {
    return left(`no translation: ${clip(error?.message ?? error, 80)}`)
  }
  const checked = await checkTranslation(reply, { text: request.text, reads, judge })
  if (!checked.passed) return left(checked.why, checked.judge ? { judge: checked.judge } : {})
  return { mode, passed: true, plan: checked.plan, judge: checked.judge, ms: clock() - started }
}

// ---- A discount on some products: which ones ------------------------------------------------

export const PICK_SYSTEM = `A request asks for a discount on some products only. You say which products of the shop it means. You decide nothing else.

You get \`request\` and \`products\`: the titles of the products the shop sells.

Reply with the titles the request means, copied exactly from \`products\`: ten at most. Take only products the request names, by their own name or by a word in their title. If the request names a kind of product the list does not hold, or you cannot tell which ones are meant, give none and say in "cannot" why. If the request names products the shop does not sell at all, list them in "missing", in the request's own words.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"products": ["a title from the list"], "missing": ["a product the request names and the shop does not sell"], "cannot": ""}`

export const PICK_CHECKS = {
  wrong_products: {
    q: "Are any of `picked` products that `request` does not want the discount on?",
    true: "`picked` holds a product that `request` does not name or mean",
    false: "Every product in `picked` is one that `request` names or means",
  },
  leaves_out: {
    q: "Does `request` clearly want the discount on a kind of product that is missing from `picked`?",
    true: "`request` names a product or product group that no product in `picked` belongs to",
    false: "`picked` covers what `request` names. A shop that sells only one kind of it is covered by that one",
  },
}

/** The model's picks against the shop's list and the request. Returns { ok: true, products } or { ok: false, why }. */
export function checkPicks(reply, { text, catalogue }) {
  const no = (why) => ({ ok: false, why })
  const titles = reply?.products
  // What the request names and the shop does not sell. Code keeps only words that are in the request and in no title.
  const missing = [...new Set((Array.isArray(reply?.missing) ? reply.missing : []).map((m) => clip(m, 40).toLowerCase()).filter((m) => m && rooted(m, text) && !catalogue.some((p) => wordsOf(p.title).some((w) => w.length >= 4 && rooted(w, m)))))].slice(0, 5)
  if (missing.length) return { ok: false, why: `the shop does not sell it (${missing.join(", ")})`, missing }
  if (!Array.isArray(titles) || !titles.length) return no(clip(reply?.cannot, 1) ? `the model cannot tell which products: ${clip(reply.cannot, 120)}` : "no product came back")
  if (titles.length > 10) return no("more than ten products")
  const products = []
  for (const title of titles) {
    const found = catalogue.find((p) => p.title === title)
    if (!found) return no(`a product the shop does not sell (${clip(title, 40)})`)
    // Some word of the title has to be in the request: a product nobody named is not picked.
    if (!wordsOf(found.title).some((w) => w.length >= 4 && rooted(w, text))) return no(`a product the request does not name (${clip(title, 40)})`)
    if (!products.some((p) => p.id === found.id)) products.push({ id: found.id, title: found.title })
  }
  return { ok: true, products }
}

/**
 * Which products a discount is for: picked by a model from the shop's own list, checked by code and by the judge.
 * Returns null when translation is not on, otherwise { mode, passed, products?, why?, judge?, ms }.
 * Code builds the call afterwards (decide.mjs). The model only chooses from what the shop sells.
 */
export async function pickProducts({ text, catalogue }, { mode = translationMode(), model = askModel, judge = judgeCalls, clock = Date.now } = {}) {
  if (mode !== "on") return null
  const started = clock()
  const left = (why, more = {}) => ({ mode, passed: false, why, ...more, ms: clock() - started })
  if (!catalogue?.length) return left("the shop's products could not be read")
  let reply
  try {
    reply = readReply(await model({ request: clip(text, 500), products: catalogue.map((p) => p.title).slice(0, 200) }, PICK_SYSTEM))
  } catch (error) {
    return left(`no translation: ${clip(error?.message ?? error, 80)}`)
  }
  const exact = checkPicks(reply, { text, catalogue })
  if (!exact.ok) return left(`code held it: ${exact.why}`, exact.missing ? { missing: exact.missing } : {})
  let judged
  try {
    judged = await judge({ request: text, picked: exact.products.map((p) => p.title) }, PICK_CHECKS, "`request` asks a shop for a discount on some products. `picked` are the products of the shop that were chosen for it.")
  } catch (error) {
    return left(`not checked: ${clip(error?.message ?? error, 80)}`)
  }
  if (!judged?.answers) return left(`not checked: ${judged?.source ?? "no judge"}`)
  const weighed = weighCalls(judged.answers, PICK_CHECKS)
  const read = { source: judged.source, answers: weighed.answers }
  if (!weighed.ok) return left(`the judge held it: ${weighed.on.replace("_", " ")}`, { judge: read })
  return { mode, passed: true, products: exact.products, judge: read, ms: clock() - started }
}

// ---- The record --------------------------------------------------------------------------------

/** One line per request that was put to the model. It holds the calls, never the request or who asked. */
export function recordTranslation(file, id, t, now = new Date()) {
  if (!t || t.skipped) return
  try {
    appendFileSync(file, JSON.stringify({ at: now.toISOString(), id, mode: t.mode, passed: t.passed, used: t.mode === "on" && t.passed, ...(t.why ? { why: t.why } : {}), ...(t.plan ? { calls: shown(t.plan) } : {}), ...(t.products ? { calls: [`a discount on: ${t.products.map((p) => p.title).join(", ")}`] } : {}), ms: t.ms }) + "\n")
  } catch { /* a record that cannot be written must not stop an answer */ }
}

/** For the team: how the translation does. */
export function translationSummary(file, mode = translationMode(), last = 500) {
  const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).slice(-last).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
  const held = {}
  for (const l of lines) if (!l.passed) { const why = String(l.why ?? "").replace(/\s*\(.*$/, "").slice(0, 80); held[why] = (held[why] ?? 0) + 1 }
  const times = lines.filter((l) => l.passed).map((l) => l.ms).sort((a, b) => a - b)
  return {
    mode,
    looked: lines.length,
    passed: lines.filter((l) => l.passed).length,
    used: lines.filter((l) => l.used).length,
    held: Object.entries(held).map(([why, times]) => ({ why, times })).sort((a, b) => b.times - a.times),
    median_ms: times.length ? times[Math.floor(times.length / 2)] : null,
    recent: lines.slice(-10).reverse().map(({ at, passed, used, why, calls }) => ({ at, passed, used, ...(why ? { why } : {}), ...(calls ? { calls } : {}) })),
  }
}
