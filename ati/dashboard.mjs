/**
 * The dashboarding agent: makes a dashboard for one team, on the fly, from what the pilot itself recorded.
 *
 * Code works out every number and puts it in a catalogue. The model sees the catalogue and the team, and
 * decides what this team should look at now: which numbers, which charts, in which order, and what needs
 * attention. It cannot invent a number: it refers to numbers by their id, and code fills them in. A sentence
 * in which the model wrote a figure itself is dropped.
 *
 * A team sees only what is its own: a brand team its own requests and its own shop, the owning team the
 * demand for its product and the state of its product.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { currentDraft, teamRules } from "./ontology.mjs"
import { proposals } from "./developer.mjs"
import { clients, AGENTS } from "./clients.mjs"
import { callModel } from "./model.mjs"
import { answersNow, standing, inFront } from "./test-answers.mjs"
import { keptNow } from "./proposed-tests.mjs"

const API = process.env.HARBOUR_API ?? "http://localhost:9000"
const AGENT_URL = process.env.AGENT_URL
const AUDIT = new URL("./audit.jsonl", import.meta.url)
const HEALTH = new URL("./health.json", import.meta.url)
const SEED = new URL("./seed.json", import.meta.url)
const CACHE = new URL("./dashboards.json", import.meta.url)
const DAY = 864e5

export const TEAMS = {
  "promotions-pricing": { label: "Promotions & Pricing team", about: "Owns the promotions and pricing service and its API. Other teams and agents ask it for things in plain language (ATI). It wants to know what is asked of it, what its service does wrong, and what is waiting for its decision." },
  "fresh-marketing": { label: "Harbour Fresh marketing team", brand: "fresh", about: "Runs the offers of the brand Harbour Fresh. It asks Promotions & Pricing for promotions. It wants to know which of its offers run, what happened to its requests, and what it is waiting for." },
  "market-marketing": { label: "Harbour Market marketing team", brand: "market", about: "Runs the offers of the brand Harbour Market. It asks Promotions & Pricing for promotions. It wants to know which of its offers run, what happened to its requests, and what it is waiting for." },
}

const VERDICTS = { accept: "Granted", questions: "Sent back with questions", people: "Sent to people", escalate: "Sent to the backlog", refused: "Refused" }
const SOURCES = { visitor: "Visitors of the page", agent: "Client agents", mcp: "Agents over MCP", team: "The team itself" }
const json = (url, fallback) => { try { return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : fallback } catch { return fallback } }
const days = (iso, now) => Math.max(0, Math.floor((now - new Date(iso)) / DAY))
const count = (list, key) => list.reduce((all, x) => ({ ...all, [key(x)]: (all[key(x)] ?? 0) + 1 }), {})
const asked = (r) => r.request?.text ?? (r.request?.agent ? `${r.request.agent.intent ?? "typed request"}${r.request.agent.statement ? `: ${r.request.agent.statement}` : ""}` : "")

/** Requests to Promotions & Pricing in the last 7 days. The QA agent's own traffic and try-outs are never demand. */
function requests(now) {
  if (!existsSync(AUDIT)) return []
  return readFileSync(AUDIT, "utf8").split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line) } catch { return null } })
    .filter((r) => r && r.verdict && now - new Date(r.at) < 7 * DAY && !["tester", "sandbox"].includes(r.source))
}

async function offers(brand) {
  const key = json(SEED, {})?.publishable_keys?.[brand] ?? (brand === "fresh" ? process.env.HARBOUR_SHOP_KEY : null)
  if (!key) return null
  try {
    const response = await fetch(`${API}/store/harbour/banners`, { headers: { "x-publishable-api-key": key }, signal: AbortSignal.timeout(8000) })
    return response.ok ? (await response.json()).banners ?? [] : null
  } catch { return null }
}

