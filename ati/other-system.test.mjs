/** The explorer on a system that is not the shop: numbered things, short addresses, ids in the body. The contract is Traccar's own. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { explore, refuse, groups, madeBy, operationOf, operationsIn, checkFinding } from "./service-explorer.mjs"
import { fromOpenApi } from "./system-contract.mjs"

const traccar = JSON.parse(readFileSync(new URL("./examples/traccar/contract.json", import.meta.url), "utf8"))
const go = (own, method, path, more = {}) => refuse(traccar, { method, path, ...more }, new Set(own))

test("the parts are named by the first step of an address", () => {
  const g = groups(traccar)
  assert.ok(g["/devices"] >= 5 && g["/reports"] >= 5)
  assert.ok(!Object.keys(g).some((k) => k.includes("{")))
  assert.match(operationsIn(traccar, ["/orders"], 6000), /DELETE \/orders\/\{id\}/)
})

test("every operation of the real contract is found as itself, and changes nothing that was there", () => {
  for (const [path, item] of Object.entries(traccar.operations)) for (const method of Object.keys(item)) {
    const made = path.replace(/\{[^}]+\}/g, "7")
    if (/^[/A-Za-z0-9_-]+$/.test(made)) assert.equal(operationOf(traccar, method, made)?.template, path, `${method} ${path}`)
    const why = go([], method.toUpperCase(), made, { body: { id: 7, deviceId: 7 } })
    if (/^\/(users|session|password|server)/.test(path)) assert.ok(why, `${method} ${path} must be closed`)
    if (["put", "delete"].includes(method) || (method === "post" && path.includes("{"))) assert.ok(why, `${method} ${path} would change something that was there`)
  }
})

test("a number counts only together with its kind", () => {
  assert.equal(go(["devices 7"], "PUT", "/devices/7", { body: { id: 7, name: "Test" } }), null)
  assert.match(go(["orders 7"], "PUT", "/devices/7", { body: { id: 7 } }), /only what it made itself/)
  assert.match(go(["devices 7"], "PUT", "/devices/7", { body: { id: 8 } }), /only what it made itself/)
})

test("what stands in the query or the body counts too", () => {
  assert.match(go(["devices 7"], "POST", "/permissions", { body: { userId: 3, deviceId: 7 } }), /only what it made itself/)
  assert.equal(go(["devices 7", "groups 2"], "POST", "/permissions", { body: { groupId: 2, deviceId: 7 } }), null)
  assert.match(go(["devices 7"], "POST", "/commands/send", { body: { deviceId: 1, type: "engineStop" } }), /only what it made itself/)
  assert.match(go(["devices 7"], "POST", "/commands/send", { body: { type: "engineStop" } }), /only what it made itself/)
  assert.match(go(["devices 7"], "POST", "/commands/send", { query: { groupId: 1 }, body: { deviceId: 7, type: "engineStop" } }), /only what it made itself/)
  assert.match(go(["devices 7"], "DELETE", "/positions", { query: { deviceId: 1 } }), /only what it made itself/)
  assert.match(go(["devices 7"], "DELETE", "/positions", { query: { deviceId: [7, 1] } }), /only what it made itself/)
  assert.equal(go(["devices 7"], "DELETE", "/positions", { query: { deviceId: 7 } }), null)
  assert.equal(go([], "POST", "/orders", { body: { uniqueId: "T-1" } }), null)
})

test("its own things come from the direct answer to its own call that makes one", () => {
  const since = 0
  assert.deepEqual([...madeBy(traccar, { method: "POST", path: "/devices" }, { id: 7, groupId: 1 }, since)], ["devices 7"])
  assert.deepEqual([...madeBy(traccar, { method: "PUT", path: "/devices/1" }, { id: 1 }, since)], [])
  assert.deepEqual([...madeBy(traccar, { method: "POST", path: "/commands/send" }, { id: 4 }, since)], [])
  assert.deepEqual([...madeBy(traccar, { method: "POST", path: "/share/device" }, { message: "a link" }, since)], [])
})

test("a finding holds no field names of that system", () => {
  const steps = [{ n: 1, kind: "call", what: "as customer: GET /devices", raw: "answer 200: []" }]
  const f = { title: "Sharing", tried: "We asked for a link.", happened: "It came.", question: "Who may share?", today: "Anyone.", answers: [{ label: "All", rule: "Anyone may share." }, { label: "Planner", rule: "A planner shares." }], evidence: [1] }
  assert.ok(checkFinding(f, steps, [], traccar).finding)
  assert.match(checkFinding({ ...f, happened: "The deviceId was enough." }, steps, [], traccar).why, /code word/)
  assert.match(checkFinding({ ...f, happened: "It came from /devices at once." }, steps, [], traccar).why, /code word/)
  assert.ok(checkFinding({ ...f, today: "On the page of transformAItive anyone may." }, steps, [], traccar).finding)
})

test("a run: a list goes in the query as this system reads it, a form as a form, and a plain answer is read", async () => {
  const sent = [], answers = [{ say: "I look.", parts: ["/share", "/reports"] }, { say: "I try.", calls: [
    { as: "planner", method: "GET", path: "/reports/trips", query: { deviceId: [1, 2] } },
    { as: "planner", method: "POST", path: "/share/device", body: { deviceId: 1, expiration: "2027-01-01T00:00:00Z" } }] }, { done: true }]
  const run = { events: [], findings: [], stats: { model_calls: 0, tokens_in: 0, tokens_out: 0, model_seconds: 0, unreadable: 0, calls: 0, sent_back: 0 } }, asked = []
  await explore({ run, service: { name: "Vehicles", about: "It follows vehicles." }, contract: traccar, api: "http://fleet.test/api", logins: { planner: { about: "plans", headers: async () => ({}) } },
    ask: async (q) => { asked.push(q); return { text: JSON.stringify(answers.shift()) } },
    fetchFn: async (url, i) => { sent.push([String(url), i]); return { ok: true, status: 200, text: async () => "abc123" } } })
  assert.equal(run.state, "done")
  assert.match(sent[0][0], /deviceId=1&deviceId=2$/)
  assert.equal(sent[1][1].headers["content-type"], "application/x-www-form-urlencoded")
  assert.match(sent[1][1].body, /^deviceId=1&expiration=2027/)
  assert.match(asked.at(-1).user, /abc123/)
  assert.match(asked.at(-1).fixed, /knots/)
})

test("any OpenAPI contract: references, required fields, forms and lists", () => {
  const c = fromOpenApi({ info: { title: "Boats", version: "1" }, components: { schemas: { Boat: { type: "object", required: ["name"], properties: { id: { type: "integer", readOnly: true }, name: { type: "string" }, kind: { enum: ["sail", "motor"] }, crew: { type: "array", items: { $ref: "#/components/schemas/Boat" } } } } } }, paths: {
    "/boats": { parameters: [{ name: "limit", in: "query" }], get: { summary: "List boats" }, post: { summary: "Add a boat", requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Boat" } } } } } },
    "/login": { post: { requestBody: { content: { "application/x-www-form-urlencoded": { schema: { type: "object", properties: { name: { type: "string" } } } } } } } },
  } }, { depth: 1, skip: (p) => p === "/nothing" })
  assert.equal(c.source, "Boats 1")
  assert.deepEqual(c.operations["/boats"].get, { does: "List boats", query: ["limit"] })
  assert.match(c.operations["/boats"].post.body, /^\{name\*, kind: sail\|motor, crew: \[/)
  assert.deepEqual(c.operations["/login"].post, { does: "post /login", body: "{name}", form: true })
})
