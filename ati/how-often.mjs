/**
 * How often the QA agent works, set in the cockpit (Martijn, 30 Dec 2026):
 *   runs     how often a day it runs its tests
 *   thinks   how often a day the smaller model thinks up new tests (thought-up-tests.mjs); 0 is never
 *
 * The server's timer starts the QA agent every hour, so 24 times a day is the most. Set lower, it looks at the clock
 * when it is started, and stops at once when it is not yet time. After a change of the system it always runs: it then
 * finds an AI layer that started after its last report.
 *
 * The limits hold the day's budget of the relay: 300 calls a day for background work, for each server.
 */
import { existsSync, readFileSync } from "node:fs"

export const RUNS = [1, 2, 3, 4, 6, 8, 12, 24]
export const THINKS = [0, 1, 2, 3, 4, 6, 8]
export const OFTEN = Object.freeze({ runs: 24, thinks: 2 })

// What it takes, from the relay's log of 28 to 30 Dec 2026, on Haiku 5.5 at Anthropic's list price ($0.10 and $0.50 for a
// million tokens in and out). A run: the explorer's question and two or three of the client agents. Not in it: the parts
// with a clock of their own (the test sets, the attacker), which cost the same at every setting from 4 runs a day.
const RUN = { calls: 4, cost: 0.002 }, GO = { calls: 1, cost: 0.0035 }
export const BUDGET = 300

const HOUR = 36e5
// Half an hour less than the time between two rounds: the timer comes up to two minutes late, never on the second.
export const between = (times) => (times > 0 ? (24 / times - 0.5) * HOUR : Infinity)

/** The settings as the cockpit keeps them. What cannot be read is as it was before there was a setting. */
export function howOften(file = new URL("./cockpit.json", import.meta.url)) {
  let kept = {}
  try { if (existsSync(file)) kept = JSON.parse(readFileSync(file, "utf8"))?.settings ?? {} } catch { /* the settings it started with */ }
  return { runs: RUNS.includes(kept.runs) ? kept.runs : OFTEN.runs, thinks: THINKS.includes(kept.thinks) ? kept.thinks : OFTEN.thinks }
}

/** Whether it is time to run. `last`: when the last report was made; `started`: since when the AI layer runs, null when unknown. */
export function timeToRun({ runs, last, started, now }) {
  const was = Date.parse(last ?? ""), up = Date.parse(started ?? ""), at = new Date(now).getTime()
  if (!Number.isFinite(was) || !Number.isFinite(up)) return true
  return up > was || at - was >= between(runs)
}

/** It thinks up tests during a run, so never more often than it runs. */
export const cost = ({ runs, thinks }) => {
  const goes = Math.min(runs, thinks)
  return { goes, calls: runs * RUN.calls + goes * GO.calls, dollars: runs * RUN.cost + goes * GO.cost }
}

const times = (n) => (n === 0 ? "Never" : n === 1 ? "Once a day" : n === 2 ? "Twice a day" : `${n} times a day`)
export const runsSay = (n) => (n === 24 ? "24 times a day: every hour" : times(n)) + "."
export const thinksSay = (n) => (n === 0 ? "Never. The tests it thought up before stay." : `${times(n)}, 20 tests each time.`)
export function costSays(settings) {
  const c = cost(settings)
  return `This costs about $${c.dollars.toFixed(3)} a day for the AI model, at list price, and about ${c.calls} of the ${BUDGET} calls a day there are for work in the background.`
    + (settings.thinks > settings.runs ? ` New tests are thought up during a run, so at most ${times(settings.runs).toLowerCase()}.` : "")
}
