/**
 * The assessing agent.
 *
 * Some requests find no agent: the product that is meant has none yet, or no product covers what is
 * asked. One such request says little. Several about the same thing say what people want that nothing
 * answers today. This agent reads them and, once three ask for the same thing, writes one
 * recommendation for the team that can decide: extend a product, give a product an agent, start a
 * new product, or leave it.
 *
 * It advises. It changes nothing, and a person decides about every recommendation.
 *
 * What the model does: it groups the requests by what people want, and words the meaning, the
 * options and its advice. What code does: it counts, it quotes the requests as they were asked, it
 * checks that the model named only requests and products that exist, and it decides where the ticket
 * goes. A recommendation about one product goes to that product's own board; what needs a new
 * product, or crosses products, goes to the board for that.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

export const THRESHOLD = 3
const OPTION_KINDS = { extend: "extend an existing product", "give-agent": "give the product an agent", "new-product": "start a new product", leave: "leave it for now" }

export const SYSTEM = `You are an assessing agent for a retailer's product teams. People and agents ask the retailer's systems for things in plain words. You get the requests that found no agent to answer them, for one situation: either the product they are about has no agent yet, or no product covers them.

Group the requests by what people want. Requests belong together when one decision would answer them all. For each group, say what it means for the team and give two or three options, each of one kind: "extend" (an existing product takes this on), "give-agent" (the product exists and should get an agent), "new-product" (nothing existing fits), or "leave" (not worth acting on now). Recommend one of your options.

Rules:
- Use only the request ids and product ids you were given. Put each request in at most one group. A request that fits no group stays out.
- If a group continues an earlier recommendation you were given, name that recommendation in "continues" and give no options.
- Write no counts and no numbers of your own. Code counts.
- Plain words, short sentences. Do not address anyone. Do not promise anything.
- When an option says how something would be done, prefer an agent (an AI step under rules the team keeps as data, with a person for doubt) over a rule alone, and a rule over new code. Name code only for what must be exact, such as money, stock or law.
- You advise. People decide.

Answer with JSON only:
{"groups": [{"title": "what people want, in at most eight words", "request_ids": ["..."], "continues": null or the id of an earlier recommendation, "nearest_product": a product id or null, "meaning": "one or two sentences", "options": [{"kind": "extend" | "give-agent" | "new-product" | "leave", "what": "one sentence"}], "recommended": the position of the option you recommend, starting at 1, "would_take": "one sentence on what the recommended option would take"}]}`

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
export const requestId = (l) => createHash("sha1").update(`${l.as}|${String(l.request).toLowerCase()}`).digest("hex").slice(0, 10)

export function readState(file) {
  try { const s = JSON.parse(readFileSync(file, "utf8") || "{}"); return { assessed: s.assessed ?? {}, recommendations: s.recommendations ?? [], looked: s.looked ?? {} } } catch { return { assessed: {}, recommendations: [], looked: {} } }
}

/** The requests that found no agent and are in no recommendation yet, per situation. "Not clear which product" is left out: the visitor still picks. */
export function openBuckets(logFile, state) {
  if (!existsSync(logFile)) return []
  const latest = new Map()
  for (const line of readFileSync(logFile, "utf8").split("\n").filter(Boolean)) {
    try { const l = JSON.parse(line); latest.set(requestId(l), { ...l, id: requestId(l) }) } catch { /* a broken line is skipped */ }
  }
  const buckets = new Map()
  for (const l of latest.values()) {
    if (state.assessed[l.id] || !["none", "no-agent"].includes(l.kind)) continue
    const key = l.kind === "no-agent" ? `no-agent:${l.product}` : "none"
    if (!buckets.has(key)) buckets.set(key, { key, kind: l.kind, product: l.kind === "no-agent" ? l.product : null, product_label: l.kind === "no-agent" ? l.product_label : null, requests: [] })
    buckets.get(key).requests.push({ id: l.id, as: l.as, request: l.request, at: l.at })
  }
  return [...buckets.values()]
}

