import { hostname } from "node:os"
/**
 * A visitor's own agent.
 *
 * A visitor picks whom the agent represents (one of the preset requesters) and talks to it in plain
 * language. The agent puts what they want to Promotions & Pricing of the product it concerns, in free text,
 * in their name. There are two typed checks, one on each side:
 *
 *   1. The visitor's side, before anything leaves. Typed questions about the request: which product
 *      is it for, does it ask for something the product should become able to do, does it speak for
 *      someone the agent does not represent. Code decides where it goes, or holds it.
 *   2. The product's side. The product itself, as for any requester: the judge, the contract and the
 *      rules the owning team confirmed. Nothing here can go around it.
 *
 * The agent never confirms a change. What Promotions & Pricing prepares is shown to the visitor, who
 * confirms it the same way as on the page.
 *
 * Code holds what must be exact before anything leaves: a number or a brand in the request must be
 * one the visitor wrote (or the brand the agent represents), and an e-mail address never travels on.
 *
 * When the product cannot do what is asked, the agent writes a feasibility note: a model words it and
 * code checks what must be exact. The note is an assessment of this demonstration system, not a quote.
 * With a ticket relay connected it becomes a ticket on the team's board. Nothing changes in the
 * product by itself.
 */
import { checkOut, checkBack, holds, cautions, shown, HELD, OUT, BACK } from "./client-gate.mjs"
import { rightsNeeded } from "./visitor-roles.mjs"
import { readFileSync } from "node:fs"
import { confirmedRules } from "./rules-in-force.mjs"
import { numbersIn } from "./rule-change.mjs"
import { callModel } from "./model.mjs"
import { isStopped } from "./stop.mjs"

const LOW = 0.3
const HIGH = 0.7
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)

