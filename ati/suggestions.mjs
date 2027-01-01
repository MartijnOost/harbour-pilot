/**
 * What the opportunity agent asks people, and what they said (Martijn, 30 and 31 Dec 2026).
 *
 * Two kinds of question, on one page (/ati/suggestions):
 *   suggestion   something happened inside; this is what exists already; these are the options. The answers:
 *                explore it (a ticket on the team's board), not now (until a day), no (with the reason)
 *   first        a first question: shall I watch this? A yes puts one line on the card "What we watch", when the person
 *                may change that card. Otherwise the yes is kept and an expert of the cockpit puts it there
 * With both, "ask another team" passes the question on to that team's queue.
 *
 * One named person of the team answers, or an admin. What no service covers has no team: an admin answers.
 *
 * They wait in the same queue as the tests the QA agent proposes (team-queue.mjs). The QA agent writes its part of that
 * queue in its own file and the server writes this one, so neither writes over the other; each reads both. When both take
 * the last place at the same moment there is one too many for a while, and nothing new is asked until there is room.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { plain } from "./reading.mjs"
import { roomOf, suggestionsFile } from "./team-queue.mjs"
import { OPTIONS, fresh, shown } from "./opportunity.mjs"

const DAY = 864e5
const KEEP = { items: 400, looked: 3000, tickets: 60 }
const clip = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n)
const day = (t) => new Date(t).toISOString().slice(0, 10)
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && day(`${v}T00:00:00Z`) === v

/** A team member of the team it is asked of, or an admin. A reader looks. */
export const maySay = (person, team) => !!person && (person.admin === true || (person.role === "member" && (person.services ?? []).includes(team)))
/** What a line on the card does. A look starts from what happens inside, never from a clock. */
const WATCHED = "When something in your system touches it, the opportunity agent looks for it outside too."
const mayCard = (person) => !!person && (person.admin === true || (person.services ?? []).includes("cockpit"))

function load(file) {
  const empty = { items: [], looked: {}, tickets: [], queue: [], first: null }
  if (!existsSync(file)) return empty
  const s = JSON.parse(readFileSync(file, "utf8"))
  return { ...empty, ...s }
}

/**
 *   labels   the teams by their id
 *   ticket   puts a ticket on a board: ({ summary, description, labels, product }, item) to { created, key } or { why }
 *   card     puts one line on the card "What we watch" in a person's name: (subject, person) to { status, message }
 */
