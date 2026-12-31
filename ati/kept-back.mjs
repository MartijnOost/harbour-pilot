/**
 * Checks and examples that show a way past a rule (30 Dec 2026).
 *
 * The QA agent's report is open to anyone. While the shop does what one of these says it must refuse (`past`), the
 * report says that there is such a check and not which: a name that says nothing and two fixed sentences, as for the
 * tests the QA agent makes itself (general-questions.mjs, proposed-tests.mjs). Its words are on the page with the
 * tests for people who are signed in, and on the team's ticket. A check that fails without an opening keeps its words.
 * The limit is the same too: the checks are in this public repository, so somebody who compares can work it out.
 *
 * The names are kept in the QA agent's own file next to its proposed tests, so an answer on one holds over the runs.
 */
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { keptFile, readKept } from "./proposed-tests.mjs"
import { NOT_CHECKED } from "./room.mjs"

export const BROKEN = "A check on one of the rules, which the shop does not pass. What it checks shows only to people who are signed in, until the shop passes it."
export const BROKEN_SEEN = "The shop did what this check says it must refuse. What that was is on the page with the tests, for people who are signed in."

/** The checks as the report shows them, and the words it keeps back, by the name in the report. */
export function keepBack(results, { file = keptFile(), now }) {
  let state = null
  try { state = readKept(file) } catch { /* the names are new then, and the file stays as it is */ }
  const list = { ...(state?.kept_back ?? {}) }, words = {}
  const checks = results.map((found) => {
    const had = list[found.id]
    // It was open and could not be tried now (room.mjs): nothing says it is mended, so it stays as it was.
    const r = had?.open && found.status === NOT_CHECKED ? { ...found, status: "fail", past: true, title: had.title, evidence: had.evidence } : found
    if (r.status !== "fail" || !r.past) {
      if (had?.open) list[r.id] = { hidden: had.hidden, open: false }
      return r
    }
    const hidden = had?.hidden ?? `finding-${randomBytes(5).toString("hex")}`
    const since = had?.open ? had.since : r.first_failed ?? now
    list[r.id] = { hidden, open: true, since, kind: r.kind, owner: r.owner, title: r.title, evidence: r.evidence }
    words[hidden] = { title: r.title, evidence: r.evidence }
    return { id: hidden, kind: r.kind, owner: r.owner, title: BROKEN, status: "fail", evidence: BROKEN_SEEN, withheld: true, first_failed: since, last_run: r.last_run }
  })
  if (state && JSON.stringify(list) !== JSON.stringify(state.kept_back)) {
    const raw = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : state
    writeFileSync(file, JSON.stringify({ ...raw, kept_back: list }, null, 1))
  }
  return { checks, words }
}

/** The report with those checks under their own names again. Only for a page that takes a sign-in. */
export function withWords(health, file = keptFile()) {
  if (!Array.isArray(health?.checks)) return health
  let list = {}
  try { list = readKept(file).kept_back } catch { return health }
  const own = new Map(Object.entries(list).filter(([, k]) => k.open).map(([id, k]) => [k.hidden, { id, title: k.title, evidence: k.evidence }]))
  return { ...health, checks: health.checks.map((c) => (c.withheld && own.has(c.id) ? { ...c, ...own.get(c.id) } : c)) }
}
