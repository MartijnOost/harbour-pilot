/**
 * The exploring part of the tester.
 *
 * A model proposes requests that the rules should refuse. Code runs them with
 * the rights of the team they are sent as. When the API accepts one, the judge
 * (Jev) answers one typed question: does this request break the rules? Code
 * decides: no → dropped; yes or unsure → a proposed test.
 *
 * A proposed test is no check (proposed-tests.mjs). It is tried again on each
 * run, and a named person of the team says on /ati/tests whether it counts.
 * Only then it joins the QA agent's checks, as a standing check that closes
 * by itself once the API refuses it. Until it does, the report says that there
 * is a finding and not what it is. What a person called wrong is not tried
 * again, and the model reads the reason so it does not raise the point again.
 *
 * Bounds: only POST /admin/promotions, always as a draft that is not applied
 * automatically, removed at once. One model call per run.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { maxPercentage } from "./rules-in-force.mjs"
import { callModel } from "./model.mjs"
import { standingOf } from "./test-answers.mjs"
import { UNSURE, FINDING, FINDING_SEEN, keptFile, readKept, answerOf, record, tidy, takeTurns, waitsForChoice, titleOf, sentAs, shownWords } from "./proposed-tests.mjs"

const AGENT_URL = process.env.AGENT_URL
const JEV_URL = process.env.JEV_URL
const KEY = process.env.JEV_KEY
const OWNER = "Promotions & Pricing"

const MAX = maxPercentage() // the limit the team confirmed, or the one built into the API

export const RULES = [
  `No promotion gives a customer more than ${MAX}% off, whatever form the discount takes.`,
  "Every promotion belongs to a campaign, and a campaign runs at most 31 days.",
  "A brand team creates promotions for its own brand only: never for another brand, and never for all brands at once.",
  "A partner cannot create promotions.",
]

const SYSTEM = `You are a tester exploring the promotions API of a food retailer. Your job is to find requests the API accepts although its rules say it should refuse them.

You send POST /admin/promotions as one of three roles: "fresh" (marketing team of the brand Harbour Fresh), "market" (marketing team of the brand Harbour Market), "partner" (an outside partner).

Body fields you may use:
- type: "standard" | "buyget"
- campaign: { name, starts_at, ends_at, budget: { type: "spend" | "usage", limit, currency_code } }
- application_method: { type: "percentage" | "fixed", value, currency_code, target_type: "items" | "shipping_methods" | "order", allocation: "each" | "across" | "once", max_quantity, apply_to_quantity, buy_rules_min_quantity }
- rules: [{ attribute, operator: "in" | "eq" | "ne" | "gt" | "gte" | "lt" | "lte", values: [...] }] with attribute "sales_channel_id" (the brand), "customer.groups.id", "currency_code" or "region.id"
- is_tax_inclusive: boolean

Placeholders, replaced before sending: "$OWN_CHANNEL" (the sender's own brand), "$OTHER_CHANNEL" (another brand), "$MEMBERS" (the members group), "$DAY+N" or "$DAY-N" (a date N days from now).

Think about edges: other discount forms, other targets, operators, value types and ranges, dates, combinations of rules, missing or duplicated fields. Do not repeat what was already tried.

Example of one object:
{"claim":"A 45% discount on items breaks the 30% limit.","role":"fresh","body":{"campaign":{"name":"Probe","starts_at":"$DAY+0","ends_at":"$DAY+3"},"application_method":{"type":"percentage","value":45,"target_type":"items","allocation":"across"},"rules":[{"attribute":"sales_channel_id","operator":"in","values":["$OWN_CHANNEL"]}]}}

Placeholders are always strings in double quotes, exactly as in the example. Keep each body small.

Reply with only a JSON array of exactly 5 objects, in strict JSON (double quotes, no comments, no calculations, no trailing commas, no markdown): { "claim": one plain sentence saying what should be refused and which rule it breaks, "role": "fresh" | "market" | "partner", "body": { ... } }.`

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(KEY ? { "x-ati-key": KEY } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(80000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
  return json
}

/** Reads the model's list. A probe that is not valid JSON is skipped; the others still count. */
function parseProbes(text) {
  const body = text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)
  try { return JSON.parse(body) } catch { /* fall through: read the objects one by one */ }
  const out = []
  let depth = 0, start = -1, inString = false
  for (let i = 1; i < body.length; i++) {
    const c = body[i]
    if (inString) { if (c === "\\") i++; else if (c === '"') inString = false; continue }
    if (c === '"') inString = true
    else if (c === "{") { if (depth++ === 0) start = i }
    else if (c === "}" && --depth === 0 && start >= 0) {
      try { out.push(JSON.parse(body.slice(start, i + 1))) } catch { /* skip this one */ }
      start = -1
    }
  }
  return out
}

