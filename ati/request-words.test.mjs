import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { readPercentage, readPeriod } from "./request-words.mjs"
import { decide } from "./decide.mjs"
import { judge } from "./judge.mjs"

const now = new Date("2026-12-30T10:00:00Z") // a Wednesday
const days = (text, at = now) => { const p = readPeriod(text, at).period; return p && `${p.starts_at.slice(0, 10)} ${p.ends_at.slice(0, 10)}` }
const off = (text) => readPercentage(text).value

test("11 to 17 January is read in every way the outside agent wrote it on 30 December 2026", () => {
  for (const text of [
    "from 11 January 2027 until 17 January 2027", "from 2027-01-11 to 2027-01-17", "from January 11 to January 17, 2027", "from January 11, 2027 until January 17, 2027",
    "11 January 2027 to 17 January 2027", "from 11 Jan to 17 Jan", "from Mon 11 Jan until Sun 17 Jan", "in week 2", "2027-W02", "from 11-01-2027 to 17-01-2027", "from 11/01/2027 to 17/01/2027",
    "from 01/11/2027 to 01/17/2027", "between 11 January and 17 January", "Jan 11 - Jan 17", "week of 11 January", "starting January 11 until January 17", "11-17 January", "from 11 to 17 January",
    "starts 2027-01-11, ends 2027-01-17", "January 11th to January 17th", "from 2027-01-11T00:00:00+01:00 to 2027-01-17T23:59:59+01:00", "for 7 days starting 11 January", "for a week from 11 January",
    "van 11 januari tot en met 17 januari", "van 11 t/m 17 januari 2027",
  ]) assert.equal(days(`5% off for members ${text}`), "2027-01-11 2027-01-17", text)
})

test("the first and the last day are whole days in the shop's own time, in summer and in winter", () => {
  assert.deepEqual(readPeriod("from 27 March 2027 until 28 March 2027", now).period, { starts_at: "2027-03-27T00:00:00+01:00", ends_at: "2027-03-28T23:59:59+02:00", label: "27 March 2027 up to and including 28 March 2027" })
})

test("the phrases read as before", () => {
  for (const [text, is] of [["next weekend", "2027-01-09 2027-01-10"], ["volgend weekend", "2027-01-09 2027-01-10"], ["this weekend", "2027-01-02 2027-01-03"], ["next week", "2027-01-04 2027-01-10"], ["this week", "2026-12-30 2027-01-03"], ["today", "2026-12-30 2026-12-30"], ["morgen", "2026-12-31 2026-12-31"], ["for 5 days", "2026-12-30 2027-01-03"]])
    assert.equal(days(`10% off for members ${text}`), is, text)
  assert.equal(days("10% off this weekend", new Date("2027-01-03T10:00:00Z")), "2027-01-02 2027-01-03", "on a Sunday: the weekend we are in")
})

test("without a year it is the first such period that is not over", () => {
  assert.equal(days("from 28 December until 3 January"), "2026-12-28 2027-01-03")
  assert.equal(days("December 31 through January 2"), "2026-12-31 2027-01-02")
  assert.equal(days("from 2 May to 5 May"), "2027-05-02 2027-05-05")
  assert.equal(days("on 5 January"), "2027-01-05 2027-01-05")
})

test("a number of days counts from the day that is named, not from today", () => {
  assert.equal(days("10% off for members for 32 days starting 2 Jan 2027"), "2027-01-02 2027-02-02")
  assert.equal(days("starting tomorrow for 3 days"), "2026-12-31 2027-01-02")
  assert.equal(days("from today until 3 January"), "2026-12-30 2027-01-03")
})

test("today with its date is one day: our own client agent asked it like this on 19 December 2026 and got one day", () => {
  const then = new Date("2026-12-19T08:00:00Z")
  assert.equal(days("Set up a 15% discount for members only, from today Saturday 19 December 2026 00:00 to Monday 21 December 2026 23:59, shown in the Harbour Fresh shop.", then), "2026-12-19 2026-12-21")
  assert.equal(days("10% off for members from tomorrow, 31 December until 2 January"), "2026-12-31 2027-01-02")
  assert.equal(days("10% off for members from today, 31 December until 2 January"), null, "today is the 30th")
})

