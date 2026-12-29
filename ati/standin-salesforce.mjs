/**
 * A stand-in for the made-up wholesaler's Salesforce account, for the agent that a salesperson talks to (sales-agent.mjs).
 *
 * It takes the same calls as wholesaler.mjs and holds the rules the account holds, with the account's own words. Those rules
 * were tried in the real account on 29 December 2026, with the agent's own login (wholesaler-example, its job "Salesforce").
 * The agent's rights are here too: it may not change a customer, give the yes, mark a deal as won or remove anything.
 */
export const PEOPLE = { sales: { id: "005000000000001AAA" }, other: { id: "005000000000002AAA" }, manager: { id: "005000000000003AAA" } }
const CUSTOMERS = [["Example Supermarkets North", "Supermarket chain, 14 shops"], ["Example Supermarkets South", "Supermarket chain, 6 shops"], ["Example Restaurant Group", "Nine restaurants"], ["Example Lunch Rooms", "Four lunch rooms"], ["Example Office Park", "Canteen for five offices", "other"]]
const PRODUCTS = [["Whole milk, 12 x 1 l", 11.4], ["Oranges, box of 10 kg", 16.5], ["Bananas, box of 18 kg", 21], ["Butter, 20 x 250 g", 42], ["Eggs, 180 pieces", 31.5], ["Pasta, 24 x 500 g", 19.2], ["Ground coffee, 12 x 250 g", 38.4], ["Sparkling water, 24 x 0.5 l", 8.9]]
const SENT = /^(Proposal\/Price Quote|Negotiation\/Review|Closed Won)$/
const MAY = { Opportunity: ["Name", "AccountId", "OwnerId", "StageName", "CloseDate", "Pricebook2Id", "Description", "NextStep"], OpportunityLineItem: ["OpportunityId", "PricebookEntryId", "Quantity", "UnitPrice", "Discount"], Task: ["WhatId", "OwnerId", "Subject", "Description", "ActivityDate", "Status"] }
/** What the agent may not read there, also not in a question: a customer's own fields are closed but for the name and the owner. Taken from its rights; the first real try stopped at a question for one. */
const CLOSED = { Account: /\b(?:Description|Phone|Website|Industry|Type|BillingStreet|BillingCity)\b/ }
const refuse = (errorCode, message) => { throw Object.assign(new Error(message), { errorCode }) }

