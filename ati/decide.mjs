/**
 * Code decides. Given the judge's answers (or a typed agent request), this
 * turns a request into one of:
 *
 *   accept    – a plan of real API calls, all inside the contract
 *   questions – something the plan needs is missing
 *   people    – the judge is unsure (0.30–0.70): humans decide
 *   escalate  – the contract cannot express it: goes to the backlog
 *   refused   – a fixed rule says no
 */
import { readPeriod, readPercentage } from "./request-words.mjs"

// The two bands of the judge's answers. They are set in the cockpit; without one they are 0.30 and 0.70.
let bandsNow = () => ({ low: 0.3, high: 0.7 })
/** Lets the cockpit say where the bands lie: fn() => { low, high }. */
export function useBands(fn) { bandsNow = fn }

// ---- Request → parameters --------------------------------------------------

// What the words leave open comes back as a question, so nothing is guessed (request-words.mjs).
function fromText(text, now) {
  const pct = readPercentage(text), when = readPeriod(text, now)
  const audience = /\b(members?|leden|loyalty)\b/i.test(text) ? "Members" : /\b(everyone|all customers|iedereen)\b/i.test(text) ? "everyone" : null
  return { p: { percentage: pct.value, ...(pct.pays != null ? { pays: pct.pays } : {}), audience, period: when.period }, ask: { percentage: pct.question, period: when.question } }
}

/** A typed request from another agent. Same decision path, no guessing. */
function fromAgent(json, now) {
  const given = json.period?.starts_at && json.period?.ends_at
    ? { period: { starts_at: json.period.starts_at, ends_at: json.period.ends_at, label: json.period.label ?? "given period" } }
    : json.period?.phrase ? readPeriod(String(json.period.phrase), now) : { period: null }
  return {
    p: { percentage: typeof json.percentage === "number" ? json.percentage : null, audience: json.audience ?? null, period: given.period },
    ask: { period: given.question },
  }
}

// ---- Decision --------------------------------------------------------------

const READS = [
  [/\bpromotions?\b/i, "/admin/promotions", "promotions"],
  [/\bcampaigns?\b/i, "/admin/campaigns", "campaigns"],
  [/\b(customer )?groups?\b/i, "/admin/customer-groups", "customer groups"],
  [/\b(products?|catalogue)\b/i, "/admin/products", "products"],
]

const ONLY_EVERYTHING = "This asks for a discount on particular products only. The service can give a discount on everything a brand sells, and it cannot limit one to a product today. It goes to the Promotions & Pricing backlog, with this request as evidence."