test("what can mean two things, or is not whole, is asked and never guessed", () => {
  for (const [text, why] of [
    ["starting tomorrow", /no end/], ["from 5 January", /no end/], ["until 5 January", /no start/], ["from next week", /no end/], ["for 30 days starting Monday", /not from which day|day of the week/],
    ["from 04/01/2027 to 05/01/2027", /day from the month/], ["from 31 February until 3 March", /does not exist/], ["Monday 12 January until Sunday 17 January", /is a Tuesday/],
    ["from 17 January 2027 until 11 January 2027", /end comes before/], ["from 5 to 9 January 2025", /in the past/], ["9 and 20 January", /separate days/],
    ["for 30 days starting today, and then for 30 days more", /more than one length/], ["next week except the weekend", /first and the last day/], ["the week after next", /first and the last day/],
    ["this weekend, from Friday", /day of the week/], ["today from 9:00 until 17:00", /whole days/], ["from 11 January until 17 January 00:00", /whole days/], ["from 2027-01-11T00:00:00Z to 2027-01-17T00:00:00Z", /whole days/], ["this weekend and next weekend", /more than one period/], ["this weekend, 9 and 10 January", /do not agree/],
    ["", /./], ["in January", /./], ["next month", /./], ["forever", /./],
  ]) {
    const r = readPeriod(`10% off for members ${text}`, now)
    assert.equal(r.period, null, text)
    assert.match(r.question, /^From when until when\?/, text)
    assert.match(r.question, why, text)
  }
})

test("a day that is not about the period does not take its place", () => {
  assert.equal(days("Please do this today: 10% off for members next weekend"), "2027-01-09 2027-01-10")
  assert.equal(days("Last week went well. 10% off for members next weekend"), "2027-01-09 2027-01-10")
  assert.equal(days("10% off for members this weekend (2-3 Jan 2027)"), "2027-01-02 2027-01-03")
  assert.equal(days("Update FRESH-MEMBERS-10-20270109-TO1T, 10% off this weekend"), "2027-01-02 2027-01-03")
})

test("what customers pay is not the discount", () => {
  for (const text of ["Pay 70% of the normal price for members", "Members pay 70% this weekend", "Leden betalen 70% van de normale prijs", "everything for 70% of the price", "members should pay only 70% of what they normally pay", "reduce prices for members to 70%", "the price goes down to 70%", "Charge members 70%"])
    assert.equal(off(text), 30, text)
  for (const text of ["70% off", "Give members 70% off the normal price", "70% of the price off", "pay 70% less than the normal price", "70% van de prijs af", "lower prices by 70%", "70 percent korting", "a discount of 70%", "korting van 70%"])
    assert.equal(off(text), 70, text)
})

test("a figure that is not the discount is left alone, and two discounts are a question", () => {
  assert.equal(off("Target 55% retention: give 25% off for members"), 25)
  assert.equal(off("25% off Dark chocolate 72% 100g"), 25)
  assert.equal(off("10% for members next weekend"), 10, "a figure alone is the discount, as before")
  for (const text of ["25% off for everyone plus an extra 15% off for members", "20% off, no, make it 15%", "20-30% off", "between 20% and 25% off", "20% or 25% off"]) {
    const r = readPercentage(text)
    assert.equal(r.value, null, text)
    assert.match(r.question, /^How much discount, as a percentage\? I read/, text)
  }
  for (const text of ["€15 off", "half price", "0% off", "1000% off", "pay 120% of the price"]) assert.equal(off(text), null, text)
})

test("the agent's plan holds what was read, and asks for what was not", async () => {
  const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url)))
  const requester = { team: "marketing", brand: "fresh", sales_channel_id: "sc_1" }
  const run = async (text) => decide({ text, agent: null, answers: { ...(await judge(text)).answers, asks_discount: 0.95, names_products: 0.05 }, requester, contract, now })
  const d = await run("Members pay 70% of the normal price from 11 January 2027 until 17 January 2027")
  assert.equal(d.verdict, "accept")
  const { campaign, application_method } = d.plan.at(-1).body
  assert.deepEqual([application_method.value, campaign.starts_at, campaign.ends_at], [30, "2027-01-11T00:00:00+01:00", "2027-01-17T23:59:59+01:00"])
  const q = await run("20-30% off for members starting tomorrow")
  assert.equal(q.verdict, "questions")
  assert.equal(q.questions.length, 2)
  const typed = decide({ agent: { intent: "create_discount", percentage: 10, audience: "Members", period: { phrase: "from 11 January until 17 January" } }, answers: null, requester, contract, now })
  assert.equal(typed.understood.period.ends_at, "2027-01-17T23:59:59+01:00")
})
