/**
 * The page where a salesperson talks to the wholesaler's agent (/ati/wholesaler), and what it keeps.
 *
 * Everybody gets a practice account of their own: the stand-in, with the same rules. The owner of the Salesforce account can
 * also work in the real one: Salesforce's terms let only people with a login of their own use it (29 Dec 2026).
 * Conversations and practice accounts are kept in this process only, so a restart starts them again.
 */
import { readFileSync } from "node:fs"
import { lookUp, makeSalesAgent, refusal } from "./sales-agent.mjs"
import { makeStandin, PEOPLE } from "./standin-salesforce.mjs"

const KEEP = 40, IDLE = 12 * 3600e3
export const salesPage = ({ nonce = "" } = {}) => readFileSync(new URL("./sales-page.html", import.meta.url), "utf8").replace("__NONCE__", () => nonce)

/** What is in a practice account, in words: the deals and tasks somebody would see in Salesforce. */
export function inside({ db }) {
  const name = (id) => db.Account.find((a) => a.Id === id)?.Name ?? db.Opportunity.find((d) => d.Id === id)?.Name ?? ""
  return {
    customers: db.Account.filter((a) => a.OwnerId === PEOPLE.sales.id).map((a) => a.Name).sort(),
    products: db.PricebookEntry.map((p) => `${p.Product2.Name}: €${p.UnitPrice.toFixed(2)}`).sort(),
    deals: db.Opportunity.map((d) => ({ name: d.Name, stage: d.StageName, lines: db.OpportunityLineItem.filter((l) => l.OpportunityId === d.Id).map((l) => `${l.Quantity} x ${db.PricebookEntry.find((p) => p.Id === l.PricebookEntryId).Product2.Name}, ${l.Discount || 0}% off`) })),
    tasks: db.Task.map((t) => ({ what: t.Status === "Completed" ? `Note: ${t.Description}` : t.Subject, about: name(t.WhatId), whose: t.OwnerId === PEOPLE.manager.id ? "the sales manager" : "you", date: t.ActivityDate })),
  }
}

/** The same from the real account, asked as the agent. A deal has a link, so that the yes is one click away. */
export async function insideReal({ call, link, sales, manager }) {
  const [data, r] = await Promise.all([lookUp(call, sales), call("GET", `/query?q=${encodeURIComponent(`SELECT Subject, Description, Status, ActivityDate, OwnerId, What.Name FROM Task WHERE OwnerId IN ('${sales.id}', '${manager.id}') ORDER BY CreatedDate DESC LIMIT 20`)}`)])
  if (!r.ok || !Array.isArray(r.json?.records)) throw refusal(r, "the tasks")
  return {
    customers: data.customers.map((c) => c.name),
    products: data.products.map((p) => `${p.name}: €${p.price.toFixed(2)}`),
    deals: data.deals.map((d) => ({ name: d.name, stage: d.stage, link: link(d.id), lines: [...d.lines.map((l) => `${l.quantity} x ${data.products.find((p) => p.ref === l.product)?.name ?? "something not on the list"}, ${l.discount}% off`), ...(d.approved ? [`the manager said yes to ${d.approved}%`] : [])] })),
    tasks: r.json.records.map((t) => ({ what: t.Status === "Completed" ? `Note: ${t.Description ?? t.Subject}` : t.Subject, about: t.What?.Name ?? "", whose: t.OwnerId === manager.id ? "the sales manager" : "you", date: t.ActivityDate })),
  }
}

/**
 * @param real    the way into the real account (makeWholesaler), or null. Who may use it is the caller's to say, with real: true
 * @param perDay  the most messages a day for everybody together: they count on the budget that people's other questions use too
 * @param saved   told of each plan that was saved: { by, what, real }
 */
export function makeSalesDesk({ real = null, check = null, ask, goOn = () => {}, perDay = 80, saved = () => {}, now = () => new Date(), log = () => {} } = {}) {
  const talks = new Map()
  let day = "", used = 0
  /** @param people  the two logins in the real account; without them it is a practice account */
  const start = (by, people) => {
    const crm = people ? { call: real.call } : makeStandin({ goOn }), who = people ?? PEOPLE, t = { salesperson: who.sales, manager: who.manager, messages: [], waiting: null }
    return { crm, people, t, busy: false, at: now().getTime(), agent: makeSalesAgent({ call: crm.call, check, now, log, where: people ? "Salesforce" : "your practice account", ...(ask ? { ask } : {}), done: ({ what }) => saved({ by, what, real: Boolean(people) }) }) }
  }
  function mine(key, by, people) {
    for (const [k, x] of talks) if (!x.busy && now() - x.at > IDLE) talks.delete(k)
    if (!talks.has(key)) { if (talks.size >= KEEP) talks.delete([...talks].filter(([, x]) => !x.busy).sort((a, b) => a[1].at - b[1].at)[0]?.[0]); talks.set(key, start(by, people)) }
    const x = talks.get(key); x.at = now().getTime()
    return x
  }
  async function view(x) {
    let there = null, why = ""
    // What was said and saved stands, also when Salesforce does not show its lists just now.
    try { there = x.people ? await insideReal({ ...real, ...x.people }) : inside(x.crm) } catch (error) { why = error.why ?? ""; log(`The wholesaler's page: ${String(error.message).slice(0, 300)}`) }
    return { practice: !x.people, messages: x.t.messages, waiting: x.t.waiting?.n ?? null, ...(x.t.sure !== undefined ? { sure: x.t.sure } : {}), inside: there, ...(why ? { why } : {}) }
  }
  /** The talk of this person in this account, or why it cannot open. */
  async function open(key, by, inReal) {
    if (!inReal) return { x: mine(key, by) }
    if (!real) return { no: [404, { error: "There is no real account here." }] }
    try { return { x: mine(`real ${key}`, by, await real.people()) } } catch (error) {
      log(`The wholesaler's real account: ${String(error.message).slice(0, 160)}`)
      return { no: [503, { error: error.stopped ? "All agents are stopped." : "I cannot get into the Salesforce account just now. Nothing was done. Try again in a moment." }] }
    }
  }
  return {
    async view(key, by, { real: inReal = false } = {}) { const { x, no } = await open(key, by, inReal); return no ?? [200, await view(x)] },
    /** What a person does: say something, yes to a plan, no, or start again. One thing at a time for each person. */
    async act(key, by, act, input = {}, { real: inReal = false } = {}) {
      const { x, no } = await open(key, by, inReal)
      if (no) return no
      if (x.busy) return [409, { error: "I am still working on the last one. Wait a moment." }]
      if (act === "again") { const fresh = start(by, x.people); talks.set(inReal ? `real ${key}` : key, fresh); return [200, await view(fresh)] }
      if (act === "say") {
        if (typeof input.text !== "string" || !input.text.trim()) return [400, { error: "Say what happened first." }]
        if (input.text.length > 1000) return [400, { error: "That is too long for one message. Tell it in parts." }]
        const today = now().toISOString().slice(0, 10)
        if (day !== today) { day = today; used = 0 }
        if (used >= perDay) return [429, { error: "Today's messages for this agent are used up. Try again tomorrow." }]
        used++
      }
      x.busy = true
      try {
        const got = act === "say" ? await x.agent.turn(x.t, input.text) : act === "yes" ? await x.agent.yes(x.t, input.n) : await x.agent.no(x.t)
        return [200, { ...(await view(x)), ...(got.saved ? { saved: true } : {}), ...(got.failed ? { failed: true } : {}) }]
      } finally { x.busy = false }
    },
  }
}
