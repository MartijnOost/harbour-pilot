/**
 * What we watch: the settings of the opportunity agent, a card in the cockpit (Martijn, 30 Dec 2026). "What we watch, what
 * we look out for, we should be able to tune that." An expert sets it, as the sliders of TypeSafe: a change is kept with
 * who made it and what it was before, one step back is there, and a look back shows first what it would have started.
 *
 *   far       how far it looks: 0 the own system, 1 also the makers of what runs here, 2 also everything outside
 *   starts    what starts a look, one switch for each kind of event
 *   times     how often something must happen in 30 days to count as "keeps"
 *   sources   the pages it may read: a name, a web address and what it is for
 *   subjects  what it looks out for: four with a switch, and the expert's own
 *   sure      how sure TypeSafe must be before a person sees a suggestion
 *   made_up   whether the requests of Harbour's made-up customers count
 *   room      the three numbers of a team's queue (team-queue.mjs)
 *
 * The agent follows all of it (opportunity.mjs), but for one switch: a look starts from something inside, so news from a
 * source starts nothing yet. The card says so. This file asks for no address on the card, not even to see whether it
 * exists: only the half that reads outside does (outside.mjs), and it checks the address again.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { stateOf } from "./test-answers.mjs"
import { plain, TRIAL } from "./reading.mjs"
import { KINDS } from "./unplaced.mjs"
import { ROOM, teamOf } from "./team-queue.mjs"

export const DAYS = 30 // how far the look back goes
const DAY = 864e5
export const FAR = ["Only your own system.", "Your own system, and the makers of what you run.", "Your own system, the makers of what you run, and everything outside: the sources on the list and the open web."]
/** What starts a look. `outside`: it starts outside, and counts only when it meets a fact inside. */
export const STARTS = {
  no_part: "A request no part can take",
  rule: "A rule that keeps sending requests back",
  again: "A question that keeps coming back",
  finding: "A finding that stays open for more than a week",
  ticket: "A new ticket, before anyone builds",
  job: "A job customers try to get done, in what they asked and did",
  outside: "A new release or news from a source on the list, when it meets a fact inside",
}
export const SUBJECTS = { exists: "What already exists", laws: "New laws", offers: "Competitors' offers", prices: "Competitors' prices" }
export const WATCH = Object.freeze({
  far: 2,
  starts: Object.freeze(Object.fromEntries(Object.keys(STARTS).map((k) => [k, true]))),
  times: 3,
  // The makers of what runs here. Each address was opened on 30 Dec 2026.
  sources: Object.freeze([
    { name: "Medusa", url: "https://github.com/medusajs/medusa/releases", about: "New releases of the shop's software" },
    { name: "Next.js", url: "https://nextjs.org/blog", about: "New releases of the shop front's software" },
    { name: "PostgreSQL", url: "https://www.postgresql.org/about/newsarchive/pgsql/", about: "New releases of the database" },
    { name: "Claude", url: "https://platform.claude.com/docs/en/release-notes/overview", about: "New versions of the AI models the agents use" },
  ].map(Object.freeze)),
  subjects: Object.freeze({ exists: true, laws: true, offers: true, prices: false, own: Object.freeze([]) }),
  sure: 0.7,
  made_up: true,
  room: ROOM,
})
/** Between which numbers a setting lies. */
export const BETWEEN = { times: [2, 10], sure: [0.55, 0.95], start: [1, 20], quick: [1, 30], late: [1, 60] }
const MOST_SOURCES = 30, MOST_OWN = 12

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v)
const line = (v) => (typeof v === "string" ? v.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim() : "")
const within = (key, n) => Number.isInteger(n) && n >= BETWEEN[key][0] && n <= BETWEEN[key][1]

