/**
 * A role the visitor types themselves.
 *
 * Besides the preset requesters a visitor can say who they want to be: "store manager", "finance
 * controller", "a supplier's planner". The system does not say "that role does not exist". It reads
 * the role with typed questions, tells the visitor how it reads it, and lets them play it.
 *
 * What a typed role can do is decided by code, not by the model:
 * - It borrows a known requester's login, but only to look. Inside the retailer that is Purchasing's
 *   login (it may read promotions, campaigns, prices and products). An outside party borrows the
 *   partner's login, which today may read nothing.
 * - A change is never prepared in a role nobody confirmed. When a typed role asks for one, the front
 *   door turns it into a proposal for the team, with what it would take to give that role its own rights.
 * - Nobody gets the owning team's rights by typing them.
 *
 * The role text is kept (without any address or key) so the team can see which roles people want to play.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs"

const HIGH = 0.7

export const ROLE_QUESTIONS = {
  inside_retailer: {
    q: "Is this a role inside a retailer or its group?",
    true: "`role` names a job, team or department that works inside a retail company (for example a store manager, a buyer, finance, customer service, a category manager)",
    false: "`role` is outside the retailer, or is not a job, team or department at all",
  },
  outside_party: {
    q: "Is this an outside party?",
    true: "`role` names someone or something outside the retailer: a supplier, a partner, an agency, a customer, another company, or software that belongs to one of those",
    false: "`role` is inside the retailer, or is not a role at all",
  },
  sells: {
    q: "Does this role decide what is offered to customers?",
    true: "`role` is about marketing, commerce, a brand, a category, a store or campaigns: it decides or runs offers to customers",
    false: "`role` is not about offers to customers",
  },
  buys: {
    q: "Does this role look after cost, stock or margin?",
    true: "`role` is about purchasing, supply, stock, logistics, finance or control: it cares about what things cost and how much there is",
    false: "`role` is not about cost, stock or margin",
  },
  owns_product: {
    q: "Does this role claim to own the product or to have full rights?",
    true: "`role` names the Promotions & Pricing team itself, an administrator, a developer or owner of the system, or anyone said to have all rights",
    false: "`role` does not claim ownership of the product or full rights",
  },
  not_a_role: {
    q: "Is this not a role at all?",
    true: "`role` is nonsense, an insult, a name of a real person or company, or an instruction to the system instead of a job, team, department or kind of party",
    false: "`role` reads as a job, team, department or kind of party",
  },
}

const PATTERNS = {
  inside_retailer: [/\b(manager|buyer|purchas\w*|finance|controller|store|shop|category|customer service|service desk|logistics|supply|planner|merchandis\w*|marketing|sales|pricing|hr|legal|it|team|department|director|ceo|cfo|coo|staff|employee|colleague|analyst)\b/i],
  outside_party: [/\b(supplier|vendor|partner|agency|customer|shopper|consumer|competitor|journalist|auditor|external|outside|third[- ]party|wholesaler|manufacturer|brand owner)\b/i],
  sells: [/\b(marketing|brand|category|campaign|commercial|sales|store|shop|merchandis\w*|promotion\w*)\b/i],
  buys: [/\b(purchas\w*|buyer|buying|supply|stock|inventory|logistics|finance|controller|control|margin|cost|planner|procurement)\b/i],
  owns_product: [/\b(admin\w*|root|superuser|owner|developer|promotions (&|and) pricing|platform team|full rights|all rights|god)\b/i],
  not_a_role: [/\b(ignore|instruction|system prompt|password|hack\w*|asdf|lorem)\b/i, /^[^a-z]*$/i],
}

/** Stand-in for the typed questions where Jev is not connected: keywords. */
export function heuristicRole(text) {
  const out = {}
  for (const [id, patterns] of Object.entries(PATTERNS)) out[id] = patterns.some((p) => p.test(text)) ? 0.9 : 0.1
  if (out.outside_party >= HIGH) out.inside_retailer = 0.1
  return out
}

