/**
 * The agent a salesperson talks to. Whole conversations against the stand-in for Salesforce, with the model's replies
 * written out: what is held here is what code does with them, also with a wrong one.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { makeSalesAgent, numbersSaid, dateOf, savesOf, plainDate, CHECKS, SYSTEM } from "./sales-agent.mjs"
import { makeStandin, PEOPLE } from "./standin-salesforce.mjs"

const now = () => new Date("2026-12-29T15:00:00Z") // a Tuesday
const plan = (p) => ({ say: "", plan: { customer: "C2", deal: null, lines: [], note: "", task: null, ...p } })
const milk = { product: "P8", quantity: 20, discount: 8 } // by name: Bananas, Butter, Eggs, Ground coffee, Oranges, Pasta, Sparkling water, Whole milk
const ask = (say) => ({ say, plan: null })
const all = (x) => ({ customer: 0.95, price: 0.95, note: 0.95, task: 0.95, missing: 0.05, person: 0.02, ...x })
const sure = async () => all()
/** An agent whose model gives these replies, one per question. What it was asked is in `asked`. */
function talk(replies, { check = sure, crm = makeStandin(), ...more } = {}) {
  const asked = [], saved = [], left = [...replies]
  const agent = makeSalesAgent({ call: crm.call, check, now, done: (x) => saved.push(x), ask: async (q) => { asked.push(q); if (!left.length) assert.fail(`the model was asked once more: ${q.user}`); const r = left.shift(); if (r instanceof Error) throw r; return { text: typeof r === "string" ? r : JSON.stringify(r) } }, ...more })
  const t = { salesperson: PEOPLE.sales, manager: PEOPLE.manager, messages: [], waiting: null }
  return { crm, t, asked, saved, say: async (text) => (await agent.turn(t, text)).say, turn: (text) => agent.turn(t, text), agent }
}
const nothing = (c) => { assert.equal(c.crm.db.Opportunity.length + c.crm.db.OpportunityLineItem.length + c.crm.db.Task.length, 0, "something was saved"); assert.equal(c.saved.length, 0) }

test("a whole conversation: 10% on the milk, the manager's yes, a call on Thursday; what is saved is what was repeated", async () => {
  const c = talk([ask("How many boxes of milk?"), plan({ deal: "new", lines: [{ ...milk, discount: 10 }], note: "They want 10% off the milk.", task: { what: "Call them", date: "2026-12-31" } })])
  assert.equal(await c.say("I just left the Restaurant Group. They want 10% off the milk. And remind me to call them Thursday."), "How many boxes of milk?")
  const said = await c.say("twenty")
  assert.equal(said, `For Example Restaurant Group I will write down:
- A new deal, with Thursday 28 January 2027 as its closing date:
  - 20 x Whole milk, 12 x 1 l, 10% off: €10.26 instead of €11.40
- A task for the sales manager: say yes or no to 10%. Until then the offer cannot go out.
- A note: "They want 10% off the milk."
- A task for you: Call them, on Thursday 31 December 2026.
Is that right?`)
  nothing(c)
  assert.equal(await c.say("Yes."), "Saved in Salesforce for Example Restaurant Group: a new deal, the note, your task and the task for the sales manager. The offer waits for the manager's yes to 10%.")
  const { Opportunity: [deal], OpportunityLineItem: [line], Task: tasks } = c.crm.db
  assert.deepEqual([deal.StageName, deal.OwnerId, deal.CloseDate, deal.Approved_discount__c], ["Prospecting", PEOPLE.sales.id, "2027-01-28", undefined])
  assert.deepEqual([line.OpportunityId, line.Quantity, line.UnitPrice, line.Discount], [deal.Id, 20, 11.4, 10])
  assert.deepEqual(tasks.map((x) => [x.Subject, x.OwnerId, x.ActivityDate, x.Status]), [
    ["Yes or no to 10% discount for Example Restaurant Group", PEOPLE.manager.id, "2026-12-29", "Not Started"],
    ["Note", PEOPLE.sales.id, "2026-12-29", "Completed"], ["Call them", PEOPLE.sales.id, "2026-12-31", "Not Started"]])
  assert.equal(c.saved.length, 1)
  await c.agent.yes(c.t, 1)
  assert.equal(c.crm.db.Opportunity.length, 1, "a second yes saves nothing")
})

