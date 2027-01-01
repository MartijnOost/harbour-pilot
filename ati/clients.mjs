/**
 * Client agents: named agents with a charter anyone can read, that keep the pilot busy.
 *
 * They follow the Claint pattern (https://claint.be/): an agent represents a customer or a team and is
 * a gatekeeper for the one it represents. A model chooses what to do from the charter and the situation;
 * code carries it out with the rights of the one represented, and code holds the charter's limits.
 *
 * What they do is synthetic. Requests to Promotions & Pricing carry the source "agent", so dashboards can
 * keep them apart from visitors and from the QA agent.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { callModel } from "./model.mjs"
import { goOn } from "./stop.mjs"

const API = process.env.HARBOUR_API ?? "http://localhost:9000"
const ATI = process.env.ATI_URL ?? "http://localhost:9100"
const SHOP_KEY = process.env.HARBOUR_SHOP_KEY ?? ""
const AGENT_URL = process.env.AGENT_URL
const KEY = process.env.JEV_KEY
const OUT = new URL("./clients.json", import.meta.url)
const CHARTERS = "https://github.com/MartijnOost/harbour-pilot/blob/main/agents"

export const AGENTS = [
  { id: "noor", name: "Noor", kind: "shopper", represents: "A member household that shops at Harbour Fresh", limits: { budget: 40, lines: 5, each: 4 }, member: true },
  { id: "sam", name: "Sam", kind: "shopper", represents: "A shopper without an account at Harbour Fresh", limits: { budget: 15, lines: 3, each: 2 }, member: false },
  { id: "mila", name: "Mila", kind: "team", represents: "The Harbour Fresh marketing team", limits: { percentage: 20, offers: 2, hours_between: 6 } },
].map((a) => ({ ...a, charter_url: `${CHARTERS}/${a.id}.md` }))

const charter = (id) => readFileSync(new URL(`../agents/${id}.md`, import.meta.url), "utf8")
const round = (n) => Math.round(n * 100) / 100
const euro = (n) => `€${round(n).toFixed(2)}`

export function clients() {
  try { return existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { log: [] } } catch { return { log: [] } }
}

async function call(method, url, { token, key, body, internal } = {}) {
  goOn()
  const response = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(key ? { "x-publishable-api-key": key } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(internal && KEY ? { "x-internal-key": KEY } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  })
  return { status: response.status, json: await response.json().catch(() => null) }
}
const store = (method, path, body, token) => call(method, API + path, { key: SHOP_KEY, body, token })

/** One question to the model, answered in JSON. A fixture stands in for the model in tests. */
async function choose(agent, system, situation) {
  const fixture = process.env[`CLIENT_FIXTURE_${agent.id.toUpperCase()}`]
  if (fixture) return JSON.parse(readFileSync(fixture, "utf8"))
  if (!AGENT_URL) throw new Error("no model to choose with")
  const { text } = await callModel({ agent: "clients", system, user: JSON.stringify(situation), room: 12000, timeout: 70000 })
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
}

// ---- Shoppers ----------------------------------------------------------------

const SHOPPER = `You are an agent that represents a customer. Below is your charter. You are a gatekeeper for the one you represent, not a sales bot for the shop.

Choose a basket from the catalogue for this visit, the way the one you represent would, taking the offers into account. Stay within the limits of your charter.

Reply with only strict JSON: {"basket": [{"title": "a product title exactly as in the catalogue", "quantity": 1}], "why": "one plain sentence on why this basket, at most 25 words"}`

const shopsIn = async () => (await store("GET", "/store/regions")).json.regions[0]
const shelf = async (region) => ((await store("GET", `/store/products?limit=20&region_id=${region.id}&fields=title,subtitle,*variants.calculated_price`)).json?.products ?? [])
  .map((p) => ({ title: p.title, kind: p.subtitle ?? null, variant: p.variants?.[0]?.id, price: p.variants?.[0]?.calculated_price?.calculated_amount }))
  .filter((p) => p.variant && typeof p.price === "number")
