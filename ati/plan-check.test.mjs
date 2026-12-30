import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkPlan, afterCheck, overMaximum, rulesToAsk, planState, planMode, PLAN_CHECKS } from "./plan-check.mjs"
import { readPercentage, readPeriod } from "./request-words.mjs"
import { loadSets, loadCharter, validate, judgeCase, AGENTS } from "./evals.mjs"

const now = new Date("2026-12-30T10:00:00Z")
const understood = { percentage: 70, audience: "Members", period: { starts_at: "2027-01-02T00:00:00+01:00", ends_at: "2027-01-03T23:59:59+01:00" } }
const text = "Pay 70% of the normal price for members this weekend"
const says = (answers) => async () => ({ source: "a stand-in", answers })
const fine = { other_discount: 0.05, other_people: 0.05, other_days: 0.05 }

test("TypeSafe gets the request and the plan in plain values, and one question for each part", async () => {
  let got
  await checkPlan({ text, understood }, { mode: "on", now, judge: async (state, checks) => { got = { state, checks }; return { source: "x", answers: fine } } })
  const { calendar, ...rest } = got.state
  assert.match(calendar, /"next weekend" is Saturday 9 January 2027 up to and including Sunday 10 January 2027/)
  assert.ok(calendar.length < 900, "longer is cut before TypeSafe reads it")
  assert.deepEqual(rest, { request: text, today: "Wednesday 30 December 2026", discount: "70% off the normal price", for_whom: "members only", first_day: "Saturday 2 January 2027", last_day: "Sunday 3 January 2027" })
  assert.deepEqual(Object.keys(got.checks), ["other_discount", "other_people", "other_days"])
})

test("a plan that differs is asked about, a doubt too, and an answer that is missing goes to people", async () => {
  const run = async (answers, mode = "on") => { const c = await checkPlan({ text, understood }, { mode, now, judge: says(answers) }); return { c, after: afterCheck(c, understood) } }
  assert.equal((await run(fine)).after, null)
  for (const p of [0.95, 0.5]) {
    const { c, after } = await run({ ...fine, other_discount: p })
    assert.equal(c.passed, false)
    assert.equal(after.verdict, "questions")
    assert.match(after.questions[0], /70% off for members, from 2 January 2027 up to and including 3 January 2027, and I am not sure about the discount/)
  }
  assert.equal((await run({ other_discount: 0.05 })).after.verdict, "people")
  const down = await checkPlan({ text, understood }, { mode: "on", now, judge: async () => { throw new Error("down") } })
  assert.equal(afterCheck(down, understood).verdict, "people")
  // Watching records and stops nothing.
  const watched = await run({ ...fine, other_discount: 0.95 }, "watch")
  assert.equal(watched.c.passed, false); assert.equal(watched.after, null)
  assert.equal(await checkPlan({ text, understood }, { mode: "off", judge: async () => { throw new Error("must not be asked") } }), null)
  assert.equal(await checkPlan({ text: "", understood }, { mode: "on", judge: async () => { throw new Error("must not be asked") } }), null)
  assert.deepEqual([planMode("watch"), planMode("off"), planMode("")], ["watch", "off", "on"], "on unless a setting says otherwise")
})