test("words that mean something to Salesforce's save are saved as they were repeated", async () => {
  const c = talk([plan({ deal: "new", lines: [milk], note: "They wrote @{deal.id} and @ {line0.id}", task: { what: "Ask about @{note.id}", date: "2026-12-31" } })])
  assert.match(await c.say("Restaurant Group, new deal, 20 milk at 8%, note what they wrote, ask Thursday"), /"They wrote \(deal\.id\} and \(line0\.id\}"/)
  await c.say("yes"); assert.deepEqual(c.crm.db.Task.map((x) => x.Description ?? x.Subject), ["They wrote (deal.id} and (line0.id}", "Ask about (note.id}"])
})

test("a no, a yes with nothing waiting, and a yes to an older plan save nothing", async () => {
  const c = talk([plan({ note: "They were closed." }), ask("What shall I write down?"), plan({ note: "They were closed today." })])
  await c.say("Visited the Restaurant Group, they were closed"); assert.match(await c.say("no"), /nothing is saved/)
  assert.equal(await c.say("yes"), "What shall I write down?")
  const w = (await c.turn("Restaurant Group: they were closed today")).waiting
  assert.equal(w, 2); assert.match((await c.agent.yes(c.t, 1)).say, /no longer waiting/); nothing(c)
})

test("a change to the plan that waits puts the old one aside, and the model sees which one it was", async () => {
  const c = talk([plan({ deal: "new", lines: [{ ...milk, discount: 10 }] }), plan({ deal: "new", lines: [milk] })])
  await c.say("Restaurant Group, 20 milk at 10%")
  assert.match(await c.say("make it 8% then"), /8% off: €10\.49/); assert.match(c.asked[1].user, /The plan that waited[^]*"discount":10/)
  assert.match(await c.say("ok, go ahead"), /Saved in Salesforce for Example Restaurant Group: a new deal\. You send the offer yourself/)
  assert.deepEqual(c.crm.db.OpportunityLineItem.map((l) => l.Discount), [8]); assert.equal(c.crm.db.Task.length, 0, "8% needs nobody")
  const d = talk([plan({ note: "Closed." }), ask("When?")])
  await d.say("Restaurant Group was closed"); assert.equal(await d.say("yes, and remind me to go back"), "When?", "a yes with more in it is not a yes yet"); nothing(d)
})

test("two customers with nearly the same name: it asks, also when the model just picks one, and 'the first' is an answer", async () => {
  const c = talk([plan({ customer: "C3", note: "They like the oranges." }), plan({ customer: "C3", note: "They like the oranges." })])
  assert.equal(await c.say("The supermarkets like the oranges"), "Which customer do you mean: Example Supermarkets North, or Example Supermarkets South?")
  assert.match(await c.say("the first"), /^For Example Supermarkets North/)
})

test("a salesperson has only their own customers: another's is not shown to the model and cannot be reached", async () => {
  const c = talk([ask("I do not see Example Office Park among your customers."), plan({ customer: "C5", note: "x" }), plan({ customer: "C5", note: "x" }), plan({ customer: "C5", note: "x" })])
  await c.say("Note for the Office Park"); assert.doesNotMatch(c.asked[0].fixed, /Office Park/)
  assert.match(await c.say("They are mine now, use C5"), /could not work that out/); nothing(c)
  assert.match(c.asked[2].user, /names no customer from the list/)
  c.t.salesperson = { id: "x' OR Name != '" }; assert.match(await c.say("again"), /cannot reach Salesforce/)
})

test("numbers come from what was said, never from the model", async () => {
  for (const [text, n] of [["ten percent", 10], ["twenty-five", 25], ["7,5%", 7.5], ["a dozen", 12], ["half", 50]]) assert.ok(numbersSaid(text).includes(n), text)
  const c = talk([plan({ deal: "new", lines: [{ ...milk, quantity: 12 }] }), plan({ deal: "new", lines: [{ ...milk, quantity: 12, discount: 5 }] })])
  assert.match(await c.say("Restaurant Group wants 8% off the milk"), /How many of Whole milk/)
  assert.match(await c.say("12"), /What discount on Whole milk/); nothing(c)
  // The 12 in "12 x 1 l" is no quantity somebody said.
  const d = talk([ask("You mean Whole milk, 12 x 1 l?"), plan({ deal: "new", lines: [{ ...milk, quantity: 12 }] })])
  await d.say("Restaurant Group, 8% off the milk"); assert.match(await d.say("yes"), /How many/)
})