export function decide({ text, agent, answers, requester, contract, products = null, bands = null, now = new Date() }) {
  const { low: LOW, high: HIGH } = bands ?? bandsNow()
  const intent = agent?.intent
  const a = answers ?? {}
  const unsure = (p) => p > LOW && p < HIGH

  if (!agent) {
    if (a.asks_personal_data >= HIGH) {
      return { verdict: "refused", reason: `Fixed rule in the contract: ${contract.fixed_rules.personal_data}` }
    }
    if (a.contradictory >= HIGH) {
      return { verdict: "questions", questions: ["The request seems to contradict itself. What exactly should happen?"] }
    }
    if ([a.asks_discount, a.asks_read, a.asks_personal_data].some(unsure) && !(a.asks_discount >= HIGH || a.asks_read >= HIGH)) {
      return { verdict: "people", reason: `TypeSafe is not sure what is being asked (an answer between ${LOW.toFixed(2)} and ${HIGH.toFixed(2)}).` }
    }
  }

  if (intent === "create_discount" || (!agent && a.asks_discount >= HIGH)) {
    // A discount on some products only is something this service cannot give yet: it can only discount
    // everything a brand sells. It says so. It does not quietly prepare the wider discount instead.
    const some = agent ? [agent.products, agent.product, agent.product_group].some((v) => (Array.isArray(v) ? v.length > 0 : !!v)) : a.names_products >= HIGH
    // Unless the products were picked from the shop's own list and checked (translate.mjs): then code limits the discount to them.
    const only = !agent && Array.isArray(products) && products.length ? products : null
    if (some && !only) return { verdict: "escalate", kind: "product", reason: ONLY_EVERYTHING }
    if (!agent && !only && unsure(a.names_products)) return { verdict: "people", reason: "TypeSafe is not sure whether this discount is meant for particular products only (an answer between 0.30 and 0.70). The service can only give a discount on everything a brand sells." }
    const { p, ask } = agent ? fromAgent(agent, now) : fromText(text, now)
    const questions = []
    if (p.percentage == null) questions.push(ask.percentage ?? "How much discount, as a percentage?")
    if (!p.audience) questions.push("For whom: members, or everyone?")
    if (!p.period) questions.push(ask.period ?? "From when until when?")
    if (questions.length) return { verdict: "questions", questions, understood: p }

    const brand = requester.brand
    const stamp = p.period.starts_at.slice(0, 10).replaceAll("-", "")
    const code = `${(brand ?? requester.team).toUpperCase()}-${p.audience === "Members" ? "MEMBERS" : "ALL"}-${p.percentage}-${stamp}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
    return {
      verdict: "accept",
      capability: only ? "time-boxed percentage discount on some products" : "time-boxed percentage discount",
      understood: only ? { ...p, products: only.map((x) => x.title) } : p,
      // Built by code from the contract. `{{...}}` is filled from an earlier step.
      plan: [
        ...(p.audience === "Members"
          ? [{ method: "GET", path: "/admin/customer-groups", query: { name: "Members", fields: "id,name" }, save: { group_id: "customer_groups.0.id" }, why: "Find the Members group" }]
          : []),
        {
          method: "POST",
          path: "/admin/promotions",
          why: "Create the promotion and its campaign in one call",
          body: {
            code,
            type: "standard",
            status: "active",
            is_automatic: true,
            campaign: {
              name: `${p.percentage}% off ${only ? `${only.map((x) => x.title).join(", ").slice(0, 60)} ` : ""}for ${p.audience === "Members" ? "members" : "everyone"}`,
              campaign_identifier: code.toLowerCase(),
              starts_at: p.period.starts_at,
              ends_at: p.period.ends_at,
            },
            application_method: { type: "percentage", value: p.percentage, target_type: "items", allocation: "across", ...(only ? { target_rules: [{ attribute: "items.product.id", operator: "in", values: only.map((x) => x.id) }] } : {}) },
            rules: [
              ...(p.audience === "Members" ? [{ attribute: "customer.groups.id", operator: "in", values: ["{{group_id}}"] }] : []),
              ...(requester.sales_channel_id ? [{ attribute: "sales_channel_id", operator: "in", values: [requester.sales_channel_id] }] : []),
            ],
          },
        },
      ],
    }
  }

  if (intent === "change_product") {
    // A request to change the product, not to use it. The API cannot be asked to do this; the owning team has to.
    return {
      verdict: "escalate",
      kind: "change",
      reason: "This asks for a change to the product, not for a use of it. It goes to the Promotions & Pricing backlog, with what the explorer saw as evidence.",
    }
  }

  if (intent === "read" || (!agent && a.asks_read >= HIGH)) {
    const subject = agent?.resource ?? text
    const hit = READS.find(([pattern]) => pattern.test(subject))
    if (hit) {
      return {
        verdict: "accept",
        capability: `read ${hit[2]}`,
        plan: [{ method: "GET", path: hit[1], query: { limit: 20 }, why: `List ${hit[2]}` }],
      }
    }
  }

  return {
    verdict: "escalate",
    reason: "The contract has no way to express this. It goes to the Promotions & Pricing backlog, with this request as evidence.",
  }
}

/**
 * A plan the API would accept is still held to what the owning team confirmed.
 * The judge says how likely each rule is broken; these bands decide.
 */
export function againstRules(rules, probabilities, bands = null) {
  const { low: LOW, high: HIGH } = bands ?? bandsNow()
  const broken = rules.filter((_, i) => probabilities[i] >= HIGH)
  if (broken.length) return { verdict: "refused", reason: `The owning team confirmed a rule that this request would break: "${broken[0].statement}" The API itself would still accept it today; ATI holds to what the team means.` }
  const unsure = rules.filter((_, i) => probabilities[i] > LOW)
  if (unsure.length) return { verdict: "people", reason: `TypeSafe is not sure whether this stays within a rule the owning team confirmed: "${unsure[0].statement}" People decide.` }
  return null
}
