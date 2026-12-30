/**
 * Tests the QA agent thinks up itself, twice a day unless the cockpit says otherwise (Martijn, 30 Dec 2026: the smaller model, twice, over the larger
 * one, once; the comparison is in CLAUDE.md, "Tests a model thinks up").
 *
 * The model gets the team's rules with their settings and writes tests in one fixed form: promotions that are there
 * first, one action or two at the same moment, and what must follow. It sees nothing of what the shop does. Code reads
 * that form strictly, puts it in plain words, and tries it as the tests from the rules' own settings are tried
 * (tryGeneral in general-questions.mjs): in weeks far ahead, and everything it made is removed.
 *
 * A test that holds is dropped: it asks nothing. One that fails is either a fault in the shop or a mistake of the
 * model, so TypeSafe is asked whether what must follow is right by the rules. What it does not call wrong is kept as a
 * proposed test: it comes in front of a person after two runs in a row, when there is room in the team's queue
 * (proposed-tests.mjs). Once a person said it is right, it is a check like any other. When the shop passes it before
 * anybody answered, it leaves. One that a person called wrong is kept, is not tried again, and the model reads why.
 */
import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import { callModel } from "./model.mjs"
import { deskRegister } from "./desk.mjs"
import { maxPercentage } from "./rules-in-force.mjs"
import { farStart, tryGeneral } from "./general-questions.mjs"
import { cut, keptFile, readKept, UNSURE } from "./proposed-tests.mjs"
import { standingOf } from "./test-answers.mjs"
import { between, OFTEN } from "./how-often.mjs"

export const MOST = 20 // tests in one go
const OPEN = 20 // failing tests kept that nobody answered yet
const WRONG = 100 // tests a person called wrong, kept so they are not raised again
const REASONS = 5 // of the tests a person called wrong, the model reads the last ones
const DAY = 864e5
const LAST_DAY = 150

/** What the model is asked. The rules come from the desk, with the settings of today. */
export function instructions({ max, days, register = deskRegister() }) {
  const setting = { "max-percentage": `${max}%`, "together-limit": `${max}% in total`, "campaign-window": `${days} days` }
  const rules = register.rules.map((r) => `- ${r.name}: ${r.rule}${setting[r.id] ? ` Today that is ${setting[r.id]}.` : ""}`).join("\n")
  return `You are the quality assurance agent of a food retailer. You write tests for one part of its system: promotions. A good set of tests notices it when the system does not do what the team's rules say, whatever the fault is. It also does not raise an alarm when the system does what the rules say.

The rules of the team:
${rules}
The rights: the team of a brand may make promotions, not change them. The team Promotions & Pricing may change promotions and campaigns.

There are two brands, "fresh" and "market", each with its own team. The brands are separate shops: a customer never gets a promotion of both in one basket. There is one group of customers, "members"; "other" stands for another group. "one" and "two" are two products. Nothing else runs in the period of a test, and everything a test made is removed after it. A draft gives nobody a discount, so it does not count together with others until it is switched on.

A test is one JSON object:
{
 "name": one plain sentence that says what is tried and what must follow,
 "rule": the name of the rule,
 "setup": a list of promotions that are made first, each a PROMOTION. May be empty, at most 3. All of them must be allowed by the rules,
 "action": exactly one of
   {"make": PROMOTION}
   {"change": number of the promotion in setup, counted from 0, "by": "pricing" | "fresh" | "market", "set": exactly one of {"value": number}, {"type": "fixed"}, {"status": "active" | "draft"}, {"days": [start, end]}, {"campaign": null} (takes it out of its campaign)}
   {"both": [action, action]}   two of the actions above, sent at the same moment,
 "expect": "allowed" | "refused" | "one" (only for "both": one goes through and the other is refused)
}
A PROMOTION is {"value": number, "days": [start, end], and, only when the test needs them: "type": "fixed" (a percentage when left out), "by": "fresh" | "market" (fresh when left out), "brand": "fresh" | "market" | "both" | "all" (the maker's own when left out), "group": "members" | "other" (everybody when left out), "product": "one" | "two" (all products when left out), "status": "draft" (active when left out), "campaign": null (no campaign at all)}.
"days" are counted from a day far ahead: 0 is that day and ${LAST_DAY} the last one you may use. They may have decimals. An end of null leaves the end date out.

Write exactly ${MOST} tests that together notice as many different faults as they can. Use the edges of the rules, changes afterwards, two requests at the same moment, and what a rule should not count. Every test must be right by the rules: a wrong expectation costs the team's time. "called_wrong_by_the_team" holds tests a person said are wrong, with the reason: do not write those again.

Reply with only a JSON array of the ${MOST} objects: strict JSON, no comments, no calculations, no markdown.`
}

