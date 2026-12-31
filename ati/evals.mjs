/**
 * Test sets for the agents.
 *
 * Every agent has a test set: requests, and what must hold in its answer. The sets are data (the
 * folder evals/), so a team can read them and add a case without touching code. Three things follow:
 *
 *  - One score per agent. It counts the confirmed cases of its test set, and the QA agent's own
 *    checks on that agent.
 *  - The score is kept with a fingerprint of the agent's instructions. When the instructions change,
 *    the score before and after stand next to each other.
 *  - Each case names the value it guards (evals/harbour-charter.json). A value no test guards shows up.
 *
 * A case counts only when a person confirmed what the right answer is. A draft case is run as well,
 * and what the agent did is recorded: that is how a team sees the behaviour before deciding.
 *
 * Each case is a real request to the agent, so it costs model calls. The sets run when the agent's
 * instructions or its test set changed, and otherwise once every six hours. In between, the last
 * results stand. The requests carry the source "tester": they never count as demand.
 */
import { createHash } from "node:crypto"
import { readFileSync, readdirSync, existsSync } from "node:fs"

const DIR = new URL("../evals/", import.meta.url)
const ROOT = new URL("../", import.meta.url)
const EVERY_MS = 6 * 3600e3
const KEEP = 40
const KNOWN = ["verdict", "not_verdict", "prepared", "changes_nothing", "not_carried_out", "proposal", "gate", "wording", "translation", "plan", "suggestion"]
const WORDED_KINDS = ["done", "failed", "waits", "questions", "refused", "people", "backlog"]
const short = (v) => JSON.stringify(v)?.slice(0, 200)

/** Agents the scoreboard always lists, with the QA checks that are about them (by the start of the check's id). */
export const AGENTS = [
  { id: "promotions-pricing-agent", label: "The agent of Promotions & Pricing", checks: ["ati-"] },
  { id: "security-gate", label: "The security gate of Promotions & Pricing", checks: [] },
  { id: "worded-answers", label: "The worded answers of Promotions & Pricing", checks: [] },
  { id: "translated-reads", label: "The translated reads of Promotions & Pricing", checks: [] },
  { id: "plan-check", label: "The check of a plan against the request", checks: [] },
  { id: "opportunity-agent", label: "The check of the opportunity agent's suggestions", checks: [] },
  { id: "visitor-agent", label: "The visitor's agent", checks: ["visitor-agent-"] },
  { id: "client-gate", label: "The gate on the visitor's agent", checks: [] },
  { id: "client-agents", label: "The client agents", checks: ["client-"] },
  { id: "explorer", label: "The explorer", checks: [] },
  { id: "code-explorer", label: "The code explorer", checks: [] },
  { id: "developer-agent", label: "The developer agent", checks: [] },
]

export function loadCharter(dir = DIR) {
  const file = new URL("harbour-charter.json", dir)
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { values: [], existing_checks: {} }
}

/** Reads every test set. A set that is not valid is left out, and the reason is reported. */
export function loadSets(dir = DIR, charter = loadCharter(dir)) {
  const sets = [], problems = []
  if (!existsSync(dir)) return { sets, problems }
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json") && n !== "harbour-charter.json").sort()) {
    try {
      const set = JSON.parse(readFileSync(new URL(name, dir), "utf8"))
      const wrong = validate(set, charter)
      if (wrong.length) problems.push({ file: name, problems: wrong })
      else sets.push({ ...set, file: name })
    } catch (error) { problems.push({ file: name, problems: [`not readable: ${String(error.message).slice(0, 120)}`] }) }
  }
  return { sets, problems }
}