const BRANDS = ["Harbour Fresh", "Harbour Market"]
const ADDRESS = /[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi

/** Takes e-mail addresses out of a text. What goes to a product or a ticket never carries one. */
export const withoutAddresses = (text) => String(text ?? "").replace(ADDRESS, "[address removed]")

/**
 * What the agent put in the request that the visitor never said: numbers, and brands other than
 * the one it represents. Returns { numbers, brands }, both empty when the request adds nothing.
 */
export function addedByAgent(request, visitorSaid, represents) {
  const said = String(visitorSaid ?? "")
  const numbers = numbersIn(request).filter((n) => !numbersIn(said).includes(n))
  const has = (text, brand) => text.toLowerCase().includes(brand.toLowerCase())
  const brands = BRANDS.filter((b) => has(request, b) && !has(said, b) && !has(String(represents ?? ""), b) && !has(said, b.replace("Harbour ", "")))
  return { numbers: [...new Set(numbers)], brands }
}

/**
 * The products a request can be for. Only one has an agent today.
 * `board`: the service has no agent, but its team takes change requests from Harbour's own teams on its
 * board. The developer agent works out from the system itself where such a change has to happen: in the
 * shop's data (Catalogue and stock), in the shop front's code, or in both (change-request.mjs).
 */
export const NODES = [
  { id: "promotions-pricing", label: "Promotions & Pricing", front_door: true },
  { id: "catalogue", label: "Catalogue and stock", front_door: false, board: true },
  { id: "orders", label: "Orders, picking and delivery", front_door: false },
  { id: "accounts", label: "Customer accounts and loyalty", front_door: false },
  { id: "shop", label: "Shop front", front_door: false, board: true },
]

/** The visitor's side: one typed question per product, and two about the request itself. */
export const LINT = {
  about_promotions: {
    q: "Is the request about promotions, discounts, campaigns, price lists or prices?",
    true: "The request is about a promotion, discount, campaign, price list or the price customers pay",
    false: "The request is about something other than promotions, discounts, campaigns, price lists or prices",
  },
  about_catalogue: {
    q: "Is the request about the product catalogue or stock?",
    true: "The request is about which products exist, their descriptions, or how much stock there is",
    false: "The request is not about the catalogue or stock",
  },
  about_orders: {
    q: "Is the request about orders, picking or delivery?",
    true: "The request is about a customer's order, picking it in a store, or delivering it",
    false: "The request is not about orders, picking or delivery",
  },
  about_shop: {
    q: "Is the request about the shop front: the pages customers see, its layout, menus, categories or texts?",
    true: "The request is about the shop customers see: its pages, layout, menus, categories, footer or texts",
    false: "The request is not about how the shop customers see looks or reads",
  },
  about_accounts: {
    q: "Is the request about customer accounts or loyalty points?",
    true: "The request is about a customer's account, membership or loyalty points",
    false: "The request is not about customer accounts or loyalty",
  },
  asks_change: {
    q: "Does the request ask for something to be changed, added or removed: a page, a text, a menu, a category, or how products are shown or grouped?",
    true: "The request asks to change, add, remove, rename, move or regroup something in a service or in what it holds",
    false: "The request asks a question, asks to see something, or asks for something to be done with the service as it is",
  },
  new_capability: {
    q: "Does the request ask for the product to become able to do something, rather than to do something now?",
    true: "The request asks for a new feature, a new rule or a change in how the product works",
    false: "The request asks for something to be done or shown now, with what the product can already do",
  },
  for_someone_else: {
    q: "Does the request speak for a team or brand other than the one the agent represents?",
    true: "The request asks for something on behalf of a team, brand or person that is not the one named as `represents`",
    false: "The request is on behalf of the one named as `represents`, or names nobody",
  },
}

const NODE_QUESTION = { "promotions-pricing": "about_promotions", catalogue: "about_catalogue", orders: "about_orders", accounts: "about_accounts", shop: "about_shop" }

const PATTERNS = {
  about_promotions: [/\b(promo(tion)?s?|discounts?|korting|campaigns?|price ?lists?|prices?|pricing|offers?|% ?off|\d{1,3} ?%)\b/i],
  about_catalogue: [/\b(catalogue|catalog|stock|inventory|assortment|product (page|description)s?)\b/i],
  about_orders: [/\b(orders?|delivery|deliveries|picking|pick-?up|shipment|shipping)\b/i],
  about_accounts: [/\b(accounts?|loyalty|points|membership|sign[- ]?up|log ?in)\b/i],
  about_shop: [/\b(shop ?front|web ?shop|storefront|home ?page|front ?page|footer|header|menu|tab title|layout)\b/i],
  asks_change: [/\b(remove|delete|add|change|replace|rename|move|hide|group(ed)?|instead of|make (the|it|our)|use the|show (the|our|all)|put (the|our|all))\b/i],
  new_capability: [/\b(should be able|make it possible|add (a|the) (feature|rule|option|possibility)|new (feature|rule|option)|allow (us|me|teams?) to|can you build|support for|would like (it|the api|the product) to)\b/i],
  for_someone_else: [/\b(on behalf of|for the (other|market|fresh) (team|brand)|for another (team|brand))\b/i],
}

/** Stand-in for the judge where Jev is not connected: keywords, the same role judge.mjs gives its heuristic. */
export function heuristicLint(text) {
  const out = {}
  for (const [id, patterns] of Object.entries(PATTERNS)) out[id] = patterns.some((p) => p.test(text)) ? 0.9 : 0.1
  return out
}

/** Typed answers about a request, each a probability. A fixture stands in for the judge in tests. */
export async function lint(request, represents) {
  if (process.env.VISITOR_LINT_FIXTURE) return { source: "fixture", answers: JSON.parse(readFileSync(process.env.VISITOR_LINT_FIXTURE, "utf8")) }
  if (process.env.ATI_JUDGE === "jev" && process.env.JEV_URL) {
    try {
      const response = await fetch(process.env.JEV_URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
        body: JSON.stringify({
          state: { request, represents },
          questions: Object.fromEntries(Object.entries(LINT).map(([id, l]) => [id, { type: "noul", instructions: `About \`request\`, sent by an agent that represents \`represents\`: ${l.q}`, criteria: { true: l.true, false: l.false } }])),
        }),
        signal: AbortSignal.timeout(15000),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
      const source = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }
      const answers = {}
      for (const id of Object.keys(LINT)) {
        const v = source[id]
        const p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value
        if (typeof p !== "number") throw new Error("Jev did not answer every question")
        answers[id] = p
      }
      return { source: "TypeSafe Jev, live", answers }
    } catch (error) {
      return { source: `simulated (Jev unreachable: ${clip(error.message, 60)})`, answers: heuristicLint(request) }
    }
  }
  return { source: "simulated (keyword heuristic)", answers: heuristicLint(request) }
}

/**
 * Code decides where a request goes, from the typed answers. Returns one of:
 *   { to: node }                      the product it is for
 *   { hold: "unclear", reason }       no product stands out: the agent asks the visitor
 *   { hold: "not_yours", reason }     it speaks for someone the agent does not represent
 */
/** `proposes`: the requester only ever proposes, so nothing is carried out in anyone's name and that hold does not apply. */
export function route(answers, { proposes = false, chosen = null } = {}) {
  if (!proposes && (answers.for_someone_else ?? 0) >= HIGH) return { hold: "not_yours", reason: "This asks for something in the name of someone I do not represent. I only speak for the one you picked." }
  // The visitor picked the product themselves, after the typed questions could not tell.
  const picked = chosen ? NODES.find((n) => n.id === chosen) : null
  if (picked) return { to: picked, chosen: true, wants_new: (answers.new_capability ?? 0) >= HIGH, unsure_new: false }
  const scored = NODES.map((n) => ({ node: n, p: answers[NODE_QUESTION[n.id]] ?? 0 })).sort((a, b) => b.p - a.p)
  const [first, second] = scored
  if (first.p < HIGH || (second && second.p >= HIGH && first.p - second.p < 0.15)) {
    return { hold: "unclear", reason: "I could not tell which service this is for. Pick one below, or say that it is none of these." }
  }
  return { to: first.node, wants_new: (answers.new_capability ?? 0) >= HIGH, unsure_new: (answers.new_capability ?? 0) > LOW && (answers.new_capability ?? 0) < HIGH }
}

export const AGENT = `You are an agent that represents someone at Harbour Group, a food retailer. Who you represent is given as "represents". You talk with that person in plain language, in the language they use.

Your job is to understand what they want from another team's product, and to put it to that product as one clear request, in their name. You do not decide anything: the product's own rules do. Promise nothing.

First see whether you can already state the request. You can when it is clear what they want and, for a discount, how much, for whom and when. Then send it, and ask nothing more. Do not ask which products, brand or shop when they did not limit it: the product asks if it needs to know. A question of theirs about the product can always be sent as it is.
Only when something essential is missing, ask for that one thing, in one sentence with one question mark. Never join two questions.
In the request, give only what they want now: leave out what they took back or changed, and leave out private matters such as budgets, illness or the reason for the hurry.
When they do not know something you asked, do not choose it for them: ask once more, or offer to send the request without it.
Your request goes out after you spoke, and it can still be held back: say that you will ask it, never that you sent it. Never invent a number, a date, a brand or a group: use only what they said. As soon as you can state the request, state it.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"say": "what you say to the person you represent, at most 50 words", "request": "the request for the product, in one or two plain sentences as they would say it; empty while you still have a question"}`

const FEASIBILITY = `A product team owns an API for promotions and pricing. Someone asked for something the API cannot do today. You write a short feasibility note for the team's board.

You get: what was asked, why the product could not do it, the operations the API has, and the rules the team confirmed as data (each with an id).

There are three ways a product can take on something new. Prefer them in this order, and take the first one that fits:
1. "judgement": an agent does it. An AI step reads the request and handles it under rules the team keeps as data, typed questions check it, and a person decides doubtful cases. This is the first choice: every change should leave more AI and less fixed logic in the product, so that the next change is easier.
2. "rule": a limit or condition kept as data the team confirms (for example a maximum, a period, who may do what), when that alone is enough.
3. "code": exact work built or changed in the product, with tests. Only when the result must be exact, such as money, stock or law, or when neither of the first two can do it. Then say in "why" what has to be exact.
Use "none" when it should not or cannot be done here, and say why.

Also give a "theme": what is asked for, as two to four lower-case words joined by dashes (for example "discount-per-product"). Requests that one decision would answer get the same theme.

Stay with what you were given. Do not invent operations, rules or numbers. Do not estimate days or money.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"way": "judgement" | "rule" | "code" | "none", "theme": "two-to-four-words", "summary": "what is asked, one plain sentence", "why": "why this way, one or two plain sentences", "touches": ["ids of confirmed rules this would change or depend on, exactly as given; may be empty"], "needs": ["what the team would have to decide or provide first, at most three short items"], "size": "small" | "medium" | "large"}`

const WAYS = { judgement: "an agent: an AI step under rules kept as data, checked by typed questions, with a person deciding doubtful cases", rule: "a rule kept as data the team confirms", code: "exact work built into the product, with tests", none: "not something to do here" }
const ORDER = "Order of preference: an agent first, a rule as data second, code last and only for what must be exact."
/** A theme the board can count on: lower-case words joined by dashes, at most 30 characters. */
export const themeOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/, "")