/** Everything this team may see, as numbers, series and lists with an id. */
export async function catalogue(teamId, nowIso = new Date().toISOString()) {
  const team = TEAMS[teamId], now = new Date(nowIso)
  const metrics = [], series = [], lists = []
  const metric = (id, label, value, about, unit) => metrics.push({ id, label, value, about, ...(unit ? { unit } : {}) })
  const bars = (id, label, counts, names, about) => series.push({ id, label, about, points: Object.entries(names).map(([k, name]) => ({ label: name, value: counts[k] ?? 0 })) })
  const perDay = (id, label, list, about) => series.push({ id, label, about, points: Array.from({ length: 7 }, (_, i) => { const d = new Date(now - (6 - i) * DAY).toISOString().slice(0, 10); return { label: d.slice(5), value: list.filter((r) => r.at.slice(0, 10) === d).length } }) })
  const all = requests(now)

  if (team.brand) {
    const role = teamId
    const mine = all.filter((r) => r.requester?.id === role)
    const by = count(mine, (r) => r.verdict)
    metric("my_requests", "Requests we sent, last 7 days", mine.length, "Everything this team asked of Promotions & Pricing, by people and by its own agent")
    metric("my_granted", "Granted", by.accept ?? 0, "Requests Promotions & Pricing could carry out")
    metric("my_questions", "Came back with questions", by.questions ?? 0, "Requests that were incomplete or unclear")
    metric("my_waiting", "Waiting on the other team", (by.escalate ?? 0) + (by.people ?? 0), "Requests sent to the backlog of Promotions & Pricing or to people")
    metric("my_refused", "Refused", by.refused ?? 0, "Requests a fixed rule or a confirmed rule said no to")
    metric("my_by_agent", "Sent by our own agent", mine.filter((r) => r.source === "agent").length, "Requests made by the team's client agent, not by a person")
    bars("my_outcomes", "What happened to our requests", by, VERDICTS, "Requests of this team by outcome, last 7 days")
    perDay("my_per_day", "Our requests per day", mine, "Requests of this team per day, last 7 days")
    lists.push({ id: "my_last_requests", label: "Our last requests", about: "The latest requests of this team and what happened", items: mine.slice(-6).reverse().map((r) => ({ text: asked(r).slice(0, 140), note: `${VERDICTS[r.verdict] ?? r.verdict} · ${SOURCES[r.source] ?? r.source} · ${r.at.slice(0, 16).replace("T", " ")}` })) })
    lists.push({ id: "my_waiting_list", label: "Waiting on Promotions & Pricing", about: "Requests of this team that went to the backlog or to people", items: mine.filter((r) => ["escalate", "people"].includes(r.verdict)).slice(-6).reverse().map((r) => ({ text: asked(r).slice(0, 140), note: `${r.reason ?? ""}`.slice(0, 160) })) })
    const shop = await offers(team.brand)
    if (shop) {
      const live = shop.filter((b) => b.live), soon = shop.filter((b) => !b.live)
      metric("offers_live", "Offers running in our shop", live.length, "Automatic promotions customers of this brand get right now")
      metric("offers_soon", "Offers coming up", soon.length, "Promotions that start within a week")
      metric("offers_members", "Of those, for members only", live.filter((b) => b.members_only).length, "Running offers only members get")
      const ends = live.map((b) => new Date(b.ends_at)).sort((a, b) => a - b)[0]
      if (ends) metric("next_offer_ends", "First running offer ends in", Math.max(0, Math.ceil((ends - now) / DAY)), "Days until the first of the running offers ends", "days")
      lists.push({ id: "offers_list", label: "Offers in our shop", about: "What customers of this brand see now and in the coming week", items: shop.slice(0, 8).map((b) => ({ text: `${b.title}${b.discount && !String(b.title).includes(b.discount) ? `, ${b.discount} off` : ""}`, note: `${b.members_only ? "members only" : "everyone"} · ${b.live ? "running" : "starts " + String(b.starts_at).slice(0, 10)} · until ${String(b.ends_at).slice(0, 10)}` })) })
    }
    const agent = AGENTS.find((a) => a.kind === "team" && team.brand === "fresh")
    if (agent) lists.push({ id: "our_agent", label: `What our agent ${agent.name} did`, about: "The latest rounds of this team's client agent", items: clients().log.filter((e) => e.agent === agent.id).slice(0, 5).map((e) => ({ text: e.did, note: `${e.answer ?? e.why ?? ""}`.slice(0, 160) })) })
  } else {
    const by = count(all, (r) => r.verdict), from = count(all, (r) => r.source ?? "visitor"), who = count(all, (r) => r.requester?.label ?? "unknown")
    metric("requests", "Requests to our product, last 7 days", all.length, "Everything asked of this team through ATI, without the QA agent's own traffic")
    metric("granted", "Granted at once", by.accept ?? 0, "Requests the API could carry out, with the requester's own rights")
    metric("granted_share", "Share granted at once", all.length ? Math.round(((by.accept ?? 0) / all.length) * 100) : 0, "How much of the demand needs nobody on the team", "%")
    metric("to_backlog", "Sent to our backlog", by.escalate ?? 0, "Requests the contract cannot express: questions for the team")
    metric("to_people", "Sent to people", by.people ?? 0, "Requests TypeSafe was not sure about")
    metric("refused", "Refused", by.refused ?? 0, "Requests a fixed rule or a confirmed rule said no to")
    metric("synthetic", "Asked by client agents", from.agent ?? 0, "Synthetic demand from the pilot's own client agents, not from people")
    metric("from_people", "Asked by visitors", from.visitor ?? 0, "Requests typed by visitors of the pilot page")
    bars("outcomes", "What happened to the requests", by, VERDICTS, "Requests to Promotions & Pricing by outcome, last 7 days")
    bars("sources", "Who asked", from, SOURCES, "Requests by where they came from. Client agents are synthetic demand")
    series.push({ id: "requesters", label: "Requests per requester", about: "Which team or agent asked how often", points: Object.entries(who).map(([label, value]) => ({ label, value })) })
    perDay("per_day", "Requests per day", all, "Requests to Promotions & Pricing per day, last 7 days")
    lists.push({ id: "backlog_questions", label: "Latest questions for our backlog", about: "Requests the contract could not express, newest first", items: all.filter((r) => r.verdict === "escalate").slice(-6).reverse().map((r) => ({ text: asked(r).slice(0, 140), note: `${r.requester?.label ?? ""} · ${r.at.slice(0, 10)}` })) })

    const health = json(HEALTH, null)
    const ours = (health?.checks ?? []).filter((c) => c.owner === "Promotions & Pricing")
    // Test first: a failing test is a finding once a person of the team called the test right (test-answers.mjs).
    const answers = answersNow()
    const stand = standing(ours, answers, now)
    const open = stand["to fix"]
    // Tests the QA agent thought up itself: no check, and so no finding, until a person of the team chose (proposed-tests.mjs).
    const proposed = inFront(keptNow(), answers, new Set((health?.checks ?? []).map((c) => c.id))).filter((t) => t.owner === "Promotions & Pricing")
    if (health) {
      metric("findings_open", "Open findings on our service", open.length, "Failing tests that a person of the team called right, and that are not fixed yet")
      metric("tests_waiting", "Tests that wait for our answer", stand.waiting.length, "Failing tests nobody of the team answered yet: is the test right, is it wrong, or right but not now")
      metric("tests_proposed", "Proposed tests that wait for our choice", proposed.length, "Tests the QA agent thought up itself. One counts only after a person of the team said that the test is right")
      metric("checks_holding", "Checks that hold", ours.filter((c) => c.status === "pass").length, "Checks on this team's product that pass")
      if (open.length) metric("oldest_finding", "Oldest open finding", Math.max(...open.map((c) => days(c.first_failed, now))), "Days the oldest finding has been open", "days")
      bars("findings_by_kind", "Open findings by kind", count(open, (c) => c.kind), { rule: "Rule", contract: "Contract", flow: "Flow", meaning: "Meaning" }, "Open findings on this team's product by kind")
      lists.push({ id: "findings_list", label: "Open findings, oldest first", about: "Open findings on this team's service", items: [...open].sort((a, b) => new Date(a.first_failed) - new Date(b.first_failed)).slice(0, 8).map((c) => ({ text: c.title, note: `${c.kind} · open for ${days(c.first_failed, now)} day(s)` })) })
    }
    const draft = currentDraft()
    if (draft) {
      const questions = draft.questions ?? []
      metric("questions_open", "Questions waiting for our answer", questions.filter((q) => !q.answered).length, "Questions from the explorers only this team can answer")
      metric("questions_answered", "Questions we answered", questions.filter((q) => q.answered).length, "Explorer questions this team has answered")
      metric("contradictions", "Potential contradictions", (draft.tensions ?? []).length, "Places where contract, behaviour and code do not agree")
      lists.push({ id: "questions_list", label: "Questions waiting for our answer", about: "Open questions from the explorers", items: questions.filter((q) => !q.answered).slice(0, 8).map((q) => ({ text: q.question, note: q.why_it_matters ?? "" })) })
    }
    metric("rules_in_force", "Rules we confirmed", teamRules().length, "Rules Promotions & Pricing, the QA agent and the developer agent hold to")
    const dev = proposals()
    metric("fixes_waiting", "Proposed fixes waiting for review", (dev.proposals ?? []).length, "Drafts by the developer agent, each with a ticket on the board and a draft pull request")
    metric("fixes_declined", "Findings the developer agent could not fix", Object.keys(dev.declined ?? {}).length, "Findings where a decision by the team is missing or the code cannot do it")
    const noticed = clients().log.filter((e) => now - new Date(e.at) < DAY && (e.noticed ?? []).length)
    metric("noticed_by_clients", "Things client agents noticed, last 24 hours", noticed.reduce((n, e) => n + e.noticed.length, 0), "Where a shopper or a brand agent saw the shop or Promotions & Pricing do something unexpected")
    lists.push({ id: "noticed_list", label: "What the client agents noticed", about: "Latest observations by the shopper and brand agents", items: noticed.slice(0, 6).flatMap((e) => e.noticed.map((text) => ({ text, note: `${AGENTS.find((a) => a.id === e.agent)?.name ?? e.agent} · ${e.at.slice(0, 16).replace("T", " ")}` }))).slice(0, 6) })
  }
  return { team: teamId, label: team.label, made_from: "the log of requests, the QA agent's last run, the ontology, the developer agent's proposals, the client agents' log and the shop", metrics, series, lists }
}