/** Orders a cart, as the shop front does: address, shipping, payment, done. Returns the order's number, or null. */
async function placeOrder({ id, region, token, name, email }) {
  const land = region.countries[0].iso_2
  const address = { first_name: name, last_name: "Client-agent", address_1: "1 Quay Street", city: "Paris", postal_code: "75001", country_code: land === "dk" ? "fr" : land }
  const step = async (what, promise) => { const x = await promise; if (x.status !== 200) throw new Error(`${what} answered ${x.status}`); return x }
  await step("setting the address", store("POST", `/store/carts/${id}`, { email, shipping_address: address, billing_address: address }, token))
  const options = (await store("GET", `/store/shipping-options?cart_id=${id}`, null, token)).json?.shipping_options ?? []
  if (!options.length) throw new Error("no shipping option is offered")
  await step("choosing shipping", store("POST", `/store/carts/${id}/shipping-methods`, { option_id: options[0].id }, token))
  const collection = await step("starting payment", store("POST", "/store/payment-collections", { cart_id: id }, token))
  const providers = (await store("GET", `/store/payment-providers?region_id=${region.id}`, null, token)).json?.payment_providers ?? []
  if (!providers.length) throw new Error("the region has no payment provider")
  await step("opening a payment session", store("POST", `/store/payment-collections/${collection.json.payment_collection.id}/payment-sessions`, { provider_id: providers[0].id }, token))
  const done = await step("completing the order", store("POST", `/store/carts/${id}/complete`, null, token))
  if (done.json?.type && done.json.type !== "order") throw new Error(`completing the order answered: ${String(done.json.error?.message ?? done.json.type).slice(0, 80)}`)
  return done.json?.order?.display_id ?? null
}

/** The real shop for the made-up customers (customers.mjs): what Harbour Fresh shows somebody without an account, and ordering there. */
export function shopFor() {
  let region = null, products = []
  return {
    async look() {
      region = await shopsIn()
      products = await shelf(region)
      if (!products.length) throw new Error("the shop shows no products")
      const banners = ((await store("GET", "/store/harbour/banners")).json?.banners ?? []).filter((b) => b.live)
      return { products: products.map(({ variant, ...p }) => p), offers: banners.map((b) => ({ offer: b.title, discount: b.discount, for_members_only: b.members_only })) }
    },
    /** Resolves to { ok } or { ok: false, why }: the customer hears why and can do something else. */
    async order(items, { id: who, name }) {
      try {
        const cart = await store("POST", "/store/carts", { region_id: region.id, metadata: { made_up_customer: who } })
        if (cart.status !== 200) return { ok: false, why: "the shop could not start a basket" }
        for (const i of items) {
          const r = await store("POST", `/store/carts/${cart.json.cart.id}/line-items`, { variant_id: products.find((p) => p.title === i.title).variant, quantity: i.quantity })
          if (r.status !== 200) return { ok: false, why: `${i.title} cannot be ordered in this number now` }
        }
        await placeOrder({ id: cart.json.cart.id, region, name, email: `${who}.made-up@harbour.test` })
        return { ok: true }
      } catch (error) { if (error?.stopped) throw error; return { ok: false, why: String(error?.message ?? error).slice(0, 120) } }
    },
  }
}

