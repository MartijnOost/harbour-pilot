/** The people who sign in by mail: named by an admin, kept by name only. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makePeople } from "./people.mjs"

const S = "promotions-pricing"
const fresh = () => join(mkdtempSync(join(tmpdir(), "people-")), "people.json")
const at = () => new Date("2026-12-19T08:00:00Z")
/** A browser's key here is simply the name it is signed in as. */
const session = (key) => (typeof key === "string" && key ? key : null)

test("a person is added by name, for one service or more, and only the name is kept", () => {
  const file = fresh()
  const people = makePeople({ file, now: at, session })
  assert.deepEqual(people.add([S, "catalogue"], "  Martijn   Oost "), { status: 200, name: "Martijn Oost", message: "Martijn Oost is added and can sign in by mail." })
  assert.deepEqual(people.who("martijn oost"), { name: "Martijn Oost", service: S, services: [S, "catalogue"] })
  assert.equal(people.who("Martijn Oost", "catalogue").service, "catalogue")
  assert.equal(people.who("Martijn Oost", "shop"), null)
  assert.deepEqual(people.names(S), [{ name: "Martijn Oost", since: "2026-12-19T08:00:00.000Z" }])
  assert.deepEqual(people.everyone(), [{ name: "Martijn Oost", services: [S, "catalogue"], since: "2026-12-19T08:00:00.000Z" }])
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8"))[0]).sort(), ["added_at", "name", "service"])
})

test("a name known already gets another service, in the spelling that was kept, and never the same one twice", () => {
  const people = makePeople({ file: fresh(), session })
  people.add(S, "Martijn")
  assert.equal(people.add("catalogue", "MARTIJN").name, "Martijn")
  assert.deepEqual(people.services("martijn"), [S, "catalogue"])
  assert.equal(people.add([S, "catalogue"], "martijn").status, 409)
})

test("names from before still count, also after a restart; their own links and what was kept of them do not", () => {
  const file = fresh()
  writeFileSync(file, JSON.stringify([{ service: S, name: "Evelien", key_sha256: "f".repeat(64), added_at: "2026-12-19T08:00:00.000Z" }]))
  const people = makePeople({ file, session: () => null })
  assert.equal(people.knows("evelien"), true)
  assert.equal(people.who("k".repeat(32)), null)
  people.add(S, "Bo")
  assert.doesNotMatch(readFileSync(file, "utf8"), /key_sha256|f{64}/)
  assert.deepEqual(makePeople({ file }).names(S).map((p) => p.name), ["Evelien", "Bo"])
})

test("a name that is not a name is refused, and nothing is kept", () => {
  const people = makePeople({ file: fresh() })
  for (const bad of ["", "   ", "<script>alert(1)</script>", "1st person", "a".repeat(41), "name@example.com", null, undefined, {}]) assert.equal(people.add(S, bad).status, 400, `refused: ${String(bad).slice(0, 20)}`)
  assert.deepEqual(people.names(S), [])
  for (const good of ["Zoë", "Anne-Marie de Vries", "O'Neill", "Martijn (second pair of eyes)", "Łukasz"]) assert.equal(people.add(S, good).status, 200, good)
})

test("a service has at most twelve named people", () => {
  const people = makePeople({ file: fresh() })
  for (let i = 0; i < 12; i++) assert.equal(people.add(S, `Person ${"abcdefghijkl"[i]}`).status, 200)
  assert.equal(people.add(S, "One more").status, 409)
})

test("a removed person is nobody at once, everywhere", () => {
  const file = fresh()
  const people = makePeople({ file, session })
  people.add([S, "catalogue"], "Martijn")
  people.add(S, "Reviewer")
  assert.deepEqual([people.remove("martijn").status, people.who("Martijn"), people.knows("Martijn")], [200, null, false])
  assert.equal(people.who("Reviewer").name, "Reviewer")
  assert.equal(people.remove("Martijn").status, 404)
  assert.deepEqual(makePeople({ file }).names(S).map((p) => p.name), ["Reviewer"])
})

test("a browser that is not signed in is nobody", () => {
  const people = makePeople({ file: fresh() })
  people.add(S, "Martijn")
  for (const junk of [undefined, null, "", "Martijn", 42, {}, "x".repeat(32)]) assert.equal(people.who(junk), null)
})

test("a file that cannot be read gives an empty list, and a name that cannot be kept is not added", () => {
  const file = fresh()
  for (const text of ["{ not json", JSON.stringify({ not: "a list" }), JSON.stringify([{ name: "Half an entry" }, null, 7])]) {
    writeFileSync(file, text)
    assert.deepEqual(makePeople({ file }).names(S), [])
  }
  const people = makePeople({ file: join(tmpdir(), "no-such-folder-for-people", "people.json") })
  assert.equal(people.add(S, "Martijn").status, 500)
  assert.deepEqual(people.names(S), [])
})

test("the team key is gone: no code, page or setting asks for it", () => {
  for (const f of ["server", "desk", "cockpit", "rule-register", "people-page", "sign-in", "control"]) {
    const text = readFileSync(new URL(`./${f}.mjs`, import.meta.url), "utf8")
    assert.doesNotMatch(text, /TEAM_KEY|isTeam|type="password"|\/ati\/desk\/(owner|people)|#me=/, f)
  }
})
