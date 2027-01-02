/**
 * ATI for the Harbour Group Promotions & Pricing API.
 *
 * Sits next to the real API. A request comes in as plain language (a team) or
 * typed JSON (another agent). The judge answers typed questions, code decides,
 * and when the request fits the contract ATI makes the real calls with the
 * requester's own token and returns what the API returned.
 *
 * ATI holds no rights of its own and enforces no business limits: the API
 * does. ATI adds only: the contract check, confirmation before a write, the
 * audit log and a rate limit.
 */
import { createServer } from "node:http"
import { randomUUID, createHash, randomBytes } from "node:crypto"
import { appendFileSync, readFileSync, existsSync } from "node:fs"
import { judge, QUESTIONS, NOT_CHECKED } from "./judge.mjs"
import { decide, againstRules, useBands } from "./decide.mjs"
import { checkPlan, afterCheck, overMaximum, rulesToAsk } from "./plan-check.mjs"
import { confirmedRules } from "./rules-in-force.mjs"
import { cameAlong, mapView } from "./map.mjs"
import { makeEvolve } from "./evolve.mjs"
import { makeCockpit, cockpitPage, heldBy, replay, checked as checkedSettings, DOES } from "./cockpit.mjs"
import { lookBack } from "./watch.mjs"
import { controlView, controlPage } from "./control.mjs"
import { currentDraft, confirmed, saveAnswer, effectOf, teamRules, standingQuestions } from "./ontology.mjs"
import { proposals } from "./developer.mjs"
import { makeChangeRequests } from "./change-request.mjs"
import { carryOut } from "./catalogue-change.mjs"
import { look, picture, inLines } from "./system-picture.mjs"
import { clients, AGENTS, shopFor } from "./clients.mjs"
import { makeCustomers, WHO } from "./customers.mjs"
import { makeJobs, visitLines } from "./customer-jobs.mjs"
import { makeGenesis } from "./genesis.mjs"
import { genesisPage, monitorPage } from "./genesis-page.mjs"
import { makeInterviews } from "./interviews.mjs"
import { guestPage, interviewPage } from "./interview-page.mjs"
import { makeTalkLinks } from "./talk-links.mjs"
import { customersPage, makeScore } from "./job-score.mjs"
import { dashboard, TEAMS as DASHBOARD_TEAMS } from "./dashboard.mjs"
import { specCheck } from "./spec-check.mjs"
import { findContract } from "./spec-fetch.mjs"
import { wordRuleChange, saveRuleProposal, openRuleProposals } from "./rule-change.mjs"
import { makeAccess, makeDrafts } from "./visitor-access.mjs"
import { recordUnplaced, unplacedAsked } from "./unplaced.mjs"
import { makeOpportunity, insideOf, firstQuestions, shopFacts, earlier, shown as shownSuggestion, weigh, NONE } from "./opportunity.mjs"
import { makeOutside } from "./outside.mjs"
import { makeSuggestions, suggestionsView, suggestionsPage } from "./suggestions.mjs"
import { gate, stops } from "./gate.mjs"
import { checkOut, checkBack } from "./client-gate.mjs"
import { worded, wordingMode, recordWording, wordingSummary, checkAnswer } from "./wording.mjs"
import { makeSignIn, signInPage, COOKIE, keepCookie, dropCookie } from "./sign-in.mjs"
import { makeMicrosoft, cookieOf, safeTo } from "./microsoft.mjs"
import { makeAccounts, makeWho } from "./accounts.mjs"
import { peoplePage } from "./people-page.mjs"
import { makeTriage, LABELS, needsPerson, page as triagePage, sendMail, readReply, trailPage } from "./triage.mjs"
import { makeTeams } from "./teams.mjs"
import { makeOurTickets } from "./our-tickets.mjs"
import { makeWorkshops, workshopPage, ACTS as WORKSHOP_ACTS } from "./workshop.mjs"
import { makeServiceAgent, orSmaller, pickParts, suggestTries } from "./service-agent.mjs"
import { holdInShop } from "./shop-holds.mjs"
import { makeExplorations, explore, explorePage } from "./service-explorer.mjs"
import { SYSTEMS, makeKeys, lookAt } from "./outside-systems.mjs"
import { makeWholesaler } from "./wholesaler.mjs"
import { makeSalesDesk, salesPage } from "./sales-desk.mjs"
import { pickProducts, translateRead, translationMode, readsOf, recordTranslation, translationSummary, checkTranslation } from "./translate.mjs"
import { cleanRole, place, readRole, recordRole, rolesAsked, ROLE_QUESTIONS } from "./visitor-roles.mjs"
import { turn as visitorTurn, NODES, openTicket, startPullRequests, findPullRequest, moveTicket, reviewPull, reviewOthers, followRule, readComments, makeRelayLog, blockTicket, keepOnAws } from "./visitor-agent.mjs"

// Warnings and errors also go to the relay's log in AWS, so they can be read without a way into this machine.
const relayLog = makeRelayLog()
for (const level of ["warn", "error"]) {
  const original = console[level].bind(console)
  console[level] = (...args) => { original(...args); relayLog.add(`${level}: ${args.map((a) => (a instanceof Error ? a.stack ?? a.message : typeof a === "string" ? a : (() => { try { return JSON.stringify(a) } catch { return String(a) } })())).join(" ")}`) }
}
import { deskRegister, deskView, deskPage, decisionPage, STYLE as DESK_STYLE } from "./desk.mjs"
import { makeChoices } from "./desk-choices.mjs"
import { makeRulesAgent, answeredMail } from "./rules-agent.mjs"
import { systemHistory, historyLine } from "./history.mjs"
import { makePeople } from "./people.mjs"
import { mayRead, makeTrailKeys, needsSignIn, wayIn, publicRequests, publicRules, publicLog, publicPage } from "./reading.mjs"
import { makeTestAnswers, testsView, testsPage, askedTest, testsCount } from "./test-answers.mjs"
import { keptNow, queuesNow, testsInQueue } from "./proposed-tests.mjs"
import { withWords } from "./kept-back.mjs"
import { loadExamples } from "./rule-examples.mjs"
import { makeRuleRegister, rulesPage, deskSwitch, DESK_HOME } from "./rule-register.mjs"
import { productDetails } from "./shop-rights.mjs"
import { SERVICES as RULE_SERVICES } from "./change-request.mjs"
import { callModel } from "./model.mjs"
import { makeActs, shownAct, answered, AGENTS as ACTORS } from "./acts.mjs"
import { makeStop, goOn, closed, followedBy, mayStop, mayStart, STOPPED } from "./stop.mjs"

const API = process.env.HARBOUR_API ?? "http://localhost:9000"
const PORT = Number(process.env.ATI_PORT ?? 9100)
const ORIGINS = (process.env.ATI_CORS ?? "http://localhost:8000").split(",")
const AUDIT = new URL("./audit.jsonl", import.meta.url)
const WORDING_FILE = new URL("./wording.jsonl", import.meta.url)
const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url)))
// Where people run the system: the control room's own address. Links to the rules desk and the cockpit in tickets,
// mails and answers point there. Without a setting of its own it follows the naming of the addresses: ati. becomes control.
const CONTROL_URL = (process.env.CONTROL_PUBLIC_URL ?? (process.env.ATI_PUBLIC_URL ?? "").replace("://ati.", "://control.")).replace(/\/+$/, "")
// The made-up wholesaler is another company, so its page has an address of its own, on the first Harbour only (Martijn, 29 Dec 2026).
const WHOLESALER_URL = process.env.WHOLESALER_PUBLIC_URL ?? (CONTROL_URL === "https://control.harbour.transformaitive.nl" ? "https://wholesaler.transformaitive.com" : "")
const WHOLESALER = WHOLESALER_URL ? { url: WHOLESALER_URL, host: new URL(WHOLESALER_URL).host, name: "Example Wholesale" } : null
/** What that address answers. Everything else of Harbour is not there. */
const ON_WHOLESALER = /^\/(ati\/wholesaler(\/(talk|say|yes|no|again))?|ati\/signin(\/(ask|use|out|microsoft|microsoft\/start))?|ati\/desk\/me)$/
// What was done: which agent, for whom, with whose access, and who said yes (acts.mjs). With a copy on AWS.
const acts = makeActs({ send: process.env.TICKET_URL ? keepOnAws : null, log: (line) => { console.error(line); relayLog.add(line) } })
/** A ticket, written by a named agent. */
const ticketBy = (agent, more = {}) => async (t) => {
  const sent = await openTicket(t)
  if (sent?.created) acts.add({ agent, did: `${sent.times > 1 ? "added to" : "wrote"} ticket ${sent.key}`, ...more })
  // Somebody has to build this: the opportunity agent first looks at what is there already. The log of acts holds no words.
  if (sent?.created && !(sent.times > 1) && (["asker", "developer"].includes(agent) || (agent === "code" && more.ref))) suggestions.note({ key: sent.key, summary: t.summary, text: t.description, team: t.product })
  return sent
}
/** What the developer agent does on the boards and at GitHub, when it did something. */
const developed = (fn, did) => async (...args) => { const r = await fn(...args); const what = did(r, ...args); if (what) acts.add({ agent: "developer", did: what }); return r }
/** What a named person did on one of the pages. */
const byPerson = (did, person, more = {}) => acts.add({ agent: "person", did, confirmed: { who: person?.name, how: "signed in" }, ...more })
// One button stops every agent (stop.mjs). Every place where an agent starts something looks at it.
const stop = makeStop({ follow: followedBy(process.env.ATI_PUBLIC_URL), log: (line) => { console.log(line); relayLog.add(line) } })
setTimeout(() => stop.look(), 1000).unref()
setInterval(() => stop.look(), 20e3).unref()
/** Work that goes on by itself: while the agents are stopped it waits where it is, and goes on when they start. */
const waits = (fn) => async (...args) => { await stop.running(); return fn(...args) }
/** A round that comes back by itself is left out while the agents are stopped. */
const round = (fn) => () => { if (!stop.on()) fn().catch(() => {}) }
// The cockpit: an expert sets how sure TypeSafe must be and who handles a request. It holds at once (cockpit.mjs).
const UP_SINCE = new Date().toISOString()
const cockpit = makeCockpit({ file: process.env.COCKPIT_FILE || new URL("./cockpit.json", import.meta.url), log: (line) => console.log(line) })
useBands(cockpit.bands)
// The key in an asker's own link to their trail. Without the server's secret (a try-out) a link lasts until the restart.
const trails = makeTrailKeys({ secret: process.env.JEV_KEY || randomBytes(32), base: process.env.ATI_PUBLIC_URL ?? "" })
const TRANSLATION_FILE = new URL("./translation.jsonl", import.meta.url)
// Requests in doubt wait here for a person, who gets a mail with three choices (triage.mjs).
const triage = makeTriage({ file: new URL("./triage.json", import.meta.url), stopped: stop.on })
// The service explorer looks at any service of the shop with nothing prepared: a name, one sentence, the contract, the
// code and the logins there are. It tries things on the running shop, so it runs in a guest copy only.
const EXPLORED = [
  { id: "catalogue", name: "Catalogue and stock", about: "It decides what the shop sells and knows what is in stock." },
  { id: "orders", name: "Orders, picking and delivery", about: "It takes customers' orders and sees that they are picked, delivered, and paid back when something goes wrong." },
  { id: "accounts", name: "Customer accounts and loyalty", about: "It holds who the customers are, what they may see and change, and which customers are members." },
]
const explorations = process.env.WORKSHOP === "on"
  ? makeExplorations({ file: new URL("./explorations.json", import.meta.url), services: EXPLORED, start: ({ run, service }) => (acts.add({ agent: "explorer", did: `started a look at ${service.name}, trying things on this copy of the shop`, access: "visitors and every team" }), explore)({
      run, service, api: API, contract: JSON.parse(readFileSync(new URL("./system-contract.json", import.meta.url), "utf8")), logins: explorerLogins(),
      code: [{ dir: new URL("../backend/apps/backend/src", import.meta.url).pathname, by: "text" }, { dir: new URL("../backend/node_modules/@medusajs/medusa/dist/api", import.meta.url).pathname, by: "folder" }],
      ask: orSmaller(explorerModel, run.model), judge: shownBy }) })
  : null
// On the first Harbour the explorer looks at the two example systems that are not Harbour's, and never at this shop.
// An admin or team member starts it. Its calls count on this server's own model budget, so it looks less often a day.
const outside = explorations ? null : (() => {
  const keys = makeKeys({ file: new URL("./explorer-key.json", import.meta.url) })
  const runs = makeExplorations({ file: new URL("./outside-runs.json", import.meta.url), perDay: 9, services: SYSTEMS.map((s) => ({ id: s.id, name: `${s.says}: ${s.name.toLowerCase()}`, about: s.about })),
    start: async ({ run, service, by }) => {
      const s = SYSTEMS.find((x) => x.id === run.service), look = await lookAt(s.id, { keys, goOn: () => goOn(stop.on) })
      acts.add({ agent: "explorer", did: `started a look at the example system ${s.where.replace("https://", "")}, making test items there`, access: Object.values(look.logins).map((l) => l.label.toLowerCase()).join(", "), ...(by ? { for: by, confirmed: { who: by, how: "signed in, on the explorer's page" } } : {}) })
      return explore({ run, service: { name: s.name, about: service.about }, ...look, ask: orSmaller(explorerModel, run.model), judge: shownBy })
    } })
  return { keys, runs }
})()
// The made-up wholesaler on Salesforce: the agent's own way in, on the first Harbour only.
const wholesaler = outside ? makeWholesaler({ file: new URL("./wholesaler-key.json", import.meta.url), keys: outside.keys, goOn: () => goOn(stop.on), log: (line) => console.log(line) }) : null
// The agent a salesperson of that wholesaler talks to. On a practice account; the super admin, who has the logins there, also in the real one.
const salesDesk = outside ? makeSalesDesk({ real: wholesaler, check: typed, goOn: () => goOn(stop.on), log: (line) => console.log(line), saved: ({ by, what, real }) => acts.add({ agent: "sales", did: `saved ${what.join(", ")} in the wholesaler's ${real ? "Salesforce account" : "practice account"}`, for: by, access: real ? "the agent's own login in Salesforce" : "a practice account", confirmed: { who: by, how: "signed in, on the wholesaler's page" } }) }) : null
const OUTSIDE_LEDE = `Pick one of two systems that have nothing to do with Harbour's shop: ${SYSTEMS.map((s) => `<a href="${s.where}" rel="noopener">${s.says.replace(/^A /, "a ")}</a>`).join(" and ")}. The explorer has seen nothing of it before. It reads the contract, tries things on the running system with the logins of a few made-up employees and customers, and says what it finds. At the end it removes the test items it made, as far as that system allows. <a href="/ati/control">Back to the control room</a>`
/** The logins there are: visitors of two of the shops, the made-up member, and the teams. A team whose password is not set on this server is left out. */
function explorerLogins() {
  let keys = {}
  try { keys = JSON.parse(readFileSync(new URL("./seed.json", import.meta.url), "utf8")).publishable_keys ?? {} } catch { /* only the first shop's key, then */ }
  const fresh = process.env.HARBOUR_SHOP_KEY ?? keys.fresh ?? ""
  const team = (id) => async () => ({ authorization: `Bearer ${(await session(id)).token}` })
  let member = null
  const asMember = async () => {
    goOn(stop.on)
    if (!member || member.until < Date.now()) {
      const r = await fetch(`${API}/auth/customer/emailpass`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "member@harbour.test", password: process.env.HARBOUR_PW_MEMBER }), signal: AbortSignal.timeout(10000) })
      if (!r.ok) throw new Error("the member could not sign in")
      member = { token: (await r.json()).token, until: Date.now() + 20 * 60e3 }
    }
    return { "x-publishable-api-key": fresh, authorization: `Bearer ${member.token}` }
  }
  return {
    "visitor-fresh": { label: "A visitor of Harbour Fresh", about: "anyone who opens the shop Harbour Fresh, not signed in. Uses the /store part", headers: async () => ({ "x-publishable-api-key": fresh }) },
    ...(keys.market ? { "visitor-market": { label: "A visitor of Harbour Market", about: "anyone who opens the shop Harbour Market, not signed in. Uses the /store part", headers: async () => ({ "x-publishable-api-key": keys.market }) } } : {}),
    ...(process.env.HARBOUR_PW_MEMBER ? { customer: { label: "A signed-in customer", about: "a made-up customer of Harbour Fresh who is a member, signed in. Uses the /store part", headers: asMember } } : {}),
    "catalogue-team": { label: "The Catalogue and stock team", about: "an employee of Catalogue and stock. Uses the /admin part", headers: team("catalogue-team") },
    ...(process.env.HARBOUR_PW_ORDERS ? { "orders-team": { label: "The Orders, picking and delivery team", about: "an employee of Orders, picking and delivery. Uses the /admin part", headers: team("orders-team") } } : {}),
    ...(process.env.HARBOUR_PW_ACCOUNTS ? { "accounts-team": { label: "The Customer accounts and loyalty team", about: "an employee of Customer accounts and loyalty. Uses the /admin part", headers: team("accounts-team") } } : {}),
    "marketing-fresh": { label: "Marketing of Harbour Fresh", about: "an employee of the marketing team of Harbour Fresh. Uses the /admin part", headers: team("fresh-marketing") },
    purchasing: { label: "Purchasing", about: "an employee of Purchasing. Uses the /admin part", headers: team("purchasing") },
  }
}
/** The explorer's model, with what it used: the test of the models needs that. */
const explorerModel = (size, agent = "service-explorer") => ({ system, user, fixed }) => callModel({ agent, large: size === "large", system, user, fixed, max_tokens: 4000, timeout: 90000 })
/** TypeSafe, asked several things at once: { id: { q, true, false } } gives { id: how likely, or null }. Throws when it cannot be reached. */
async function typed({ state, questions }) {
  if (process.env.ATI_JUDGE !== "jev" || !process.env.JEV_URL) throw new Error("TypeSafe is not connected")
  const r = await fetch(process.env.JEV_URL, { method: "POST", headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
    body: JSON.stringify({ state, questions: Object.fromEntries(Object.entries(questions).map(([id, x]) => [id, { type: "noul", instructions: x.q, criteria: { true: x.true, false: x.false } }])) }), signal: AbortSignal.timeout(20000) })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json.error ?? `HTTP ${r.status}`)
  const all = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }
  return Object.fromEntries(Object.keys(questions).map((id) => { const v = all[id], p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value; return [id, typeof p === "number" ? p : null] }))
}
/** TypeSafe: does the evidence show what the finding says? */
async function shownBy({ state, question }) {
  if (process.env.ATI_JUDGE !== "jev" || !process.env.JEV_URL) return null
  return (await typed({ state, questions: { shown: question } })).shown
}

