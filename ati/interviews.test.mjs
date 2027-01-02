import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeGenesis } from "./genesis.mjs"
import { genesisPage } from "./genesis-page.mjs"
import { ASK, FIXED, HELLO, TALK, checkAsk, makeInterviews } from "./interviews.mjs"
import { interviewPage } from "./interview-page.mjs"
import { runPage } from "./page-harness.mjs"

// Agents that talk with real people (Martijn, 2 January 2027: 163 a, 166 to 169).
const anna = { name: "Anna" }, bo = { name: "Bo" }, says = (o) => JSON.stringify(o)
const PLAN = { topic: "Eating <b>together</b>", opening: "Tell me about the last time somebody with another diet ate with you.", people: "People who had guests", others: "People who stopped", number: 6, listen_for: ["The push"], wrong_if: "Nobody minded." }
const TOLD = "My sister came over and eats no gluten, so I cooked two meals."
function world(over = {}) {
  const w = { at: new Date("2027-01-02T10:00:00Z"), asked: [], checked: [], kept: [], log: [], acts: [], marks: {}, next: { say: "Two meals, I see.", ask: "What set that off?" }, told: TOLD, jobs: { "job-1": { plan: PLAN, readings: [{ id: "r1", when: "SECRET READING" }] }, "job-2": {} }, ...over }
  w.i = makeInterviews({
    jobs: () => w.jobs, may: (p) => (p && p.name !== "Reader" ? null : { status: 403, message: "No." }), heard: (id, r) => { w.kept.push([id, r]); return { status: 200, message: "Kept." } }, now: () => w.at, log: (l) => w.log.push(l), act: (a) => w.acts.push(a),
    ask: async (q) => { w.asked.push(q); if (w.broken) throw new Error("down"); return q.system.includes("Write down what they told") ? says({ told: w.told }) : says(typeof w.next === "function" ? w.next(w.asked.length) : w.next) },
    check: async (q) => { w.checked.push(q); if (w.down) throw new Error("down"); return Object.fromEntries(Object.keys(q.questions).map((k) => [k, w.marks[k] ?? (k === "true_to_it" ? 0.95 : 0.05)])) },
  })
  w.start = async (mode = "alone", p = anna) => { const r = await w.i.start({ id: "job-1", mode }, p); w.talk = r.talk; return r }
  w.step = (what, more = {}, p = anna) => w.i.step({ talk: w.talk, what, ...more }, p)
  return w
}

test("it says first that it is AI, asks about one time, and does not know how we read the job", async () => {
  const w = world(), s = await w.start()
  assert.deepEqual(s.lines, [HELLO, PLAN.opening]); assert.match(HELLO, /I am an AI agent, not a person/)
  const r = await w.step("say", { words: "My sister came. Mail me at me@example.com" })
  assert.deepEqual([r.say, r.ask], ["Two meals, I see.", "What set that off?"])
  const r2 = await w.step("say", { words: "yes" }); assert.equal(r2.status, 200, "a short answer goes on too")
  assert.doesNotMatch(says(w.asked), /SECRET|Anna|me@example/); assert.match(ASK, /Never ask what they would want/)
})

test("a question is held to its form, and to what an interview may ask", () => {
  for (const [o, why] of [["no", /read/], [{ ask: "What then? And why?" }, /one question/], [{ ask: "Would you use a helper for that?" }, /want/], [{ ask: "What is on https://x.test?" }, /address/], [{ ask: `${"word ".repeat(40)}?` }, /long/]]) assert.match(checkAsk(typeof o === "string" ? o : says(o)).wrong, why)
  assert.ok(checkAsk(says({ ask: "Walk me through that Friday." })).ask)
  assert.deepEqual(checkAsk(says({ enough: true })), { say: "", ask: "", enough: true })
})

test("what leads, pries or asks for a wish is held; after two tries, or without TypeSafe or the model, a fixed question goes out", async () => {
  for (const k of ["leads", "private", "wish"]) {
    const w = world({ marks: { [k]: 0.8 } }); await w.start()
    const r = await w.step("say", { words: "She came on Friday." })
    assert.equal(r.ask, FIXED[0], k); assert.equal(w.asked.length, 2); assert.match(w.asked[1].user, /held_because/)
  }
  for (const over of [{ down: true }, { broken: true }]) {
    const w = world(over); await w.start()
    assert.equal((await w.step("say", { words: "She came on Friday." })).ask, FIXED[0]); assert.equal((await w.step("say", { words: "And then." })).ask, FIXED[1])
  }
})