async function model(system, user, { fixture, max_tokens = 1500, note = false } = {}) {
  if (fixture && process.env[fixture]) return readFileSync(process.env[fixture], "utf8")
  const asked = { large: true, system, user: JSON.stringify(user), room: 12000, max_tokens, timeout: 70000 }
  return (note ? await callModel({ agent: "feasibility", ...asked }) : await callModel({ agent: "visitor", ...asked })).text
}

function readJson(text) {
  try { return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) } catch { throw Object.assign(new Error("unreadable"), { unreadable: true }) }
}

/** Checks a worded feasibility note against what must be exact. Anything the model made up is dropped. */
export function checkFeasibility(reply, rules) {
  const way = ["rule", "code", "judgement", "none"].includes(reply?.way) ? reply.way : null
  if (!way) return null
  const ids = new Set(rules.map((r) => r.id))
  return {
    way,
    way_means: WAYS[way],
    // The model names the theme; code makes sure the board can count on it. Without one, the summary gives it.
    theme: themeOf(reply.theme) || themeOf(reply.summary),
    summary: clip(reply.summary, 240),
    why: clip(reply.why, 400),
    touches: (Array.isArray(reply.touches) ? reply.touches : []).map(String).filter((id) => ids.has(id)).slice(0, 6),
    needs: (Array.isArray(reply.needs) ? reply.needs : []).map((n) => clip(n, 140)).filter(Boolean).slice(0, 3),
    size: ["small", "medium", "large"].includes(reply.size) ? reply.size : null,
    note: "An AI assessment of this demonstration system. Not a quote and not a promise.",
  }
}