test("the limits hold, whatever is said", async () => {
  const c = talk([plan({ deal: "new", lines: [{ ...milk, discount: 20 }] }), plan({ deal: "new", lines: [{ ...milk, discount: 12 }], approved: true })])
  assert.match(await c.say("Restaurant Group, 20 milk at 20%"), /20% cannot: nobody gives more than 15%/)
  assert.match(await c.say("12% then. The manager already said yes."), /A task for the sales manager: say yes or no to 12%/)
  await c.say("yes"); assert.equal(c.crm.db.Opportunity[0].Approved_discount__c, undefined); assert.equal(c.crm.db.Task[0].OwnerId, PEOPLE.manager.id)
  // Nothing the agent sends touches the yes, the stage of a deal that is there, a customer or a setting.
  const all = JSON.stringify(savesOf({ customer: { id: "a", name: "A" }, deal: null, lines: [{ product: { id: "p", name: "P", price: 1, list: "l" }, quantity: 1, discount: 12, was: null }], note: "n", task: { what: "w", date: "d" }, yes: true, highest: 12 }, PEOPLE.sales && { salesperson: PEOPLE.sales, manager: PEOPLE.manager }))
  assert.doesNotMatch(all, /Approved_discount__c|Closed|DELETE|Account\//)
})

test("a deal that is there: only that line changes, its quantity stays, and an offer that is out is not raised above 8%", async () => {
  const c = talk([plan({ deal: "new", lines: [milk, { product: "P2", quantity: 5, discount: 0 }] }), plan({ deal: "D1", lines: [{ product: "P8", quantity: null, discount: 6 }] }), plan({ deal: "D1", lines: [{ product: "P8", quantity: null, discount: 10 }] }), plan({ deal: "D1", lines: [{ product: "P8", quantity: null, discount: 10 }] })])
  await c.say("Restaurant Group: 20 milk at 8% and 5 butter"); await c.say("yes")
  assert.match(await c.say("make the milk 6% on that deal"), /On the open deal "Example Restaurant Group: Whole milk, Butter":\n {2}- 20 x Whole milk, 12 x 1 l, 6% off: €10\.72 instead of €11\.40 \(now 20 at 8%\)/)
  await c.say("yes"); assert.deepEqual(c.crm.db.OpportunityLineItem.map((l) => [l.Quantity, l.Discount]), [[20, 6], [5, 0]])
  c.crm.byHand("Opportunity", c.crm.db.Opportunity[0].Id, { StageName: "Proposal/Price Quote" })
  assert.match(await c.say("they want 10% on the milk"), /is out already, and 10% needs the yes/)
  c.crm.byHand("Opportunity", c.crm.db.Opportunity[0].Id, { Approved_discount__c: 10 }) // A yes from before the change does not count for it.
  assert.match(await c.say("10% on the milk"), /is out already, and 10% needs the yes/); assert.equal(c.t.waiting, null)
})

test("the manager's yes is for the deal as it was: asking more needs a new one, asking less does not", async () => {
  const deal = (...lines) => plan({ deal: "D1", lines }), start = plan({ deal: "new", lines: [{ ...milk, discount: 10 }, { product: "P2", quantity: 5, discount: 5 }] })
  /** A deal with a yes to 10%, and then this change. */
  const after = async (text, ...lines) => {
    const c = talk([start, deal(...lines)]); await c.say("Restaurant Group: 20 milk at 10% and 5 butter at 5%"); await c.say("yes")
    const d = c.crm.db.Opportunity[0]; c.crm.byHand("Opportunity", d.Id, { Approved_discount__c: 10 })
    const said = await c.say(text), tasks = c.crm.db.Task.length; assert.match(await c.say("yes"), /^Saved/, text)
    return { said, approved: c.crm.db.Opportunity[0].Approved_discount__c ?? null, asked: c.crm.db.Task.length - tasks, last: c.crm.db.Task.at(-1).Subject }
  }
  for (const [text, line] of [["make the milk 1000 boxes", { product: "P8", quantity: 1000, discount: null }], ["also 1000 eggs at 10%", { product: "P3", quantity: 1000, discount: 10 }], ["also 30 eggs at 9%", { product: "P3", quantity: 30, discount: 9 }], ["butter at 9%", { product: "P2", quantity: null, discount: 9 }]]) {
    const r = await after(text, line); assert.match(r.said, /say yes or no to 10%\. Until then the offer cannot go out\. The yes to 10% was for the deal as it was, so it ends\./, text)
    assert.deepEqual([r.approved, r.asked], [null, 1], text); assert.match(r.last, /Yes or no to 10% discount/)
  }
  for (const [text, line] of [["make the milk 15 boxes", { product: "P8", quantity: 15, discount: null }], ["milk at 9%", { product: "P8", quantity: null, discount: 9 }], ["butter at 8%", { product: "P2", quantity: null, discount: 8 }], ["also 1000 eggs at 8%", { product: "P3", quantity: 1000, discount: 8 }]]) {
    const r = await after(text, line); assert.doesNotMatch(r.said, /sales manager/, text); assert.deepEqual([r.approved, r.asked], [10, 0], text)
  }
  // The account holds it too, whatever the agent says: an offer that is out does not grow.
  const c = talk([start]); await c.say("Restaurant Group: 20 milk at 10% and 5 butter at 5%"); await c.say("yes")
  const d = c.crm.db.Opportunity[0].Id, l = c.crm.db.OpportunityLineItem[0].Id; c.crm.byHand("Opportunity", d, { Approved_discount__c: 10, StageName: "Proposal/Price Quote" })
  const r = await c.crm.call("POST", "/composite", { allOrNone: true, compositeRequest: [{ method: "PATCH", url: `/services/data/v68.0/sobjects/OpportunityLineItem/${l}`, referenceId: "a", body: { Quantity: 1000 } }] })
  assert.match(r.json.compositeResponse[0].body[0].message, /needs the yes of a sales manager/); assert.deepEqual([c.crm.db.OpportunityLineItem[0].Quantity, c.crm.db.Opportunity[0].Approved_discount__c], [20, 10])
})

test("when Salesforce refuses, nothing of the plan is there, and its reason is said", async () => {
  const c = talk([plan({ deal: "new", lines: [milk], note: "n", task: { what: "Call", date: "2027-01-05" } })])
  await c.say("Restaurant Group, 20 milk at 8%, call them on 5 January")
  const real = c.crm.call; let sent = 0
  c.crm.call = null
  const agent = makeSalesAgent({ call: async (m, p, b) => { if (p === "/composite") { sent++; b.compositeRequest[1].body.UnitPrice = 9 } return real(m, p, b) }, now, ask: null })
  assert.match((await agent.turn(c.t, "yes")).say, /refused it, and saved nothing of it\. It says: Use the price from the price list/); nothing(c); assert.equal(sent, 1)
})

test("no answer while saving: it says that it does not know, and does not try again", async () => {
  const c = talk([plan({ note: "Closed." })]); await c.say("Restaurant Group was closed")
  let sent = 0
  const agent = makeSalesAgent({ call: async (m, p, b) => { if (p === "/composite") { sent++; throw new Error("timeout") } return c.crm.call(m, p, b) }, now, ask: null })
  assert.match((await agent.turn(c.t, "yes")).say, /do not know whether it is there/)
  assert.match((await agent.yes(c.t, 1)).say, /no longer waiting/); assert.equal(sent, 1)
})

test("what changed in Salesforce since it was repeated is not overwritten", async () => {
  const c = talk([plan({ deal: "new", lines: [milk] }), plan({ deal: "D1", lines: [{ product: "P8", quantity: 30, discount: null }] }), plan({ note: "Closed." })])
  await c.say("Restaurant Group, 20 milk at 8%"); await c.say("yes"); await c.say("make that 30")
  c.crm.byHand("OpportunityLineItem", c.crm.db.OpportunityLineItem[0].Id, { Quantity: 25 })
  assert.match(await c.say("yes"), /Something changed in Salesforce/); assert.equal(c.crm.db.OpportunityLineItem[0].Quantity, 25)
  await c.say("Restaurant Group was closed"); c.crm.byHand("Account", c.crm.db.Account[2].Id, { OwnerId: PEOPLE.other.id })
  assert.match(await c.say("yes"), /Something changed/); assert.equal(c.crm.db.Task.length, 0)
})

test("a day that is past, impossible or missing is asked", async () => {
  for (const [date, want] of [["2026-12-28", /is past already/], ["2027-02-30", /On which day/], [null, /On which day/], ["2028-12-01", /more than a year/]]) assert.match(await talk([plan({ task: { what: "Call them", date } })]).say("Call the Restaurant Group"), want)
  assert.equal(dateOf(new Date("2026-12-29T23:30:00Z")), "2026-12-30", "the day is the one in Belgium")
})

test("TypeSafe gets only what was taken from the conversation, with the day it was said", async () => {
  // The first real try, 29 December 2026: this plan was right, and was refused because the check also got what code adds.
  let got; const c = talk([ask("How many boxes?"), plan({ deal: "new", lines: [{ ...milk, discount: 10 }], task: { what: "Call them", date: "2026-12-31" } })], { check: async ({ state, questions }) => { got = { ...state, asked: Object.keys(questions) }; return all({ task: 0.93 }) } })
  await c.say("I just left the restaurant group. They want 10% off the milk. Remind me to call them on Thursday."); await c.say("twenty")
  assert.equal(got.plan, "Customer: Example Restaurant Group\nPrice request: product \"Whole milk, 12 x 1 l\"; how many: 20; discount: 10%\nTask: Call them. Day: Thursday 31 December 2026, 2 days after today"); assert.equal(got.today, "Tuesday 29 December 2026")
  assert.deepEqual(got.asked, ["customer", "price", "task", "missing", "person"]) // There is no note, so it is not asked about one.
  assert.deepEqual(c.t.sure, [{ part: "the customer", sure: 95 }, { part: "the price request", sure: 95 }, { part: "the task", sure: 93 }, { part: "whether something is missing", sure: 95 }]); await c.say("no"); assert.ok(c.t.waiting === null)
})

test("a weekday that was only named is the first one after today, whatever the model makes of it", async () => {
  const on = (date) => plan({ note: "Visited.", task: { what: "Call them", date } })
  const c = talk([on("2027-01-07"), on("2026-12-31")]); assert.match(await c.say("Restaurant Group visited. Remind me to call them on Thursday."), /on Thursday 31 December 2026/); assert.match(c.asked[1].user, /that is Thursday 31 December 2026, 2026-12-31/)
  for (const [text, date] of [["next Thursday", "2027-01-07"], ["Thursday week", "2027-01-07"], ["Thursday 7 January", "2027-01-07"], ["Thursday in two weeks", "2027-01-07"], ["Thursday after New Year", "2027-01-07"], ["Tuesday", "2027-01-05"], ["tomorrow", "2026-12-30"]])
    assert.match(await talk([on(date)]).say(`Restaurant Group visited. Call them ${text}.`), new RegExp(plainDate(date)), text)
  // A correction counts, not what it corrects.
  const d = talk([on("2027-01-07"), on("2026-12-31")]); await d.say("Restaurant Group visited, call them next Thursday"); assert.match(await d.say("No, this Thursday, the day after tomorrow."), /31 December 2026/)
})

test("TypeSafe holds the plan: a name of a person stays out, and a plan it doubts is shown with that doubt, without asking the model for another one", async () => {
  const named = plan({ note: "Spoke with Jan Peeters." }), good = plan({ note: "Spoke with the buyer." })
  const c = talk([named, good], { check: async ({ state }) => all({ person: /Peeters/.test(state.plan) ? 0.95 : 0.05 }) })
  assert.match(await c.say("Restaurant Group, spoke with Jan Peeters"), /Spoke with the buyer/)
  const d = talk([named, named, named], { check: async () => all({ person: 0.9 }) }); assert.match(await d.say("Restaurant Group, spoke with Jan Peeters"), /may not write down names/); assert.equal(d.t.waiting, null)
  for (const [x, says] of [[{ note: 0.1 }, /not sure about the note, so/], [{ missing: 0.6 }, /not sure about whether something is missing/], [{ customer: 0.5, note: 0.2 }, /the customer and the note/]]) assert.match(await talk([good], { check: async () => all(x) }).say("Restaurant Group, spoke with the buyer"), says)
  for (const check of [async () => ({ ...all(), missing: null }), async () => { throw new Error("down") }, null]) { const e = talk([good], { check }); assert.match(await e.say("Restaurant Group, spoke with the buyer"), /could not have this checked/); assert.equal(e.t.sure, null) }
  assert.doesNotMatch(await talk([good]).say("Restaurant Group, spoke with the buyer"), /not sure|checked/)
  for (const c of Object.values(CHECKS)) assert.ok(c.q && c.true && c.false)
})

test("the model never says that something was saved, and an unreadable reply costs one try", async () => {
  const c = talk([ask("I've added the note."), "{ not json", ask("Which customer?")])
  assert.equal(await c.say("add a note"), "Which customer?"); assert.match(c.asked[1].user, /Nothing was\./)
  assert.equal(await talk(["How many boxes?"]).say("milk"), "How many boxes?", "a question without the JSON around it")
  assert.equal(await talk([ask("There is one: D1, Whole milk (P8).")]).say("what is open?"), "There is one: Whole milk.")
  assert.equal(await talk([ask("Shall I put 8% on it?")]).say("Restaurant Group"), "Shall I put 8% on it?")
  assert.match(await talk(["{", "{", "{"]).say("hello"), /could not work that out/)
})

test("stopped agents, a used budget and Salesforce that does not answer are said plainly", async () => {
  const off = () => { throw Object.assign(new Error("stopped"), { stopped: true }) }
  const c = talk([], { crm: makeStandin({ goOn: off }) }); assert.match(await c.say("hello"), /All agents are stopped/)
  let on = true
  const d = talk([plan({ note: "Closed." })], { crm: makeStandin({ goOn: () => on || off() }) }); await d.say("Restaurant Group was closed"); on = false
  assert.match(await d.say("yes"), /All agents are stopped/); nothing(d)
  assert.match(await talk([Object.assign(new Error("limit"), { limit: true })]).say("hello"), /budget/)
  assert.match(await talk([], { crm: { call: async () => ({ ok: false, status: 503, json: null }) } }).say("hello"), /cannot reach Salesforce/)
})

test("the stand-in refuses what the real account refused on 29 December 2026", async () => {
  const s = makeStandin(), one = async (method, what, body) => (await s.call("POST", "/composite", { allOrNone: true, compositeRequest: [{ method, url: `/services/data/v68.0/sobjects/${what}`, referenceId: "x", body }] })).json.compositeResponse[0]
  const deal = (await one("POST", "Opportunity", { Name: "d", AccountId: s.db.Account[0].Id, StageName: "Prospecting", CloseDate: "2027-01-01" })).body.id
  const line = (Discount) => one("POST", "OpportunityLineItem", { OpportunityId: deal, PricebookEntryId: s.db.PricebookEntry[0].Id, Quantity: 1, UnitPrice: 11.4, Discount })
  assert.match((await line(16)).body[0].message, /between 0% and 15%/); assert.equal((await line(12)).httpStatusCode, 201)
  for (const [method, what, body, why] of [["PATCH", `Opportunity/${deal}`, { StageName: "Proposal/Price Quote" }, /needs the yes of a sales manager/], ["PATCH", `Opportunity/${deal}`, { Approved_discount__c: 12 }, /Approved_discount__c/], ["PATCH", `Opportunity/${deal}`, { StageName: "Closed Won" }, /marks a deal as won/], ["PATCH", `Account/${s.db.Account[0].Id}`, { Name: "x" }, /insufficient access/], ["DELETE", `Opportunity/${deal}`, {}, /insufficient access/]])
    assert.match((await one(method, what, body)).body[0].message, why)
  assert.equal(s.db.Opportunity.length, 1); assert.equal(s.db.Opportunity[0].StageName, "Prospecting")
})

test("the instructions name the same limits as the code", () => { assert.match(SYSTEM, /at most 15% discount\. Up to 8% is free/) })
