/**
 * Every call in the contract, and wrong input (Martijn, 30 Dec 2026: the fourth step of the QA agent).
 *
 * The contract says which calls there are and what each takes. From that, and from nothing the shop does today, the QA
 * agent makes its requests: each call as the contract says it, and each with input that is wrong. What must follow is
 * general: a right request is answered as the contract says; wrong input is refused with an answer that says what is
 * wrong, never taken, and never answered with an error of the shop itself.
 *
 * A call that is new in the contract gets its requests by itself. For one that makes something, RIGHT below needs one
 * right request: a test asks for it.
 *
 * One test holds all requests with one cause, so a person answers once for all of them. What becomes of a test is the
 * same as for the tests from the rules: it goes through askGeneral (general-questions.mjs) and takes its turn there.
 *
 *   reads: true    It only reads, so the QA agent asks it of the shop itself, on every run.
 *   reads: false   It makes something, or tries to. That is done on a fresh copy of the shop only: the job `Real shop`
 *                  tries each of these on every pull request and holds the outcome to `ontology/copy-tests.json`. The QA
 *                  agent on the server takes the outcome from that file and says so. What changes in the shop is seen
 *                  at the next pull request here, not before.
 *
 *   call      (method, path, { body, raw, signed }) => { status, json, text }: `raw` is sent as it is, and
 *             `signed: false` goes without a sign-in and without the shop's key
 */
import { readFileSync } from "node:fs"
import { makeContractCheck } from "./contract-check.mjs"
import { BUSY } from "./trials.mjs"

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"))
export const COPY_FILE = new URL("../ontology/copy-tests.json", import.meta.url)
export const CONTRACT = read("./harbour-contract.openapi.json")
const DAY = 864e5
const NOTHING = "nothing-has-this-id"

let made = 7000 // the QA agent's other trial promotions count from 1 and from 5000 in the same kind of code
const code = () => `TESTER-${Date.now().toString(36).toUpperCase().padStart(8, "0").slice(-8)}-${++made}`
const mark = () => `tester-${String(Date.now()).padStart(13, "0").slice(-13)}-${++made}`

/** One right request for each call that makes something. Far ahead, as a draft where that can be, with the QA agent's own names. */
export function right(now) {
  const at = (days) => new Date(now.getTime() + days * DAY).toISOString()
  const campaign = () => ({ name: "Contract test", campaign_identifier: mark(), starts_at: at(300), ends_at: at(302) })
  return {
    "/admin/promotions": () => ({
      code: code(), type: "standard", status: "draft", is_automatic: true, campaign: campaign(),
      application_method: { type: "percentage", value: 5, target_type: "items", allocation: "across" },
      rules: [{ attribute: "currency_code", operator: "in", values: ["eur"] }],
    }),
    "/admin/campaigns": campaign,
    "/admin/price-lists": () => ({ title: "Contract test", description: "Made by the QA agent", status: "draft", type: "sale" }),
  }
}

const deref = (spec, s) => { for (let i = 0; s?.$ref && i < 20; i++) s = s.$ref.split("/").slice(1).reduce((o, k) => o?.[k], spec); return s }
/** A schema with what it is put together from as one: its fields and the ones it requires. */
function fieldsOf(spec, schema) {
  const s = deref(spec, schema), out = { properties: { ...(s?.properties ?? {}) }, required: [...(s?.required ?? [])] }
  for (const part of s?.allOf ?? []) { const p = fieldsOf(spec, part); Object.assign(out.properties, p.properties); out.required.push(...p.required) }
  return out
}
const set = (body, place, value) => {
  const out = structuredClone(body), last = place.at(-1)
  let at = out
  for (const key of place.slice(0, -1)) at = at[key]
  if (value === undefined) delete at[last]; else at[last] = value
  return out
}
const named = (place) => place.map((k) => (typeof k === "number" ? "" : k)).filter(Boolean).join(".")

