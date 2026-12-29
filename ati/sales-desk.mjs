/**
 * The page where a salesperson talks to the wholesaler's agent (/ati/wholesaler), and what it keeps.
 *
 * Until the real Salesforce account is connected everybody gets a practice account of their own: the stand-in, with the
 * same rules. Conversations and practice accounts are kept in this process only, so a restart starts them again.
 */
import { readFileSync } from "node:fs"
import { makeSalesAgent } from "./sales-agent.mjs"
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

/**
 * @param perDay  the most messages a day for everybody together: they count on the budget that people's other questions use too
 * @param saved   told of each plan that was saved: { by, what }
 */
export function makeSalesDesk({ check = null, ask, goOn = () => {}, perDay = 80, saved = () => {}, now = () => new Date(), log = () => {} } = {}) {
  const talks = new Map()
  let day = "", used = 0
  const start = (by) => {
    const crm = makeStandin({ goOn }), t = { salesperson: PEOPLE.sales, manager: PEOPLE.manager, messages: [], waiting: null }
    return { crm, t, busy: false, at: now().getTime(), agent: makeSalesAgent({ call: crm.call, check, now, log, where: "your practice account", ...(ask ? { ask } : {}), done: ({ what }) => saved({ by, what }) }) }
  }
  function mine(key, by) {
    for (const [k, x] of talks) if (!x.busy && now() - x.at > IDLE) talks.delete(k)
    if (!talks.has(key)) { if (talks.size >= KEEP) talks.delete([...talks].filter(([, x]) => !x.busy).sort((a, b) => a[1].at - b[1].at)[0]?.[0]); talks.set(key, start(by)) }
    const x = talks.get(key); x.at = now().getTime()
    return x
  }
  const view = (x) => ({ practice: true, messages: x.t.messages, waiting: x.t.waiting?.n ?? null, inside: inside(x.crm) })
  return {
    view: (key, by) => view(mine(key, by)),
    /** What a person does: say something, yes to a plan, no, or start again. One thing at a time for each person. */
    async act(key, by, act, input = {}) {
      const x = mine(key, by)
      if (x.busy) return [409, { error: "I am still working on the last one. Wait a moment." }]
      if (act === "again") { talks.set(key, start(by)); return [200, view(talks.get(key))] }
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
        return [200, { ...view(x), ...(got.saved ? { saved: true } : {}), ...(got.failed ? { failed: true } : {}) }]
      } finally { x.busy = false }
    },
  }
}
