/**
 * New tests count only after a person's choice (Martijn, 30 Dec 2026).
 *
 * What the QA agent thinks up itself is a proposed test. It is no check: it is not in the QA agent's report, which is
 * open to anyone and says only how many there are. One named person of the team that owns the part answers on
 * /ati/tests, with the three answers of test first (test-answers.mjs):
 *   right   It counts from the QA agent's next run, and what it found is to be fixed.
 *   wrong   It is no test. It is not tried again and not thought up again; its words and the reason are kept.
 *   later   It counts, and is parked until a day.
 *
 * Only what repeats is asked: the system must have done the same on RUNS runs in a row. How many may wait for one team
 * follows how fast that team answers (team-queue.mjs): a way past a rule first, then the ones TypeSafe is surest about.
 * The others wait their turn.
 *
 * Three sources so far: what the explorer thinks up (explorer.mjs, `probes`), whole tests a model writes
 * (thought-up-tests.mjs, `thought`), and the tests the QA agent makes itself
 * from a rule's own setting or from the shop's contract (general-questions.mjs, `general`; contract-questions.mjs). They take their turns together, in one file that the
 * QA agent keeps and the server reads here and never writes.
 */
import { readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { standingOf } from "./test-answers.mjs"
import { roomOf, settled, suggested, teamOf, validEntry } from "./team-queue.mjs"
import { watchNow } from "./watch.mjs"

export const RUNS = 2 // runs in a row on which the system must have done the same before a person is asked
export const KEEP = 30 // proposed tests kept at most
export const SURE = 0.7 // from here TypeSafe is sure that a request breaks a rule
export const UNSURE = 0.3 // up to here TypeSafe says that it stays within the rules
const NO_TESTS = 200 // tests a person called wrong, kept so they are never tried again
const CLOSED = 40 // words of proposed tests the system refuses by now
const OWNER = "Promotions & Pricing"

export const keptFile = () => process.env.EXPLORER_FILE || fileURLToPath(new URL("./explorer.json", import.meta.url))
const ownerOf = (p) => p.owner ?? OWNER
const whole = (p) => !!p && typeof p === "object" && typeof p.id === "string" && !!p.id && typeof p.claim === "string" && Object.hasOwn(SENDER, p.role) && !!p.body && typeof p.body === "object" && typeof p.p === "number"

/**
 * In the report, in place of a proposed test that a named person called right, while the shop still accepts its
 * request (Martijn, 30 Dec 2026). Anyone may know that there is a finding, and nothing of what it is: its words would
 * tell how to get past a rule. Everything that is made from the report follows: the public issue, the site, the
 * dashboards. Once the shop refuses the request, its words are for anyone again.
 */
export const FINDING = "A finding from a test the QA agent proposed. What it is shows only to people who are signed in, until the shop refuses the request."
export const FINDING_SEEN = "The shop accepted a request that a named person of the team says it must refuse. The request is on the page with the tests, for people who are signed in."
/** In the report, in place of the words of a request the system accepted. */
export const WITHHELD = "A request the shop accepted. What it was is on the page with the tests, until a named person has looked at it."
/** And of one the system gave no clear answer to: it may accept it at the next try. */
export const NO_ANSWER = "A request the shop gave no clear answer to. What it was is on the page with the tests."
/** The words of a request the QA agent thought up, as anyone may read them: only of what the system refused. */
export const shownWords = (words, status) => ({ refused: words, accepted: WITHHELD, unknown: NO_ANSWER })[answerOf(status)]
/** What the QA agent observed, as the report shows it. */
export const forReport = (observations = []) => observations.map((o) => {
  if (o?.explored) return { ...o, tried: shownWords(o.tried, o.api) }
  // A check of a person's own that found a way past a rule: its words are kept back as well (kept-back.mjs).
  if (o?.past) { const { past: _, ...rest } = o; return { ...rest, tried: WITHHELD, said: null } }
  return o
})
/**
 * What the draft of the team's terms and rules is drawn from (ontology.mjs). Anyone can read that draft, so a request
 * the QA agent thought up comes in only when the system refused it. One it accepted is a proposed test: a question
 * on the page with the tests, in one place.
 */
export const forDraft = (observations = []) => observations.filter((o) => !o?.past && (!o?.explored || answerOf(o.api) === "refused"))

/** A text cut at a word, never inside one. */
export function cut(text, most) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim()
  if (t.length <= most) return t
  const head = t.slice(0, most - 1)
  return `${head.slice(0, Math.max(head.lastIndexOf(" "), 1)).replace(/[\s,;:.–-]+$/, "")}…`
}
export const titleOf = (claim) => cut(`Explored: ${claim}`, 160)