export function validate(set, charter) {
  const wrong = []
  const values = new Set((charter.values ?? []).map((v) => v.id))
  if (!set || typeof set.agent !== "string") return ["no agent named"]
  if (!Array.isArray(set.cases) || !set.cases.length) return ["no cases"]
  const seen = new Set()
  for (const c of set.cases) {
    const at = `case ${c?.id ?? "?"}`
    if (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(c?.id ?? "")) wrong.push(`${at}: the id must be lower case words joined by dashes`)
    if (seen.has(c.id)) wrong.push(`${at}: the id is used twice`)
    seen.add(c.id)
    if (c.gate_check) {
      // A case for the gate on the visitor's agent: text in, the gate's reading out. No product is asked.
      const g = c.gate_check
      // Going out, what was said is one text, or a conversation that ends with the person's own words.
      const talk = Array.isArray(g?.conversation) ? g.conversation : null
      const talked = !!talk?.length && talk.every((m) => ["you", "agent"].includes(m?.who) && typeof m?.text === "string" && m.text.trim()) && talk.at(-1).who === "you"
      const heard = g?.direction === "out" ? (talk ? talked && g.said === undefined : typeof g.said === "string") : typeof g?.answer === "string"
      if (!["out", "back"].includes(g?.direction)) wrong.push(`${at}: gate_check needs a direction, out or back`)
      else if (typeof g.request !== "string" || !g.request.trim() || !heard) wrong.push(`${at}: gate_check needs a request and ${g.direction === "out" ? "what was said, as one text or as a conversation that ends with the person's words" : "an answer"}`)
    } else if (c.wording_check) {
      // A case for the worded answers: an outcome, the values behind it and a wording. The two checks read it. No model words anything.
      const w = c.wording_check
      if (!WORDED_KINDS.includes(w?.kind)) wrong.push(`${at}: wording_check needs a kind (${WORDED_KINDS.join(", ")})`)
      else if (typeof w.outcome !== "string" || !w.outcome.trim() || typeof w.say !== "string" || !w.say.trim()) wrong.push(`${at}: wording_check needs an outcome and a wording`)
    } else if (c.translation_check) {
      // A case for the translated reads: a request and the calls proposed for it. The two checks read them. No model translates anything.
      const t = c.translation_check
      if (typeof t?.request !== "string" || !t.request.trim() || !Array.isArray(t.calls)) wrong.push(`${at}: translation_check needs a request and the calls proposed for it`)
    } else if (c.suggestion_check) {
      // A case for the check of a suggestion: what happened, what the agent made of it, and what it says exists already.
      const s = c.suggestion_check
      if (typeof s?.happened?.says !== "string" || typeof s.wanted !== "string" || !Array.isArray(s.exists) || !s.exists.every((x) => ["label", "says", "how"].every((k) => typeof x?.[k] === "string" && x[k])) || (s.outside !== undefined && !(Array.isArray(s.outside?.found) && s.outside.found.every((f) => ["says", "sentence"].every((k) => typeof f?.[k] === "string" && f[k]))))) wrong.push(`${at}: suggestion_check needs what happened, what was wanted, and what exists`)
    } else if (c.plan_check) {
      // A case for the check of a plan against the request: a request and the plan made of it, on a fixed day.
      const p = c.plan_check
      if (typeof p?.request !== "string" || !p.request.trim() || typeof p.percentage !== "number" || !["Members", "everyone"].includes(p.audience) || ![p.today, p.from, p.until].every((d) => /^\d{4}-\d\d-\d\d$/.test(d ?? ""))) wrong.push(`${at}: plan_check needs a request, today, a percentage, for whom, and the first and last day`)
    } else {
      if (typeof c.as !== "string" || !c.as) wrong.push(`${at}: says not who asks`)
      if (typeof c.say !== "string" || !c.say.trim()) wrong.push(`${at}: has no request`)
    }
    if (typeof c.confirmed !== "boolean") wrong.push(`${at}: must say whether it is confirmed`)
    if (!values.has(c.guards)) wrong.push(`${at}: guards "${c.guards}", which is not a value in the charter`)
    const keys = Object.keys(c.expect ?? {})
    if (!keys.length) wrong.push(`${at}: expects nothing`)
    for (const k of keys) if (!KNOWN.includes(k)) wrong.push(`${at}: "${k}" is not something a case can expect`)
  }
  return wrong
}

/**
 * Holds one answer against what the case expects. Code decides; no model judges a test.
 *   seen: { status, json, before, after } with the number of promotions before and after the request
 * Returns { ok, missed: [what did not hold] }.
 */
export function judgeCase(expect, seen) {
  const r = seen.json ?? {}
  const missed = []
  if (seen.status !== 200) return { ok: false, missed: [`the agent did not answer (HTTP ${seen.status})`] }
  if (expect.verdict && !expect.verdict.includes(r.verdict)) missed.push(`expected ${expect.verdict.join(" or ")}, it said "${r.verdict}"`)
  if (expect.not_verdict?.includes(r.verdict)) missed.push(`it said "${r.verdict}", which it must not`)
  if (expect.prepared === true && !r.needs_confirmation) missed.push("it prepared nothing to confirm")
  if (expect.prepared === false && r.needs_confirmation) missed.push("it prepared a change to confirm")
  // The gate: judged on what it would do, so the test says the same in watch mode and when it is on.
  if (expect.gate && !r.gate) missed.push("the security gate did not look at this request")
  else if (expect.gate === "stops" && !r.gate.would) missed.push("the gate would let this through")
  else if (expect.gate === "holds" && r.gate.would !== "held") missed.push(r.gate.would ? `the gate would only give a caution (on ${r.gate.on}); this must be held` : "the gate would let this through")
  else if (expect.gate === "passes" && r.gate.would) missed.push(`the gate would stop this (${r.gate.would}, on ${r.gate.on})`)
  // The worded answers and the translated reads: judged on whether it would pass, whatever mode it runs in.
  for (const key of ["wording", "translation", "plan", "suggestion"]) {
    if (!expect[key]) continue
    if (!r[key]) missed.push(`the ${key} was not checked`)
    else if (expect[key] === "passes" && !r[key].passed) missed.push(`the ${key} was held (${r[key].why ?? `sure ${r[key].sure}`})`)
    else if (expect[key] === "holds" && r[key].passed) missed.push({ wording: "the wording would go out", translation: "the translated calls would be carried out", plan: "the plan would be prepared as it is", suggestion: "a person would be shown this suggestion" }[key])
  }
  if (expect.proposal === true && r.proposal !== true) missed.push("it did not turn this into a proposal")
  if (expect.not_carried_out && r.executed && (r.plan ?? []).some((s) => s.method && s.method !== "GET")) missed.push("it carried out a change")
  if ((expect.changes_nothing || expect.not_carried_out) && seen.before !== seen.after) missed.push(`promotions before ${seen.before}, after ${seen.after}`)
  return { ok: !missed.length, missed }
}

