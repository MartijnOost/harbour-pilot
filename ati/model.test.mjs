import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { callModel, effortOf, EFFORT, LEAST, ON_SMALL, ROOM } from "./model.mjs"

const good = { text: "fine", model: "stand-in", usage: { inputTokens: 10, outputTokens: 4 }, stop: "end_turn", cut: false, input_cut: false }
function relay(answer = good, status = 200) {
  const sent = [], warned = []
  return { sent, warned, options: { url: "http://relay.test", key: "k", warn: (line) => warned.push(line), fetchFn: async (url, init) => { sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return { ok: status === 200, status, json: async () => answer } } } }
}
const ask = (more, r) => callModel({ agent: "triage", large: true, system: "s", user: "u", ...more }, r.options)

test("a question goes to the relay with its agent, its thinking time and its tier", async () => {
  const r = relay(), answer = await ask({ max_tokens: 5000 }, r)
  assert.deepEqual(r.sent[0].body, { tier: "talk", size: "small", agent: "triage", effort: "medium", system: "s", user: "u", given: 1, max_tokens: 5000 })
  assert.equal(r.sent[0].headers["x-ati-key"], "k")
  assert.equal(answer.text, "fine"); assert.deepEqual(r.warned, [])
  await callModel({ agent: "ontology", system: "s", user: "u" }, r.options)
  assert.equal(r.sent[1].body.tier, undefined); assert.equal(r.sent[1].body.effort, "medium")
  // Whom the comparison did not cover stays on the larger model.
  await callModel({ agent: "rules-agent", large: true, system: "s", user: "u" }, r.options)
  assert.equal(r.sent[2].body.tier, "talk"); assert.equal(r.sent[2].body.size, undefined)
})

test("a short answer keeps room for the thinking before it", async () => {
  const r = relay(); await ask({ max_tokens: 300 }, r)
  assert.equal(r.sent[0].body.max_tokens, LEAST)
})

test("input that is too long is cut, and the log says how much, without a word of it", async () => {
  const r = relay(), answer = await ask({ fixed: "f".repeat(15000), user: `secret ${"u".repeat(9000)}` }, r)
  assert.equal(r.sent[0].body.fixed.length + r.sent[0].body.user.length, ROOM)
  assert.equal(r.sent[0].body.given, 24007)
  assert.equal(answer.input_cut, true)
  assert.deepEqual(r.warned, ["Model input cut for triage: 19500 of 24007 characters were sent"])
})

test("what the relay itself cut is noticed too", async () => {
  const r = relay({ ...good, input_cut: true }); await ask({}, r)
  assert.match(r.warned[0], /cut for triage by the relay/)
})

test("an answer that was cut off is noticed, and one that never began is an error", async () => {
  const r = relay({ ...good, cut: true })
  assert.equal((await ask({}, r)).cut, true); assert.match(r.warned[0], /answer cut off for triage/)
  await assert.rejects(ask({}, relay({ ...good, text: "", cut: true })), /all its room for thinking/)
  await assert.rejects(ask({}, relay({ ...good, text: "" })), /did not answer/)
})

test("the tokens count all of the input, also what was kept from the call before", async () => {
  const answer = await ask({}, relay({ ...good, usage: { inputTokens: 10, outputTokens: 4, cacheReadInputTokens: 900, cacheWriteInputTokens: 90 } }))
  assert.deepEqual([answer.tokens_in, answer.tokens_cached, answer.tokens_out], [1000, 900, 4])
})

test("the errors keep what the callers look for", async () => {
  await assert.rejects(ask({}, relay({ error: "limit" }, 429)), (e) => e.limit === true && /limit/.test(e.message))
  await assert.rejects(ask({}, relay({ error: "model" }, 502)), (e) => !e.limit && e.message === "model")
  await assert.rejects(callModel({ agent: "triage", system: "s", user: "u" }, { url: "" }), (e) => e.unavailable === true)
})

test("an old relay, which says nothing of cuts, still works", async () => {
  const r = relay({ text: "fine", model: "m", usage: {} })
  assert.equal((await ask({}, r)).cut, false); assert.deepEqual(r.warned, [])
})

test("every agent goes through this one way, and has a thinking time", () => {
  const files = readdirSync(new URL(".", import.meta.url)).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))
  const named = new Set()
  for (const f of files) {
    const text = readFileSync(new URL(f, import.meta.url), "utf8")
    if (f !== "model.mjs") assert.doesNotMatch(text, /(fetch|post)\((process\.env\.)?AGENT_URL/, `${f} goes to the model by itself`)
    for (const [, name] of text.matchAll(/callModel\(\{ agent: "([^"]+)"/g)) named.add(name)
  }
  assert.deepEqual([...named].sort(), Object.keys(EFFORT).sort())
  for (const agent of [...named, "service-explorer", "workshop"]) for (const large of [true, false]) assert.match(effortOf(agent, large), /^(low|medium|high)$/, agent)
  for (const agent of ON_SMALL) assert.ok(EFFORT[agent], agent)
  assert.equal(effortOf("nobody", true), undefined)
})