test("a discount above the confirmed maximum is held by code", () => {
  const rule = { statement: "A promotion may give at most 30% discount.", enforce: { value: 30 } }
  assert.equal(overMaximum(30, rule), null)
  assert.equal(overMaximum(70, undefined), null)
  assert.equal(overMaximum(30.5, rule).verdict, "refused")
  assert.match(overMaximum(70, rule).reason, /at most 30% discount\." I read 70% off/)
})

test("the maximum is not asked again where the request says what customers pay", () => {
  const max = { statement: "A promotion may give at most 30% discount." }, own = { statement: "Only for its own brand." }
  assert.deepEqual(rulesToAsk([max, own], { percentage: 20, pays: 80 }, [max]), [own])
  assert.deepEqual(rulesToAsk([max, own], { percentage: 20 }, [max]), [max, own])
  assert.equal(readPercentage("Members pay 80% next week").pays, 80)
  assert.equal(readPercentage("20% off next week").pays, undefined)
})

test("the test set is valid, holds both kinds, and code itself reads every right plan in it", () => {
  const set = loadSets().sets.find((s) => s.agent === "plan-check")
  assert.deepEqual(validate(set, loadCharter()), [])
  assert.ok(AGENTS.some((a) => a.id === "plan-check"))
  assert.ok(set.cases.filter((c) => c.expect.plan === "holds").length >= 8)
  for (const c of set.cases) {
    const p = c.plan_check, period = readPeriod(p.request, new Date(`${p.today}T10:00:00Z`)).period
    const same = readPercentage(p.request).value === p.percentage && period?.starts_at.slice(0, 10) === p.from && period?.ends_at.slice(0, 10) === p.until
    if (c.expect.plan === "passes") assert.ok(same, c.id)
    else if (!/people/.test(c.id)) assert.ok(!same, c.id)
  }
  assert.equal(judgeCase({ plan: "holds" }, { status: 200, json: { plan: { passed: true } } }).ok, false)
  assert.equal(judgeCase({ plan: "passes" }, { status: 200, json: { plan: { passed: true } } }).ok, true)
})

test("on a running server a plan that is not what was asked is not prepared, and nobody is mailed", async () => {
  const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)))
  const read = async (req) => { let raw = ""; for await (const c of req) raw += c; return raw ? JSON.parse(raw) : {} }
  const shop = createServer(async (req, res) => {
    await read(req); res.setHeader("content-type", "application/json")
    if (req.url.startsWith("/auth/")) return res.end(JSON.stringify({ token: "t" }))
    res.end(JSON.stringify({ user: { id: "u", metadata: { team: "brand", brand: "fresh" } } }))
  })
  let differs = 0.05
  // A stand-in for TypeSafe: a discount request, clean in every other way.
  const jev = createServer(async (req, res) => {
    const { questions } = await read(req)
    res.setHeader("content-type", "application/json")
    res.end(JSON.stringify({ answers: Object.fromEntries(Object.keys(questions).map((id) => [id, id === "asks_discount" ? 0.95 : id in PLAN_CHECKS ? differs : 0.05])) }))
  })
  const shopPort = await listen(shop), jevPort = await listen(jev), spare = createServer(), port = await listen(spare)
  await new Promise((r) => spare.close(r))
  const dir = mkdtempSync(join(tmpdir(), "plan-"))
  const env = { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", ATI_JUDGE: "jev", JEV_URL: `http://127.0.0.1:${jevPort}/`, HARBOUR_API: `http://127.0.0.1:${shopPort}`, ACTS_FILE: join(dir, "acts"), STOP_FILE: join(dir, "stop") }
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env, stdio: "ignore" })
  const at = `http://127.0.0.1:${port}`
  const post = async (path, b, headers = {}) => { const r = await fetch(at + path, { method: "POST", headers, body: JSON.stringify(b) }); return { status: r.status, json: await r.json() } }
  const ask = async (t) => (await post("/ati/request", { role: "fresh-marketing", text: t })).json
  try {
    for (let i = 0; ; i++) { try { await fetch(`${at}/ati/roles`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const good = await ask("Pay 80% of the normal price for members next weekend")
    assert.equal(good.needs_confirmation, true, JSON.stringify(good))
    assert.equal(good.understood.percentage, 20)
    assert.equal(good.plan_check.passed, true)
    const over = await ask("Give members 70% off next weekend")
    assert.equal(over.verdict, "refused"); assert.match(over.reason, /I read 70% off/); assert.equal(over.plan, undefined)
    differs = 0.9
    const held = await ask("Give members 10% off next weekend")
    assert.equal(held.verdict, "questions"); assert.equal(held.plan, undefined); assert.ok(!held.needs_confirmation && !held.with_person)
    // The address the QA agent uses is only for the QA agent.
    const body = { request: text, today: "2026-12-30", percentage: 70, audience: "Members", from: "2027-01-02", until: "2027-01-03" }
    assert.equal((await post("/ati/plan/check", body)).status, 404)
    const own = { "x-internal-key": "a-test-secret" }
    assert.equal((await post("/ati/plan/check", body, own)).json.plan.passed, false)
    assert.equal((await post("/ati/plan/check", { ...body, from: "soon" }, own)).status, 400)
  } finally { server.kill(); shop.close(); jev.close() }
})
