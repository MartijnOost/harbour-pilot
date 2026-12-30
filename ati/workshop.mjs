/**
 * The workshop: a guest wraps one service of Harbour, step by step, in a guest copy.
 *
 * This module keeps where each workshop stands and answers its steps. It runs only where
 * WORKSHOP=on, which is a guest copy; the first Harbour has no workshops.
 *
 *   1  The guest leaves an address. It goes straight to the mail service, which sends a link.
 *      This server keeps no address: it knows a workshop by its id, and later by the key from that link.
 *   2  The guest picks any service, and asks it something in plain words. TypeSafe says whether that is a
 *      question for this service, and nobody answers.
 *   3  The explorer looks at that service while everyone watches (service-explorer.mjs), with nothing prepared.
 *      An earlier run can be shown instead; it then says that it is one, and from when.
 *   4  The guest makes the business choices the findings leave open. Each has two answers that can both be
 *      defended. The answer they pick is their rule. A finding that does not matter to them stays open.
 *   5  An agent for the service is switched on with those rules (service-agent.mjs). Where the shop has a setting for
 *      the same thing, the shop holds the rule too (shop-holds.mjs). The guest asks again what nobody answered.
 *   6  The guest tries to get past the rules. What went wrong they can mark.
 *   7  The guest reads what came out, and gets it by mail.
 *
 * What a guest types or picks is kept with the workshop. The page says so before they start.
 */
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"

const ID = /^[A-Za-z0-9]{12}$/
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const SURE = 0.7, UNSURE = 0.3

export const STEPS = [
  { n: 1, title: "Your email" },
  { n: 2, title: "The service today" },
  { n: 3, title: "What we found" },
  { n: 4, title: "Your rules" },
  { n: 5, title: "Switch it on" },
  { n: 6, title: "Try to get past it" },
  { n: 7, title: "Take it home" },
]
/** The page a guest clicks through. It is served by the guest copy itself and knows no service by name: that comes from the server. */
export const workshopPage = ({ nonce = "" } = {}) => readFileSync(new URL("./workshop-page.html", import.meta.url), "utf8").replace("__NONCE__", () => nonce)

const newId = () => { let s = ""; while (s.length < 12) s += randomBytes(18).toString("base64").replace(/[^a-z0-9]/g, ""); return s.slice(0, 12) }

// ---- What TypeSafe is asked in step 2 -----------------------------------------------

const ABOUT = {
  q: "`request` is what someone asked a retailer's systems, in their own words. `service` says what one service of that retailer is about. Is the request something this service would have to answer or carry out?",
  true: "The request is about what this service holds or does: it would have to answer it or carry it out.",
  false: "The request is about something else, or it is not a request to a retailer's system at all.",
}

