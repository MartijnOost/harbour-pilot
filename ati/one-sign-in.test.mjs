// One link for the whole rules desk: a person who is signed in and is added to another service keeps that link.
import { test } from "node:test"
import assert from "node:assert/strict"
import { makePeople } from "./people.mjs"

test("a person added to a second service with their own link keeps that one link for both", () => {
  const people = makePeople({})
  const first = people.add("catalogue", "Martijn Oost")
  const second = people.add("shop", "Martijn Oost", { link: first.key })
  assert.equal(second.status, 200)
  assert.equal(second.key, first.key)
  assert.deepEqual(people.who(first.key, "catalogue"), { name: "Martijn Oost", service: "catalogue", services: ["catalogue", "shop"] })
  assert.equal(people.who(first.key, "shop").service, "shop")
  assert.equal(people.who(first.key, "promotions-pricing"), null, "and it counts for no service the person is not named in")
})

test("a link nobody has cannot be claimed: an unknown link gets a new key", () => {
  const people = makePeople({})
  const made = people.add("shop", "Someone", { link: "x".repeat(32) })
  assert.notEqual(made.key, "x".repeat(32))
})

test("removed from one service, the link still counts for the other", () => {
  const people = makePeople({})
  const first = people.add("catalogue", "Martijn Oost")
  people.add("shop", "Martijn Oost", { link: first.key })
  people.remove("catalogue", "Martijn Oost")
  assert.equal(people.who(first.key, "catalogue"), null)
  assert.equal(people.who(first.key, "shop").name, "Martijn Oost")
})

test("the owner signs in with the team key and is named everywhere under one link; asked again, the old link stops", () => {
  const people = makePeople({})
  const services = ["promotions-pricing", "catalogue", "shop", "cockpit"]
  const first = people.owner(services, "Martijn Oost")
  assert.equal(first.status, 200)
  for (const s of services) assert.equal(people.who(first.key, s).name, "Martijn Oost")
  const again = people.owner(services, "martijn oost")
  assert.notEqual(again.key, first.key)
  assert.equal(people.who(first.key), null, "the earlier link no longer works")
  assert.deepEqual(people.who(again.key).services.sort(), [...services].sort())
  assert.equal(people.names("catalogue").length, 1, "and the owner is named once per service")
  assert.equal(people.owner(services, "x").status, 400)
})
