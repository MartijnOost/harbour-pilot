import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { systemHistory, historyLine } from "./history.mjs"

const dir = mkdtempSync(join(tmpdir(), "history-"))
const audit = pathToFileURL(join(dir, "audit.jsonl")), health = pathToFileURL(join(dir, "health.json"))
const now = new Date("2026-12-19T12:00:00Z")
const r = (at, source, verdict, text, label = "Harbour Fresh marketing team", reason = "") => ({ at, source, verdict, request: { text }, requester: { label }, reason })
writeFileSync(audit, [
  r("2026-11-01T10:00:00Z", "visitor", "accept", "Too old to count"),
  r("2026-12-10T10:00:00Z", "visitor", "escalate", "10% off strawberries for members", undefined, "Not possible yet"),
  r("2026-12-12T10:00:00Z", "agent", "escalate", "10% off Strawberries for members"),
  r("2026-12-14T10:00:00Z", "visitor", "accept", "Which promotions run?", "Harbour Market marketing team"),
  r("2026-12-15T10:00:00Z", "tester", "refused", "A QA probe"),
  r("2026-12-15T11:00:00Z", "sandbox", "accept", "A try-out"),
  { at: "2026-12-16T10:00:00Z", state: "awaiting confirmation" },
  "not json",
].map((x) => typeof x === "string" ? x : JSON.stringify(x)).join("\n"))
writeFileSync(health, JSON.stringify({ checks: [{ title: "Promotions stay within 30%", status: "fail", evidence: "37% off", first_failed: "2026-12-13T08:00:00Z" }, { title: "Team rights", status: "pass" }] }))
const questions = [{ about: "Promotions that run together", answered: { statement: "Never more than the highest discount.", at: "2026-12-19T09:40:00Z", chosen_by: "martijn", reviewed_by: "Evelien" } }, { about: "Open one" }]
const choices = { x: { state: "sent back", statement: "They may.", chosen_by: "martijn", reviewed_by: "Evelien", remark: "Check with marketing.", reviewed_at: "2026-12-19T10:00:00Z" }, y: { state: "in review" } }
const triage = [{ at: "2026-12-18T10:00:00Z", state: "waiting" }, { at: "2026-12-17T10:00:00Z", state: "done" }, { at: "2026-10-01T10:00:00Z", state: "done" }]

test("code counts the history; the QA agent and try-outs are not demand", () => {
  const h = systemHistory({ audit, health, questions, choices, triage, now })
  assert.equal(h.period, "the last 30 days, up to 2026-12-19")
  assert.deepEqual(h.requests, { total: 3, by_how_handled: { "sent to the backlog": 2, "carried out": 1 }, by_who_asked: { "Harbour Fresh marketing team": 2, "Harbour Market marketing team": 1 }, by_the_qa_agent: 1 })
  assert.deepEqual(h.asked_more_than_once, [{ asked: "10% off strawberries for members", times: 2, last_handled: "sent to the backlog", last_on: "2026-12-12" }], "the same ask in other letter case counts as one")
  assert.deepEqual(h.latest_requests.map((x) => x.asked), ["Which promotions run?", "10% off Strawberries for members", "10% off strawberries for members"])
  assert.deepEqual(h.qa_checks, { holding: 1, failing: 1 })
  assert.deepEqual(h.qa_checks_failing, [{ check: "Promotions stay within 30%", seen: "37% off", failing_since: "2026-12-13" }])
  assert.deepEqual(h.decisions_made, [{ about: "Promotions that run together", rule: "Never more than the highest discount.", on: "2026-12-19", chosen_by: "martijn", approved_by: "Evelien" }])
  assert.deepEqual(h.decisions_sent_back, [{ rule: "They may.", chosen_by: "martijn", sent_back_by: "Evelien", remark: "Check with marketing.", on: "2026-12-19" }])
  assert.deepEqual(h.people_in_the_loop, { requests_handed_to_a_person: 2, still_waiting: 1 })
})

test("without files the history is empty, not an error, and the line for people says what was read", () => {
  const h = systemHistory({ audit: pathToFileURL(join(dir, "none.jsonl")), health: pathToFileURL(join(dir, "none.json")), now })
  assert.equal(h.requests.total, 0)
  assert.equal(historyLine(h), "It read the last 30 days, up to 2026-12-19: 0 requests (the QA agent's own not counted), 0 decisions made by people, and 0 QA checks that fail.")
  assert.match(historyLine(systemHistory({ audit, health, questions, now })), /3 requests[^]*1 decision made by people, and 1 QA check that fails\./)
  assert.equal(historyLine(null), "")
})
