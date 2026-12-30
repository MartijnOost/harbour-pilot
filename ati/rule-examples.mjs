/**
 * The examples of a rule, tried on the shop.
 *
 * A rule at the rules desk is held by its examples: a situation, one action, and the result that must follow
 * (ontology/rule-examples.json). People read the three sentences. This module carries the same example out:
 * it sets up the situation, does the action as the team that would do it, compares what the shop answers with
 * the result, and removes what it made. It runs in two places: against a fresh copy of the real shop on every
 * pull request, and every hour on the shop itself by the QA agent.
 *
 *   admin     (token, method, path, body) => { status, json }
 *   tokens    { fresh, market, platform }: the teams' own sign-ins, and the platform's to remove what was made
 *   channels  { fresh, market }: each brand's sales channel
 *   again     how often and how fast removing is tried again (trials.mjs), for a test
 */
import { readFileSync } from "node:fs"
import { removeTrial } from "./trials.mjs"

export const loadExamples = (file = new URL("../ontology/rule-examples.json", import.meta.url)) => {
  try { return JSON.parse(readFileSync(file, "utf8")).rules ?? {} } catch { return {} }
}

const iso = (days, now) => new Date(now.getTime() + days * 864e5).toISOString()
let made = 0
const promotion = (p, channel, now) => ({
  code: `EXAMPLE-${now.getTime().toString(36)}-${++made}`.toUpperCase(), type: "standard", status: "active", is_automatic: true,
  campaign: { name: "Example of a rule", campaign_identifier: `example-${now.getTime()}-${made}`, starts_at: iso(p.days[0], now), ends_at: iso(p.days[1], now) },
  application_method: { type: "percentage", value: p.value, target_type: "items", allocation: "across" },
  rules: [{ attribute: "sales_channel_id", operator: "in", values: [channel] }],
})

/** Tries one example. Resolves to { ok, got }: whether the shop did what the example says, and what it did. `past`: it did what the example says it must refuse. */
export async function tryExample(example, { admin, tokens, channels, now = new Date(), again }) {
  const run = example.run
  if (run?.kind !== "promotion") return { ok: null, got: "This kind of example cannot be tried yet." }
  const kept = []
  try {
    const codes = []
    for (const p of run.running ?? []) {
      const r = await admin(tokens[p.brand], "POST", "/admin/promotions", promotion(p, channels[p.brand], now))
      if (r.status !== 200) return { ok: null, got: `The situation could not be set up: the shop answered ${r.status} to a ${p.value}% promotion.` }
      kept.push(r.json.promotion); codes.push(r.json.promotion.code)
    }
    const r = await admin(tokens[run.make.brand], "POST", "/admin/promotions", promotion(run.make, channels[run.make.brand], now))
    if (r.status === 200) kept.push(r.json.promotion)
    const did = r.status === 200 ? "allowed" : r.status === 400 || r.status === 403 ? "refused" : `answered ${r.status}`
    const said = String(r.json?.message ?? "")
    if (did !== run.expect) return { ok: false, got: did === "allowed" ? "The shop made the promotion." : `The shop ${did === "refused" ? "refused it" : did}${said ? `: ${said.slice(0, 200)}` : "."}`, ...(did === "allowed" && run.expect === "refused" ? { past: true } : {}) }
    if (run.expect === "refused" && run.names_the_other && !codes.every((code) => said.includes(code))) return { ok: false, got: `The shop refused it, but did not name what it adds up with: ${said.slice(0, 200)}` }
    return { ok: true, got: did === "allowed" ? "The shop made the promotion." : "The shop refused it." }
  } catch (error) {
    return { ok: null, got: `The example could not be tried: ${String(error?.message ?? error).slice(0, 160)}` }
  } finally {
    // What an example made is removed again, so one example never changes the situation of the next.
    for (const p of kept) await removeTrial(admin, tokens.platform, p, again)
  }
}

/** Tries every example of every rule, one after the other. Resolves to [{ rule, id, situation, action, result, ok, got }]. */
export async function tryExamples(examples, shop) {
  const out = []
  for (const [rule, list] of Object.entries(examples)) {
    for (const e of list) out.push({ rule, id: e.id, situation: e.situation, action: e.action, result: e.result, ...(await tryExample(e, shop)) })
  }
  return out
}
