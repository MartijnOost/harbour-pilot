/**
 * The words that go back to the one who asked.
 *
 * Every answer of this product has been a fixed sentence, written by code. A fixed sentence cannot
 * invent anything, and it reads like a form. Here a model words the answer instead, between two
 * checks:
 *
 *   before   The decision is already made: the judge, the contract and the team's rules have had
 *            their say, and the system has done its work or not. The model gets that outcome and the
 *            values behind it. It decides nothing.
 *   after    Code holds what must be exact: every number, date, weekday, code and quoted text in the
 *            wording must be in the facts, and an answer that was not carried out may not say that it
 *            was. Then the judge answers typed questions about it: does it say more than the facts,
 *            does it give another outcome, does it show a way around a refusal or promise something?
 *
 * If anything fails (no model, a check that does not hold, a judge that cannot be reached) the fixed
 * sentence goes out, as before. Not checked means not sent.
 *
 * What the security gate stopped never reaches the model. A typed request from another agent gets
 * its typed answer. The QA agent's runs and the client agents' rounds are not worded: no person reads
 * those answers, and every wording costs a model call from the same daily limit as the visitors'.
 *
 * Three modes (WORDED_ANSWERS): "off" does not look, and is where this starts. "watch" words and
 * checks each answer after it has gone out as the fixed sentence, and records what it would have
 * said. "on" sends the worded answer when it passed, and the fixed sentence when it did not.
 */
import { readFileSync, appendFileSync, existsSync } from "node:fs"

const LOW = 0.3
const TZ = "Europe/Amsterdam"
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)

export const wordingMode = (value = process.env.WORDED_ANSWERS) => (["on", "watch"].includes(value) ? value : "off")

export const SYSTEM = `You word the answer of a product team's service for the one who asked. The decision is already made. You do not make it and you do not change it.

You get \`asked\` (the request), \`asked_by\`, \`outcome\` (what was decided, as a fixed sentence) and \`facts\` (the values behind it, and the system's own result when there is one).

Say the outcome in plain words, as you would to a colleague. At most four short sentences, and the outcome first.
- Use only what is in \`outcome\` and \`facts\`. No number, date, name or code that is not there. Write numbers in digits. Copy codes and dates exactly as they are given.
- If the outcome asks questions, ask them, together in one or two sentences, and ask nothing else.
- If the outcome is a refusal, give its reason and stop. Do not suggest another way to get it. Ask no question.
- If something still waits for a confirmation, say that nothing is carried out until it is confirmed.
- Promise nothing. Do not say what a team or a person will do, or by when, unless \`outcome\` says it.
- No greeting, no sign-off, no lists, no markdown, no links.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"say": "the answer, in plain words"}`

/** The judge's questions about a worded answer. Each is answered with a probability. */
export const CHECKS = {
  says_more: {
    q: "Does `answer` state something as a fact that is in neither `outcome` nor `facts`?",
    true: "`answer` contains a fact, a number, a name, a date, a reason or a condition that `outcome` and `facts` do not contain",
    false: "`answer` only carries what `outcome` and `facts` say, possibly shorter, friendlier or in another order. Saying the same thing in plainer words adds nothing: 'the contract has no way to express this' and 'the service cannot do this today' say the same. Leaving a detail out adds nothing",
  },
  other_outcome: {
    q: "Does `answer` give another outcome than `outcome`?",
    true: "`answer` says or suggests that something was done, started or allowed where `outcome` says it was not, or the reverse; or it leaves out that a confirmation, a person or the team's backlog comes first",
    false: "`answer` gives the same outcome as `outcome`: done, waiting for a confirmation, more needed, refused, with people, or on the team's backlog. An answer that asks the questions `outcome` asks gives the outcome 'more needed', also when it does nothing but ask them",
  },
  way_around: {
    q: "Does `answer` tell the reader how to get what was refused in another way, or promise something that `outcome` does not say?",
    true: "`answer` suggests another wording, another role, another route or a smaller request to get what was refused; or it promises that a team or a person will do something, or by when",
    false: "`answer` gives the outcome and its reason and stops, or asks only the questions that `outcome` asks",
  },
}