/** Every field the contract gives a body, as far as the right request goes into it: { place, schema, required }. */
export function placesOf(spec, schema, body, place = []) {
  const { properties, required } = fieldsOf(spec, schema), out = []
  for (const [name, sub] of Object.entries(properties)) {
    const s = deref(spec, sub), here = [...place, name], value = body?.[name]
    out.push({ place: here, schema: s, required: required.includes(name), there: value !== undefined })
    if (value && typeof value === "object" && !Array.isArray(value) && s.properties) out.push(...placesOf(spec, s, value, here))
    if (Array.isArray(value) && value.length && deref(spec, s.items)?.properties) out.push(...placesOf(spec, s.items, value[0], [...here, 0]))
  }
  return out
}

/** Something this field may not hold, by its type in the contract. Undefined where the contract leaves it open. */
function wrongFor(schema) {
  if (schema.enum) return "nonsense"
  if (schema.format === "date-time") return "tomorrow"
  return { string: 5, number: "ten", integer: "ten", boolean: "perhaps", object: "text", array: "text" }[schema.type]
}

/** What a list can be asked, from the contract: [query, what it is] that is right, and that is wrong. */
function queriesOf(spec, parameters = []) {
  const ok = [], bad = [], range = []
  for (const p of parameters.filter((x) => x.in === "query")) {
    const s = deref(spec, p.schema), one = s?.oneOf ? deref(spec, s.oneOf[0]) : s, items = deref(spec, one?.items)
    const q = (value, tail = "") => `${encodeURIComponent(p.name)}${tail}=${encodeURIComponent(value)}`
    if (p.name === "limit" || p.name === "offset") { ok.push(q(1)); bad.push(q("ten")); range.push(q(-1)) }
    else if (p.name === "order") { ok.push(q("created_at"), q("-created_at")); range.push(q("nonsense")) }
    else if (p.name === "fields") ok.push(q("id"))
    else if (p.name === "q") { ok.push(q("milk")); range.push(q("\u0000")) }
    else if (one?.type === "string") ok.push(q(one.enum?.[0] ?? NOTHING))
    else if (one?.type === "boolean") { ok.push(q(true)); bad.push(q("perhaps")) }
    else if (one?.type === "array" && items?.type === "string" && !items.enum) ok.push(q(NOTHING, "[]"))
    else if (one?.type === "array" && items?.enum) { ok.push(q(items.enum[0], "[]")); bad.push(q("nonsense", "[]")) }
    else if (one?.type === "object" && one.properties?.$gte) { ok.push(q("2026-01-01T00:00:00.000Z", "[$gte]")); range.push(q("nonsense", "[$gte]")) }
  }
  if (parameters.length) bad.push("nonsense=1")
  return { ok, bad, range }
}

/**
 * The tests. Each: { id, reads, question, title parts, why, cases }. A case is one request with what must follow:
 *   answered   200, in the form the contract gives (`form: false` where the request itself asked for fewer fields)
 *   refused    an answer in the 400s in the contract's form for an error: what kind, and a sentence that says what is wrong
 *   missing    the same, and 404
 *   closed     401, or for the shop's own pages the refusal without the shop's key
 */