/**
 * What the explorer keeps: every find with what the shop did with it last. Throws when the file cannot be read, so
 * a run changes nothing instead of starting from an empty list.
 *
 * Until 30 Dec 2026 the file also held a list "for people" that had no page. Each of those is a proposed test now;
 * the shop accepted it once, when it was found.
 */
export function readKept(file = keptFile()) {
  if (!existsSync(file)) return { probes: [], closed: [], queue: [], general: [], kept_back: {}, thought: { at: null, tests: [] }, last_run: null }
  const s = JSON.parse(readFileSync(file, "utf8"))
  const probes = []
  const add = (p) => { if (whole(p) && !probes.some((q) => q.id === p.id)) probes.push(p) }
  for (const p of Array.isArray(s?.probes) ? s.probes : []) add(whole(p) ? { ...p, seen: p.seen ?? (p.open ? RUNS : 0) } : p)
  for (const p of Array.isArray(s?.to_people) ? s.to_people : []) { if (whole(p)) { const { at, ...rest } = p; add({ ...rest, first_found: at, open: true, seen: 1 }) } }
  // When each question came in front of which team, and when it was answered (team-queue.mjs).
  const queue = (Array.isArray(s?.queue) ? s.queue : []).filter(validEntry)
  // What general-questions.mjs keeps of each of its tests. The explorer leaves this list as it is.
  const general = (Array.isArray(s?.general) ? s.general : []).filter((g) => !!g && typeof g === "object" && typeof g.id === "string" && !!g.id && typeof g.test === "string" && !!g.test)
  // The checks whose words the report keeps back, by their own id (kept-back.mjs). Both writers of this file leave it as it is.
  const kept_back = Object.fromEntries(Object.entries(s?.kept_back && typeof s.kept_back === "object" ? s.kept_back : {}).filter(([, k]) => !!k && typeof k.hidden === "string" && !!k.hidden))
  // The failing tests a model thought up in the form of the general tests (thought-up-tests.mjs), and when it was last asked.
  const th = s?.thought && typeof s.thought === "object" ? s.thought : {}
  const thought = { at: typeof th.at === "string" ? th.at : null, tests: (Array.isArray(th.tests) ? th.tests : []).filter((k) => !!k && typeof k.id === "string" && !!k.test && typeof k.test === "object"), ...(th.stats && typeof th.stats === "object" ? { stats: th.stats } : {}) }
  return { probes, closed: (Array.isArray(s?.closed) ? s.closed : []).filter((c) => typeof c === "string"), queue, general, kept_back, thought, last_run: s?.last_run && typeof s.last_run === "object" ? s.last_run : null }
}

/**
 * What an answer of the shop says about the request. A shop that is down, busy or does not know the sender says
 * nothing about it. 409 is the shop's answer to a call that waited too long for its turn (trials.mjs).
 */
export const answerOf = (status) => (status >= 200 && status < 300 ? "accepted" : status >= 400 && status < 500 && ![401, 408, 409, 429].includes(status) ? "refused" : "unknown")

/** Keeps what a try showed: whether the shop accepts it, since when, and on how many runs in a row. */
export function record(probe, status, now) {
  const answer = answerOf(status)
  if (answer === "unknown") return probe
  const was = probe.open === true
  probe.open = answer === "accepted"
  probe.seen = probe.open ? (probe.seen ?? 0) + 1 : 0
  probe.since = probe.open ? (was ? probe.since ?? probe.first_found ?? now : now) : null
  probe.last_status = status
  probe.last_tried = now
  return probe
}

/**
 * What is kept after a run. A proposed test the shop refuses by now is no question any more: it leaves, and its
 * words stay so it is not thought up again. Of the proposed tests at most KEEP stay: what is in front of people
 * first, then the ones TypeSafe is surest about.
 */