/** A web address the agent may be given: a page on the open web, never a machine of our own. Returns the address, or null. */
export function webAddress(text) {
  let u
  try { u = new URL(line(text)) } catch { return null }
  const host = u.hostname.toLowerCase()
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.href.length > 300) return null
  // A name with a dot and an ending in letters: no bare name, no number address.
  if (!/^([a-z0-9-]+\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(host) || /\.(local|localhost|internal|lan|home|test|example|invalid|arpa|onion)$/.test(host)) return null
  return u.href
}

/** Checks new settings of the card. What is not named stays as in `base`. Returns { ok, watch } or { ok: false, why }. */
export function checkedWatch(input, base = WATCH) {
  const no = (why) => ({ ok: false, why })
  if (!isObject(input)) return no("These settings cannot be read.")
  const next = { ...base, starts: { ...base.starts }, sources: base.sources.map((s) => ({ ...s })), subjects: { ...base.subjects, own: [...base.subjects.own] }, room: { ...base.room } }
  if (input.far !== undefined) { if (![0, 1, 2].includes(input.far)) return no("That stop does not exist."); next.far = input.far }
  if (input.made_up !== undefined) { if (typeof input.made_up !== "boolean") return no("A switch is on or off."); next.made_up = input.made_up }
  for (const [part, known] of [["starts", STARTS], ["subjects", SUBJECTS]]) {
    if (input[part] === undefined) continue
    if (!isObject(input[part])) return no("These settings cannot be read.")
    for (const [key, on] of Object.entries(input[part])) {
      if (part === "subjects" && key === "own") continue
      if (!Object.hasOwn(known, key) || typeof on !== "boolean") return no("A switch is on or off, and only the switches on the card exist.")
      next[part][key] = on
    }
  }
  if (input.subjects?.own !== undefined) {
    if (!Array.isArray(input.subjects.own)) return no("These settings cannot be read.")
    const own = input.subjects.own.map(line)
    if (own.length > MOST_OWN) return no(`At most ${MOST_OWN} subjects of your own.`)
    if (own.some((s) => s.length < 3 || s.length > 80 || /@|:\/\//.test(s))) return no("A subject takes 3 to 80 characters, without a mail address or a web address.")
    if (new Set([...own, ...Object.values(SUBJECTS)].map((s) => s.toLowerCase())).size < own.length + Object.keys(SUBJECTS).length) return no("That subject is on the list already.")
    next.subjects.own = own
  }
  if (input.sources !== undefined) {
    if (!Array.isArray(input.sources)) return no("These settings cannot be read.")
    if (input.sources.length > MOST_SOURCES) return no(`At most ${MOST_SOURCES} sources.`)
    const sources = []
    for (const s of input.sources) {
      const name = line(s?.name), about = line(s?.about), url = webAddress(s?.url)
      if (!name || name.length > 60 || /@/.test(name)) return no("A source needs a name of at most 60 characters.")
      if (!url) return no(`The web address of “${name}” must be a page on the open web that starts with https://.`)
      if (about.length < 3 || about.length > 120 || /@/.test(about)) return no(`Say in 3 to 120 characters what “${name}” is for.`)
      if (sources.some((x) => x.url === url)) return no(`The web address of “${name}” is on the list already.`)
      sources.push({ name, url, about })
    }
    next.sources = sources
  }
  if (input.sure !== undefined) {
    if (typeof input.sure !== "number" || !(input.sure >= BETWEEN.sure[0] && input.sure <= BETWEEN.sure[1])) return no("“Sure enough to show a person” lies between 0.55 and 0.95.")
    next.sure = Math.round(input.sure * 100) / 100
  }
  if (input.times !== undefined) { if (!within("times", input.times)) return no("“Keeps” means 2 to 10 times."); next.times = input.times }
  if (input.room !== undefined) {
    if (!isObject(input.room)) return no("These settings cannot be read.")
    for (const [key, n] of Object.entries(input.room)) {
      if (!Object.hasOwn(ROOM, key) || !within(key, n)) return no("A team starts with room for 1 to 20, answers within 1 to 30 days, and waits at most 1 to 60 days.")
      next.room[key] = n
    }
  }
  return { ok: true, watch: next }
}

/** The settings as the cockpit keeps them, for the QA agent, which is a process of its own. What cannot be read is as it started. */
export function watchNow(file = new URL("./cockpit.json", import.meta.url)) {
  try { if (existsSync(file)) { const r = checkedWatch(JSON.parse(readFileSync(file, "utf8"))?.settings?.watch ?? {}); if (r.ok) return r.watch } } catch { /* as it started */ }
  return WATCH
}

const onOff = (b) => (b ? "on" : "off")
/** What differs between two settings of the card, in words, for the list of changes. */
export function watchChanges(before = WATCH, after = WATCH) {
  const out = []
  const moved = (label, a, b) => { if (a !== b) out.push(`${label} ${a} → ${b}`) }
  if (before.far !== after.far) out.push(`how far it looks: “${FAR[before.far]}” → “${FAR[after.far]}”`)
  for (const k of Object.keys(STARTS)) moved(`starts a look, “${STARTS[k]}”:`, onOff(before.starts[k]), onOff(after.starts[k]))
  moved("times that count as “keeps”:", before.times, after.times)
  for (const k of Object.keys(SUBJECTS)) moved(`subject “${SUBJECTS[k]}”:`, onOff(before.subjects[k]), onOff(after.subjects[k]))
  for (const s of after.subjects.own) if (!before.subjects.own.includes(s)) out.push(`subject added: “${s}”`)
  for (const s of before.subjects.own) if (!after.subjects.own.includes(s)) out.push(`subject removed: “${s}”`)
  const same = (a, b) => a.url === b.url && a.name === b.name && a.about === b.about
  for (const s of after.sources) if (!before.sources.some((x) => same(x, s))) out.push(`source added: ${s.name}, ${s.url}`)
  for (const s of before.sources) if (!after.sources.some((x) => same(x, s))) out.push(`source removed: ${s.name}, ${s.url}`)
  moved("sure enough to show a person:", before.sure, after.sure)
  moved("the made-up customers' requests:", before.made_up ? "count" : "do not count", after.made_up ? "count" : "do not count")
  moved("room a team starts with:", before.room.start, after.room.start)
  moved("days to answer a full queue in:", before.room.quick, after.room.quick)
  moved("days something may wait:", before.room.late, after.room.late)
  // Only the order of a list differs.
  if (!out.length && JSON.stringify(before) !== JSON.stringify(after)) out.push("the order of a list")
  return out
}

// ---- The look back ---------------------------------------------------------------------------------

const cut = (text, most = 110) => { const t = plain(text); if (t.length <= most) return t; const head = t.slice(0, most - 1); return `${head.slice(0, Math.max(head.lastIndexOf(" "), 1))}…` }
/** The rule a request was sent back for: the words between quotes, or the whole reason. */
const ruleIn = (reason) => /"([^"]{8,})"/.exec(String(reason ?? ""))?.[1] ?? String(reason ?? "").trim()