// The workshop runs in a guest copy only (WORKSHOP=on). Elsewhere its addresses answer that there is none.
// Which model works where is a setting: "large" or "small", for the explorer and for the agent apart.
const sizeOf = (v) => (v === "small" ? "small" : "large")
const workshops = process.env.WORKSHOP === "on" ? (() => {
  const system = JSON.parse(readFileSync(new URL("./system-contract.json", import.meta.url), "utf8"))
  const logins = explorerLogins(), ask = orSmaller((size) => explorerModel(size, "workshop"), sizeOf(process.env.WORKSHOP_AGENT_MODEL))
  const call = async (as, method, path, body) => {
    const r = await fetch(API + path, { method, headers: { "content-type": "application/json", ...(await logins[as].headers()) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) })
    const json = await r.json().catch(() => null)
    if (method !== "GET") acts.add({ agent: "workshop", did: `put a rule in the shop: ${method} ${path}`, access: logins[as].label, confirmed: { how: "the guest who switched the agent on" }, ok: r.ok })
    return { ok: r.ok, status: r.status, json, why: json?.message }
  }
  return makeWorkshops({
    file: new URL("./workshops.json", import.meta.url), services: EXPLORED, explorations, askers: logins, model: sizeOf(process.env.WORKSHOP_EXPLORER_MODEL),
    agent: makeServiceAgent({ contract: system, api: API, logins, ask, check: typed, changed: ({ call, as, ok }) => acts.add({ agent: "workshop", did: call, for: `${as} (a guest of the workshop)`, access: as, confirmed: { how: "the guest, not signed in" }, ok }) }),
    hold: ({ service, rules }) => holdInShop({ service, rules, check: typed, call }),
    parts: (service) => pickParts({ contract: system, service: { name: service.name, about: service.about }, ask }),
    suggest: ({ service, rules, examples }) => suggestTries({ service: { name: service.name, about: service.about }, rules, examples, ask, askers: Object.fromEntries(Object.entries(logins).map(([id, l]) => [id, `${l.label}: ${l.about}`])) }),
  })
})() : null
// The reads a translated call may use, taken from the published contract (translate.mjs).
const READS = readsOf(JSON.parse(readFileSync(new URL("./harbour-contract.openapi.json", import.meta.url))), contract.operations)

/** Preset requesters. Each is a real API user; ATI acts with that user's token. */
const ROLES = {
  "fresh-marketing": {
    label: "Harbour Fresh marketing team", kind: "team", email: "marketing@fresh.harbour.test", env: "HARBOUR_PW_FRESH",
    about: "The marketing team of the supermarket brand Harbour Fresh. It runs the weekly offers for Fresh members and answers for what the brand promises its customers.",
    can: "It may start promotions and campaigns for its own brand, within the rules the owning team confirmed. It may not act for the other brand.",
    example: "Give our members 10% off next weekend",
  },
  "market-marketing": { label: "Harbour Market marketing team", kind: "team", email: "marketing@market.harbour.test", env: "HARBOUR_PW_MARKET" },
  // Buys the stock and watches the margin. It may look and propose; starting a promotion is for a brand's marketing team.
  purchasing: {
    label: "Purchasing team", kind: "team", email: "purchasing@harbour.test", env: "HARBOUR_PW_PURCHASING", proposes: true,
    about: "The team that buys the stock for both brands and watches the margin. It wants a promotion when there is too much of something, and it wants to know what a promotion costs.",
    can: "It may look at promotions, campaigns, prices and products. It may not start a promotion: what it asks for goes to the team's board as a proposal.",
    example: "We have too many bananas. Propose 20% off for members next weekend",
  },
  // The owning team itself, when it states what its own product should do.
  "platform-team": { label: "Promotions & Pricing team", kind: "team", email: "promotions@harbour.test", env: "HARBOUR_PW_PLATFORM" },
  // The team that decides what the shop sells. Nobody asks as this team: it acts when its person says "we will add it".
  "catalogue-team": { label: "Catalogue and stock team", kind: "team", email: "catalogue@harbour.test", env: "HARBOUR_PW_CATALOGUE" },
  // The teams of the other two services. Nobody asks as these teams either: the explorers look with their rights.
  "orders-team": { label: "Orders, picking and delivery team", kind: "team", email: "orders@harbour.test", env: "HARBOUR_PW_ORDERS" },
  "accounts-team": { label: "Customer accounts and loyalty team", kind: "team", email: "accounts@harbour.test", env: "HARBOUR_PW_ACCOUNTS" },
  "partner-agent": {
    label: "Partner's AI agent", kind: "agent", email: "agent@partner.harbour.test", env: "HARBOUR_PW_PARTNER",
    about: "Software of an outside supplier, with no person behind it. It wants to know what happens to the supplier's products, and it would like to arrange promotions by itself.",
    can: "The product trusts it least. Today it may read nothing and change nothing: it can ask, and the product says no or leaves it to people.",
    example: "Which of our products are in a promotion this month?",
  },
}

const PUBLIC_ROLES = ["fresh-marketing", "market-marketing", "partner-agent"]
// Whom a visitor's agent can represent: three requesters that want different things. Harbour Market stays a
// requester elsewhere (the rule "not in another brand's name" needs a second brand) but is not offered here.
const AGENT_ROLES = ["fresh-marketing", "purchasing", "partner-agent"]

// ---- Calling the real API with the requester's own rights -------------------

const sessions = new Map()

async function session(roleId) {
  goOn(stop.on)
  const cached = sessions.get(roleId)
  if (cached && cached.expires > Date.now()) return cached
  const role = ROLES[roleId]
  const login = await fetch(`${API}/auth/user/emailpass`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: role.email, password: process.env[role.env] }),
  })
  if (!login.ok) throw new Error(`Could not sign in as ${roleId}`)
  const { token } = await login.json()
  const me = await (await fetch(`${API}/admin/users/me`, { headers: { authorization: `Bearer ${token}` } })).json()
  const value = { token, requester: me.user.metadata ?? {}, expires: Date.now() + 30 * 60e3 }
  sessions.set(roleId, value)
  return value
}

function inContract(call) {
  const methods = Object.entries(contract.operations).find(([path]) =>
    new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(call.path)
  )?.[1]
  return !!methods?.includes(call.method.toLowerCase())
}

const pick = (object, path) => path.split(".").reduce((o, k) => o?.[k], object)

function fill(value, saved) {
  if (typeof value === "string") return value.replace(/\{\{(\w+)\}\}/g, (_, k) => saved[k] ?? "")
  if (Array.isArray(value)) return value.map((v) => fill(v, saved))
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, saved)]))
  return value
}

async function run(plan, token) {
  const saved = {}
  const steps = []
  for (const call of plan) {
    goOn(stop.on)
    if (!inContract(call)) throw new Error(`Not in the contract: ${call.method} ${call.path}`)
    const url = new URL(API + call.path)
    for (const [k, v] of Object.entries(call.query ?? {})) url.searchParams.set(k, v)
    const body = call.body ? fill(call.body, saved) : undefined
    const response = await fetch(url, {
      method: call.method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    })
    const json = await response.json().catch(() => null)
    steps.push({ method: call.method, path: call.path + url.search, why: call.why, request: body, status: response.status, response: json })
    if (!response.ok) break // the API said no: stop the chain, relay its answer
    for (const [name, path] of Object.entries(call.save ?? {})) {
      saved[name] = pick(json, path)
      if (saved[name] == null) {
        steps.at(-1).note = `Nothing found for ${name}`
        return { steps, ok: false }
      }
    }
  }
  return { steps, ok: steps.every((s) => s.status < 300) && steps.length === plan.length }
}

function summarise(decision, result, role) {
  const last = result.steps.at(-1)
  if (!result.ok) {
    return last.status === 403
      ? `The API refused: ${last.response?.message ?? "not allowed"}. ATI has no more rights than ${role.label}.`
      : `The API refused: ${last.response?.message ?? last.note ?? "error"}`
  }
  const promotion = last.response?.promotion
  if (promotion) {
    const u = decision.understood
    const day = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    return `Done. Promotion ${promotion.code} is active: ${u.percentage}% off ${u.products?.length ? `${u.products.join(", ")} ` : ""}for ${u.audience === "Members" ? "members" : "everyone"}, ${day(u.period.starts_at)} to ${day(u.period.ends_at)}. It is applied automatically at checkout and shows as a banner in the shop.`
  }
  const list = Object.values(last.response ?? {}).find(Array.isArray)
  return list ? `${list.length} result(s) from ${last.method} ${last.path.split("?")[0]}.` : "Done."
}

// ---- Audit, rate limit, pending writes --------------------------------------

/** The last entries of the log, oldest first. */
const auditTail = (n) => (existsSync(AUDIT) ? readFileSync(AUDIT, "utf8").trim().split("\n").slice(-n).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : [])

const linesOf = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((l) => l && typeof l === "object") : [])

function audit(entry) {
  appendFileSync(AUDIT, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n")
}

const hits = new Map()
function limited(ip, bucket, max, windowMs) {
  const key = `${bucket}:${ip}`
  const recent = (hits.get(key) ?? []).filter((t) => t > Date.now() - windowMs)
  recent.push(Date.now())
  hits.set(key, recent)
  return recent.length > max
}

/** Writes wait here until the requester confirms. The plan cannot be changed in between. */
const pending = new Map()

// ---- HTTP -------------------------------------------------------------------

/**
 * The options are set only by the visitor's agent, never by a caller from outside.
 *   playing     a role the visitor typed: { label }. It borrows the login of `input.role` to look, and never
 *               gets a change prepared.
 *   handedBy    the request was handed over by another team's agent: that team's name. It is then handled
 *               as `input.role` would handle its own request, and waits longer for that team's person.
 *   words       false where nobody reads the answer as it is (a hand-over tells it in its own way).
 */
async function handleRequest(input, ip, { words = true, person = true, ...options } = {}) {
  if (stop.on()) return [503, { error: STOPPED, stopped: true }]
  const [status, body] = await decideAndCarryOut(input, ip, options)
  if (status !== 200) return [status, body]
  // Doubt goes to a person. The drafts and the mail follow; the one who asked does not wait for them.
  const waits = person && needsPerson(body)
  if (waits) triage.open(body, body.to_team ? { role: input.role, kind: "catalogue", service: "Catalogue and stock", doubt: "Your team decides what the shop sells. Nothing was changed yet." } : { role: input.role }).catch(() => {})
  // The one who asked gets the link to their own trail; it is in this answer and nowhere else.
  const out = { ...(words ? await inWords(body) : body), ...(body.ref && body.source !== "sandbox" ? { trail: trails.link(body.ref) } : {}) }
  return [status, waits ? { ...out, with_person: true } : out]
}

/** What each of the person's three choices does. Each returns what happened, in one sentence. */
/** One draft product, by name, as the Catalogue and stock team. Never a second one with the same name. */
async function draftProduct(title, ref) {
  const { token } = await session("catalogue-team")
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" }
  const have = await fetch(`${API}/admin/products?limit=200&fields=id,title`, { headers, signal: AbortSignal.timeout(8000) })
  if (!have.ok) throw new Error(`the shop answered ${have.status} to the product list`)
  if (((await have.json()).products ?? []).some((p) => String(p.title).toLowerCase() === title.toLowerCase())) return { exists: true }
  const r = await fetch(`${API}/admin/products`, { method: "POST", headers, signal: AbortSignal.timeout(8000), body: JSON.stringify({ title, status: "draft", options: [{ title: "Default", values: ["Default"] }], metadata: { asked_under: ref } }) })
  if (!r.ok) throw new Error(`the shop answered ${r.status}`)
  return { id: (await r.json()).product?.id ?? "made" }
}

const CHOICES = {
  // Back into the service as the same requester, through every check again. It opens no second wait.
  "send-on": async (item, text) => {
    const [, r] = await handleRequest({ role: item.role, text, source: "team" }, "triage", { person: false })
    if (r.verdict === "people") return { again: r.reason }
    const told = r.said ?? r.summary ?? r.reason ?? (r.questions ?? []).join(" ")
    return { message: `Sent on as "${text}". The service ${r.needs_confirmation ? "prepared it, and it waits for the confirmation of the one who asked" : `answered: ${told}`}` }
  },
  answer: async (item, text) => ({ message: `Answered: ${text}` }),
  // The catalogue team's three. Each is a message to the one who asked; nothing in the shop changes here.
  // "We will add it" is a message to the one who asked and, when the request names the product, a draft product
  // in the shop, made with the catalogue team's own rights. A draft is not for sale: the team completes and publishes it.
  "will-add": async (item, text, who) => {
    const said = `Catalogue and stock will add it: ${text}`
    const name = item.drafts?.product
    if (!name) return { message: said }
    const made = await draftProduct(name, item.ref).catch((e) => ({ why: e.message }))
    if (made.id) acts.add({ agent: "code", did: "made a draft product: POST /admin/products", for: item.asked_by, access: ROLES["catalogue-team"].label, ref: item.ref, confirmed: answered(who) })
    return { message: `${said} ${made.id ? `A draft product "${name}" now stands in the shop's admin. It is not for sale until the team completes and publishes it.` : made.exists ? `The shop already has a product "${name}", so no draft was made.` : `No draft product was made (${made.why}). The team adds it by hand.`}` }
  },
  "will-not": async (item, text, who) => item.kind === "change" ? changes.decided(item.ref, "will-not", text, who) : ({ message: `Catalogue and stock will not add it: ${text}` }),
  ask: async (item, text, who) => item.kind === "change" ? changes.decided(item.ref, "ask", text, who) : ({ message: `Catalogue and stock asks: ${text}` }),
  // A prepared change to the shop's data: checked again against the shop as it is now, then carried out with the
  // Catalogue team's own rights. Only this choice changes anything, and only what the mail showed.
  "do-it": async (item, text, who) => changes.decided(item.ref, "do-it", text, who),
  ticket: async (item, text, who) => {
    const t = await ticketBy("code", { for: item.asked_by, ref: item.ref, confirmed: answered(who) })({ summary: `From a person's triage: ${text}`.slice(0, 120), description: [`${item.asked_by} asked: ${item.request}`, `It was in doubt: ${item.doubt}`, "", `The person who looked at it made it a ticket: ${text}`].join("\n"), labels: ["playground", "triage"], product: "promotions-pricing" })
    return { message: t.created ? `On the team's board as ${t.key}.` : `Marked for the backlog. It is not on a board (${t.why.replace(/\.$/, "")}).` }
  },
}

/** Every choice of a person is an act, written down before it is carried out: the yes was given, also when the work then fails. */
const TRIAGE_ACTS = Object.fromEntries(Object.entries(CHOICES).map(([action, carryItOut]) => [action, (item, text, who) => {
  acts.add({ agent: "person", did: `chose "${LABELS[action]}" on an open question`, for: item.asked_by, ref: item.ref, confirmed: answered(who) })
  return carryItOut(item, text, who)
}]))

// The same questions in Microsoft Teams, when its three settings are there (teams.mjs). Otherwise nothing changes.
const teams = makeTeams({ file: new URL("./teams.json", import.meta.url), triage, acts: TRIAGE_ACTS, appId: process.env.TEAMS_APP_ID, tenant: process.env.TEAMS_TENANT_ID, secret: process.env.TEAMS_APP_SECRET, base: process.env.ATI_PUBLIC_URL ?? "" })

/**
 * The same answer in a model's words, when that is switched on (WORDED_ANSWERS) and the wording passed
 * its checks. The answer itself does not change: `said` is added next to it, and whoever shows an
 * answer shows `said` when it is there. In watch mode the answer goes out as it is, and what the model
 * would have said is recorded afterwards. A visitor trying things out leaves no trace here either.
 */
async function inWords(body) {
  const mode = wordingMode()
  if (mode === "off") return body
  const note = (w) => { if (body.source !== "sandbox") recordWording(WORDING_FILE, body.id, w) }
  if (mode === "watch") {
    if (body.source !== "sandbox") worded(body, { mode }).then(note).catch(() => {})
    return body
  }
  const w = await worded(body, { mode }).catch((error) => ({ mode, kind: null, sent: "fixed", passed: false, why: `no wording: ${String(error?.message ?? error).slice(0, 80)}`, ms: 0 }))
  note(w)
  if (w.sent === "worded") return { ...body, said: w.say, wording: { by: "model", checked_by: w.judge?.source ?? null } }
  return w.skipped ? body : { ...body, wording: { by: "fixed", why: w.why } }
}

/**
 * Read calls for a request to see something, translated by a model and checked (translate.mjs).
 * Returns the checked translation when it may be used, otherwise null. In watch mode nothing is used:
 * the translation is made and recorded after the request was handled as before.
 */
async function inCalls(request, id) {
  const mode = translationMode()
  if (mode === "off") return null
  const note = (t) => { if (request.source !== "sandbox") recordTranslation(TRANSLATION_FILE, id, t) }
  if (mode === "watch") {
    if (request.source !== "sandbox") translateRead(request, { reads: READS, mode }).then(note).catch(() => {})
    return null
  }
  const t = await translateRead(request, { reads: READS, mode }).catch(() => null)
  note(t)
  return t?.passed ? t : null
}

/** What the shop sells, by title: the list a model may pick from. Read with the requester's own rights. */
async function catalogue(token) {
  try {
    const r = await fetch(`${API}/admin/products?limit=200&fields=id,title`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) })
    const json = await r.json()
    return (json.products ?? []).filter((p) => p?.id && typeof p.title === "string").map((p) => ({ id: p.id, title: p.title }))
  } catch { return [] }
}

/** For whom an agent works, and how that request came in. */
const ASKED = { visitor: "on the page", mcp: "over MCP", agent: "a simulated client", tester: "the QA agent", team: "sent on by a person of the team", sandbox: "trying out" }
const askerOf = (base) => `${base.requester.label} (${base.through ?? ASKED[base.source] ?? base.source})`
/** The calls that ran, for the log: the method and the address, without what stands in the query. */
const callsOf = (steps) => [...new Set(steps.map((s) => `${s.method} ${String(s.path).split("?")[0]}`))].join(", ")