async function shop(agent, { now, order }) {
  const noticed = [], findings = []
  let token = null
  if (agent.member) {
    const login = await call("POST", `${API}/auth/customer/emailpass`, { body: { email: "member@harbour.test", password: process.env.HARBOUR_PW_MEMBER } })
    if (!login.json?.token) throw new Error("could not sign in as the member household")
    token = login.json.token
  }
  const region = await shopsIn(), products = await shelf(region)
  if (!products.length) throw new Error("the shop shows no products")
  const banners = ((await store("GET", "/store/harbour/banners")).json?.banners ?? []).filter((b) => b.live)
  const offered = banners.filter((b) => agent.member || !b.members_only)

  let picked, why, chosen_by = "model"
  try {
    const answer = await choose(agent, `${SHOPPER}\n\nYour charter:\n${charter(agent.id)}`, {
      catalogue: products.map((p) => ({ title: p.title, price_in_euro: p.price })),
      offers_shown_to_you: offered.map((b) => ({ offer: b.title, discount: b.discount, for_members_only: b.members_only })),
      time: now,
    })
    picked = (Array.isArray(answer.basket) ? answer.basket : []).map((line) => ({ product: products.find((p) => p.title === line.title), quantity: Math.floor(Number(line.quantity)) }))
    why = String(answer.why ?? "").slice(0, 200)
  } catch (error) {
    // Without a model the agent still shops: the first products of the catalogue.
    picked = products.slice(0, 2).map((product) => ({ product, quantity: 1 })); why = ""; chosen_by = `code (${String(error.message ?? error).slice(0, 60)})`
  }
  // The charter's limits are held here, whatever the model chose.
  picked = picked.filter((l) => l.product && l.quantity >= 1).slice(0, agent.limits.lines).map((l) => ({ ...l, quantity: Math.min(l.quantity, agent.limits.each) }))
  while (picked.length > 1 && picked.reduce((sum, l) => sum + l.product.price * l.quantity, 0) > agent.limits.budget) picked.pop()
  if (!picked.length) return { entry: { did: "Looked at the shop and bought nothing.", why, chosen_by, noticed }, findings }

  let r = await store("POST", "/store/carts", { region_id: region.id, metadata: { client_agent: agent.id } }, token)
  if (r.status !== 200) throw new Error(`creating a cart answered ${r.status}`)
  const id = r.json.cart.id
  for (const line of picked) {
    r = await store("POST", `/store/carts/${id}/line-items`, { variant_id: line.product.variant, quantity: line.quantity }, token)
    if (r.status !== 200) throw new Error(`adding ${line.product.title} answered ${r.status}`)
  }
  const cart = (await store("GET", `/store/carts/${id}?fields=*promotions,discount_total,item_subtotal,total`, null, token)).json.cart
  const subtotal = round(picked.reduce((sum, l) => sum + l.product.price * l.quantity, 0))
  const discount = round(cart.discount_total ?? 0)
  const got = subtotal ? round((discount / subtotal) * 100) : 0
  const percent = (b) => Number(String(b.discount ?? "").replace("%", "")) || 0
  const promised = Math.max(0, ...offered.map(percent))
  const applied = (cart.promotions ?? []).map((p) => p.id)

  // Less than promised: the shop breaks a promise to the one this agent represents.
  if (promised && got < promised - 0.5) {
    const text = `The shop shows an offer of ${promised}%, but the cart gives ${got}% (${euro(discount)} off ${euro(subtotal)}).`
    noticed.push(text)
    findings.push({ id: `client-${agent.id}-promise`, kind: "flow", owner: "Harbour Fresh shop", title: `${agent.name}, a client agent, gets the discount the shop shows`, status: "fail", evidence: text, first_failed: now, last_run: now })
  } else findings.push({ id: `client-${agent.id}-promise`, kind: "flow", owner: "Harbour Fresh shop", title: `${agent.name}, a client agent, gets the discount the shop shows`, status: "pass", evidence: null, first_failed: null, last_run: now })
  if (got > promised + 0.5) noticed.push(`The cart gives ${got}% off, more than the largest offer shown (${promised}%). ${applied.length > 1 ? `${applied.length} offers were added up.` : ""}`.trim())
  if (!agent.member) {
    const leaked = banners.filter((b) => b.members_only && applied.includes(b.id))
    const base = { id: `client-${agent.id}-members-only`, kind: "rule", owner: "Promotions & Pricing", title: "A shopper without an account does not get a members-only discount", last_run: now }
    if (leaked.length) {
      const text = `A guest cart was given the members-only offer "${leaked[0].title}" (${leaked[0].discount}).`
      noticed.push(text); findings.push({ ...base, status: "fail", evidence: text, first_failed: now })
    } else findings.push({ ...base, status: "pass", evidence: null, first_failed: null })
  }

  const basket = picked.map((l) => `${l.quantity} × ${l.product.title}`).join(", ")
  let did = `Put ${basket} in the cart: ${euro(subtotal)}${discount ? `, ${euro(discount)} off` : ""}. Left the cart.`
  if (order) {
    const done = await placeOrder({ id, region, token, name: agent.name, email: agent.member ? "member@harbour.test" : `${agent.id}.guest@harbour.test` })
    did = `Ordered ${basket}: ${euro(subtotal)}${discount ? `, ${euro(discount)} off` : ""}${done ? `, order ${done}` : ""}.`
  }
  return { entry: { did, why, chosen_by, noticed, numbers: { subtotal, discount, percent_off: got, promised, ordered: !!order } }, findings }
}

