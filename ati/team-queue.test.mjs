/** The room in a team's queue (team-queue.mjs): it grows for a team that keeps up, halves for one that cannot, and full is full. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { MOST, ROOM, roomOf, settled, teamOf, validEntry } from "./team-queue.mjs"

const T0 = Date.parse("2026-12-30T12:00:00.000Z"), DAY = 864e5
const day = (n) => new Date(T0 + n * DAY).toISOString()
/** A question asked on one day and answered on another; without that day it waits. */
const q = (asked, done, how = "answered") => ({ id: `q${asked}-${done}-${Math.round(Math.random() * 1e9)}`, team: "shop", at: day(asked), ...(done === undefined ? {} : { done: day(done), how }) })
const room = (entries, at, numbers = ROOM) => { const r = roomOf(entries, numbers, day(at)); return [r.room, r.waiting] }

test("a team starts with room for three, and nothing moved", () => {
  assert.deepEqual(ROOM, { start: 3, quick: 7, late: 7 })
  assert.deepEqual(roomOf([], ROOM, day(0)), { room: 3, waiting: 0, oldest: null, moved: null })
})

test("a full queue that is answered in time gives room for one more; each time again", () => {
  const first = [q(0, 1), q(0, 2), q(0, 7)]
  assert.deepEqual(room(first, 6), [3, 1], "not before the last answer")
  assert.deepEqual(room(first, 7), [4, 0], "seven days is within seven days")
  const r = roomOf(first, ROOM, day(8))
  assert.deepEqual([r.moved.from, r.moved.to, r.moved.at], [3, 4, day(7)])
  assert.match(r.moved.why, /answered all of it within 7 days/)
  assert.deepEqual(room([...first, q(8, 9), q(8, 9), q(8, 9), q(8, 9)], 10), [5, 0])
  assert.deepEqual(room([...first, q(8, 9), q(8, 9), q(8, 9)], 10), [4, 0], "three of four places: the queue was not full, so nothing is known of the limit")
})

test("a queue that is refilled while the team answers counts as one: it grows when all is answered", () => {
  assert.deepEqual(room([q(0, 1), q(0, 3), q(0, 4), q(1, 5)], 6), [4, 0])
})

test("one late answer, or only questions that left by themselves: no more room", () => {
  assert.deepEqual(room([q(0, 1), q(0, 1), q(0, 7.5)], 7.2), [1, 1], "it waited over seven days, so the room halved")
  assert.deepEqual(room([q(0, 1), q(0, 1), q(0, 7.5)], 8), [1, 0], "and the late answer does not give it back")
  assert.deepEqual(room([q(0, 1, "left"), q(0, 1, "left"), q(0, 1, "left")], 2), [3, 0])
  assert.deepEqual(room([q(0, 9), q(0, 9), q(0, 9)], 20, { start: 3, quick: 7, late: 30 }), [3, 0], "too slow to grow, not slow enough to halve")
})

test("what waits too long halves the room once in every so many days, never below one", () => {
  const wait = Array.from({ length: 9 }, () => q(0))
  const start = { ...ROOM, start: 12 }
  assert.deepEqual([7, 7.01, 13.9, 14.01, 21.01, 100].map((d) => room(wait, d, start)[0]), [12, 6, 6, 3, 1, 1], "nine that wait count once")
  assert.match(roomOf(wait, start, day(8)).moved.why, /longer than 7 days, so the room halved/)
  // Back from a holiday: all answered, late. From there it grows again, one by one.
  const back = wait.map((e) => ({ ...e, done: day(30), how: "answered" }))
  assert.deepEqual(room(back, 31, start), [1, 0])
  assert.deepEqual(room([...back, q(31, 32)], 33, start), [2, 0])
})

test("the room has an upper bound, and other numbers give another room from the same answers", () => {
  const always = Array.from({ length: 80 }, (_, i) => Array.from({ length: 60 }, () => q(i, i + 0.5))).flat()
  assert.equal(roomOf(always, ROOM, day(100)).room, MOST)
  const list = [q(0, 3), q(0, 3), q(0, 3)]
  assert.deepEqual([room(list, 4)[0], room(list, 4, { ...ROOM, quick: 2 })[0], room(list, 4, { ...ROOM, late: 2 })[0], room(list, 4, { ...ROOM, start: 5 })[0]], [4, 3, 1, 5])
})

test("the list follows the answers: answered, left by itself, and an answer taken back", () => {
  const said = (id, what, at) => ({ [id]: { id, said: what, by: "Anna", how: "signed in", at } })
  const item = (id, over = {}) => ({ id, asked_at: day(0), owner: "Harbour Fresh shop", open: true, ...over })
  const go = (list, items, answers, now) => settled(list, items, { answers, now: day(now), waits: (p) => p.open && !answers[p.id]?.said })
  const asked = go([], [item("a"), item("b"), { id: "c", owner: "Harbour Fresh shop", open: true }], {}, 1)
  assert.deepEqual(asked, [{ id: "a", team: "shop", at: day(0) }, { id: "b", team: "shop", at: day(0) }], "from before there was a list; one that was not asked is not in it")
  const next = go(asked, [item("a"), item("b", { open: false })], said("a", "right", day(2)), 3)
  assert.deepEqual(next.map((e) => [e.id, e.done, e.how]), [["a", day(2), "answered"], ["b", day(3), "left"]])
  assert.deepEqual(go(next, [item("a")], said("a", "right", day(9)), 10), next, "answering again changes nothing of when it was answered")
  const back = go(next, [item("a")], said("a", null, day(20)), 21)
  assert.deepEqual(back.at(-1), { id: "a", team: "shop", at: day(20) }, "it waits anew from the moment the answer was taken back")
  assert.deepEqual(go(back, [item("a")], said("a", null, day(20)), 22), back)
})

test("one team, one queue, also when it owns parts under two names", () => {
  assert.equal(teamOf("Promotions & Pricing"), teamOf("Promotions & Pricing: ATI"))
  assert.notEqual(teamOf("Promotions & Pricing"), teamOf("Harbour Fresh shop"))
  assert.deepEqual([{ id: "a", team: "shop", at: day(0) }, { id: "a", team: "shop", at: "soon" }, { id: "a", team: "shop", at: day(0), done: "x" }, null].map(validEntry), [true, false, false, false])
})