async function decideAndCarryOut(input, ip, { playing = null, handedBy = null, holdMinutes = 10, through = null, visit = null } = {}) {
  const role = ROLES[input.role]
  if (!role) return [400, { error: "Unknown requester" }]
  const text = typeof input.text === "string" ? input.text.slice(0, 500) : ""
  const agent = input.agent && typeof input.agent === "object" ? input.agent : null
  if (!text && !agent) return [400, { error: "Send `text` or `agent`" }]

  const { token, requester } = await session(input.role)
  const judged = agent ? { source: "typed request", answers: null } : await judge(text)
  // What the cockpit says for this asker: the teams, or partners and customers (the lines of the map).
  const along = cockpit.along(role)
  // TypeSafe could not be reached. The request was not checked, so it is not decided here and nothing is
  // prepared for it: people look. No stand-in answers in TypeSafe's place.
  const unchecked = !agent && judged.unreachable === true
  // The security gate looks at the request itself. In watch mode it records what it would do and stops nothing.
  const guard = unchecked ? null : gate(judged.answers)
  let decision = unchecked ? { verdict: "people", reason: NOT_CHECKED }
    : stops(guard) ? { verdict: guard.would, reason: guard.reason } : decide({ text, agent, answers: judged.answers, requester, contract, bands: along.bands })
  const id = randomUUID()
  // "The shop should sell this" is for the team that owns the products. It is passed on by mail, at once.
  let passedOn = false
  if (!stops(guard) && !agent && judged.answers?.wants_product_added >= 0.7 && !["sandbox", "tester", "agent"].includes(input.source)) {
    passedOn = true
    decision = { verdict: "people", reason: "This is for the team of Catalogue and stock, which decides what the shop sells. They got a mail with your request. Nothing was changed." }
  }
  // A request to see something may be translated into read calls by a model, when that is switched on
  // (AI_TRANSLATION) and the calls passed their checks. Otherwise it is handled as code decided above.
  const translated = unchecked || stops(guard) ? null : await inCalls({ text, agent, answers: judged.answers, source: input.source, decision }, id)
  if (translated?.plan) decision = { verdict: "accept", capability: "read, translated from the request", plan: translated.plan }
  // A discount on some products only: a model picks them from the shop's own list, code and the judge check
  // the picks, and code builds the call. Without checked picks the service still says it cannot do this yet.
  let picked = null
  if (decision.verdict === "escalate" && decision.kind === "product" && !agent && !["tester", "agent"].includes(input.source)) {
    picked = await pickProducts({ text, catalogue: await catalogue(token) }).catch(() => null)
    if (picked && input.source !== "sandbox") recordTranslation(TRANSLATION_FILE, id, picked)
    if (picked?.passed) decision = decide({ text, agent, answers: judged.answers, requester, contract, products: picked.products, bands: along.bands })
    // The shop does not sell what was named. That is no gap in this service, and it may be a mistake.
    // Only the asker knows, so the asker is asked. Nothing is counted and nobody is mailed here.
    else if (picked?.missing?.length) decision = { verdict: "questions", kind: "not-sold", questions: [`The shop does not sell ${picked.missing.join(", ")}, so no discount was prepared. Did you mean another product, or should the shop sell ${picked.missing.length > 1 ? "them" : "it"}?`] }
  }
  // The cockpit's "who handles a request": set lower, a request the rules would let through goes to a person instead.
  const cockpitHeld = heldBy(along.does, decision, decision.verdict === "accept" && (decision.plan ?? []).some((c) => c.method !== "GET"))
  if (cockpitHeld) decision = cockpitHeld
  const base = {
    id,
    // A short reference for people: it is in the answer, in every mail and on the ticket, and it opens the trail.
    ref: `H-${randomBytes(4).toString("hex").toUpperCase().slice(0, 6)}`,
    requester: { id: input.role, label: playing?.label ?? role.label, kind: role.kind, team: requester.team, brand: requester.brand ?? null, ...(playing ? { typed_role: true, borrows: role.label } : {}), ...(handedBy ? { handed_by: handedBy } : {}) },
    request: agent ? { agent } : { text },
    // Who sent it: a visitor on the page, or the tester. Kept apart so test traffic never counts as demand.
    source: ["tester", "team", "sandbox", "mcp", "agent"].includes(input.source) ? input.source : "visitor",
    // Which agent handles it, with whose access; and the asker's own agent, when it came through that.
    agent: ACTORS.service, access: role.label, ...(through ? { through } : {}),
    // Asked during a visit of a made-up customer: the opportunity agent reads the visit as a whole (customer-jobs.mjs).
    ...(visit ? { visit } : {}),
    judge: { source: judged.source, questions: QUESTIONS, answers: judged.answers, ...(unchecked ? { unreachable: true } : {}) },
    gate: guard ? { mode: guard.mode, would: guard.would, on: guard.on, answers: guard.answers } : null,
    verdict: decision.verdict,
    ...(passedOn ? { to_team: "catalogue" } : {}),
    reason: decision.reason,
    questions: decision.questions,
    understood: decision.understood,
    capability: decision.capability,
    plan: decision.plan?.map(({ save, ...call }) => call),
    ...(translated?.plan || picked?.passed ? { translation: { by: "model", checked_by: (translated ?? picked).judge?.source ?? null } } : {}),
  }

  if (decision.verdict !== "accept") {
    if (base.source !== "sandbox") audit({ ...base, plan: undefined }) // a visitor trying things out leaves no trace
    return [200, base]
  }
  const writes = decision.plan.some((c) => c.method !== "GET")
  // The plan next to the request: first what code can count, then what TypeSafe reads (plan-check.mjs).
  if (writes && decision.understood) {
    let held = overMaximum(decision.understood.percentage, confirmedRules()[0])
    if (!held && !agent) {
      const check = await checkPlan({ text, understood: decision.understood })
      if (check) base.plan_check = check
      held = afterCheck(check, decision.understood)
    }
    if (held) {
      const body = { ...base, verdict: held.verdict, reason: held.reason, questions: held.questions, plan: undefined }
      if (base.source !== "sandbox") audit(body)
      return [200, body]
    }
  }
  // Some requesters may look and propose, not change: Purchasing, and any role a visitor typed.
  // For them no change is prepared. The request becomes a proposal for the people who may.
  if (writes && (role.proposes || playing)) {
    const reason = playing
      ? `${playing.label} has no rights of its own, so no change is prepared for it. This goes to the Promotions & Pricing team as a proposal, with what it would take to give this role its own rights.`
      : `Offers to customers are ${ROLES[OFFERS_BELONG_TO].label}'s call. ${role.label} may look and propose, so I pass this to their agent.`
    // A known team's proposal goes to the team whose call it is. A typed role has no team to speak for yet: that goes to the board.
    const body = { ...base, verdict: "people", proposal: true, reason, ...(playing ? {} : { hand_to: OFFERS_BELONG_TO }) }
    if (base.source !== "sandbox") audit(body)
    return [200, body]
  }
  // A change the API would accept is still held to what the owning team confirmed in its ontology.
  const rules = writes ? rulesToAsk(teamRules(), decision.understood, confirmedRules()) : []
  if (rules.length) {
    let held
    try {
      const subject = { asked_by: playing?.label ?? role.label, ...(agent ? { typed_request: agent } : { text }), understood: decision.understood }
      const ps = process.env.RULES_JUDGE_FIXTURE ? rules.map(() => Number(process.env.RULES_JUDGE_FIXTURE)) : await (await import("./judge-jev.mjs")).judgeRules(subject, rules.map((r) => r.statement))
      base.team_rules = rules.map((r, i) => ({ statement: r.statement, from: r.from, breaks: ps[i] }))
      held = againstRules(rules, ps, along.bands)
    } catch (error) {
      // Not checked means not carried out.
      held = { verdict: "people", reason: `This could not be checked against the ${rules.length} rule(s) the owning team confirmed (${String(error.message ?? error).slice(0, 80)}). People decide.` }
    }
    if (held) {
      const body = { ...base, verdict: held.verdict, reason: held.reason, plan: undefined }
      if (base.source !== "sandbox") audit(body)
      return [200, body]
    }
  }
  if (writes) {
    pending.set(id, { decision, role: input.role, expires: Date.now() + holdMinutes * 60e3, asked: agent ? "" : text, source: base.source, ref: base.ref, asker: askerOf(base), handled: !!handedBy })
    audit({ ...base, state: "awaiting confirmation" })
    return [200, { ...base, needs_confirmation: true }]
  }
  const result = await run(decision.plan, token)
  const summary = summarise(decision, result, role)
  audit({ ...base, state: "executed", statuses: result.steps.map((s) => s.status) })
  // The QA agent's own looks are in the log of requests; its rounds are in the log of acts.
  if (base.source !== "tester") acts.add({ agent: "service", did: `looked: ${callsOf(result.steps)}`, for: askerOf(base), access: role.label, ref: base.ref, ok: result.ok })
  return [200, { ...base, executed: true, ok: result.ok, steps: result.steps, summary }]
}

/** Who confirmed a prepared change. The simulated clients and the QA agent do it themselves; nobody else is known without a sign-in. */
const CONFIRMS = { agent: "the simulated client itself, after its own check", tester: "the QA agent itself" }

async function handleExecute(input, confirmed = { how: "a visitor, not signed in" }) {
  if (stop.on()) return [503, { error: STOPPED, stopped: true }]
  const entry = pending.get(input.id)
  pending.delete(input.id)
  if (!entry || entry.expires < Date.now()) return [404, { error: "Nothing waiting under this id (plans expire after 10 minutes)." }]
  const role = ROLES[entry.role]
  const { token } = await session(entry.role)
  const yes = CONFIRMS[entry.source] ? { how: CONFIRMS[entry.source] } : confirmed
  const about = { agent: "service", for: entry.asker, access: role.label, ref: entry.ref, confirmed: yes }
  // Cut off halfway, something may have been done: that is an act too.
  const result = await run(entry.decision.plan, token).catch((error) => { acts.add({ ...about, did: `cut off: ${callsOf(entry.decision.plan)}`, ok: false }); throw error })
  const summary = summarise(entry.decision, result, role)
  audit({ id: input.id, requester: { id: entry.role }, agent: ACTORS.service, access: role.label, confirmed: yes, state: "confirmed and executed", statuses: result.steps.map((s) => s.status), ok: result.ok })
  acts.add({ ...about, did: callsOf(result.steps), ok: result.ok })
  const done = { id: input.id, executed: true, ok: result.ok, steps: result.steps, summary }
  // What the system did, in words: the same two checks as for any other answer.
  const told = await inWords({ ...done, verdict: "accept", request: { text: entry.asked ?? "" }, requester: { label: role.label }, source: entry.source, understood: entry.decision.understood })
  return [200, { ...done, ...(told.said ? { said: told.said } : {}), ...(told.wording ? { wording: told.wording } : {}) }]
}

// ---- The team answers the explorer's questions ---------------------------------

/**
 * An answer to one question. It is recorded when two named people settled it on the rules desk
 * (`by`); a visitor only sees what the answer would do (a sandbox: nothing is stored).
 * An answer that says the API should behave differently from today goes through Promotions & Pricing
 * as a request to change the product.
 */
async function handleAnswer(input, ip, by = null) {
  const question = (currentDraft()?.questions ?? []).find((q) => q.id === input.question_id)
  if (!question) return [404, { error: "That question is not in the current draft." }]
  const value = ["yes", "no"].includes(input.value) ? input.value : "wording"
  if (value !== "wording" && !question.yes_no) return [400, { error: "This question needs a wording, not yes or no." }]
  const clip = (v, n) => String(v ?? "").slice(0, n)
  const given = { value, letter: clip(input.letter, 300), intent: clip(input.intent, 300), matches_today: input.matches_today }
  if (value === "wording" && !given.letter) return [400, { error: "A wording is missing." }]
  const effect = effectOf(question, given)
  const team = !!by
  let ati = null
  if (effect.matches_today === false) {
    const [, result] = await handleRequest({
      role: "platform-team",
      source: team ? "team" : "sandbox",
      agent: { intent: "change_product", statement: effect.statement, because: clip(question.why_it_matters, 300), question: question.question },
    }, ip)
    ati = { id: result.id, verdict: result.verdict, reason: result.reason }
  }
  const answer = { ...effect, value, text: value === "wording" ? given.letter : value === "yes" ? "Yes" : "No", at: new Date().toISOString(), request: ati?.id ?? null, ...(by ? { chosen_by: by.chosen_by, reviewed_by: by.reviewed_by } : {}) }
  if (team) saveAnswer(question.id, answer)
  return [200, { mode: team ? "team" : "sandbox", answer, ati }]
}

const TALK = `You help a product team pin down what one of their own rules means. You get a question the explorer could not answer by itself, what it observed, and the conversation so far. The person you talk to is on the team and knows the business; you know only what was observed.

Ask one short question at a time, in plain language, and at most three in the whole conversation. As soon as you can state the rule, propose it. Never decide for the team, and do not repeat what they already said.

Reply with only strict JSON: {"say": "your next message, at most 50 words", "proposal": null}
or, when you can state the rule: {"say": "one sentence introducing the wording", "proposal": {"letter": "the rule as the API should check it, one plain sentence", "intent": "what the rule is for, one plain sentence", "matches_today": true or false, whether the API already behaves this way given what was observed}}`

async function handleTalk(input) {
  const draft = currentDraft()
  const question = (draft?.questions ?? []).find((q) => q.id === input.question_id)
  if (!question) return [404, { error: "That question is not in the current draft." }]
  const conversation = (Array.isArray(input.messages) ? input.messages : []).slice(-12).map((m) => ({ who: m.who === "ai" ? "you" : "team member", said: String(m.text ?? "").slice(0, 600) }))
  let text
  if (process.env.TALK_FIXTURE) text = readFileSync(process.env.TALK_FIXTURE, "utf8")
  else {
    if (!process.env.AGENT_URL) return [503, { error: "The conversation model is not connected here." }]
    const user = JSON.stringify({ question: question.question, about: question.about, why_it_matters: question.why_it_matters, api_today: question.today, rules_seen: draft.rules, tensions_seen: draft.tensions, conversation })
    try { text = (await callModel({ agent: "desk-talk", large: true, system: TALK, user, max_tokens: 4000 })).text } catch (error) {
      return [error.limit ? 429 : 502, { error: error.limit ? "Today's limit for conversations is reached. Yes and No still work." : "The conversation model did not answer." }]
    }
  }
  try {
    const reply = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    const p = reply.proposal && typeof reply.proposal === "object" && reply.proposal.letter ? { letter: String(reply.proposal.letter).slice(0, 300), intent: String(reply.proposal.intent ?? "").slice(0, 300), matches_today: reply.proposal.matches_today === true ? true : reply.proposal.matches_today === false ? false : null } : null
    return [200, { say: String(reply.say ?? "").slice(0, 500), proposal: p }]
  } catch {
    return [502, { error: "The conversation model answered in a form that could not be read. Try again." }]
  }
}

// ---- A visitor's own agent -----------------------------------------------------

/** Who may use the visitor's agent: a key from a mail, unless the settings say otherwise. Closed by default. */
const visitorAccess = makeAccess()
// What a visitor typed before giving their address: the link in the mail brings it back, on any device.
const drafts = makeDrafts({ file: new URL("./drafts.json", import.meta.url) })

/** Roles visitors typed: how each was read, kept per visitor key while the server runs, and the list the team can see. */
const ROLES_FILE = new URL("./visitor-roles.jsonl", import.meta.url)
const typedRoles = new Map()
/** Requests that found no product: kept for the team, counted on the page. */
const UNPLACED_FILE = new URL("./unplaced.jsonl", import.meta.url)
const ASSESSED_FILE = new URL("./assessed.json", import.meta.url)

/** After a request found no agent: the opportunity agent looks at what there is for it. Never in the visitor's way. */
const lookSoon = () => { setTimeout(round(() => opportunityRound()), 50).unref() }
const PRODUCT_CHOICES = ["promotions-pricing", "catalogue", "orders", "accounts", "shop", "none"]

/** The developer agent's model for change requests: the conversation tier. A fixture stands in for it in tests. */
async function changeModel(system, user, { fixture, max_tokens = 3000, land = false } = {}) {
  if (fixture && process.env[fixture]) return readFileSync(process.env[fixture], "utf8")
  // Working out what a change needs takes normal thinking; writing the code takes long thinking (model.mjs).
  if (land) return (await callModel({ agent: "developer-land", large: true, system, user, max_tokens })).text
  return (await callModel({ agent: "developer-change", large: true, system, user, max_tokens })).text
}
/** Tickets for our own changes in the shop (our-tickets.mjs): written in this repository, put on the board once by this server. */
const ourTickets = makeOurTickets({ list: JSON.parse(readFileSync(new URL("../ontology/our-tickets.json", import.meta.url), "utf8")), file: new URL("./our-tickets.json", import.meta.url), open: ticketBy("code") })
setTimeout(() => stop.whenRunning(() => ourTickets.run().catch(() => {})), 20e3).unref()
const lookNow = () => look({ api: API, key: process.env.HARBOUR_SHOP_KEY ?? "" })
// Test first: what a named person of the owning team said of a failing check (test-answers.mjs). The QA agent reads it.
const testAnswers = makeTestAnswers({ log: (line) => console.log(line) })
/** The QA agent's last report, or null when it has not run here. */
const healthNow = () => { try { return JSON.parse(readFileSync(new URL("./health.json", import.meta.url), "utf8")) } catch { return null } }
// With what the QA agent thought up itself: a proposed test is no check, so the report does not hold it (proposed-tests.mjs).
/** Each team's queue of questions, with its room (team-queue.mjs): with the cockpit's numbers, or with others for a look back. */
const teamQueues = (numbers = cockpit.get().watch.room) => queuesNow({ teams: { ...DESK_SERVICES, [NONE]: "What no service covers" }, others: suggestions.queue(), in_turn: suggestions.all().filter((s) => !s.asked_at && !s.answer && s.sure >= cockpit.get().watch.sure).map((s) => s.team), answers: testAnswers.all(), now: new Date().toISOString(), numbers })
const testsNow = () => testsView({ health: healthNow(), answers: testAnswers.all(), history: testAnswers.history(), now: new Date(), names: !READING_OPEN, kept: keptNow() })
/**
 * Change requests from Harbour's own teams (change-request.mjs). The developer agent reads the system as it is,
 * works out which team has to change what, and each part goes on that team's board. A change to the shop's data
 * waits for a person of Catalogue and stock, and is carried out with that team's own rights.
 */
/**
 * The rules of a service (rule-register.mjs). A team's decision is proposed here, gets its own ticket with the label
 * "rule", and is in force only after a named person confirmed it at the rules desk. The ticket follows the desk.
 */