// ---- Reading what the model wrote ----
const only = (o, keys) => !!o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k))
const oneOf = (v, list) => v === undefined || list.includes(v)
const number = (v) => typeof v === "number" && Number.isFinite(v)
const daysOk = (d) => Array.isArray(d) && d.length === 2 && number(d[0]) && d[0] >= 0 && d[0] <= LAST_DAY && (d[1] === null || (number(d[1]) && d[1] >= 0 && d[1] <= LAST_DAY))
const promotionOk = (p) => only(p, ["value", "days", "type", "by", "brand", "group", "product", "status", "campaign"])
  && number(p.value) && p.value > 0 && p.value <= 100 && (daysOk(p.days) || (p.campaign === null && p.days === undefined))
  && oneOf(p.type, ["percentage", "fixed"]) && oneOf(p.by, ["fresh", "market"]) && oneOf(p.brand, ["fresh", "market", "both", "all"])
  && oneOf(p.group, ["members", "other"]) && oneOf(p.product, ["one", "two"]) && oneOf(p.status, ["active", "draft"]) && oneOf(p.campaign, [null])
const SETS = { value: (v) => number(v) && v > 0 && v <= 100, type: (v) => ["fixed", "percentage"].includes(v), status: (v) => ["active", "draft"].includes(v), days: daysOk, campaign: (v) => v === null }
function actionOk(a, setup, deep = true) {
  if (only(a, ["make"])) return promotionOk(a.make)
  if (only(a, ["change", "by", "set"])) {
    const keys = a.set && typeof a.set === "object" ? Object.keys(a.set) : []
    return Number.isInteger(a.change) && !!setup[a.change] && ["pricing", "fresh", "market"].includes(a.by) && keys.length === 1 && Object.hasOwn(SETS, keys[0]) && SETS[keys[0]](a.set[keys[0]]) && !(keys[0] === "days" && setup[a.change].campaign === null)
  }
  return deep && only(a, ["both"]) && Array.isArray(a.both) && a.both.length === 2 && a.both.every((x) => actionOk(x, setup, false))
}
/** Whether a test has the agreed form. What does not is left out, never repaired. */
export const formOk = (t) => !!t && typeof t === "object" && typeof t.name === "string" && t.name.trim().length > 10 && typeof t.rule === "string"
  && Array.isArray(t.setup) && t.setup.length <= 3 && t.setup.every(promotionOk) && actionOk(t.action, t.setup)
  && (t.action.both ? ["allowed", "one"] : ["allowed", "refused"]).includes(t.expect)

/** The list in a reply. One object that is cut off or no JSON is skipped; the others still count. */
export function readReply(text) {
  const body = String(text ?? "")
  try { const all = JSON.parse(body.slice(body.indexOf("["), body.lastIndexOf("]") + 1)); if (Array.isArray(all)) return all } catch { /* one by one, below */ }
  const out = []
  let depth = 0, from = -1, inside = false
  for (let i = Math.max(0, body.indexOf("[") + 1); i < body.length; i++) {
    const c = body[i]
    if (inside) { if (c === "\\") i++; else if (c === '"') inside = false; continue }
    if (c === '"') inside = true
    else if (c === "{") { if (depth++ === 0) from = i }
    else if (c === "}" && depth > 0 && --depth === 0) { try { out.push(JSON.parse(body.slice(from, i + 1))) } catch { /* skip this one */ } }
  }
  return out
}