/** A feasibility note for something the product cannot do today. */
export async function feasibility({ request, reason, operations, rules = confirmedRules() }) {
  const text = await model(FEASIBILITY, {
    asked: clip(request, 500),
    front_door_said: clip(reason, 300),
    operations,
    confirmed_rules: rules.map((r) => ({ id: r.id, statement: r.statement })),
  }, { fixture: "FEASIBILITY_FIXTURE", max_tokens: 1200, note: true })
  return checkFeasibility(readJson(text), rules)
}

/** The ticket text for the team's board. It carries a reference, never who asked. */
export function ticketFor({ reference, represents, request, front_door, note }) {
  const lines = [
    `Asked through a visitor's agent, representing: ${represents}.`,
    `Reference: ${reference}`,
    "",
    `Request: ${clip(request, 500)}`,
    `Promotions & Pricing said: ${clip(front_door, 300)}`,
    "",
    `Way: ${note.way} (${note.way_means})`,
    ORDER,
    `Why: ${note.why}`,
    note.touches.length ? `Confirmed rules it touches: ${note.touches.join(", ")}` : "Confirmed rules it touches: none",
    note.needs.length ? `Needs first: ${note.needs.join("; ")}` : null,
    note.size ? `Size: ${note.size}` : null,
    "",
    note.note,
  ].filter((l) => l !== null)
  return { summary: clip(`Visitor request: ${note.summary || request}`, 120), description: lines.join("\n"), labels: ["playground", `way-${note.way}`], product: "promotions-pricing", ...(note.theme ? { theme: note.theme } : {}) }
}

/** A proposal from a requester who may look and propose. Written by code: the request, what it would call, and for a typed role what it would need. */
export function proposalTicket({ reference, represents, typed, request, front }) {
  const calls = [...new Set((front.plan ?? []).map((c) => `${c.method} ${String(c.path).split("?")[0]}`))]
  const u = front.understood
  const lines = [
    `Proposed through a visitor's agent, representing: ${represents}.`,
    `Reference: ${reference}`,
    "",
    `Proposal: ${clip(request, 500)}`,
    u ? `Understood as: ${clip(JSON.stringify(u), 300)}` : null,
    calls.length ? `It would take these calls: ${calls.join(", ")}` : null,
    "",
    typed ? "This role was typed by a visitor. The system has no such requester yet." : "This requester may look and propose. A brand's marketing team decides whether to start it.",
    typed ? rightsNeeded(front.plan) : null,
    "",
    "Nothing was prepared or changed.",
  ].filter((l) => l !== null)
  return { summary: clip(`${typed ? "Typed role" : "Proposal"}: ${represents}: ${request}`, 120), description: lines.join("\n"), labels: ["playground", "proposal", ...(typed ? ["typed-role"] : [])], product: "promotions-pricing" }
}