const rules = makeRuleRegister({
  file: new URL("./rules-register.json", import.meta.url),
  services: RULE_SERVICES,
  base: CONTROL_URL,
  ticket: async (t) => { const sent = await ticketBy("code", { for: RULE_SERVICES[t.product] })(t); return sent?.created ? { key: sent.key } : null },
  follow: async (key, confirmed) => { const r = await followRule(key, confirmed); if (r?.moved) acts.add({ agent: "code", did: `moved ticket ${key} to ${r.status}, as the rules desk says` }); return r },
  log: (line) => { console.log(line); relayLog.add(line) },
})
// What the shop lets Catalogue and stock change of a product is a rule too. It is read from the shop's own code and
// proposed once; the desk then shows whether the shop still follows the confirmed rule.
const DETAIL_WORDS = { material: "material", origin_country: "country of origin", weight: "weight", length: "length", width: "width", height: "height", thumbnail: "main picture", images: "pictures" }
const shopDetails = () => { try { return productDetails(new URL("..", import.meta.url).pathname) } catch { return [] } }
setTimeout(() => stop.whenRunning(() => {
  const details = shopDetails()
  if (details.length && !rules.all("catalogue").some((r) => r.details && ["proposed", "in force"].includes(r.state))) {
    rules.propose({ service: "catalogue", statement: `Catalogue and stock may change these details of a product: ${details.map((d) => DETAIL_WORDS[d] ?? d).join(", ")}. Nothing else of a product.`, by: "the developer agent, from the shop's code", why: "This is what the shop allows the team today.", details }).catch(() => {})
  }
}), 90e3).unref()
const DESK_SERVICES = { [DESK_HOME]: "Promotions and Pricing", ...RULE_SERVICES }
setTimeout(round(() => rules.watch()), 3 * 60e3).unref()
setInterval(round(() => rules.watch()), 5 * 60e3).unref()
/** The rules desk for one service: what waits for a yes, what is in force, what was replaced. */
function rulesDesk(service, req, res, send) {
  const inShop = shopDetails().slice().sort().join(",")
  // A rule about what the team may change is held against the shop's own code: the desk says when they differ.
  const view = { service, label: RULE_SERVICES[service], rules: rules.all(service).map((r) => (r.details && r.state === "in force" ? { ...r, shop: r.details.slice().sort().join(",") === inShop ? "follows" : "differs" } : r)), people: people.names(service) }
  if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
  const nonce = randomBytes(16).toString("base64")
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
    "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  })
  return res.end(rulesPage({ ...view, nonce, services: DESK_SERVICES, style: DESK_STYLE }))
}

const changes = makeChangeRequests({
  rules,
  file: new URL("./change-requests.json", import.meta.url),
  // Stopped halfway a request, the developer agent waits before its next question, ticket or comment, and nothing is lost.
  model: waits(changeModel),
  ticket: waits(ticketBy("developer")),
  look: lookNow,
  open: (prepared) => triage.openPrepared(prepared),
  carry: async (steps, { ref, as, who: yes }) => {
    const about = { agent: "developer", for: as, access: ROLES["catalogue-team"].label, ref, confirmed: answered(yes) }
    const out = await carryOut(steps, { api: API, token: (await session("catalogue-team")).token, fetchFn: (...args) => { goOn(stop.on); return fetch(...args) } })
    acts.add({ ...about, did: `changed the shop's data: ${out.done.length} of ${steps.length} step(s)`, ok: out.ok })
    return out
  },
  // The draft pull request follows its ticket at once: the relay starts the job, and says when the pull request is
  // there. The drafts are in harbour-shop, which is private, so only the relay (with its GitHub key) can look.
  start: waits(developed(startPullRequests, (r) => r?.started && "asked GitHub to open its draft pull requests")),
  pulls: waits(findPullRequest),
  // The review: In Review when the draft is open, the check "Ticket validated" on the draft, Done after the deploy.
  move: waits(developed(moveTicket, (r, key, to) => r?.moved && `moved ticket ${key} to ${to}`)),
  review: waits(reviewPull),
  // A pull request in the shop's repository that is not the agent's own gets the same check, from its ticket.
  others: waits(reviewOthers),
  // When the agent cannot prepare a team's part, it asks that team on the ticket and reads the answers there.
  comments: waits(readComments),
  // When two parts are stuck, the second waits for the first, and the boards show it as blocked.
  link: waits(developed(blockTicket, (r, first, second) => r?.linked && `marked that ticket ${first} blocks ${second}`)),
  log: (line) => { console.log(line); relayLog.add(line) },
})
// What a restart cut off, and tickets the board did not take the first time, are tried again.
setTimeout(round(() => changes.retry()), 60e3).unref()
setInterval(round(() => changes.retry()), 10 * 60e3).unref()
// The drafts that are open: their check, their merge, and the check of the shop after the deploy.
setTimeout(round(() => changes.watch()), 2 * 60e3).unref()
setInterval(round(() => changes.watch()), 5 * 60e3).unref()
setTimeout(round(() => changes.listen()), 2 * 60e3).unref()
setInterval(round(() => changes.listen()), 5 * 60e3).unref()
// A kind of step that went live with this start: the requests that waited for it are worked out again.
setTimeout(() => stop.whenRunning(() => changes.revisit().catch(() => {})), 90e3).unref()

/**
 * What one team's agent handed to another team. It waits in that team's inbox until a person there confirms
 * or declines. A visitor sees their own handovers, from both sides, by switching role.
 */
const OFFERS_BELONG_TO = "fresh-marketing"
const HANDOVER_MINUTES = 120
const handovers = new Map()
function inbox(who) {
  const mine = [...handovers.values()].filter((h) => h.who === who)
  for (const h of mine) if (h.state === "waiting" && Date.now() - new Date(h.at).getTime() > HANDOVER_MINUTES * 60e3) h.state = "expired"
  return mine.reverse().slice(0, 20).map(({ who: _, plan_id, ...shown }) => shown)
}
const describe = (id) => ({ id, label: ROLES[id].label, about: ROLES[id].about, can: ROLES[id].can, example: ROLES[id].example })

/**
 * A visitor talks to an agent that represents one of the preset requesters. The agent puts the
 * request to Promotions & Pricing in that requester's name: the same handleRequest as for anyone, so
 * nothing here goes around the judge, the contract or the team's rules.
 * Off unless VISITOR_AGENT=on, so that merging this changes nothing on a running server.
 */
async function handleVisitorAgent(input, ip, source = "visitor", played = null, who = `ip:${ip}`, visit = null) {
  if (process.env.VISITOR_AGENT !== "on") return [404, { error: "Not found" }]
  if (!played && !AGENT_ROLES.includes(input.role)) return [400, { error: "Unknown requester" }]
  // A typed role borrows a known requester's login to look, and only ever proposes.
  const role = played
    ? { id: played.base, label: played.label, typed: true, proposes: true }
    : { id: input.role, label: ROLES[input.role].label, proposes: !!ROLES[input.role].proposes }
  try {
    const out = await visitorTurn({ role, messages: input.messages, product: PRODUCT_CHOICES.includes(input.product) ? input.product : null }, {
      unplaced: source === "tester" ? null : (entry) => { recordUnplaced(UNPLACED_FILE, { ...entry, ...(source === "agent" ? { made_up: true } : {}), ...(visit ? { visit } : {}) }); if (entry.kind !== "unclear" && !visit) lookSoon() },
      // The QA agent's conversations are labelled as such, so they never count as demand and open no ticket.
      frontDoor: async (roleId, text) => (await handleRequest({ role: roleId, text, source }, ip, { through: "through their own agent", playing: played ? { label: played.label } : null, visit, person: !visit }))[1],
      openTicket: ticketBy("asker", { for: role.label }),
      // One team's agent hands a request to the team whose call it is. That team's agent handles it as its own,
      // inside its own rights and rules, and it waits in that team's inbox for a person there.
      handOver: visit ? null : async ({ to, from, request }) => {
        const [, front] = await handleRequest({ role: to, text: request, source }, ip, { handedBy: from, through: `handed over by ${from}`, holdMinutes: HANDOVER_MINUTES, words: false })
        const item = {
          id: randomUUID().slice(0, 8), who, to, to_label: ROLES[to].label, from, request, at: new Date().toISOString(),
          state: front.needs_confirmation ? "waiting" : "answered", verdict: front.verdict, plan_id: front.needs_confirmation ? front.id : null,
          understood: front.understood ?? null, reason: front.reason ?? null, questions: front.questions ?? null,
        }
        if (source !== "tester") { handovers.set(item.id, item); if (handovers.size > 2000) handovers.delete(handovers.keys().next().value) }
        const { who: _, plan_id, ...shown } = item
        return shown
      },
      tickets: source !== "tester" && !visit,
      why_no_ticket: visit ? "A made-up customer opens no ticket." : undefined,
      // A change request from one of Harbour's own teams: the developer agent works out where it lands. Not for a typed
      // role, not for an outside agent, and never for the QA agent's own conversations.
      changeRequest: source === "tester" || played || ROLES[input.role].kind !== "team" ? null : (r) => {
        const taken = changes.take({ ...r, role: input.role })
        return taken.queued ? { queued: true, ref: taken.ref, trail: trails.link(taken.ref) } : { queued: false }
      },
      operations: Object.entries(contract.operations ?? {}).map(([path, methods]) => `${(Array.isArray(methods) ? methods : Object.keys(methods ?? {})).join("/").toUpperCase()} ${path}`),
      reference: randomUUID().slice(0, 8),
    })
    return [200, { represents: { id: played ? "typed" : role.id, label: role.label, ...(played ? { typed: true, borrows: ROLES[played.base].label } : {}) }, ...out }]
  } catch (error) {
    if (error.stopped) return [503, { error: STOPPED, stopped: true }]
    if (error.limit) return [429, { error: "Today's limit for the model is reached. Try again tomorrow." }]
    if (error.unavailable) return [503, { error: "The agent's model is not connected here." }]
    if (error.unreadable) return [502, { error: "The agent answered in a form that could not be read. Try again." }]
    return [502, { error: "The agent did not answer." }]
  }
}

// ---- The team changes a confirmed rule by asking for it ------------------------

/**
 * A change to a rule the API enforces from the confirmed rules, asked for in plain language.
 * A model words it; code checks what must be exact. From a person who signed in for this
 * service the proposal is kept, and a workflow on GitHub turns it into a pull request; a visitor only sees what would
 * be proposed (a sandbox: nothing is stored). Either way the API changes only when a person on
 * the team merges that pull request.
 */
async function handleRuleChange(input, team = false) {
  try {
    const result = await wordRuleChange(input.request)
    if (!result.proposal) return [200, { mode: team ? "team" : "sandbox", proposal: null, understood: result.understood, why_not: result.why_not }]
    const proposal = team ? saveRuleProposal(result, new Date().toISOString()) : { ...result.proposal, asked: result.asked, understood: result.understood }
    return [200, { mode: team ? "team" : "sandbox", proposal, understood: result.understood }]
  } catch (error) {
    if (error.limit) return [429, { error: "Today's limit for the model is reached. Try again tomorrow." }]
    if (error.unavailable) return [503, { error: "The model is not connected here." }]
    if (error.unreadable) return [502, { error: "The model answered in a form that could not be read. Try again." }]
    return [502, { error: "The model did not answer." }]
  }
}

/** The confirmed rules, the proposals waiting for the team, and how many rule checks already run on confirmed rules. */
async function rulesView() {
  const rules = confirmedRules()
  let checks = null
  let problems = []
  try {
    const r = await fetch(`${API}/store/harbour/rules`, { headers: { "x-publishable-api-key": process.env.HARBOUR_SHOP_KEY ?? "" }, signal: AbortSignal.timeout(5000) })
    if (r.ok) { const json = await r.json(); checks = json.checks ?? null; problems = json.problems ?? [] }
  } catch { /* the page shows the rules without the counts */ }
  return {
    rules: rules.map((r) => ({ id: r.id, statement: r.statement, value: r.enforce.value })),
    proposals: openRuleProposals(rules),
    checks, problems,
  }
}

// ---- The rules desk ---------------------------------------------------------------

const DESK = deskRegister()
// The people who sign in by mail, by name (people.mjs).
// Signing in by mail (sign-in.mjs): a one-time link through the mail service, then thirty days for that browser.
const signIn = makeSignIn({
  file: new URL("./sign-in.json", import.meta.url), knows: (name) => people.knows(name) || !!accounts.byName(name)?.role,
  open: () => accounts.mail(), proper: (name) => accounts.byName(name)?.name ?? people.proper(name), mail: (m) => sendMail(m),
  base: CONTROL_URL || (process.env.ATI_PUBLIC_URL ?? ""), log: (line) => console.error(line),
})
const people = makePeople({ file: new URL("./people.json", import.meta.url), session: (key) => signIn.name(key) })
// Signing in with a Microsoft work account (microsoft.mjs), and who may do what (accounts.mjs).
const SIGN_IN = JSON.parse(readFileSync(new URL("../ontology/sign-in.json", import.meta.url), "utf8"))
const microsoft = makeMicrosoft({ ...SIGN_IN.microsoft, base: CONTROL_URL, log: (line) => console.error(line) })
// What a person can answer for: the services, and the cockpit.
const ROLE_SERVICES = { ...DESK_SERVICES, cockpit: "Cockpit" }
const accounts = makeAccounts({
  file: new URL("./accounts.json", import.meta.url), services: ROLE_SERVICES,
  superAdmin: readFileSync(new URL("../ontology/super-admin.sha256", import.meta.url), "utf8").trim(),
})
const who = makeWho({ people, signIn, accounts, all: Object.keys(ROLE_SERVICES) })
// Reading the side where Harbour is run takes a sign-in with a role (reading.mjs). A guest copy starts empty and has no
// account sign-in until its address is registered at Microsoft (ontology/sign-in.json); until then it reads as before.
const READING_OPEN = !!workshops && !microsoft.on
/** The browser's key: the sign-in cookie, and nothing a page sends along. */
const keyOf = (req) => cookieOf(req.headers.cookie, COOKIE)
// Where the team answers a question today: the Ontology tab of the Harbour page.
// What a named person chose and a colleague reviewed (desk-choices.mjs).
const choices = makeChoices({ file: new URL("./desk-choices.json", import.meta.url) })
// The rules agent: what each draft rule would change, and questions about it (rules-agent.mjs). The conversation tier of the model.
const rulesAgent = makeRulesAgent({
  file: new URL("./rules-agent.json", import.meta.url),
  model: process.env.RULES_AGENT_FIXTURE || process.env.AGENT_URL ? async (system, user, max_tokens) => {
    if (process.env.RULES_AGENT_FIXTURE) return readFileSync(process.env.RULES_AGENT_FIXTURE, "utf8")
    return (await callModel({ agent: "rules-agent", large: true, system, user, max_tokens })).text
  } : null,
})
/** The history of the system as the rules agent reads it: counted by code. */
const historyNow = () => systemHistory({ audit: AUDIT, health: new URL("./health.json", import.meta.url), questions: currentDraft()?.questions ?? standingQuestions(), choices: choices.all(), triage: triage.all() })
const withHistory = async () => ({ ...(await deskData()), history: historyNow() })
/** Holds a rule that is now in force against the open decisions, and mails the team when it already answers some. */
async function heldAgainstOpen(rule) {
  const view = await deskData()
  const found = await rulesAgent.heldAgainst(rule, view)
  if (found?.length) await sendMail(answeredMail({ ...rule, service: view.service.label }, found, CONTROL_URL)).catch(() => {})
}
// A rule in force from an answer that was never held against the open decisions is held once, a minute after the start.
setTimeout(() => stop.whenRunning(async () => {
  try {
    for (const r of (await deskData()).rules.filter((r) => r.kept_as === "answer" && !rulesAgent.checked(r.rule))) await heldAgainstOpen({ name: r.name, statement: r.rule })
  } catch { /* tried again at the next start */ }
}), 60e3).unref()
const DESK_ANSWER_URL = process.env.DESK_ANSWER_URL ?? "https://transformaitive.com/harbour-under-the-hood#ontology"

/** What the desk shows: the open questions, the rules in force with their counts, and the named people. */
async function deskData() {
  const { checks } = await rulesView()
  return deskView({
    register: DESK, confirmed: confirmedRules(), checks,
    questions: currentDraft()?.questions ?? standingQuestions(),
    held: teamRules(),
    choices: choices.all(),
    answered: (id) => rulesAgent.answered(id),
    examples: loadExamples(),
    // Behind the sign-in the desk says of every example whether it is true, also of one the open report keeps back.
    health: READING_OPEN ? healthNow() : withWords(healthNow()),
    people: people.names(DESK.service.id),
    others: NODES.filter((n) => n.id !== DESK.service.id).map((n) => n.label),
  })
}

// ---- The opportunity agent, the half that knows the system (opportunity.mjs) ------