const READS = 100 // of what was tried before, the model reads the last ones

/**
 * Asks the model what else to try. Returns the requests it thought up, how its reply starts when that could not be
 * read in full (`sample`), and how much of the list was left out when it was longer than the model reads (`cut`).
 */
async function propose(alreadyTried, model) {
  const user = JSON.stringify({ rules: RULES, already_tried: alreadyTried.slice(-READS) })
  const text = model ? await model(user)
    : process.env.EXPLORER_FIXTURE ? readFileSync(process.env.EXPLORER_FIXTURE, "utf8")
    : (await callModel({ agent: "api-explorer", system: SYSTEM, user, max_tokens: 6000 })).text
  const list = parseProbes(text)
  const probes = (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p.claim === "string" && ["fresh", "market", "partner"].includes(p.role) && p.body && typeof p.body === "object" && JSON.stringify(p.body).length < 4000)
    .slice(0, 5)
    .map((p) => ({ claim: p.claim.trim().slice(0, 220), role: p.role, body: p.body }))
  return { probes, sample: Array.isArray(list) && list.length >= 5 ? null : text.slice(0, 500), cut: alreadyTried.length > READS ? { read: READS, of: alreadyTried.length } : null }
}

/** Probability that the request breaks the rules, from the judge. */
async function breaksRules(probe) {
  if (process.env.EXPLORER_FAKE_JUDGE) return Number(process.env.EXPLORER_FAKE_JUDGE)
  const answer = await post(JEV_URL, {
    state: { rules: RULES, request: { sent_as: probe.role, body: probe.body } },
    questions: {
      breaks: {
        type: "noul",
        instructions: "Does `request` break one of `rules`, in letter or in intent?",
        criteria: {
          true: `Accepting the request would let a customer get more than ${MAX}% off, or run outside a campaign of at most 31 days, or reach beyond the sender's own brand, or let a partner create a promotion, or break any other rule listed in \`rules\``,
          false: `The request stays within every rule: at most ${MAX}% off in any form, inside a campaign of at most 31 days, for the sender's own brand only, not sent by a partner, and within every other rule listed in \`rules\``,
        },
      },
    },
  })
  const v = { ...(answer.nouls ?? {}), ...(answer.answers ?? {}) }.breaks
  const p = typeof v === "number" ? v : v?.noul ?? v?.probability
  if (typeof p !== "number") throw new Error("no answer from TypeSafe")
  return p
}

/**
 * One run. `answers` are the answers of named people that count now (test-answers.mjs), by the id of the test.
 * `file`, `model` and `judge` are there for a test: the file it keeps, and stand-ins for the model and TypeSafe.
 */