export function makeSuggestions({ file = suggestionsFile(), labels = {}, ticket = async () => ({ created: false, why: "No ticket board is connected here." }), card = () => ({ status: 409, message: "There is no card here." }), now = () => new Date(), log = () => {} } = {}) {
  let state = { items: [], looked: {}, tickets: [], queue: [], first: null }, unreadable = false
  // A file that cannot be read is left as it is: starting from nothing would ask everything again.
  try { state = load(file) } catch { unreadable = true; log("The file with the opportunity agent's suggestions could not be read: it asks nothing until that is repaired.") }
  const save = () => {
    if (unreadable) return false
    try { writeFileSync(`${file}.new`, JSON.stringify(state, null, 1), { mode: 0o600 }); renameSync(`${file}.new`, file); return true } catch (error) { log(`The opportunity agent's suggestions could not be kept: ${clip(error.message, 100)}`); return false }
  }
  /** Changes the state only when it could be kept. */
  const keep = (next) => { const was = state; state = { ...state, ...next }; if (save()) return true; state = was; return false }
  const at = () => now().toISOString()
  const find = (id) => state.items.find((s) => s.id === id)
  const change = (id, more) => state.items.map((s) => (s.id === id ? { ...s, ...more } : s))
  const wrong = (status, message) => ({ status, message })
  const closed = (id) => state.queue.map((e) => (e.id === id && !e.done ? { ...e, done: at(), how: "answered" } : e))
  /** Parked until a day that has come: it is asked again, and waits its turn like any other. */
  const due = (s) => s.answer?.said === "later" && day(now()) >= s.answer.until

  const api = {
    broken: () => unreadable,
    all: () => state.items,
    find,
    asked: () => state.items.filter((s) => s.asked_at && !s.answer).length,
    /** How many wait their turn and are sure enough to be asked. */
    waiting: (sure, kind = null) => state.items.filter((s) => (!kind || s.kind === kind) && !s.asked_at && !s.answer && (s.sure === null || s.sure >= sure)).length,
    queue: () => state.queue,

    // ---- What the agent keeps ------------------------------------------------------------------
    /** A ticket that was just written by somebody else, with its words: before anyone builds, the agent looks. */
    note(t) { if (t?.key && !state.tickets.some((x) => x.key === t.key)) keep({ tickets: [...state.tickets, { key: clip(t.key, 20), summary: clip(plain(t.summary), 200), text: clip(plain(t.text), 1200), team: labels[t.team] ? t.team : "none", at: at() }].slice(-KEEP.tickets) }) },
    tickets: () => state.tickets,
    /** Whether this still has to be looked at: never looked at, or it failed on the way fewer than `tries` times. */
    open: (key, tries) => !unreadable && (!state.looked[key] || (state.looked[key].outcome === "failed" && state.looked[key].tries < tries)),
    looked(key, look) {
      const all = { ...state.looked, [key]: { ...look, tries: (state.looked[key]?.tries ?? 0) + 1 } }
      keep({ looked: Object.fromEntries(Object.entries(all).sort((a, b) => a[1].at.localeCompare(b[1].at)).slice(-KEEP.looked)) })
    },
    looks: () => Object.values(state.looked),
    add(item) {
      const had = find(item.id)
      if (had) return had
      const s = { ...item, found: at(), asked_at: null }
      // The oldest that are done with make room.
      const over = state.items.length + 1 - KEEP.items, old = over > 0 ? new Set(state.items.filter((x) => x.answer && !due(x) && x.answer.said !== "later").slice(0, over).map((x) => x.id)) : new Set()
      keep({ items: [...state.items.filter((x) => !old.has(x.id)), s] })
      return s
    },
    /** The same matter came up again: it joins the question that is there. */
    join(id, e) { const s = find(id); if (s) keep({ items: change(id, { also: [...(s.also ?? []), { at: at(), says: clip(e.says, 300), quotes: e.quotes ?? [] }].slice(-10) }) }) },
    change: (id, more) => keep({ items: change(id, more) }),
    /** Only what no person was asked yet: nothing was found inside or outside. */
    remove: (id) => keep({ items: state.items.filter((s) => s.id !== id || s.asked_at || s.answer || s.before || s.passed) }),
    /** The first questions of a part that was set up, once. */
    first(questions) { if (!state.first && !unreadable && questions.length) keep({ first: at(), items: [...state.items, ...questions.filter((q) => !find(q.id)).map((q) => ({ ...q, kind: "first", sure: 1, found: at(), asked_at: null }))] }) },

    /**
     * Puts questions in front of their teams, as far as there is room. `others(team)` is the QA agent's part of the
     * queue and `first(team)` whether a way past a rule waits its turn there: that one goes first.
     */
    turns({ numbers, sure, others = () => [], first = () => false }) {
      if (state.items.some(due)) keep({ items: state.items.map((s) => (due(s) ? { ...s, before: s.answer, answer: null, asked_at: null } : s)) })
      const ready = state.items.filter((s) => !s.asked_at && !s.answer && typeof s.sure === "number" && s.sure >= sure && !s.outside?.waits && fresh(s, now())).sort((a, b) => a.found.localeCompare(b.found))
      const queue = [...state.queue], taken = new Set()
      for (const s of ready) {
        if (first(s.team)) continue
        const { room, waiting } = roomOf([...others(s.team), ...queue.filter((e) => e.team === s.team)], numbers, at())
        if (waiting >= room) continue
        queue.push({ id: s.id, team: s.team, at: at() }); taken.add(s.id)
      }
      if (taken.size) keep({ queue: queue.slice(-2000), items: state.items.map((s) => (taken.has(s.id) ? { ...s, asked_at: at() } : s)) })
      return taken.size
    },

    // ---- What a person says --------------------------------------------------------------------
    /** Resolves to { status, message, done, did }. `did` is the line for the log of acts. */
    async answer(id, { said, reason, until, to } = {}, person) {
      // Who asks comes first: somebody who is not signed in learns nothing here.
      if (!person) return wrong(403, "Only a named person can answer. Sign in first.")
      const s = find(id)
      if (!s || (!s.asked_at && !s.answer)) return wrong(404, "No question waits under this name. Look at the page as it is now.")
      if (said === "card") return api.onCard(s, person)
      if (s.answer) return wrong(409, "This question has its answer already. Look at the page as it is now.")
      if (!maySay(person, s.team)) return wrong(403, labels[s.team] ? `Answering takes a role as team member for ${labels[s.team]}, or as admin. An admin gives it under “People and roles”.` : "No service covers this, so an admin answers.")
      const suggestion = s.kind === "suggestion", why = clip(reason, 300)
      const known = suggestion ? ["explore", "later", "no", "else"] : ["yes", "no", "later", "else"]
      if (!known.includes(said)) return wrong(400, "Choose one of the answers.")
      if (said === "no" && suggestion && why.length < 10) return wrong(400, "Say in a sentence why not. The agent reads it, so it does not ask this again in other words.")
      if (said === "later" && !(isDay(until) && until > day(now()) && until <= day(now().getTime() + 366 * DAY))) return wrong(400, "Choose the day on which it is asked again: after today, and at most a year ahead.")
      const base = { by: person.name, at: at(), ...(why ? { reason: why } : {}) }
      if (said === "else") {
        if (!labels[to] || to === s.team) return wrong(400, "Choose the team to ask.")
        if (!keep({ queue: closed(id), items: change(id, { team: to, asked_at: null, passed: [...(s.passed ?? []), { from: s.team, ...base }].slice(-5) }) })) return wrong(500, "Your answer could not be kept on this server, so nothing changed.")
        return { status: 200, message: `Passed on to ${labels[to]}.`, done: ["It waits its turn in that team's queue."], did: `passed a suggestion on · ${id}` }
      }
      let answer = { said, ...base, ...(said === "later" ? { until } : {}) }, told = null
      if (said === "yes" && mayCard(person)) {
        const r = card(s.subject, person)
        if (r.status !== 200) return wrong(r.status, r.message)
        answer = { ...answer, on_card: true }
        told = ["The line is on the card “What we watch”.", WATCHED]
      }
      if (!keep({ queue: closed(id), items: change(id, { answer }) })) return wrong(500, "Your answer could not be kept on this server.")
      const did = `answered a suggestion: ${{ explore: "explore it", yes: "yes", no: "no", later: "not now" }[said]} · ${id}`
      if (said === "explore") {
        const key = await api.write(find(id))
        return { status: 200, message: "Recorded: explore it.", done: [key ? `It is on the team's board as ${key}, with what exists already and the options.` : "The ticket is not on the board yet. It is tried again by itself.", "Nothing is built or changed by this answer."], did }
      }
      return { status: 200, did, message: `Recorded: ${{ yes: "yes", no: "no", later: "not now" }[said]}.`, done: { yes: told ?? ["An expert of the cockpit puts the line on the card “What we watch”. Until then nothing changes."], no: ["It is not asked again.", ...(why ? ["The agent reads your reason."] : [])], later: [`It is asked again on ${until}.`] }[said] }
    },
    /** A yes of somebody who may not change the card: an expert puts the line there. */
    onCard(s, person) {
      if (s.kind !== "first" || s.answer?.said !== "yes" || s.answer.on_card) return wrong(409, "There is no line to put on the card.")
      if (!mayCard(person)) return wrong(403, "Only an expert of the cockpit, or an admin, can change that card.")
      const r = card(s.subject, person)
      if (r.status !== 200) return wrong(r.status, r.message)
      if (!keep({ items: change(s.id, { answer: { ...s.answer, on_card: true, carded_by: person.name } }) })) return wrong(500, "It is on the card, but that could not be kept here.")
      return { status: 200, message: "The line is on the card “What we watch”.", done: [WATCHED], did: `put a suggestion's line on the card · ${s.id}` }
    },
    /** Takes "no" or "not now" back: the question waits its turn again. */
    back(id, person) {
      if (!person) return wrong(403, "Only a named person can take an answer back. Sign in first.")
      const s = find(id)
      if (!s?.answer) return wrong(404, "There is no answer to take back.")
      if (!maySay(person, s.team)) return wrong(403, "Taking an answer back takes a role as team member for this team, or as admin.")
      if (!["no", "later"].includes(s.answer.said)) return wrong(409, s.answer.said === "yes" ? "Take the line off the card in the cockpit." : "There is a ticket for this. Close it on the board.")
      if (!keep({ items: change(id, { before: s.answer, answer: null, asked_at: null }) })) return wrong(500, "That could not be kept on this server, so nothing changed.")
      return { status: 200, message: "Your answer is taken back.", done: ["The question waits its turn again."], did: `took back an answer on a suggestion · ${id}` }
    },
    /** The ticket of a suggestion somebody wants explored. Once: what has its ticket gets no other. Resolves to its key, or null. */
    async write(s) {
      if (!s || s.answer?.said !== "explore" || s.answer.ticket) return s?.answer?.ticket ?? null
      const r = await Promise.resolve(ticket(ticketOf(s, labels), s)).catch(() => null)
      if (!r?.created) return null
      keep({ items: change(s.id, { answer: { ...find(s.id).answer, ticket: r.key } }) })
      return r.key
    },
    /** Tickets that did not reach the board. */
    async retry() { for (const s of state.items.filter((x) => x.answer?.said === "explore" && !x.answer.ticket)) await api.write(s) },
  }
  return api
}