export function makeStandin({ goOn = () => {} } = {}) {
  let n = 0
  const id = (kind) => `${kind}${String(++n).padStart(12, "0")}AAA`
  const db = {
    Account: CUSTOMERS.map(([Name, about, who]) => ({ Id: id("001"), Name, Description: `Made up. ${about}`, OwnerId: PEOPLE[who ?? "sales"].id })),
    PricebookEntry: PRODUCTS.map(([Name, UnitPrice]) => ({ Id: id("01u"), UnitPrice, Pricebook2Id: "01s000000000001AAA", Product2: { Name } })),
    Opportunity: [], OpportunityLineItem: [], Task: [],
  }
  const linesOf = (deal) => db.OpportunityLineItem.filter((l) => l.OpportunityId === deal.Id)
  /** The account's own rules on a deal and its lines. */
  function hold(deal) {
    for (const l of linesOf(deal)) {
      if (l.Discount > 15 || l.Discount < 0) refuse("FIELD_CUSTOM_VALIDATION_EXCEPTION", "A discount is between 0% and 15%.")
      if (l.UnitPrice !== db.PricebookEntry.find((p) => p.Id === l.PricebookEntryId).UnitPrice) refuse("FIELD_CUSTOM_VALIDATION_EXCEPTION", "Use the price from the price list. Put a lower price in the discount.")
    }
    if (deal.StageName === "Closed Won") refuse("FIELD_CUSTOM_VALIDATION_EXCEPTION", "Only a salesperson or sales manager marks a deal as won.")
    const highest = Math.max(0, ...linesOf(deal).map((l) => l.Discount ?? 0))
    if (SENT.test(deal.StageName) && highest > 8 && highest > (deal.Approved_discount__c ?? 0)) refuse("FIELD_CUSTOM_VALIDATION_EXCEPTION", "A discount above 8% needs the yes of a sales manager first.")
  }
  function write(method, what, key, body) {
    if (!MAY[what] || !["POST", "PATCH"].includes(method)) refuse("INSUFFICIENT_ACCESS_OR_READONLY", `insufficient access rights on ${what}`)
    const closed = Object.keys(body).find((f) => !MAY[what].includes(f))
    if (closed) refuse("INVALID_FIELD_FOR_INSERT_UPDATE", `Unable to create/update fields: ${closed}. Please check the security settings of this field and verify that it is read/write for your profile or permission set.`)
    let row, was = null
    if (method === "POST") {
      const lacks = { Opportunity: ["Name", "StageName", "CloseDate"], OpportunityLineItem: ["OpportunityId", "PricebookEntryId", "Quantity"], Task: [] }[what].find((f) => body[f] === undefined)
      if (lacks) refuse("REQUIRED_FIELD_MISSING", `Required fields are missing: [${lacks}]`)
      db[what].push((row = { Id: id({ Opportunity: "006", OpportunityLineItem: "00k", Task: "00T" }[what]), ...body }))
    } else {
      row = db[what].find((x) => x.Id === key)
      if (!row) refuse("NOT_FOUND", "The requested resource does not exist")
      was = { ...row }
      if (what === "OpportunityLineItem" && "Quantity" in body && "Discount" in body && !("UnitPrice" in body)) refuse("INVALID_FIELD", "Cannot change both 'Discount' and 'Quantity' without specifying 'UnitPrice' or 'TotalPrice' in update call")
      Object.assign(row, body)
    }
    const deal = what === "Opportunity" ? row : what === "OpportunityLineItem" ? db.Opportunity.find((d) => d.Id === row.OpportunityId) : null
    if (what === "OpportunityLineItem" && !deal) refuse("INVALID_CROSS_REFERENCE_KEY", "invalid cross reference id")
    if (what === "Task" && ![...db.Account, ...db.Opportunity].some((x) => x.Id === row.WhatId)) refuse("INVALID_CROSS_REFERENCE_KEY", "invalid cross reference id")
    // The manager's yes ends when more is asked on a line above 8%. An offer that is out then has no yes, so the change is refused.
    if (what === "OpportunityLineItem" && row.Discount > 8 && (!was || row.Discount > (was.Discount ?? 0) || row.Quantity > was.Quantity)) delete deal.Approved_discount__c
    if (deal) hold(deal)
    return row.Id
  }
  /** Only the questions the agent and its page have. Another one is a mistake here, not an empty answer. */
  function query(soql) {
    const own = /OwnerId = '(\w+)'/.exec(soql)?.[1], mine = db.Account.filter((a) => a.OwnerId === own)
    if (/^SELECT Id, Name FROM Account WHERE OwnerId = /.test(soql)) return mine.toSorted((a, b) => (a.Name < b.Name ? -1 : 1))
    if (/ FROM Opportunity WHERE IsClosed = false AND Account\.OwnerId = /.test(soql)) return db.Opportunity.filter((d) => mine.some((a) => a.Id === d.AccountId) && !/^Closed/.test(d.StageName)).map((d) => ({ ...d, OpportunityLineItems: linesOf(d).length ? { records: linesOf(d) } : null }))
    if (/ FROM PricebookEntry WHERE Pricebook2\.IsStandard = true AND IsActive = true/.test(soql)) return db.PricebookEntry.toSorted((a, b) => (a.Product2.Name < b.Product2.Name ? -1 : 1))
    if (/^SELECT Subject, Description, Status, ActivityDate, OwnerId, What\.Name FROM Task WHERE OwnerId IN /.test(soql)) return db.Task.filter((t) => soql.includes(`'${t.OwnerId}'`)).reverse().map((t) => ({ ...t, What: { Name: [...db.Account, ...db.Opportunity].find((x) => x.Id === t.WhatId).Name } }))
    throw new Error(`the stand-in does not know this question: ${soql}`)
  }
  async function call(method, path, body) {
    goOn()
    if (method === "GET" && path.startsWith("/query?q=")) {
      const soql = decodeURIComponent(path.slice(9)), object = / FROM (\w+)(?: WHERE| ORDER|$)/.exec(soql)?.[1], field = CLOSED[object]?.exec(soql.split(" FROM ")[0])?.[0]
      if (field) return { ok: false, status: 400, json: [{ errorCode: "INVALID_FIELD", message: `No such column '${field}' on entity '${object}'.` }] }
      const records = structuredClone(query(soql)); return { ok: true, status: 200, json: { totalSize: records.length, done: true, records } }
    }
    if (method !== "POST" || path !== "/composite" || body?.allOrNone !== true) throw new Error(`the stand-in does not know this call: ${method} ${path}`)
    const before = structuredClone(db), ids = {}, answers = []
    let why = null
    for (const c of body.compositeRequest) {
      const [, what, key] = /^\/services\/data\/v68\.0\/sobjects\/(\w+)(?:\/(\w+))?$/.exec(c.url) ?? []
      try {
        const made = write(c.method, what, key, JSON.parse(JSON.stringify(c.body).replace(/@\{(\w+)\.id\}/g, (_, ref) => ids[ref] ?? refuse("PROCESSING_HALTED", `Invalid reference specified. No value for ${ref}.id`))))
        ids[c.referenceId] = made
        answers.push(c.method === "POST" ? { body: { id: made, success: true, errors: [] }, httpStatusCode: 201, referenceId: c.referenceId } : { body: null, httpStatusCode: 204, referenceId: c.referenceId })
      } catch (error) { if (!error.errorCode) throw error; why = { ref: c.referenceId, body: [{ errorCode: error.errorCode, message: error.message }] }; break }
    }
    if (!why) return { ok: true, status: 200, json: { compositeResponse: answers } }
    Object.assign(db, before)
    const halted = [{ errorCode: "PROCESSING_HALTED", message: "The transaction was rolled back since another operation in the same transaction failed." }]
    return { ok: true, status: 200, json: { compositeResponse: body.compositeRequest.map((c) => ({ body: c.referenceId === why.ref ? why.body : halted, httpStatusCode: 400, referenceId: c.referenceId })) } }
  }
  /** What a person does in Salesforce itself, with their own rights. */
  const byHand = (what, key, fields) => Object.assign(db[what].find((x) => x.Id === key), fields)
  return { call, db, byHand }
}
