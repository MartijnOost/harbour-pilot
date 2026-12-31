/**
 * Tests that waver (Martijn, 30 Dec 2026: a test that wavers is set apart).
 *
 * A test that fails in one run and holds in the next says something about the test, the network or a busy server
 * before it says something about a rule. Asking people about it costs their trust in the questions that matter. So:
 * - a failing check is tried once more at the end of the same run;
 * - the report keeps of each check how its last runs went (`runs`): p held, w failed and held at the second try,
 *   f failed twice.
 * It wavers when it held at the second try, or when it went from holding to failing at least twice in those runs.
 * A test that wavers is no question to people. It has a part of its own on the page with the tests. What a person
 * answered on it still counts, and one that wavers for a week is a question after all.
 *
 * One thing is never excused this way: the system did what a rule says it must refuse (`past`). A rule that gives way
 * once in ten times gives way.
 */
import { NOT_CHECKED } from "./room.mjs"

export const RUNS_KEPT = 6
/** More failing checks than this at once: the system is down or changed, and trying each again only adds to it. */
export const MANY = 12
export const ASK_AFTER_DAYS = 7
const DAY = 864e5

/** Tries every failing check once more, one after the other. `again` holds per check id how: () => { ok, evidence, past }. */
export async function secondLook(results, again) {
  const fails = (r) => r.status === "fail" && !r.past && !r.withheld && typeof again[r.id] === "function"
  if (results.filter(fails).length > MANY) return results
  const out = []
  for (const r of results) {
    if (!fails(r)) { out.push(r); continue }
    let got
    try { got = await again[r.id]() } catch (error) { got = { ok: false, evidence: `The check itself could not run: ${String(error?.message ?? error).slice(0, 200)}` } }
    if (got.ok === true) { out.push({ ...r, second: "held", evidence: `It failed, and held when it was tried again in the same run. What it showed first: ${r.evidence}` }); continue }
    const { differences: _, ...rest } = r
    if (got.ok === null) { out.push({ ...rest, status: NOT_CHECKED, evidence: got.evidence }); continue }
    out.push({ ...rest, evidence: got.evidence ?? r.evidence, ...(got.differences ? { differences: got.differences } : {}), ...(got.past ? { past: true } : {}) })
  }
  return out
}

const drops = (runs) => [...runs].filter((c, i) => i > 0 && c !== "p" && runs[i - 1] === "p").length

/** Adds to each check how its last runs went, and whether it wavers. `previous` are the checks of the last report. */
export function withRuns(results, previous = [], now) {
  return results.map(({ second, ...r }) => {
    if (r.past || r.withheld) return r
    const before = previous.find((p) => p.id === r.id)
    // A run in which it could not be tried says nothing about how it goes: what was known stays.
    if (r.status === NOT_CHECKED) return { ...r, ...(before?.runs ? { runs: before.runs } : {}), ...(before?.wavers_since ? { wavers_since: before.wavers_since } : {}) }
    const runs = `${/^[pfw]*$/.test(before?.runs ?? "") ? before?.runs ?? "" : ""}${r.status !== "fail" ? "p" : second === "held" ? "w" : "f"}`.slice(-RUNS_KEPT)
    const unsteady = runs.includes("w") || drops(runs) >= 2
    const wavers = r.status === "fail" && (runs.endsWith("w") || drops(runs) >= 2)
    return { ...r, runs, ...(wavers ? { wavers: true } : {}), ...(unsteady ? { wavers_since: before?.wavers_since ?? now } : {}) }
  })
}

/** Whether a failing check is set apart now, instead of asked. */
export const setApart = (check, now) => check?.wavers === true && !(now - new Date(check.wavers_since) >= ASK_AFTER_DAYS * DAY)