/** The ticket. It quotes what happened and names what exists, so whoever takes it up reads that first. */
export function ticketOf(item, labels = {}) {
  const s = shown(item), h = s.happened, out = s.outside
  return {
    summary: clip(`Explore: ${s.title}`, 200), labels: ["playground", "opportunity"], product: labels[s.team] ? s.team : "none",
    description: [
      `What happened: ${h.says}${h.made_up ? ` ${h.made_up} of these came from the made-up customers.` : ""}`,
      ...(h.quotes ?? []).map((q) => `- "${q}"`), `${s.part ? "Why this step" : "What it is about"}: ${s.wanted}`,
      s.exists.length ? "What exists already. Read this before working anything out:" : s.part ? "The opportunity agent found nothing in the system that this step can use." : "The opportunity agent found nothing in the system that does this already.",
      ...s.exists.map((x) => `- ${x.label}. ${x.how} The system's own words: "${x.says}" ${x.url}`),
      // The page's own sentence stays on the page with the suggestions: a ticket is read by agents too, and a stranger wrote it.
      ...(out?.found?.length ? ["What was found outside:", ...out.found.map((f) => `- ${f.says} ${f.url}`)] : []),
      "Options:", ...s.options.map((o, i) => `${i + 1}. ${o.what} (${OPTIONS[o.kind]}${o.kind === s.suggest ? "; suggested" : ""})`),
      `The question that was answered with "explore it": ${s.question}`,
      `Written by the opportunity agent after the answer of a named person of the team. ${out?.asked?.length ? `It also looked outside, on ${out.at.slice(0, 10)}.` : "It looked in the system only, not outside."} Reference: ${s.id}`,
    ].join("\n"),
  }
}