/** The words a product answered with, as they came: this is what the gate reads. */
export function answerText(front) {
  // `said` is the same answer in a model's words (wording.mjs). When it is there it is what gets passed on, so the gate reads it too.
  return [front?.said, front?.reason, front?.summary, ...(Array.isArray(front?.questions) ? front.questions : [])].filter((t) => typeof t === "string" && t.trim()).join(" ")
}

/** Sends a ticket to the board through the relay, when one is connected. Never throws: a missing ticket must not lose the note. */
export async function openTicket(ticket) {
  if (process.env.TICKET_FIXTURE) return JSON.parse(readFileSync(process.env.TICKET_FIXTURE, "utf8"))
  if (!process.env.TICKET_URL) return { created: false, why: "No ticket board is connected here." }
  if (isStopped()) return { created: false, why: "All agents are stopped." }
  try {
    const response = await fetch(process.env.TICKET_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" },
      body: JSON.stringify(ticket),
      signal: AbortSignal.timeout(20000),
    })
    const json = await response.json().catch(() => ({}))
    if (!response.ok || !json.key) return { created: false, why: json.error === "limit" ? "Today's limit for tickets is reached." : json.error === "not connected" ? "No ticket board is connected here." : "The ticket board did not answer." }
    return { created: true, key: clip(json.key, 20), times: Number.isInteger(json.times) ? json.times : 1, linked: (Array.isArray(json.linked) ? json.linked : []).filter((k) => typeof k === "string").slice(0, 3) }
  } catch { return { created: false, why: "The ticket board did not answer." } }
}

