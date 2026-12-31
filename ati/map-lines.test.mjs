/** The settings of one line of the map: stricter than the part, for one kind of asker (cockpit.mjs, map.mjs). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEFAULTS, DOES, LINES, checked, cockpitPage, forLine, makeCockpit, replay } from "./cockpit.mjs"
import { againstRules, decide } from "./decide.mjs"
import { MAP, mapView } from "./map.mjs"
import { runPage } from "./page-harness.mjs"

const NOW = new Date("2026-12-31T12:00:00Z")
const expert = { name: "Anna", expert: true }
const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url), "utf8"))
const partner = { kind: "agent" }, team = { kind: "team", team: "promotions" }
const fresh = (settings) => { const file = join(mkdtempSync(join(tmpdir(), "lines-")), "cockpit.json"); if (settings) writeFileSync(file, JSON.stringify({ settings, history: [] })); return file }

test("a line starts with the part's settings; a stricter one holds for that asker only", () => {
  const c = makeCockpit({ now: () => NOW })
  assert.deepEqual(c.along(partner), { does: 2, bands: { low: 0.3, high: 0.7 } })
  assert.equal(c.set({ lines: { client: { does: 1, sure: 0.85 } } }, expert).status, 200)
  assert.deepEqual(c.along(partner), { does: 1, bands: { low: 0.3, high: 0.85 } })
  assert.deepEqual(c.along(team), { does: 2, bands: { low: 0.3, high: 0.7 } })
  assert.equal(c.undo(expert).status, 200)
  assert.deepEqual(c.get(), DEFAULTS)
})

test("a line is never looser than the part: it is refused when asked, and the part holds when it became stricter later", () => {
  assert.equal(checked({ does: 1, lines: { team: { does: 2 } } }).ok, false)
  assert.equal(checked({ lines: { team: { sure: 0.6 } } }).ok, false)
  for (const bad of [{ other: { does: 1 } }, { constructor: {} }, { team: { does: 1.5 } }, { team: { does: "1" } }, { team: { sure: NaN } }, { team: { sure: 0.99 } }, { team: null }, [], null, "x"]) assert.equal(checked({ lines: bad }).ok, false, JSON.stringify(bad))
  const file = fresh(), c = makeCockpit({ file, now: () => NOW })
  c.set({ lines: { client: { does: 1, sure: 0.8 } } }, expert)
  c.set({ does: 0, sure: 0.9 }, expert)
  assert.deepEqual(forLine(c.get(), "client"), { does: 0, sure: 0.9, doubt: 0.3 })
  assert.deepEqual(makeCockpit({ file }).get(), c.get(), "the same after a restart")
  c.set({ does: 2, sure: 0.7 }, expert)
  assert.deepEqual(forLine(c.get(), "client"), { does: 1, sure: 0.8, doubt: 0.3 }, "and the line's own come back when the part is loosened")
})

test("the same as the part is no setting of its own, and lines that cannot be read take no slider with them", () => {
  assert.deepEqual(checked({ lines: { team: { does: 2, sure: 0.7 } } }).settings.lines, LINES)
  assert.deepEqual(checked({ lines: { team: { does: null, sure: null } } }, { ...DEFAULTS, lines: { ...LINES, team: { does: 0, sure: 0.9 } } }).settings.lines, LINES)
  const c = makeCockpit({ file: fresh({ sure: 0.8, doubt: 0.3, does: 1, lines: { team: { does: 7 } } }) })
  assert.deepEqual([c.get().sure, c.get().does, c.get().lines], [0.8, 1, LINES])
})

test("the look back tries a line on the requests that came along it", () => {
  const e = (requester) => ({ at: NOW.toISOString(), request: { text: "Which promotions run now?" }, requester, judge: { answers: { asks_discount: 0.02, asks_read: 0.75, asks_personal_data: 0.01, contradictory: 0.01 } } })
  const got = replay([e({ ...team }), e({ ...team, kind: "agent" })], checked({ lines: { client: { sure: 0.85 } } }).settings, { decide, contract })
  assert.deepEqual([got.looked, got.same, got.moved.length, got.moved[0].to], [2, 1, 1, "to a person"])
})

test("the rules a team confirmed are weighed with the numbers of that line", () => {
  const rule = [{ statement: "R" }]
  assert.equal(againstRules(rule, [0.75]).verdict, "refused")
  assert.equal(againstRules(rule, [0.75], { low: 0.3, high: 0.85 }).verdict, "people")
})

test("on the page a line has its own sliders, which cannot go looser, and every click shows", async () => {
  const c = makeCockpit({ now: () => NOW })
  c.set({ lines: { client: { does: 1, sure: 0.85 } } }, expert)
  const html = cockpitPage({ settings: c.get(), history: c.history(), map: mapView({ contract, now: NOW }), nonce: "n" })
  assert.match(html, /Partners and customers, who handles a request as the part → 1, Partners and customers, sure enough as the part → 0\.85/)
  assert.match(html, /id="l-client-does" min="0" max="2" step="1" value="1" disabled/)
  assert.match(html, /id="l-client-sure" min="0\.7" max="0\.95" step="0\.05" value="0\.85" disabled/)
  assert.ok(html.includes(`Partners and customers: ${DOES[1]}`))
  assert.doesNotMatch(html, /undefined|NaN/)
  const me = { status: 200, body: { person: { name: "Anna", expert: true } } }
  const answers = { "/ati/cockpit/replay": { looked: 4, same: 3, moved: [] }, "/ati/cockpit/set": { message: "Set." } }
  for (const id of MAP.asks.map((a) => a.id)) for (const b of ["look", "apply", "follow"]) for (const how of ["ok", "refused", "down"]) {
    const page = runPage(html, { stored: "cookie", answer: (p) => (p === "/ati/desk/me" ? me : how === "down" ? "down" : how === "ok" ? { status: 200, body: answers[p] } : { status: 403, body: { error: "No." } }) })
    await page.settle()
    assert.equal(page.$(`l-${id}-sure`).disabled, false)
    page.$(`l-${id}-does`).value = "1"; page.$(`l-${id}-sure`).value = "0.8"
    const { before, during, after } = await page.press(page.$(`${b}-${id}`))
    assert.notEqual(before, during, `${b}: nothing shows at once`); assert.notEqual(during, after, `${b}: nothing shows after`)
    const sent = page.calls.find(([p]) => p.startsWith("/ati/cockpit"))[1].lines
    assert.deepEqual(sent, { [id]: b === "follow" ? { does: null, sure: null } : { does: 1, sure: 0.8 } })
  }
})

test("on the running server a stricter line for the teams sends a team's change to a person, and one for partners does not", async () => {
  const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)))
  const shop = createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(req.url.startsWith("/auth") ? { token: "t" } : { user: { id: "u", metadata: { team: "brand", brand: "fresh" } }, promotions: [], campaigns: [] })) })
  const shopPort = await listen(shop)
  const ask = async (lines) => {
    const spare = createServer(), port = await listen(spare)
    await new Promise((r) => spare.close(r))
    const file = fresh({ sure: 0.7, doubt: 0.3, does: 2, lines })
    const env = { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: `http://127.0.0.1:${shopPort}`, RULES_JUDGE_FIXTURE: "0", COCKPIT_FILE: file, ACTS_FILE: `${file}.acts`, STOP_FILE: `${file}.stop` }
    const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env, stdio: "ignore" })
    try {
      for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/ati/roles`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
      const agent = { intent: "create_discount", percentage: 10, audience: "everyone", period: { starts_at: "2030-01-05T00:00:00+01:00", ends_at: "2030-01-07T00:00:00+01:00" } }
      return await (await fetch(`http://127.0.0.1:${port}/ati/request`, { method: "POST", body: JSON.stringify({ role: "fresh-marketing", agent }) })).json()
    } finally { server.kill() }
  }
  try {
    const [strict, other] = await Promise.all([ask({ team: { does: 1 } }), ask({ client: { does: 1 } })])
    assert.equal(strict.verdict, "people"); assert.match(strict.reason, /a change goes to a person/)
    assert.equal(other.needs_confirmation, true, JSON.stringify(other))
  } finally { shop.close() }
})