const hash = (v) => createHash("sha256").update(String(v)).digest("hex").slice(0, 10)
const wordsOf = (text) => String(text).toLowerCase().replace(/[\s.!?]+/g, " ").trim()

/**
 * What happened inside in the last 30 days that these settings start a look for, from what this server kept. It asks
 * nobody and goes nowhere. The look back counts these, and the opportunity agent starts from the same list.
 *   audit      the log of requests
 *   unplaced   the requests that found no service (unplaced.mjs)
 *   checks     the checks of the QA agent's last report, with the answers people gave
 *   acts       the log of acts, for the tickets
 *   jobs       the jobs the agent found in customers' visits (customer-jobs.mjs, `events`)
 * What was asked during such a visit is read there, as a whole, and starts no look of its own.
 * Returns for each kind a list of { key, short, says, times?, made_up?, quotes?, ref?, team?, ... }. The key stays the same for the
 * same thing, so the agent looks once.
 */
export function eventsOf({ audit = [], unplaced = [], checks = [], answers = {}, acts = [], jobs = [] }, watch = WATCH, now = new Date()) {
  const from = now.getTime() - DAYS * DAY
  const recent = (e) => Date.parse(e?.at) >= from && Date.parse(e.at) <= now.getTime()
  // The QA agent's own requests, try-outs, and what a person of the team sent on are no demand. Neither is what calls itself a test.
  const asked = audit.filter((e) => recent(e) && !e.visit && e.verdict && typeof e.request?.text === "string" && !["tester", "sandbox", "team"].includes(e.source) && (watch.made_up || e.source !== "agent") && !TRIAL.test(e.request.text))
  const groups = (list, key) => { const m = new Map(); for (const e of list) { const k = key(e); if (k) m.set(k, [...(m.get(k) ?? []), e]) } return [...m.entries()].filter(([, l]) => l.length >= watch.times).sort((a, b) => b[1].length - a[1].length) }
  const words = (e) => wordsOf(e.request.text)
  const quotes = (list) => [...new Map(list.map((e) => [words(e), cut(e.request.text, 200)])).values()].slice(-4)
  const about = (list) => ({ times: list.length, made_up: list.filter((e) => e.source === "agent").length, quotes: quotes(list), ref: list.at(-1).ref ?? null, at: list.at(-1).at })
  // The security gate is no rule of a team.
  const byRule = asked.filter((e) => e.verdict === "refused" && e.gate?.would !== "refused")
  const none = new Map()
  const miss = (text, more) => { const k = wordsOf(text); none.set(k, { key: `no_part:${hash(k)}`, short: `“${cut(text)}”`, says: "A request that no part of the system could take.", quotes: [cut(text, 200)], ...more }) }
  for (const e of asked.filter((e) => e.verdict === "escalate")) miss(e.request.text, { team: HOME, ref: e.ref ?? null, at: e.at, made_up: e.source === "agent" ? 1 : 0 })
  for (const e of unplaced) if (recent(e) && !e.visit && (watch.made_up || !e.made_up) && e.request && KINDS[e.kind] && e.kind !== "unclear" && !TRIAL.test(e.request)) miss(String(e.request), { at: e.at, as: String(e.as ?? ""), request: String(e.request), ...(e.made_up ? { made_up: 1 } : {}), ...(e.kind === "no-agent" && e.product ? { team: e.product } : {}) })
  return {
    no_part: [...none.values()],
    rule: groups(byRule, (e) => ruleIn(e.reason)).map(([rule, l]) => ({ key: `rule:${hash(rule)}`, short: `${l.length} times: ${cut(rule, 160)}`, says: `This rule sent requests back ${l.length} times in ${DAYS} days: ${cut(rule, 300)}`, team: HOME, ...about(l) })),
    again: groups(asked.filter((e) => !["refused", "escalate"].includes(e.verdict)), words).map(([k, l]) => ({ key: `again:${hash(k)}`, short: `${l.length} times: “${cut(l.at(-1).request.text)}”`, says: `The same request came ${l.length} times in ${DAYS} days.`, team: HOME, ...about(l) })),
    // The report keeps no list of what was closed: only what is open now can be counted.
    finding: checks.filter((c) => stateOf(c, answers[c.id], now) === "to fix" && now - Date.parse(c.first_failed) > 7 * DAY).map((c) => ({ key: `finding:${hash(c.id)}`, short: cut(c.title), says: `A finding a person called right is open since ${String(c.first_failed).slice(0, 10)}.`, quotes: [cut(c.title, 200)], team: teamOf(c.owner), at: c.first_failed, ...(c.withheld ? { withheld: true } : {}) })),
    // A ticket for a rule or for a change that is made already starts nothing: nobody has to build it.
    ticket: acts.filter((a) => recent(a) && a.ok !== false && /^wrote ticket \S+/.test(a.did) && (["asker", "developer"].includes(a.agent) || (a.agent === "code" && a.ref))).map((a) => { const key = /^wrote ticket (\S+)/.exec(a.did)[1]; return { key: `ticket:${key}`, ticket: key, short: `${key}${a.for ? `, for ${cut(a.for, 60)}` : ""}`, says: `A new ticket, ${key}.`, at: a.at } }),
    job: jobs.filter((e) => recent(e) && (watch.made_up || !e.made_up)),
    outside: [],
  }
}
const HOME = "promotions-pricing" // the log of requests is this service's

