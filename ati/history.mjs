/**
 * The history of the system, as the rules agent reads it.
 *
 * Code reads and counts; the agent gets the result. So every number it can use is one code counted:
 * how many requests came in, how they were handled, which asks came back, which QA checks fail, and
 * which decisions people made. The QA agent's own requests and try-outs in the sandbox are not demand
 * and are counted apart.
 */
import { readFileSync, existsSync } from "node:fs"

const DAY = 864e5
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const VERDICTS = { accept: "carried out", questions: "sent back with questions", people: "sent to a person", escalate: "sent to the backlog", refused: "refused" }
const lines = (url) => { try { return existsSync(url) ? readFileSync(url, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : [] } catch { return [] } }
const read = (url, fallback) => { try { return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : fallback } catch { return fallback } }
const asked = (r) => clip(r.request?.text ?? (r.request?.agent ? [r.request.agent.intent, r.request.agent.statement].filter(Boolean).join(": ") : ""), 160)
const count = (list, key) => list.reduce((all, x) => { const k = key(x); if (k) all[k] = (all[k] ?? 0) + 1; return all }, {})

/**
 * `audit` and `health` are file URLs; `questions` the questions with their answers; `choices` the desk's choices;
 * `triage` the items people handled. Resolves to a compact object, or one with only `period` when nothing is known.
 */
export function systemHistory({ audit, health, questions = [], choices = {}, triage = [], now = new Date(), days = 30 } = {}) {
  const since = now - days * DAY
  const all = lines(audit).filter((r) => r.verdict && new Date(r.at) >= since)
  const demand = all.filter((r) => !["tester", "sandbox"].includes(r.source) && !r.visit)
  const byAsk = new Map()
  for (const r of demand) {
    const a = asked(r).toLowerCase()
    if (!a) continue
    const had = byAsk.get(a) ?? { asked: asked(r), times: 0 }
    byAsk.set(a, { ...had, times: had.times + 1, last_handled: VERDICTS[r.verdict] ?? r.verdict, last_on: r.at.slice(0, 10) })
  }
  const checks = read(health, { checks: [] }).checks ?? []
  const made = [
    ...questions.filter((q) => q?.answered).map((q) => ({ about: clip(q.about, 80), rule: clip(q.answered.statement, 300), on: String(q.answered.at ?? "").slice(0, 10), ...(q.answered.chosen_by ? { chosen_by: q.answered.chosen_by, approved_by: q.answered.reviewed_by } : {}) })),
  ]
  const sentBack = Object.values(choices).filter((c) => c?.state === "sent back").map((c) => ({ rule: clip(c.statement, 200), chosen_by: c.chosen_by, sent_back_by: c.reviewed_by, remark: clip(c.remark, 200), on: String(c.reviewed_at ?? "").slice(0, 10) }))
  const handled = triage.filter((t) => new Date(t.at) >= since)
  return {
    period: `the last ${days} days, up to ${now.toISOString().slice(0, 10)}`,
    requests: {
      total: demand.length,
      by_how_handled: Object.fromEntries(Object.entries(count(demand, (r) => VERDICTS[r.verdict] ?? r.verdict))),
      by_who_asked: count(demand, (r) => clip(r.requester?.label, 60)),
      by_the_qa_agent: all.filter((r) => r.source === "tester").length,
    },
    asked_more_than_once: [...byAsk.values()].filter((a) => a.times > 1).sort((a, b) => b.times - a.times).slice(0, 10),
    latest_requests: demand.slice(-15).reverse().map((r) => ({ on: r.at.slice(0, 10), who: clip(r.requester?.label, 60), asked: asked(r), handled: VERDICTS[r.verdict] ?? r.verdict, why: clip(r.reason, 160) || undefined })),
    qa_checks_failing: checks.filter((c) => c.status === "fail").slice(0, 10).map((c) => ({ check: clip(c.title, 120), seen: clip(c.evidence, 200), failing_since: String(c.first_failed ?? "").slice(0, 10) })),
    qa_checks: { holding: checks.filter((c) => c.status === "pass").length, failing: checks.filter((c) => c.status === "fail").length, ...(checks.some((c) => c.status === "not checked") ? { could_not_be_tried: checks.filter((c) => c.status === "not checked").length } : {}) },
    decisions_made: made.slice(-12),
    decisions_sent_back: sentBack.slice(-6),
    people_in_the_loop: { requests_handed_to_a_person: handled.length, still_waiting: handled.filter((t) => t.state === "waiting").length },
  }
}

/** One line for people: what the rules agent read. Written by code. */
export function historyLine(h) {
  if (!h?.requests) return ""
  const n = (x, one, more) => `${x} ${x === 1 ? one : more}`
  return `It read ${h.period}: ${n(h.requests.total, "request", "requests")} (the QA agent's own not counted), ${n(h.decisions_made.length, "decision", "decisions")} made by people, and ${n(h.qa_checks.failing, "QA check that fails", "QA checks that fail")}.`
}