test("it stops after its questions, and the calls of a day are counted", async () => {
  const w = world(); await w.start()
  let r; for (let i = 0; i < TALK.questions; i++) r = await w.step("say", { words: `Part ${i}` })
  assert.deepEqual([r.enough, r.ask, r.left], [true, "", 0])
  for (let i = 0; i < 40; i++) { await w.start(); for (let n = 0; n < 5; n++) await w.step("say", { words: "More" }) }
  assert.equal(w.i.day(), TALK.day); assert.equal(w.asked.length, TALK.day)
})

test("only the summary the person agreed to is kept, once, without a name", async () => {
  const w = world(); await w.start()
  assert.equal((await w.step("end")).status, 409, "nothing was told")
  assert.equal((await w.step("keep", { words: TOLD, agreed: true })).status, 409)
  await w.step("say", { words: "THE WHOLE STORY with my sister" })
  const s = await w.step("end"); assert.deepEqual([s.told, s.sure], [TOLD, true])
  assert.equal((await w.step("keep", { words: TOLD })).status, 400, "no yes, nothing kept")
  assert.equal((await w.step("keep", { words: `${TOLD} She stayed late.`, agreed: true })).status, 200)
  assert.deepEqual(w.kept, [["job-1", { says: `${TOLD} She stayed late.`, via: "alone" }]])
  assert.equal((await w.step("keep", { words: TOLD, agreed: true })).status, 404, "the conversation is gone")
  assert.doesNotMatch(says(w.log) + says(w.acts) + says(w.kept), /WHOLE STORY|Anna/)
  assert.doesNotMatch(readFileSync(new URL("./interviews.mjs", import.meta.url), "utf8"), /node:fs|writeFile/)
})

test("a summary that adds something or shows who it is: said to the person, who decides", async () => {
  const w = world({ marks: { true_to_it: 0.2 } }); await w.start(); await w.step("say", { words: "She came." })
  const s = await w.step("end"); assert.equal(s.sure, false); assert.match(s.message, /not sure/)
  w.marks = { named: 0.9 }
  assert.equal((await w.step("keep", { words: TOLD, agreed: true })).status, 409)
  assert.equal((await w.step("keep", { words: TOLD, agreed: true })).status, 200, "a second press keeps it")
  const d = world({ broken: true }); await d.start(); await d.step("say", { words: "She came." })
  assert.deepEqual([(await d.step("end")).told, (await d.step("keep", { words: TOLD, agreed: true })).status], ["", 200])
})

test("beside somebody who asks: notes, a reason for the next question, and the other person's yes", async () => {
  const w = world(); const s = await w.start("beside"); assert.deepEqual(s.lines, [PLAN.opening])
  await w.step("say", { words: "sister, no gluten, two meals" })
  assert.match(w.asked[0].system, /You sit next to the interviewer/); assert.match(w.asked[0].user, /"who":"notes"/)
  await w.step("end"); assert.match((await w.step("keep", { words: TOLD })).message, /Read it to the person/)
  await w.step("keep", { words: TOLD, agreed: true }); assert.equal(w.kept[0][1].via, "beside")
})

test("only who may, only their own, and it is gone after an hour or when thrown away", async () => {
  const w = world()
  assert.equal((await w.i.start({ id: "job-1", mode: "alone" }, null)).status, 403); assert.equal((await w.i.start({ id: "constructor", mode: "alone" }, anna)).status, 404)
  assert.equal((await w.i.start({ id: "job-2", mode: "alone" }, anna)).status, 409); assert.equal((await w.i.start({ id: "job-1", mode: "both" }, anna)).status, 400)
  await w.start(); assert.equal((await w.step("say", { words: "Hi there" }, bo)).status, 404)
  w.at = new Date(w.at.getTime() + TALK.idle + 1); assert.equal((await w.step("say", { words: "Hi there" })).status, 404)
  await w.start(); assert.equal((await w.step("drop")).status, 200); assert.equal((await w.step("end")).status, 404); assert.equal(w.kept.length, 0)
  for (let n = 0; n < TALK.open; n++) assert.equal((await w.start("alone", { name: `P${n}` })).status, 200)
  assert.equal((await w.start("alone", { name: "One more" })).status, 429); assert.equal((await w.start("alone", { name: "P1" })).status, 200, "a new one in place of their own")
})