const SYSTEM = `You are a dashboarding agent. You make a dashboard for one team from a catalogue of numbers, charts and lists that code worked out from real data. You decide what this team should look at now, and in which order. Lead with what needs a decision or an action from this team; leave out what is zero and says nothing.

You never write a number yourself, not as a figure and not as a word ("eight", "none", "half"). To mention a number in a sentence, write its id in curly brackets, like {requests}; code fills in the value only (a percent sign is added for percentages; write other units, such as "days", yourself). A sentence in which you write a number yourself is dropped, so start sentences with words like "There are {questions_open} questions".

If the team asks a question, build the dashboard around that question. If the catalogue cannot answer it, say so in "cannot_answer" and show the nearest things it can.

Write plain, short sentences for busy people. No advice beyond what the numbers show.

Reply with only strict JSON:
{
 "title": "at most 8 words",
 "reading": "2 or 3 sentences: what stands out for this team right now, numbers only as {id}",
 "tiles": ["metric ids, most important first, at most 6"],
 "charts": ["series ids, at most 3"],
 "lists": ["list ids, at most 2"],
 "attention": ["at most 3 short sentences on what needs this team's attention, numbers only as {id}"],
 "cannot_answer": "empty, or one sentence on what the catalogue cannot answer"
}`

// A figure written out as a word is still a figure the model wrote itself.
const NUMBER_WORDS = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|half|double|twice|none|both)\b/i