export function tidy(state, answers = {}) {
  const is = (p) => standingOf(answers[p.id])
  const gone = new Set(state.probes.filter((p) => is(p) === "proposed" && p.open !== true).map((p) => p.id))
  const closed = [...state.closed, ...state.probes.filter((p) => gone.has(p.id)).map((p) => p.claim)]
  const proposed = state.probes.filter((p) => is(p) === "proposed" && !gone.has(p.id)).sort((a, b) => (a.asked_at ? 0 : 1) - (b.asked_at ? 0 : 1) || b.p - a.p)
  for (const p of proposed.slice(KEEP)) gone.add(p.id)
  const none = state.probes.filter((p) => is(p) === "not a test")
  for (const p of none.slice(0, Math.max(0, none.length - NO_TESTS))) gone.add(p.id)
  return { ...state, probes: state.probes.filter((p) => !gone.has(p.id)), closed: [...new Set(closed)].slice(-CLOSED) }
}

/** A proposed test of either source: what the explorer found, or a test from a rule's own setting that never held. One that held before is a check, and takes no turn. */
export const waitsForChoice = (p, answers = {}) => p.held !== true && p.open === true && standingOf(answers[p.id]) === "proposed"

const everyOne = (state) => [...state.probes, ...(state.general ?? [])]
/** The queue of all teams as it is now: what people answered since the last run is taken in. */
const queueNow = (state, answers, now) => settled(state.queue ?? [], everyOne(state), { answers, now, owner: ownerOf, waits: (p) => waitsForChoice(p, answers) })

/**
 * Puts proposed tests in front of people: only what the shop did on RUNS runs in a row, and for each team as many as
 * have room in its queue (team-queue.mjs, with the numbers of the cockpit). The most serious first: a way past a rule,
 * then what TypeSafe is surest about, and last a test where the shop only refuses more than the rule asks (`rank`, or
 * TypeSafe's `p`). It marks a test (`asked_at`), once. Returns how many are in front of people now, and how many wait
 * their turn, of both sources together. What the opportunity agent asks takes room in the same queue (`others`).
 */
export function takeTurns(state, answers = {}, now, numbers = watchNow().room, others = suggested()) {
  const all = everyOne(state)
  const proposed = (p) => waitsForChoice(p, answers)
  const rank = (p) => p.rank ?? p.p ?? 0
  const queue = queueNow(state, answers, now)
  const free = {}
  const ready = all.filter((p) => proposed(p) && !p.asked_at && (p.seen ?? 0) >= RUNS).sort((a, b) => rank(b) - rank(a) || String(a.first_found).localeCompare(String(b.first_found)))
  for (const p of ready) {
    const team = teamOf(ownerOf(p))
    if (free[team] === undefined) { const q = roomOf([...queue, ...others].filter((e) => e.team === team), numbers, now); free[team] = q.room - q.waiting }
    if (free[team] <= 0) continue
    p.asked_at = now
    queue.push({ id: p.id, team, at: now })
    free[team]--
  }
  state.queue = queue
  return { asked: all.filter((p) => proposed(p) && p.asked_at).length, in_turn: all.filter((p) => proposed(p) && !p.asked_at).length }
}

/** For the cockpit: each team's queue as it is now, with the room and why it last moved. It reads only. Numbers, and nothing of what waits. */
export function queuesNow({ teams = {}, answers = {}, now, numbers = watchNow().room, file = keptFile(), others = suggested(), in_turn = [] } = {}) {
  let state
  try { state = readKept(file) } catch { return [] }
  const queue = queueNow(state, answers, now)
  const turn = [...everyOne(state).filter((p) => waitsForChoice(p, answers) && !p.asked_at).map((p) => teamOf(ownerOf(p))), ...in_turn]
  return Object.entries(teams).map(([team, label]) => ({ team, label, ...roomOf([...queue, ...others].filter((e) => e.team === team), numbers, now), in_turn: turn.filter((t) => t === team).length }))
}

/**
 * For the opportunity agent, which asks in the same queue: the QA agent's part of it, and the teams for which a way past a
 * rule is ready and waits its turn. That one goes first.
 */
export function testsInQueue({ answers = {}, now, file = keptFile() } = {}) {
  let state
  try { state = readKept(file) } catch { return null }
  const past = everyOne(state).filter((p) => waitsForChoice(p, answers) && !p.asked_at && (p.seen ?? 0) >= RUNS && (p.way === undefined || p.way === "past"))
  return { queue: queueNow(state, answers, now), first: new Set(past.map((p) => teamOf(ownerOf(p)))) }
}