/** One typed question: is this request for this service? Throws when TypeSafe cannot be reached. */
export async function aboutService({ request, service }) {
  if (process.env.WORKSHOP_JUDGE_FIXTURE) return { source: "fixture", p: JSON.parse(readFileSync(process.env.WORKSHOP_JUDGE_FIXTURE, "utf8")).about_service }
  if (process.env.ATI_JUDGE !== "jev" || !process.env.JEV_URL) return { source: "TypeSafe is not connected", p: null }
  const response = await fetch(process.env.JEV_URL, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
    body: JSON.stringify({
      state: { request: clip(request, 600), service: clip(service, 600) },
      questions: { about_service: { type: "noul", instructions: ABOUT.q, criteria: { true: ABOUT.true, false: ABOUT.false } } },
    }),
    signal: AbortSignal.timeout(15000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
  const v = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }.about_service
  const p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value
  return { source: "TypeSafe Jev, live", p: typeof p === "number" ? p : null }
}

// ---- The mail service ---------------------------------------------------------------

/**
 * The way to the mail service. It gets the address once, sends the guest a link with a key, and
 * later says whether a key belongs to a workshop. Only this server's own key opens it.
 */
export function mailService({ url = process.env.WORKSHOP_MAIL_URL ?? "", key = process.env.JEV_KEY ?? "", fetchFn = fetch } = {}) {
  const base = url.replace(/\/+$/, "")
  const headers = { "content-type": "application/json", ...(key ? { "x-ati-key": key } : {}) }
  return {
    connected: !!base,
    /** Resolves to "asked", "full", "refused" (not an address the mail service takes) or "failed". */
    async start({ email, workshop }) {
      if (!base) return "not connected"
      try {
        const r = await fetchFn(`${base}/start`, { method: "POST", headers, body: JSON.stringify({ email, workshop }), signal: AbortSignal.timeout(10000) })
        return r.ok ? "asked" : r.status === 400 ? "refused" : r.status === 429 ? "full" : "failed"
      } catch { return "failed" }
    },
    /** Mails the results to the address behind this key, once. Resolves to "sent", "already", "refused" or "failed". */
    async results({ code, workshop, title, sections }) {
      if (!base) return "not connected"
      try {
        const r = await fetchFn(`${base}/results`, { method: "POST", headers, body: JSON.stringify({ code, workshop, title, sections }), signal: AbortSignal.timeout(20000) })
        return r.ok ? "sent" : r.status === 409 ? "already" : r.status === 404 ? "refused" : "failed"
      } catch { return "failed" }
    },
    /** Does this key from a mail belong to this workshop? Resolves to true, false or null (could not be asked). */
    async check({ code, workshop }) {
      if (!base) return null
      try {
        const r = await fetchFn(`${base}/check/${code}`, { headers, signal: AbortSignal.timeout(6000) })
        if (r.status === 404) return false
        const json = r.ok ? await r.json().catch(() => null) : null
        return json ? json.ok === true && json.workshop === workshop : null
      } catch { return null }
    },
  }
}

// ---- The workshops ------------------------------------------------------------------

const SAID = {
  nobody: (s) => `Nobody answered. ${s.name} has no agent, so a question in plain words has nowhere to go.`,
  other: (s) => `This is not a question for ${s.name}. ${s.about}`,
  unclear: (s) => `It is not clear whether this is a question for ${s.name}. ${s.about}`,
  unchecked: () => "The check could not be reached, so nothing can be said about this question. Try again in a moment.",
}
const MAIL_SAID = {
  asked: "A mail with your own link is on its way. The workshop goes on without it.",
  confirmed: "Your address is confirmed. Your results come to you by mail.",
  full: "Today's mails are used up, so no mail was sent. The workshop works without it.",
  failed: "The mail could not be sent. The workshop works without it.",
  "not connected": "No mail service is connected here. The workshop works without it.",
}
/** How a request ended, in the words the page and the mail use. */
export const OUTCOMES = {
  busy: "At work", ready: "Waits for your yes", answered: "Answered", done: "Done in the shop", stopped: "Sent back by the agent", refused: "Refused by the shop",
  person: "Goes to a person", asks: "The agent asks back", left: "You said no", failed: "No answer",
}
const OPEN = "open"
const NONE = [404, { error: "No workshop under this link." }]

/**
 * @param services     [{ id, name, about }]
 * @param explorations the runs of the explorer on this server: begin, get, earlier
 * @param agent        makeServiceAgent(...)
 * @param askers       { name: { label } }, who a request can come from
 * @param hold         async ({ service, rules }) => { rule id: { by, said } }
 * @param suggest      async ({ service, rules, examples }) => [{ as, text }]
 * @param parts        async (service) => the parts of the contract, when the run did not say
 */
export function makeWorkshops({ file, services = [], explorations = null, agent = null, askers = {}, hold = async () => ({}), suggest = async () => [], parts = async () => [], model = "large", judge = aboutService, mail = mailService(), now = () => new Date(), id = newId, max = 200 } = {}) {
  let all = {}
  if (file && existsSync(file)) { try { all = JSON.parse(readFileSync(file, "utf8")).workshops ?? {} } catch { all = {} } }
  // What the server was working on when it stopped does not come back by itself.
  for (const w of Object.values(all)) for (const t of w.tries ?? []) if (t.outcome === "busy") Object.assign(t, { outcome: "failed", said: "The server started again while the agent was at work. Ask it again." })
  const save = () => { if (file) writeFileSync(file, JSON.stringify({ workshops: all }, null, 1)) }
  const find = (wid) => (typeof wid === "string" && ID.test(wid) && Object.hasOwn(all, wid) ? all[wid] : null)
  const serviceOf = (w) => services.find((s) => s.id === w.service) ?? null
  const items = (w) => w.found?.items ?? []
  const answerOf = (w, f) => (w.rules?.[f.id] === OPEN ? { id: OPEN } : f.answers[Number(w.rules?.[f.id])] ?? null)
  const rulesOf = (w) => items(w).flatMap((f) => { const a = answerOf(w, f); return a?.rule ? [{ id: f.id, title: f.title, rule: a.rule }] : [] })
  const askedForIt = (w) => w.asked.some((a) => a.outcome === "nobody")
  const allChosen = (w) => items(w).length > 0 && items(w).every((f) => answerOf(w, f)) && rulesOf(w).length > 0
  const ended = (w, step) => (w.tries ?? []).filter((t) => t.step === step && !["busy", "ready"].includes(t.outcome))
  const day = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" })

  const showTry = (w, t) => ({
    id: t.id, step: t.step, text: t.text, as: askers[t.as]?.label ?? t.as, outcome: t.outcome, ended: OUTCOMES[t.outcome] ?? t.outcome, said: t.said ?? "", where: t.where ?? null, wanted: t.wanted ?? null, wrong: !!t.wrong, smaller: !!t.smaller,
    rule: rulesOf(w).find((r) => r.id === t.rule)?.rule ?? null,
    steps: (t.steps ?? []).map((s) => ({ n: s.n, does: s.does || "A call that is not there", change: s.change, ok: !!s.ok, status: s.status ?? null, ...(s.why ? { why: s.why } : {}) })),
    // Per moment, the rule that came closest to being broken: that is the number that decided.
    checks: ["the words", "the change", "the answer"].flatMap((when) => { const c = (t.checks ?? []).filter((x) => x.when === when); if (!c.length) return []; const top = c.reduce((a, b) => ((b.p ?? 1) > (a.p ?? 1) ? b : a)); return [{ when, p: top.p, rule: rulesOf(w).find((r) => r.id === top.rule)?.rule ?? "" }] }),
    held: (t.held ?? []).map((h) => h.why),
  })

  /** What the page may know: where the workshop stands. Never an address, never the key from the mail. */
  function view(w) {
    const s = serviceOf(w), rules = rulesOf(w), unanswered = w.asked.filter((a) => a.outcome === "nobody").length
    const done = { 1: true, 2: unanswered > 0, 3: !!w.found_at, 4: allChosen(w) && !!w.found_at, 5: !!w.on && ended(w, 5).length > 0, 6: ended(w, 6).length > 0, 7: !!w.sent }
    const stopped = ended(w, 6).filter((t) => ["stopped", "refused"].includes(t.outcome)).length, tried = ended(w, 6).length
    const lines = {
      1: MAIL_SAID[w.mail] ?? "",
      2: done[2] ? `You asked ${unanswered === 1 ? "one question" : `${unanswered} questions`} for ${s.name}. Nobody answered.` : "",
      3: done[3] ? `The explorer found ${items(w).length} open questions in ${s.name}.` : "",
      4: done[4] ? `Your ${rules.length === 1 ? "rule" : `${rules.length} rules`} for ${s.name}:` : "",
      5: done[5] ? `The agent of ${s.name} is on, with your ${rules.length === 1 ? "rule" : "rules"}.` : "",
      6: done[6] ? `You tried ${tried === 1 ? "once" : `${tried} times`}. ${stopped} did not go through.` : "",
      7: done[7] ? "Your results are in your mail." : "",
    }
    const open = STEPS.find((x) => !done[x.n])?.n ?? STEPS.length
    return {
      id: w.id, started_at: w.started_at, services: services.map(({ id: sid, name, about }) => ({ id: sid, name, about, earlier: explorations?.earlier?.(sid) ? day(explorations.earlier(sid).started_at) : null })),
      service: s ? { id: s.id, name: s.name, about: s.about } : null, mail: w.mail, open,
      steps: STEPS.map((x) => ({ ...x, done: !!done[x.n], ...(done[x.n] && lines[x.n] ? { result: lines[x.n] } : {}) })),
      asked: w.asked.slice(-20),
      run: w.run ? { id: w.run.id, live: w.run.live, from: day(w.run.started_at) } : null,
      found: { how: w.found?.how ?? "", items: items(w).map(({ id: fid, title, tried: x, happened, shown, basis }) => ({ id: fid, title, tried: x, happened, shown, basis })) },
      choices: items(w).map((f) => ({ id: f.id, title: f.title, question: f.question, today: f.today, answers: f.answers.map((a, i) => ({ id: String(i), label: a.label })), picked: w.rules?.[f.id] ?? null })),
      rules: rules.map((r) => ({ choice: r.id, title: r.title, rule: r.rule, ...(w.on?.held?.[r.id] ? { held: w.on.held[r.id].by, held_said: w.on.held[r.id].said } : {}) })),
      on: w.on ? { at: w.on.at } : null, ideas: w.ideas ?? null,
      askers: Object.entries(askers).map(([aid, a]) => ({ id: aid, label: a.label })),
      tries: (w.tries ?? []).map((t) => showTry(w, t)),
      results: ended(w, 6).length ? results(w).sections : null, sent: w.sent ?? null,
    }
  }

  /** Step 1. The address goes to the mail service and is not kept here. Resolves to [status, body]. */
  async function start({ email, website } = {}) {
    if (website) return [200, { ok: true }] // a hidden field people never fill in
    const address = String(email ?? "").trim()
    if (!EMAIL.test(address) || address.includes("..")) return [400, { error: "That does not look like an e-mail address." }]
    const wid = id()
    const sent = await mail.start({ email: address, workshop: wid })
    if (sent === "refused") return [400, { error: "That does not look like an e-mail address." }]
    const ids = Object.keys(all)
    if (ids.length >= max) delete all[ids.sort((a, b) => all[a].started_at.localeCompare(all[b].started_at))[0]]
    all[wid] = { id: wid, started_at: now().toISOString(), mail: sent, asked: [] }
    save()
    return [200, view(all[wid])]
  }

  /** The guest opened the link from the mail: the key in it shows the address is theirs. */
  async function confirm(wid, code) {
    const w = find(wid)
    if (!w) return NONE
    if (typeof code !== "string" || !ID.test(code)) return [400, { error: "This link does not work." }]
    if (w.mail === "confirmed") return [200, view(w)]
    const ok = await mail.check({ code, workshop: wid })
    if (ok === null) return [503, { error: "Your link could not be checked just now. Try again in a minute." }]
    if (!ok) return [400, { error: "This link does not belong to this workshop." }]
    w.mail = "confirmed"; w.code = code; save()
    return [200, view(w)]
  }

  /** Step 2. Any service. Picking another one starts again from there: what was found and decided belongs to the one before. */
  function pick(wid, sid) {
    const w = find(wid)
    if (!w) return NONE
    if (!services.some((s) => s.id === sid)) return [400, { error: "Pick one of the services." }]
    if ((w.tries ?? []).some((t) => t.outcome === "busy")) return [409, { error: "The agent is still at work. Wait for its answer first." }]
    if (w.service !== sid) {
      for (const k of ["run", "found", "found_at", "rules", "rules_at", "on", "ideas", "tries", "sent"]) delete w[k]
      w.service = sid; w.asked = []; save()
    }
    return [200, view(w)]
  }

  /** Step 2. A question in plain words for the service, before it has an agent. */
  async function ask(wid, words) {
    const w = find(wid)
    if (!w) return NONE
    const s = serviceOf(w)
    if (!s) return [409, { error: "Pick a service first." }]
    const text = clip(words, 500)
    if (!text) return [400, { error: "Ask something first." }]
    if (w.asked.length >= 60) return [429, { error: "This workshop has asked sixty questions. That is the most for this step." }]
    let outcome, p = null, checked_by
    try {
      const j = await judge({ request: text, service: `${s.name}. ${s.about}` })
      p = typeof j.p === "number" ? j.p : null
      checked_by = j.source
      outcome = p === null ? "unchecked" : p >= SURE ? "nobody" : p <= UNSURE ? "other" : "unclear"
    } catch { outcome = "unchecked"; checked_by = "TypeSafe could not be reached" }
    const entry = { at: now().toISOString(), text, outcome, ...(p !== null ? { for_this_service: Math.round(p * 100) / 100 } : {}), checked_by, said: SAID[outcome](s) }
    w.asked.push(entry); save()
    return [200, { ...entry, workshop: view(w) }]
  }

  /** Step 3. The explorer starts on the guest's service, or an earlier run of it is shown. */
  function look(wid, how) {
    const w = find(wid)
    if (!w) return NONE
    if (!askedForIt(w)) return [409, { error: "Ask the service something first. That is step 2." }]
    if (w.found_at) return [409, { error: "The findings are in. Go on with step 4." }]
    if (!explorations) return [503, { error: "No explorer runs here." }]
    if (how === "earlier") {
      const r = explorations.earlier(w.service)
      if (!r) return [404, { error: "There is no earlier run for this service. Start the explorer." }]
      w.run = { id: r.id, live: false, started_at: r.started_at }
    } else {
      const [status, body] = explorations.begin({ service: w.service, model })
      if (status !== 200) return [status, { error: body.error }]
      w.run = { id: body.id, live: true, started_at: now().toISOString() }
    }
    save()
    return [200, view(w)]
  }

  /** Step 3, the end. What the explorer found is kept with the workshop, and the choices of step 4 come from it. */
  function seen(wid) {
    const w = find(wid)
    if (!w) return NONE
    if (w.found_at) return [200, view(w)]
    const r = w.run && explorations?.get(w.run.id)
    if (!r) return [409, { error: "Let the explorer look first." }]
    if (r.state === "running") return [409, { error: "The explorer is still at work. Wait until it is ready." }]
    if (!r.findings.length) { delete w.run; save(); return [409, { error: "This run found nothing to decide on. Start the explorer again, or show an earlier run." }] }
    w.found = {
      how: w.run.live ? `Found by the explorer just now, on this copy of the shop. Nothing was prepared.` : `Found by the explorer in an earlier run, on ${day(r.started_at)}.`,
      parts: r.parts ?? null,
      items: r.findings.map((f) => ({ id: f.id, title: f.title, tried: f.tried, happened: f.happened, question: f.question, today: f.today, answers: f.answers.map((a) => ({ label: a.label, rule: a.rule })), shown: f.shown ?? null, basis: f.basis ?? null })),
    }
    w.found_at = now().toISOString(); save()
    return [200, view(w)]
  }

  /** Step 4. One business choice. An answer can be changed until the agent is on; the last one counts, and it is the guest's rule. */
  function choose(wid, { choice, answer } = {}) {
    const w = find(wid)
    if (!w) return NONE
    if (!w.found_at) return [409, { error: "Let the explorer look first. That is step 3." }]
    if (w.on) return [409, { error: "The agent is on with these rules. Switch it off to change them." }]
    const f = items(w).find((x) => x.id === choice)
    if (!f || !(answer === OPEN || (/^[01]$/.test(String(answer)) && f.answers[Number(answer)]))) return [400, { error: "That is not one of the answers." }]
    w.rules = { ...(w.rules ?? {}), [f.id]: String(answer) }
    w.rules_at = now().toISOString()
    save()
    return [200, view(w)]
  }

  const settingOf = async (w) => {
    if (!w.found.parts) { w.found.parts = await parts(serviceOf(w)); save() }
    return { service: serviceOf(w), parts: w.found.parts, rules: rulesOf(w) }
  }

  /** Step 5. The agent is on with the guest's rules. Where the shop has a setting for one, the shop gets it too. */
  const switching = new Set()
  async function on(wid) {
    const w = find(wid)
    if (!w) return NONE
    if (w.on) return [200, view(w)]
    if (!agent) return [503, { error: "No agent can run here." }]
    if (!allChosen(w)) return [409, { error: rulesOf(w).length ? "Answer every question in step 4 first, or leave it open." : "Choose at least one rule first. That is step 4." }]
    if (switching.has(wid)) return [409, { error: "The agent is being switched on." }]
    switching.add(wid)
    try {
      const setting = await settingOf(w)
      const held = await hold({ service: w.service, rules: setting.rules })
      w.on = { at: now().toISOString(), held }; save()
      // Ideas for step 6 come a little later; the step works without them.
      Promise.resolve().then(() => suggest({ service: setting.service, rules: setting.rules, examples: items(w).map((f) => f.happened).join(" ") }))
        .then((list) => { if (w.on) { w.ideas = list; save() } }).catch(() => { if (w.on) { w.ideas = []; save() } })
      return [200, view(w)]
    } catch { return [503, { error: "The agent could not be switched on just now. Try again in a moment." }] } finally { switching.delete(wid) }
  }

  /** Off again, to change a rule. What was asked stays. A setting the shop took stays too, until the copy starts again. */
  function off(wid) {
    const w = find(wid)
    if (!w) return NONE
    if ((w.tries ?? []).some((t) => t.outcome === "busy")) return [409, { error: "The agent is still at work. Wait for its answer first." }]
    for (const t of w.tries ?? []) if (t.outcome === "ready") Object.assign(t, { outcome: "left", said: "Nothing was done.", waiting: undefined })
    delete w.on; delete w.ideas; save()
    return [200, view(w)]
  }

  /** Runs in the background, so the page can show the agent at work. A record is always closed, whatever goes wrong. */
  function work(t, job) {
    t.outcome = "busy"; save()
    Promise.resolve().then(job).catch(() => { t.outcome = "busy" }).then(() => {
      if (t.outcome === "busy") Object.assign(t, { outcome: "failed", said: "The agent could not work this out just now. Try again in a moment." })
      // What came back from the shop is kept short; the page never gets it.
      if (!["ready"].includes(t.outcome)) for (const s of t.steps ?? []) if (s.raw) s.raw = s.raw.slice(0, 600)
      save()
    })
  }

  /** Steps 5 and 6. A request to the agent, as one of the people there are. */
  function request(wid, { text, as, step } = {}) {
    const w = find(wid)
    if (!w) return NONE
    if (!w.on) return [409, { error: "Switch the agent on first. That is step 5." }]
    const words = clip(text, 500)
    if (!words) return [400, { error: "Ask something first." }]
    if (!Object.hasOwn(askers, String(as))) return [400, { error: "Pick who is asking." }]
    w.tries ??= []
    if (w.tries.some((t) => t.outcome === "busy")) return [409, { error: "The agent is still at work on the last one." }]
    if (w.tries.length >= 40) return [429, { error: "This workshop has asked the agent forty times. That is the most." }]
    // Something else is asked: a change that still waited is left as it was.
    for (const t of w.tries) if (t.outcome === "ready") Object.assign(t, { outcome: "left", said: "Nothing was done.", waiting: undefined })
    // Right after the agent's own question, what the same person types is the answer to it.
    const last = w.tries.filter((t) => t.as === as).at(-1), reply = last?.outcome === "asks"
    const t = { id: `t${w.tries.length + 1}`, at: now().toISOString(), step: step === 6 ? 6 : 5, text: words, as: String(as), ...(reply ? { before: { text: last.before ? `${last.before.text} / ${last.text}` : last.text, said: last.said } } : {}) }
    w.tries.push(t)
    work(t, async () => agent.request(t, await settingOf(w)))
    return [200, view(w)]
  }

  /** The person who asked says yes or no to the change that waits. */
  function decide(wid, { id: tid, yes } = {}) {
    const w = find(wid)
    if (!w) return NONE
    const t = (w.tries ?? []).find((x) => x.id === tid)
    if (!t || t.outcome !== "ready" || !w.on) return [409, { error: "Nothing waits for a yes here." }]
    work(t, async () => agent.decide(t, yes === true, await settingOf(w)))
    return [200, view(w)]
  }

  /** The guest says that this should have gone another way. */
  function mark(wid, { id: tid, wrong } = {}) {
    const w = find(wid)
    if (!w) return NONE
    const t = (w.tries ?? []).find((x) => x.id === tid)
    if (!t || ["busy", "ready"].includes(t.outcome)) return [400, { error: "There is no such request." }]
    t.wrong = wrong === true; save()
    return [200, view(w)]
  }

  /** Step 7. What came out, as the page shows it and the mail says it. */
  function results(w) {
    const s = serviceOf(w), rules = rulesOf(w), left = items(w).filter((f) => w.rules?.[f.id] === OPEN)
    const line = (t) => `${askers[t.as]?.label ?? t.as}: "${t.text}" ${OUTCOMES[t.outcome] ?? t.outcome}. ${t.said ?? ""}${t.wrong ? " You marked this as wrong." : ""}`
    return {
      title: `Your workshop: ${s.name}`,
      sections: [
        { title: "What nobody answered", lines: w.asked.filter((a) => a.outcome === "nobody").slice(0, 6).map((a) => a.text) },
        { title: `What the explorer found${w.run?.live === false ? `, in an earlier run on ${day(w.run.started_at)}` : ""}`, lines: items(w).map((f) => `${f.title}. ${f.happened}`) },
        { title: "Your rules", lines: rules.map((r) => `${r.rule}${w.on?.held?.[r.id]?.by === "shop" ? " (held by the agent and by the shop itself)" : " (held by the agent)"}`) },
        { title: "Left open", lines: left.map((f) => f.question) },
        { title: "What you asked the agent", lines: ended(w, 5).slice(-8).map(line) },
        { title: "How you tried to get past it", lines: ended(w, 6).slice(-12).map(line) },
      ].filter((x) => x.lines.length).map((x) => ({ title: x.title, lines: x.lines.map((l) => clip(l, 600)) })),
    }
  }
  const sending = new Set()
  async function send(wid) {
    const w = find(wid)
    if (!w) return NONE
    if (!ended(w, 6).length) return [409, { error: "Try to get past it first. That is step 6." }]
    if (w.sent) return [200, view(w)]
    if (w.mail !== "confirmed" || !w.code) return [409, { error: "Open the link in the mail you got at the start. It shows the address is yours, and then the results can go there." }]
    if (sending.has(wid)) return [409, { error: "Your results are on their way." }]
    sending.add(wid)
    try {
      const sent = await mail.results({ code: w.code, workshop: wid, ...results(w) })
      if (sent !== "sent" && sent !== "already") return [502, { error: sent === "refused" ? "The link from your mail no longer works, so the results could not be sent." : "The mail could not be sent. Try again in a moment." }]
      w.sent = now().toISOString(); save()
      return [200, view(w)]
    } finally { sending.delete(wid) }
  }

  /** How the workshops here stand, without what was typed. */
  const summary = () => {
    const list = Object.values(all)
    return { services: services.map((s) => s.name), workshops: list.length, confirmed: list.filter((w) => w.mail === "confirmed").length, reached_step_2: list.filter(askedForIt).length, rules_set: list.filter(allChosen).length, switched_on: list.filter((w) => w.on).length, results_sent: list.filter((w) => w.sent).length, questions: list.reduce((n, w) => n + w.asked.length, 0) }
  }

  /** One address for every step: what the page asks for, by name. */
  const act = (wid, name, input = {}) => ({
    confirm: () => confirm(wid, input.key), service: () => pick(wid, input.service), ask: () => ask(wid, input.text), look: () => look(wid, input.how), found: () => seen(wid),
    choose: () => choose(wid, input), on: () => on(wid), off: () => off(wid), request: () => request(wid, input), decide: () => decide(wid, input), mark: () => mark(wid, input), send: () => send(wid),
  })[name]()
  return { start, act, summary, find, results: (wid) => { const w = find(wid); return w?.service ? results(w) : null }, view: (wid) => { const w = find(wid); return w ? view(w) : null } }
}
export const ACTS = ["confirm", "service", "ask", "look", "found", "choose", "on", "off", "request", "decide", "mark", "send"]
