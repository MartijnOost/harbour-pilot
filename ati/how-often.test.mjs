import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { BUDGET, OFTEN, RUNS, THINKS, between, cost, costSays, howOften, timeToRun } from "./how-often.mjs"
import { LINES, checked, cockpitPage, makeCockpit } from "./cockpit.mjs"
import { WATCH } from "./watch.mjs"

const START = Date.parse("2026-12-30T00:00:00Z"), HOUR = 36e5
const expert = { name: "Anna", expert: true }
const at = (ms) => new Date(ms).toISOString()

test("every setting gives that many runs a day on a timer that starts every hour, up to two minutes late", () => {
  for (const runs of RUNS) {
    let last = at(START), n = 0
    for (let h = 1; h <= 240; h++) {
      const now = at(START + h * HOUR + ((h * 37) % 120) * 1000)
      if (timeToRun({ runs, last, started: at(START - HOUR), now })) { last = now; n++ }
    }
    assert.equal(n, runs * 10, `${runs} a day`)
  }
})

test("after a change of the system it runs whatever the setting is, and once", () => {
  const started = at(START + HOUR), now = at(START + HOUR + 6e4)
  assert.equal(timeToRun({ runs: 1, last: at(START), started, now }), true)
  assert.equal(timeToRun({ runs: 1, last: now, started, now: at(START + 2 * HOUR) }), false)
})

test("without an earlier report, or when nobody can say since when the system runs, it runs", () => {
  assert.equal(timeToRun({ runs: 1, last: null, started: at(START), now: at(START + 1) }), true)
  assert.equal(timeToRun({ runs: 1, last: at(START), started: null, now: at(START + 1) }), true)
})

test("twice a day thinking up tests is what it was; never is never", () => {
  assert.equal(between(OFTEN.thinks), 11.5 * HOUR)
  assert.equal(between(0), Infinity)
})

test("the settings are read from what the cockpit keeps; what is not there or not right is as it was before", () => {
  const file = join(mkdtempSync(join(tmpdir(), "often-")), "cockpit.json")
  assert.deepEqual(howOften(file), OFTEN)
  for (const text of ["{", JSON.stringify({ settings: { sure: 0.7 } }), JSON.stringify({ settings: { runs: 5, thinks: "2" } })]) { writeFileSync(file, text); assert.deepEqual(howOften(file), OFTEN) }
  const c = makeCockpit({ file, now: () => new Date(START) })
  assert.equal(c.set({ runs: 4, thinks: 0 }, { name: "Bo" }).status, 403)
  assert.match(c.set({ runs: 4, thinks: 0 }, expert).message, /next round/)
  assert.deepEqual(howOften(file), { runs: 4, thinks: 0 })
  assert.equal(c.undo(expert).status, 200)
  assert.deepEqual(howOften(file), OFTEN)
})

test("only the stops exist, and the most of both stays well within the day's budget for work in the background", () => {
  for (const bad of [{ runs: 0 }, { runs: 48 }, { runs: 5 }, { runs: "4" }, { thinks: 24 }, { thinks: -1 }, { thinks: NaN }]) assert.equal(checked(bad).ok, false, JSON.stringify(bad))
  assert.ok(cost({ runs: Math.max(...RUNS), thinks: Math.max(...THINKS) }).calls < BUDGET / 2)
  assert.equal(cost({ runs: 1, thinks: 8 }).goes, 1, "it thinks during a run")
  assert.match(costSays({ runs: 1, thinks: 8 }), /at most once a day/)
})

test("a step back over a change from before these settings leaves them as they are", () => {
  const file = join(mkdtempSync(join(tmpdir(), "often-")), "cockpit.json")
  writeFileSync(file, JSON.stringify({ settings: { sure: 0.8, doubt: 0.3, does: 2 }, history: [{ at: at(START), by: "Anna", what: "changed the cockpit", before: { sure: 0.7, doubt: 0.3, does: 2 }, after: { sure: 0.8, doubt: 0.3, does: 2 } }] }))
  const c = makeCockpit({ file, now: () => new Date(START) })
  assert.deepEqual(c.get(), { sure: 0.8, doubt: 0.3, does: 2, ...OFTEN, watch: WATCH, lines: LINES })
  c.undo(expert)
  assert.deepEqual(c.get(), { sure: 0.7, doubt: 0.3, does: 2, ...OFTEN, watch: WATCH, lines: LINES })
  assert.doesNotMatch(cockpitPage({ settings: c.get(), history: c.history() }), /undefined|NaN/)
})

test("the page shows both settings with what they cost, and the change in words", () => {
  const c = makeCockpit({ now: () => new Date(START) })
  c.set({ runs: 8 }, expert)
  const page = cockpitPage({ settings: c.get(), history: c.history() })
  assert.match(page, /8 times a day\./)
  assert.match(page, /about \$0\.023 a day/)
  assert.match(page, /test runs a day 24 → 8/)
  assert.match(cockpitPage({ settings: c.get(), copy: true }), /at most once a day/)
})

test("the QA agent asks before it starts anything, after the stop button", () => {
  const tester = readFileSync(new URL("./tester.mjs", import.meta.url), "utf8")
  const stop = tester.indexOf("if (isStopped()) return console.log"), often = tester.indexOf("!timeToRun("), first = tester.indexOf('did: "started its checks')
  assert.ok(stop > 0 && stop < often && often < first)
  assert.match(tester, /x-up-since/)
  assert.match(readFileSync(new URL("./server.mjs", import.meta.url), "utf8"), /res\.setHeader\("x-up-since", UP_SINCE\)/)
  assert.match(tester, /thinks: often\.thinks/)
})