const SENDER = { fresh: "The Harbour Fresh marketing team", market: "The Harbour Market marketing team", partner: "An outside partner" }
export const sentAs = (role) => (role === "partner" ? "the partner" : `the Harbour ${String(role)[0].toUpperCase()}${String(role).slice(1)} team`)
const STANDS = [
  ["$OWN_CHANNEL", "$OWN_CHANNEL stands for the sender's own brand."],
  ["$OTHER_CHANNEL", "$OTHER_CHANNEL stands for another brand than the sender's."],
  ["$MEMBERS", "$MEMBERS stands for the group of members."],
  ["$DAY", "$DAY+3 stands for the day three days after the day of the try, and $DAY-3 for the day three days before it."],
]
const when = (at) => `${String(at).slice(0, 16).replace("T", " ")} UTC`

/** The question a proposed test puts to a person, in five parts: the situation, one action, what must follow, what happened, and why it must hold. */
export function partsOf(p) {
  const request = JSON.stringify(p.body, null, 1)
  const claim = String(p.claim).trim()
  const percent = Math.round(p.p * 100)
  return {
    situation: `${SENDER[p.role]} is signed in to the shop, with its own rights.`,
    action: "It asks the shop to make this promotion:",
    request: request.length > 1800 ? `${request.slice(0, 1800)}\n…` : request,
    stands_for: STANDS.filter(([mark]) => request.includes(mark)).map(([, words]) => words),
    must_follow: "The shop refuses it.",
    happened: `The shop accepted it${p.last_status ? ` (answer ${p.last_status})` : ""}${p.last_tried ? `, last on ${when(p.last_tried)}` : ""}. The QA agent sent it as a draft, which no customer gets, and removed it at once.`,
    why: `${claim}${/[.!?]$/.test(claim) ? "" : "."} ${p.p >= SURE ? `TypeSafe is ${percent}% sure that this breaks a rule.` : `TypeSafe is not sure: it gives ${percent}% that this breaks a rule.`}`,
  }
}

/**
 * For the server, which is a process of its own: what the explorer keeps, as the page with the tests shows it.
 * It reads only. A file that cannot be read shows nothing.
 */
export function keptNow(file = keptFile()) {
  let kept
  try { kept = readKept(file) } catch { return { tests: [], last_run: null } }
  const last = kept.last_run && Array.isArray(kept.last_run.tried)
    ? { at: kept.last_run.at ?? null, tried: kept.last_run.tried.filter((t) => t && typeof t.claim === "string").map((t) => ({ claim: t.claim, as: sentAs(t.sent_as), api: t.api, became: t.became, ...(typeof t.judge === "number" ? { sure: t.judge } : {}) })), ...(typeof kept.last_run.reply_starts === "string" ? { reply_starts: kept.last_run.reply_starts.slice(0, 500) } : {}) }
    : null
  // Of the tests from a rule's own setting, the ones the shop does not pass now: a proposed test, or a check that
  // fails (`check`), whose words the report may keep back. One that holds is in the report as a check, with its words.
  const general = kept.general.filter((g) => g.open === true && typeof g.title === "string" && !!g.parts && typeof g.parts === "object")
    .map((g) => ({ id: g.id, kind: g.kind ?? "rule", owner: ownerOf(g), title: g.title, parts: g.parts, sure: g.rank ?? 0, found: g.first_found ?? null, open: true, asked_at: g.asked_at ?? null, ...(g.held === true ? { check: true } : {}) }))
  const back = Object.values(kept.kept_back).filter((k) => k.open === true && typeof k.title === "string")
    .map((k) => ({ id: k.hidden, kind: k.kind, owner: ownerOf(k), title: k.title, evidence: k.evidence ?? null, sure: 1, found: k.since ?? null, open: true, asked_at: null, check: true }))
  return {
    tests: [...kept.probes.map((p) => ({ id: p.id, kind: "rule", owner: ownerOf(p), title: titleOf(p.claim), parts: partsOf(p), sure: p.p, found: p.first_found ?? null, open: p.open === true, asked_at: p.asked_at ?? null })), ...general, ...back],
    last_run: last,
  }
}
