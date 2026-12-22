import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makePeople } from "./people.mjs"

const S = "promotions-pricing"
const fresh = () => join(mkdtempSync(join(tmpdir(), "people-")), "people.json")
const at = () => new Date("2026-12-19T08:00:00Z")

test("a person is added by name and gets a key of their own, once", () => {
  const people = makePeople({ file: fresh(), now: at })
  const added = people.add(S, "  Martijn   Oost ")
  assert.deepEqual([added.status, added.name, added.message], [200, "Martijn Oost", "Martijn Oost is added."])
  assert.match(added.key, /^[A-Za-z0-9_-]{32}$/, "24 random bytes, written so that it fits in a link")
  assert.deepEqual(people.who(added.key), { name: "Martijn Oost", service: S, services: [S] })
  assert.deepEqual(people.names(S), [{ name: "Martijn Oost", since: "2026-12-19T08:00:00.000Z" }])
})

test("the key itself is not kept: only its fingerprint is on disk", () => {
  const file = fresh()
  const people = makePeople({ file, now: at })
  const { key } = people.add(S, "Reviewer")
  const kept = readFileSync(file, "utf8")
  assert.equal(kept.includes(key), false)
  assert.match(kept, /"key_sha256": "[0-9a-f]{64}"/)
  assert.deepEqual(Object.keys(JSON.parse(kept)[0]).sort(), ["added_at", "key_sha256", "name", "service"], "a name, never an address")
})

test("the people are still there after a restart, and a link still works", () => {
  const file = fresh()
  const { key } = makePeople({ file, now: at }).add(S, "Martijn")
  const again = makePeople({ file })
  assert.deepEqual(again.names(S).map((p) => p.name), ["Martijn"])
  assert.deepEqual(again.who(key), { name: "Martijn", service: S, services: [S] })
})

test("two people of one service cannot share a name, in any spelling of capitals", () => {
  const people = makePeople({ file: fresh() })
  people.add(S, "Martijn")
  const twice = people.add(S, "MARTIJN")
  assert.equal(twice.status, 409)
  assert.equal(twice.key, undefined)
  assert.equal(twice.message, "Martijn is already named here. Remove that name first to give it a new link.", "in the spelling that was kept")
  assert.equal(people.add("catalogue", "Martijn").status, 200, "another service has its own people")
})

test("a name that is not a name is refused, and nothing is kept", () => {
  const people = makePeople({ file: fresh() })
  for (const bad of ["", "   ", "<script>alert(1)</script>", "1st person", "a".repeat(41), "name@example.com", null, undefined, {}]) {
    assert.equal(people.add(S, bad).status, 400, `refused: ${String(bad).slice(0, 20)}`)
  }
  assert.deepEqual(people.names(S), [])
  for (const good of ["Zoë", "Anne-Marie de Vries", "O'Neill", "Martijn (second pair of eyes)", "Łukasz"]) assert.equal(people.add(S, good).status, 200, good)
})

test("a service has at most twelve named people", () => {
  const people = makePeople({ file: fresh() })
  for (let i = 0; i < 12; i++) assert.equal(people.add(S, `Person ${"abcdefghijkl"[i]}`).status, 200)
  const extra = people.add(S, "One more")
  assert.deepEqual([extra.status, extra.message], [409, "A service has at most 12 named people."])
})

test("a removed person's link stops working at once", () => {
  const file = fresh()
  const people = makePeople({ file })
  const a = people.add(S, "Martijn")
  const b = people.add(S, "Reviewer")
  const gone = people.remove(S, "martijn")
  assert.deepEqual([gone.status, gone.name], [200, "Martijn"])
  assert.equal(people.who(a.key), null)
  assert.deepEqual(people.who(b.key), { name: "Reviewer", service: S, services: [S] })
  assert.equal(people.remove(S, "Martijn").status, 404)
  assert.deepEqual(makePeople({ file }).names(S).map((p) => p.name), ["Reviewer"], "and it stays that way after a restart")
})

test("a key nobody was given names nobody", () => {
  const people = makePeople({ file: fresh() })
  people.add(S, "Martijn")
  for (const junk of [undefined, null, "", "short", 42, {}, "x".repeat(32), "../../etc/passwd", "a".repeat(200)]) assert.equal(people.who(junk), null)
})

test("a file that cannot be read gives an empty list, not an error", () => {
  const file = fresh()
  writeFileSync(file, "{ not json")
  assert.deepEqual(makePeople({ file }).names(S), [])
  writeFileSync(file, JSON.stringify({ not: "a list" }))
  assert.deepEqual(makePeople({ file }).names(S), [])
  writeFileSync(file, JSON.stringify([{ name: "Half an entry" }, null, 7]))
  assert.deepEqual(makePeople({ file }).names(S), [])
})

test("when the name cannot be kept, nobody is added and no key is handed out", () => {
  const people = makePeople({ file: join(tmpdir(), "no-such-folder-for-people", "people.json") })
  const added = people.add(S, "Martijn")
  assert.equal(added.status, 500)
  assert.equal(added.key, undefined)
  assert.deepEqual(people.names(S), [])
})