/** The model's prose may only carry numbers that come from the catalogue. */
function prose(text, metrics) {
  const known = (id) => metrics.find((m) => m.id === id)
  return String(text ?? "").split(/(?<=[.!?])\s+/)
    // A sentence with a figure the model wrote itself, or with a number that does not exist, is dropped whole.
    .filter((sentence) => sentence && !/\d/.test(sentence.replace(/\{[a-z_]+\}/g, "")) && !NUMBER_WORDS.test(sentence) && [...sentence.matchAll(/\{([a-z_]+)\}/g)].every((m) => known(m[1])))
    .map((sentence) => sentence.replace(/\{([a-z_]+)\}/g, (all, id) => { const m = known(id); return `${m.value}${m.unit === "%" ? "%" : ""}` }))
    .join(" ").replace(/[{}]/g, "").replace(/\b1 (days|requests|questions|findings|offers|fixes)\b/g, (all, word) => `1 ${word.replace(/e?s$/, "")}`).slice(0, 500)
}

function compose(cat, choice, { by, question, note }) {
  const pick = (ids, from, max) => [...new Set(Array.isArray(ids) ? ids : [])].map((id) => from.find((x) => x.id === id)).filter(Boolean).slice(0, max)
  const charts = pick(choice.charts, cat.series, 3).filter((s) => s.points.some((p) => p.value))
  return {
    team: cat.team, label: cat.label, by, question: question || null, note: note ?? null,
    title: String(choice.title ?? cat.label).replace(/\d/g, "").slice(0, 80),
    reading: prose(choice.reading, cat.metrics),
    tiles: pick(choice.tiles, cat.metrics, 6).map(({ id, label, value, unit, about }) => ({ id, label, value, unit: unit ?? null, about })),
    charts, lists: pick(choice.lists, cat.lists, 2).filter((l) => l.items.length),
    attention: (Array.isArray(choice.attention) ? choice.attention : []).slice(0, 3).map((t) => prose(t, cat.metrics)).filter(Boolean),
    cannot_answer: String(choice.cannot_answer ?? "").replace(/\d/g, "").slice(0, 240),
    numbers_in_catalogue: cat.metrics.length, made_from: cat.made_from,
  }
}

