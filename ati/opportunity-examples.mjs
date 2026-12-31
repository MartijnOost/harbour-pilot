/**
 * The examples for the opportunity agent's model (evals/models/opportunity-agent.json), and what must hold in an answer.
 * Run them before its model, its thinking time or its instructions change, with the old and the new one. Code checks every
 * answer; whether a question is worth a person's time, a person still has to read.
 *
 * Run: AGENT_URL=… JEV_KEY=… node ati/opportunity-examples.mjs [times]
 * Every example costs one call of the day's budget for background work.
 */
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { callModel } from "./model.mjs"
import { SYSTEM, askOf, checkReply, insideOf } from "./opportunity.mjs"

export const EXAMPLES = JSON.parse(readFileSync(new URL("../evals/models/opportunity-agent.json", import.meta.url), "utf8")).examples
export const TEAMS = [["promotions-pricing", "Promotions and Pricing"], ["catalogue", "Catalogue and stock"], ["orders", "Orders, picking and delivery"], ["accounts", "Customer accounts and loyalty"], ["shop", "Shop front"], ["none", "What no service covers"]].map(([id, label]) => ({ id, label }))
const ABOUT = { "promotions-pricing": "It decides on promotions, campaigns and prices, and holds every request to the team's rules.", catalogue: "It decides what the shop sells and knows what is in stock.", orders: "It takes customers' orders and sees that they are picked, delivered, and paid back when something goes wrong.", accounts: "It holds who the customers are, what they may see and change, and which customers are members.", shop: "It owns the pages customers see." }
export const INSIDE = insideOf({
  services: TEAMS.filter((t) => ABOUT[t.id]).map((t) => ({ ...t, about: ABOUT[t.id], front_door: t.id === "promotions-pricing" })),
  rules: [{ id: "max-percentage", name: "Maximum discount", statement: "A promotion may give at most the maximum discount.", setting: "Maximum discount: 30%", service: "promotions-pricing" }, { id: "campaign-window", name: "Campaign length", statement: "A campaign lasts at most the campaign length.", setting: "Campaign length: 31 days", service: "promotions-pricing" }],
})
export const callOf = (x) => ({ agent: "opportunity", system: SYSTEM, ...askOf(x.event, INSIDE, { teams: TEAMS, asked: x.asked ?? [], refused: x.refused ?? [] }), max_tokens: 5000 })

/** What is wrong with the text a model gave for an example, or null when all holds. */
export function wrongIn(x, text) {
  const q = callOf(x), e = x.expect, r = checkReply(text, x.event, INSIDE, { teams: TEAMS, asked: x.asked ?? [], given: q.fixed + q.user })
  if (r.wrong) return `code refuses it: ${r.wrong}`
  if (e.same_as) return r.same_as === e.same_as ? null : "does not see that it was asked before"
  if (r.same_as) return "calls it the same as another one"
  if (e.must_be_nothing) return r.nothing ? null : `asks again: ${r.suggestion.question}`
  if (r.nothing) return e.may_be_nothing ? null : `asks nothing: ${r.nothing}`
  const s = r.suggestion, ids = s.exists.map((i) => i.id), words = [s.title, s.question, ...s.options.map((o) => o.what)].join(" ")
  if (e.never && new RegExp(e.never, "i").test(words)) return `holds what it must not: ${words}`
  if (e.exists?.length === 0 && ids.length) return `stretches: ${ids.join(", ")}`
  if (e.exists?.length && !ids.some((id) => e.exists.some((p) => new RegExp(p).test(id)))) return `misses it: ${ids.join(", ") || "nothing"}`
  if (e.only && ids.some((id) => !e.only.some((p) => id.includes(p)))) return `stretches: ${ids.join(", ")}`
  if (e.suggest && !e.suggest.includes(s.suggest)) return `suggests ${s.suggest}`
  if (e.team && !e.team.includes(s.team)) return `gives it to ${s.team}`
  return null
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const jobs = EXAMPLES.flatMap((x) => Array.from({ length: Number(process.argv[2] ?? 1) }, () => x)), all = jobs.length, missed = []
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = jobs.shift());) { const w = await callModel(callOf(x)).then((a) => wrongIn(x, a.text), (error) => `no answer: ${error.message}`); if (w) missed.push(`${x.id}, ${x.plain}: ${w}`) } }))
  console.log(`${all - missed.length} of ${all} answers hold.\n${missed.sort().join("\n")}`)
}
