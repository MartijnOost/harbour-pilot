import { test } from "node:test"
import assert from "node:assert/strict"
import { isTrial, removeTrial, removeLeftOver } from "./trials.mjs"
import { loadExamples, tryExample } from "./rule-examples.mjs"

const NOW = new Date("2026-12-22T12:00:00Z")
const again = { tries: 4, pause: 0 }

/** A shop with promotions and campaigns. `answers` may say what happens to a call: a status, "none", or nothing. */
function shop(answers = () => undefined) {
  const promotions = new Map(), campaigns = new Map(), calls = []
  let n = 0
  const admin = async (token, method, path, body) => {
    calls.push(`${method} ${path}`)
    const said = answers(method, path, calls.length)
    if (said === "none") throw new TypeError("fetch failed")
    if (said) return { status: said, json: {} }
    const [, , kind, id] = path.split("?")[0].split("/")
    const held = kind === "promotions" ? promotions : campaigns
    if (method === "GET") {
      const q = new URLSearchParams(path.split("?")[1]), from = Number(q.get("offset"))
      const rows = [...held.values()].map((r) => (kind === "campaigns" ? { ...r, promotions: [...promotions.values()].filter((p) => p.campaign_id === r.id) } : r))
      return { status: 200, json: { [kind]: rows.slice(from, from + Number(q.get("limit"))) } }
    }
    if (method === "DELETE") return { status: held.delete(id) ? 200 : 404, json: {} }
    const c = { id: `c${++n}`, campaign_identifier: body.campaign.campaign_identifier }, p = { id: `p${n}`, code: body.code, campaign_id: c.id }
    campaigns.set(c.id, c); promotions.set(p.id, p)
    return { status: 200, json: { promotion: p } }
  }
  return { admin, promotions, campaigns, calls }
}

test("a shop that restarts during the tidying up: the example removes both promotions and both campaigns when it is back", async () => {
  // As on 29 Dec 2026: every other call finds no shop. The third and the fifth call were the two promotions.
  let deletes = 0
  const s = shop((method) => (method === "DELETE" && deletes++ % 2 === 0 ? "none" : undefined))
  const e = loadExamples()["together-limit"].find((x) => x.id === "another-period")
  const got = await tryExample(e, { admin: s.admin, tokens: { fresh: "f", market: "m", platform: "p" }, channels: { fresh: "a", market: "b" }, now: NOW, again })
  assert.equal(got.ok, true)
  assert.equal(s.promotions.size, 0)
  assert.equal(s.campaigns.size, 0)
})

test("a promotion that cannot be removed keeps its campaign, so it still has an end", async () => {
  for (const status of ["none", 500, 403]) {
    const s = shop((method, path) => (method === "DELETE" && path.includes("/promotions/") ? status : undefined))
    s.promotions.set("p1", { id: "p1", code: "EXAMPLE-NA5I6IYA-11", campaign_id: "c1" }); s.campaigns.set("c1", { id: "c1" })
    assert.equal(await removeTrial(s.admin, "p", s.promotions.get("p1"), again), false)
    assert.equal(s.campaigns.size, 1, String(status))
    assert.equal(s.calls.length, status === 403 ? 1 : 4, "a refusal is not asked again")
  }
})

test("a run begins by removing what an earlier one left, and nothing of anybody else", async () => {
  const s = shop()
  const left = ["EXAMPLE-NA5I6IYA-11", "EXAMPLE-NA5I6IYA-12", "TESTER-NA5I6IYA-3", "EXPLORE-NA5I6IYA-2"]
  const others = ["FRESH-MEMBERS-10-20261228-JHJO", "EXAMPLE", "EXAMPLE-SUMMER-1", "MY-EXAMPLE-NA5I6IYA-11", "TESTER-NA5I6IYA"]
  for (const code of [...others, ...left]) s.promotions.set(code, { id: code, code, campaign_id: null })
  for (let i = 0; i < 230; i++) s.promotions.set(`x${i}`, { id: `x${i}`, code: `MARKET-${i}`, campaign_id: null })
  s.promotions.set("late", { id: "late", code: "EXAMPLE-NA5I6IYB-1", campaign_id: null }) // on the second page
  s.campaigns.set("c1", { id: "c1", campaign_identifier: "example-1824562866034-4" })
  s.campaigns.set("c2", { id: "c2", campaign_identifier: "summer-1824562866034-4" })
  assert.deepEqual((await removeLeftOver(s.admin, "p", again)).sort(), [...left, "EXAMPLE-NA5I6IYB-1"].sort())
  assert.equal(s.promotions.size, others.length + 230)
  assert.deepEqual([...s.campaigns.keys()], ["c2"])
  assert.deepEqual(others.filter((code) => isTrial({ code })), [])
  assert.deepEqual(await removeLeftOver(s.admin, "p", again), [])
})