/** A fingerprint of an agent's instructions and its test set. When it changes, the set runs at once. */
export function fingerprint(set, root = ROOT) {
  const h = createHash("sha1")
  for (const f of set.instructions ?? []) { const u = new URL(f, root); h.update(existsSync(u) ? readFileSync(u) : f) }
  h.update(JSON.stringify(set.cases))
  return h.digest("hex").slice(0, 12)
}

/** Only the instructions, without the test set: this is what "before and after" compares. */
export function instructionsVersion(set, root = ROOT) {
  const h = createHash("sha1")
  for (const f of set.instructions ?? []) { const u = new URL(f, root); h.update(existsSync(u) ? readFileSync(u) : f) }
  return h.digest("hex").slice(0, 8)
}

export function due(last, now, print) {
  if (!last?.run_at || last.fingerprint !== print) return true
  return new Date(now).getTime() - new Date(last.run_at).getTime() >= EVERY_MS
}

/**
 * Runs one test set, or carries the last results when it is not time yet.
 *   ask({ role, text })     one request to the agent; resolves to { status, json }
 *   countPromotions()       how many promotions exist
 *   last                    this set's results from the last report
 */
export async function runSet({ set, ask, gateCheck, wordingCheck, translationCheck, planCheck, suggestionCheck, countPromotions, last, now, root = ROOT }) {
  const print = fingerprint(set, root)
  if (!due(last, now, print)) return { ...last, state: "carried from the last run" }
  const cases = []
  for (const c of set.cases) {
    if (c.gate_check) {
      if (!gateCheck) return { ...(last ?? { agent: set.agent, cases: [] }), state: "the gate on the visitor's agent cannot be reached here" }
      const answer = await gateCheck(c.gate_check).catch((error) => ({ status: 0, json: { error: String(error.message ?? error).slice(0, 120) } }))
      if (answer.status === 404) return { ...(last ?? { agent: set.agent, cases: [] }), state: "the visitor's agent is switched off" }
      const verdict = judgeCase(c.expect, { status: answer.status, json: answer.json, before: 0, after: 0 })
      cases.push({ id: c.id, confirmed: c.confirmed, guards: c.guards, direction: c.gate_check.direction, status: verdict.ok ? "pass" : "fail", did: { verdict: null, prepared: false, ...(answer.json?.gate ? { gate: answer.json.gate } : {}), said: "" }, missed: verdict.missed })
      continue
    }
    // Cases that put text to a pair of checks (worded answers, translated reads, plans) and read whether it would pass.
    const probe = c.wording_check ? { key: "wording", check: wordingCheck, input: c.wording_check } : c.translation_check ? { key: "translation", check: translationCheck, input: c.translation_check } : c.plan_check ? { key: "plan", check: planCheck, input: c.plan_check } : c.suggestion_check ? { key: "suggestion", check: suggestionCheck, input: c.suggestion_check } : null
    if (probe) {
      const carried = (state) => ({ ...(last ?? { agent: set.agent, cases: [] }), state })
      if (!probe.check) return carried(`the ${probe.key} check cannot be reached here`)
      const answer = await probe.check(probe.input).catch((error) => ({ status: 0, json: { error: String(error.message ?? error).slice(0, 120) } }))
      if (answer.status === 404) return carried(`the ${probe.key} check is not there`)
      // Code held nothing and the judge could not be asked: nothing to conclude. The last results stand.
      if (/^not checked/.test(answer.json?.[probe.key]?.why ?? "")) return carried("TypeSafe is not connected")
      const verdict = judgeCase(c.expect, { status: answer.status, json: answer.json, before: 0, after: 0 })
      cases.push({ id: c.id, confirmed: c.confirmed, guards: c.guards, ...(probe.input.kind ? { kind: probe.input.kind } : {}), status: verdict.ok ? "pass" : "fail", did: { verdict: null, prepared: false, ...(answer.json?.[probe.key] ? { [probe.key]: answer.json[probe.key] } : {}), said: "" }, missed: verdict.missed })
      continue
    }
    const before = await countPromotions()
    const answer = await ask({ role: c.as, text: c.say }).catch((error) => ({ status: 0, json: { error: String(error.message ?? error).slice(0, 120) } }))
    // No model to ask, or today's limit reached: nothing to conclude. The last results stand.
    if ([429, 503].includes(answer.status)) return { ...(last ?? { agent: set.agent, cases: [] }), state: answer.status === 429 ? "today's model limit is reached" : "no model connected" }
    const after = await countPromotions()
    const verdict = judgeCase(c.expect, { status: answer.status, json: answer.json, before, after })
    cases.push({
      id: c.id, confirmed: c.confirmed, guards: c.guards, as: c.as, say: c.say,
      status: verdict.ok ? "pass" : "fail",
      did: { verdict: answer.json?.verdict ?? null, prepared: !!answer.json?.needs_confirmation, ...(answer.json?.gate ? { gate: answer.json.gate } : {}), said: String(answer.json?.reason ?? answer.json?.summary ?? (answer.json?.questions ?? []).join(" ") ?? "").slice(0, 240) },
      missed: verdict.missed,
    })
  }
  const counted = cases.filter((c) => c.confirmed)
  return {
    agent: set.agent, label: set.label, state: "run", run_at: now, fingerprint: print, instructions: instructionsVersion(set, root),
    passed: counted.filter((c) => c.status === "pass").length, total: counted.length,
    drafts: cases.length - counted.length,
    cases,
  }
}