/** A bucket is looked at when it holds three or more open requests, and more than at the last look. */
export const worthALook = (bucket, state) => bucket.requests.length >= THRESHOLD && bucket.requests.length > (state.looked[bucket.key] ?? 0)

/** Keeps what the model may say and drops the rest. Returns { groups, dropped }. */
export function checkAnswer(answer, bucket, products, earlier) {
  const known = new Set(bucket.requests.map((r) => r.id))
  const productIds = new Set(products.map((p) => p.id))
  const earlierIds = new Set(earlier.map((r) => r.id))
  const used = new Set()
  const groups = [], dropped = []
  for (const g of Array.isArray(answer?.groups) ? answer.groups : []) {
    const ids = [...new Set(Array.isArray(g?.request_ids) ? g.request_ids : [])].filter((id) => known.has(id) && !used.has(id))
    const title = clip(g?.title, 80)
    if (!ids.length || !title) { dropped.push("a group without a title or without requests that exist"); continue }
    if (g.continues != null) {
      if (!earlierIds.has(g.continues)) { dropped.push(`"${title}": continues a recommendation that does not exist`); continue }
      ids.forEach((id) => used.add(id)); groups.push({ title, request_ids: ids, continues: g.continues }); continue
    }
    const options = (Array.isArray(g.options) ? g.options : []).filter((o) => OPTION_KINDS[o?.kind] && clip(o.what, 240)).slice(0, 3).map((o) => ({ kind: o.kind, what: clip(o.what, 240) }))
    const pick = Number.isInteger(g.recommended) ? g.recommended : 0
    if (options.length < 2 || pick < 1 || pick > options.length) { dropped.push(`"${title}": needs two or three options and one of them recommended`); continue }
    const texts = [g.meaning, g.would_take, ...options.map((o) => o.what)].map((t) => String(t ?? ""))
    if (texts.some((t) => /@/.test(t))) { dropped.push(`"${title}": an address in the text`); continue }
    if (!clip(g.meaning, 400)) { dropped.push(`"${title}": does not say what it means`); continue }
    ids.forEach((id) => used.add(id))
    groups.push({ title, request_ids: ids, continues: null, nearest_product: productIds.has(g.nearest_product) ? g.nearest_product : null, meaning: clip(g.meaning, 400), options, recommended: pick, would_take: clip(g.would_take, 300) })
  }
  return { groups, dropped }
}

/** Which board decides: the product it is about; what needs a new product or has no nearest product goes to the board for that. */
export function destination(bucket, group, products) {
  if (bucket.kind === "no-agent") return bucket.product
  const choice = group.options[group.recommended - 1]
  return choice.kind === "extend" && group.nearest_product && products.some((p) => p.id === group.nearest_product) ? group.nearest_product : "none"
}

/** The ticket. Code writes the count and quotes the requests; the model's words are the meaning, the options and the advice. */
export function recommendationTicket({ bucket, group, products, id }) {
  const asked = bucket.requests.filter((r) => group.request_ids.includes(r.id))
  const roles = new Map()
  for (const r of asked) roles.set(r.as, (roles.get(r.as) ?? 0) + 1)
  const product = destination(bucket, group, products)
  const owner = products.find((p) => p.id === product)
  const lines = [
    `Asked ${asked.length} times, and no agent could answer. From: ${[...roles.entries()].map(([as, n]) => `${as} (${n})`).join(", ")}.`,
    bucket.kind === "no-agent" ? `These were for ${bucket.product_label}, which has no agent yet.` : "No product covers these today.",
    "The requests, as they were asked:",
    ...asked.map((r) => `- "${clip(r.request, 280)}" (${r.as})`),
    `What it means: ${group.meaning}`,
    "Options:",
    ...group.options.map((o, i) => `${i + 1}. ${o.what} (${OPTION_KINDS[o.kind]})`),
    `Recommended: option ${group.recommended}.`,
    ...(group.would_take ? [`What that would take: ${group.would_take}`] : []),
    `Who decides: ${owner ? `the team that owns ${owner.label}` : "whoever decides about new products"}.`,
    `Written by the assessing agent. It advises; a person decides. Reference: ${id}`,
  ]
  return { summary: clip(`Recommendation: ${group.title}`, 200), description: lines.join("\n"), labels: ["playground", "recommendation"], product }
}

