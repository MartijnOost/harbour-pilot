import { test } from "node:test"
import assert from "node:assert/strict"
import { loadExamples, tryExample } from "./rule-examples.mjs"
import { deskView, deskPage } from "./desk.mjs"

const examples = loadExamples()
const NOW = new Date("2026-12-22T12:00:00Z")

/** A shop that adds up running promotions of one brand in periods that touch, or one that checks nothing. */
function shop({ holds }) {
  const running = []
  const admin = async (token, method, path, body) => {
    if (method === "DELETE") { const i = running.findIndex((p) => path.endsWith(p.id)); if (i >= 0) running.splice(i, 1); return { status: 200, json: {} } }
    const channel = body.rules[0].values[0], from = Date.parse(body.campaign.starts_at), to = Date.parse(body.campaign.ends_at)
    const others = running.filter((p) => p.channel === channel && from <= p.to && p.from <= to)
    const sum = body.application_method.value + others.reduce((n, p) => n + p.value, 0)
    if (holds && others.length && sum > 30) return { status: 400, json: { message: `Together with (${others.map((p) => `${p.code}: ${p.value}%`).join(", ")}) this would give ${sum}%.` } }
    const made = { id: `promo_${running.length + 1}_${body.code}`, code: body.code, channel, from, to, value: body.application_method.value }
    running.push(made)
    return { status: 200, json: { promotion: made } }
  }
  return { admin, running, tokens: { fresh: "f", market: "m", platform: "p" }, channels: { fresh: "sc_fresh", market: "sc_market" }, now: NOW }
}

test("every example is a situation, one action and a result, in plain sentences", () => {
  const all = Object.values(examples).flat()
  assert.ok(all.length >= 6)
  for (const e of all) for (const part of [e.situation, e.action, e.result]) assert.match(part, /^[A-Z].{8,200}\.$/, `${e.id}: ${part}`)
  assert.equal(new Set(examples["together-limit"].map((e) => e.id)).size, examples["together-limit"].length)
})

test("on a shop that holds the rule every example is true, and nothing an example made is left behind", async () => {
  const s = shop({ holds: true })
  for (const e of examples["together-limit"]) assert.deepEqual((await tryExample(e, s)).ok, true, e.id)
  assert.equal(s.running.length, 0)
})

test("on a shop that checks nothing, the examples that expect a refusal say so", async () => {
  const s = shop({ holds: false })
  const got = Object.fromEntries(await Promise.all(examples["together-limit"].map(async (e) => [e.id, await tryExample(e, s)])))
  assert.equal(got["above-together"].ok, false)
  assert.equal(got["above-together"].got, "The shop made the promotion.")
  assert.equal(got["a-third"].ok, false)
  assert.equal(got["another-brand"].ok, true)
  assert.equal(s.running.length, 0)
})

test("the desk shows a rule's examples and whether the shop does them", () => {
  const register = { service: { id: "promotions-pricing", label: "Promotions & Pricing" }, rules: [{ id: "together-limit", name: "Maximum discount together", rule: "Promotions together give at most the maximum discount." }] }
  const health = { checks: examples["together-limit"].map((e) => ({ id: `example-together-limit-${e.id}`, status: e.id === "above-together" ? "fail" : "pass", evidence: e.id === "above-together" ? "The shop made the promotion." : null, last_run: "2026-12-22T12:27:00Z" })) }
  const broken = deskPage(deskView({ register, examples, health }))
  assert.match(broken, /Broken<\/span> 1 of 6 examples are not true on the shop/)
  assert.match(broken, /On the shop: The shop made the promotion\./)
  const held = deskPage(deskView({ register, examples, health: { checks: health.checks.map((c) => ({ ...c, status: "pass", evidence: null })) } }))
  assert.match(held, /Held by 6 examples, all true on the shop/)
  assert.match(deskPage(deskView({ register, examples })), /6 examples, not all tried on the shop yet/)
})