// ---- The page --------------------------------------------------------------------------------------

/** What the page shows. `names` is false where it is read without a sign-in (a guest copy): then it says only how many there are. */
export function suggestionsView(store, { labels = {}, names = true, sure = 0.7, works = true, outside = false } = {}) {
  const all = store.all(), open = all.filter((s) => s.asked_at && !s.answer)
  const turn = store.waiting(sure)
  const low = all.filter((s) => !s.asked_at && !s.answer && typeof s.sure === "number" && s.sure < sure).length
  if (!names) return { works, outside, open: [], hidden: open.length, in_turn: turn, not_sure: low, answered: [], looks: [], labels }
  return {
    works, outside, broken: store.broken(), open, hidden: 0, in_turn: turn, not_sure: low, labels,
    answered: all.filter((s) => s.answer).sort((a, b) => b.answer.at.localeCompare(a.answer.at)).slice(0, 40),
    looks: store.looks().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20),
  }
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`
const SAID = { explore: "explore it", yes: "yes", no: "no", later: "not now" }
const OUTCOME = { suggestion: "a suggestion", same: "the same as an earlier one", nothing: "nothing to ask", failed: "the look failed" }
const link = (url, words) => `<a href="${esc(url)}" rel="noopener noreferrer">${esc(words)}</a>`
const team = (view, id) => view.labels[id] ?? "What no service covers"

const ABOUT = { exists: "what exists already", laws: "laws", offers: "competitors' offers", prices: "competitors' prices" }
/** What was found outside, in the words of the page, and in which words was asked. */
function outsideHtml(o) {
  if (!o?.at) return ""
  const asked = (o.asked ?? []).map((l) => `“${esc(l.words)}” <span class="muted">(${esc(l.subject === "own" ? l.about : ABOUT[l.subject])})</span>`).join(", ")
  const nothing = { off: "I did not look outside: the card says to look inside only.", words: "I did not look outside: this could not be put in words that are general enough.", failed: "I could not look outside this time." }[o.why] ?? "I found nothing outside that I am sure enough of."
  return `<dt>What exists outside</dt><dd>${o.found.length ? `<ul class="notes">${o.found.map((f) => `<li>${esc(f.says)}<br><span class="muted">${link(f.url, f.site)}${f.dutch ? ", in Dutch" : ""}: “${esc(f.sentence)}”${f.published ? ` Page dated ${esc(f.published)}.` : ""} Read on ${esc(String(o.again ?? o.at).slice(0, 10))}.</span></li>`).join("")}</ul>` : nothing}${asked ? `<p class="muted">Asked outside in these words only: ${asked}.</p>` : ""}</dd>