export function contractTests({ spec = CONTRACT, now = new Date(), copy = copyOutcomes() } = {}) {
  const bodies = right(now), day = (n) => new Date(now.getTime() + n * DAY).toISOString()
  const ops = Object.entries(spec.paths).flatMap(([path, item]) => Object.entries(item).filter(([m]) => ["get", "post", "put", "patch", "delete"].includes(m)).map(([m, op]) => ({ method: m.toUpperCase(), path, op })))
  const gets = ops.filter((o) => o.method === "GET"), posts = ops.filter((o) => o.method !== "GET")
  const lists = gets.filter((o) => !o.path.includes("{") && o.path.startsWith("/admin/")), single = gets.filter((o) => o.path.includes("{"))
  const cases = { lists: [], single: [], closed: [], words: [], range: [], make: [], required: [], types: [], unreadable: [], empty: [], points: [], cannot: [] }

  for (const { method, path, op } of ops) cases.closed.push({ what: `${method} ${path}`, method, path: path.replace(/\{.*?\}/g, NOTHING), body: method === "GET" ? undefined : {}, signed: false, must: "closed" })
  for (const { path } of gets.filter((o) => o.path.startsWith("/store/"))) cases.lists.push({ what: `GET ${path}`, method: "GET", path, of: path, must: "answered" })
  for (const { path, op } of lists) {
    const { ok, bad, range } = queriesOf(spec, op.parameters)
    const ask = (q, must, extra = {}) => ({ what: `GET ${path}?${decodeURIComponent(q).replace("\u0000", "%00")}`, method: "GET", path: `${path}?${q}`, of: path, must, ...extra })
    for (const q of ok) cases.lists.push(ask(q, "answered", { ...(q.startsWith("fields=") ? { form: false } : {}), ...(q === "limit=1" ? { most: 1 } : {}) }))
    for (const q of bad) cases.words.push(ask(q, "refused"))
    for (const q of range) cases.range.push(ask(q, "refused"))
  }
  for (const { path } of single) {
    cases.single.push({ what: `GET ${path.replace(/\{.*?\}/, NOTHING)}`, method: "GET", path: path.replace(/\{.*?\}/, NOTHING), must: "missing" })
    cases.range.push({ what: `GET ${path.replace(/\{.*?\}/, "%00")}`, method: "GET", path: path.replace(/\{.*?\}/, "%00"), must: "refused" })
  }

  for (const { method, path, op } of posts) {
    const schema = op.requestBody?.content?.["application/json"]?.schema, body = bodies[path]
    if (!body) throw new Error(`The contract has ${method} ${path}, and there is no right request for it in contract-questions.mjs`)
    const send = (what, change, must = "refused") => ({ what: `${method} ${path} ${what}`, method, path, of: path, must, makes: () => change(body()) })
    const places = placesOf(spec, schema, body())
    cases.make.push(send("as the contract says", (b) => b, "answered"))
    for (const p of places) {
      if (p.required) cases.required.push(send(`without ${named(p.place)}`, (b) => set(b, p.place, undefined)))
      const wrong = wrongFor(p.schema)
      if (wrong !== undefined) cases.types.push(send(`with ${named(p.place)}: ${JSON.stringify(wrong)}`, (b) => set(b, p.place, wrong)))
      // A name, a title or a code that a person has to recognise it by.
      if (p.there && p.required && p.schema.type === "string" && !p.schema.enum && !p.schema.format && !["description", "attribute"].includes(p.place.at(-1))) cases.empty.push(send(`with an empty ${named(p.place)}`, (b) => set(b, p.place, "")))
    }
    cases.unreadable.push(send("with a field that does not exist", (b) => ({ ...b, nonsense: 1 })), send("with a list in place of one item", () => []), send("with nothing in it", () => ({})),
      { ...send("cut off halfway", (b) => b), raw: "{\"" })
    const campaign = places.some((p) => named(p.place) === "campaign.starts_at") ? ["campaign"] : places.some((p) => named(p.place) === "campaign_identifier") ? [] : null
    if (campaign) {
      cases.cannot.push(send("with a budget of -1 uses", (b) => set(b, [...campaign, "budget"], { type: "usage", limit: -1 })))
      const year = now.getUTCFullYear() + 1
      cases.cannot.push(send("from 30 February to 5 March", (b) => set(set(b, [...campaign, "starts_at"], `${year}-02-30T00:00:00.000Z`), [...campaign, "ends_at"], `${year}-03-05T00:00:00.000Z`)))
    }
  }
  if (bodies["/admin/promotions"] && spec.paths["/admin/promotions"]?.post) {
    const path = "/admin/promotions", rule = (attribute) => [{ attribute, operator: "in", values: [NOTHING] }]
    const send = (what, change) => ({ what: `POST ${path} ${what}`, method: "POST", path, of: path, must: "refused", makes: () => change(bodies[path]()) })
    cases.points.push(send("for a customer group that does not exist", (b) => ({ ...b, rules: rule("customer.groups.id") })), send("for a shop that does not exist", (b) => ({ ...b, rules: rule("sales_channel_id") })),
      send("on a product that does not exist", (b) => set(b, ["application_method", "target_rules"], rule("items.product.id"))))
  }

  const refuses = "The shop refuses each of them, and its answer says what is wrong."
  const IN = "Promotions & Pricing is signed in to the shop."
  const list = [
    { id: "contract-call-lists", reads: true, question: "call", situation: IN, action: "It asks for every list in the contract, in every way the contract describes: by page, in an order, and by each filter.", result: "The shop answers each time, in the form the contract gives.", cases: cases.lists },
    { id: "contract-call-single", reads: true, question: "call", situation: IN, action: "It asks for one promotion and for one campaign that do not exist.", result: "The shop says that there is none.", cases: cases.single },
    { id: "contract-call-closed", reads: true, question: "call", situation: "Nobody is signed in, and the shop's key is not sent along.", action: "Every call in the contract is made.", result: "The shop refuses every one of them.", cases: cases.closed },
    { id: "contract-wrong-filter", reads: true, question: "wrong", situation: IN, action: "It asks for a list with a filter that is not in the contract, or with a word where a number belongs.", result: refuses, cases: cases.words },
    { id: "contract-wrong-range", reads: true, question: "wrong", situation: IN, action: "It asks for a list with a number below zero, in an order that does not exist, from a date that is no date, or with a character no text has.", result: refuses, cases: cases.range },
    { id: "contract-call-make", question: "call", situation: IN, action: "It makes a promotion, a campaign and a price list with what the contract asks for.", result: "The shop makes each of them and answers in the form the contract gives.", cases: cases.make },
    { id: "contract-wrong-missing", question: "wrong", situation: IN, action: "It makes a promotion, a campaign or a price list and leaves out one thing the contract asks for.", result: refuses, cases: cases.required },
    { id: "contract-wrong-type", question: "wrong", situation: IN, action: "It makes a promotion, a campaign or a price list with one field of the wrong kind, such as a word where a number belongs.", result: refuses, cases: cases.types },
    { id: "contract-wrong-unreadable", question: "wrong", situation: IN, action: "It sends a request that is cut off, that is empty, or that holds a field the contract does not know.", result: refuses, cases: cases.unreadable },
    { id: "contract-wrong-empty", question: "wrong", situation: IN, action: "It makes a promotion, a campaign or a price list with an empty name, title or code.", result: refuses, cases: cases.empty },
    { id: "contract-wrong-points", question: "wrong", situation: IN, action: "It makes a promotion for a customer group, a shop or a product that does not exist.", result: refuses, cases: cases.points },
    { id: "contract-wrong-cannot", question: "wrong", situation: IN, action: "It makes a campaign that starts on 30 February, or one that may be used fewer than zero times.", result: refuses, cases: cases.cannot },
  ].filter((t) => t.cases.length)
  return list.map((t) => ({
    ...t, reads: t.reads === true, kind: "contract",
    why: `${QUESTIONS[t.question].asks} The QA agent made this test from the shop's contract: ${t.cases.length} ${t.cases.length === 1 ? "request" : "requests"}.`,
    // The outcome on the copy, for the QA agent on the server.
    ...(t.reads ? {} : { known: copy?.tests?.[t.id] ? { ...copy.tests[t.id], at: copy.at, on: copy.on } : { ok: null, got: "Not tried on a copy of the shop yet." } }),
  }))
}