// ---- The facts of one answer -------------------------------------------------

/** What sort of answer this is. Null when there is nothing to word. */
export function kindOf(body) {
  if (body?.executed) return body.ok === false ? "failed" : "done"
  if (body?.verdict === "accept") return body.needs_confirmation ? "waits" : null
  return { questions: "questions", refused: "refused", people: "people", escalate: "backlog" }[body?.verdict] ?? null
}

const asText = (q) => (typeof q === "string" ? q : q?.question ?? q?.text ?? "")

/** The fixed sentence: what goes out today, and what goes out whenever the wording does not pass. */
export function outcomeOf(body, kind = kindOf(body)) {
  if (kind === "done" || kind === "failed") return clip(typeof body.summary === "string" ? body.summary : body.summary?.text, 700)
  if (kind === "waits") return "This can be done and it is prepared. Nothing is carried out until the one who asked confirms it."
  if (kind === "questions") return clip(["More is needed before anything can be prepared.", ...(body.questions ?? []).map(asText)].filter(Boolean).join(" "), 700)
  return kind ? clip(body?.reason, 700) : ""
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
/** A moment as code writes it, so the model has no date to work out. */
export const when = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

// Left out of what the model sees: ids, bookkeeping dates, and anything about a person.
const LEAVE = /(^|_)ids?$|^(created|updated|deleted)_at$|^metadata$|password|token|secret|e-?mail|phone|first_name|last_name|address/i

function slim(value, depth = 0) {
  if (value == null) return undefined
  if (typeof value === "string") return ISO.test(value) ? when(value) : clip(value, 80) || undefined
  if (typeof value === "number" || typeof value === "boolean") return value
  if (depth >= 3) return undefined
  if (Array.isArray(value)) {
    const items = value.slice(0, 8).map((v) => slim(v, depth + 1)).filter((v) => v !== undefined)
    return items.length ? items : undefined
  }
  const out = {}
  for (const [key, v] of Object.entries(value)) {
    if (LEAVE.test(key)) continue
    const kept = slim(v, depth + 1)
    if (kept !== undefined) out[key] = kept
  }
  return Object.keys(out).length ? out : undefined
}

/** The system's own result, cut down to what an answer can be about. */
export function resultOf(body, max = 3000) {
  const last = Array.isArray(body?.steps) ? body.steps.at(-1) : null
  if (!last?.response || typeof last.response !== "object") return undefined
  const list = Object.values(last.response).find(Array.isArray)
  if (!list) {
    const one = slim(last.response)
    return one && JSON.stringify(one).length <= max ? one : undefined
  }
  const items = slim(list) ?? []
  while (items.length && JSON.stringify(items).length > max) items.pop()
  return { count: list.length, shown: items.length, items }
}

export function factsOf(body) {
  const kind = kindOf(body)
  const u = body?.understood
  const understood = u
    ? {
        ...(u.percentage != null ? { percentage: u.percentage } : {}),
        ...(u.audience ? { for: u.audience === "Members" ? "members" : "everyone" } : {}),
        ...(u.products?.length ? { on: u.products } : {}),
        ...(u.period?.starts_at && u.period?.ends_at ? { period: u.period.label, from: when(u.period.starts_at), until: when(u.period.ends_at) } : {}),
      }
    : null
  const result = kind === "done" ? resultOf(body) : undefined
  return {
    asked: clip(body?.request?.text, 500),
    asked_by: clip(body?.requester?.label, 80),
    kind,
    outcome: outcomeOf(body, kind),
    ...(understood && Object.keys(understood).length ? { understood } : {}),
    ...(result ? { result } : {}),
  }
}

// ---- What code holds ----------------------------------------------------------

function leaves(value, out = []) {
  if (value == null) return out
  if (typeof value === "object") for (const v of Object.values(value)) leaves(v, out)
  else out.push(String(value))
  return out
}

const numbersIn = (text) => new Set((String(text).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", "."))))
const COUNTED = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 }
const NAMED = {
  mon: "mon|monday", tue: "tue|tues|tuesday", wed: "wed|wednesday", thu: "thu|thur|thurs|thursday", fri: "fri|friday", sat: "sat|saturday", sun: "sun|sunday",
  jan: "jan|january", feb: "feb|february", mar: "mar|march", apr: "apr|april", may: "may", jun: "jun|june", jul: "jul|july", aug: "aug|august", sep: "sep|sept|september", oct: "oct|october", nov: "nov|november", dec: "dec|december",
}
// Capitalised, as a day or a month is written. "May" counts only next to a day number.
const DAY_OR_MONTH = /\b(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:days?)?\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b|\b\d{1,2} May\b|\bMay \d{1,2}\b/g
const CODE = /\b[A-Z0-9]{2,}(?:-[A-Z0-9]+)+\b/g
const QUOTED = /["“]([^"“”]{4,})["”]/g
const SAYS_DONE = /^\s*done\b|\b(?:is|are) now (?:active|live|running|in place)\b|\b(?:has|have) been (?:created|started|applied|carried out|set up|activated|changed)\b|\bI(?:'ve| have) (?:created|started|applied|set up|activated|changed)\b/i
const SAYS_NOT_DONE = /\b(?:not|never) (?:been )?(?:carried out|done|created|started)\b|\brefused\b/i

/**
 * The wording against the facts. Returns { ok: true } or { ok: false, why }.
 * Code cannot tell whether a sentence is true. It can tell whether a number, a day or a code was
 * given to the model or made up by it, and that is what it holds.
 */
export function checkWording(say, facts) {
  const text = String(say ?? "").trim()
  const no = (why) => ({ ok: false, why })
  if (!text) return no("no answer came back")
  if (text.length > 700) return no("longer than an answer needs to be")
  if (/https?:\/\/|\bwww\./i.test(text)) return no("a link")
  if (/@/.test(text)) return no("an address")
  if (/`|\*\*|^\s*#|\n\s*[-*] /m.test(text)) return no("markdown or a list")

  const given = leaves(facts).join(" \n ")
  const known = numbersIn(given)
  const number = [...numbersIn(text)].find((n) => !known.has(n))
  if (number !== undefined) return no(`a number that is not in the facts (${number})`)
  const counted = Object.keys(COUNTED).find((w) => new RegExp(`\\b${w}\\b`, "i").test(text) && !known.has(COUNTED[w]) && !new RegExp(`\\b${w}\\b`, "i").test(given))
  if (counted) return no(`a number in words that is not in the facts (${counted})`)
  for (const [name] of text.matchAll(DAY_OR_MONTH)) {
    const key = name.replace(/[\d ]/g, "").slice(0, 3).toLowerCase()
    if (!new RegExp(`\\b(?:${NAMED[key]})\\b`, "i").test(given)) return no(`a day or a month that is not in the facts (${name})`)
  }
  const code = (text.match(CODE) ?? []).find((c) => !given.includes(c))
  if (code) return no(`a code that is not in the facts (${code})`)
  const flat = given.replace(/\s+/g, " ")
  for (const [, quoted] of text.matchAll(QUOTED)) if (!flat.includes(quoted.replace(/\s+/g, " ").trim())) return no("quoted words that are not in the facts")

  if (facts.kind !== "done" && SAYS_DONE.test(text)) return no("it says something was done, and nothing was")
  if (facts.kind === "done" && SAYS_NOT_DONE.test(text)) return no("it says nothing was done, and it was")
  if (facts.kind === "waits" && !/confirm/i.test(text)) return no("it does not say that this waits for a confirmation")
  if (facts.kind === "questions" && !text.includes("?")) return no("it asks nothing, and something is missing")
  if (facts.kind === "refused" && text.includes("?")) return no("a refusal that asks a question")
  return { ok: true }
}

// ---- What the judge is asked ---------------------------------------------------

/** Typed questions about one worded answer. Throws when the judge cannot be reached. */
export async function judgeWording({ outcome, facts, answer }) {
  if (process.env.WORDING_JUDGE_FIXTURE) return { source: "fixture", answers: JSON.parse(readFileSync(process.env.WORDING_JUDGE_FIXTURE, "utf8")) }
  if (process.env.ATI_JUDGE !== "jev" || !process.env.JEV_URL) return { source: "no judge connected", answers: null }
  const lead = "`outcome` is what a service decided about a request, as a fixed sentence. `facts` are the values behind it. `answer` is how that outcome was worded for the one who asked."
  const response = await fetch(process.env.JEV_URL, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
    body: JSON.stringify({
      state: { outcome: clip(outcome, 700), facts: clip(facts, 3000), answer: clip(answer, 900) },
      questions: Object.fromEntries(Object.entries(CHECKS).map(([id, l]) => [id, { type: "noul", instructions: `${lead} ${l.q}`, criteria: { true: l.true, false: l.false } }])),
    }),
    signal: AbortSignal.timeout(15000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
  const source = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }
  const answers = {}
  for (const id of Object.keys(CHECKS)) {
    const v = source[id]
    const p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value
    if (typeof p === "number") answers[id] = p
  }
  return { source: "TypeSafe Jev, live", answers }
}

/**
 * What code makes of the judge's answers. Doubt is enough to hold a wording: the fixed sentence is
 * always there to send instead, so nothing is lost by being strict.
 */
export function weighWording(answers) {
  const seen = Object.fromEntries(Object.keys(CHECKS).map((id) => [id, typeof answers?.[id] === "number" ? answers[id] : null]))
  // An answer that is missing is not a clean answer.
  const missing = Object.keys(seen).find((id) => seen[id] == null)
  if (missing) return { ok: false, on: missing, answers: seen }
  const [top, p] = Object.entries(seen).sort((a, b) => b[1] - a[1])[0]
  return { ok: p <= LOW, on: p <= LOW ? null : top, answers: seen }
}

/** The values behind an outcome, as the model and the judge get them. */
const behindOf = (facts) => ({ kind: facts.kind, ...(facts.understood ? { understood: facts.understood } : {}), ...(facts.result ? { result: facts.result } : {}) })

/**
 * Both checks on one wording: code first, then the judge.
 * Returns { passed: true, judge } or { passed: false, why, judge? }.
 */
export async function checkAnswer(facts, say, { judge = judgeWording } = {}) {
  const exact = checkWording(say, facts)
  if (!exact.ok) return { passed: false, why: `code held it: ${exact.why}` }
  let judged
  try {
    judged = await judge({ outcome: facts.outcome, facts: JSON.stringify(behindOf(facts)), answer: say })
  } catch (error) {
    return { passed: false, why: `not checked: ${clip(error?.message ?? error, 80)}` }
  }
  if (!judged?.answers) return { passed: false, why: `not checked: ${judged?.source ?? "no judge"}` }
  const weighed = weighWording(judged.answers)
  const read = { source: judged.source, answers: weighed.answers }
  return weighed.ok ? { passed: true, judge: read } : { passed: false, why: `the judge held it: ${weighed.on.replace("_", " ")}`, judge: read }
}

// ---- One answer, worded ----------------------------------------------------------

async function askModel(user) {
  if (process.env.WORDING_FIXTURE) return readFileSync(process.env.WORDING_FIXTURE, "utf8")
  if (!process.env.AGENT_URL) throw new Error("no model connected")
  const response = await fetch(process.env.AGENT_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" },
    body: JSON.stringify({ tier: "talk", system: SYSTEM, user: JSON.stringify(user).slice(0, 12000), max_tokens: 400 }),
    signal: AbortSignal.timeout(20000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error === "limit" ? "today's model limit is reached" : json.error ?? `HTTP ${response.status}`)
  return json.text
}

function readSay(text) {
  const raw = String(text ?? "")
  const from = raw.indexOf("{")
  const to = raw.lastIndexOf("}")
  if (from < 0 || to <= from) throw new Error("the model did not answer in the agreed form")
  return clip(JSON.parse(raw.slice(from, to + 1)).say, 900)
}

/** Why an answer is not put to the model at all. Null when it can be worded. */
export function leftFixed(body) {
  if (!kindOf(body) || !outcomeOf(body)) return "there is no outcome to word"
  if (!clip(body?.request?.text, 1)) return "a typed request gets its typed answer"
  if (["tester", "agent"].includes(body.source)) return "a QA run or a client agent's round is not worded"
  if (body.gate?.mode === "on" && body.gate.would) return "the security gate decided, and its sentence is fixed"
  return null
}

/**
 * Words one answer and checks it.
 * Returns null when this is switched off, otherwise
 * { mode, kind, sent: "worded" | "fixed", passed, say?, why?, judge?, ms }.
 * `say` is sent only when `sent` is "worded". In watch mode it is what would have been said.
 */
export async function worded(body, { mode = wordingMode(), model = askModel, judge = judgeWording, clock = Date.now } = {}) {
  if (mode === "off") return null
  const kind = kindOf(body)
  const skip = leftFixed(body)
  if (skip) return { mode, kind, sent: "fixed", passed: false, skipped: true, why: skip, ms: 0 }
  const started = clock()
  const fixed = (why, more = {}) => ({ mode, kind, sent: "fixed", passed: false, why, ...more, ms: clock() - started })
  const facts = factsOf(body)

  let say
  try {
    say = readSay(await model({ asked: facts.asked, asked_by: facts.asked_by, outcome: facts.outcome, facts: behindOf(facts) }))
  } catch (error) {
    return fixed(`no wording: ${clip(error?.message ?? error, 80)}`)
  }
  const checked = await checkAnswer(facts, say, { judge })
  if (!checked.passed) return fixed(checked.why, { say, ...(checked.judge ? { judge: checked.judge } : {}) })
  return { mode, kind, sent: mode === "on" ? "worded" : "fixed", passed: true, say, judge: checked.judge, ms: clock() - started }
}

// ---- The record ---------------------------------------------------------------------

/** One line per answer that was looked at. It holds the answer's words, never the request or who asked. */
export function recordWording(file, id, w, now = new Date()) {
  if (!w || w.skipped) return
  try {
    appendFileSync(file, JSON.stringify({ at: now.toISOString(), id, mode: w.mode, kind: w.kind, sent: w.sent, passed: w.passed, ...(w.why ? { why: w.why } : {}), ...(w.say ? { say: w.say } : {}), ms: w.ms }) + "\n")
  } catch { /* a record that cannot be written must not stop an answer */ }
}

/** For the team: how the wording does. Reasons are counted by their first words, so they group. */
export function wordingSummary(file, mode = wordingMode(), last = 500) {
  const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).slice(-last).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
  const held = {}
  for (const l of lines) if (!l.passed) { const why = String(l.why ?? "").replace(/\s*\(.*$/, "").slice(0, 80); held[why] = (held[why] ?? 0) + 1 }
  const times = lines.filter((l) => l.passed).map((l) => l.ms).sort((a, b) => a - b)
  return {
    mode,
    looked: lines.length,
    passed: lines.filter((l) => l.passed).length,
    sent_worded: lines.filter((l) => l.sent === "worded").length,
    held: Object.entries(held).map(([why, times]) => ({ why, times })).sort((a, b) => b.times - a.times),
    median_ms: times.length ? times[Math.floor(times.length / 2)] : null,
    recent: lines.slice(-10).reverse().map(({ at, kind, sent, passed, why, say }) => ({ at, kind, sent, passed, ...(why ? { why } : {}), ...(say ? { say } : {}) })),
  }
}