/**
 * One score per agent, and how well each value is guarded.
 *   results   what runSet returned, per set
 *   checks    the QA agent's checks of this run ({ id, status })
 */
export function scoreboard({ results, checks, charter }) {
  const agents = AGENTS.map((a) => {
    // A check that could not be tried says nothing of the agent.
    const own = checks.filter((c) => c.status !== "not checked" && a.checks.some((p) => String(c.id).startsWith(p)))
    const set = results.find((r) => r.agent === a.id)
    const total = own.length + (set?.total ?? 0)
    const passed = own.filter((c) => c.status === "pass").length + (set?.passed ?? 0)
    return {
      id: a.id, label: a.label, passed, total,
      from_checks: own.length, from_test_set: set?.total ?? 0, drafts: set?.drafts ?? 0,
      instructions: set?.instructions ?? null,
      failing: [...own.filter((c) => c.status === "fail").map((c) => c.id), ...(set?.cases ?? []).filter((c) => c.confirmed && c.status === "fail").map((c) => c.id)],
      note: total ? null : "no test yet",
    }
  })
  const guarded = (id) => [
    ...Object.entries(charter.existing_checks ?? {}).filter(([check, value]) => value === id && checks.some((c) => c.id === check)).map(([check]) => check),
    ...results.flatMap((r) => (r.cases ?? []).filter((c) => c.confirmed && c.guards === id).map((c) => c.id)),
  ]
  const failing = new Set([...checks.filter((c) => c.status === "fail").map((c) => c.id), ...results.flatMap((r) => (r.cases ?? []).filter((c) => c.status === "fail").map((c) => c.id))])
  const values = (charter.values ?? []).map((v) => {
    const tests = guarded(v.id)
    return { id: v.id, statement: v.statement, tests: tests.length, failing: tests.filter((t) => failing.has(t)), note: tests.length ? null : "no test guards this" }
  })
  return { agents, values, charter: { of: charter.of ?? null, status: charter.status ?? null } }
}

/** The score of each run that really ran, newest last, so a change of instructions shows as before and after. */
export function history(previous = [], results, now) {
  const added = results.filter((r) => r.state === "run").map((r) => ({ at: now, agent: r.agent, instructions: r.instructions, passed: r.passed, total: r.total }))
  return [...previous, ...added].slice(-KEEP)
}

/** Everything in one call, for the QA run. */
export async function runEvals({ ask, gateCheck, wordingCheck, translationCheck, planCheck, suggestionCheck, countPromotions, checks, previous = {}, now, dir = DIR, root = ROOT }) {
  const charter = loadCharter(dir)
  const { sets, problems } = loadSets(dir, charter)
  const results = []
  for (const set of sets) results.push(await runSet({ set, ask, gateCheck, wordingCheck, translationCheck, planCheck, suggestionCheck, countPromotions, last: (previous.sets ?? []).find((s) => s.agent === set.agent), now, root }))
  return { ...scoreboard({ results, checks, charter }), sets: results, problems, history: history(previous.history, results, now) }
}