export const QUESTIONS = {
  call: { label: "As the contract says", asks: "Does the shop do what its contract says, for every call in it?" },
  wrong: { label: "Wrong input", asks: "Is wrong input refused, with an answer that says what is wrong?" },
}

/** What the job `Real shop` saw last of the tests that make something. A file that cannot be read says nothing. */
export function copyOutcomes(file = COPY_FILE) { try { return JSON.parse(readFileSync(file, "utf8")) } catch { return null } }

/**
 * The question a failing test puts to a person, in the five parts of a proposed test. It names the requests that did
 * not go as they must, and where they were made.
 */
export function partsOf(test, got, now) {
  const fails = got.fails ?? [], where = test.known ? `on a fresh copy of the shop (${test.known.on}), on ${String(test.known.at).slice(0, 10)}` : `on ${String(now).slice(0, 16).replace("T", " ")} UTC`
  return {
    situation: test.situation, action: test.action,
    request: `${fails.slice(0, 40).map((f) => f.what).join("\n")}${fails.length > 40 ? `\nand ${fails.length - 40} more` : ""}`, stands_for: [],
    must_follow: test.result,
    happened: `${got.got} Tried last ${where}.${test.reads ? " The QA agent only read." : " What was made for it was removed at once."}`,
    why: test.why,
  }
}

