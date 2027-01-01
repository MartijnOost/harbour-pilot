/**
 * One way to the language model, for every agent.
 *
 * What it does that each agent did for itself before, or did not do:
 *  - it sets the thinking time per agent, in one list (EFFORT), so it is a choice and not whatever the model's maker chose;
 *  - it sends the part that stays the same from call to call apart (`fixed`), so the relay can keep it and it is not paid in full each time;
 *  - it says so in the log when the input was too long and was cut, and when the answer was cut off before its end.
 * The log names the agent and the sizes, never what was asked or answered.
 */

import { isStopped, goOn } from "./stop.mjs"

/**
 * How long each agent thinks: low, medium or high.
 * Set on the results of the comparison of models of 26 December 2026 for the first two lines; the others were not
 * compared and keep the value their model used by itself. A value changes with a result (model-examples.mjs), not on a guess.
 */
export const EFFORT = {
  translator: "medium", wording: "medium", triage: "medium", visitor: "high",
  "developer-land": "medium", "developer-change": "high",
  feasibility: "high", "rule-change": "high", "rules-agent": "high", "desk-talk": "high",
  "developer-draft": "high", opportunity: "medium", dashboard: "high", "spec-check": "high",
  "code-explorer": "medium", ontology: "medium", "api-explorer": "medium", "test-writer": "medium", sales: "medium", clients: "medium", customer: "medium", genesis: "medium", "genesis-maker": "medium", attacker: "medium",
}
/**
 * Agents that talk with people and run on the smaller model: with their adapted instructions it was as good as the
 * larger one, at a small part of the price. They still count on the budget for conversations (`large`), so the agents'
 * own background work cannot use up what a person needs. To put one back on the larger model, take its name out here.
 */
export const ON_SMALL = ["translator", "wording", "triage", "visitor", "sales"]
/** Agents that run on either size of model: the thinking time per size. */
const BY_SIZE = { "service-explorer": { large: "high", small: "medium" }, workshop: { large: "high", small: "medium" } }
export const effortOf = (agent, large) => EFFORT[agent] ?? BY_SIZE[agent]?.[large ? "large" : "small"]

/** The most the relay sends on, the fixed part included. A little under its own limit of 20,000. */
export const ROOM = 19500
/** The thinking counts in the limit of an answer. Under this many tokens a short answer could be cut off by its own thinking. */
export const LEAST = 2000

/**
 * @param agent      who asks: a name of EFFORT
 * @param system     the instructions
 * @param user       what is asked now
 * @param fixed      what stays the same between the calls of one job; goes before `user`
 * @param large      true for the budget of conversations, and the larger model unless the agent is in ON_SMALL
 * @param max_tokens the most the answer may be, thinking included; never under LEAST
 * @param room       the most characters of `fixed` and `user` together
 * @returns { text, model, usage, tokens_in, tokens_out, tokens_cached, cut, input_cut }
 * Throws with `.unavailable` when no model is connected, with `.limit` when today's calls are used up,
 * and with `.stopped` while a person has stopped all agents (stop.mjs).
 */
export async function callModel({ agent, system, user, fixed = "", large = false, max_tokens = 3000, room = ROOM, timeout = 80000 }, { url = process.env.AGENT_URL, key = process.env.JEV_KEY, fetchFn = fetch, warn = console.warn, stopped = isStopped } = {}) {
  goOn(stopped)
  if (!url) throw Object.assign(new Error("no model connected"), { unavailable: true })
  const effort = effortOf(agent, large)
  if (!effort) throw new Error(`no thinking time is set for "${agent}" in model.mjs`)
  const most = Math.max(max_tokens, LEAST)
  const given = fixed.length + user.length
  const first = fixed.slice(0, room), rest = user.slice(0, room - first.length)
  const response = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "x-ati-key": key } : {}) },
    body: JSON.stringify({ ...(large ? { tier: "talk", ...(ON_SMALL.includes(agent) ? { size: "small" } : {}) } : {}), agent, effort, system, ...(first ? { fixed: first } : {}), user: rest, given, max_tokens: most }),
    signal: AbortSignal.timeout(timeout),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (json.error === "limit") throw Object.assign(new Error("today's model limit is reached"), { limit: true })
    throw new Error(json.error ?? `HTTP ${response.status}`)
  }
  const input_cut = given > room || json.input_cut === true, cut = json.cut === true
  if (given > room) warn(`Model input cut for ${agent}: ${room} of ${given} characters were sent`)
  else if (input_cut) warn(`Model input cut for ${agent} by the relay: ${given} characters of input, ${system.length} of instructions`)
  if (cut) warn(`Model answer cut off for ${agent}: it reached its limit of ${most} tokens`)
  if (!json.text) throw new Error(cut ? "the model used all its room for thinking" : "the model did not answer")
  const u = json.usage ?? {}, cached = u.cacheReadInputTokens ?? 0
  return { text: json.text, model: json.model, usage: json.usage, tokens_in: (u.inputTokens ?? 0) + cached + (u.cacheWriteInputTokens ?? 0), tokens_out: u.outputTokens ?? 0, tokens_cached: cached, cut, input_cut }
}