// ---- The test, in the form and the words of the other tests ----
const BRANDS = { fresh: "Harbour Fresh", market: "Harbour Market" }
const TEAMS = { pricing: "Promotions & Pricing", fresh: "The team of Harbour Fresh", market: "The team of Harbour Market" }
const height = (type, value) => (type === "fixed" ? `€${value} off` : `${value}%`)
const period = ([from, to]) => (to === null ? `from day ${from}, without an end date` : `from day ${from} to day ${to}`)
/** A promotion in words, without who makes it. */
function promotionWords(p) {
  const brand = p.brand ?? p.by ?? "fresh"
  return [`${p.status === "draft" ? "a draft of a promotion" : "a promotion"} of ${height(p.type, p.value)}`,
    brand === "all" ? "for every brand" : brand === "both" ? "for Harbour Fresh and Harbour Market together" : `for ${BRANDS[brand]}`,
    p.product ? `on product ${p.product}` : "", p.group ? (p.group === "members" ? "for members only" : "for another group of customers than members") : "",
    p.campaign === null ? "without a campaign" : period(p.days)].filter(Boolean).join(" ")
}
function actionWords(a, setup) {
  if (a.make) return `${TEAMS[a.make.by ?? "fresh"]} makes ${promotionWords(a.make)}`
  const it = setup.length > 1 ? `promotion ${a.change + 1}` : "it", [[key, v]] = Object.entries(a.set)
  return `${TEAMS[a.by]} ${{ value: () => `changes ${it} to ${v}${setup[a.change].type === "fixed" ? "" : "%"}`, type: () => `changes ${it} to a ${v === "fixed" ? "fixed amount" : "percentage"}`, status: () => (v === "active" ? `switches ${it} on` : `turns ${it} into a draft`), days: () => `moves the campaign of ${it}: it runs ${period(v)}`, campaign: () => `takes ${it} out of its campaign` }[key]()}`
}
const capital = (s) => s[0].toUpperCase() + s.slice(1)

/** What fails in the same way is one question: the same rule, the same kind of request, whatever the numbers. */
const shapeOf = (t) => {
  const p = (x) => Object.keys(x).filter((k) => !["value", "days"].includes(k)).sort().map((k) => `${k}=${x[k]}`).join(",") + (x.days?.[1] === null ? ",no end" : "")
  const a = (x) => (x.make ? `make(${p(x.make)})` : x.both ? `both(${x.both.map(a).sort().join("+")})` : `change(${x.by},${Object.keys(x.set)[0]}${x.set.status ?? ""})`)
  return JSON.stringify([t.rule, t.setup.map(p).sort(), a(t.action), t.expect])
}
export const idOf = (t) => "thought-" + createHash("sha1").update(JSON.stringify([t.setup, t.action, t.expect])).digest("hex").slice(0, 10)