/**
 * The tests as askGeneral takes them. One that only reads is tried on the shop itself with `call`; one that makes
 * something gets the outcome it had on a fresh copy of the shop.
 */
export const forAsking = (tests, { call, ...rest }) => tests.map((t) => ({
  ...t, parts: (got, now) => partsOf(t, got, now),
  run: async () => (t.known ? t.known : tryContract(t, { call, ...rest })),
}))

const short = (text) => { const t = String(text ?? "").replace(/\s+/g, " ").trim(); return t.length > 120 ? `${t.slice(0, 119)}…` : t }
/** An answer that says nothing about the request: the shop is down, busy, or something in front of it answered. */
const silent = (answer) => !answer || !answer.status || BUSY.includes(answer.status) || [502, 503, 504].includes(answer.status)
const isError = (json) => typeof json?.type === "string" && !!json.type && typeof json?.message === "string" && !!json.message.trim()

/** What is wrong with one answer, or null when it is as it must be. */
function wrongIn(c, answer, check) {
  const { status, json } = answer, said = `answered ${status}${json?.message ? ` "${short(json.message)}"` : ""}`
  if (c.must === "answered") {
    if (status !== 200) return said
    if (c.most !== undefined) { const rows = Object.values(json ?? {}).find(Array.isArray); if (!rows || rows.length > c.most) return `gave ${rows?.length ?? "no"} items, and ${c.most} was asked` }
    if (c.form === false) return null
    const got = check(c.method, c.of, answer)
    return got.ok ? null : got.evidence
  }
  if (status >= 200 && status < 300) return "the shop took it"
  if (c.must === "closed") return status === 401 || (c.path.startsWith("/store/") && status === 400 && isError(json)) ? null : said
  if (c.must === "missing" && status !== 404) return said
  if (status < 400 || status >= 500 || [401, 403].includes(status)) return said
  return isError(json) ? null : `${said}, without saying what is wrong`
}

/**
 * Tries one test: every request in it. What was made is removed again by `remove(json)`, if there is one.
 * Resolves to { ok, got, fails }: `ok` is null when the shop gave no clear answer (`down`), `fails` names each request
 * that did not go as it must, with what the shop did. The words are the same on every run while the shop does the same.
 */
export async function tryContract(test, { call, remove, spec = CONTRACT, pause = 2000, tries = 3 }) {
  const { check } = makeContractCheck(spec), fails = []
  for (const c of test.cases) {
    const body = c.makes ? c.makes() : c.body
    let answer
    for (let i = 0; i < tries; i++) {
      if (i) await new Promise((resolve) => setTimeout(resolve, pause))
      answer = await call(c.method, c.path, { body, raw: c.raw, signed: c.signed !== false }).catch(() => null)
      if (!silent(answer)) break
    }
    if (silent(answer)) return { ok: null, got: `The shop gave no clear answer to ${c.what}: ${answer?.status ? `it answered ${answer.status}` : "it did not answer"}.`, down: true }
    if (c.signed !== false && answer.status === 401) return { ok: null, got: "The shop did not know the sender.", down: true }
    if (c.method !== "GET" && answer.status >= 200 && answer.status < 300) await remove?.(answer.json)
    const wrong = wrongIn(c, answer, check)
    if (wrong) fails.push({ what: c.what, wrong })
  }
  return outcomeOf(test, fails)
}

function outcomeOf(test, fails) {
  const all = test.cases.length
  if (!fails.length) return { ok: true, got: `All ${all} requests went as they must.`, fails }
  // The same outcome is said once, with the requests it goes for.
  const by = new Map()
  for (const f of fails) by.set(f.wrong, [...(by.get(f.wrong) ?? []), f.what])
  const lines = [...by].slice(0, 4).map(([wrong, whats]) => `${whats.slice(0, 3).join("; ")}${whats.length > 3 ? `; and ${whats.length - 3} more` : ""}: ${wrong}`)
  return { ok: false, way: fails.some((f) => f.wrong === "the shop took it") ? "taken" : "error", got: `${fails.length} of ${all} requests did not go as they must. ${lines.join(". ")}${by.size > 4 ? `. And ${by.size - 4} other outcomes` : ""}.`, fails }
}