/** What these settings would have started in the last 30 days: the same events, counted. Returns { days, lines: [{ id, label, on, looks, examples, since? }], looks }. */
export function lookBack(data, watch = WATCH, now = new Date()) {
  const from = now.getTime() - DAYS * DAY, found = eventsOf(data, watch, now), { audit = [], acts = [] } = data
  /** A log that is younger than the 30 days says since when it is kept. */
  const since = (list) => { const first = list.map((e) => Date.parse(e?.at)).filter(Number.isFinite).sort((a, b) => a - b)[0]; return first > from ? new Date(first).toISOString().slice(0, 10) : null }
  const kept = { no_part: null, rule: since(audit), again: since(audit), ticket: since(acts) }
  const lines = Object.keys(STARTS).map((id) => ({
    id, label: STARTS[id], on: watch.starts[id], looks: found[id].length, examples: found[id].slice(0, 3).map((e) => e.short), ...(kept[id] ? { since: kept[id] } : {}),
    ...(id === "finding" ? { note: "Counted from what is open now: what was closed in these days is not kept." } : id === "outside" ? { note: "Not in use yet: a look starts from something that happens inside." } : {}),
  }))
  return { days: DAYS, lines, looks: lines.filter((l) => l.on).reduce((n, l) => n + l.looks, 0) }
}

