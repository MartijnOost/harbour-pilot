/**
 * The exploring part of the tester.
 *
 * A model proposes requests that the rules should refuse. Code runs them with
 * the rights of the team they are sent as. When the API accepts one, the judge
 * (Jev) answers one typed question: does this request break the rules? Code
 * decides: yes → a finding, unsure → for people to look at, no → dropped.
 *
 * Every finding is kept and tried again on each run, so it turns into a
 * standing check that closes by itself once the API refuses it.
 *
 * Bounds: only POST /admin/promotions, always as a draft that is not applied
 * automatically, removed at once. One model call per run.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { maxPercentage } from "./rules-in-force.mjs"
import { callModel } from "./model.mjs"

const AGENT_URL = process.env.AGENT_URL
const JEV_URL = process.env.JEV_URL
const KEY = process.env.JEV_KEY
const STATE = new URL("./explorer.json", import.meta.url)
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

async function propose(alreadyTried) {
  const user = JSON.stringify({ rules: RULES, already_tried: alreadyTried.slice(-60) })
  const text = process.env.EXPLORER_FIXTURE
    ? readFileSync(process.env.EXPLORER_FIXTURE, "utf8")
    : (await callModel({ agent: "api-explorer", system: SYSTEM, user, max_tokens: 6000 })).text
  const list = parseProbes(text)
  propose.sample = Array.isArray(list) && list.length >= 5 ? null : text.slice(0, 500)
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p.claim === "string" && ["fresh", "market", "partner"].includes(p.role) && p.body && typeof p.body === "object" && JSON.stringify(p.body).length < 4000)
    .slice(0, 5)
    .map((p) => ({ claim: p.claim.trim().slice(0, 220), role: p.role, body: p.body }))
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
  if (typeof p !== "number") throw new Error("no answer from the judge")
  return p
}

export async function explore({ admin, remove, tokens, ids, iso, tried, now, rules }) {
  // What the team confirmed joins the built-in rules as the reference.
  for (const rule of rules ?? []) if (!RULES.includes(rule)) RULES.push(rule)
  if (!AGENT_URL && !process.env.EXPLORER_FIXTURE) return { checks: [], stats: null }
  const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { probes: [] }
  const stats = { proposed: 0, refused: 0, accepted: 0, findings: 0, to_people: 0, dropped: 0, error: null }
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

  // 1. Earlier findings are tried again: they are standing checks now.
  for (const probe of state.probes) {
    try {
      const status = await send(probe)
      probe.open = status < 300
      probe.last_status = status
    } catch { /* keep the previous state when the API cannot be reached */ }
  }

  // 2. New probes from the model.
  try {
    const proposals = await propose([...tried, ...state.probes.map((p) => p.claim)])
    stats.proposed = proposals.length
    if (propose.sample) stats.unreadable_reply_starts = propose.sample
    for (const probe of proposals) {
      const id = idOf(probe)
      if (state.probes.some((p) => p.id === id)) continue
      const status = await send(probe)
      // What was tried and what the API said, so people can read along.
      stats.last_probes = [...(stats.last_probes ?? []), { claim: probe.claim, sent_as: probe.role, api: status, said: String(send.message ?? "").slice(0, 140) }]
      if (status >= 300) { stats.refused++; continue }
      stats.accepted++
      const p = await breaksRules(probe)
      stats.last_probes.at(-1).judge = p
      if (p >= 0.7) {
        stats.findings++
        state.probes.push({ id, ...probe, p, first_found: now, open: true, last_status: status })
      } else if (p > 0.3) {
        stats.to_people++
        state.to_people = [...(state.to_people ?? []), { id, ...probe, p, at: now }].slice(-30)
      } else stats.dropped++
    }
  } catch (error) {
    stats.error = String(error.message ?? error).slice(0, 160)
  }
  writeFileSync(STATE, JSON.stringify(state, null, 1))

  const checks = state.probes.map((probe) => ({
    id: probe.id,
    kind: "rule",
    owner: OWNER,
    title: `Explored: ${probe.claim}`.slice(0, 160),
    status: probe.open ? "fail" : "pass",
    evidence: probe.open
      ? `Found while exploring. Sent as the ${probe.role === "partner" ? "partner" : `Harbour ${probe.role[0].toUpperCase()}${probe.role.slice(1)} team`}: ${JSON.stringify(probe.body).slice(0, 260)}. The API accepted it (${probe.last_status}); the judge says it breaks the rules (p=${probe.p.toFixed(2)}).`
      : null,
    first_failed: probe.open ? probe.first_found : null,
    last_run: now,
  }))
  return { checks, stats, to_people: (state.to_people ?? []).length }
}