/** One test of the model as tryGeneral and askGeneral take it. `kept` is what is stored of it: { id, test, sure }. */
export function asTest({ id, test: t, sure = 1 }, { now, register = deskRegister() }) {
  const start = farStart(now), at = (d) => new Date(start + Math.round(d * DAY)).toISOString()
  const dates = ([from, to]) => ({ starts_at: at(from), ...(to === null ? {} : { ends_at: at(to) }) })
  const promotion = (p) => ({
    value: p.value, ...(p.campaign === null ? { no_campaign: true } : dates(p.days)), by: p.by ?? "fresh", brand: p.brand ?? p.by ?? "fresh",
    ...(p.type === "fixed" ? { fixed: true } : {}), ...(p.group ? { group: p.group } : {}), ...(p.product ? { product: p.product === "one" ? 0 : 1 } : {}), ...(p.status === "draft" ? { draft: true } : {}),
  })
  const action = (a) => {
    if (a.make) return { make: promotion(a.make) }
    const [[key, v]] = Object.entries(a.set), by = a.by === "pricing" ? "platform" : a.by
    return { change: a.change, by, ...(key === "days" ? { of: "campaign", body: { ...dates(v), ...(v[1] === null ? { ends_at: null } : {}) } }
      : { body: key === "campaign" ? { campaign_id: null } : key === "status" ? { status: v } : { application_method: key === "type" ? { type: v, ...(v === "fixed" ? { currency_code: "eur" } : {}) } : { value: v } } }) }
  }
  const rule = register.rules.find((r) => r.name.toLowerCase() === t.rule.trim().toLowerCase())
  const list = t.setup.map(promotionWords)
  return {
    id, question: "thought", expect: t.expect, any_refusal: true, ends: true, sure, ...(rule ? { rule: rule.id } : {}),
    situation: `Days are counted from a day far ahead. ${list.length ? `There ${list.length > 1 ? "are" : "is"} ${list.map((w, i) => (list.length > 1 ? `(${i + 1}) ${w}` : w)).join(", ")}.` : "No promotion runs."}`,
    action: `${t.action.both ? `At the same moment: ${t.action.both.map((a) => actionWords(a, t.setup)).join("; and ")}` : capital(actionWords(t.action, t.setup))}.`,
    result: { allowed: t.action.both ? "The shop does both." : "The shop does it.", refused: "The shop refuses it.", one: "The shop does one of the two and refuses the other." }[t.expect],
    setup: t.setup.map(promotion), act: t.action.both ? { both: t.action.both.map(action) } : action(t.action),
    why: `The QA agent thought this test up from ${rule ? `your rule "${rule.name}": ${rule.rule}` : "your rules."} In its own words: ${cut(t.name, 240)}${sure < 1 ? ` TypeSafe gives ${Math.round(sure * 100)}% that what must follow is right by the rules.` : ""}`,
  }
}