// ---- The card --------------------------------------------------------------------------------------

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const NUMBERS = {
  start: ["A team starts with room for", "Suggestions and proposed tests that may wait at the same time.", (n) => `${n} at the same time.`],
  quick: ["One more when all is answered within", "The queue was full and the team answered all of it in time: one more may wait.", (n) => `${n} ${n === 1 ? "day" : "days"}.`],
  late: ["Half when something waits longer than", "The room halves, and again after as many days. It is never less than one.", (n) => `${n} ${n === 1 ? "day" : "days"}.`],
}
export const roomSays = (q) => `${q.waiting === 0 ? "Nothing waits" : q.waiting === 1 ? "1 waits" : `${q.waiting} wait`}, with room for ${q.room}.${q.waiting >= q.room ? " The queue is full: nothing new is asked." : ""}${q.in_turn ? ` ${q.in_turn} more ${q.in_turn === 1 ? "waits its" : "wait their"} turn.` : ""}`

export function watchCard({ watch = WATCH, queues = [], changes = "", outside = false } = {}) {
  const range = (id, label, help, min, max, step, value, says) => `<div class="item"><label for="${id}"><strong>${esc(label)}</strong></label>
<p class="sub" style="margin:.2rem 0 .5rem">${esc(help)}</p>
<input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" disabled style="width:100%">
<p class="small" id="${id}-says" aria-live="polite" style="margin:.35rem 0 0">${esc(says)}</p></div>`
  const box = (id, label, on) => `<label class="tick" for="${id}"><input type="checkbox" id="${id}"${on ? " checked" : ""} disabled> <span>${esc(label)}</span></label>`
  return `<section class="card" id="watch" style="margin-top:20px"><h2>What we watch</h2>
<p class="sub">For the opportunity agent: when something happens in your system, it looks at what already exists before anyone builds, and asks one question of the team that owns it.</p>
<p class="rule">${outside ? `<strong>It looks inside first, then outside.</strong> Outside it searches in Dutch and in English, with general words only: no names, no numbers, nothing of yours. What reads outside cannot reach your system. What it finds stands under <a href="/ati/suggestions">Suggestions</a>, with its source. A look starts when something happens inside. The switch for news from a source is not in use yet.` : `<strong>Nothing looks outside here.</strong> On this server the opportunity agent is not connected to the half that reads outside.`}</p>
<h3 class="part">How far, and how sure</h3>
<div class="items">
${range("w-far", "How far it looks", "From only your own system to everything outside.", 0, 2, 1, watch.far, FAR[watch.far])}
${range("w-sure", "Sure enough to show a person", "How sure TypeSafe must be that the source says it and that the fact inside is true. Below this, nobody sees the suggestion.", 0.55, 0.95, 0.05, watch.sure, watch.sure.toFixed(2))}
</div>
<div class="items" style="margin-top:12px">
<fieldset class="item"><legend>What starts a look</legend>
${Object.entries(STARTS).map(([k, label]) => box(`w-start-${k}`, label, watch.starts[k])).join("\n")}
<label for="w-times">“Keeps” means this many times in ${DAYS} days</label>
<input type="range" id="w-times" min="${BETWEEN.times[0]}" max="${BETWEEN.times[1]}" step="1" value="${watch.times}" disabled style="width:100%">
<p class="small" id="w-times-says" aria-live="polite">${watch.times} times or more.</p>
${box("w-made-up", "Also count the requests of the made-up customers", watch.made_up)}
</fieldset>
<fieldset class="item"><legend>What it looks out for</legend>
${Object.entries(SUBJECTS).map(([k, label]) => box(`w-subject-${k}`, label, watch.subjects[k])).join("\n")}
<ul class="notes list" id="w-own">${watch.subjects.own.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
<label for="w-own-new">A subject of your own</label><input type="text" id="w-own-new" maxlength="80" disabled>
<div class="acts"><button class="btn plain" type="button" id="w-own-add" disabled>Add this subject</button></div>
<p id="said-own" class="said" role="status" hidden></p>
</fieldset>
</div>
<h3 class="part">Sources it may read</h3>
<ul class="notes list" id="w-sources">${watch.sources.map((s) => `<li><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.name)}</a> · ${esc(s.about)}</li>`).join("")}</ul>
<div class="three"><div><label for="w-source-name">Name</label><input type="text" id="w-source-name" maxlength="60" disabled></div>
<div><label for="w-source-url">Web address, with https://</label><input type="text" id="w-source-url" maxlength="300" inputmode="url" disabled></div>
<div><label for="w-source-about">What it is for</label><input type="text" id="w-source-about" maxlength="120" disabled></div></div>
<div class="acts"><button class="btn plain" type="button" id="w-source-add" disabled>Add this source</button></div>
<p id="said-source" class="said" role="status" hidden></p>
<h3 class="part">Room in each team's queue</h3>
<p class="sub">There is no number a week. The room follows how fast a team answers. When its queue is full, nothing new is asked. It is worked out from all answers so far, with these numbers.</p>
${queues.length ? `<ul class="notes" id="w-queues">${queues.map((q) => `<li><strong>${esc(q.label)}:</strong> ${esc(roomSays(q))} ${q.moved ? `<span class="muted">Room ${q.moved.from} → ${q.moved.to} on ${esc(q.moved.at.slice(0, 10))}. ${esc(q.moved.why)}</span>` : '<span class="muted">The room has not moved yet.</span>'}</li>`).join("")}</ul>` : '<p class="muted">The queues cannot be read at the moment.</p>'}
<div class="items" style="margin-top:12px">
${Object.entries(NUMBERS).map(([k, [label, help, says]]) => range(`w-${k}`, label, help, ...BETWEEN[k], 1, watch.room[k], says(watch.room[k]))).join("\n")}
</div>
<p id="said-watch" class="said" role="status" hidden></p>
<div class="go" style="margin-top:14px"><button class="btn plain" type="button" id="look-watch" disabled>What would this have started?</button> <button class="btn" type="button" id="apply-watch" disabled>Apply now</button> <button class="btn plain" type="button" id="undo-watch" disabled>One step back</button></div>
<div id="replay-watch" class="small" style="margin-top:12px"></div>
<h3 class="part">Changes to this card</h3>
${changes || '<p class="muted">No change yet. These are the settings it started with.</p>'}
<h3 class="part">Not a setting</h3>
<ul class="names">${NEVER.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
</section>`
}
/** What holds for the opportunity agent whatever the card says. */
export const NEVER = [
  "It asks and suggests. It changes nothing.",
  "A named person answers.",
  "Every suggestion shows the web address of each source.",
  "What reads outside cannot reach the system.",
]
export const WATCH_STYLE = `
fieldset{margin:0}fieldset.item{border:1px solid #26302c}legend{padding:0 6px;font-weight:600}
.tick{display:flex;align-items:center;gap:10px;min-height:36px;margin:0;font-size:14px;color:#e9eeeb}.tick input{width:18px;height:18px;flex:none;accent-color:#4fd1a1}
.part{margin:22px 0 8px}.list li{overflow-wrap:anywhere}.list button{min-height:32px;padding:2px 10px;margin-left:8px;font-size:12px}
.three{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:0 14px}`