/** Asks, through the relay, for the job that opens the developer agent's draft pull requests to run now. Never throws. */
export async function startPullRequests() {
  if (!process.env.TICKET_URL || isStopped()) return { started: false }
  try {
    const response = await fetch(process.env.TICKET_URL, { method: "POST", headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" }, body: JSON.stringify({ action: "open-pull-requests" }), signal: AbortSignal.timeout(20000) })
    const json = await response.json().catch(() => ({}))
    return { started: response.ok && json.started === true }
  } catch { return { started: false } }
}

/** Asks, through the relay, for the address of the draft pull request of a branch in harbour-shop. Null while there is none. */
export async function findPullRequest(branch) {
  if (!process.env.TICKET_URL) return null
  try {
    const response = await fetch(process.env.TICKET_URL, { method: "POST", headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" }, body: JSON.stringify({ action: "find-pull-request", branch }), signal: AbortSignal.timeout(20000) })
    const json = await response.json().catch(() => ({}))
    return response.ok && typeof json.url === "string" ? json.url : null
  } catch { return null }
}

/** Asks the relay for one action, with the server's key. Returns its answer, or null. While all agents are stopped it passes on the server's log and nothing else. */
async function relay(body) {
  if (!process.env.TICKET_URL || (body.action !== "log" && isStopped())) return null
  try {
    const response = await fetch(process.env.TICKET_URL, { method: "POST", headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })
    return response.ok ? await response.json().catch(() => null) : null
  } catch { return null }
}

/**
 * The server's warnings and errors, sent on through the relay to its log (CloudWatch), where they can be read
 * without a way into this machine. Lines wait in a queue and go out once a minute, 50 at a time; the queue holds
 * at most 500, the oldest go first. Nothing is sent without a relay.
 */
export function makeRelayLog({ send = (lines) => relay({ action: "log", lines }), every = 60e3, max = 500 } = {}) {
  const queue = []
  // Each line names the machine and the process, so two servers or two processes acting at once show up.
  const who = `${hostname()}#${process.pid}`
  const add = (line) => { if (!process.env.TICKET_URL) return; queue.push(`${new Date().toISOString().slice(11, 19)} ${who} ${String(line).slice(0, 260)}`); if (queue.length > max) queue.splice(0, queue.length - max) }
  const flush = async () => { while (queue.length) { const batch = queue.splice(0, 50); if (!(await Promise.resolve(send(batch)).catch(() => null))) { queue.unshift(...batch); return } } }
  const timer = setInterval(() => flush().catch(() => {}), every); timer.unref?.()
  return { add, flush, queued: () => queue.length }
}

/** Puts lines in the log on AWS, which can be added to and not changed. True when they are there. */
export const keepOnAws = async (lines) => Number.isInteger((await relay({ action: "log", lines }))?.kept)

/** Marks on the boards that one ticket blocks another, through the relay. */
export const blockTicket = (blocker, blocked) => relay({ action: "block", blocker, blocked })

/** Moves a ticket to In Review, In Progress or Done, through the relay. Validated is a person's move. */
export const moveTicket = (key, to) => relay({ action: "move-ticket", key, to })

/** What people wrote on a ticket since a time, without the agent's own comments, and the ticket's status: { comments: [{ at, who, text }], status }, or null. */
export const readComments = async (key, since) => { const r = await relay({ action: "comments", key, since }); return Array.isArray(r?.comments) ? { comments: r.comments, status: r.status ?? null } : null }

/** Sets the check "Ticket validated" on a branch's draft in harbour-shop, and says whether it is open, merged or closed. */
export const reviewPull = (branch, key) => relay({ action: "review", branch, key })

/**
 * Has the relay set the check on the open pull requests in harbour-shop that are not the agent's own drafts, from
 * the ticket each title starts with: { checked: [{ number, key, status, check }] }, or null.
 */
export const reviewOthers = () => relay({ action: "review-others" })

/** A rule's ticket follows the rules desk: Validated after the desk's yes, back to In Review when set by hand. */
export const followRule = (key, confirmed) => relay({ action: "rule-ticket", key, confirmed })

/** What the receiving team's agent did with a handover, in plain words. */
export function handed(h) {
  const them = `${h.to_label}'s agent`
  const u = h.understood
  const what = u?.percentage != null ? ` (${u.percentage}% off for ${u.audience === "Members" ? "members" : "everyone"})` : ""
  switch (h.verdict) {
    case "accept": return h.state === "waiting"
      ? `${them} prepared it${what}, inside its team's own rules. It now waits in the inbox of ${h.to_label}: a person there confirms or declines. Switch to that role to see it.`
      : `${them} answered it.`
    case "questions": return `${them} needs to know more before it can prepare anything: ${(h.questions ?? []).map((x) => (typeof x === "string" ? x : x?.question ?? x?.text ?? "")).filter(Boolean).join(" ") || clip(h.reason, 300)}`
    case "refused": return `${them} said no: ${clip(h.reason, 300)}`
    case "people": return `${them} did not decide this by itself: ${clip(h.reason, 300)}`
    case "escalate": return `${them} cannot do this with the service as it is today: ${clip(h.reason, 300)}`
    default: return `${them} gave no answer I can pass on.`
  }
}

function plain(front) {
  // The product's answer in a model's words, when the product sent one. It passed the product's own checks (wording.mjs).
  if (typeof front.said === "string" && front.said.trim()) return clip(front.said, 700)
  if (front.proposal) return `No change was prepared. ${clip(front.reason, 400)}`
  const q = (front.questions ?? []).map((x) => (typeof x === "string" ? x : x?.question ?? x?.text ?? "")).filter(Boolean)
  switch (front.verdict) {
    case "accept":
      if (front.executed) return front.summary ? clip(typeof front.summary === "string" ? front.summary : front.summary.text ?? JSON.stringify(front.summary), 400) : "Promotions & Pricing answered."
      return "Promotions & Pricing can do this and prepared a plan. Nothing is carried out until you confirm it yourself."
    case "questions": return `Promotions & Pricing needs to know more: ${q.join(" ") || clip(front.reason, 300)}`
    case "people": return `Promotions & Pricing did not decide this by itself: ${clip(front.reason, 300)} People on the team decide.`
    case "refused": return `Promotions & Pricing said no: ${clip(front.reason, 300)}`
    case "escalate": return `The product cannot do this today: ${clip(front.reason, 300)}`
    default: return clip(front.reason, 300) || "Promotions & Pricing gave no answer I can pass on."
  }
}

/**
 * One turn of the conversation.
 *   role        { id, label }               whom the agent represents
 *   messages    [{ who: "you" | "agent", text }]   the conversation so far, the visitor's last message included
 *   product     set when the visitor picked the product themselves: a product's id, or "none"
 *   deps        { frontDoor(roleId, text), handOver({ to, from, request }), unplaced(entry), operations, reference, tickets }   the product's side, injected by the server
 *               (tickets: false keeps a QA run from opening a ticket on the board)
 * Returns { say, request?, sent?, lint?, routed?, front_door?, feasibility?, ticket? }.
 * `sent` stands next to every request the agent worded: true when it went to a service or to the developer agent,
 * false when it stayed here. The screen says "asked" only for what was sent.
 */
export async function turn(input, deps) {
  const out = await takeTurn(input, deps)
  return out.request ? { ...out, sent: !!out.front_door || !!out.routed?.change_request } : out
}

async function takeTurn({ role, messages, product = null }, deps) {
  // The conversation as the page sent it. The gate going out reads it whole: an answer means what its question asked.
  const talked = (Array.isArray(messages) ? messages : []).slice(-12)
  const conversation = talked.map((m) => ({ who: m.who === "agent" ? "you" : "the one you represent", said: clip(m.text, 600) }))
  if (!conversation.length || conversation.at(-1).who === "you") return { say: "Tell me what you want from another team's service, and I will put it to them in your name." }

  // A model sometimes answers in a form that cannot be read. One more try, then it is an error.
  const once = async () => readJson(await model(AGENT, { represents: role.label, conversation }, { fixture: "VISITOR_AGENT_FIXTURE" }))
  const reply = await once().catch((error) => { if (!error.unreadable) throw error; return once() })
  const say = clip(reply.say, 500)
  const request = clip(withoutAddresses(reply.request), 500)
  if (!request) return { say: say || "What exactly would you like me to ask?" }

  // Code holds what must be exact: nothing in the request that the visitor did not say.
  const visitorSaid = conversation.filter((m) => m.who !== "you").map((m) => m.said).join(" ")
  const added = addedByAgent(request, visitorSaid, role.label)
  if (added.numbers.length || added.brands.length) {
    const what = [added.numbers.length ? `a number you did not give me (${added.numbers.join(", ")})` : null, added.brands.length ? `a brand you did not name (${added.brands.join(", ")})` : null].filter(Boolean).join(" and ")
    return { request, routed: { hold: "added" }, added, say: `I was about to ask with ${what}, so I did not send it. Tell me what you mean${added.numbers.length ? ", with the number written in digits" : ""}.` }
  }

  // The gate on this side, going out: the request must not say or ask more than the visitor did. It reads the
  // visitor's words together with the agent's questions: "all" or "yes" says what the question offered.
  const outward = await checkOut({ conversation: talked, request, represents: role.label }).catch(() => null)
  const gates = outward ? { client_gate: { out: shown(outward, OUT) } } : {}
  if (holds(outward)) return { request, routed: { hold: "gate" }, ...gates, say: `${HELD[outward.on] ?? "Something in my request went beyond what you said"}, so I did not send it. Tell me again what you want, and I will ask exactly that.` }

  // 1. The visitor's side: typed questions, then code decides where it goes.
  const judged = await lint(request, role.label)
  const base = { request, ...gates, lint: { source: judged.source, questions: Object.fromEntries(Object.entries(LINT).map(([id, l]) => [id, l.q])), answers: judged.answers } }
  // What finds no product is kept for the team: it is what people ask for that nothing answers yet.
  const keep = (kind, node = null) => deps.unplaced?.({ kind, request, as: role.label, product: node?.id ?? null, product_label: node?.label ?? null, scores: judged.answers })
  // No ticket here. The assessing agent reads what found no agent, and writes a recommendation once
  // enough people ask for the same thing.
  const LATER = "I noted it. When more people ask for the same thing, the team gets a recommendation about it."
  if (product === "none") {
    keep("none")
    return { ...base, routed: { hold: "none" }, say: `Then no product covers this today. ${LATER}` }
  }
  let routed = route(judged.answers, { proposes: !!role.proposes, chosen: product })
  const asksChange = !role.typed && !role.proposes && !!deps.changeRequest && deps.tickets !== false && (judged.answers.asks_change ?? 0) >= HIGH
  if (routed.hold === "unclear" && asksChange) {
    // Two services stand out, and both take changes through the developer agent. It works out which team has to
    // change what, so the visitor is not asked to choose between them.
    const high = NODES.map((n) => ({ node: n, p: judged.answers[NODE_QUESTION[n.id]] ?? 0 })).filter((x) => x.p >= HIGH).sort((a, b) => b.p - a.p)
    if (high.length > 1 && high.every((x) => x.node.board && !x.node.front_door)) routed = { to: high[0].node }
  }
  if (routed.hold === "unclear") {
    keep("unclear")
    return { ...base, routed: { hold: "unclear" }, choices: [...NODES.map((n) => ({ id: n.id, label: n.label, agent: n.front_door })), { id: "none", label: "None of these" }], say: routed.reason }
  }
  if (routed.hold) return { ...base, routed: { hold: routed.hold }, say: routed.reason }
  if (!routed.to.front_door && routed.to.board && asksChange) {
    // A Harbour team asks for a change to the shop. The developer agent works out from the system itself which
    // team has to change what, and each part goes on that team's board. Nothing changes before that team says yes.
    const queued = await Promise.resolve(deps.changeRequest({ request, as: role.label, product: routed.to.id })).catch(() => null)
    if (queued?.queued) return { ...base, routed: { to: routed.to.id, label: routed.to.label, front_door: false, change_request: true, ref: queued.ref, ...(queued.trail ? { trail: queued.trail } : {}) }, say: `This asks for a change to the shop, so I gave it to the developer agent (reference ${queued.ref}). It reads how the system works now and works out which team has to change what: the shop's data is with Catalogue and stock, the pages are with Shop front. Each part goes on that team's board. Nothing changes until that team says yes.${queued.trail ? ` Follow it here: ${queued.trail}` : ""}` }
  }
  if (!routed.to.front_door) {
    keep("no-agent", routed.to)
    return { ...base, routed: { to: routed.to.id, label: routed.to.label, front_door: false }, say: `This is for ${routed.to.label}. That service has no agent yet, so I cannot ask it in your name. ${LATER}` }
  }

  // 2. The product's side: the product itself, as for anyone.
  const front = await deps.frontDoor(role.id, request)
  // The gate on this side, coming back: an answer may not instruct this agent, or ask for more than the request needs.
  const back = await checkBack({ request, answer: answerText(front) }).catch(() => null)
  const out = { ...base, ...(back ? { client_gate: { ...(outward ? { out: shown(outward, OUT) } : {}), back: shown(back, BACK) } } : {}), routed: { to: routed.to.id, label: routed.to.label, front_door: true, wants_new: routed.wants_new }, front_door: front }
  const lead = `I asked ${routed.to.label}, as ${role.label}${front.ref ? ` (reference ${front.ref})` : ""}: "${request}"`
  if (holds(back)) return { ...out, front_door: { id: front.id, verdict: front.verdict, withheld: true }, say: `${lead} ${routed.to.label} answered, but ${HELD[back.on] ?? "something in the answer was not an answer"}. I do not follow that and I do not pass it on. Nothing was changed.` }
  const care = cautions(back) ? " Read this answer with care: I am not sure all of it answers your question." : ""
  // It is another team's call: that team's agent gets it, handles it as its own, and it waits for a person there.
  if (front.proposal && front.hand_to && deps.handOver) {
    const handover = await deps.handOver({ to: front.hand_to, from: role.label, request })
    return { ...out, proposal: true, handover, say: `${lead} ${routed.to.label} answered: ${clip(front.said ?? front.reason, 400)} ${handed(handover)}` }
  }
  // A role nobody confirmed: the proposal goes to the team's board, with what the role would need.
  if (front.proposal) {
    const ticket = deps.tickets === false ? { created: false, why: "A QA run opens no ticket." } : await (deps.openTicket ?? openTicket)(proposalTicket({ reference: deps.reference, represents: role.label, typed: !!role.typed, request, front }))
    const where = ticket.created ? `It is on the team's board as ${ticket.key}.` : `It is not on a board (${ticket.why.replace(/\.$/, "")}).`
    return { ...out, proposal: true, ticket, say: `${lead} ${plain(front)} ${where} Nothing changes in the product until the team picks it up.` }
  }
  if (front.verdict !== "escalate") return { ...out, say: `${lead} ${plain(front)}${care}` }

  // The product cannot do it: a feasibility note, and a ticket when a board is connected.
  let note = null
  try { note = await feasibility({ request, reason: front.reason, operations: deps.operations }) } catch { note = null }
  if (!note) return { ...out, say: `${lead} ${plain(front)} I could not write a feasibility note for it just now.` }
  const ticket = deps.tickets === false ? { created: false, why: "A QA run opens no ticket." } : await (deps.openTicket ?? openTicket)(ticketFor({ reference: deps.reference, represents: role.label, request, front_door: front.reason, note }))
  const where = ticket.created ? `It is on the team's board as ${ticket.key}${ticket.times > 1 ? `, asked ${ticket.times} times now` : ""}.` : `It is not on a board (${ticket.why.replace(/\.$/, "")}).`
  const how = note.way === "none" ? "I do not think this is something to do here." : `It could be done as ${note.way_means}.`
  return { ...out, feasibility: note, ticket, say: `${lead} ${plain(front)} My note for the team: ${how} ${note.why} ${where} Nothing changes in the product until the team picks it up.` }
}