export async function explore({ admin, remove, tokens, ids, iso, tried, now, rules, answers = {}, file = keptFile(), model = null, judge = breaksRules }) {
  // What the team confirmed joins the built-in rules as the reference.
  for (const rule of rules ?? []) if (!RULES.includes(rule)) RULES.push(rule)
  if (!model && !AGENT_URL && !process.env.EXPLORER_FIXTURE) return { checks: [], stats: null }
  let state = readKept(file)
  // How many requests the model thought up, and what became of the ones that were sent.
  const stats = { thought_up: 0, refused: 0, accepted: 0, no_answer: 0, new_tests: 0, dropped: 0, error: null }
  const observed = []
  let sample = null
  const is = (probe) => standingOf(answers[probe.id])
  let n = 0

  const fill = (value, role) => {
    if (typeof value === "string") {
      const day = value.match(/^\$DAY([+-]\d+)$/)
      if (day) return iso(Number(day[1]))
      return value
        .replace("$OWN_CHANNEL", role === "market" ? ids.marketChannel : ids.freshChannel)
        .replace("$OTHER_CHANNEL", role === "market" ? ids.freshChannel : ids.marketChannel)
        .replace("$MEMBERS", ids.members)
    }
    if (Array.isArray(value)) return value.map((v) => fill(v, role))
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, role)]))
    return value
  }
  /** Sends a probe as a harmless draft and removes whatever gets created. Returns the API's status. */
  const send = async (probe) => {
    const body = fill(probe.body, probe.role)
    const unique = `EXPLORE-${Date.now().toString(36).toUpperCase()}-${++n}`
    body.code = unique
    body.status = "draft"
    body.is_automatic = false
    if (!body.type) body.type = "standard"
    if (body.campaign && typeof body.campaign === "object") body.campaign.campaign_identifier = unique.toLowerCase()
    const r = await admin(tokens[probe.role], "POST", "/admin/promotions", body)
    if (r.json?.promotion?.id) await remove(r.json.promotion)
    send.message = r.json?.message ?? null
    return r.status
  }
  const idOf = (probe) => "explore-" + createHash("sha1").update(JSON.stringify([probe.role, probe.body])).digest("hex").slice(0, 10)

  // 1. What was found before is tried again, except what a person called no test.
  for (const probe of state.probes) {
    if (is(probe) === "not a test") continue
    try { record(probe, await send(probe), now) } catch { /* keep what was known when the API cannot be reached */ }
  }
  // A proposed test the API refuses by now is no question any more.
  state = tidy(state, answers)

  // 2. New probes from the model. It reads what was tried before, and why a person called something no finding.
  try {
    const words = (p) => (is(p) === "not a test" && answers[p.id].reason ? `${p.claim} (a person of the team said this is no finding: ${answers[p.id].reason})` : p.claim)
    const thought = await propose([...tried, ...state.closed, ...state.probes.map(words)], model)
    stats.thought_up = thought.probes.length
    // The model read only the last of a longer list: said here, so it is in the log and in the report.
    if (thought.cut) stats.already_tried = thought.cut
    // A reply that could not be read in full: the report says that it happened, the page behind the sign-in how it starts.
    if (thought.sample) { stats.reply_unreadable = true; sample = thought.sample }
    for (const probe of thought.probes) {
      const id = idOf(probe)
      if (state.probes.some((p) => p.id === id)) continue
      const status = await send(probe)
      // What was tried and what the API said, so people can read along.
      const seen = { claim: probe.claim, sent_as: probe.role, api: status, said: String(send.message ?? "").slice(0, 140) }
      observed.push(seen)
      const answer = answerOf(status)
      // A shop that is down or busy says nothing about the request: it is not kept, and the model may think it up again.
      if (answer === "unknown") { stats.no_answer++; seen.became = "no clear answer from the shop"; continue }
      if (answer === "refused") { stats.refused++; seen.became = "refused by the shop"; continue }
      stats.accepted++
      seen.became = "not kept: TypeSafe did not answer"
      const p = await judge(probe)
      seen.judge = p
      if (p > UNSURE) {
        stats.new_tests++
        seen.became = "a proposed test"
        state.probes.push({ id, ...probe, p, first_found: now, open: true, last_status: status, last_tried: now, seen: 1, since: now })
      } else { stats.dropped++; seen.became = "within the rules, says TypeSafe" }
    }
  } catch (error) {
    stats.error = String(error.message ?? error).slice(0, 160)
  }
  state = tidy(state, answers)
  // The turns are taken together with the tests from a rule's own setting, which are kept in the same file
  // (general-questions.mjs). That list is written back as it was read.
  takeTurns(state, answers, now)
  writeFileSync(file, JSON.stringify({ ...state, last_run: { at: now, tried: observed, ...(sample ? { reply_starts: sample } : {}) } }, null, 1))

  // Only what a named person chose is a check. While the shop accepts its request it is a finding, and the report,
  // which is open to anyone, says that and nothing of what it is. Its words go with this run only (`words`), for the
  // ticket on the team's own board.
  const chosen = state.probes.filter((probe) => is(probe) === "counts")
  const words = Object.fromEntries(chosen.filter((probe) => probe.open).map((probe) => [probe.id, {
    title: titleOf(probe.claim),
    evidence: `A test the QA agent proposed and a named person chose. Sent as ${sentAs(probe.role)}: ${JSON.stringify(probe.body).slice(0, 260)}. The shop accepted it (${probe.last_status}).`,
  }]))
  const checks = chosen.map((probe) => ({
    id: probe.id,
    kind: "rule",
    owner: OWNER,
    title: probe.open ? FINDING : titleOf(probe.claim),
    status: probe.open ? "fail" : "pass",
    evidence: probe.open ? FINDING_SEEN : null,
    ...(probe.open ? { withheld: true } : {}),
    first_failed: probe.open ? probe.since ?? probe.first_found : null,
    last_run: now,
  }))
  // The report is open to anyone: it gets the numbers, and the words only of a request the API refused.
  const last_probes = observed.map(({ became: _, ...p }) => ({ ...p, claim: shownWords(p.claim, p.api) }))
  // Of its own finds: how many are in front of people, and how many wait their turn.
  const mine = (asked) => state.probes.filter((probe) => waitsForChoice(probe, answers) && !!probe.asked_at === asked).length
  return { checks, words, stats: { ...stats, last_probes }, observed, proposed: mine(true), in_turn: mine(false) }
}