/** What it asked, and what people said (suggestions.mjs). A yes to a first question puts one line on the card, in that person's name. */
const suggestions = makeSuggestions({
  labels: DESK_SERVICES, log: (line) => { console.log(line); relayLog.add(line) },
  ticket: (t, s) => ticketBy("opportunity", { for: DESK_SERVICES[s.team] ?? "What no service covers", confirmed: { who: s.answer.by, how: "signed in" } })(t),
  card: (subject, person) => {
    const own = cockpit.get().watch.subjects.own
    return own.some((x) => x.toLowerCase() === subject.toLowerCase()) ? { status: 200, message: "It is on the card already." } : cockpit.set({ watch: { subjects: { own: [...own, subject] } } }, { ...person, expert: true })
  },
})
const EVERY_SERVICE = [
  { id: DESK_HOME, about: "It decides on promotions, campaigns and prices, and holds every request to the team's rules." }, ...EXPLORED,
  { id: "shop", about: "It owns the pages customers see." },
]
/** The half that reads outside is a function of its own on AWS (lambdas/harbour-outside-reader). It knows the first Harbour's key only. */
const outsideReader = makeOutside({ url: process.env.OUTSIDE_URL ?? (CONTROL_URL === "https://control.harbour.transformaitive.nl" ? "https://spaahygtwgam7osynz37joftve0qtyon.lambda-url.eu-west-1.on.aws/" : ""), key: process.env.JEV_KEY, goOn: () => goOn(stop.on) })
const opportunity = makeOpportunity({
  outside: outsideReader,
  actOutside: (s, found) => acts.add({ agent: "opportunity", did: `looked outside, in general words, for what exists already: ${found} found · ${s.id}`, ...(DESK_SERVICES[s.team] ? { for: DESK_SERVICES[s.team] } : {}) }),
  store: suggestions, settings: () => cockpit.get().watch, stopped: stop.on, old: earlier(ASSESSED_FILE), log: (line) => { console.log(line); relayLog.add(line) },
  teams: [...Object.entries(DESK_SERVICES).map(([id, label]) => ({ id, label })), { id: NONE, label: "What no service covers" }],
  what: () => ({ audit: linesOf(AUDIT), unplaced: linesOf(UNPLACED_FILE), checks: healthNow()?.checks ?? [], answers: testAnswers.all(), acts: acts.last(1e6), jobs: jobs.events() }),
  inside: async () => insideOf({
    control: CONTROL_URL, tickets: suggestions.tickets(),
    services: NODES.map((n) => ({ id: n.id, label: n.label, front_door: n.front_door, about: EVERY_SERVICE.find((s) => s.id === n.id)?.about })),
    rules: [...(await deskData()).rules.map((r) => ({ id: r.id, name: r.name, statement: r.rule, setting: r.setting, service: DESK_HOME })), ...rules.all().filter((r) => r.state === "in force").map((r) => ({ id: r.id, statement: r.statement, service: r.service }))],
  }),
  // It works for the team in the background, so it counts on the budget for that and not on the one for conversations.
  ask: async ({ system, fixed, user }) => (process.env.OPPORTUNITY_FIXTURE ? readFileSync(process.env.OPPORTUNITY_FIXTURE, "utf8") : (await callModel({ agent: "opportunity", system, fixed, user, max_tokens: 5000 })).text),
  check: async (q) => (process.env.OPPORTUNITY_FAKE_JUDGE ? Object.fromEntries(Object.keys(q.questions).map((k) => [k, Number(process.env.OPPORTUNITY_FAKE_JUDGE)])) : typed(q)),
  free: (team) => { const q = teamQueues().find((x) => x.team === team); return q ? q.room - q.waiting - q.in_turn : 0 },
  turns: () => {
    const { room: numbers, sure } = cockpit.get().watch, tests = testsInQueue({ answers: testAnswers.all(), now: new Date().toISOString() })
    if (tests) suggestions.turns({ numbers, sure, others: (team) => tests.queue.filter((e) => e.team === team), first: (team) => tests.first.has(team) })
  },
  act: (e) => acts.add({ agent: "opportunity", did: `looked in the system for what exists already: ${e.start.replace("_", " ")}`, ...(e.team ? { for: DESK_SERVICES[e.team] } : {}), ...(e.ref ? { ref: e.ref } : {}) }),
})
/** What it would take for a part of the map to move to the right (evolve.mjs). It shares the opportunity agent's ways in and out, its looks a day and its queue. */
const evolve = makeEvolve({
  file: process.env.EVOLVE_FILE || new URL("./evolve.json", import.meta.url).pathname,
  store: suggestions, settings: () => cockpit.get().watch, stopped: stop.on, outside: outsideReader, log: (line) => { console.log(line); relayLog.add(line) },
  events: opportunity.events, inside: opportunity.inside, ask: opportunity.ask, check: opportunity.check, weigh: () => opportunity.run({ most: 0 }),
  knows: async (p) => {
    const rules = p.id === "guardrails" || p.id === "promotions" ? (await deskData()).rules : [], held = loadExamples(), examples = rules.filter((r) => held[r.id]?.length).length
    const came = p.id === "promotions" ? Object.values(cameAlong(linesOf(AUDIT))).reduce((n, c) => n + c.asked, 0) : null
    return [
      ...(rules.length ? [`Rules in force, in plain words: ${rules.map((r) => r.rule).join(" ")}`, `${examples} of these ${rules.length} rules ${examples === 1 ? "has" : "have"} examples that are tried on the real shop.`] : ["No rules of this part are written down at the rules desk."]),
      ...(came === null ? [] : [`${came} requests came to this part in the last 30 days.`]),
      p.agents?.includes("service") ? "This part has an agent of its own." : "This part has no agent of its own.",
    ]
  },
  act: (p) => acts.add({ agent: "opportunity", did: `looked at what it would take to move a part of the map: ${p.id}`, ...(DESK_SERVICES[p.team] ? { for: DESK_SERVICES[p.team] } : {}) }),
})
/** A guest copy has nobody who can sign in, so nobody who could answer: the agent asks nothing there. */
const opportunityRound = async () => {
  if (READING_OPEN || stop.on()) return
  try {
    const rule = (id) => DESK.rules.find((r) => r.id === id)?.setting?.value
    suggestions.first(firstQuestions({ ...shopFacts(), max: confirmedRules()[0]?.enforce?.value ?? rule("max-percentage"), days: rule("campaign-window") }, { control: CONTROL_URL }))
    await suggestions.retry()
    await opportunity.run()
    await evolve.run()
  } catch (error) { console.error(`The opportunity agent could not run: ${String(error?.message ?? error).slice(0, 160)}`) }
}
// It reads what happened since the last time. Without something new in the logs nothing starts.
setTimeout(round(() => opportunityRound()), 45e3).unref()
setInterval(round(() => opportunityRound()), 10 * 60e3).unref()

/**
 * Made-up customers with a situation (customers.mjs), the jobs the opportunity agent finds in their visits (customer-jobs.mjs), and
 * the comparison with the jobs that were meant (job-score.mjs). Only the last one reads the answer key.
 */
const madeUp = () => !READING_OPEN && cockpit.get().watch.made_up
const say = (line) => { console.log(line); relayLog.add(line) }
const ownFile = (name) => new URL(`./${name}`, import.meta.url).pathname
const customers = makeCustomers({
  file: process.env.CUSTOMERS_FILE || ownFile("customers.json"), shop: shopFor(), on: madeUp, stopped: stop.on, log: say,
  ask: async (system, user) => (await callModel({ agent: "customer", system, user, max_tokens: 3000 })).text,
  // The door visitors use, as somebody from outside. Nothing is prepared, handed over or put on a board for them.
  door: async ({ messages, product, visit }) => {
    const [status, body] = await handleVisitorAgent({ messages, product }, "customer", "agent", { base: "partner-agent", label: WHO }, `customer:${visit}`, visit)
    if (status !== 200) throw Object.assign(new Error(body.error ?? `the door answered ${status}`), { stopped: !!body.stopped, limit: status === 429, unavailable: status === 503 || status === 404 })
    // The logs say that it is made up; the customer and the opportunity agent get the answer as a real customer would.
    return { say: String(body.say ?? "").replaceAll(" (made up)", ""), choices: body.choices?.map(({ id, label }) => ({ id, label })) }
  },
  act: ({ visit, lines }) => acts.add({ agent: "customer", did: `ordered in the shop: ${lines} ${lines === 1 ? "product" : "products"} · ${visit}` }),
})
const jobs = makeJobs({
  file: process.env.JOBS_FILE || ownFile("customer-jobs.json"), traces: customers.traces, stopped: stop.on, log: say,
  on: () => !READING_OPEN && cockpit.get().watch.starts.job, sure: () => cockpit.get().watch.sure, ask: (q) => opportunity.ask(q), check: (q) => opportunity.check(q),
  act: (v) => acts.add({ agent: "opportunity", did: `read a customer's visit for the job behind it · ${v.id}` }),
})
const score = makeScore({ file: process.env.JOB_SCORE_FILE || ownFile("job-score.json"), customers: customers.list, visits: customers.visits, of: jobs.of, check: (q) => opportunity.check(q), sure: () => cockpit.get().watch.sure, stopped: stop.on, log: say })
/** What the opportunity agent found for a job that exists already (its suggestion carries the job's key). */
const existsFor = (job) => { const id = `op-${createHash("sha256").update(`job:${job}`).digest("hex").slice(0, 10)}`, s = suggestions.find(id); return s ? [...shownSuggestion(s).exists, ...(s.outside?.found ?? []).map((f) => ({ label: f.site, how: f.says, url: f.url }))] : [] }
/**
 * Genesis agents: small helpers for one of those jobs, made by people and AI (genesis.mjs). They get what the shop shows
 * and nothing else: no login, no key, no answer key of the made-up customers.
 */
const genesisShop = shopFor()
const genesis = makeGenesis({
  file: process.env.GENESIS_FILE || ownFile("genesis.json"), on: madeUp, stopped: stop.on, log: say, exists: existsFor, link: (id) => `${CONTROL_URL}/ati/genesis/${id}`,
  jobs: () => { const sure = cockpit.get().watch.sure, visits = customers.visits(); return jobs.all().filter((j) => j.sure >= sure).map((j) => { const from = visits.filter((v) => jobs.of(v.id)?.job === j.id); return { ...j, words: [...new Set(from.flatMap((v) => jobs.of(v.id).words ?? []))].slice(0, 4), who: [...new Set(from.map((v) => v.customer))] } }).sort((a, b) => b.sure - a.sure) },
  look: () => genesisShop.look(), customers: () => customers.list().map((c) => c.id),
  visit: async (id, { hello, door, count }) => {
    const v = await customers.tryOut(id, { hello, count, door: async ({ messages }) => ({ say: await door(messages.at(-1).text) }) })
    return { did: `What the customer did then: ${visitLines({ ...v, did: v.did.filter((d) => !["ask", "pick"].includes(d.did)) }).join(" ")}` }
  },
  outside: outsideReader && !READING_OPEN ? (words) => outsideReader.look({ words, far: 2, about: "people" }) : null,
  ask: async ({ agent, ...q }) => (agent === "genesis" ? await callModel({ agent: "genesis", ...q, max_tokens: 2500 }) : await callModel({ agent: "genesis-maker", ...q, max_tokens: 7000 })).text,
  check: (q) => opportunity.check(q), tell: (m) => sendMail({ kind: "triage", ...m }),
  act: ({ agent, did }) => acts.add({ agent: "genesis", did: `${did} · ${agent}` }),
})
/** Talks with real people about such a job (interviews.mjs): behind the sign-in, and only the summary they agreed to is kept. */
const PRIVACY_LINE = JSON.parse(readFileSync(new URL("../ontology/talk-links.json", import.meta.url), "utf8")).privacy_line
const talkLinks = makeTalkLinks({
  file: process.env.TALK_LINKS_FILE || ownFile("talk-links.json"), live: () => PRIVACY_LINE, jobs: () => genesis.openJobs(), forget: (job, id) => genesis.forget(job, id),
  base: (process.env.ATI_PUBLIC_URL ?? "").replace(/\/+$/, ""), log: say,
})
const interviews = makeInterviews({
  // Somebody with a link is made by talkLinks.guest, from the link, at every step.
  jobs: () => genesis.openJobs(), may: (person) => (person?.guest ? null : genesis.mayTell(person)), tried: (person) => talkLinks.tried(person), guestKeeps: (link, evidence) => talkLinks.keeps(link, evidence), heard: (id, r) => genesis.heard(id, r), log: say,
  ask: async (q) => (await callModel({ agent: "genesis", ...q, max_tokens: 2500 })).text, check: (q) => opportunity.check(q),
  act: ({ agent, did }) => acts.add({ agent: "genesis", did: `${did} · ${agent}` }),
})
// What somebody told is removed after 360 days, also while the agents are stopped.
setInterval(() => {
  talkLinks.tidy()
}, 36e5).unref()
let genesisSaid = ""
const genesisRound = async () => {
  if (READING_OPEN) return
  await genesis.round()
  const line = genesis.line()
  if (line !== genesisSaid) { genesisSaid = line; say(`Genesis agents: ${line}`) }
}
setTimeout(round(() => genesisRound()), Number(process.env.GENESIS_FIRST) || 2 * 60e3).unref()
setInterval(round(() => genesisRound()), Number(process.env.GENESIS_EVERY) || 5 * 60e3).unref()
const customersRound = async () => {
  if (READING_OPEN) return
  const before = score.line()
  await customers.round()
  await jobs.run()
  await score.run()
  const after = score.line()
  if (after !== before) { say(`Made-up customers: ${JSON.stringify(score.numbers())}`); say(`Made-up customers, one by one: ${after}`) }
}
setTimeout(round(() => customersRound()), Number(process.env.CUSTOMERS_FIRST) || 75e3).unref()
setInterval(round(() => customersRound()), Number(process.env.CUSTOMERS_EVERY) || 5 * 60e3).unref()

// ---- The same door for agents: Model Context Protocol ---------------------------

const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"]
const MCP_TOOLS = [
  {
    name: "list_requesters",
    title: "Who can ask",
    description: "Lists the requesters Promotions & Pricing knows. Every request is carried out with that requester's own rights in the API, never more.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "ask",
    title: "Ask the Promotions & Pricing team",
    description: "Ask the Promotions & Pricing team of Harbour Group for something, in plain language (for example: \"10% off for members this weekend\", or \"which promotions are running?\"). TypeSafe reads the request and code acts on its answers: it is answered from the API at once (reads), prepared as a plan that waits for `confirm` (changes), answered with questions, sent to people or to the team's backlog, or refused. Changes are never carried out by this call.",
    inputSchema: { type: "object", properties: { requester: { type: "string", enum: PUBLIC_ROLES, description: "Who is asking; see list_requesters" }, request: { type: "string", maxLength: 500, description: "The request, in plain language" } }, required: ["requester", "request"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "confirm",
    title: "Carry out a prepared plan",
    description: "Carries out a plan that `ask` prepared, exactly as it was shown, within 10 minutes. Call it only after the person you act for has seen the plan and agreed.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The id that `ask` returned with needs_confirmation" } }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
]

async function handleMcp(message, ip) {
  const { id, method, params } = message
  if (id === undefined || id === null) return null // a notification: nothing to answer
  const result = (value) => ({ jsonrpc: "2.0", id, result: value })
  const error = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } })
  const content = (value, isError = false) => result({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value, isError })
  if (method === "initialize") {
    return result({
      protocolVersion: MCP_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : MCP_VERSIONS[1],
      capabilities: { tools: {} },
      serverInfo: { name: "harbour-ati", title: "Harbour: Promotions & Pricing", version: "0.1.0" },
      instructions: "Promotions & Pricing of Harbour Group, a pilot food retailer. Ask in plain language with `ask`. Changes wait for `confirm`. Everything asked here is logged.",
    })
  }
  if (method === "ping") return result({})
  if (method === "tools/list") return result({ tools: MCP_TOOLS })
  if (method !== "tools/call") return error(-32601, "Method not found")
  const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {}
  if (params?.name === "list_requesters") return content({ requesters: PUBLIC_ROLES.map((r) => ({ id: r, label: ROLES[r].label, kind: ROLES[r].kind })) })
  if (stop.on() && ["ask", "confirm"].includes(params?.name)) return content({ error: STOPPED, stopped: true }, true)
  if (params?.name === "ask") {
    if (!PUBLIC_ROLES.includes(args.requester) || typeof args.request !== "string" || !args.request.trim()) return content({ error: "Send `requester` (see list_requesters) and `request`." }, true)
    if (limited(ip, "r", 30, 10 * 60e3)) return content({ error: "Too many requests. Try again in a few minutes." }, true)
    const [status, body] = await handleRequest({ role: args.requester, text: args.request, source: "mcp" }, ip)
    const { judge: judged, capability, ...rest } = body
    return content(status === 200 ? { ...rest, next: body.needs_confirmation ? "Show the plan to the person you act for; call `confirm` with this id once they agree." : undefined } : body, status !== 200)
  }
  if (params?.name === "confirm") {
    if (typeof args.id !== "string") return content({ error: "Send the `id` that `ask` returned." }, true)
    if (limited(ip, "w", 5, 10 * 60e3)) return content({ error: "Too many requests. Try again in a few minutes." }, true)
    const [status, body] = await handleExecute({ id: args.id }, { how: "an outside agent over MCP, not signed in" })
    return content(body, status !== 200)
  }
  return error(-32602, "Unknown tool")
}

const ICON = readFileSync(new URL("./favicon.ico", import.meta.url))

