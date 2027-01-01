import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { MAP, CARDS, cameAlong, cameSays, columnOf, lineOf, mapView, stateOf } from "./map.mjs"
import { AGENTS } from "./acts.mjs"
import { cockpitPage, DEFAULTS } from "./cockpit.mjs"
import { runPage } from "./page-harness.mjs"

const NOW = new Date("2026-12-31T12:00:00Z")
const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url), "utf8"))
const rule = { id: "max-percentage" }
const view = (over = {}) => mapView({ contract, rules: [rule], audit: [], now: NOW, ...over })
const page = (over = {}) => cockpitPage({ settings: { ...DEFAULTS }, map: view(), nonce: "n", ...over })
const part = (id) => MAP.parts.find((p) => p.id === id)

test("the file with the map is whole: each part once and on the map, each link and line between parts there are", () => {
  const ids = [...MAP.parts, ...MAP.asks].map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[a-z][a-z-]*$/)
  for (const p of MAP.parts) {
    assert.ok(p.evolution >= 0 && p.evolution <= 1 && p.visibility >= 0 && p.visibility <= 1, p.id)
    if (p.opens) assert.ok(Object.hasOwn(CARDS, p.opens), p.id)
  }
  for (const [a, b] of [...MAP.links, ...MAP.asks.map((x) => [x.from, x.to])]) assert.ok(part(a) && part(b) && a !== b, `${a} > ${b}`)
  assert.equal(columnOf(part("opportunity")), "Genesis", "Martijn placed it there on 30 December 2026")
  assert.equal(columnOf({ evolution: 1 }), "Commodity")
})

test("every agent that acts stands on the map, or the file says why not: a new agent cannot be forgotten", () => {
  const on = MAP.parts.flatMap((p) => p.agents ?? [])
  assert.equal(new Set(on).size, on.length)
  assert.deepEqual([...on, ...Object.keys(MAP.agents_not_on_it)].sort(), Object.keys(AGENTS).sort())
})

test("what is wrapped comes from the system: the calls the agent knows, and the rules kept as data", () => {
  const states = (over) => Object.fromEntries(view(over).parts.map((p) => [p.id, p.state]))
  for (const p of MAP.parts) assert.ok(!(p.paths && p.state), `${p.id}: the system says it, the file does not`)
  assert.equal(states().guardrails, "being reshaped")
  assert.match(page(), /id="m-guardrails"[^>]*><p[^>]*>Being reshaped · /, "step 3 of the method is called Reshape since 1 January 2027")
  assert.equal(states({ rules: [] }).guardrails, "wrapped")
  assert.equal(states({ contract: { operations: {} } }).prices, "untouched")
  assert.equal(stateOf(part("prices"), { contract: { operations: { "/admin/price-lists": ["get"] } }, rules: [] }), "wrapped")
  assert.equal(states().storefront, "untouched")
})

test("what came along a line: the last 30 days, a partner apart from the teams, without the QA agent and the try-outs", () => {
  const e = (kind, verdict, over = {}) => ({ at: "2026-12-30T10:00:00Z", request: { text: "x" }, requester: { kind }, verdict, source: "visitor", ...over })
  const came = cameAlong([e("team", "accept"), e("team", "refused"), e("agent", "people"), e("team", "accept", { source: "tester" }), e("team", "accept", { source: "sandbox" }), e("team", "accept", { at: "2026-11-01T10:00:00Z" }), { at: "2026-12-30T10:00:00Z", note: "no request" }], NOW)
  assert.deepEqual([came.team.asked, came.team.accept, came.team.refused, came.client.asked, came.client.people], [2, 1, 1, 1, 1])
  assert.equal(cameSays(came.client), "In the last 30 days 1 request came this way: 1 to a person.")
  assert.match(cameSays(undefined), /^No request/)
  assert.equal(lineOf({ kind: "agent" }), "client")
})

test("a setting stands on the page once: the map takes the card beside it and puts it back in the list", async () => {
  const html = page()
  for (const id of [...Object.keys(CARDS), "sure", "runs", "w-far", ...Object.values(MAP.parts).map((p) => `g-${p.id}`)]) assert.equal(html.split(`id="${id}"`).length, 2, id)
  assert.doesNotMatch(html, /undefined|NaN/)
  const p = runPage(html)
  const slot = p.$("map-slot").children, beside = () => slot.at(-1)?.id
  assert.equal(beside(), "sliders", "it starts at the part with an agent")
  assert.equal(p.$("m-promotions").hidden, false)
  for (const [id, card] of [["qa", "qa"], ["opportunity", "watch"]]) {
    const { before, during } = await p.press(p.$(`g-${id}`))
    assert.notEqual(before, during, `${id}: the click shows nothing`)
    assert.equal(beside(), card)
    assert.equal(p.$(`m-${id}`).hidden, false)
    assert.equal(p.$(`away-${card}`).hidden, false)
  }
  assert.equal(p.$("m-promotions").hidden, true)
  await p.press(p.$("g-storefront"))
  assert.equal(p.$("home-watch").children.at(-1).id, "watch", "a part without settings sends the card back to the list")
  assert.equal(p.$("away-watch").hidden, true)
  assert.equal(p.$("g-opportunity").getAttribute("aria-pressed"), "false")
})

test("the keyboard opens a part too, and the address keeps the choice after a change", async () => {
  const p = runPage(page(), { hash: "#at-qa" })
  assert.equal(p.$("m-qa").hidden, false)
  let held = false
  p.$("g-typesafe").on.keydown({ key: "Enter", preventDefault() { held = true } })
  assert.ok(held)
  assert.equal(p.$("m-typesafe").hidden, false)
  assert.equal(runPage(page(), { hash: "#at-constructor" }).$("m-promotions").hidden, false)
})

test("the coloured lines follow who handles a request, and the words of the file are shown as words", () => {
  assert.match(page({ settings: { ...DEFAULTS, does: 0 } }), /A person handles everything<\/span>/)
  const bad = view(); bad.parts = bad.parts.map((p) => ({ ...p, label: `${p.label}<script>` }))
  assert.doesNotMatch(page({ map: bad }), /storefront<script>/)
})