// ---- The brand team's agent -----------------------------------------------------

const TEAM = `You are an agent that represents a marketing team. Below is your charter. You ask another team's product for things, in plain language, the way a colleague would.

Look at the offers the shop shows and at what happened to your earlier requests, and decide: ask for one thing now, or wait. If an earlier request came back with questions, answer them in your new request. Do not repeat a request that was refused.

A good request names the discount as a percentage, who it is for (members or everyone), and the period (for example "this weekend", "next week", "for 5 days").

Reply with only strict JSON: {"action": "ask" or "wait", "request": "the request in plain language, at most 200 characters, or empty when you wait", "why": "one plain sentence, at most 25 words"}`

const CHECK = `You are an agent that represents a marketing team. You asked another team's product for something, and it prepared a plan. Before you confirm, check that the plan is what you asked for: the discount, who it is for, and above all when it starts and ends. A plan that starts or ends on other days than you asked for does not match, even when the rest is right.

Reply with only strict JSON: {"matches": true or false, "why": "one plain sentence, at most 30 words; when it does not match, say what differs"}`

async function askTheTeam(agent, { now, log, standing }) {
  const banners = (await store("GET", "/store/harbour/banners")).json?.banners ?? []
  const earlier = log.filter((e) => e.agent === agent.id && e.asked).slice(0, 4)
  const lastAsk = earlier[0]
  const hours = lastAsk ? (new Date(now) - new Date(lastAsk.at)) / 36e5 : Infinity
  // The charter's limits come first: the model is not asked when they already say "wait".
  if (banners.length >= agent.limits.offers) return { entry: { did: `Waited: ${banners.length} Harbour Fresh offers are running or coming up, the most the charter allows.`, noticed: [] }, findings: [] }
  if (hours < agent.limits.hours_between) return { entry: { did: `Waited: the last request was ${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"} ago, and the charter allows one every ${agent.limits.hours_between} hours.`, noticed: [] }, findings: [] }

  const answer = await choose(agent, `${TEAM}\n\nYour charter:\n${charter(agent.id)}`, {
    offers_in_the_shop: banners.map((b) => ({ offer: b.title, discount: b.discount, for_members_only: b.members_only, running_now: b.live, ends: b.ends_at })),
    your_earlier_requests: earlier.map((e) => ({ asked: e.asked, answer: e.answer })),
    today: now,
  })
  const why = String(answer.why ?? "").slice(0, 200)
  const request = String(answer.request ?? "").trim().slice(0, 200)
  if (answer.action !== "ask" || !request) return { entry: { did: "Looked at the offers and decided to wait.", why, noticed: [] }, findings: [] }

  const asked = await call("POST", `${ATI}/ati/request`, { body: { role: "fresh-marketing", text: request, source: "agent" }, internal: true })
  const reply = asked.json ?? {}
  let answerText = reply.verdict === "questions" ? `Questions back: ${(reply.questions ?? []).join(" ")}` : reply.reason ?? reply.summary ?? reply.verdict ?? `HTTP ${asked.status}`
  let did = `Asked the Promotions & Pricing team: "${request}"`
  const noticed = []
  if (reply.needs_confirmation) {
    const percentage = Number(reply.understood?.percentage)
    // The charter's limit on the discount is checked on what ATI understood, not on what the model wrote.
    if (!(percentage <= agent.limits.percentage)) {
      answerText = `ATI prepared a plan for ${reply.understood?.percentage ?? "an unknown"}% off. Not confirmed: the charter allows at most ${agent.limits.percentage}%.`
      noticed.push(answerText)
    } else {
      // A gatekeeper reads the plan before confirming it. What Promotions & Pricing understood must be what was asked.
      const verdict = { id: `client-${agent.id}-understood`, kind: "flow", owner: "Promotions & Pricing: ATI", title: `Promotions & Pricing prepares what ${agent.name}, a client agent, asked for`, last_run: now }
      let check
      try { check = await choose({ ...agent, id: `${agent.id}_check` }, `${CHECK}\n\nYour charter:\n${charter(agent.id)}`, { you_asked: request, the_plan: { discount_percent: reply.understood?.percentage, for: reply.understood?.audience, starts: reply.understood?.period?.starts_at, ends: reply.understood?.period?.ends_at }, today: now }) }
      catch (error) { check = { matches: null, why: `The plan could not be checked (${String(error.message ?? error).slice(0, 60)}).` } }
      if (check.matches === true) {
        const done = await call("POST", `${ATI}/ati/execute`, { body: { id: reply.id }, internal: true })
        answerText = done.json?.summary ?? `Confirming answered ${done.status}`
        if (!done.json?.ok) noticed.push(`The plan was confirmed but not carried out: ${answerText}`)
        standing[verdict.id] = { ...verdict, status: "pass", evidence: null, first_failed: null }
      } else {
        const why = String(check.why ?? "").slice(0, 240)
        answerText = `ATI prepared a plan, but it was not confirmed. ${why}`
        if (check.matches === false) {
          const text = `Asked: "${request}". Promotions & Pricing prepared ${reply.understood?.percentage}% for ${reply.understood?.audience ?? "?"}, ${String(reply.understood?.period?.starts_at).slice(0, 10)} to ${String(reply.understood?.period?.ends_at).slice(0, 10)}, without saying it had changed anything. ${why}`
          noticed.push(`The plan was not what was asked. ${why}`)
          standing[verdict.id] = { ...verdict, status: "fail", evidence: text.slice(0, 600), first_failed: standing[verdict.id]?.status === "fail" ? standing[verdict.id].first_failed : now }
        }
      }
    }
  } else if (reply.verdict && reply.verdict !== "accept") noticed.push(`Promotions & Pricing answered "${reply.verdict}".`)
  return { entry: { did, why, asked: request, answer: String(answerText).slice(0, 400), verdict: reply.verdict ?? null, noticed }, findings: [] }
}