createServer(async (req, res) => {
  const origin = req.headers.origin
  const send = (status, body) => {
    res.writeHead(status, {
      "content-type": "application/json",
      ...(origin && ORIGINS.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", vary: "origin" } : {}),
    })
    res.end(JSON.stringify(body))
  }
  try {
    if (req.method === "OPTIONS") return send(204, {})
    // Behind the web server every connection is local; the visitor's address is the last forwarded one.
    const direct = req.socket.remoteAddress ?? "?"
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").pop().trim()
    const ip = /^(::1|127\.|::ffff:127\.)/.test(direct) && forwarded ? forwarded : direct
    let path = new URL(req.url, "http://x").pathname
    // The wholesaler's own address: its page at the root, its sign-in, and nothing else.
    const there = Boolean(WHOLESALER) && String(req.headers.host ?? "").toLowerCase().replace(/\.?(:\d+)?$/, "") === WHOLESALER.host
    if (there) {
      if (path === "/ati/wholesaler") { res.writeHead(302, { location: "/", "cache-control": "no-store" }); return res.end() }
      if (path === "/" && req.method === "GET") path = "/ati/wholesaler"
      else if (!ON_WHOLESALER.test(path)) return send(404, { error: "Not found" })
    } else if (WHOLESALER && path === "/ati/wholesaler" && req.method === "GET") { res.writeHead(302, { location: `${WHOLESALER.url}/`, "cache-control": "no-store" }); return res.end() }

    // The icon in the browser's tab, the same as the shop's (Martijn, 29 Dec 2026). Browsers ask for this address by themselves.
    if (req.method === "GET" && path === "/favicon.ico") {
      res.writeHead(200, { "content-type": "image/x-icon", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" })
      return res.end(ICON)
    }

    // The stop button of all agents. For anyone: whether they are stopped. Pressing it takes a role.
    if (path === "/ati/stop") {
      if (req.method === "GET") return send(200, stop.shown())
      if (req.method !== "POST") return send(405, { error: "Not allowed" })
      if (limited(ip, "st", 20, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const r = stop.set(input?.stop, who(keyOf(req)), input?.why)
      if (r.status === 200) byPerson(input.stop ? "pressed: stop all agents" : "pressed: start all agents", who(keyOf(req)))
      return send(r.status, r.status === 200 ? { message: r.message } : { error: r.message })
    }
    if (stop.on() && closed(req.method, path)) return send(503, { error: STOPPED, stopped: true })
    if (req.method === "GET" && path === "/ati/roles") {
      return send(200, { roles: PUBLIC_ROLES.map((id) => ({ id, label: ROLES[id].label, kind: ROLES[id].kind })) })
    }
    if (req.method === "GET" && path === "/ati/contract") return send(200, contract)
    if (req.method === "GET" && path === "/ati/relay-key-hash") {
      // Only the fingerprint of this server's relay key. The relay stores it to recognise this server; the key itself never leaves.
      return send(200, { sha256: process.env.JEV_KEY ? createHash("sha256").update(process.env.JEV_KEY).digest("hex") : null })
    }
    if (req.method === "GET" && path === "/ati/banners") {
      // What the Harbour Fresh shop shows right now, straight from the store API.
      const r = await fetch(`${API}/store/harbour/banners`, { headers: { "x-publishable-api-key": process.env.HARBOUR_SHOP_KEY ?? "" } })
      return send(r.status, await r.json().catch(() => ({ banners: [] })))
    }
    if (req.method === "GET" && path === "/ati/ontology") {
      // The explorer's latest draft, and what the team has confirmed so far.
      return send(200, { draft: currentDraft(), confirmed: confirmed(), in_force: teamRules() })
    }
    if (req.method === "GET" && path === "/ati/rules") {
      // The rules the API enforces as written, what the team has asked to change, and the share of checks on confirmed rules.
      return send(200, await rulesView())
    }
    if (req.method === "POST" && path === "/ati/rules/propose") {
      if (limited(ip, "rc", 10, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4_000) return send(413, { error: "Request too large" })
      }
      const [status, body] = await handleRuleChange(JSON.parse(raw || "{}"), !!who(keyOf(req), DESK.service.id))
      return send(status, body)
    }
    if (req.method === "GET" && path === "/ati/proposals") {
      // What the developer agent drafted. A workflow on GitHub turns each into a pull request for the team.
      // For findings (developer.mjs) and for the code's part of change requests (change-request.mjs).
      const state = proposals()
      if (stop.on()) return send(200, { based_on: state.based_on, stopped: true, proposals: [], steps: [], declined: state.declined ?? {} })
      return send(200, { based_on: state.based_on, proposals: [...(state.proposals ?? []), ...changes.forPullRequests()], steps: changes.forKinds(), declined: state.declined ?? {} })
    }
    if (req.method === "GET" && path === "/ati/picture") {
      // The system explorer's picture: the shop front's pages, what they read and for how long the shop keeps it,
      // and what the shop held when the QA agent last looked. Read by code from the system itself; ?as=text gives
      // it in lines, the way the developer agent gets it.
      const kept = picture()
      if (!kept) return send(404, { error: "The system has not been explored here yet. The QA agent does that on its next round." })
      if (new URL(req.url, "http://x").searchParams.get("as") === "text") { res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-cache" }); return res.end(`Explored ${kept.explored_at}. Last changed ${kept.changed_at}.\n\n${inLines(kept, { budget: 60000 })}\n`) }
      return send(200, { ...kept, change_requests: changes.summary() })
    }
    if (req.method === "GET" && path === "/ati/clients") {
      // The client agents: who they are, their charters, and what they did and noticed.
      return send(200, { agents: AGENTS.map(({ id, name, kind, represents, charter_url, limits }) => ({ id, name, kind, represents, charter_url, limits })), log: clients().log ?? [] })
    }
    if (req.method === "POST" && path === "/ati/spec-fetch") {
      // Finds the public OpenAPI contract at an address. Only public pages are read, without signing in.
      if (limited(ip, "sf", 8, 60 * 60e3)) return send(429, { error: "You can look up eight addresses an hour. Try again later." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2000) return send(413, { error: "Request too large" })
      }
      let address
      try { address = JSON.parse(raw || "{}").url } catch { return send(400, { error: "Send the address as JSON." }) }
      if (typeof address !== "string" || !address.trim()) return send(400, { error: "Give an address first." })
      try { return send(200, await findContract(address)) }
      catch (error) { return send(404, { error: String(error.message ?? error).slice(0, 240), looked: error.looked ?? [] }) }
    }
    if (req.method === "POST" && path === "/ati/spec-check") {
      // A report from someone's own OpenAPI contract. The contract is read in memory and never stored or logged.
      if (limited(ip, "sc", 8, 60 * 60e3)) return send(429, { error: "You can check eight contracts an hour. Try again later." })
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 3_000_000) return send(413, { error: "This contract is larger than 3 MB. Send the part that describes one product." })
        chunks.push(chunk)
      }
      let spec
      try { spec = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.spec } catch { return send(400, { error: "The contract could not be read as JSON." }) }
      try { return send(200, await specCheck(spec)) }
      catch (error) { return send(400, { error: String(error.message ?? error).slice(0, 200) }) }
    }
    if (req.method === "GET" && path === "/ati/dashboard/teams") {
      return send(200, { teams: Object.entries(DASHBOARD_TEAMS).map(([id, t]) => ({ id, label: t.label })) })
    }
    if (req.method === "POST" && path === "/ati/dashboard") {
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const question = typeof input.question === "string" ? input.question.trim().slice(0, 200) : ""
      // A dashboard built around a question costs a model call every time, so it has the tighter limit.
      if (limited(ip, question ? "dq" : "d", question ? 5 : 30, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      const view = await dashboard(input.team, question)
      return view ? send(200, view) : send(400, { error: "Unknown team" })
    }
    if (path === "/ati/mcp") {
      // The same product for agents, over the Model Context Protocol (one JSON reply per call, no session).
      if (req.method !== "POST") { res.writeHead(405, { allow: "POST" }); return res.end() }
      if (origin && !ORIGINS.includes(origin)) return send(403, { error: "Origin not allowed" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 20_000) return send(413, { error: "Request too large" })
      }
      let message
      try { message = JSON.parse(raw) } catch { return send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) }
      if (Array.isArray(message) || !message || message.jsonrpc !== "2.0") return send(400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one JSON-RPC 2.0 message per request" } })
      const reply = await handleMcp(message, ip)
      if (!reply) { res.writeHead(202); return res.end() }
      return send(200, reply)
    }
    if (req.method === "GET" && path === "/ati/ui.js") {
      // Extra tabs for the demo page, served from here so they change with the code they show.
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" })
      return res.end(readFileSync(new URL("./ui.js", import.meta.url)))
    }
    if (req.method === "GET" && path === "/ati/health") {
      const file = new URL("./health.json", import.meta.url)
      // Since when this layer runs. The QA agent asks: after a change of the system it always runs (how-often.mjs).
      res.setHeader("x-up-since", UP_SINCE)
      return send(200, existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { run_at: null, summary: null, checks: [] })
    }
    // Messages from Microsoft Teams. The answer goes out first; the work follows, and shows in Teams when it is done.
    if (path === "/ati/teams/messages") {
      if (req.method !== "POST") return send(405, { error: "Not allowed" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 200_000) return send(413, { error: "Request too large" })
      }
      let activity
      try { activity = JSON.parse(raw) } catch { return send(400, { error: "Not a message" }) }
      if (!activity || typeof activity !== "object") return send(400, { error: "Not a message" })
      const { status, body, after } = await teams.receive(req.headers.authorization, activity)
      send(status, body)
      if (after) Promise.resolve().then(after).catch((error) => console.warn(`teams: ${error.message}`))
      return
    }
    if (req.method === "GET" && path === "/ati/our-tickets") return send(200, { tickets: ourTickets.show() })
    if (req.method === "GET" && path === "/ati/teams") return send(200, teams.summary())
    // The page behind a link in a triage mail, and the person's choice on it. The link carries its own key.
    // A reply by mail to a triage mail, handed on by the mail service. The key in the reply address is the proof,
    // as the key in a link is. The reply is read, checked and then handled exactly like a press on a button.
    if (req.method === "POST" && /^\/ati\/triage\/[\w-]+\/reply$/.test(path)) {
      const key = path.split("/")[3]
      const item = triage.find(key)
      if (!item) return send(404, { error: "Nothing waits under this key." })
      if (limited(ip, "trr", 30, 10 * 60e3)) return send(429, { error: "Too many." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4000) return send(413, { error: "Request too large" })
      }
      const words = String(JSON.parse(raw || "{}").text ?? "").slice(0, 1000)
      const back = (line) => sendMail({ kind: "triage", subject: `[${item.ref}] ${line}`.slice(0, 110), text: [`Reference ${item.ref}`, "", `You replied: "${words}"`, "", line, "", triage.find(key)?.state === "waiting" ? `The choices are still open here: ${process.env.ATI_PUBLIC_URL ?? ""}/ati/triage/${key}` : `The whole trail: ${process.env.ATI_PUBLIC_URL ?? ""}/ati/ref/${item.ref}`].join("\n"), reply_to: process.env.TRIAGE_REPLY_DOMAIN ? `reply+${key}@${process.env.TRIAGE_REPLY_DOMAIN}` : undefined }).catch(() => {})
      if (stop.on()) { back("Nothing was done: all agents are stopped at the moment. Your question stays open; reply again when they work."); return send(200, { handled: false, stopped: true }) }
      if (item.state !== "waiting") { back(`This was already handled: ${item.outcome ?? item.state}`); return send(200, { handled: false }) }
      const read = await readReply(item, words)
      if (read.unclear) { back(`Nothing was done, because ${read.unclear}. Reply again, or use a link.`); return send(200, { handled: false, why: read.unclear }) }
      const result = await triage.choose(key, read.action, read.text, TRIAGE_ACTS, { how: "a reply from the team's mailbox" })
      back(result.status === 200 ? `Done. ${result.message}` : `Nothing was done. ${result.message}`)
      return send(200, { handled: result.status === 200, action: read.action })
    }
    if (path.startsWith("/ati/triage/")) {
      const key = path.slice("/ati/triage/".length)
      // The page's own small script (the buttons show that they work) runs; nothing else does.
      const nonce = randomBytes(16).toString("base64")
      const html = (status, body) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` }); res.end(body) }
      if (req.method === "GET") return html(triage.find(key) ? 200 : 404, triagePage(triage.find(key), { open: new URL(req.url, "http://x").searchParams.get("do"), nonce }))
      if (req.method !== "POST") return send(405, { error: "Not allowed" })
      if (limited(ip, "tri", 20, 10 * 60e3)) return html(429, triagePage(triage.find(key), { message: "Too many tries. Wait a few minutes.", nonce }))
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4000) return send(413, { error: "Request too large" })
      }
      const form = new URLSearchParams(raw)
      const result = await triage.choose(key, form.get("do"), form.get("text"), TRIAGE_ACTS, { how: "through the link in the mail to the team" })
      return html(result.status, triagePage(triage.find(key), { message: result.message, nonce }))
    }
    if (req.method === "GET" && path === "/ati/triage") return send(200, triage.summary())
    // For anyone: the rules in force and recent requests, without names, references or trails.
    if (req.method === "GET" && path === "/ati/public") {
      const { rules: desk } = await deskData()
      const view = { services: publicRules({ services: DESK_SERVICES, home: DESK_HOME, desk, register: rules.all() }), requests: publicRequests(auditTail(1000), { roles: Object.keys(ROLES) }), stop: stop.shown() }
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      return res.end(publicPage(view, { style: DESK_STYLE }))
    }
    // The one gate for reading: the control room, the desk, the cockpit and the trails. An asker's link opens its own trail.
    if (req.method === "GET" && needsSignIn(path) && !READING_OPEN && !mayRead(who(keyOf(req)))
      && !(path.startsWith("/ati/ref/") && trails.opens(path.slice("/ati/ref/".length).toUpperCase(), new URL(req.url, "http://x").searchParams.get("k")))) {
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(401, { error: "Reading this takes a sign-in.", sign_in: `${there ? WHOLESALER.url : CONTROL_URL}/ati/signin`, for_anyone: "/ati/public" })
      res.writeHead(302, { location: there ? "/ati/signin" : wayIn({ url: req.url, host: req.headers.host, control: CONTROL_URL }), "cache-control": "no-store", "referrer-policy": "no-referrer" })
      return res.end()
    }
    // The rules desk: what waits for the team and which rules are in force. A person who opens it gets a page;
    // a program that asks for data gets data. It reads only.
    // The control room: the front page of the side where the system is run.
    if (req.method === "GET" && (path === "/ati/control" || (path === "/" && String(req.headers.host ?? "").startsWith("control.")))) {
      if (path === "/") { res.writeHead(302, { location: "/ati/control", "cache-control": "no-store" }); return res.end() }
      const tail = auditTail(200).filter((e) => !["tester", "sandbox"].includes(e.source))
      const tests = testsNow()
      const view = controlView({ services: DESK_SERVICES, rules: rules.all(), settings: cockpit.get(), does: DOES, health: healthNow(), tests: testsCount(tests), requests: tail, explorer: outside?.runs.list() ?? null, stop: stop.view(), acts: acts.last(12).map((a) => shownAct(a, { names: !READING_OPEN })), copied: acts.copied(), visitors: { ...rolesAsked(ROLES_FILE), unplaced: unplacedAsked(UNPLACED_FILE), recommendations: earlier(ASSESSED_FILE).recommendations }, suggestions: READING_OPEN ? null : { waiting: suggestions.asked(), in_turn: suggestions.waiting(cockpit.get().watch.sure) }, genesis: READING_OPEN ? null : genesis.needs() })
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(controlPage(view, { style: DESK_STYLE, nonce, home: DESK_HOME }))
    }
    // Test first: every failing check of the QA agent and every test it proposes, and what a named person of the owning team said of it.
    if (req.method === "GET" && path === "/ati/tests") {
      const view = testsNow()
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(testsPage(view, { style: DESK_STYLE, nonce }))
    }
    // What the opportunity agent asks, and a named person's answer (suggestions.mjs).
    if (req.method === "GET" && path === "/ati/suggestions") {
      const view = suggestionsView(suggestions, { labels: DESK_SERVICES, names: !READING_OPEN, works: !READING_OPEN, sure: cockpit.get().watch.sure, outside: !!outsideReader && !READING_OPEN && cockpit.get().watch.far > 0 })
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(suggestionsPage(view, { style: DESK_STYLE, nonce }))
    }
    // The made-up customers, what the opportunity agent made of their visits, and the jobs that were meant.
    if (req.method === "GET" && path === "/ati/customers") {
      const view = { rows: score.view(), numbers: score.numbers(), works: !READING_OPEN, on: madeUp() }
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      return res.end(customersPage(view, { style: DESK_STYLE }))
    }
    // The Genesis agents: the jobs that wait for a person, every agent, and the monitor of one (genesis-page.mjs).
    if (req.method === "GET" && (path === "/ati/genesis" || path.startsWith("/ati/genesis/"))) {
      const a = path === "/ati/genesis" ? null : genesis.find(path.slice("/ati/genesis/".length)), jobs = genesis.openJobs(), about = path.startsWith("/ati/genesis/talk/") ? path.slice("/ati/genesis/talk/".length) : null
      const job = about && Object.hasOwn(jobs, about) ? { id: about, ...jobs[about] } : null
      if (!a && !job && path !== "/ati/genesis") return send(404, { error: "There is no such agent." })
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, a ?? (job ? { id: job.id, plan: job.plan } : null) ?? { jobs: genesis.jobs(), agents: genesis.agents(), day: genesis.day() })
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(job ? interviewPage(job, { style: DESK_STYLE, nonce, links: talkLinks.view(job.id) }) : a ? monitorPage(a, genesis, { style: DESK_STYLE, nonce }) : genesisPage(genesis, { style: DESK_STYLE, nonce, works: !READING_OPEN, on: madeUp(), exists: existsFor }))
    }
    if (req.method === "POST" && ["/ati/genesis/tell", "/ati/genesis/reading", "/ati/genesis/drop", "/ati/genesis/plan", "/ati/genesis/close", "/ati/genesis/open", "/ati/genesis/told", "/ati/genesis/back", "/ati/genesis/stop", "/ati/genesis/start", "/ati/genesis/say", "/ati/genesis/interview", "/ati/genesis/link"].includes(path)) {
      if (limited(ip, "ge", 40, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") ?? {} } catch { return send(400, { error: "Send it as JSON." }) }
      if (path === "/ati/genesis/interview") {
        const { did: _, status, message, ...more } = await interviews[input.what === "start" ? "start" : "step"](input, who(keyOf(req)))
        return send(status, status === 200 ? { message, ...more } : { error: message })
      }
      // A link for somebody outside (talk-links.mjs). The server sends it to nobody.
      if (path === "/ati/genesis/link") {
        const person = who(keyOf(req)), make = input.what === "make"
        const { status, message, url } = make ? talkLinks.make(String(input.id ?? ""), person) : talkLinks.withdraw(String(input.link ?? ""), person)
        if (status === 200) byPerson(make ? `made a link for a conversation · ${String(input.id).slice(0, 40)}` : "took back a link for a conversation", person)
        return send(status, status === 200 ? { message, ...(url ? { url } : {}) } : { error: message })
      }
      const person = who(keyOf(req)), r = await genesis[path.slice("/ati/genesis/".length)](String(input.id ?? "").slice(0, 40), input, person)
      if (r.did) byPerson(r.did, person)
      return send(r.status, r.status === 200 ? { message: r.message, done: r.done ?? [], ...(r.say ? { say: r.say, held: r.held } : {}) } : { error: r.message })
    }
    // Somebody outside, with a link of their own. The link travels after the # and in the body, never in an address.
    if (req.method === "GET" && path === "/ati/talk") {
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-robots-tag": "noindex",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(guestPage({ style: DESK_STYLE, nonce, privacy: PRIVACY_LINE }))
    }
    if (req.method === "POST" && ["/ati/talk", "/ati/talk/take-back"].includes(path)) {
      if (limited(ip, "gt", 60, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") ?? {} } catch { return send(400, { error: "Send it as JSON." }) }
      const answer = ({ status, message, ...more }) => send(status, status === 200 ? { message, ...more } : { error: message })
      if (path === "/ati/talk/take-back") return answer(talkLinks.takeBack(input.key))
      const guest = talkLinks.guest(input.key)
      if (input.what === "look" || !guest) { const r = talkLinks.look(input.key); return answer(input.what === "look" || r.status !== 200 ? r : { status: 409, message: "This conversation is finished." }) }
      if (input.what !== "start") return answer(await interviews.step({ talk: input.talk, what: input.what, words: input.words, agreed: input.what === "keep" }, guest))
      const agreed = input.agreed === true, not = agreed ? talkLinks.begins(guest.guest) : null
      return answer(not ?? await interviews.start({ id: guest.job, mode: "alone", agreed }, guest))
    }
    if (req.method === "POST" && ["/ati/suggestions/answer", "/ati/suggestions/back"].includes(path)) {
      if (limited(ip, "ta", 40, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 3000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const id = String(input?.id ?? "").slice(0, 60), person = who(keyOf(req)), team = suggestions.find(id)?.team
      const r = path.endsWith("/back") ? suggestions.back(id, person) : await suggestions.answer(id, { said: input?.said, reason: input?.reason, until: input?.until, to: input?.to }, person)
      if (r.status === 200) byPerson(r.did, person, { for: DESK_SERVICES[team] ?? "What no service covers" })
      return send(r.status, r.status === 200 ? { message: r.message, done: r.done ?? [] } : { error: r.message })
    }
    // The answer itself, or taking one back. A person's own act: it stays open while the agents are stopped (stop.mjs).
    if (req.method === "POST" && ["/ati/tests/answer", "/ati/tests/back"].includes(path)) {
      if (limited(ip, "ta", 40, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 3000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const id = String(input?.id ?? "").slice(0, 120)
      // A check of the last report, or a proposed test that is in front of people.
      const check = askedTest(id, healthNow(), testsNow())
      const person = who(keyOf(req))
      const back = path.endsWith("/back")
      const r = back ? testAnswers.back(id, person, check) : testAnswers.answer(check, { said: input?.said, reason: input?.reason, until: input?.until }, person)
      // One line in the log of acts, short enough to stay whole in the copy on AWS: the answer and the test's reference.
      if (r.status === 200) byPerson(back ? `took back an answer on a test · ${id}` : `answered a test: ${{ right: "right", wrong: "wrong", later: "not now" }[input.said]} · ${id}`, person, { for: check?.owner ?? testAnswers.all()[id]?.owner })
      return send(r.status, r.status === 200 ? { message: r.message, done: r.done ?? [] } : { error: r.message })
    }
    // Signing in by mail: the page, asking for a link, handing it in, signing out.
    if (req.method === "GET" && path === "/ati/signin") {
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(signInPage({ nonce, style: DESK_STYLE, microsoft: microsoft.on, mail: accounts.mail(), services: DESK_SERVICES, other: there ? { name: WHOLESALER.name, home: "/", control: CONTROL_URL } : null }))
    }
    // Signing in with Microsoft: going there, and coming back with Microsoft's signed statement.
    if (path === "/ati/signin/microsoft/start" || path === "/ati/signin/microsoft") {
      if (!microsoft.on) return send(404, { error: "Not found" })
      const go = (location, cookies = []) => { res.writeHead(303, { location, "cache-control": "no-store", "referrer-policy": "no-referrer", ...(cookies.length ? { "set-cookie": cookies } : {}) }); res.end() }
      const page = (to, hash) => `/ati/signin${to ? `?to=${encodeURIComponent(to)}` : ""}#${hash}`
      if (limited(ip, "ms", 30, 10 * 60e3)) return go(page(null, "no=busy"))
      if (path.endsWith("/start")) {
        if (req.method !== "GET") return send(405, { error: "Open this address in a browser." })
        const { location, cookie } = microsoft.start(safeTo(new URL(req.url, "http://x").searchParams.get("to")), there ? WHOLESALER.url : undefined)
        return go(location, [cookie])
      }
      if (req.method !== "POST") return go("/ati/signin")
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 20_000) return send(413, { error: "Request too large" })
      }
      const { person, no, to } = await microsoft.back(new URLSearchParams(raw), req.headers.cookie)
      if (!person) return go(page(to, `no=${no}`), [microsoft.clear])
      const r = signIn.account(accounts.seen(person))
      return r.status === 200 ? go(page(to, "in"), [microsoft.clear, keepCookie(r.key)]) : send(r.status, { error: r.message })
    }
    // People and roles: who signed in, and what each may do. For admins.
    if (req.method === "GET" && path === "/ati/people") {
      const me = who(keyOf(req))
      const html = String(req.headers.accept ?? "").includes("text/html")
      if (!html) return me?.admin ? send(200, { people: accounts.all(), by_mail: people.everyone(), log: accounts.log(), mail: accounts.mail() }) : send(403, { error: "Only an admin sees this." })
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(me?.admin ? 200 : 403, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(peoplePage({ me, people: me?.admin ? accounts.all() : [], byMail: me?.admin ? people.everyone() : [], log: me?.admin ? accounts.log() : [], mail: accounts.mail(), services: ROLE_SERVICES }, { style: DESK_STYLE, nonce }))
    }
    if (req.method === "POST" && ["/ati/people/role", "/ati/people/mail", "/ati/people/name", "/ati/people/unname", "/ati/signin/as"].includes(path)) {
      if (limited(ip, "pr", 60, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const key = keyOf(req)
      const me = who(key)
      let r
      if (path === "/ati/signin/as") {
        if (!me?.super && me?.real !== "super") return send(403, { error: "Only the super admin can look as another role." })
        const [role, service] = String(input?.as ?? "").split(":")
        const as = role === "admin" || role === "reader" ? { role } : role === "member" && Object.hasOwn(DESK_SERVICES, service ?? "") ? { role, services: [service] } : null
        if (role && !as) return send(400, { error: "Choose one of the roles." })
        r = signIn.setAs(key, as)
      } else if (path.endsWith("name")) r = accounts.named(me, { people, name: input?.name, services: input?.services, remove: path.endsWith("/unname") })
      else r = path.endsWith("/mail") ? accounts.setMail(me, input?.on === true) : accounts.give(me, String(input?.id ?? ""), { role: input?.role || null, services: input?.services })
      if (r.status === 200) byPerson({ as: "looked as another role", name: "added a person who signs in by mail", unname: "removed a person who signs in by mail", mail: "changed whether signing in by mail is open", role: "changed what an account may do" }[path.split("/").pop()], me)
      return send(r.status, r.status === 200 ? { message: r.message } : { error: r.message })
    }
    if (req.method === "POST" && ["/ati/signin/ask", "/ati/signin/use", "/ati/signin/out"].includes(path)) {
      const ask = path.endsWith("/ask")
      if (limited(ip, ask ? "sa" : "su", ask ? 5 : 20, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      if (ask) {
        const r = await signIn.ask(input?.name, there ? { at: WHOLESALER.url, place: WHOLESALER.name } : {})
        return send(r.status, r.status === 200 ? { message: r.message } : { error: r.message })
      }
      if (path.endsWith("/out")) {
        const r = signIn.out(keyOf(req))
        if (r.status === 200) res.setHeader("set-cookie", dropCookie)
        return send(r.status, r.status === 200 ? { message: r.message } : { error: r.message })
      }
      const r = signIn.use(input?.token)
      if (r.status !== 200) return send(r.status, { error: r.message })
      res.setHeader("set-cookie", keepCookie(r.key))
      return send(200, { message: r.message, person: who(r.key) ?? { name: r.name }, until: r.until })
    }
    // "What would it take?" for a part of the map: somebody asks, and the page asks how it stands (evolve.mjs).
    if (req.method === "POST" && (path === "/ati/map/ask" || path === "/ati/map/look")) {
      if (path.endsWith("/ask") && limited(ip, "ma", 20, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const id = String(input?.part ?? "").slice(0, 40), person = who(keyOf(req))
      if (!person?.role) return send(403, { error: "Only a named person with a role can ask this. Sign in first." })
      if (path.endsWith("/look")) return send(200, { going: evolve.going(id) })
      if (!(mayStop(person) || mayStart(person))) return send(403, { error: "Asking takes a role as admin or team member, or the cockpit. You can look." })
      const r = evolve.want(id, person)
      if (r.status === 200 && r.going) { byPerson("asked what it would take to move a part of the map", person); evolve.run().catch((error) => console.error(`The look at a part of the map failed: ${String(error?.message ?? error).slice(0, 160)}`)) }
      return send(r.status, r.status === 200 ? { message: r.message, going: !!r.going } : { error: r.message })
    }
    // The cockpit. Whoever may read may look; only an expert (a named person of "cockpit") moves the sliders.
    if (req.method === "GET" && path === "/ati/cockpit") {
      const view = { settings: cockpit.get(), history: cockpit.history(), watchHistory: cockpit.watchHistory(), queues: teamQueues(), map: mapView({ contract, rules: confirmedRules(), audit: linesOf(AUDIT), facts: evolve.view(), genesis: genesis.onMap() }), outside: !!outsideReader && !READING_OPEN }
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(cockpitPage({ ...view, copy: process.env.WORKSHOP === "on", nonce, style: DESK_STYLE, switcher: `<nav style="margin:.6rem 0 1rem"><a href="/ati/control">Control room</a> · <a href="/ati/desk">The rules desk</a> · <a href="/ati/signin?to=/ati/cockpit">Sign in or out</a></nav>` }))
    }
    if (req.method === "POST" && ["/ati/cockpit/set", "/ati/cockpit/undo", "/ati/cockpit/replay"].includes(path)) {
      if (limited(ip, "ck", 40, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 30000) return send(413, { error: "Request too large" }) // the card "What we watch" sends its list of sources
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      if (!input || typeof input !== "object") return send(400, { error: "Send it as JSON." })
      const known = who(keyOf(req), "cockpit")
      const person = known ? { ...known, expert: true } : null
      if (!person) return send(403, { error: "Only an expert can use the cockpit's sliders. Others can look." })
      const asked = { ...(typeof input.does === "number" ? { does: input.does } : {}), ...(typeof input.sure === "number" ? { sure: input.sure } : {}), ...(typeof input.doubt === "number" ? { doubt: input.doubt } : {}), ...(typeof input.runs === "number" ? { runs: input.runs } : {}), ...(typeof input.thinks === "number" ? { thinks: input.thinks } : {}), ...(input.watch !== undefined ? { watch: input.watch } : {}), ...(input.lines !== undefined ? { lines: input.lines } : {}) }
      if (path.endsWith("/replay")) {
        const next = checkedSettings(asked, cockpit.get())
        if (!next.ok) return send(400, { error: next.why })
        const since = Date.now() - 30 * 864e5
        // The card "What we watch" looks back at what happened here: what it would have started, and the room in the queues.
        if (input.watch !== undefined) {
          const now = new Date(), is = teamQueues(), then = teamQueues(next.settings.watch.room)
          return send(200, { ...lookBack({ audit: linesOf(AUDIT), unplaced: linesOf(UNPLACED_FILE), checks: healthNow()?.checks ?? [], answers: testAnswers.all(), acts: acts.last(1e6), jobs: jobs.events() }, next.settings.watch, now), rooms: is.map((q, i) => ({ label: q.label, now: q.room, then: then[i]?.room ?? q.room })) })
        }
        const entries = existsSync(AUDIT) ? readFileSync(AUDIT, "utf8").trim().split("\n").slice(-3000).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((e) => e && Date.parse(e.at) >= since) : []
        return send(200, replay(entries, next.settings, { decide, contract, current: cockpit.get(), changes: (answers, bands) => (answers?.asks_discount ?? 0) >= bands.high }))
      }
      const result = path.endsWith("/set") ? cockpit.set(asked, person) : cockpit.undo(person, input.card === "watch" ? "watch" : null)
      if (result.status === 200) byPerson(path.endsWith("/set") ? "changed a setting in the cockpit" : "took a cockpit setting one step back", person)
      return send(result.status, result.status === 200 ? { message: result.message, settings: result.settings } : { error: result.message })
    }
    // One desk for every service: the service is picked at the top. The earlier separate pages lead here.
    const deskOf = req.method === "GET" && path === "/ati/desk" ? new URL(req.url, "http://x").searchParams.get("service") : null
    if (req.method === "GET" && path.startsWith("/ati/desk/rules/") && String(req.headers.accept ?? "").includes("text/html")) {
      const service = path.slice("/ati/desk/rules/".length)
      if (!RULE_SERVICES[service]) return send(404, { error: "No such service." })
      res.writeHead(302, { location: `/ati/desk?service=${service}`, "cache-control": "no-store" })
      return res.end()
    }
    if (deskOf && RULE_SERVICES[deskOf]) return rulesDesk(deskOf, req, res, send)
    if (req.method === "GET" && path === "/ati/desk") {
      const view = await deskData()
      if (!String(req.headers.accept ?? "").includes("text/html")) return send(200, view)
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      // A guest copy has no Harbour page of its own to answer on, so its items carry no link.
      return res.end(deskPage(view, { answerUrl: workshops ? "" : DESK_ANSWER_URL, nonce, services: deskSwitch(DESK_SERVICES, DESK_HOME) }))
    }
    // One decision: the two rules it can become, and where it stands.
    if (req.method === "GET" && path.startsWith("/ati/desk/decision/")) {
      const id = decodeURIComponent(path.slice("/ati/desk/decision/".length)).slice(0, 40)
      const view = await deskData()
      const item = view.waiting.find((w) => w.id === id && w.if_yes) ?? null
      const done = !item && choices.get(id)?.state === "in force" ? choices.get(id) : null
      if (!String(req.headers.accept ?? "").includes("text/html")) return item ? send(200, item) : send(404, { error: "No decision waits under this address." })
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(item || done ? 200 : 404, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(decisionPage(item, { done, nonce, people: view.people, read: historyLine(historyNow()) }))
    }
    // The rules agent: what each of the two draft rules would change.
    if (req.method === "GET" && path.startsWith("/ati/desk/consequences/")) {
      if (limited(ip, "rc", 40, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      const id = decodeURIComponent(path.slice("/ati/desk/consequences/".length)).slice(0, 40)
      const view = await withHistory()
      const item = view.waiting.find((w) => w.id === id && w.if_yes)
      if (!item) return send(404, { error: "No decision waits under this address." })
      const [status, body] = await rulesAgent.consequences(item, view)
      return send(status, body)
    }
    // A question to the rules agent about one decision. Whoever may read may ask; nothing of it is kept.
    if (req.method === "POST" && path === "/ati/desk/ask") {
      if (limited(ip, "ra", 12, 10 * 60e3)) return send(429, { error: "Too many questions. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      if (!READING_OPEN && !mayRead(who(keyOf(req)))) return send(401, { error: "Asking the rules agent takes a sign-in." })
      const view = await withHistory()
      const item = view.waiting.find((w) => w.id === String(input?.id ?? "").slice(0, 40) && w.if_yes)
      if (!item) return send(404, { error: "No decision waits under this address." })
      const [status, body] = await rulesAgent.answer(item, view, input?.question, input?.messages)
      return send(status, body)
    }
    // A named person chooses a rule; a second named person approves it or sends it back. Only then is it in force.
    if (req.method === "POST" && ["/ati/desk/choose", "/ati/desk/review"].includes(path)) {
      if (limited(ip, "dc", 30, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const person = who(keyOf(req), DESK.service.id)
      const id = String(input?.id ?? "").slice(0, 40)
      const question = (currentDraft()?.questions ?? []).find((q) => q.id === id && !q.answered && q.yes_no) ?? null
      if (path.endsWith("/choose")) {
        const result = choices.choose(question, input?.value, person)
        if (result.status === 200) byPerson("chose on the rules desk; a colleague reviews it", person, { for: DESK_SERVICES[DESK_HOME] })
        return send(result.status, result.status === 200 ? { message: result.message } : { error: result.message })
      }
      const result = choices.review(id, input?.do, input?.remark, person)
      if (result.status !== 200) return send(result.status, { error: result.message })
      byPerson(input.do === "approve" ? "approved a choice on the rules desk" : "sent a choice back on the rules desk", person, { for: DESK_SERVICES[DESK_HOME] })
      if (input.do !== "approve") return send(200, { message: result.message })
      if (!question) return send(409, { error: "This decision is not open any more." })
      // Approved: from here it goes the way an answer of the team always went, with who chose and who approved.
      const [status, body] = await handleAnswer({ question_id: id, value: result.choice.value }, ip, { chosen_by: result.choice.chosen_by, reviewed_by: person.name })
      if (status !== 200) return send(status, body)
      choices.done(id, person)
      heldAgainstOpen({ name: question.about, statement: result.choice.statement }).catch(() => {})
      return send(200, { message: "Approved. The rule is in force." })
    }
    // The rules of one service as data, for a program that asks.
    if (req.method === "GET" && path.startsWith("/ati/desk/rules/")) {
      const service = path.slice("/ati/desk/rules/".length)
      if (!RULE_SERVICES[service]) return send(404, { error: "No such service." })
      return rulesDesk(service, req, res, send)
    }
    // A named person confirms a rule, sets a proposal aside, or proposes a change to a rule. The yes is given here and nowhere else.
    if (req.method === "POST" && ["/ati/desk/rules/confirm", "/ati/desk/rules/withdraw", "/ati/desk/rules/propose"].includes(path)) {
      if (limited(ip, "dr", 30, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 3000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const id = String(input?.id ?? "").slice(0, 12)
      // One link can count for several services: the person answers for the service of this rule.
      const about = rules.get(id)?.service ?? (typeof input?.service === "string" && RULE_SERVICES[input.service] ? input.service : null)
      const person = (about && who(keyOf(req), about)) || (who(keyOf(req)) ? { ...who(keyOf(req)), service: null } : null)
      if (!person) return send(403, { error: "Only a named person can do this. Sign in first." })
      if (!person.service) return send(403, { error: `You are signed in, but not named for ${RULE_SERVICES[about] ?? "this service"}. Ask an admin for this role under “People and roles”.` })
      if (path.endsWith("/propose")) {
        // A change to a rule in force, or a new rule, in the person's own words. It waits for a yes like any other.
        const earlier = id ? rules.get(id) : null
        if (id && (!earlier || earlier.service !== person.service || earlier.state !== "in force")) return send(409, { error: "That rule is not in force, so it cannot be changed." })
        const rule = await rules.propose({ service: person.service, statement: input?.statement, why: input?.why, by: person.name, replaces: earlier?.id ?? null })
        if (rule) byPerson(`proposed rule ${rule.id}`, person, { for: RULE_SERVICES[person.service] })
        return rule ? send(200, { message: rule.ticket ? `Proposed. Its ticket is ${rule.ticket}; it waits for a yes here.` : "Proposed. It waits for a yes here; its ticket follows.", rule: { id: rule.id, ticket: rule.ticket ?? null } }) : send(400, { error: "Write the rule as one plain sentence." })
      }
      const result = path.endsWith("/confirm") ? await rules.confirm(id, person) : rules.withdraw(id, person)
      if (result.status === 200) byPerson(`${path.endsWith("/confirm") ? "confirmed" : "set aside"} rule ${id}`, person, { for: RULE_SERVICES[person.service] })
      return send(result.status, result.status === 200 ? { message: result.message, done: result.done ?? [] } : { error: result.message })
    }
    // Who is signed in on this browser.
    if (req.method === "POST" && path === "/ati/desk/me") {
      if (limited(ip, "dm", 60, 10 * 60e3)) return send(429, { error: "Too many tries. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const asked = typeof input?.service === "string" ? input.service : null
      const person = (asked && who(keyOf(req), asked)) || who(keyOf(req))
      return person ? send(200, { person: { ...person, here: !asked || person.services.includes(asked), expert: person.services.includes("cockpit"), may_stop: mayStop(person), may_start: mayStart(person) } }) : send(404, { error: "You are not signed in on this browser." })
    }
    // The public half of the agent's key for the wholesaler's Salesforce account, and whether the agent gets in there.
    if (wholesaler && req.method === "GET" && path === "/ati/wholesaler/certificate") { const pem = wholesaler.certificate(); res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); return res.end(pem) }
    if (wholesaler && req.method === "GET" && path === "/ati/wholesaler/ready") return send(200, await wholesaler.ready())
    // The page where a salesperson talks to the wholesaler's agent. Looking takes a role (reading.mjs), talking one as admin or team member.
    if (salesDesk && req.method === "GET" && path === "/ati/wholesaler") {
      const nonce = randomBytes(16).toString("base64")
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      return res.end(salesPage({ nonce }))
    }
    if (salesDesk && ((req.method === "GET" && path === "/ati/wholesaler/talk") || (req.method === "POST" && /^\/ati\/wholesaler\/(say|yes|no|again)$/.test(path)))) {
      const key = keyOf(req), person = who(key)
      // Salesforce's terms: only people with a login of their own there. Those logins are the super admin's.
      const mayReal = Boolean(person?.super), notYours = "The real Salesforce account is only for its owner. Your practice account has the same rules."
      if (req.method === "GET") {
        const real = new URL(req.url, "http://x").searchParams.get("account") === "real"
        if (real && !mayReal) return send(403, { error: notYours })
        const [status, body] = await salesDesk.view(key, person?.name, { real })
        return send(status, { ...body, mayReal })
      }
      if (!mayStop(person)) return send(403, { error: "Talking to this agent takes a role as admin or team member. You can look." })
      if (limited(ip, "sal", 60, 10 * 60e3)) return send(429, { error: "Too many messages in a short time. Wait a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      if (input?.account === "real" && !mayReal) return send(403, { error: notYours })
      const [status, body] = await salesDesk.act(key, person.name, path.split("/")[3], input ?? {}, { real: input?.account === "real" })
      return send(status, { ...body, mayReal })
    }
    // The service explorer at work: its page, its runs, and starting one. In a guest copy the services of the shop; on
    // the first Harbour the two example systems, where starting takes a role.
    if (path === "/ati/explore" || path.startsWith("/ati/explore/")) {
      const looks = explorations ?? outside.runs
      const [, , , what, rid] = path.split("/")
      // The key the example servers lock their test logins with. It opens nothing.
      if (req.method === "GET" && what === "key" && outside) { const open = outside.keys.open(); res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); return res.end(open) }
      if (req.method === "GET" && !what) {
        const nonce = randomBytes(16).toString("base64")
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
          "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        })
        return res.end(explorePage({ nonce, ...(outside ? { lede: OUTSIDE_LEDE } : {}) }))
      }
      if (req.method === "GET" && what === "runs") return send(200, { services: looks.services(), runs: looks.list() })
      if (req.method === "GET" && what === "run") {
        const r = looks.get(rid, Math.max(0, Number(new URL(req.url, "http://x").searchParams.get("from")) || 0))
        return r ? send(200, r) : send(404, { error: "There is no such run." })
      }
      if (req.method !== "POST" || what !== "start") return send(404, { error: "Not found" })
      const person = outside ? who(keyOf(req)) : null
      if (outside && !mayStop(person)) return send(403, { error: "Starting the explorer takes a role as admin or team member. You can watch the earlier runs." })
      if (limited(ip, "exp", 8, 60 * 60e3)) return send(429, { error: "Too many runs started from here. Try again in an hour." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      return send(...looks.begin({ service: input?.service, model: input?.model, looks: input?.looks, by: person?.name }))
    }
    // The workshop: a guest wraps a service, step by step. Only in a guest copy.
    if (path === "/ati/workshop" || path.startsWith("/ati/workshop/")) {
      if (!workshops) return send(404, { error: "No workshop runs here." })
      const [, , , wid, act] = path.split("/")
      // The page; a program that asks for JSON gets how the workshops here stand.
      if (req.method === "GET" && !wid && !String(req.headers.accept ?? "").includes("application/json")) {
        const nonce = randomBytes(16).toString("base64")
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
          "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        })
        return res.end(workshopPage({ nonce }))
      }
      if (req.method === "GET" && !wid) return send(200, workshops.summary())
      if (req.method === "GET" && wid && !act) { const w = workshops.view(wid); return w ? send(200, w) : send(404, { error: "No workshop under this link." }) }
      if (req.method !== "POST" || (wid && !WORKSHOP_ACTS.includes(act)) || (!wid && act)) return send(404, { error: "Not found" })
      if (limited(ip, wid ? "wsa" : "wss", wid ? 90 : 8, wid ? 10 * 60e3 : 60 * 60e3)) return send(429, { error: wid ? "Too many clicks in a short time. Wait a few minutes." : "Too many workshops started from here. Try again in an hour." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2000) return send(413, { error: "Request too large" })
      }
      let input
      try { input = JSON.parse(raw || "{}") } catch { return send(400, { error: "Send it as JSON." }) }
      const [status, body] = !wid ? await workshops.start(input) : await workshops.act(wid, act, input ?? {})
      return send(status, body)
    }
    // The trail of one request, by its reference: what was asked, what was decided, where it went, what became of it.
    if (req.method === "GET" && path.startsWith("/ati/ref/")) {
      const ref = path.slice("/ati/ref/".length).toUpperCase()
      // A person who opens the link gets a page; a program that asks for data gets data.
      const asPage = String(req.headers.accept ?? "").includes("text/html")
      const page = (status, t) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" }); res.end(trailPage(t)) }
      if (!/^H-[0-9A-F]{6}$/.test(ref)) return asPage ? page(404, null) : send(404, { error: "No such reference." })
      // A change request has its own trail: where it landed, the tickets, and what a person decided.
      const change = changes.trail(ref)
      if (change) { const t = { ...change, person: triage.byRef(ref) }; return asPage ? page(200, t) : send(200, t) }
      const lines = existsSync(AUDIT) ? readFileSync(AUDIT, "utf8").trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
      const first = lines.find((l) => l.ref === ref)
      if (!first) return asPage ? page(404, null) : send(404, { error: "No such reference." })
      const steps = lines.filter((l) => l.id === first.id).map((l) => ({ at: l.at, what: l.state ?? `decided: ${l.verdict}`, ...(l.reason ? { reason: l.reason } : {}), ...(l.statuses && l.agent ? { agent: l.agent, access: l.access } : {}), ...(l.confirmed ? { confirmed: l.confirmed.how } : {}) }))
      const trail = { ref, asked_at: first.at, asked_by: first.requester?.label ?? null, request: first.request?.text ?? null, verdict: first.verdict, steps, person: triage.byRef(ref) }
      return asPage ? page(200, trail) : send(200, trail)
    }
    // For the one who asked: what became of a request that went to a person.
    if (req.method === "GET" && path === "/ati/outcome") {
      const found = triage.outcome(new URL(req.url, "http://x").searchParams.get("id") ?? "")
      return found ? send(200, found) : send(404, { error: "Nothing known under this id." })
    }
    if (req.method === "GET" && path === "/ati/translation") {
      // How the translated reads do: how many passed their checks, what held the others, and the last few.
      // It holds calls, never a request or who asked.
      return send(200, { ...translationSummary(TRANSLATION_FILE), reads: READS.map(({ path, what, filters }) => ({ path, what, filters })) })
    }
    // For this server's own QA agent only: put proposed calls for one request to both checks, with the live judge.
    // It calls no model and no product, and changes nothing.
    if (req.method === "POST" && path === "/ati/translation/check") {
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!own) return send(404, { error: "Not found" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      if (typeof input.request !== "string" || !Array.isArray(input.calls)) return send(400, { error: "Send request and calls" })
      const { plan, ...result } = await checkTranslation({ calls: input.calls }, { text: input.request.slice(0, 500), reads: READS })
      return send(200, { translation: result })
    }
    // For this server's own QA agent only: put one prepared discount next to its request, with the live judge.
    if (req.method === "POST" && path === "/ati/plan/check") {
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!own) return send(404, { error: "Not found" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const day = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v))
      if (typeof input.request !== "string" || typeof input.percentage !== "number" || ![input.today, input.from, input.until].every(day)) return send(400, { error: "Send request, today, percentage, audience, from and until" })
      const understood = { percentage: input.percentage, audience: input.audience, period: { starts_at: `${input.from}T00:00:00`, ends_at: `${input.until}T23:59:59` } }
      const check = await checkPlan({ text: input.request.slice(0, 500), understood }, { now: new Date(`${input.today}T12:00:00Z`) })
      return send(200, { plan: check ?? { passed: false, why: "not checked: TypeSafe is not connected" } })
    }
    // For this server's own QA agent only: put one suggestion of the opportunity agent to TypeSafe.
    if (req.method === "POST" && path === "/ati/suggestion/check") {
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!own) return send(404, { error: "Not found" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      if (!input.happened?.says || typeof input.wanted !== "string" || !Array.isArray(input.exists)) return send(400, { error: "Send happened, wanted and exists" })
      const { sure, each } = await weigh(input, typed).catch(() => ({ sure: null })), bar = cockpit.get().watch.sure
      return send(200, { suggestion: sure === null ? { passed: false, why: "not checked: TypeSafe is not connected" } : { passed: sure >= bar, sure, bar, each } })
    }
    if (req.method === "GET" && path === "/ati/wording") {
      // How the worded answers do: how many passed their checks, what held the others, and the last few.
      // It holds answers, never a request or who asked.
      return send(200, wordingSummary(WORDING_FILE))
    }
    // For this server's own QA agent only: put one wording to both checks, with the live judge.
    // It reads text and answers with numbers. It calls no model and no product, and changes nothing.
    if (req.method === "POST" && path === "/ati/wording/check") {
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!own) return send(404, { error: "Not found" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      if (typeof input.say !== "string" || typeof input.outcome !== "string" || typeof input.kind !== "string") return send(400, { error: "Send kind, outcome and say" })
      const facts = { asked: String(input.asked ?? "").slice(0, 500), asked_by: "", kind: input.kind, outcome: input.outcome.slice(0, 700), ...(input.understood ? { understood: input.understood } : {}), ...(input.result ? { result: input.result } : {}) }
      return send(200, { wording: await checkAnswer(facts, input.say.slice(0, 900)) })
    }
    if (req.method === "GET" && path === "/ati/log") {
      // Whoever signed in sees the whole entries; anyone else how each ended, and not what was asked.
      const log = auditTail(50).reverse()
      return send(200, { log: mayRead(who(keyOf(req))) ? log : publicLog(log, Object.keys(ROLES)) })
    }
    if (req.method === "POST" && (path === "/ati/ontology/answer" || path === "/ati/ontology/talk")) {
      const talk = path.endsWith("/talk")
      if (limited(ip, talk ? "t" : "a", talk ? 20 : 40, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 12_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const [status, body] = talk ? await handleTalk(input) : await handleAnswer(input, ip)
      return send(status, body)
    }
    if (req.method === "GET" && path === "/ati/agent") {
      // Whom a visitor's agent can represent, and how a visitor gets in. Not there while the agent is
      // switched off, so the page shows no tab for it.
      if (process.env.VISITOR_AGENT !== "on") return send(404, { error: "Not found" })
      return send(200, { roles: AGENT_ROLES.map(describe), own_role: true, unplaced: unplacedAsked(UNPLACED_FILE, 0).total, access: visitorAccess.mode, messages: visitorAccess.perKey })
    }
    if (req.method === "POST" && path === "/ati/agent/access") {
      // A visitor leaves an address; the mail service sends the link. The address is passed on and not kept here.
      if (process.env.VISITOR_AGENT !== "on") return send(404, { error: "Not found" })
      if (limited(ip, "vx", 5, 60 * 60e3)) return send(429, { error: "You can ask for a link five times an hour. Try again later." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const draft = !input.website && visitorAccess.mode === "email" ? drafts.put(input.draft) : null
      const [status, body] = await visitorAccess.request({ email: input.email, website: input.website, draft })
      return send(status, body)
    }
    // Back from the link in the mail: what the visitor typed before, handed out once.
    if (req.method === "POST" && path === "/ati/agent/draft") {
      if (process.env.VISITOR_AGENT !== "on") return send(404, { error: "Not found" })
      if (limited(ip, "vd", 30, 60 * 60e3)) return send(429, { error: "Too many tries. Try again later." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 200) return send(413, { error: "Request too large" })
      }
      const draft = drafts.take(JSON.parse(raw || "{}").id)
      return draft ? send(200, { draft }) : send(404, { error: "Nothing kept under this link." })
    }
    // For this server's own QA agent only: put one case to the gate on the visitor's agent, with the live judge.
    // It reads text and answers with numbers. It calls no product and changes nothing.
    if (req.method === "POST" && path === "/ati/agent/gate-check") {
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!own || process.env.VISITOR_AGENT !== "on") return send(404, { error: "Not found" })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const text = (v) => (typeof v === "string" ? v.slice(0, 1200) : "")
      // Going out, a case holds what the person said as one text, or a conversation: the person's words and the agent's questions.
      const told = Array.isArray(input.conversation)
        ? { conversation: input.conversation.slice(-12).map((m) => ({ who: m?.who === "agent" ? "agent" : "you", text: text(m?.text) })) }
        : { said: text(input.said) }
      const result = input.direction === "back"
        ? await checkBack({ request: text(input.request), answer: text(input.answer) })
        : input.direction === "out" ? await checkOut({ ...told, request: text(input.request), represents: text(input.represents) }) : undefined
      if (result === undefined) return send(400, { error: "direction must be out or back" })
      return send(200, { gate: result })
    }
    if (req.method === "POST" && (path === "/ati/agent/talk" || path === "/ati/agent/role")) {
      if (process.env.VISITOR_AGENT !== "on") return send(404, { error: "Not found" })
      // Only this server's own QA agent can label its conversations: it shows the server's own key.
      // Without a key set (a developer's own machine) that falls to callers on the machine itself.
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!own && limited(ip, "va", 20, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 20_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      // Everyone else needs the key from their mail. It is checked before any model is called.
      let left = null
      if (!own) {
        const pass = await visitorAccess.use(input.key)
        if (!pass.ok) return send(pass.status, { error: pass.error, ...(pass.access ? { access: pass.access } : {}) })
        left = pass.left
      }
      const who = typeof input.key === "string" && input.key ? input.key : `ip:${ip}`
      // The visitor says who they want to be. Typed questions read the role; code places it.
      if (path === "/ati/agent/role") {
        const text = cleanRole(input.role)
        if (text.length < 2) return send(400, { error: "Type the role you want to play, for example: store manager." })
        const judged = await readRole(text)
        const placed = place(text, judged.answers)
        const mine = { label: `${text} (a typed role)`, text, ...placed }
        typedRoles.set(who, mine)
        if (typedRoles.size > 5000) typedRoles.delete(typedRoles.keys().next().value)
        if (!(own && input.source === "tester")) recordRole(ROLES_FILE, { role: text, placed, source: judged.source })
        return send(200, {
          role: { id: "typed", label: mine.label, text, reading: placed.reading, nearest: ROLES[placed.nearest].label, borrows: ROLES[placed.base].label, feedback: placed.feedback, example: ROLES[placed.nearest].example },
          assessment: { source: judged.source, questions: Object.fromEntries(Object.entries(ROLE_QUESTIONS).map(([id, q]) => [id, q.q])), answers: judged.answers },
          ...(left === null ? {} : { messages_left: left }),
        })
      }
      const typed = input.role === "typed" ? typedRoles.get(who) : null
      if (input.role === "typed" && !typed) return send(409, { error: "Tell me again which role you want to play.", role: "needed" })
      const [status, body] = await handleVisitorAgent(input, ip, own && input.source === "tester" ? "tester" : "visitor", typed, who)
      return send(status, left === null ? body : { ...body, messages_left: left })
    }
    if (req.method === "POST" && (path === "/ati/agent/inbox" || path === "/ati/agent/inbox/decide")) {
      // What this visitor's agents handed over, and what waits for them as the receiving team.
      if (process.env.VISITOR_AGENT !== "on") return send(404, { error: "Not found" })
      if (limited(ip, "vi", 60, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      const deciding = path.endsWith("/decide")
      if (!own) {
        const pass = deciding ? await visitorAccess.use(input.key) : await visitorAccess.peek(input.key)
        if (!pass.ok) return send(pass.status, { error: pass.error, ...(pass.access ? { access: pass.access } : {}) })
      }
      const who = typeof input.key === "string" && input.key ? input.key : `ip:${ip}`
      if (deciding) {
        const item = handovers.get(String(input.id ?? ""))
        if (!item || item.who !== who) return send(404, { error: "Nothing waits under this id." })
        if (item.state !== "waiting") return send(409, { error: `This was already ${item.state}.` })
        if (input.yes === true) {
          // The receiving team's person says yes: the plan is carried out with that team's own rights.
          const [status, done] = await handleExecute({ id: item.plan_id }, { how: `a visitor, as the person of ${item.to_label}` })
          item.state = status === 200 && done.ok ? "confirmed" : status === 404 ? "expired" : "refused by the API"
          item.outcome = done.said ?? done.summary ?? done.error ?? null
        } else {
          pending.delete(item.plan_id)
          item.state = "declined"
        }
        item.decided_at = new Date().toISOString()
      }
      return send(200, { handovers: inbox(who) })
    }
    if (req.method === "POST" && (path === "/ati/request" || path === "/ati/execute")) {
      const write = path === "/ati/execute"
      if (limited(ip, write ? "w" : "r", write ? 5 : 30, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 10_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      // From outside, only the preset requesters can ask, and nobody can pose as the team or hide from the log.
      // Only this server's own QA agent and client agents can label their traffic: they show the server's own key.
      // (Where no key is set, as on a developer's machine, a call from the machine itself counts.)
      const own = process.env.JEV_KEY ? req.headers["x-internal-key"] === process.env.JEV_KEY : ip === direct
      if (!write) {
        // Every preset requester can ask here, Purchasing included: it gets a proposal, never a plan.
        if (!PUBLIC_ROLES.includes(input.role) && !AGENT_ROLES.includes(input.role)) return send(400, { error: "Unknown requester" })
        if (!(own && ["tester", "agent"].includes(input.source))) input.source = "visitor"
      }
      const by = write ? who(keyOf(req)) : null
      const [status, body] = write ? await handleExecute(input, by ? { who: by.name, how: "signed in, on the page" } : undefined) : await handleRequest(input, ip)
      return send(status, body)
    }
    send(404, { error: "Not found" })
  } catch (error) {
    if (error?.stopped) return send(503, { error: STOPPED, stopped: true })
    console.error(error)
    send(500, { error: "ATI could not handle this request." })
  }
}).listen(PORT, () => console.log(`Promotions & Pricing (ATI) on :${PORT} → ${API}`))