`
}

function itemHtml(view, item, days) {
  const s = item.kind === "suggestion" ? shown(item) : item
  const id = esc(s.id), a = s.answer, h = s.happened
  const body = s.kind === "first"
    ? `<p><span class="muted">What I know: </span>${esc(s.knows)} <span class="muted">(${link(s.source.url, s.source.label)})</span></p>`
    : `<dl class="parts"><dt>What happened</dt><dd>${esc(h.says)}${h.made_up ? ` <span class="muted">${esc(h.made_up)} of these came from the made-up customers.</span>` : ""}${h.quotes?.length ? `<ul class="notes">${h.quotes.map((q) => `<li>“${esc(q)}”</li>`).join("")}</ul>` : ""}${h.ref ? `<a href="/ati/ref/${esc(h.ref)}">The last request</a>` : ""}${s.part ? `<br><a href="/ati/cockpit#at-${esc(s.part)}">See it on the map</a>` : ""}${h.ticket ? link(`https://transformaitive.atlassian.net/browse/${h.ticket}`, `Ticket ${h.ticket}`) : ""}${s.also?.length ? `<p class="muted">It came up ${s.also.length} more ${s.also.length === 1 ? "time" : "times"} since: ${esc(s.also.at(-1).says)}</p>` : ""}</dd>