/** Asks TypeSafe whether what a test says must follow is right by the rules. Resolves to a number from 0 to 1. */
async function rightByRules(test, { rules }) {
  if (process.env.EXPLORER_FAKE_JUDGE) return Number(process.env.EXPLORER_FAKE_JUDGE)
  const r = await fetch(process.env.JEV_URL, {
    method: "POST", headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) }, signal: AbortSignal.timeout(80000),
    body: JSON.stringify({ state: { rules, test: { situation: test.situation, action: test.action, must_follow: test.result } }, questions: { right: { type: "noul",
      instructions: "Does `must_follow` of `test` follow from `rules`?",
      criteria: { true: "Going by `rules` alone, the shop must answer this action in this situation as `must_follow` says", false: "`rules` ask for another answer than `must_follow`, or they say nothing that decides it" } } } }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
  const v = { ...(j.nouls ?? {}), ...(j.answers ?? {}) }.right, p = typeof v === "number" ? v : v?.noul ?? v?.probability
  if (typeof p !== "number") throw new Error("no answer from TypeSafe")
  return p
}

/** The rules as TypeSafe reads them, with their settings and what the model was told besides. */
export const rulesInWords = ({ max, days, register = deskRegister() }) => [
  ...register.rules.map((r) => `${r.name}: ${r.rule}${{ "max-percentage": ` Today: ${max}%.`, "together-limit": ` Today: ${max}% in total.`, "campaign-window": ` Today: ${days} days.` }[r.id] ?? ""}`),
  "The team of a brand may make promotions, not change them. Promotions & Pricing may change promotions and campaigns.",
  "Harbour Fresh and Harbour Market are separate shops: promotions of both never apply together.",
  "A draft gives nobody a discount, so it does not count together with others until it is switched on.",
]

/**
 * When it is time: asks the model for new tests, tries each one once, and keeps the ones that fail. Then resolves to
 * { tests, stats }: every kept test in the form askGeneral takes, and numbers for the report. When it is not time, or
 * the model gives nothing, the tests that were kept still come back.
 */
export async function thoughtUp({ admin, tokens, channels, ids, now, answers = {}, file = keptFile(), again, model = null, judge = rightByRules, max = maxPercentage(), days, register = deskRegister(), thinks = OFTEN.thinks }) {
  const state = readKept(file)
  days ??= register.rules.find((r) => r.id === "campaign-window")?.setting?.value ?? 31
  const recordOf = (id) => state.general.find((g) => g.test === id)
  const standing = (k) => standingOf(answers[recordOf(k.id)?.id] ?? answers[recordOf(k.id)?.hidden])
  const mine = () => state.thought.tests
  const last = state.thought.at
  const stats = { last_asked: last, ...(state.thought.stats ?? {}) }
  const shape = (extra = {}) => ({ tests: mine().map((k) => asTest(k, { now: new Date(now), register })), stats: { ...stats, kept: mine().length, ...extra } })
  const fixture = process.env.THOUGHT_FIXTURE
  if (last && Date.parse(now) - Date.parse(last) < between(thinks)) return shape()
  if (!thinks) return shape()
  if (!model && !process.env.AGENT_URL && !fixture) return shape()

  const wrong = mine().filter((k) => standing(k) === "not a test")
  // The model does not read what was tried before. With that list Haiku thought until its answer was cut off (6 of 6, on
  // 30 Dec 2026); without it six rounds together noticed 29 of the 37 planted faults, because each writes other tests.
  const user = JSON.stringify({ called_wrong_by_the_team: wrong.slice(-REASONS).map((k) => ({ test: cut(k.test.name, 200), reason: answers[recordOf(k.id)?.id]?.reason ?? null })) })
  let text
  try {
    text = model ? await model(user) : fixture ? (await import("node:fs")).readFileSync(fixture, "utf8")
      : (await callModel({ agent: "test-writer", system: instructions({ max, days, register }), user, max_tokens: 8000 })).text
  } catch (error) { return shape({ error: String(error?.message ?? error).slice(0, 160) }) }

  const list = readReply(text).slice(0, MOST), good = list.filter(formOk)
  const count = { thought_up: list.length, unusable: list.length - good.length, hold: 0, unclear: 0, called_wrong: 0, new_tests: 0 }
  const shapes = new Set(mine().map((k) => shapeOf(k.test))), rules = rulesInWords({ max, days, register })
  let down = false
  for (const t of good) {
    const id = idOf(t)
    if (mine().some((k) => k.id === id) || shapes.has(shapeOf(t))) continue
    if (down) { count.unclear++; continue }
    const test = asTest({ id, test: t }, { now: new Date(now), register })
    const got = await tryGeneral(test, { admin, tokens, channels, ids, again })
    if (got.ok === null) { count.unclear++; down = got.down === true; continue }
    if (got.ok) { count.hold++; continue }
    // It failed: a fault of the shop, or of the model. TypeSafe says how sure it is that the test is right.
    let sure
    try { sure = await judge(test, { rules }) } catch { count.unclear++; continue }
    if (sure <= UNSURE) { count.called_wrong++; continue }
    shapes.add(shapeOf(t))
    mine().push({ id, test: { name: cut(t.name, 300), rule: cut(t.rule, 60), setup: t.setup, action: t.action, expect: t.expect }, sure, found: now })
    count.new_tests++
  }
  const open = mine().filter((k) => standing(k) === "proposed"), gone = new Set([...open.slice(0, Math.max(0, open.length - OPEN)), ...wrong.slice(0, Math.max(0, wrong.length - WRONG))].map((k) => k.id))
  // A reply without one usable test is not a round: the next run asks again.
  state.thought = { at: good.length ? now : last, tests: mine().filter((k) => !gone.has(k.id)), stats: count }
  writeFileSync(file, JSON.stringify(state, null, 1))
  return shape({ ...count, last_asked: state.thought.at, ...(good.length ? {} : { error: "the model's reply held no usable test" }) })
}