/** The standard view, laid out by code, for when the agent cannot be reached. */
const standard = (cat) => ({ title: cat.label, reading: "", tiles: cat.metrics.slice(0, 6).map((m) => m.id), charts: cat.series.slice(0, 2).map((s) => s.id), lists: cat.lists.slice(0, 2).map((l) => l.id), attention: [] })

export async function dashboard(teamId, question = "") {
  if (!TEAMS[teamId]) return null
  const now = new Date().toISOString()
  const cat = await catalogue(teamId, now)
  const fingerprint = createHash("sha1").update(JSON.stringify([cat.metrics.map((m) => m.value), cat.series, cat.lists])).digest("hex").slice(0, 12)
  const cache = json(CACHE, {})
  const kept = cache[teamId]
  // Without a question the last dashboard is shown again until the numbers change, and at most once per 20 minutes a new one is made.
  if (!question && kept && (kept.fingerprint === fingerprint || Date.now() - new Date(kept.made_at) < 20 * 60e3)) return { ...kept.view, made_at: kept.made_at, fresh: false }
  let view
  try {
    let text
    if (process.env.DASHBOARD_FIXTURE) text = readFileSync(process.env.DASHBOARD_FIXTURE, "utf8")
    else {
      if (!AGENT_URL) throw new Error("no model here")
      const user = JSON.stringify({
        team: { name: cat.label, about: TEAMS[teamId].about }, question: question || "none: show what matters most right now",
        numbers: cat.metrics, charts: cat.series.map(({ id, label, about, points }) => ({ id, label, about, has_data: points.some((p) => p.value) })),
        lists: cat.lists.map(({ id, label, about, items }) => ({ id, label, about, items: items.length })),
      })
      text = (await callModel({ agent: "dashboard", large: true, system: SYSTEM, user, max_tokens: 3000 })).text
    }
    view = compose(cat, JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)), { by: "the dashboarding agent", question })
    if (!view.tiles.length && !view.charts.length && !view.lists.length) throw new Error("the agent chose nothing that exists")
  } catch (error) {
    const limit = error?.limit === true
    view = compose(cat, standard(cat), { by: "code", question, note: limit ? "Today's limit for the dashboarding agent is reached. This is the standard view." : "The dashboarding agent could not be reached. This is the standard view." })
  }
  if (!question) {
    cache[teamId] = { fingerprint, made_at: now, view }
    try { writeFileSync(CACHE, JSON.stringify(cache)) } catch { /* shown anyway */ }
  }
  return { ...view, made_at: now, fresh: true }
}