let busy = false

/**
 * Looks at what found no agent and writes a recommendation where three or more ask for the same thing.
 *   logFile, stateFile   the list of unplaced requests, and what was already assessed
 *   products             [{ id, label, front_door }]
 *   model(user)          resolves to the model's answer as text; throws when there is none
 *   ticket(ticket)       resolves to { created, key } or { created: false, why }
 * Returns { looked, written: [recommendation], added, dropped, state } or { skipped }.
 */
export async function assess({ logFile, stateFile, products, model, ticket, now = new Date().toISOString() }) {
  if (busy) return { skipped: "already running" }
  busy = true
  try {
    const state = readState(stateFile)
    const buckets = openBuckets(logFile, state).filter((b) => worthALook(b, state))
    const out = { looked: buckets.length, written: [], added: 0, dropped: [] }
    for (const bucket of buckets) {
      const earlier = state.recommendations.filter((r) => r.bucket === bucket.key).map((r) => ({ id: r.id, title: r.title }))
      let answer
      try {
        const text = await model(JSON.stringify({ situation: bucket.kind === "no-agent" ? `These requests were for ${bucket.product_label}, which has no agent yet.` : "No product covers these requests.", products: products.map((p) => ({ id: p.id, label: p.label, has_agent: !!p.front_door })), requests: bucket.requests.map((r) => ({ id: r.id, asked_as: r.as, request: r.request })), earlier_recommendations: earlier }))
        answer = JSON.parse(String(text).replace(/^[^{]*/, "").replace(/[^}]*$/, ""))
      } catch (error) { out.dropped.push(`${bucket.key}: the model gave no answer that can be read (${clip(error.message ?? error, 80)})`); continue }
      const checked = checkAnswer(answer, bucket, products, earlier)
      out.dropped.push(...checked.dropped)
      let remembered = true
      for (const group of checked.groups) {
        if (group.continues) {
          const rec = state.recommendations.find((r) => r.id === group.continues)
          for (const id of group.request_ids) state.assessed[id] = rec.id
          rec.later = (rec.later ?? 0) + group.request_ids.length
          out.added += group.request_ids.length
          continue
        }
        if (group.request_ids.length < THRESHOLD) continue // not enough yet: these stay open
        const id = createHash("sha1").update(`${bucket.key}|${group.title}|${now}`).digest("hex").slice(0, 8)
        const made = await ticket(recommendationTicket({ bucket, group, products, id }))
        if (!made?.created) { out.dropped.push(`"${group.title}": not on a board (${clip(made?.why ?? "no answer", 60)})`); remembered = false; continue }
        const rec = { id, at: now, bucket: bucket.key, title: group.title, ticket: made.key, product: destination(bucket, group, products), requests: group.request_ids.length, recommended: group.options[group.recommended - 1].kind }
        state.recommendations.push(rec)
        for (const rid of group.request_ids) state.assessed[rid] = id
        out.written.push(rec)
      }
      // Remember how many are still open, so the next look waits for one more request. Not when a ticket failed: then it is tried again.
      if (remembered) state.looked[bucket.key] = bucket.requests.filter((r) => !state.assessed[r.id]).length
    }
    writeFileSync(stateFile, JSON.stringify(state, null, 1))
    return { ...out, state }
  } finally { busy = false }
}

/** For the team's list on the page: the recommendations written so far, newest first. */
export function recommendations(stateFile) {
  return readState(stateFile).recommendations.slice().reverse().slice(0, 30)
}
