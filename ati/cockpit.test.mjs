import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { makeCockpit, checked, heldBy, replay, cockpitPage, DEFAULTS, DOES } from "./cockpit.mjs"
import { decide } from "./decide.mjs"
import { WATCH } from "./watch.mjs"

const NOW = new Date("2026-12-23T10:00:00Z")
const expert = { name: "Anna", expert: true }
const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url)))

test("the cockpit starts where the system was: 0.70, 0.30, and the AI prepares changes within the rules", () => {
  const c = makeCockpit({ now: () => NOW })
  assert.deepEqual(c.get(), { sure: 0.7, doubt: 0.3, does: 2, runs: 24, thinks: 2, watch: WATCH, lines: { team: { does: null, sure: null }, client: { does: null, sure: null } } })
  assert.deepEqual(c.bands(), { low: 0.3, high: 0.7 })
})

test("only an expert moves a slider; anyone else is told so and nothing changes", () => {
  const c = makeCockpit({ now: () => NOW })
  assert.equal(c.set({ sure: 0.9 }, { name: "Bo" }).status, 403)
  assert.equal(c.set({ sure: 0.9 }, null).status, 403)
  assert.equal(c.undo({ name: "Bo" }).status, 403)
  assert.deepEqual(c.get(), DEFAULTS)
})

test("a change holds at once, is kept with who made it and what it was, and one step back restores it", () => {
  const c = makeCockpit({ now: () => NOW })
  assert.equal(c.set({ sure: 0.85, does: 1 }, expert).status, 200)
  assert.deepEqual(c.bands(), { low: 0.3, high: 0.85 })
  assert.deepEqual(c.history()[0], { at: NOW.toISOString(), by: "Anna", what: "changed the cockpit", before: { ...DEFAULTS }, after: { ...DEFAULTS, sure: 0.85, does: 1 } })
  assert.equal(c.undo(expert).status, 200)
  assert.deepEqual(c.get(), DEFAULTS)
  assert.equal(c.history().length, 2, "going back is a change too, and is kept")
  assert.equal(c.set({ sure: 0.7 }, expert).message, "Nothing changed: these are the settings it has already.")
})

test("a slider cannot leave its range, and takes numbers only", () => {
  for (const bad of [{ sure: 0.5 }, { sure: 1 }, { doubt: 0 }, { doubt: 0.5 }, { does: 3 }, { does: 1.5 }, { sure: "0.8" }, { sure: NaN }]) assert.equal(checked(bad).ok, false, JSON.stringify(bad))
  assert.deepEqual(checked({ sure: 0.849 }).settings.sure, 0.85)
})

test("who handles a request: set lower, what the rules would let through goes to a person", () => {
  const yes = { verdict: "accept", plan: [] }
  assert.equal(heldBy(2, yes, true), null)
  assert.equal(heldBy(1, yes, false), null, "a question is still answered")
  assert.equal(heldBy(1, yes, true).verdict, "people")
  assert.equal(heldBy(0, yes, false).verdict, "people")
  assert.equal(heldBy(0, { verdict: "refused" }, true), null, "what was refused stays refused")
})

test("the real decision follows the bands: a request TypeSafe is 0.75 sure of goes ahead at 0.70 and to a person at 0.85", () => {
  const answers = { asks_discount: 0.02, asks_read: 0.75, asks_personal_data: 0.01, contradictory: 0.01 }
  const ask = (bands) => decide({ text: "Which promotions run now?", agent: null, answers, requester: { team: "promotions" }, contract, bands }).verdict
  assert.equal(ask({ low: 0.3, high: 0.7 }), "accept")
  assert.equal(ask({ low: 0.3, high: 0.85 }), "people")
})

test("replay says what other settings would have done to requests that really came in, without asking TypeSafe again", () => {
  const entry = (text, read) => ({ at: NOW.toISOString(), request: { text }, requester: { team: "promotions" }, judge: { answers: { asks_discount: 0.02, asks_read: read, asks_personal_data: 0.01, contradictory: 0.01 } } })
  const entries = [entry("Which promotions run now?", 0.75), entry("Show the campaigns of this month.", 0.95), { request: { agent: {} }, judge: { answers: null } }, { request: { text: "x" }, judge: { answers: {}, unreachable: true } }]
  const got = replay(entries, { sure: 0.85, doubt: 0.3, does: 2 }, { decide, contract })
  assert.equal(got.looked, 2)
  assert.equal(got.same, 1)
  assert.deepEqual(got.moved, [{ from: "goes ahead", to: "to a person", count: 1, examples: ["Which promotions run now?"] }])
  const all = replay(entries, { sure: 0.7, doubt: 0.3, does: 0 }, { decide, contract })
  assert.equal(all.moved[0].count, 2, "with everything to a person both would have gone to a person")
})

test("the page shows the settings, the changes and what is not a setting; its own script runs and leaves the sliders locked for a guest", () => {
  const c = makeCockpit({ now: () => NOW })
  c.set({ does: 1 }, expert)
  const page = cockpitPage({ settings: c.get(), history: c.history(), nonce: "n" })
  assert.ok(page.includes(DOES[1]))
  assert.match(page, /who handles a request 2 → 1/)
  assert.match(page, /code produces it, not AI/)
  assert.equal((page.match(/type="range"[^>]*disabled/g) ?? []).length, 11, "five sliders, and six on the card What we watch")
  const script = /<script nonce="n">([\s\S]*?)<\/script>/.exec(page)[1]
  const el = () => ({ disabled: true, hidden: true, value: "1", textContent: "", addEventListener() {}, appendChild() {} })
  const els = {}
  const doc = { getElementById: (id) => (els[id] ??= el()), createElement: el }
  new Function("document", "location", "localStorage", "history", "fetch", script)(doc, { hash: "", pathname: "/ati/cockpit" }, { getItem: () => null, setItem() {} }, { replaceState() {} }, async () => ({ ok: false, json: async () => ({}) }))
  assert.equal(els.apply?.disabled ?? true, true)
})