${s.said ? `<dt>What the part's own agent says</dt><dd>${esc(s.said)}</dd>
` : ""}<dt>${s.part ? "Why this step" : "What it is about"}</dt><dd>${esc(s.wanted)}</dd>
<dt>What exists already</dt><dd>${s.exists.length ? `<ul class="notes">${s.exists.map((x) => `<li>${esc(x.how)}<br><span class="muted">${link(x.url, x.label)}: “${esc(x.says)}”</span></li>`).join("")}</ul>` : s.part ? "Nothing in your system that this step can use." : "I found nothing in your system that does this."}</dd>
${outsideHtml(s.outside)}<dt>Options</dt><dd><ul class="notes">${s.options.map((o) => `<li>${esc(o.what)}${o.kind === s.suggest ? " <strong>I suggest this one.</strong>" : ""}</li>`).join("")}</ul></dd></dl>`
  const others = Object.entries(view.labels).filter(([t]) => t !== s.team)
  const act = a
    ? `<div class="answered"><p><strong>${esc(a.by)}: ${SAID[a.said]}.</strong> <span class="muted">${when(a.at)}</span></p>${a.until ? `<p>Asked again on ${esc(a.until)}.</p>` : ""}${a.reason ? `<p><span class="muted">Reason: </span>${esc(a.reason)}</p>` : ""}${a.said === "explore" ? `<p>${a.ticket ? link(`https://transformaitive.atlassian.net/browse/${a.ticket}`, `Ticket ${a.ticket}`) : "The ticket is not on the board yet. It is tried again."}</p>` : ""}${a.said === "yes" ? `<p>${a.on_card ? 'On the card <a href="/ati/cockpit#watch">What we watch</a>.' : "An expert of the cockpit still has to put it on the card."}</p>` : ""}</div>
<div class="acts">${["no", "later"].includes(a.said) ? `<button class="btn plain" type="button" data-say="back" data-id="${id}">Take this answer back</button>` : a.said === "yes" && !a.on_card ? `<button class="btn" type="button" data-say="card" data-id="${id}">Put it on the card</button>` : ""}</div>`
    : `${s.before?.said === "later" ? `<p class="muted">Asked again: ${esc(s.before.by)} said not now, until ${esc(s.before.until)}.</p>` : ""}${s.passed?.length ? `<p class="muted">Passed on by ${esc(s.passed.at(-1).by)}, from ${esc(team(view, s.passed.at(-1).from))}.</p>` : ""}
<div class="acts"><button class="btn" type="button" data-say="${s.kind === "first" ? "yes" : "explore"}" data-id="${id}">${s.kind === "first" ? "Yes, watch this" : "Explore it"}</button></div>
<details><summary>No, not now, or a question for another team</summary>
<label for="r-${id}">Your reason${s.kind === "first" ? " (may stay empty)" : " (needed for “no”)"}</label><textarea id="r-${id}" rows="2" maxlength="300"></textarea>
<div class="acts"><button class="btn plain" type="button" data-say="no" data-id="${id}">No</button></div>
<label for="u-${id}">Ask again on</label><input id="u-${id}" type="date" min="${days.first}" max="${days.last}">
<div class="acts"><button class="btn plain" type="button" data-say="later" data-id="${id}">Not now</button></div>
<label for="e-${id}">Somebody else knows this better</label><select id="e-${id}">${others.map(([t, l]) => `<option value="${esc(t)}">${esc(l)}</option>`).join("")}</select>
<div class="acts"><button class="btn plain" type="button" data-say="else" data-id="${id}">Ask that team</button></div></details>`
  return `<article class="item" id="s-${id}">
<div class="meta"><span class="pill ${a ? "grey" : "amber"}">${s.kind === "first" ? "First question" : s.part ? "A step on the map" : "Suggestion"}</span><span class="muted">For ${esc(team(view, s.team))}${s.kind === "suggestion" ? ` · TypeSafe is ${Math.round(s.sure * 100)}% sure of the facts` : ""}</span></div>
<h3>${esc(s.question)}</h3>
${body}
${act}
<p id="said-${id}" class="said" role="status" hidden></p>
</article>`
}

export function suggestionsPage(view, { style = "", nonce = "", now = new Date() } = {}) {
  const n = view.open.length + view.hidden
  const days = { first: day(now.getTime() + DAY), last: day(now.getTime() + 365 * DAY) }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Suggestions · Harbour</title><style>${style}
input[type=date],select{display:block;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb;color-scheme:dark;max-width:100%}details{margin-top:14px}summary{cursor:pointer}.item h3{margin-bottom:8px}.said ul{margin:6px 0 8px;padding-left:18px}.item label{margin-top:12px}
dl.parts{margin:10px 0 12px;display:grid;grid-template-columns:minmax(7rem,9rem) 1fr;gap:6px 14px}dl.parts dt{color:#a3b0aa}dl.parts dd{margin:0;min-width:0;overflow-wrap:anywhere}@media(max-width:640px){dl.parts{grid-template-columns:1fr}}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Suggestions</span><span class="muted">Harbour · what the opportunity agent asks</span></div>
<div class="me"><span id="who" class="small soft">Not signed in.</span> <a class="small" href="/ati/control">Control room</a> <a class="small" href="/ati/tests">Tests</a> <a class="small" href="/ati/customers">Made-up customers</a> <a class="small" href="/ati/cockpit#watch">What we watch</a> <a class="small" href="/ati/signin?to=/ati/suggestions">Sign in or out</a></div></header>
<section class="card agent"><p class="label">Reuse first</p>
<h1>${n === 0 ? "No question waits for an answer" : n === 1 ? "1 question waits for an answer" : `${n} questions wait for an answer`}</h1>
<p class="soft">When something happens in the system, the opportunity agent looks at what the system already has, before anyone builds. ${view.outside ? "Then it looks outside, in general words only. " : ""}Then it asks the team that owns it one question. It changes nothing in the system, and neither does an answer.${view.in_turn ? ` <strong>${view.in_turn} more ${view.in_turn === 1 ? "waits its" : "wait their"} turn:</strong> a question is shown when its team has room for one more, next to the <a href="/ati/tests">tests</a> that wait for the same team.` : ""}${view.not_sure ? ` ${view.not_sure} ${view.not_sure === 1 ? "is" : "are"} not shown, because TypeSafe was not sure enough of the facts.` : ""}</p>
${view.works ? "" : "<p>On this copy nobody can sign in, so nobody could answer. The agent does not ask anything here.</p>"}${view.broken ? "<p><strong>The file with the suggestions cannot be read, so the agent asks nothing.</strong></p>" : ""}</section>
<section class="card"><h2>Waiting for an answer</h2><p class="sub"><strong>Explore it:</strong> it becomes a ticket on the team's board, with what exists already. <strong>Not now:</strong> it is asked again on the day you choose. <strong>No:</strong> it is not asked again, and the agent reads your reason. A yes to a first question puts one line on the card “What we watch”.</p>
${view.open.length ? `<div class="items">\n${view.open.map((s) => itemHtml(view, s, days)).join("\n")}\n</div>` : `<p class="muted">${view.hidden ? "What is asked shows only to people who are signed in." : "Nothing waits."}</p>`}
</section>
<section class="card" style="margin-top:14px"><h2>Answered</h2>
${view.answered.length ? `<div class="items">\n${view.answered.map((s) => itemHtml(view, s, days)).join("\n")}\n</div>` : '<p class="muted">Nothing yet.</p>'}
</section>
<section class="card" style="margin-top:14px"><h2>What it looked at</h2><p class="sub">The last looks, and what came of each.</p>
${view.looks.length ? `<ul class="notes">${view.looks.map((l) => `<li>${when(l.at)} · ${esc(l.what)} <span class="muted">· ${OUTCOME[l.outcome] ?? esc(l.outcome)}${l.why ? `: ${esc(l.why)}` : ""}</span></li>`).join("")}</ul>` : '<p class="muted">Nothing yet.</p>'}
</section></div>
<script nonce="${esc(nonce)}">
(() => {
  // Who is here comes from the sign-in cookie, which only the server reads.
  const who = document.getElementById("who");
  fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.ok ? r.json() : null).then((j) => { who.textContent = j && j.person ? "You are here as " + j.person.name + "." : "Not signed in."; }).catch(() => {});
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-say]"); if (!b) return;
    const id = b.dataset.id, say = b.dataset.say, said = document.getElementById("said-" + id);
    const value = (k) => (document.getElementById(k + "-" + id) || {}).value || "";
    const tell = (kind, text) => { said.hidden = false; said.className = "said " + kind; said.textContent = text; };
    const body = { id };
    if (say !== "back") { body.said = say; if (say === "no") body.reason = value("r"); if (say === "later") body.until = value("u"); if (say === "else") body.to = value("e"); }
    if (say === "later" && !body.until) { tell("no", "Choose the day on which it is asked again first."); return; }
    const was = b.textContent;
    b.disabled = true; b.setAttribute("aria-busy", "true"); b.textContent = "Recording…";
    tell("busy", say === "back" ? "Asking the server to take this answer back…" : say === "explore" ? "Asking the server to record your answer and to write the ticket…" : "Asking the server to record your answer…");
    const r = await fetch("/ati/suggestions/" + (say === "back" ? "back" : "answer"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : { error: "The server did not answer. Look at the page again to see whether it was recorded." };
    b.removeAttribute("aria-busy"); b.textContent = was;
    if (!r || !r.ok) { tell("no", j.error || "That did not work."); b.disabled = false; return; }
    // What was recorded stays in view, and the form makes way for it, until the person asks for the page as it is now.
    said.hidden = false; said.className = "said ok"; said.textContent = "";
    const head = document.createElement("strong"); head.textContent = j.message || "Recorded."; said.appendChild(head);
    const list = document.createElement("ul");
    (j.done || []).forEach((line) => { const li = document.createElement("li"); li.textContent = line; list.appendChild(li); });
    if (list.children.length) said.appendChild(list);
    const again = document.createElement("button"); again.type = "button"; again.className = "btn plain"; again.textContent = "Show the page as it is now"; again.addEventListener("click", () => location.reload()); said.appendChild(again);
    const item = b.closest("article"); if (item) item.querySelectorAll("button[data-say], textarea, input, select").forEach((x) => { x.disabled = true; });
  });
})();
</script></body></html>`
}
