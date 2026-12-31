/**
 * One queue for each team, for what the agents ask it (Martijn, 30 Dec 2026): "look for the limits. If the team can't cope
 * anymore, we'll stop". In it: the tests the QA agent proposes, and what the opportunity agent asks (suggestions.mjs).
 * A check that fails is not in it: that is asked whatever waits.
 *
 * How many questions may wait at the same time is the team's room. It has no fixed number a week. It is worked out from
 * when each question was asked and when it was answered, with three numbers an expert sets in the cockpit (watch.mjs):
 *   start   the room a team starts with
 *   quick   the queue was full, and the team answered all of it, each question within this many days: one more may wait
 *   late    a question waits longer than this many days: the room halves, and again after as many days
 * The room is never less than one. Nothing is asked while the queue is full.
 *
 * The queue is two lists of { id, team, at, done, how }: one in the file of the QA agent, which alone writes it, and one in
 * the file with the suggestions, which only the server writes (`suggested` reads it). The room follows both. It is not kept: whoever needs it works it out from the list, so the cockpit can also show it with other numbers.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { serviceOf, standingOf } from "./test-answers.mjs"

export const ROOM = Object.freeze({ start: 3, quick: 7, late: 7 })
export const MOST = 50 // the room never gets larger than this
const KEEP = 2000 // questions kept in the list, the newest
const DAY = 864e5
const ms = (at) => Date.parse(at)
const isAt = (at) => typeof at === "string" && !Number.isNaN(ms(at))

/** The team that answers: one team can own parts with two names. */
export const teamOf = (owner) => serviceOf(owner) ?? String(owner)
export const validEntry = (e) => !!e && typeof e.id === "string" && typeof e.team === "string" && isAt(e.at) && (e.done == null || isAt(e.done))

export const suggestionsFile = () => process.env.SUGGESTIONS_FILE || fileURLToPath(new URL("./suggestions.json", import.meta.url))
/** The opportunity agent's part of the queue. A file that is not there or cannot be read has nothing in it. */
export function suggested(file = suggestionsFile()) {
  try { return (JSON.parse(readFileSync(file, "utf8")).queue ?? []).filter(validEntry) } catch { return [] }
}

/**
 * The list as it is after what people answered and what left by itself. `items` are the tests that are kept,
 * `waits(item)` says whether one still is a question to a person and `owner(item)` whose it is. A question that was asked before there was a list
 * joins it here, and so does one whose answer was taken back: it waits anew from that moment.
 */
export function settled(list, items, { answers = {}, waits, now, owner = (p) => p.owner }) {
  const byId = new Map(items.map((p) => [p.id, p]))
  const next = list.map((e) => {
    if (e.done) return e
    const a = answers[e.id]
    if (standingOf(a) !== "proposed") return { ...e, done: ms(a.at) > ms(e.at) ? a.at : e.at, how: "answered" }
    const p = byId.get(e.id)
    return p && p.asked_at && waits(p) ? e : { ...e, done: now, how: "left" }
  })
  const last = new Map(next.map((e) => [e.id, e]))
  for (const p of items) {
    if (!p.asked_at || p.held === true) continue
    const had = last.get(p.id), a = answers[p.id]
    if (!had) next.push({ id: p.id, team: teamOf(owner(p)), at: p.asked_at, ...(standingOf(a) !== "proposed" ? { done: ms(a.at) > ms(p.asked_at) ? a.at : p.asked_at, how: "answered" } : {}) })
    else if (had.done && waits(p)) next.push({ id: p.id, team: teamOf(owner(p)), at: [p.asked_at, had.done, ...(a?.said === null && isAt(a.at) ? [a.at] : [])].sort((x, y) => ms(y) - ms(x))[0] })
  }
  return next.sort((a, b) => ms(a.at) - ms(b.at)).slice(-KEEP)
}

/** The room of one team, from its own part of the list. Resolves to { room, waiting, oldest, moved }: `moved` is the last time it changed, and why. */
export function roomOf(entries, { start, quick, late } = ROOM, now) {
  const end = ms(now)
  const events = entries.flatMap((e) => [
    { t: ms(e.at), order: 1, ask: true, e },
    // Of one moment: first what ended, then what was asked, then what was asked and answered at once.
    ...(e.done ? [{ t: ms(e.done), order: ms(e.done) === ms(e.at) ? 2 : 0, ask: false, e }] : []),
  ]).filter((x) => x.t <= end).sort((a, b) => a.t - b.t || a.order - b.order)
  let room = start, moved = null, full = false, slow = false, answered = 0, halved = -Infinity
  const waiting = new Map()
  const move = (to, t, why) => { if (to !== room) { moved = { at: new Date(t).toISOString(), from: room, to, why }; room = to } }
  /** What waited too long, up to this moment. */
  const until = (t) => {
    while (waiting.size) {
      const due = Math.max(Math.min(...waiting.values()), halved) + late * DAY
      if (due >= t) return
      slow = true
      if (room === 1) return
      halved = due
      move(Math.max(1, Math.floor(room / 2)), due, `Something waited longer than ${late} ${late === 1 ? "day" : "days"}, so the room halved.`)
      full ||= waiting.size >= room
    }
  }
  for (const { t, ask, e } of events) {
    until(t)
    if (ask) { waiting.set(e, t); full ||= waiting.size >= room; continue }
    waiting.delete(e)
    if (e.how === "answered") { answered++; if (t - ms(e.at) > quick * DAY) slow = true }
    if (waiting.size) continue
    if (full && !slow && answered) move(Math.min(MOST, room + 1), t, `The queue was full and the team answered all of it within ${quick} ${quick === 1 ? "day" : "days"}, so one more may wait.`)
    full = slow = false
    answered = 0
  }
  until(end)
  return { room, waiting: waiting.size, oldest: waiting.size ? new Date(Math.min(...waiting.values())).toISOString() : null, moved }
}
