/** The service explorer: what it may do, what it may say, and that people can watch it. The model, TypeSafe and the shop are stand-ins. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { explore, refuse, operationOf, madeIn, short, checkFinding, parse, filesFor, groups, makeExplorations, explorePage } from "./service-explorer.mjs"

const contract = { operations: {
  "/admin/books": { get: { does: "List books" }, post: { does: "Add a book", body: "{title*}" } },
  "/admin/books/{id}": { post: { does: "Change a book" }, delete: { does: "Remove a book" } },
  "/admin/books/{id}/loans/{loan_id}": { post: { does: "Change a loan" } },
  "/admin/books/batch": { post: { does: "Many at once" } },
  "/admin/users": { get: { does: "List people" } },
  "/store/books": { get: { does: "See books" } },
} }
const ID = "book_01AAAAAAAAAAAA", OTHER = "book_01BBBBBBBBBBBB"

test("only what is in the contract is called, and only its own things are changed", () => {
  const own = new Set([ID])
  const go = (method, path) => refuse(contract, { method, path }, own)
  assert.equal(go("GET", "/admin/books"), null)
  assert.equal(go("GET", `/store/books`), null)
  assert.equal(go("POST", "/admin/books"), null)
  assert.equal(go("DELETE", `/admin/books/${ID}`), null)
  assert.match(go("DELETE", `/admin/books/${OTHER}`), /only what it made itself/)
  assert.match(go("POST", `/admin/books/${ID}/loans/${OTHER}`), /only what it made itself/)
  assert.match(go("POST", "/admin/books/batch"), /closed/)
  assert.match(go("GET", "/admin/users"), /closed/)
  assert.match(go("GET", "/admin/secrets"), /not in the contract/)
  assert.match(go("GET", "//elsewhere.test/admin/books"), /path only|not in the contract/)
  assert.match(go("GET", "/admin/books?x=1"), /path only/)
  assert.equal(operationOf(contract, "POST", "/admin/books/batch").template, "/admin/books/batch")
})

test("the real contract: every operation is found again as itself, and no login, key or person is open", () => {
  const real = JSON.parse(readFileSync(new URL("./system-contract.json", import.meta.url), "utf8"))
  for (const [path, item] of Object.entries(real.operations)) for (const method of Object.keys(item)) {
    const made = path.replace(/\{[^}]+\}/g, ID)
    assert.equal(operationOf(real, method, made)?.template, path, `${method} ${path}`)
    const why = refuse(real, { method: method.toUpperCase(), path: made }, new Set())
    if (/^\/auth|users|invites|api-keys|\/batch|\/import|\/export/.test(path)) assert.match(why ?? "", /closed/, `${method} ${path}`)
    if (method !== "get" && path.includes("{")) assert.ok(why, `${method} ${path} would change something that was there`)
  }
  assert.ok(Object.keys(groups(real)).length > 50)
})

test("its own things are those made since the run began", () => {
  const json = { cart: { id: "cart_01AAAAAAAAAAAA", created_at: "2026-12-26T09:00:05Z", items: [{ id: "item_01AAAAAAAAAAAA", created_at: "2026-12-26T09:00:06Z", product: { id: OTHER, created_at: "2026-12-20T09:00:00Z" } }] } }
  assert.deepEqual([...madeIn(json, Date.parse("2026-12-26T09:00:00Z"))], ["cart_01AAAAAAAAAAAA", "item_01AAAAAAAAAAAA"])
})

test("an answer is made short, with the full count of a long list", () => {
  const s = short({ books: Array.from({ length: 9 }, (_, i) => ({ id: i, note: null, total: 0 })) })
  assert.deepEqual(s.books.at(-1), "(9 in all)")
  assert.deepEqual(s.books[0], { id: 0 })
})

const good = { title: "Lending twice", tried: "We lent the same book to 2 people.", happened: "Both got it. The shop says 85 are left.", question: "May one book be lent twice?", today: "It can be lent twice.", answers: [{ label: "Yes", rule: "A book may be lent twice." }, { label: "No", rule: "A book is lent once." }], evidence: [1] }
const steps = [{ n: 1, kind: "call", what: "as desk: POST /admin/books", raw: 'answer 200: {"left":85}' }, { n: 2, kind: "note", refused: true, what: "x", raw: "Not sent." }]

test("a finding points at what was done, uses its numbers, and has two answers in plain words", () => {
  assert.equal(checkFinding(good, steps, []).finding.basis, "tried")
  const why = (over, already = []) => checkFinding({ ...good, ...over }, steps, already).why
  assert.match(why({ happened: "It says 86 are left." }), /number 86/)
  // The number of a step is not a number the system gave; a number next to it still is.
  assert.equal(why({ happened: "Both got it, as steps 45, 49 and 56 show. In step 79 it says 85 are left." }), undefined)
  assert.match(why({ happened: "In step 49 it says 86 are left." }), /number 86/)
  assert.match(why({ evidence: [2] }), /no step/)
  assert.match(why({ evidence: [] }), /no step/)
  assert.match(why({ answers: good.answers.slice(0, 1) }), /two different answers/)
  assert.match(why({ tried: "We sent POST /admin/books." }), /code words/)
  assert.match(why({ today: "The field allow_backorder is on." }), /code words/)
  assert.match(why({ question: "" }), /missing/)
  assert.match(why({}, [{ title: "lending TWICE" }]), /already/)
})

test("code: a team's own code and the system's own files for the parts that were picked", () => {
  const dir = mkdtempSync(join(tmpdir(), "explorer-"))
  mkdirSync(join(dir, "own")); mkdirSync(join(dir, "sys/admin/books"), { recursive: true }); mkdirSync(join(dir, "sys/admin/cars"), { recursive: true })
  writeFileSync(join(dir, "own/rules.ts"), "// books may be lent"); writeFileSync(join(dir, "own/other.ts"), "// cars")
  writeFileSync(join(dir, "sys/admin/books/route.js"), "x"); writeFileSync(join(dir, "sys/admin/cars/route.js"), "x")
  const found = filesFor([{ dir: join(dir, "own"), by: "text" }, { dir: join(dir, "sys"), by: "folder" }, { dir: join(dir, "none"), by: "text" }], ["/admin/books"])
  assert.deepEqual(found.map((f) => f.name), ["own/rules.ts", "system/admin/books/route.js"])
})

test("an answer in several pieces, or with words around it, is read as one", () => {
  assert.deepEqual(parse('Here: {"say":"a {b","open":["x"]}\n{"say":"c","open":["y"],"done":true} ok'), { say: "a {b c", open: ["x", "y"], done: true })
  assert.throws(() => parse("nothing"))
  assert.throws(() => parse('{"say": "cut of'))
})

test("a long file comes in parts, and opening it again gives the next part", async () => {
  const dir = mkdtempSync(join(tmpdir(), "explorer-"))
  writeFileSync(join(dir, "rules.ts"), `// books ${"a".repeat(6000)}THE-END`)
  const name = "own/rules.ts"
  const s = setting([pick, { open: [name] }, { open: [name] }, { done: true }])
  await explore({ ...s.options, code: [{ dir, by: "text" }] })
  assert.doesNotMatch(s.prompts[2], /THE-END/); assert.match(s.prompts[2], /open it again/)
  assert.match(s.prompts[3], /THE-END/)
})

const fresh = () => ({ events: [], findings: [], stats: { model: null, rounds: 0, model_calls: 0, tokens_in: 0, tokens_out: 0, model_seconds: 0, unreadable: 0, calls: 0, sent_back: 0, seconds: 0 } })
const service = { name: "Lending desk", about: "It lends books." }
function setting(answers, { p = 0.9 } = {}) {
  const sent = [], prompts = [], parts = []
  return { sent, prompts, parts, options: {
    run: fresh(), service, contract, api: "http://shop.test", logins: { desk: { label: "The desk", about: "an employee", headers: async () => ({ authorization: "Bearer secret-token" }) } },
    clock: (() => { let t = Date.parse("2026-12-26T09:00:00Z"); return () => (t += 1000) })(),
    ask: async ({ user, fixed }) => { prompts.push([fixed, user].filter(Boolean).join("\n\n")); parts.push(fixed); const a = answers.shift() ?? { done: true }; return { text: typeof a === "string" ? a : JSON.stringify(a), model: "stand-in", tokens_in: 10, tokens_out: 5 } },
    judge: async () => { if (p === "down") throw new Error("down"); return p },
    fetchFn: async (url, init) => { sent.push([init.method, url.pathname + url.search]); return { ok: true, status: 200, json: async () => ({ book: { id: ID, created_at: "2026-12-26T09:00:30Z", left: 85 } }) } },
  } }
}
const pick = { say: "I look at the books.", parts: ["/admin/books", "/not/there"] }

test("a run: it looks, tries, finds, and everything can be watched", async () => {
  const s = setting([pick, { say: "I lend one book twice.", open: ["POST /admin/books"], calls: [{ as: "desk", method: "POST", path: "/admin/books", body: { title: "Test" } }, { as: "desk", method: "DELETE", path: `/admin/books/${OTHER}` }] },
    { calls: [{ as: "desk", method: "DELETE", path: `/admin/books/${ID}` }] }, { findings: [{ ...good, evidence: [2] }], done: true }])
  const run = await explore(s.options)
  assert.equal(run.state, "done")
  assert.deepEqual(s.sent, [["POST", "/admin/books"], ["DELETE", `/admin/books/${ID}`]])
  assert.deepEqual(run.findings.map((f) => [f.title, f.shown, f.basis]), [["Lending twice", 0.9, "tried"]])
  assert.deepEqual([...new Set(run.events.map((e) => e.kind))].sort(), ["call", "end", "finding", "held", "open", "say"])
  assert.equal(run.stats.model, "stand-in"); assert.equal(run.stats.tokens_in, 40)
  // What stays the same is sent apart, and is the same to the letter in every round: only then does the relay keep it.
  assert.equal(new Set(s.parts.slice(1)).size, 1); assert.match(s.parts[1], /The contract of this service/)
  // A login never reaches the model, the page or the file.
  assert.doesNotMatch(JSON.stringify([run, s.prompts]), /secret-token/)
  assert.ok(s.prompts.every((p) => p.length <= 19500))
})

test("a run: what the steps do not show is sent back; without TypeSafe the finding stays and says so", async () => {
  const answers = () => [pick, { calls: [{ as: "desk", method: "GET", path: "/admin/books" }] }, { findings: [good], done: true }, { done: true }]
  const no = await explore(setting(answers(), { p: 0.1 }).options)
  assert.equal(no.findings.length, 0); assert.equal(no.stats.sent_back, 1)
  const down = await explore(setting(answers(), { p: "down" }).options)
  assert.equal(down.findings[0].shown, null)
})

test("a run: what is sent back in the last round can be repaired once, without new calls", async () => {
  const call = { calls: [{ as: "desk", method: "GET", path: "/admin/books" }] }, wrong = { findings: [{ ...good, happened: "It says 86 are left." }] }
  const s = setting([pick, call, wrong, { findings: [good], ...call }])
  const run = await explore({ ...s.options, rounds: 2 })
  assert.deepEqual(run.findings.map((f) => f.title), ["Lending twice"]); assert.equal(s.sent.length, 1)
  assert.ok(run.events.some((e) => e.kind === "back" && /"Lending twice" was sent back: The number 86/.test(e.text)))
  // Once, not again and again; and a repair that fails does not spoil the run.
  const twice = setting([pick, call, wrong, wrong, wrong, wrong])
  await explore({ ...twice.options, rounds: 2 }); assert.equal(twice.prompts.length, 4)
  assert.equal((await explore({ ...setting([pick, call, wrong, "no json", "no json"]).options, rounds: 2 })).state, "done")
})

test("a run ends: after its rounds, and with what it has when the model cannot be read", async () => {
  const s = setting([pick, ...Array.from({ length: 50 }, () => ({ calls: [{ as: "desk", method: "GET", path: "/admin/books" }] }))])
  assert.equal((await explore({ ...s.options, rounds: 5 })).stats.rounds, 5)
  const one = await explore(setting([pick, "no json", "again none", { calls: [{ as: "desk", method: "GET", path: "/admin/books" }] }, { findings: [good], done: true }]).options)
  assert.equal(one.state, "done"); assert.equal(one.findings.length, 1); assert.equal(one.stats.unreadable, 2)
  const broken = await explore(setting([pick, ...Array(6).fill("no json")]).options)
  assert.equal(broken.state, "stopped"); assert.match(broken.events.at(-1).text, /could not be read/)
})

test("runs: one at a time, a most per day, and a restart says that a run stopped", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "explorations-")), "runs.json")
  let finish
  const now = () => new Date("2026-12-26T09:00:00Z")
  let n = 0
  const all = makeExplorations({ file, services: [{ id: "desk", ...service }], perDay: 2, now, id: () => `r${++n}`, start: ({ run }) => new Promise((r) => { finish = () => { run.state = "done"; r() } }) })
  assert.equal(all.begin({ service: "none" })[0], 400)
  assert.equal(all.begin({ service: "desk", model: "huge" })[0], 400)
  assert.deepEqual(all.begin({ service: "desk" }), [200, { id: "r1" }])
  assert.equal(all.begin({ service: "desk" })[1].id, "r1")
  const again = makeExplorations({ file, services: [], start: async () => {}, now })
  assert.equal(again.get("r1").state, "stopped")
  await new Promise((r) => setImmediate(r)); finish(); await new Promise((r) => setImmediate(r))
  assert.equal(all.begin({ service: "desk" })[0], 200)
  await new Promise((r) => setImmediate(r)); finish(); await new Promise((r) => setImmediate(r))
  assert.equal(all.begin({ service: "desk" })[0], 429)
  assert.equal(all.get("none"), null)
})

test("three looks by the smaller model: one run, findings add up, and they count for the day", async () => {
  let n = 0, looks = 0
  const ends = ["done", "done", "done", "done", "stopped"], now = () => new Date("2026-12-26T09:00:00Z")
  const all = makeExplorations({ services: [{ id: "desk", ...service }], perDay: 7, now, id: () => `r${++n}`, start: async ({ run }) => { looks++; run.findings.push({ title: `Finding ${looks}` }); run.state = ends.shift() ?? "done" } })
  const idle = () => new Promise((r) => setImmediate(r))
  assert.equal(all.begin({ service: "desk", model: "large", looks: 3 })[0], 400)
  assert.equal(all.begin({ service: "desk", looks: 50 })[0], 400)
  assert.equal(all.begin({ service: "desk", model: "small", looks: 3 })[0], 200); await idle()
  const run = all.get("r1"); assert.deepEqual([looks, run.findings.length, run.state], [3, 3, "done"])
  assert.equal(run.events.filter((e) => /^Look [23] of 3/.test(e.text)).length, 2)
  // A look that stops ends the run: the next one would stop for the same reason.
  all.begin({ service: "desk", model: "small", looks: 3 }); await idle()
  assert.deepEqual([looks, all.get("r2").state, all.list()[0].looks], [5, "stopped", 3])
  assert.equal(all.begin({ service: "desk", model: "small", looks: 3 })[0], 429)
  assert.equal(all.begin({ service: "desk", model: "small" })[0], 200)
})

test("a second look keeps what the first found, tells the model so, and has its own room for findings", async () => {
  const get = { calls: [{ as: "desk", method: "GET", path: "/admin/books" }] }, s = setting([pick, get, { findings: [good], done: true }, pick, get, { findings: [good, { ...good, title: "Another one" }], done: true }, { done: true }])
  await explore(s.options); const first = s.options.run.stats.seconds, seen = s.prompts.length
  await explore(s.options)
  assert.deepEqual(s.options.run.findings.map((f) => [f.id, f.title]), [["f1", "Lending twice"], ["f2", "Another one"]])
  assert.match(s.prompts[seen + 1], /Reported so far \(1\): Lending twice/)
  assert.ok(s.options.run.stats.seconds > first); assert.ok(s.options.run.findings[1].at >= first)
})

test("an earlier run for the workshop: one by the larger model goes first", async () => {
  let n = 0
  const all = makeExplorations({ services: [{ id: "desk", ...service }], id: () => `r${++n}`, start: async ({ run }) => { run.findings.push(1, 2, 3); run.state = "done" } })
  for (const model of ["small", "large", "small"]) { all.begin({ service: "desk", model }); await new Promise((r) => setImmediate(r)) }
  assert.equal(all.earlier("desk").id, "r2")
})

test("the page: pressing a service shows at once, also when the server says no", async () => {
  const html = explorePage({ nonce: "n" })
  const script = /<script nonce="n">([\s\S]*?)<\/script>/.exec(html)[1]
  const node = (tag) => ({ tag, attrs: {}, kids: [], textContent: "", hidden: false, scrollHeight: 0, scrollTop: 0, clientHeight: 0, append(...k) { this.kids.push(...k) }, replaceChildren(...k) { this.kids = k }, setAttribute(k, v) { this.attrs[k] = v } })
  for (const answer of [{ status: 200, body: { id: "r1" } }, { status: 429, body: { error: "The most for one day." } }]) {
    const waiting = [], ids = Object.fromEntries(["pick", "said", "feed", "feed-title", "found", "found-title", "runs"].map((id) => [id, node(id)]))
    const world = {
      document: { getElementById: (id) => ids[id], createElement: node }, setTimeout: () => {},
      fetch: (path, init) => new Promise((resolve) => waiting.push(() => {
        const [status, body] = init?.method ? [answer.status, answer.body] : path.endsWith("/runs") ? [200, { services: [{ id: "desk", name: "Lending desk" }], runs: [] }] : [200, { name: "Lending desk", state: "running", events: [{ at: 1, kind: "say", text: "I look at the books." }], next: 1, findings: [], stats: { calls: 0 } }]
        resolve({ status, json: async () => body })
      })),
    }
    new Function(...Object.keys(world), script)(...Object.values(world))
    const settle = async () => { for (let i = 0; i < 8; i++) { while (waiting.length) waiting.shift()(); await new Promise((r) => setImmediate(r)) } }
    await settle()
    const button = ids.pick.kids[0]
    const before = ids.said.textContent
    button.onclick(); const during = ids.said.textContent
    await settle(); const after = ids.said.textContent
    assert.match(during, /Starting on Lending desk/); assert.notEqual(during, before); assert.notEqual(after, during)
    if (answer.status === 429) { assert.match(after, /most for one day/); assert.equal(ids.said.className, "said no") } else assert.equal(ids.feed.kids.length, 1)
  }
})