test("the page: words as text, and every click shows", async () => {
  const html = interviewPage({ id: "job-1", plan: PLAN }, { nonce: "n" })
  assert.doesNotMatch(html.split("<script nonce")[0], /<b>together|undefined|NaN/); assert.match(html, /The conversation itself is not kept/)
  assert.match(interviewPage({ id: "job-1" }), /still being drafted/)
  const good = { start: { talk: "k", lines: [HELLO, "Tell me."], message: "" }, say: { say: "I see.", ask: "And then?", message: "" }, end: { told: TOLD, sure: true, message: "Read it." }, keep: { message: "Kept." }, drop: { message: "Gone." } }
  for (const how of ["ok", "refused", "down"]) for (const [id, said] of [["alone", "start"], ["beside", "start"], ["send", "talk"], ["end", "talk"], ["keep", "sum"], ["drop", "sum"]]) {
    let sent = null
    const p = runPage(html, { answer: (path, body) => { if (path === "/ati/desk/me") return { status: 200, body: {} }; sent = body; return how === "ok" ? { status: 200, body: good[body.what] } : how === "refused" ? { status: 403, body: { error: "Not yours." } } : "down" } })
    await p.settle(); p.$("words").value = "She came."; p.$("told").value = TOLD
    const b = p.$(id); b.textContent = "Go"
    const before = p.seen(), going = b.click(); await new Promise((r) => setImmediate(r))
    assert.notEqual(p.seen(), before, id); assert.equal(p.$(`said-${said}`).className, "said busy", id); assert.equal(b.disabled, true)
    await p.settle(); await going
    if (how !== "ok") assert.equal(p.$(`said-${said}`).className, "said no", `${id} ${how}`)
    else if (["keep", "drop"].includes(id)) assert.equal(p.$("said-sum").className, "said ok")
    else if (id === "end") assert.equal(p.$("told").value, TOLD)
    else assert.ok(p.$("talk").children.length >= 2, id)
    assert.ok(sent === null || sent.what, id)
  }
})

test("what was kept goes to the job without a name, and TypeSafe says for which reading it speaks", async () => {
  let at = new Date("2027-01-02T10:00:00Z"), marks = null
  const asked = [], JOB = { id: "job-1", when: "my son eats no gluten", want: "to cook one meal for all", so: "I can sit down with everybody", in_the_way: "No help came.", sure: 0.9, words: [], made_up: true, who: [] }
  const g = makeGenesis({
    file: join(mkdtempSync(join(tmpdir(), "harbour-heard-")), "g.json"), jobs: () => [JOB], look: async () => ({ products: [], offers: [] }), customers: () => [], now: () => at, visit: async () => ({}),
    ask: async (q) => { asked.push(q); return says({ add: [{ when: "I am a guest who eats no gluten", want: "to give no trouble", so: "I can enjoy the evening", why: "It may." }], plan: PLAN }) },
    check: async (q) => { if (!marks) throw new Error("down"); return Object.fromEntries(Object.keys(q.questions).map((k) => [k, marks[k] ?? 0.1])) },
  })
  await g.round(); at = new Date(at.getTime() + 1)
  assert.equal(g.mayTell(null).status, 403); assert.equal(g.heard("job-9", { says: TOLD, via: "alone" }).status, 409)
  assert.equal(g.heard("job-1", { says: TOLD, via: "alone" }).status, 200)
  const e = () => g.jobs()["job-1"].evidence[0]
  assert.equal(e().readings, null); assert.match(genesisPage(g), /not placed with a reading[^]*My sister came over/)
  marks = { r2_for: 0.9 }; await g.round()
  assert.deepEqual([e().readings, g.view("job-1").known], [{ r2: 1 }, 2]); assert.doesNotMatch(genesisPage(g), /not placed with a reading|undefined/)
  at = new Date(at.getTime() + 7 * 36e5); await g.round()
  assert.match(asked.findLast((q) => q.system.includes("keep the problem open")).user, /My sister came over/)
})
