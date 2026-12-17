/**
 * The workshop: a guest wraps one service of Harbour, step by step, in a guest copy.
 *
 * This module keeps where each workshop stands and answers its steps. It runs only where
 * WORKSHOP=on, which is a guest copy; the first Harbour has no workshops.
 *
 * Seven steps: your email, the service today, what we found, your rules, switch it on,
 * try to get past it, take it home. Built so far:
 *
 *   1  The guest leaves an address. It goes straight to the mail service, which sends a link.
 *      This server keeps no address: it knows a workshop by its id, and later by the key from that link.
 *   2  The service before it has an agent. The guest asks it something in plain words; TypeSafe says
 *      whether that is a question for this service, and nobody answers.
 *
 * What a guest types is kept with the workshop. The page says so before they start.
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
/** The steps that work today. The page shows the others as being built. */
export const BUILT = 2

const newId = () => { let s = ""; while (s.length < 12) s += randomBytes(18).toString("base64").replace(/[^A-Za-z0-9]/g, ""); return s.slice(0, 12) }

// ---- What TypeSafe is asked in step 2 -----------------------------------------------

const ABOUT = {
  q: "`request` is what someone asked a retailer's systems, in their own words. `service` says what one service of that retailer is about. Is the request something this service would have to answer or carry out?",
  true: "The request is about what this service holds or does: it would have to answer it or carry it out.",
  false: "The request is about something else, or it is not a request to a retailer's system at all.",
}

/** One typed question: is this request for this service? Throws when TypeSafe cannot be reached. */
export async function aboutService({ request, service }) {
  if (process.env.WORKSHOP_JUDGE_FIXTURE) return { source: "fixture", p: JSON.parse(readFileSync(process.env.WORKSHOP_JUDGE_FIXTURE, "utf8")).about_service }
  if (process.env.ATI_JUDGE !== "jev" || !process.env.JEV_URL) return { source: "no judge connected", p: null }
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
  confirmed: "Your address is confirmed. Decisions and your results come to you by mail.",
  full: "Today's mails are used up, so no mail was sent. The workshop works without it.",
  failed: "The mail could not be sent. The workshop works without it.",
  "not connected": "No mail service is connected here. The workshop works without it.",
}

export function makeWorkshops({ file, service, judge = aboutService, mail = mailService(), now = () => new Date(), id = newId, max = 200 } = {}) {
  let all = {}
  if (file && existsSync(file)) { try { all = JSON.parse(readFileSync(file, "utf8")).workshops ?? {} } catch { all = {} } }
  const save = () => { if (file) writeFileSync(file, JSON.stringify({ workshops: all }, null, 1)) }
  const find = (wid) => (typeof wid === "string" && ID.test(wid) && Object.hasOwn(all, wid) ? all[wid] : null)

  /** What the page may know: where the workshop stands. Never an address, never the key from the mail. */
  function view(w) {
    const done = { 1: true, 2: w.asked.some((a) => a.outcome === "nobody") }
    const results = {
      1: MAIL_SAID[w.mail] ?? "",
      2: done[2] ? `You asked ${w.asked.filter((a) => a.outcome === "nobody").length === 1 ? "one question" : `${w.asked.filter((a) => a.outcome === "nobody").length} questions`} for ${service.name}. Nobody answered.` : "",
    }
    let open = STEPS.find((s) => !done[s.n])?.n ?? STEPS.length
    return {
      id: w.id, started_at: w.started_at, service: { name: service.name, about: service.about },
      mail: w.mail, open, built: BUILT,
      steps: STEPS.map((s) => ({ ...s, done: !!done[s.n], built: s.n <= BUILT, ...(done[s.n] && results[s.n] ? { result: results[s.n] } : {}) })),
      asked: w.asked.slice(-20),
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
    if (!w) return [404, { error: "No workshop under this link." }]
    if (typeof code !== "string" || !ID.test(code)) return [400, { error: "This link does not work." }]
    if (w.mail === "confirmed") return [200, view(w)]
    const ok = await mail.check({ code, workshop: wid })
    if (ok === null) return [503, { error: "Your link could not be checked just now. Try again in a minute." }]
    if (!ok) return [400, { error: "This link does not belong to this workshop." }]
    w.mail = "confirmed"; w.code = code; save()
    return [200, view(w)]
  }

  /** Step 2. A question in plain words for the service, before it has an agent. */
  async function ask(wid, words) {
    const w = find(wid)
    if (!w) return [404, { error: "No workshop under this link." }]
    const text = clip(words, 500)
    if (!text) return [400, { error: "Ask something first." }]
    if (w.asked.length >= 60) return [429, { error: "This workshop has asked sixty questions. That is the most for this step." }]
    let outcome, p = null, checked_by
    try {
      const j = await judge({ request: text, service: `${service.name}. ${service.about}` })
      p = typeof j.p === "number" ? j.p : null
      checked_by = j.source
      outcome = p === null ? "unchecked" : p >= SURE ? "nobody" : p <= UNSURE ? "other" : "unclear"
    } catch { outcome = "unchecked"; checked_by = "TypeSafe could not be reached" }
    const entry = { at: now().toISOString(), text, outcome, ...(p !== null ? { for_this_service: Math.round(p * 100) / 100 } : {}), checked_by, said: SAID[outcome](service) }
    w.asked.push(entry); save()
    return [200, { ...entry, workshop: view(w) }]
  }

  /** How the workshops here stand, without what was typed. */
  const summary = () => {
    const list = Object.values(all)
    return { service: service.name, workshops: list.length, confirmed: list.filter((w) => w.mail === "confirmed").length, reached_step_2: list.filter((w) => w.asked.some((a) => a.outcome === "nobody")).length, questions: list.reduce((n, w) => n + w.asked.length, 0) }
  }

  return { start, confirm, ask, summary, find, view: (wid) => { const w = find(wid); return w ? view(w) : null } }
}
