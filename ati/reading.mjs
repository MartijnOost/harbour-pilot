/**
 * Who may read what of the side where Harbour is run (Martijn, 26 Dec 2026).
 *
 *   signed in, with a role   The control room, the tests and their answers, the suggestions, the made-up customers, the Genesis agents, the rules desk, the cockpit, the explorer,
 *                            every trail and the full log.
 *   the one who asked        The trail of that one request: the link in the answer carries a long key made from the
 *                            reference and this server's own secret. The short reference alone opens nothing.
 *   anyone                   One page, /ati/public: the rules in force and recent requests, without who asked, who
 *                            decided, references or trails. And the log's outcomes, without what was asked.
 *
 * What is shown to anyone is built field by field here, never by leaving things out of a fuller record: a new field
 * in a record stays inside until someone adds it here.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const REF = /^H-[0-9A-F]{6}$/

/** A person who signed in may read once somebody gave them a role. */
export const mayRead = (person) => !!person?.role

/** The key that opens one trail, and the link that carries it. */
export function makeTrailKeys({ secret, base = "" }) {
  if (!secret) throw new Error("The keys of the trails need a secret.")
  const key = (ref) => createHmac("sha256", secret).update(`trail:${ref}`).digest("base64url")
  return {
    link: (ref) => `${base}/ati/ref/${ref}?k=${key(ref)}`,
    opens(ref, given) {
      if (!REF.test(ref) || typeof given !== "string") return false
      const a = Buffer.from(given), b = Buffer.from(key(ref))
      return a.length === b.length && timingSafeEqual(a, b)
    },
  }
}

const PAGES = [/^\/ati\/control$/, /^\/ati\/tests$/, /^\/ati\/suggestions$/, /^\/ati\/customers$/, /^\/ati\/genesis(\/|$)/, /^\/ati\/desk$/, /^\/ati\/desk\/(decision|consequences|rules)\//, /^\/ati\/cockpit$/, /^\/ati\/map\//, /^\/ati\/ref\//, /^\/ati\/explore$/, /^\/ati\/explore\/(runs$|run\/)/, /^\/ati\/wholesaler(\/talk)?$/]
/** Whether reading this address takes a sign-in. */
export const needsSignIn = (path) => PAGES.some((p) => p.test(path))

/**
 * Where a browser goes that may not read this page yet. The sign-in belongs to the control room's address, so a link
 * to the other address leads there first; then to the sign-in page, which goes on to the page that was asked for.
 * The bare address of the desk is the one the site links to: a visitor gets the page for anyone, which leads to the
 * sign-in as well.
 */
export function wayIn({ url, host = "", control = "" }) {
  if (control && String(host).startsWith("ati.")) return `${control}${url}`
  if (url === "/ati/desk") return "/ati/public"
  return `/ati/signin?to=${encodeURIComponent(url)}`
}

// ---- For anyone ----------------------------------------------------------------------------------

const WENT = { accept: "Went ahead", people: "Went to a person", questions: "A question went back", escalate: "Became work for the team" }

const DATE = String.raw`\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}(?::\d{2}){1,2})?|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}`
/** What a visitor typed, without what points at a person: mail addresses, links and long numbers. Dates and times stay. */
export const plain = (text) => String(text ?? "").replace(/\s+/g, " ").trim()
  .replace(/\S+@\S+/g, "[left out]")
  .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[left out]")
  .replace(new RegExp(`(${DATE})|\\+?\\d(?:(?!${DATE})[\\d ().\\/-]){6,}\\d`, "g"), (n, date) => (date ? n : "[left out]"))

/** Somebody trying the system out says so in the request itself. That is not a request to show as one. */
export const TRIAL = /\b(synthetic|test request|testing only|this is (just |only )?a test)\b/i

/**
 * Recent requests for anyone. Only those in plain words from Harbour's own made-up teams and the partner's agent, that
 * passed the security gate: what a visitor typed under a role of their own, or what was refused, is not put on a page. Nor is what Harbour's own agents ask (the simulated clients, the QA agent) or
 * what calls itself a test: that is not demand.
 */
export function publicRequests(entries, { roles = [], max = 10 } = {}) {
  const seen = new Set()
  return [...entries].reverse().filter((e) => {
    if (!e?.request?.text || !WENT[e.verdict] || !["visitor", "mcp"].includes(e.source)) return false
    if (TRIAL.test(e.request.text)) return false
    if (!roles.includes(e.requester?.id) || e.requester.typed_role || e.gate?.would || seen.has(e.id)) return false
    seen.add(e.id)
    return true
  }).slice(0, max).map((e) => ({ day: String(e.at).slice(0, 10), asked: plain(e.request.text).slice(0, 160), went: WENT[e.verdict] }))
}

/** The rules in force for anyone: what each says and its setting, not who decided it or on which ticket. */
export function publicRules({ services, home, desk = [], register = [] }) {
  return Object.entries(services).map(([id, label]) => ({
    label,
    rules: id === home
      ? desk.map((r) => ({ rule: r.rule, setting: r.setting || null }))
      : register.filter((r) => r.service === id && r.state === "in force").map((r) => ({ rule: r.statement, setting: null })),
  }))
}

/** The log for anyone: when, which role, and how it ended. Enough to count with; not what was asked. */
export const publicLog = (entries, roles = []) => entries.map((e) => ({
  at: e.at, requester: { id: roles.includes(e.requester?.id) ? e.requester.id : "other" },
  ...(e.verdict ? { verdict: e.verdict } : {}), ...(e.state ? { state: e.state } : {}), ...(e.statuses ? { statuses: e.statuses } : {}),
}))

export function publicPage({ services, requests, stop = null }, { style = "" } = {}) {
  const total = services.reduce((n, s) => n + s.rules.length, 0)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Rules and recent requests · Harbour</title><style>${style}
.plainlist{margin:10px 0 0;padding-left:18px}.plainlist li{margin-bottom:8px}.card+.card{margin-top:14px}h3{font-size:15px;margin:18px 0 0}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Harbour</span><span class="muted">Rules and recent requests</span></div>
<div class="me"><a class="small" href="/ati/signin?to=/ati/desk">Sign in to the rules desk</a></div></header>
<section class="card agent"><h1>What Harbour's AI has to keep to</h1>
<p class="soft">Harbour is a made-up food retailer on real, running software. Every request is checked against the rules below before anything runs. People of the team decide the rules; that happens on the rules desk, which takes a sign-in.</p>${stop?.stopped ? "\n<p><strong>All agents are stopped at the moment, by a person.</strong> Requests are not answered now.</p>" : ""}</section>
<section class="card"><h2>${total} ${total === 1 ? "rule" : "rules"} in force</h2>
${services.map((s) => `<h3>${esc(s.label)}</h3>${s.rules.length ? `<ul class="plainlist">${s.rules.map((r) => `<li>${esc(r.rule)}${r.setting ? ` <span class="muted">${esc(r.setting)}</span>` : ""}</li>`).join("")}</ul>` : '<p class="muted">No rule yet.</p>'}`).join("\n")}
</section>
<section class="card"><h2>Recent requests</h2><p class="sub">What was asked in plain words, and what happened. Who asked is left out.</p>
${requests.length ? `<ul class="plainlist">${requests.map((r) => `<li>“${esc(r.asked)}” <span class="muted">${esc(r.went)}, ${esc(r.day)}</span></li>`).join("")}</ul>` : '<p class="muted">No requests yet.</p>'}
</section></div></body></html>`
}