/** The card's part of the page's script. It uses the page's `$`, `post` and `busy`. `watchOn()` opens the card for an expert. */
export const watchScript = (watch) => `
  const W = ${JSON.stringify({ own: watch.subjects.own, sources: watch.sources, far: FAR, starts: Object.keys(STARTS), subjects: Object.keys(SUBJECTS) }).replace(/</g, "\\u003c")};
  // Beside the button that was pressed: the card is longer than a screen.
  const sayWatch = (kind, t, where = "said-watch") => { const b = $(where); b.hidden = false; b.className = "said " + kind; b.textContent = t; };
  const days = (n) => n + (n === 1 ? " day." : " days.");
  const SAYS = { "w-far": (n) => W.far[n], "w-sure": (n) => n.toFixed(2), "w-times": (n) => n + " times or more.", "w-start": (n) => n + " at the same time.", "w-quick": days, "w-late": days };
  const boxes = [...W.starts.map((k) => "w-start-" + k), ...W.subjects.map((k) => "w-subject-" + k), "w-made-up"];
  const watchNow = () => ({ watch: {
    far: Number($("w-far").value), sure: Number($("w-sure").value), times: Number($("w-times").value), made_up: !!$("w-made-up").checked,
    starts: Object.fromEntries(W.starts.map((k) => [k, !!$("w-start-" + k).checked])),
    subjects: { ...Object.fromEntries(W.subjects.map((k) => [k, !!$("w-subject-" + k).checked])), own: W.own },
    sources: W.sources, room: { start: Number($("w-start").value), quick: Number($("w-quick").value), late: Number($("w-late").value) },
  } });
  const NOT_YET = " Not applied yet: press “Apply now”.";
  const changed = () => { $("replay-watch").textContent = ""; };
  Object.keys(SAYS).forEach((id) => $(id).addEventListener("input", () => { $(id + "-says").textContent = SAYS[id](Number($(id).value)); changed(); }));
  boxes.forEach((id) => $(id).addEventListener("change", changed));
  const drawList = (ul, list, fill, name, where) => {
    ul.textContent = "";
    list.forEach((x, i) => {
      const li = document.createElement("li"); fill(li, x);
      const b = document.createElement("button"); b.type = "button"; b.className = "btn plain"; b.textContent = "Remove"; b.setAttribute("aria-label", "Remove " + name(x));
      b.addEventListener("click", () => { list.splice(i, 1); drawLists(); changed(); sayWatch("busy", name(x) + " is taken off the list." + NOT_YET, where); });
      li.appendChild(b); ul.appendChild(li);
    });
  };
  const drawLists = () => {
    drawList($("w-own"), W.own, (li, s) => { const t = document.createElement("span"); t.textContent = s; li.appendChild(t); }, (s) => s, "said-own");
    drawList($("w-sources"), W.sources, (li, s) => { const a = document.createElement("a"); a.href = s.url; a.rel = "noopener noreferrer"; a.textContent = s.name; li.appendChild(a); const t = document.createElement("span"); t.textContent = " · " + s.about; li.appendChild(t); }, (s) => s.name, "said-source");
  };
  $("w-own-add").addEventListener("click", () => {
    const t = $("w-own-new").value.trim();
    if (t.length < 3) { sayWatch("no", "Type the subject first, in at least three characters.", "said-own"); return; }
    W.own.push(t); $("w-own-new").value = ""; drawLists(); changed(); sayWatch("busy", t + " is on the list." + NOT_YET, "said-own");
  });
  $("w-source-add").addEventListener("click", () => {
    const s = { name: $("w-source-name").value.trim(), url: $("w-source-url").value.trim(), about: $("w-source-about").value.trim() };
    if (!s.name || !/^https:\\/\\/[^\\s]+\\.[^\\s]+$/.test(s.url) || s.about.length < 3) { sayWatch("no", "A source needs a name, a web address that starts with https://, and what it is for.", "said-source"); return; }
    W.sources.push(s); ["name", "url", "about"].forEach((k) => { $("w-source-" + k).value = ""; }); drawLists(); changed(); sayWatch("busy", s.name + " is on the list." + NOT_YET, "said-source");
  });
  const watchOn = () => { [...Object.keys(SAYS), ...boxes, "w-own-new", "w-own-add", "w-source-name", "w-source-url", "w-source-about", "w-source-add", "look-watch", "apply-watch", "undo-watch"].forEach((id) => { $(id).disabled = false; }); drawLists(); };
  const DOWN = (more) => () => ({ ok: false, j: { error: "The server did not answer." + more } });
  $("look-watch").addEventListener("click", () => busy($("look-watch"), "Looking…", async () => {
    const out = $("replay-watch"); out.textContent = "Trying these settings on what happened here in the last ${DAYS} days. Nothing changes, and nothing goes outside.";
    const { ok, j } = await post("/ati/cockpit/replay", watchNow()).catch(DOWN(" Try again."));
    out.textContent = "";
    const p = (t, to = out, tag = "p") => { const e = document.createElement(tag); e.textContent = t; to.appendChild(e); return e; };
    if (!ok) { p(j.error || "That did not work."); return; }
    p("In the last " + j.days + " days this would have started " + j.looks + (j.looks === 1 ? " look." : " looks.") + " How far it looks, the subjects, the sources and how sure do not change that number.");
    const ul = document.createElement("ul"); ul.className = "notes"; out.appendChild(ul);
    (j.lines || []).forEach((l) => p(l.label + ": " + l.looks + (l.on ? "" : ", not started because this is off") + "." + (l.since ? " The log starts on " + l.since + "." : "") + (l.note ? " " + l.note : "") + (l.examples.length ? " For example: " + l.examples.join(" · ") : ""), ul, "li"));
    (j.rooms || []).forEach((r) => p("Room for " + r.label + ": " + (r.now === r.then ? "stays " + r.now : r.now + " → " + r.then) + ".", ul, "li"));
  }));
  const changeWatch = (b, words, path, body, when) => busy(b, words, async () => {
    sayWatch("busy", words + when);
    const { ok, j } = await post(path, body).catch(DOWN(" Look at the page again to see whether anything changed."));
    sayWatch(ok ? "ok" : "no", ok ? j.message + " Showing the cockpit as it is now…" : (j.error || "That did not work."));
    if (ok) setTimeout(() => location.reload(), 1200);
  });
  $("apply-watch").addEventListener("click", () => changeWatch($("apply-watch"), "Applying…", "/ati/cockpit/set", watchNow(), " The server is asked to keep these settings."));
  $("undo-watch").addEventListener("click", () => changeWatch($("undo-watch"), "Going back…", "/ati/cockpit/undo", { card: "watch" }, " The last change to this card is taken back."));
`