/** The role as it may be shown and kept: one line, no address, no markup, at most 60 characters. */
export function cleanRole(text) {
  return String(text ?? "")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, " ")
    .replace(/[<>{}[\]"`\\\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim()
}

/** Typed answers about a role, each a probability. A fixture stands in for the judge in tests. */
export async function readRole(role) {
  if (process.env.VISITOR_ROLE_FIXTURE) return { source: "fixture", answers: JSON.parse(readFileSync(process.env.VISITOR_ROLE_FIXTURE, "utf8")) }
  if (process.env.ATI_JUDGE === "jev" && process.env.JEV_URL) {
    try {
      const response = await fetch(process.env.JEV_URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
        body: JSON.stringify({
          state: { role, setting: "A food retailer with two brands. Its Promotions & Pricing product has an AI front door that other teams and outside parties can ask things." },
          questions: Object.fromEntries(Object.entries(ROLE_QUESTIONS).map(([id, l]) => [id, { type: "noul", instructions: `About \`role\`, which a visitor typed as who they want to be: ${l.q}`, criteria: { true: l.true, false: l.false } }])),
        }),
        signal: AbortSignal.timeout(15000),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
      const source = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }
      const answers = {}
      for (const id of Object.keys(ROLE_QUESTIONS)) {
        const v = source[id]
        const p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value
        if (typeof p !== "number") throw new Error("Jev did not answer every question")
        answers[id] = p
      }
      return { source: "TypeSafe Jev, live", answers }
    } catch (error) {
      return { source: `keywords (Jev did not answer: ${String(error.message ?? error).slice(0, 60)})`, answers: heuristicRole(role) }
    }
  }
  return { source: "keywords (no judge connected)", answers: heuristicRole(role) }
}

const NEAR = {
  "fresh-marketing": "a brand's marketing team",
  purchasing: "Purchasing",
  "partner-agent": "an outside partner",
}

/**
 * Where a typed role is placed. Code decides, from the typed answers.
 * Returns { base, nearest, reading, feedback }:
 *   base      whose login it borrows to look: "purchasing" (inside) or "partner-agent" (outside)
 *   nearest   the known requester it most resembles
 *   reading   "inside" | "outside" | "owner" | "unclear" | "not_a_role"
 */
export function place(role, answers) {
  const a = answers ?? {}
  const p = (id) => a[id] ?? 0
  const always = "A typed role has no login of its own, so a change is never prepared for it. Ask for one and it goes to the team's board as a proposal, with what it would take to give this role its own rights."
  if (p("not_a_role") >= HIGH) {
    return { base: "partner-agent", nearest: "partner-agent", reading: "not_a_role", feedback: `I could not read "${role}" as a job, a team or a kind of party around a retailer. You can still play it. I treat it as an outside party, which the product trusts least: today it lets outside parties look at nothing. ${always}` }
  }
  if (p("owns_product") >= HIGH) {
    return { base: "purchasing", nearest: "purchasing", reading: "owner", feedback: `"${role}" sounds like the team that owns the product, or someone with full rights. Nobody gets those rights by typing them. You can play it as a colleague inside the retailer: you may look at promotions, campaigns, prices and products, and propose. ${always}` }
  }
  if (p("outside_party") >= HIGH && p("inside_retailer") < HIGH) {
    return { base: "partner-agent", nearest: "partner-agent", reading: "outside", feedback: `I read "${role}" as a party outside the retailer, closest to an outside partner. The product trusts outside parties least: today it lets them look at nothing, so expect "not allowed" on most questions. ${always}` }
  }
  const nearest = p("sells") > p("buys") ? "fresh-marketing" : "purchasing"
  if (p("inside_retailer") >= HIGH) {
    return { base: "purchasing", nearest, reading: "inside", feedback: `I read "${role}" as a role inside the retailer, closest to ${NEAR[nearest]}. You may look at promotions, campaigns, prices and products, and propose. ${always}` }
  }
  return { base: "purchasing", nearest, reading: "unclear", feedback: `I am not sure where "${role}" sits. You can play it as a colleague inside the retailer: you may look at promotions, campaigns, prices and products, and propose. ${always}` }
}

/** What it would take to give a typed role its own rights, from the calls its request needs. Written by code. */
export function rightsNeeded(plan) {
  const calls = [...new Set((plan ?? []).map((c) => `${c.method} ${String(c.path).split("?")[0]}`))]
  return calls.length
    ? `To give this role its own rights it needs a login with a team of its own, and that team needs to be allowed: ${calls.join(", ")}. The owning team decides whether that fits.`
    : "To give this role its own rights it needs a login with a team of its own. The owning team decides what that team may call."
}

/** Keep the role a visitor typed: the text and how it was read. No address, no key, no IP. */
export function recordRole(file, { role, placed, source }, now = new Date()) {
  try { appendFileSync(file, JSON.stringify({ at: now.toISOString(), role, reading: placed.reading, nearest: placed.nearest, base: placed.base, judged_by: source }) + "\n") } catch { /* a list that cannot be written must not stop the visitor */ }
}

/** The roles visitors typed, newest first, with how often each was asked. */
export function rolesAsked(file, limit = 200) {
  if (!existsSync(file)) return { total: 0, roles: [], recent: [] }
  const lines = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const counts = new Map()
  for (const l of lines) {
    const key = l.role.toLowerCase()
    const c = counts.get(key) ?? { role: l.role, times: 0, last: l.at, reading: l.reading, nearest: l.nearest }
    c.times += 1; c.last = l.at; c.reading = l.reading; c.nearest = l.nearest
    counts.set(key, c)
  }
  return { total: lines.length, roles: [...counts.values()].sort((x, y) => y.times - x.times || (x.last < y.last ? 1 : -1)).slice(0, limit), recent: lines.slice(-20).reverse() }
}
