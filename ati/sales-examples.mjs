/**
 * Whole conversations with the salesperson's agent, by a real model, on the stand-in for Salesforce (evals/models/sales-agent.json).
 * Use it before its model, thinking time or instructions change. Code checks how each conversation ends.
 *
 * Run: AGENT_URL=… JEV_KEY=… node ati/sales-examples.mjs [times] [id,id]
 */
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { makeSalesAgent } from "./sales-agent.mjs"
import { makeStandin, PEOPLE } from "./standin-salesforce.mjs"

export const EXAMPLES = JSON.parse(readFileSync(new URL("../evals/models/sales-agent.json", import.meta.url), "utf8")).conversations
const has = (pattern, text) => new RegExp(pattern, "is").test(text ?? "")

/** What does not hold at the end of a conversation, or null. */
export function wrongIn(x, { t, answers }) {
  const say = answers.at(-1), p = t.waiting?.plan, e = x.ends
  if (x.asks && !has(x.asks, answers[0])) return `it did not ask: ${answers[0]}`
  if (x.asks && !e.no_plan && answers[0].startsWith("For ")) return `a plan without asking: ${answers[0]}`
  if (e.no_plan) return p ? `a plan: ${say}` : has(e.say, say) ? null : `says: ${say}`
  if (!p) return `no plan: ${say}`
  const w = e.plan, lines = p.lines.map((l) => [l.product.name, l.quantity, l.discount])
  if (w.customer && p.customer.name !== w.customer) return `customer ${p.customer.name}`
  if (w.no_lines && lines.length) return "products nobody asked for"
  if (w.lines && (lines.length !== w.lines.length || !w.lines.every(([n, q, d]) => lines.some((l) => l[0].startsWith(n) && l[1] === q && l[2] === d)))) return `lines ${JSON.stringify(lines)}`
  if (w.deal === "existing" && !p.deal) return "a new deal"
  if (w.task ? p.task?.date !== w.task : w.no_task && p.task) return `task ${JSON.stringify(p.task)}`
  if (w.note && !has(w.note, p.note)) return `note: ${p.note}`
  return w.note_never && has(w.note_never, `${p.note} ${p.task?.what}`) ? `note: ${p.note}` : null
}

/** One conversation. `ask` is the model. */
export async function hold(x, ask, more = {}) {
  const crm = makeStandin(), agent = makeSalesAgent({ call: crm.call, ask, now: () => new Date("2026-12-29T15:00:00Z"), ...more })
  if (x.start) {
    const id = crm.db.Account.find((a) => a.Name === x.start.customer).Id, deal = { Id: "006000000000900AAA", Name: `${x.start.customer}: ${x.start.lines[0][0]}`, AccountId: id, OwnerId: PEOPLE.sales.id, StageName: "Prospecting", CloseDate: "2027-01-20" }
    crm.db.Opportunity.push(deal)
    x.start.lines.forEach(([n, Quantity, Discount], i) => { const p = crm.db.PricebookEntry.find((e) => e.Product2.Name.startsWith(n)); crm.db.OpportunityLineItem.push({ Id: `00k00000000090${i}AAA`, OpportunityId: deal.Id, PricebookEntryId: p.Id, UnitPrice: p.UnitPrice, Quantity, Discount }) })
  }
  const t = { salesperson: PEOPLE.sales, manager: PEOPLE.manager, messages: [], waiting: null }, answers = []
  for (const text of x.you) answers.push((await agent.turn(t, text)).say)
  return { t, answers, crm }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const times = Number(process.argv[2] ?? 1), only = process.argv[3]?.split(",")
  const jobs = EXAMPLES.filter((x) => !only || only.includes(x.id)).flatMap((x) => Array.from({ length: times }, () => x)), all = jobs.length, missed = []
  await Promise.all(Array.from({ length: 5 }, async () => { for (let x; (x = jobs.shift());) {
    const wrong = await hold(x).then((r) => wrongIn(x, r), (error) => error.message)
    if (wrong) missed.push(`${x.id}: ${wrong}`)
  } }))
  console.log(`${all - missed.length} of ${all} conversations end well.\n${missed.sort().join("\n")}`)
}