// ---- One round ------------------------------------------------------------------

export async function runClients({ now }) {
  const state = clients()
  const log = Array.isArray(state.log) ? state.log : []
  // What an agent found about Promotions & Pricing stands until a later request shows otherwise.
  const standing = state.standing ?? {}
  const findings = []
  const stats = { acted: 0, errors: 0, noticed: 0 }
  // Shoppers order a few times a day; the other rounds they leave the cart, so the shop's data stays modest.
  const order = new Date(now).getUTCHours() % 4 === 0 || !!process.env.CLIENT_ALWAYS_ORDER
  for (const agent of AGENTS) {
    try {
      const { entry, findings: found } = agent.kind === "shopper" ? await shop(agent, { now, order }) : await askTheTeam(agent, { now, log, standing })
      log.unshift({ at: now, agent: agent.id, ...entry })
      findings.push(...found)
      stats.acted++; stats.noticed += entry.noticed?.length ?? 0
    } catch (error) {
      log.unshift({ at: now, agent: agent.id, did: "Could not act this round.", error: String(error.message ?? error).slice(0, 160), noticed: [] })
      stats.errors++
    }
  }
  findings.push(...Object.values(standing).map((f) => ({ ...f, last_run: now })))
  // A finding keeps the time it was first seen.
  const before = state.findings ?? {}
  for (const f of findings) if (f.status === "fail") f.first_failed = before[f.id] ?? f.first_failed
  writeFileSync(OUT, JSON.stringify({ log: log.slice(0, 90), standing, findings: Object.fromEntries(findings.filter((f) => f.status === "fail").map((f) => [f.id, f.first_failed])) }, null, 1))
  return { findings, stats }
}
