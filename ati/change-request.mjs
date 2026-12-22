/**
 * A change request, landed where the change has to happen.
 *
 * Someone at Harbour asks for a change to the shop. The developer agent gets no notes about how the
 * shop is set up. It reads the system as it is at that moment (system-picture.mjs) and works out from
 * that where the change has to happen. That can be in the shop's data, in the shop front's code, or
 * in both: then two teams each have a part.
 *
 *   data   The data belongs to Catalogue and stock. The agent prepares the change as a few steps of
 *          kinds that code knows how to carry out. Code checks them against the shop as it is.
 *          A person on that team says yes or no. After a yes, code makes the calls with that team's
 *          own rights (catalogue-change.mjs).
 *   code   The pages belong to the shop front's team. The agent drafts the change. It becomes a draft
 *          pull request that names the ticket; the team reviews, tests and merges it.
 *
 * The backlog comes first, as for everything the developer agent does. Each team gets its own ticket
 * with its own part, and the tickets name each other. No mail goes to a person and no pull request is
 * opened before its ticket is on the board.
 *
 * The model reasons; code holds what must be exact. A file it names must be a file of the shop front.
 * A draft must apply to the code as it is. A step must hold against what the shop holds.
 *
 * What is kept here (change-requests.json) belongs to the server alone: the request, where it landed,
 * the tickets, and what a person decided.
 */
import { randomBytes } from "node:crypto"
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { shopRights, missingRights } from "./shop-rights.mjs"
import { REPO } from "./code-explorer.mjs"
import { apply, sentences, branchOf } from "./developer.mjs"
import { look as lookNow, inLines, wordsOf, inCode, inData, shopFrontFiles, SHOP } from "./system-picture.mjs"
import { MOVES, checkPlan } from "./catalogue-change.mjs"

/** Where a ticket can be opened on the board, by its key. */
const BROWSE = process.env.TICKET_BROWSE_URL ?? "https://transformaitive.atlassian.net/browse/"
export const SERVICES = { catalogue: "Catalogue and stock", shop: "Shop front" }
const KEEP = 100
const KEEP_DAYS = 30
const PR_DAYS = 14 // a draft that got no pull request in this time is let go
const PER_DAY = 12
const MAX_FILES = 4
const FILE_CHARS = 12000
const DRAFT_CHARS = 15000
const USER_CHARS = 19000 // what one question to the model may hold
const PILOT_REPO = "MartijnOost/harbour-pilot"
export const kindBranch = (id) => `agent-step/${String(id).toLowerCase()}`

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
/** Words of a model that go to a board or a mail: no links, no addresses, cut at a sentence. */
const plain = (text, n) => sentences(String(text ?? "").replace(/https?:\/\/\S+|\bwww\.\S+/gi, "[link removed]").replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[address removed]"), n)
const short = (file) => file.replace(`${SHOP}/`, "")
/** A missing kind of step, as it reads after "a step to": "set the country of origin of named products". */
const needOf = (missing) => { const t = String(missing ?? "").trim().replace(/^(a step (that would |to )?|to )/i, "").replace(/\.$/, ""); return t ? t[0].toLowerCase() + t.slice(1) : t }
const parse = (text) => JSON.parse(String(text).slice(String(text).indexOf("{"), String(text).lastIndexOf("}") + 1))
/** A model sometimes answers in a form that cannot be read. One more try, then it is an error. */
const readable = async (ask) => { try { return parse(await ask()) } catch (error) { if (!(error instanceof SyntaxError)) throw error; return parse(await ask()) } }
const themeOf = (ref) => `req-${String(ref).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20)}`
/**
 * The title of a ticket: what is asked, without the opening that only says for whom, and cut at a word, never in one.
 */
export function titleOf(request, n = 110) {
  let t = clip(request, 500).replace(/^on behalf of [^:]{1,80}:\s*/i, "").replace(/^please\s+/i, "")
  t = t ? t[0].toUpperCase() + t.slice(1) : "A change"
  if (t.length > n) t = `${t.slice(0, n).replace(/\s+\S*$/, "").replace(/[,;:(]+$/, "")}…`
  return `Change request: ${t}`
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`

export const LAND = `You are the developer agent of Harbour Group, a food retailer. Someone at Harbour asked for a change to the online shop. You work out where the change has to happen. You do not make it.

You get the request and a picture of the system. Code read that picture from the system itself a moment ago: the pages of the shop front, the parts each page shows, what each part reads from the backend and for how long the shop front keeps what it read, what the running shop holds right now, where that data is set up in the code, and where the words of the request occur in the code and in the data. The picture is exact. Reason from it. Assume nothing about this system that the picture does not show.

A change can have two parts, and it often needs both:
- "data": what the shop holds has to change. The data belongs to the team of Catalogue and stock. You prepare the change as steps. A person on that team says yes or no, and after a yes code carries the steps out. Use only the kinds of step you are given. Never change data by changing code.
- "code": the code of the shop front has to change. It belongs to the shop front's team. You name the files; the change itself is drafted after this, as a draft pull request for that team.

Work it out in this order:
1. Which page or part is the request about, and what does it read to show what it shows?
2. Does the running shop hold what that page or part needs? If not, the data has a part.
3. Would the shop front show changed data by itself? Look at "kept". Where the shop front keeps a list with no end date and what makes it ask again has nothing to do with this change, changed data stays unseen until the code changes. Then the code has a part too, and you say so plainly in its "why". Say there too that this is a change for one time: once the shop front asks again, later changes to that data show by themselves.
4. Does the request ask for something the pages do not do, or for other words on them? Then the code has a part.
Where the pages already do what is asked once the data is there, change the data and leave the page's layout alone.

The picture says what each page and part reads, not what it does with it. When your answer depends on what a part does with what it reads, name the files you have to read in "read_first", at most 4. You then get those files and are asked again. Do this only when it would change your answer.

Use only names that stand in the request or in the picture. Write product titles exactly as the picture does. When the request does not say which products belong where and the shop's data shows a grouping, use that grouping. When nothing shows it, prepare no steps and say what the team has to decide first.

Reply with only strict JSON (double quotes, no comments, no markdown):
{
 "understood": "what is asked, in one plain sentence",
 "today": "what the system does today that matters for this request, in at most three plain sentences, each resting on the picture",
 "data": {"needed": true or false, "why": "one or two plain sentences for the team of Catalogue and stock", "steps": [], "decide_first": "what that team has to decide before steps can be prepared, or empty", "missing": "only when the data has a part and none of the kinds of step given can make it: the kind of step that would, in one plain sentence (for example: set the country of origin of named products); else empty"},
 "code": {"needed": true or false, "why": "one or two plain sentences for the shop front's team", "what": "what has to change in the code, in plain words, at most three sentences", "files": ["at most 4 files to change, each written exactly as in the picture or in the looked-up words"]},
 "first": "data" or "code" or "either",
 "read_first": ["files you have to read before you can answer, each written exactly as in the picture; empty when the picture is enough"],
 "why_not": "only when nothing can or should change: why"
}
"steps" holds the steps for the data, each of one of the kinds given; it stays empty when the data has no part. Never bend a kind of step to do something it was not made for: when none fits, say so in "missing".`

export const DRAFT = `You are the developer agent of Harbour Group, a food retailer. Someone at Harbour asked for a change to the online shop. It was worked out from the system itself that the code of the shop front has a part in it, and what that part is. You draft that part as the smallest change that does it.

You get the request, what the system does today, what has to change in the code, and the files to change as they are now.

Change only these files, and only what is needed. Do not refactor, rename, reformat or fix anything else. Keep the style of the code around it. Change no data here: the team that owns the data changes it. If it cannot be done safely in these files, say so and propose nothing.

Reply with only strict JSON (double quotes, no comments, no markdown):
{
 "changes": [{"file": "a file exactly as given", "edits": [{"find": "text that occurs exactly once in that file, copied exactly, including spaces and line breaks", "replace": "what to put in its place"}]}],
 "explanation": "for the team, in plain language: what changes and why, at most 3 sentences",
 "also_affects": "what else behaves differently after this change, in one plain sentence, or empty",
 "still_needed": "what is still needed besides these files, in one plain sentence, or empty",
 "why_not": "only when you propose nothing: why"
}
At most 4 edits per file.`

export const KIND = `You are the developer agent of Harbour Group, a food retailer. A change to the shop's data was asked for, and you could not prepare it: none of the kinds of step you have can make it. You now draft that missing kind of step, for the platform's people to review. They decide whether it goes in; until then nothing changes.

A kind of step lives in one file, catalogue-change.mjs, in four places: the list MOVES (what you are told you may use), inWords (the step in plain words for the person who says yes), checkPlan (what code checks before anyone is asked: the products named are sold, each value is of the right form), and carryOut (the calls to the shop, made after a person's yes, with the team's own rights). Every call carryOut makes must be in catalogue-contract.json, the cut of the shop's Admin API that the team of Catalogue and stock allows. The shop is Medusa 2. A product is changed with POST /admin/products/{id}, whose body holds only the fields to change. A product's own fields include subtitle, material, origin_country (a two-letter country code in lower case, such as "nl"), hs_code, weight, thumbnail (the address of its main picture), images (a list of { url }), and metadata (an object of short texts).

Make the kind as narrow as the need: one field, or a few named fields, never "any field". Check each value in checkPlan: its form and its length. A value that is an address is accepted only when it is an https address of the shop itself: it starts with the shop's own address, taken from process.env.SHOP_URL, never an address of another site. A step that was already done is not done twice. Follow the style of the code around it. Add to the contract only the calls the new kind needs, and remove nothing. The test "the kinds of step and the contract say the same" in catalogue-change.test.mjs lists every kind of step and every call that writes, in order: add the new ones there too, and change nothing else in that file.

You also write a new test file for the kind. It uses node:test and node:assert/strict, imports from "./catalogue-change.mjs", and reaches nothing outside this machine. Give checkPlan a small "data" object made in the test (products as { readable: true, count, items: [{ name }] }). Carry the step out against the stand-in shop: const shop = await standInShop() from "./standin-shop.mjs", then carryOut(steps, { api: shop.url, token: "catalogue@harbour.test" }), and close it with await shop.close() in a finally. Its products are in shop.db.products (title, id), and it records its calls in shop.db.calls. The stand-in holds the team to the shop's own rights, so a call the shop would refuse fails your test. That is wanted: never work around a refusal with a fetchFn of your own; say in "widens" which right the shop has to give first. The test shows that a good step passes and is carried out, and that a wrong value and an unknown product are refused.

When one of the open proposals already adds this kind, do not draft it again: name it in "same_as".

Code does not travel well inside JSON, so the reply has two parts. First a JSON object on its own, in strict JSON:
{"same_as": "the id of an open proposal that adds this kind already, or empty", "move": "the name of the new kind, lower case letters and underscores", "explanation": "for the platform's people, in plain language: what the new kind does and why it was needed, at most 3 sentences", "widens": "what the agent can change in the shop with this that it could not before, in one or two plain sentences", "why_not": "only when you draft nothing: why"}
Then, unless you draft nothing, each edit as a block, and the new test file as one block, with the marker lines exactly as here, each on a line of its own:
===FIND ati/catalogue-change.mjs===
text that occurs exactly once in that file, copied exactly, including spaces and line breaks
===REPLACE===
what to put in its place
===END===
===TEST===
the whole text of the new test file
===END===
The file after FIND is ati/catalogue-change.mjs, ati/catalogue-contract.json or ati/catalogue-change.test.mjs. At most 6 edits per file.`

/**
 * The answer for a kind of step: a JSON object, then the edits and the test as blocks between marker lines.
 * Returns the same shape the JSON answers of the other prompts have.
 */
export function readKind(text) {
  text = String(text ?? "").replace(/\r\n/g, "\n")
  // Marker lines may carry spaces around them; a block may come wrapped in a code fence.
  const lines = text.split("\n")
  const marker = (l) => { const m = l.trim().match(/^===(FIND (\S+)|REPLACE|END|TEST)===$/); return m ? (m[2] ? { kind: "FIND", file: m[2] } : { kind: m[1] }) : null }
  const unfence = (body) => { const b = [...body]; while (b.length && /^```/.test(b[0].trim())) b.shift(); while (b.length && /^```\s*$/.test(b.at(-1).trim())) b.pop(); return b.join("\n") }
  const first = lines.findIndex(marker)
  let head = {}
  try { head = parse(first < 0 ? text : lines.slice(0, first).join("\n")) } catch { head = {} }
  const changes = []
  let test = "", at = first < 0 ? lines.length : first
  while (at < lines.length) {
    const m = marker(lines[at])
    if (!m) { at++; continue }
    const until = (kinds, from) => { let i = from; while (i < lines.length && !kinds.includes(marker(lines[i])?.kind)) i++; return i }
    if (m.kind === "FIND") {
      const r = until(["REPLACE"], at + 1), e = until(["END"], r + 1)
      if (r >= lines.length || e >= lines.length) break
      let c = changes.find((x) => x.file === m.file)
      if (!c) changes.push(c = { file: m.file, edits: [] })
      c.edits.push({ find: unfence(lines.slice(at + 1, r)), replace: unfence(lines.slice(r + 1, e)) })
      at = e + 1
    } else if (m.kind === "TEST") {
      const e = until(["END"], at + 1)
      if (e >= lines.length) break // cut off: no test rather than half of one
      test = unfence(lines.slice(at + 1, e))
      at = e + 1
    } else at++
  }
  return { ...head, changes, test, length: text.length }
}

/** Where a kind of step lives, and the files a draft of one may touch. */
export const KIND_FILES = ["ati/catalogue-change.mjs", "ati/catalogue-contract.json", "ati/catalogue-change.test.mjs"]
export const kindTestFile = (move) => `ati/kind-${move.replace(/_/g, "-")}.test.mjs`

/**
 * The draft of a missing kind of step: edits that apply to the files as they are, and a test, or why there is none.
 * Nothing runs here: the draft is tested where it cannot reach this server (the GitHub job that opens it).
 */
export async function draftKind({ need, request, open = [], model, log = null, root = new URL("..", import.meta.url).pathname }) {
  const texts = KIND_FILES.map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }))
  // Of the test file only the test that lists the kinds is shown: the edit to it must be found there.
  const pinned = (t) => { const at = t.indexOf('test("the kinds of step and the contract say the same"'); return at < 0 ? t : t.slice(at, t.indexOf("\n})", at) + 3) }
  const user = [
    "THE KIND OF STEP THAT IS MISSING", need, "",
    "THE REQUEST IT WAS MISSING FOR", request, "",
    "WHAT THE SHOP ITSELF LETS THIS TEAM'S ACCOUNT CALL TODAY (a call outside this is refused by the shop, whatever our contract says; when the new kind needs one, say so plainly in \"widens\")",
    ...((shopRights("catalogue", root) ?? []).map(([m, pattern]) => `${m} ${pattern.source.replace(/\\\//g, "/")}`)), "",
    "OPEN PROPOSALS FOR NEW KINDS OF STEP", ...(open.length ? open.map((k) => `${k.id}: ${k.need}${k.move ? ` (${k.move})` : ""}`) : ["none"]), "",
    ...texts.flatMap((t) => [`FILE ${t.file}${t.file.endsWith(".test.mjs") ? " (only the part to change)" : ""}`, t.file.endsWith(".test.mjs") ? pinned(t.text) : t.text, `END OF FILE ${t.file}`, ""]),
  ].join("\n")
  const read = (d) => {
    if (typeof d?.same_as === "string" && open.some((k) => k.id === d.same_as)) return { same_as: d.same_as }
    const move = String(d?.move ?? "")
    if (!/^[a-z][a-z_]{2,30}$/.test(move) || MOVES.some((m) => m.move === move)) return { why_not: plain(d?.why_not, 600) || "It named no new kind of step." }
    const changes = []
    for (const c of (Array.isArray(d.changes) ? d.changes : []).slice(0, KIND_FILES.length)) {
      const t = texts.find((x) => x.file === c?.file)
      const edits = (Array.isArray(c?.edits) ? c.edits : []).slice(0, 6).map((e) => ({ find: String(e?.find ?? ""), replace: String(e?.replace ?? "").slice(0, 4000) }))
      const after = t && edits.length && !changes.some((x) => x.file === t.file) ? apply(t.text, edits) : null
      if (!after) return { why_not: plain(d.why_not, 600) || "The draft did not apply to the files as they are.", missed: `The change for ${c?.file ?? "a file"} did not apply.` }
      if (t.file.endsWith(".json")) { try { JSON.parse(after) } catch { return { missed: "The contract is no longer valid JSON after the change." } } }
      changes.push({ file: t.file, edits })
    }
    const code = changes.find((c) => c.file === KIND_FILES[0])
    if (!code) return { why_not: plain(d.why_not, 600) || "It changed nothing in catalogue-change.mjs." }
    const test = String(d.test ?? "")
    // The test runs where it can reach nothing that matters (the GitHub job); here it is only held to its form.
    if (test.length < 200 || test.length > 12000) return { missed: `The test is ${test.length} characters long; it must be between 200 and 12000.` }
    if (!/["']\.\/catalogue-change\.mjs["']/.test(test)) return { missed: "The test must import from ./catalogue-change.mjs." }
    // A call the new kind needs, and the shop's own rules refuse this team today: said with the draft, because a
    // person's yes would stop on it. Unknown when the shop's code is not here.
    const rights = shopRights("catalogue", root)
    const contract = changes.find((c) => c.file === KIND_FILES[1])
    let needs = []
    if (rights) { try { needs = missingRights(JSON.parse(contract ? apply(texts.find((t) => t.file === KIND_FILES[1]).text, contract.edits) : texts.find((t) => t.file === KIND_FILES[1]).text), rights) } catch { needs = [] } }
    return { move, changes, test, test_file: kindTestFile(move), explanation: plain(d.explanation, 600), widens: plain(d.widens, 400), ...(needs.length ? { needs_rights: needs.slice(0, 6) } : {}) }
  }
  const ask = async (text) => {
    const raw = await model(KIND, text.slice(0, USER_CHARS), { fixture: "CHANGE_KIND_FIXTURE", max_tokens: 8000 })
    const got = read(readKind(raw))
    // What came back, when it did not hold: its length and how it ends, for whoever reads the server's log.
    if (got.missed || got.why_not) log?.(`Draft of a kind of step did not hold (${got.missed ?? got.why_not}). The answer was ${String(raw).length} characters; it ends: ${JSON.stringify(String(raw).slice(-300))}`)
    return got
  }
  const first = await ask(user)
  if (!first.missed) return first
  const again = await ask(`YOUR EARLIER DRAFT DID NOT HOLD. ${first.missed} Every "find" must occur exactly once in its file, copied exactly. Draft it again, in full.\n\n${user}`)
  return again.missed ? { why_not: again.missed, missed_twice: true } : again
}

// ---- What the agent is given ---------------------------------------------------------------------

/** The words of the request, looked up in the code and in what the shop holds. */
export function ground(request, seen, repo = REPO) {
  const words = wordsOf(request)
  return { words, in_code: inCode(words, repo), in_data: inData(words, seen.data) }
}

function groundLines(g, budget = 4500) {
  if (!g.words.length) return ""
  const found = g.words.map((word) => ({
    word,
    data: g.in_data.filter((h) => h.word === word).map((h) => `${h.field === "name" ? "the name" : h.field} of ${plural(h.items, "item")} in ${h.thing}`),
    code: g.in_code.filter((h) => h.word === word).map((h) => `   ${short(h.file)} line ${h.line}: ${clip(h.text, 100)}`),
  }))
  const text = () => ["THE WORDS OF THE REQUEST, LOOKED UP IN WHAT THE SHOP HOLDS AND IN THE CODE", ...found.flatMap((f) => [`"${f.word}": in what the shop holds: ${f.data.length ? f.data.join(", ") : "nowhere"}. In the code: ${f.code.length ? "" : "nowhere."}`, ...f.code])].join("\n")
  // When it does not fit, the word with the most places gives one up, until it fits.
  while (text().length > budget && found.some((f) => f.code.length > 1)) found.reduce((a, b) => (b.code.length > a.code.length ? b : a)).code.pop()
  return text()
}

/** The files of the shop front a list names: written as in the picture or in full, and never one it does not have. */
export function filesNamed(list, repo = REPO) {
  const files = shopFrontFiles(repo)
  const fileOf = (name) => { const n = String(name ?? "").trim().replace(/^\.\//, "").replace(/^src\//, ""); return files.find((f) => f === n || f === `${SHOP}/${n}`) ?? null }
  return [...new Set((Array.isArray(list) ? list : []).slice(0, 12).map(fileOf).filter(Boolean))]
}

/**
 * Everything the agent gets to work out where a change lands, as one text.
 *   read   files it asked to read first: they are added as they are now, and the picture narrows to the pages that use them
 */
export function landText({ request, as, seen, grounding, read = [], said = [], inForce = [], repo = REPO }) {
  const held = inForce.length ? ["", "THE RULES IN FORCE, CONFIRMED BY THE TEAMS AT THE RULES DESK. They hold for every request: what you prepare must follow them.", ...inForce.map((x) => `${x.team}: ${x.text}`)] : []
  const told = [...held, ...(said.length ? ["", "WHAT THE TEAMS SAID ON THEIR TICKETS, WHEN YOU ASKED THEM. Use it: it is information from the people who own the part.", ...said.map((x) => `${x.team} (${x.key}): ${x.text}`)] : [])]
  const head = [`REQUEST (from ${as})`, request, ...told, "", "THE KINDS OF STEP FOR THE SHOP'S DATA", ...MOVES.map((m) => JSON.stringify(m))].join("\n")
  const words = groundLines(grounding, read.length ? 2500 : 4500)
  let files = ""
  if (read.length) {
    let left = 8500
    const lines = ['THE FILES YOU ASKED TO READ, AS THEY ARE NOW. Answer in full now, and leave "read_first" empty.']
    for (const f of read) {
      const text = readFileSync(join(repo, f), "utf8")
      if (text.length > left) { lines.push(`FILE ${short(f)}: too long to show here (${text.length} characters).`); continue }
      lines.push(`FILE ${short(f)}`, text, `END OF FILE ${short(f)}`)
      left -= text.length
    }
    files = lines.join("\n")
  }
  const picture = inLines(seen, { budget: USER_CHARS - head.length - words.length - files.length - 10, about: read.map(short) })
  return [head, picture, words, files].filter(Boolean).join("\n\n")
}

// ---- What code holds -----------------------------------------------------------------------------

/**
 * The agent's reading of where the change lands, held to what must be exact. The part to do first comes first.
 * Returns { understood, today, first, parts: [{ service, way, why, ... }], why_not? }.
 */
export function checkLanding(reply, { request, seen, repo = REPO }) {
  const out = { understood: plain(reply?.understood, 240), today: plain(reply?.today, 500), first: ["data", "code"].includes(reply?.first) ? reply.first : "either", parts: [] }
  const needed = (part) => part?.needed === true || part?.needed === "true"
  if (needed(reply?.data)) {
    const plan = checkPlan({ steps: reply.data.steps, why_not: reply.data.decide_first }, { request, data: seen.data })
    // `gave`: steps were given and did not hold. That is worth one more try; a team that has to decide first is not.
    const missing = plan.ok ? "" : plain(reply.data.missing, 240)
    out.parts.push({ service: "catalogue", way: "data", why: plain(reply.data.why, 400), ...(missing ? { missing } : {}), ...(plan.ok ? { steps: plan.steps, lines: plan.lines } : { no_steps: plan.problems.map((p) => plain(p, 300)).join(" "), ...(Array.isArray(reply.data.steps) && reply.data.steps.length ? { gave: true } : {}) }) })
  }
  if (needed(reply?.code)) {
    out.parts.push({ service: "shop", way: "code", why: plain(reply.code.why, 400), what: plain(reply.code.what, 500), files: filesNamed(reply.code.files, repo).slice(0, MAX_FILES) })
  }
  if (out.first === "code") out.parts.reverse()
  if (!out.parts.length) out.why_not = plain(reply?.why_not, 500) || "It found nothing that has to change."
  return out
}

/** The draft for the code's part: edits that apply to the files as they are, or why there is none. */
export async function draftCode({ request, as, landing, part, model, repo = REPO }) {
  if (!part.files?.length) return { why_not: "It could not name a file of the shop front for this change." }
  const texts = part.files.map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") }))
  if (texts.some((t) => t.text.length > FILE_CHARS) || texts.reduce((n, t) => n + t.text.length, 0) > DRAFT_CHARS) return { why_not: "The files are too long to draft a change in safely." }
  const data = landing.parts.find((p) => p.way === "data")
  const user = [
    `REQUEST (from ${as})`, request, "",
    "WHAT THE SYSTEM DOES TODAY", landing.today || "(not said)", "",
    "WHAT HAS TO CHANGE IN THE CODE", part.what || part.why, "",
    ...(data ? ["WHAT CHANGES IN THE DATA, BY THE TEAM THAT OWNS IT", ...(data.lines ?? [data.why]), ""] : []),
    ...texts.flatMap((t) => [`FILE ${short(t.file)}`, t.text, `END OF FILE ${short(t.file)}`, ""]),
  ].join("\n")
  const read = (d) => {
    const changes = []
    for (const c of (Array.isArray(d.changes) ? d.changes : []).slice(0, MAX_FILES)) {
      const t = texts.find((x) => x.file === c?.file || short(x.file) === c?.file)
      const edits = (Array.isArray(c?.edits) ? c.edits : []).slice(0, 4).map((e) => ({ find: String(e?.find ?? ""), replace: String(e?.replace ?? "").slice(0, 3000) }))
      // Only a change that really applies to the code as it is now is kept, and all of it or none.
      if (!t || !edits.length || changes.some((x) => x.file === t.file) || !apply(t.text, edits)) return { why_not: plain(d.why_not, 600) || "The drafted change did not apply to the code as it is.", missed: `The change for ${c?.file ?? "a file"} did not apply.` }
      changes.push({ file: t.file, edits })
    }
    if (!changes.length) return { why_not: plain(d.why_not, 600) || "It proposed no change." }
    return { changes, explanation: plain(d.explanation, 600), also_affects: plain(d.also_affects, 300), still_needed: plain(d.still_needed, 300) }
  }
  const ask = async (text) => read(await readable(() => model(DRAFT, text.slice(0, USER_CHARS + 500), { fixture: "CHANGE_DRAFT_FIXTURE", max_tokens: 6000 })))
  const first = await ask(user)
  if (!first.missed) return first
  // A draft that did not apply is most often a "find" that was not copied exactly. One more try, told so.
  const again = await ask(`YOUR EARLIER DRAFT DID NOT APPLY TO THE FILES. ${first.missed} Every "find" must be text that occurs exactly once in its file, copied exactly, with the same spaces and line breaks. Every "file" must be one of the files given. Draft it again.\n\n${user}`).catch(() => first)
  const { missed, ...out } = again
  return out
}

/** After the deploy: is the change asked for there in the shop as it runs now? */
export const VERIFY = `You are the developer agent of Harbour Group, a food retailer. A change someone at Harbour asked for was merged, and the shop was deployed again. You check whether the shop as it runs now does what was asked. You get the request, what was to change, the files of that change as they are now, and the system as it is now: the shop front's pages, what they read, and what the shop holds.
Say it is done only when what you see shows it. Write plain words, no code.
Answer with JSON only: {"done": true or false, "found": "what you saw, in one or two plain sentences"}`

/** Whether a commit of harbour-shop is in the shop this server runs: the checkout under backend/ holds it. */
/** The agent cannot go on with a team's part: it asks that team on its ticket. */
export const ASK = `You are the developer agent of Harbour Group, a food retailer. Someone at Harbour asked for a change to the online shop. You worked out that a part of it belongs to the team named below, but you could not prepare that part: the reason is given. You ask that team one question on its ticket, so that you can go on.
Give 2 to 4 options the team can choose from, in plain words. When what you miss is information (a name, a file, where something comes from, a choice), ask for it. One option is always that the team does it by hand. Say which option you recommend, and why, in one sentence. Do not invent what the system can do.
Answer with JSON only: {"question": "one plain sentence", "options": ["...", "..."], "recommended": 1, "why": "one sentence"}`

/** People answered on the ticket: what did they decide? */
export const READ = `You are the developer agent of Harbour Group, a food retailer. You asked a team a question on its ticket. Below are your question and what people wrote on the ticket since. Work out what they decided.
"again": they gave you information or a choice that lets you work the change out again. "by_hand": they make the change themselves. "drop": they will not make it. "unclear": you cannot tell, or they asked you something back.
What you can do yourself is only this: work the change out again with what they said, and then either prepare steps for the shop's data of the kinds you know, or draft a change to the shop front's code, or ask them again. You cannot upload, send, post lists, attach files or do anything else.
"reply" is only used when the decision is "unclear": then it is one plain question back to them, or a short answer to what they asked. Never promise anything in it.
Answer with JSON only: {"decision": "again" | "by_hand" | "drop" | "unclear", "said": "what they told you, as information you can use, in one or two plain sentences", "reply": "only for unclear: your question back, in plain words"}`

/** After a team decided: did a later comment change that decision? */
export const CHANGED = `You are the developer agent of Harbour Group, a food retailer. A team decided something on its ticket earlier, and you acted on it. People wrote on the ticket again since. Work out whether they changed that decision.
"again": they now give you information or a choice that lets you work the change out again, in place of what was decided. "by_hand": they now make the change themselves. "drop": the change is now not made at all. "same": nothing they wrote changes the earlier decision: a remark, a thank-you, a question to someone else, or the same decision in other words.
Only a clear statement by a person changes a decision. In doubt it is "same".
Answer with JSON only: {"decision": "again" | "by_hand" | "drop" | "same", "said": "what they say now, as information you can use, in one or two plain sentences; empty for same"}`

/** A new request, and the ones already on the boards: is it one of them? */
export const SAME = `You are the developer agent of Harbour Group, a food retailer. A new request for a change to the online shop came in. Below are the requests already on the teams' boards and not finished. Decide whether the new request asks for the same change as one of them: the same outcome for customers, in other words or from another team. A new request that asks for part of what one of them already asks is the same too: that one covers it. A new request that asks for clearly more, or for something else, is not the same.
Answer with JSON only: {"same": "the reference of that request, for example H-3AC8CE, or null", "why": "one plain sentence"}`

export function deployedHere(sha, repo = REPO) {
  if (typeof sha !== "string" || !/^[0-9a-f]{7,64}$/.test(sha)) return false
  try { execFileSync("git", ["-C", join(repo, "backend"), "merge-base", "--is-ancestor", sha, "HEAD"], { stdio: "ignore" }); return true } catch { return false }
}

// ---- The tickets ---------------------------------------------------------------------------------

/**
 * The ticket for one team's part: what was asked, why it is with this team, and the prepared steps or the draft.
 *   other   the other team's part of the same request, when there is one
 *   set_up  where the data is set up in the code, for the team that owns the data
 */
export function partTicket({ ref, request, as, landing, part, other = null, base = "", set_up = "" }) {
  const label = SERVICES[part.service] ?? part.service
  const cut = (text, n) => String(text ?? "").slice(0, n)
  const lines = [`${as} asked: ${cut(request, 500)}`, `Reference: ${ref}${base ? `. The whole trail: ${base}/ati/ref/${ref}` : ""}`, ""]
  if (part.way === "none") lines.push("The developer agent read the system and has no change to suggest:", cut(part.why, 600) || "It found nothing that has to change.", "", "Nothing was prepared and there is no pull request for this ticket.")
  else {
    lines.push(`Why this is with ${label}: ${part.why || "(not said)"}`)
    if (landing?.today) lines.push(`What the system does today: ${landing.today}`)
    lines.push("")
  }
  if (part.way === "data") {
    if (part.lines?.length) {
      lines.push("The prepared change, checked against the shop as it is now:", ...part.lines.map((l) => `- ${l}`), "",
        "A person on the team says yes or no: they get a mail with these steps. After a yes the system makes exactly this change, with the team's own rights. Nothing changes before that.")
      if (set_up) lines.push(set_up)
    } else if (part.missing) lines.push(`The developer agent has no kind of step for this yet: a step to ${needOf(part.missing)}.`, "It drafts that kind of step for the platform's people to review. Once it is live, it prepares the steps here and a person of the team says yes or no. Nothing needs doing now.")
    else lines.push("The developer agent prepared no steps:", cut(part.no_steps, 600) || "It could not prepare them.", "", "Nothing waits for a yes. The team makes the change by hand, or says what it decides.")
  }
  if (part.way === "code") {
    if (part.what) lines.push(`What has to change: ${part.what}`, "")
    const p = part.proposal
    if (p) {
      lines.push("Suggested change, drafted by the developer agent:", p.explanation || "(no explanation given)")
      let shown = 0
      for (const c of p.changes) {
        lines.push(`File: ${c.file}`)
        for (const e of c.edits) { if (shown++ < 4) lines.push("Replace:", cut(e.find, 400), "With:", cut(e.replace, 400)) }
      }
      if (shown > 4) lines.push(`(and ${plural(shown - 4, "more edit")}: see the draft pull request)`)
      if (p.also_affects) lines.push("", `Also affects: ${p.also_affects}`)
      if (p.still_needed) lines.push("", `Still needed besides this: ${p.still_needed}`)
      lines.push("", "A draft pull request with this change is opened right after this ticket and names it. Its link follows here as a comment.",
        "It is a suggestion. The team decides when this is done, changes or replaces the draft, and reviews and tests it like any other work.")
    } else lines.push("The developer agent has no suggested change:", cut(part.no_draft, 600) || "It found no safe change.", "", "There is no pull request for this ticket.")
  }
  if (other) {
    const theirs = SERVICES[other.service] ?? other.service
    lines.push("", `This request has a second part, for ${theirs}${other.key ? `, on that board as ${other.key}` : ". Its ticket follows"}: ${other.why || (other.way === "data" ? "the shop's data has to change." : "the shop front's code has to change.")}`)
    const order = landing?.first === "either" || !landing?.first ? "The two parts can be done in either order. The request is met when both are done." : `${landing.first === part.way ? "This part" : `The part of ${theirs}`} comes first. The request is met when both are done.`
    lines.push(order)
  }
  return {
    summary: titleOf(request), description: lines.join("\n").slice(0, 5800), labels: ["change-request", "developer-agent"],
    product: part.service, count: false, theme: themeOf(ref), ...(other?.key ? { relates: [other.key] } : {}),
  }
}

// ---- The requests --------------------------------------------------------------------------------

/**
 *   start   asks for the job that opens draft pull requests to run now; without it the job runs on its own schedule
 *   pulls   looks up the pull request of a branch: its address, or null while there is none
 *   move    moves a ticket to In Review, In Progress or Done: { moved }
 *   review  sets the check "Ticket validated" on a branch's pull request, and says whether it is open, merged or closed
 *   deployed says whether a merged commit is in the shop as it runs now
 *   comments reads what people wrote on a ticket since a time, and its status: { comments: [{ at, who, text }], status },
 *            never the agent's own comments (a bare list is read as the comments, with no status)
 *   link    marks on the boards that one ticket blocks another: link(blocker, blocked)
 *   wait    waits a number of milliseconds (tests do not wait)
 */
export function makeChangeRequests({ rules = null, liveMoves = null, pilotRoot = new URL("..", import.meta.url).pathname, file = null, model, ticket, open = null, carry = null, start = null, pulls = null, move = null, review = null, others = null, comments = null, link = null, deployed = deployedHere, wait = (ms) => new Promise((done) => setTimeout(done, ms).unref?.()), look = lookNow, repo = REPO, now = () => new Date(), base = process.env.ATI_PUBLIC_URL ?? "", log = () => {} } = {}) {
  let requests = [], kinds = []
  const checked = new Map() // what was last seen of each pull request that is not the agent's own
  try { if (file && existsSync(file)) ({ requests = [], kinds = [] } = JSON.parse(readFileSync(file, "utf8"))) } catch { requests = []; kinds = [] }
  const save = () => {
    requests = requests.filter((r) => now() - Date.parse(r.at) < KEEP_DAYS * 86400e3).slice(-KEEP)
    kinds = kinds.filter((k) => now() - Date.parse(k.at) < KEEP_DAYS * 86400e3).slice(-20)
    if (file) try { writeFileSync(file, JSON.stringify({ requests, kinds }, (key, value) => (key === "following" ? undefined : value), 1)) } catch { /* the next step saves again */ }
  }
  const at = () => now().toISOString()
  // What is being worked on right now, so that a second run (the timer, a second press) never does the same thing twice.
  const busy = new Set()
  const once = async (ref, fn, otherwise = null) => {
    if (busy.has(ref)) return otherwise
    busy.add(ref)
    try { return await fn() } finally { busy.delete(ref) }
  }
  const step = (r, what, reason = "") => { r.steps.push({ at: at(), what, ...(reason ? { reason: sentences(reason, 700) } : {}) }); save() }
  const labelOf = (p) => SERVICES[p.service] ?? p.service
  const payload = (r, p) => partTicket({ ref: r.ref, request: r.request, as: r.as, landing: r.landing, part: p, other: r.parts.find((x) => x !== p && x.way !== "none") ?? null, base, set_up: p.way === "data" ? r.set_up ?? "" : "" })
  /** A line on a ticket that is already on the board. The board keeps one ticket per request and team; what follows becomes a comment. */
  const comment = async (r, p, lines) => {
    if (!p?.key) return
    const sent = await Promise.resolve(ticket({ summary: titleOf(r.request), description: lines.filter(Boolean).join("\n").slice(0, 5800), labels: ["change-request", "developer-agent"], product: p.service, count: false, theme: themeOf(r.ref) })).catch(() => null)
    if (!sent?.created) log(`Change request ${r.ref}: a comment for ${p.key} did not reach the board.`)
  }

  /**
   * The draft pull request follows its ticket at once: the job that opens it is started, and when the pull request is
   * there its link goes on the ticket. Looks every ten seconds for three minutes, then every two minutes for a while.
   */
  const following = new Set()
  async function follow(r, p) {
    if (!pulls || p.pr || following.has(r.ref)) return
    following.add(r.ref)
    try {
      // The job is started once. Looking again after a restart only looks; the job's own round picks up the rest.
      if (!p.asked) {
        const started = start ? await Promise.resolve(start()).catch(() => null) : null
        p.asked = at(); step(r, started?.started ? "The draft pull request is being opened" : "The draft pull request is opened on the next round, within about ten minutes")
      }
      for (let n = 0; n < 28 && !p.pr; n++) {
        await wait(n < 18 ? 10e3 : 120e3)
        // The job may have looked before the draft was there: after two minutes without a pull request, once more.
        if (n === 12 && !p.asked_again && start) { p.asked_again = at(); save(); await Promise.resolve(start()).catch(() => null) }
        const url = await Promise.resolve(pulls(branchOf(themeOf(r.ref)))).catch(() => null)
        if (typeof url !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)) continue
        p.pr = url
        step(r, "The draft pull request is open, and its link is on the ticket", url)
        await comment(r, p, [`The draft pull request for this ticket: ${url}`, "It is a draft: the team reviews, tests and merges it, or closes it. It can be merged once this ticket is Validated."])
      }
      await toReview(r, p)
    } finally { following.delete(r.ref) }
  }

  /** The ticket of a draft goes to In Review, once. */
  async function toReview(r, p) {
    if (!move || !p.pr || p.in_review) return
    p.in_review = at(); save()
    const m = await Promise.resolve(move(p.key, "In Review")).catch(() => null)
    if (m?.moved) step(r, `${p.key} is in review`, "A person of the team reads the ticket and the draft, and moves the ticket to Validated. Then the draft can be merged.")
    else log(`Change request ${r.ref}: ${p.key} could not be moved to In Review.`)
  }

  /**
   * After the merge and the deploy, the agent checks the shop as it runs now, once. Done when it shows what was asked;
   * otherwise back to In Progress. The outcome is stored before the ticket hears of it.
   */
  async function verify(r, p) {
    if (p.verdict) return
    let verdict = null
    try {
      const seen = await look()
      const files = (p.proposal?.changes ?? []).map((c) => c.file)
      const shown = files.flatMap((f) => { try { const t = readFileSync(join(repo, f), "utf8"); return t.length <= FILE_CHARS ? [`FILE ${short(f)}`, t, `END OF FILE ${short(f)}`, ""] : [] } catch { return [] } })
      const head = [`REQUEST (from ${r.as})`, r.request, "", "WHAT WAS TO CHANGE", p.what || p.why || "(not said)", "", ...shown].join("\n")
      const user = [head, inLines(seen, { budget: Math.max(3000, USER_CHARS - head.length - 10), about: files.map(short) })].join("\n\n")
      const d = await readable(() => model(VERIFY, user.slice(0, USER_CHARS + 500), { fixture: "CHANGE_VERIFY_FIXTURE", max_tokens: 800 }))
      if (typeof d?.done === "boolean") verdict = { done: d.done, found: plain(d.found, 400) || "It said nothing about what it saw." }
    } catch (error) { log(`Change request ${r.ref}: the check after the deploy failed (${clip(error.message ?? error, 120)}).`) }
    if (!verdict) { p.check_tries = (p.check_tries ?? 0) + 1; save(); return }
    p.verdict = { ...verdict, at: at() }; save()
    step(r, verdict.done ? "After the deploy, the agent checked the shop: it does what was asked" : "After the deploy, the agent checked the shop: it does not do what was asked yet", verdict.found)
    await comment(r, p, [verdict.done ? "Checked after the deploy: the shop does what was asked." : "Checked after the deploy: the shop does not do what was asked yet. The ticket goes back to In Progress.", `What the agent saw: ${verdict.found}`])
    if (move) {
      const to = verdict.done ? "Done" : "In Progress"
      const m = await Promise.resolve(move(p.key, to)).catch(() => null)
      if (m?.moved) step(r, `${p.key} is ${to === "Done" ? "done" : "back in progress"}`)
      else log(`Change request ${r.ref}: ${p.key} could not be moved to ${to}.`)
    }
  }

  /** Requests on the boards that are not finished: a part with a ticket that is not done, closed or dropped. */
  const openOnBoards = (r) => requests.filter((x) => x !== r && !x.joined && now() - Date.parse(x.at) < 30 * 86400e3 && x.parts.some((p) => p.key && !p.verdict && !p.closed && !["closed", "drop"].includes(p.question?.answered?.decision))).slice(-15)

  /** The same change as one already on the boards: the new request joins it, and its teams hear of it there. */
  async function joinTwin(r, tries = 0) {
    const open = openOnBoards(r)
    if (!open.length) return false
    let d = null
    try {
      const user = ["THE NEW REQUEST", `${r.as}: ${r.request}`, "", "ON THE BOARDS", ...open.map((x) => `${x.ref} (asked by ${x.as}; ${x.parts.filter((p) => p.key).map((p) => `${p.key} for ${labelOf(p)}`).join(", ")}): ${clip(x.request, 300)}`)].join("\n")
      d = await readable(() => model(SAME, user, { fixture: "CHANGE_SAME_FIXTURE", max_tokens: 300 }))
    } catch (error) { log(`Change request ${r.ref}: could not compare with the boards (${clip(error.message ?? error, 100)})`); return false }
    const twin = typeof d?.same === "string" ? open.find((x) => x.ref === d.same.trim().toUpperCase()) : null
    log(`Change request ${r.ref}: compared with ${open.length} on the boards: ${twin ? `same as ${twin.ref}` : "none the same"} (${clip(plain(d?.why, 160), 160)})`)
    if (!twin) return false
    // The boards have the last word: a request whose tickets are all done there is not open any more.
    if (comments) {
      const status = async (key) => (await Promise.resolve(comments(key, at())).catch(() => null))?.status ?? null
      const done = (st) => typeof st === "string" && /^(done|closed|resolved)$/i.test(st.trim())
      const keyed = twin.parts.filter((p) => p.key && !p.closed)
      const states = await Promise.all(keyed.map((p) => status(p.key)))
      keyed.forEach((p, i) => { if (done(states[i])) p.closed = at() })
      if (keyed.length && keyed.every((p) => p.closed)) {
        save(); log(`Change request ${r.ref}: ${twin.ref} is done on the boards; compared again without it`)
        return tries < 2 ? joinTwin(r, tries + 1) : false
      }
    }
    r.joined = twin.ref; r.state = "joined"; save()
    step(r, `The same change as ${twin.ref}, which is already on the boards`, plain(d.why, 300) || `It joins ${twin.ref}; no second ticket is made.`)
    log(`Change request ${r.ref}: joined ${twin.ref}`)
    step(twin, `Asked again as ${r.ref}, by ${r.as}`, r.request)
    for (const p of twin.parts.filter((x) => x.key && !x.closed)) await comment(twin, p, [`Developer agent: The same change was asked again, by ${r.as} (reference ${r.ref}): ${r.request}`, "I add it to this ticket instead of making a new one. If it asks for more than this ticket, say so here."])
    return true
  }

  /** Worked out again with what a team said: a part keeps its ticket, and a code part with a pull request stays as it is. */
  function mergeParts(old, fresh) {
    const out = fresh.map((f) => {
      const o = old.find((x) => x.way === f.way && x.service === f.service)
      if (!o) return f
      if (o.pr) return o
      return { ...f, key: o.key, linked: o.linked, named: o.named, question: o.question, waits_on: o.waits_on, ...(o.mailed && !f.steps ? { mailed: o.mailed } : {}), ...(o.kind ? { kind: o.kind } : {}), ...(o.rule ? { rule: o.rule } : {}) }
    })
    for (const o of old) if (o.key && !out.some((x) => x.way === o.way && x.service === o.service)) out.push(o)
    return out
  }

  /** A part the agent could not prepare: it asks the owning team on the ticket, with options. At most two rounds. */
  async function askTeam(r, p) {
    if (!comments || !p.key || p.way === "none" || (p.question?.open) || (p.question?.rounds ?? 0) >= 2) return
    // The team decided to do it by hand, or not at all: nothing more to ask.
    if (p.question?.answered && p.question.answered.decision !== "again") return
    const stuck = p.way === "data" ? p.no_steps : p.no_draft
    if (!stuck || (p.way === "data" && p.steps) || (p.way === "code" && p.proposal)) return
    let q = null
    try {
      const user = [`REQUEST (from ${r.as})`, r.request, "", `THE TEAM: ${labelOf(p)}`, `WHY THIS PART IS THEIRS: ${p.why || "(not said)"}`, `WHY YOU COULD NOT PREPARE IT: ${stuck}`, ...(r.said?.length ? ["", "WHAT TEAMS SAID BEFORE", ...r.said.map((x) => `${x.team}: ${x.text}`)] : [])].join("\n")
      const d = await readable(() => model(ASK, user, { fixture: "CHANGE_ASK_FIXTURE", max_tokens: 800 }))
      const options = (Array.isArray(d?.options) ? d.options : []).map((o) => plain(o, 240)).filter(Boolean).slice(0, 4)
      if (plain(d?.question, 300) && options.length >= 2) q = { text: plain(d.question, 300), options, recommended: Number.isInteger(d.recommended) && d.recommended >= 1 && d.recommended <= options.length ? d.recommended : 1, why: plain(d.why, 300) }
    } catch (error) { log(`Change request ${r.ref}: no question for ${p.key} (${clip(error.message ?? error, 100)}).`) }
    if (!q) q = { text: "I could not prepare this part. How do you want to go on?", options: ["Tell me what I miss, and I work it out again.", "You make the change by hand.", "You will not make this change."], recommended: 1, why: "With what I miss, I can prepare it for you." }
    p.question = { ...q, at: at(), rounds: (p.question?.rounds ?? 0) + 1, open: true }; save()
    step(r, `The developer agent asked ${labelOf(p)} a question on ${p.key}`, q.text)
    log(`Change request ${r.ref}: asked ${p.key} (round ${p.question.rounds}): ${clip(q.text, 160)}`)
    await comment(r, p, [`Developer agent: ${q.text}`, ...q.options.map((o, i) => `${i + 1}. ${o}`), "", `I recommend ${q.recommended}: ${q.why}`, "Answer in a comment on this ticket, in your own words. I read it within a few minutes."])
  }

  const stuck = (p) => p.key && ((p.way === "data" && p.no_steps && !p.steps && !p.missing) || (p.way === "code" && p.no_draft && !p.proposal))

  /**
   * The parts the agent could not prepare. When both are stuck, only the team whose part comes first is asked; the
   * other ticket waits, says on what, and is marked on the boards as blocked by it. Its turn comes once the first
   * part is prepared, or its team has decided.
   */
  async function askStuck(r) {
    const parts = r.parts.filter(stuck)
    if (parts.length < 2) { for (const p of parts) if (!p.waits_on || !waiting(r, p)) await askTeam(r, p); return }
    const first = parts.find((p) => p.way === r.landing?.first) ?? parts[0]
    const second = parts.find((p) => p !== first)
    await askTeam(r, first)
    if (first.question?.open && !second.question?.open) {
      if (second.waits_on !== first.key) {
        second.waits_on = first.key; save()
        step(r, `${second.key} waits for the answer on ${first.key}`, `The part of ${labelOf(first)} comes first; ${labelOf(second)} is asked once it is clear.`)
        log(`Change request ${r.ref}: ${second.key} waits for ${first.key}`)
        if (link) await Promise.resolve(link(first.key, second.key)).catch(() => null)
        await comment(r, second, [`Developer agent: This part waits for the answer on ${first.key} (${labelOf(first)}), which comes first. Once that is clear, I work both parts out again and ask you here if I still need something.`])
      }
    } else await askTeam(r, second)
  }
  /** A part still waits while the part it waits on has an open question. */
  const waiting = (r, p) => r.parts.some((x) => x.key === p.waits_on && x.question?.open)

  /** Reads the answers to an open question on a ticket, and goes on with them. Reminds once after a day. */
  async function listen(r, p) {
    const q = p.question
    if (!comments || !q?.open) return
    // seen_to moves on only once an answer was read: a failed read is tried again with the same comments.
    const got = await Promise.resolve(comments(p.key, q.seen_to ?? q.at)).catch(() => null)
    const said = Array.isArray(got) ? got : got?.comments
    if (!Array.isArray(said)) {
      q.board_fails = (q.board_fails ?? 0) + 1; save()
      if (q.board_fails === 3) step(r, `The comments on ${p.key} could not be read`, "The ticket board did not answer. The developer agent tries again every few minutes.")
      return
    }
    q.board_fails = 0
    // Done on the board: the team closed it. The agent stops asking and reminding there.
    if (typeof got?.status === "string" && /^(done|closed|resolved)$/i.test(got.status.trim())) {
      q.open = false; q.answered = { at: at(), decision: "closed", said: `The ticket is ${got.status} on the board.` }; p.closed = p.closed ?? at(); save()
      step(r, `${p.key} is ${got.status} on the board`, "The developer agent stops asking there.")
      log(`Change request ${r.ref}: ${p.key} is ${got.status}; question closed`)
      return
    }
    const fresh = said.filter((c) => typeof c?.text === "string" && c.text.trim() && typeof c.at === "string")
    if (!fresh.length) {
      if (!q.reminded && now() - Date.parse(q.at) > 86400e3) { q.reminded = at(); save(); await comment(r, p, [`Developer agent: a reminder of my question above. ${q.text}`, "Answer in a comment, in your own words."]) }
      return
    }
    const last = fresh.map((c) => c.at).sort().at(-1)
    let d = null
    try {
      const user = ["YOUR QUESTION", q.text, ...q.options.map((o, i) => `${i + 1}. ${o}`), "", "WHAT PEOPLE WROTE ON THE TICKET SINCE", ...fresh.map((c) => `${clip(c.who, 60) || "Someone"}: ${clip(c.text, 1500)}`)].join("\n")
      d = await readable(() => model(READ, user, { fixture: "CHANGE_READ_FIXTURE", max_tokens: 600 }))
    } catch (error) {
      q.read_fails = (q.read_fails ?? 0) + 1; save()
      log(`Change request ${r.ref}: the answer on ${p.key} could not be read (${clip(error.message ?? error, 100)}).`)
      if (q.read_fails === 3) step(r, `The answer on ${p.key} could not be read`, "The developer agent tries again every few minutes.")
      return
    }
    q.seen_to = last; save()
    const decision = ["again", "by_hand", "drop", "unclear"].includes(d?.decision) ? d.decision : "unclear"
    const told = plain(d?.said, 500) || clip(fresh.map((c) => c.text).join(" "), 500)
    const reply = plain(d?.reply, 500)
    if (decision === "unclear") {
      step(r, `${labelOf(p)} answered on ${p.key}, but it was not clear to the agent`, told)
      if (reply) await comment(r, p, [`Developer agent: ${reply}`])
      return // the question stays open
    }
    q.open = false; q.answered = { at: at(), decision, said: told }; save()
    step(r, `${labelOf(p)} answered on ${p.key}`, told)
    log(`Change request ${r.ref}: ${p.key} answered, the agent read it as "${decision}": ${clip(told, 160)}`)
    // What the agent writes back says only what it will actually do.
    if (decision === "by_hand" || decision === "drop") {
      await comment(r, p, [decision === "by_hand" ? "Developer agent: Understood: you make this change by hand. I do nothing more on this part." : "Developer agent: Understood: this change is not made. I do nothing more on this part."])
      // A part that waited on this one gets its turn, knowing what this team decided.
      r.said = [...(r.said ?? []), { team: labelOf(p), key: p.key, text: `${decision === "by_hand" ? "They make their part by hand." : "They will not make their part."} ${told}` }]; save()
      await askStuck(r)
      return
    }
    // A team's decision is a rule: it goes to the rules desk, and the agent works with it once it is confirmed there.
    if (await toDesk(r, p, told, false)) return
    // With what the team said, the agent works the change out again, and the parts follow as they would the first time.
    r.said = [...(r.said ?? []), { team: labelOf(p), key: p.key, text: told }]
    // Asked twice already: after this, the agent says plainly what it cannot do, and asks no more.
    const lastRound = (q.rounds ?? 1) >= 2
    await comment(r, p, ["Developer agent: Thank you. I work the change out again with what you said, and write here what I can prepare."])
    step(r, "The developer agent works it out again, with what the team said")
    await workAgain(r, p, lastRound)
  }

  /**
   * A team's decision goes to the rules desk as a proposed rule, with its own ticket. Returns true when the part now
   * waits for the desk's yes; false when there is no desk here, or the rule is in force already.
   */
  async function toDesk(r, p, told, changed) {
    if (!rules) return false
    const rule = await Promise.resolve(rules.propose({ service: p.service, statement: told, by: "the developer agent", from: { key: p.key, ref: r.ref }, replaces: p.rule?.in_force ?? null })).catch(() => null)
    if (!rule) return false
    if (rule.state === "in force") { p.rule = { in_force: rule.id }; save(); return false }
    p.rule = { ...(p.rule ?? {}), waits: rule.id, changed: !!changed }; save()
    step(r, `${labelOf(p)}'s decision on ${p.key} is proposed as a rule (${rule.id})`, `"${told}" It is in force once a named person of the team confirms it at the rules desk.`)
    await comment(r, p, [
      `Developer agent: ${changed ? "Understood: that would change the earlier decision." : "Thank you."} A decision of your team is a rule, so it now waits at the rules desk${rule.ticket ? ` and has its own ticket (${BROWSE}${rule.ticket})` : ""}.`,
      `A named person of your team confirms it here: ${rule.desk}`,
      "I work the change out with it as soon as it is confirmed. Until then nothing changes.",
    ])
    return true
  }

  // A rule came into force at the desk: the parts that waited for it, and the parts that rested on the rule it
  // replaces, are worked out again with it.
  // Which requests a rule touches when it comes into force: the ones that waited for it, and the ones that rested on the rule it replaces.
  rules?.touchedBy((rule, replaced) => requests.flatMap((r) => (r.parts ?? [])
    .filter((p) => p.key && !p.closed && !p.outcome && (p.rule?.waits === rule.id || (replaced && p.rule?.in_force === replaced.id)))
    .map((p) => ({ ref: r.ref, key: p.key, team: labelOf(p) }))))
  rules?.onConfirmed(async (rule, replaced) => {
    for (const r of requests) {
      for (const p of r.parts ?? []) {
        const waited = p.rule?.waits === rule.id
        const rested = replaced && p.rule?.in_force === replaced.id
        if (!(waited || rested) || !p.key || p.closed || p.outcome) continue
        await once(r.ref, async () => {
          const changed = rested || p.rule?.changed
          p.rule = { in_force: rule.id }
          r.said = [...(r.said ?? []).filter((x) => x.key !== p.key), { team: labelOf(p), key: p.key, text: `${rule.statement}${replaced ? ` (This replaces their earlier rule: ${clip(replaced.statement, 300)})` : ""}` }]
          // Steps that waited for a yes under the earlier rule are withdrawn: a yes in an old mail must not carry them out.
          if (changed && p.way === "data" && p.steps && !p.outcome) { delete p.steps; delete p.lines }
          if (changed) { if (p.question) p.question.rounds = Math.min(p.question.rounds ?? 1, 1); delete p.kind; delete p.kind_tries; delete p.revisited }
          save()
          step(r, replaced ? `A rule of ${labelOf(p)} was replaced at the rules desk (${rule.id})` : `The rule is confirmed at the rules desk (${rule.id})`, `${replaced ? `Before: "${clip(replaced.statement, 300)}" Now: ` : ""}"${rule.statement}" Confirmed by a named person of the team.`)
          await comment(r, p, [`Developer agent: ${replaced ? "The rule this part rests on was replaced at the rules desk" : "The rule is confirmed at the rules desk"}${rule.ticket ? ` (${BROWSE}${rule.ticket})` : ""}: "${rule.statement}"`, "I work the change out with it now, and write here what I can prepare."])
          await workAgain(r, p, false)
        })
      }
    }
  })

  /** Works a part out again with what its team said, and writes on the ticket what could be prepared. */
  async function workAgain(r, p, lastRound) {
    await work(r, true)
    const again = r.parts.find((x) => x.way === p.way && x.service === p.service) ?? p
    const ready = again.way === "data" ? again.steps : again.proposal
    log(`Change request ${r.ref}: worked out again for ${p.key}: ${ready ? "prepared" : "still not prepared"}`)
    await put(r)
    if (ready) await comment(r, again, [again.way === "data" ? `Developer agent: With what you said, I prepared ${plural(again.steps.length, "step")}. A person of your team gets them to say yes or no; nothing changes before that.` : "Developer agent: With what you said, I drafted a change. Its draft pull request follows here."])
    else if (lastRound && !again.missing) await comment(r, again, [`Developer agent: I worked it out again with what you said, but I still cannot prepare this part. ${sentences(again.way === "data" ? again.no_steps : again.no_draft, 450) || "I have no step for it."} It stays with you, to do by hand.`])
    await askStuck(r)
  }

  /**
   * After a team decided, its ticket is still read: a person can change the decision in a later comment. The agent
   * then says what changed, on the ticket and on the trail, and acts on the new decision. A comment that changes
   * nothing gets no reply.
   */
  async function relisten(r, p) {
    const q = p.question
    if (!comments || !q?.answered || q.open || p.closed || q.answered.decision === "closed") return
    // A decision taken before the rules desk was in the flow: it becomes a proposed rule too, so every rule has its ticket.
    if (rules && !p.rule && !p.outcome && q.answered.decision === "again" && q.answered.said) { await toDesk(r, p, q.answered.said, false); return }
    const got = await Promise.resolve(comments(p.key, q.seen_to ?? q.answered.at)).catch(() => null)
    const said = Array.isArray(got) ? got : got?.comments
    if (!Array.isArray(said)) return
    if (typeof got?.status === "string" && /^(done|closed|resolved)$/i.test(got.status.trim())) { p.closed = p.closed ?? at(); save(); return }
    const fresh = said.filter((c) => typeof c?.text === "string" && c.text.trim() && typeof c.at === "string")
    if (!fresh.length) return
    const last = fresh.map((c) => c.at).sort().at(-1)
    const before = q.answered
    let d = null
    try {
      const user = ["YOUR QUESTION THEN", q.text, "", "WHAT THE TEAM DECIDED THEN", `${before.decision === "by_hand" ? "They make the change by hand" : before.decision === "drop" ? "The change is not made" : "They gave information, and you worked the change out again"}: ${before.said}`, "", "WHAT PEOPLE WROTE ON THE TICKET SINCE", ...fresh.map((c) => `${clip(c.who, 60) || "Someone"}: ${clip(c.text, 1500)}`)].join("\n")
      d = await readable(() => model(CHANGED, user, { fixture: "CHANGE_CHANGED_FIXTURE", max_tokens: 600 }))
    } catch (error) {
      // Tried again on the next look, three times; then these comments are left unread, so one bad read cannot go on for days.
      q.reread_fails = (q.reread_fails ?? 0) + 1
      if (q.reread_fails >= 3) { q.seen_to = last; q.reread_fails = 0 }
      save()
      log(`Change request ${r.ref}: a new comment on ${p.key} could not be read (${clip(error.message ?? error, 100)}).`)
      return
    }
    q.seen_to = last; q.reread_fails = 0; save()
    const decision = ["again", "by_hand", "drop"].includes(d?.decision) ? d.decision : "same"
    const told = plain(d?.said, 500)
    if (decision === "same" || !told || (decision === before.decision && decision !== "again")) {
      log(`Change request ${r.ref}: a new comment on ${p.key} does not change the decision ("${before.decision}").`)
      return
    }
    q.changes = [...(q.changes ?? []), { at: at(), from: before.decision, to: decision, was: clip(before.said, 300), said: told }].slice(-5)
    q.answered = { at: at(), decision, said: told, changed: true }
    // What this team said before no longer counts: what it says now takes its place.
    r.said = [...(r.said ?? []).filter((x) => x.key !== p.key), { team: labelOf(p), key: p.key, text: `${decision === "by_hand" ? "They make their part by hand. " : decision === "drop" ? "They will not make their part. " : ""}${told} (This replaces what they said before: ${clip(before.said, 200)})` }]
    save()
    step(r, `${labelOf(p)} changed its earlier decision on ${p.key}`, `Before: ${clip(before.said, 240)} Now: ${told}`)
    log(`Change request ${r.ref}: ${p.key}: the decision changed from "${before.decision}" to "${decision}": ${clip(told, 160)}`)
    if (decision === "by_hand" || decision === "drop") {
      // Steps that still waited for a yes are withdrawn: a yes in an old mail must not carry them out any more.
      const waited = p.way === "data" && p.steps && !p.outcome
      if (waited) { delete p.steps; delete p.lines; p.no_steps = "The team changed its decision, and the prepared steps were withdrawn." }
      save()
      await comment(r, p, [`Developer agent: Understood, that changes the earlier decision. ${decision === "by_hand" ? "You make this change by hand." : "This change is not made."}${waited ? " The steps I had prepared are withdrawn: a yes in the earlier mail no longer does anything." : ""} I do nothing more on this part.`])
      await askStuck(r)
      return
    }
    // A changed decision is a change to a rule: it waits at the rules desk for a named person's yes.
    if (await toDesk(r, p, told, true)) return
    // A new start for this part: one more question may be asked, and a missing kind of step may be drafted or joined again.
    q.rounds = Math.min(q.rounds ?? 1, 1)
    delete p.kind; delete p.kind_tries; delete p.revisited
    save()
    await comment(r, p, ["Developer agent: Understood, that changes the earlier decision. I work the change out again with what you say now, and write here what I can prepare."])
    step(r, "The developer agent works it out again, with what the team says now")
    await workAgain(r, p, false)
  }

  /** Reads the system, works out where the change lands, and drafts the code's part. Asks the model twice at most. */
  async function work(r, again = false) {
    const old = r.parts ?? []
    if (!again) { r.attempts = (r.attempts ?? 0) + 1; r.steps = []; r.parts = [] }
    save()
    try {
      const seen = await look()
      const one = (thing) => thing.replace(/-/g, " ").replace(/ies$/, "y").replace(/s$/, "")
      const held = Object.entries(seen.data ?? {}).filter(([, d]) => d.readable !== false).map(([thing, d]) => (d.count === 1 ? `1 ${one(thing)}` : `${d.count === 0 ? "no" : d.count} ${thing.replace(/-/g, " ")}`))
      step(r, "The developer agent read the system as it is now", `${plural(seen.shop.pages.length, "page")} of the shop front and the code behind them, and what the shop holds: ${held.join(", ") || "nothing it could read"}.`)
      const grounding = ground(r.request, seen, repo)
      const answer = (user) => readable(() => model(LAND, user.slice(0, USER_CHARS + 500), { fixture: "CHANGE_LAND_FIXTURE", max_tokens: 3000 }))
      const said = r.said ?? []
      // The rules desk is read first: what the teams confirmed there holds for every request.
      const inForce = rules ? Object.keys(SERVICES).flatMap((s) => rules.inForce(s).map((x) => ({ team: SERVICES[s], text: x.statement }))).slice(0, 20) : []
      let text = landText({ request: r.request, as: r.as, seen, grounding, said, inForce, repo })
      let reply = await answer(text)
      // The picture says what a part reads, not what it does with it. The agent can ask to read the code first, once.
      const read = filesNamed(reply?.read_first, repo).slice(0, 4)
      if (read.length) {
        step(r, "It read the code behind the part the request is about", read.map(short).join(", "))
        text = landText({ request: r.request, as: r.as, seen, grounding, read, said, inForce, repo })
        reply = await answer(text)
      }
      let landing = checkLanding(reply, { request: r.request, seen, repo })
      const missed = landing.parts.find((p) => p.gave)
      if (missed) {
        // Steps that did not hold against the shop are most often a name that was not copied exactly. One more try, told so.
        const again = await answer(`YOUR EARLIER STEPS FOR THE DATA DID NOT HOLD AGAINST THE SHOP. ${missed.no_steps} Write every product title and every name exactly as the picture below gives it. Answer again, in full.\n\n${text}`).then((second) => checkLanding(second, { request: r.request, seen, repo })).catch(() => null)
        if (again?.parts.some((p) => p.way === "data" && p.steps)) landing = again
      }
      for (const p of landing.parts) delete p.gave
      r.landing = { understood: landing.understood, today: landing.today, first: landing.parts.length > 1 ? landing.first : null, ...(landing.why_not ? { why_not: landing.why_not } : {}) }
      r.parts = again ? mergeParts(old, landing.parts) : landing.parts
      step(r, landing.parts.length ? `It worked out where the change has to happen: ${landing.parts.map((p) => `${p.way === "data" ? "the data" : "the code"} (${labelOf(p)})`).join(" and ")}` : "It found nothing that has to change", landing.parts.length ? [landing.today, ...landing.parts.map((p) => `${labelOf(p)}: ${p.why}`)].filter(Boolean).join(" ") : landing.why_not)
      const data = r.parts.find((p) => p.way === "data")
      if (data?.steps && seen.set_up_in?.products?.[0]) r.set_up = `The shop's products are set up in ${seen.set_up_in.products[0].file}. This change is made in the running shop, not in that file: a copy of the shop that is set up from it starts without this change.`
      if (data) step(r, data.steps ? `It prepared ${plural(data.steps.length, "step")} for the data` : data.missing ? "It has no kind of step for this data yet" : "It prepared no steps for the data", data.steps ? data.lines.join(" ") : data.missing ? `Missing: a step to ${needOf(data.missing)}.` : data.no_steps)
      const code = r.parts.find((p) => p.way === "code" && !p.pr)
      if (code) {
        const d = await draftCode({ request: r.request, as: r.as, landing, part: code, model, repo }).catch((error) => ({ why_not: `It could not draft a change just now (${clip(error.message ?? error, 100)}).` }))
        if (d.changes) code.proposal = { ...d, drafted_at: at() }
        else code.no_draft = d.why_not
        step(r, d.changes ? `It drafted the change for the code, in ${plural(d.changes.length, "file")}` : "It drafted no change for the code", d.changes ? `${d.changes.map((c) => short(c.file)).join(", ")}. ${d.explanation}` : d.why_not)
      }
    } catch (error) {
      r.landing = { why_not: `The developer agent could not work this out just now (${clip(error.message ?? error, 100)}).` }
      r.parts = again ? old : []
      step(r, "The developer agent could not work it out", r.landing.why_not)
    }
    // Nothing to change, or nothing worked out: still on record, on the board of the service it was asked of.
    if (!r.parts.length) r.parts = [{ service: SERVICES[r.product] ? r.product : "shop", way: "none", why: r.landing.why_not }]
    r.state = "landed"
    save()
  }

  /** The live kinds of step: those code can prepare now. */
  const live = () => new Set((liveMoves?.() ?? MOVES).map((m) => m.move))
  const draftLink = (k) => `https://github.com/${PILOT_REPO}/pulls?q=${encodeURIComponent(`is:pr head:${kindBranch(k.id)}`)}`

  /**
   * A part that lacks a kind of step: the agent drafts that kind for the platform, once, and says so on the ticket.
   * The same kind asked again joins the open proposal. When the kind is live, the part is worked out again (revisit).
   */
  async function proposeKind(r, p) {
    if (p.kind) return
    const open = kinds.filter((k) => !live().has(k.move) && k.state !== "none")
    let k = null
    const d = await draftKind({ need: p.missing, request: r.request, open, model, log, root: pilotRoot }).catch((error) => ({ why_not: `It could not draft it just now (${clip(error.message ?? error, 100)}).`, transient: true }))
    // A model that did not answer, or an answer that did not hold, is tried again later: three times in all.
    if ((d.transient || d.missed_twice) && (p.kind_tries = (p.kind_tries ?? 0) + 1) < 5) {
      save()
      step(r, "It could not draft the missing kind of step yet; it tries again", d.why_not)
      log(`Change request ${r.ref}: drafting the kind of step failed (try ${p.kind_tries}): ${clip(d.why_not, 140)}`)
      return
    }
    if (d.same_as) k = kinds.find((x) => x.id === d.same_as)
    if (k) { k.asked_by = [...new Set([...(k.asked_by ?? []), r.ref])]; k.tickets = [...new Set([...(k.tickets ?? []), p.key])] }
    else {
      k = { id: `K-${randomBytes(3).toString("hex").toUpperCase()}`, at: at(), need: p.missing, asked_by: [r.ref], tickets: [p.key], ...(d.changes ? { state: "drafted", move: d.move, proposal: { changes: d.changes, test: d.test, test_file: d.test_file, explanation: d.explanation, widens: d.widens, ...(d.needs_rights ? { needs_rights: d.needs_rights } : {}) } } : { state: "none", why_not: d.why_not }) }
      kinds.push(k)
    }
    p.kind = k.id; save()
    log(`Change request ${r.ref}: missing kind of step "${clip(p.missing, 100)}": ${d.same_as ? `joins ${k.id}` : k.state === "drafted" ? `drafted ${k.id} (${k.move})` : `no draft (${clip(k.why_not, 120)})`}`)
    if (k.state === "drafted") {
      const needs = k.proposal.needs_rights?.length ? `The shop's own rules do not let this team's account make the call it needs (${k.proposal.needs_rights.join("; ")}). The shop's people have to allow that first, or the change stops on a yes.` : ""
      step(r, `It drafted the missing kind of step for the platform (${k.id})`, `${k.proposal.explanation} The platform's people review it; once it is live, this part is prepared.${needs ? ` ${needs}` : ""}`)
      await comment(r, p, [`Developer agent: I cannot prepare this part yet: I have no step to ${needOf(p.missing)}.`, `I drafted that kind of step, for the platform's people to review: ${draftLink(k)}`, ...(needs ? ["The shop's own rules do not let your team's account make this kind of change yet. The shop's people have to allow that first; I have told them so with the draft."] : []), "Once it is live, I prepare this part and a person of your team gets the steps to say yes or no. You do not need to do anything now."])
    } else {
      step(r, "It could not draft the missing kind of step", k.why_not)
      await comment(r, p, [`Developer agent: I cannot prepare this part: I have no step to ${needOf(p.missing)}, and I could not draft one that holds. The platform's people can see why on the trail.`, "It stays with you, to do by hand."])
    }
  }

  /** Parts that waited for a kind of step that is live now are worked out again, once. */
  async function revisit() {
    const now_live = live()
    let n = 0
    for (const r of requests) {
      const p = r.parts.find((x) => x.way === "data" && x.kind && !x.steps && !x.revisited)
      const k = p && kinds.find((x) => x.id === p.kind)
      if (!k?.move || !now_live.has(k.move) || busy.has(r.ref)) continue
      n++
      p.revisited = at(); k.state = "live"; save()
      step(r, `The kind of step ${k.id} is live: the developer agent works the data out again`)
      await once(r.ref, async () => {
        await work(r, true)
        await put(r)
        const again = r.parts.find((x) => x.way === "data")
        await comment(r, again ?? p, [again?.steps ? `Developer agent: The missing kind of step is live. I prepared ${plural(again.steps.length, "step")}; a person of your team gets them to say yes or no.` : `Developer agent: The missing kind of step is live, but I still could not prepare this part. ${sentences(again?.no_steps, 400)}`])
      }).catch((error) => log(`Change request ${r.ref}: working it out again failed (${clip(error.message ?? error, 120)}).`))
    }
    return n
  }

  /** The backlog first: each part's ticket, in order. Then the mail for a prepared change. Safe to run again. */
  async function put(r) {
    for (const p of r.parts) {
      if (p.key) continue
      const made = await Promise.resolve(ticket(payload(r, p))).catch(() => ({ created: false, why: "The ticket board did not answer." }))
      if (!made?.created || !made.key) {
        if (!p.tried) step(r, `The board of ${labelOf(p)} did not take it yet`, `${made?.why ?? "The ticket board did not answer."} It is tried again.`)
        p.tried = (p.tried ?? 0) + 1
        save()
        return false // in order: the next part's ticket names this one
      }
      p.key = made.key; p.linked = Array.isArray(made.linked) ? made.linked : []
      step(r, `On the board of ${labelOf(p)} as ${p.key}`, p.way === "data" ? (p.steps ? `With ${plural(p.steps.length, "prepared step")}.` : "Without prepared steps.") : p.way === "code" ? (p.proposal ? "With a suggested change. The draft pull request follows right after." : "Without a suggested change.") : "")
    }
    const [one, two] = r.parts
    // The first ticket was written before the second existed. Where the board did not link them itself, a line on the first names the second.
    if (two?.key && !two.linked?.includes(one.key) && !one.named && !r.named) { one.named = true; r.named = true; save(); await comment(r, one, [`The second part of this request, for ${labelOf(two)}, is on that board as ${two.key}.`]) }
    const data = r.parts.find((p) => p.way === "data" && p.steps)
    if (data && !data.mailed && open) {
      data.mailed = true; save()
      const item = await Promise.resolve(open({
        id: r.ref, ref: r.ref, asked_by: r.as, service: SERVICES.catalogue, request: r.request, doubt: data.why || "The shop's data has to change, and the data is your team's.",
        change: { lines: data.lines, ticket: data.key }, texts: { "do-it": "Yes, make this change.", "will-not": "We will not make this change." },
      })).catch(() => null)
      const sent = item?.mail?.sent
      step(r, sent ? "A person of Catalogue and stock got a mail with the prepared change" : "The prepared change waits for a person of Catalogue and stock", sent ? "Nothing changes in the shop until that person says yes." : `No mail went out (${item?.mail?.why ?? "the mail could not be made"}).`)
    }
    r.state = "on the board"
    save()
    // A part the agent could not prepare: it asks that team what it needs. A part that lacks a kind of step gets that kind drafted.
    await askStuck(r).catch(() => {})
    for (const p of r.parts) if (p.way === "data" && p.key && p.missing && !p.steps && !p.kind) await proposeKind(r, p).catch((error) => log(`Change request ${r.ref}: no kind of step drafted (${clip(error.message ?? error, 120)}).`))
    const code = r.parts.find((p) => p.way === "code" && p.key && p.proposal && !p.pr)
    if (code) r.following = follow(r, code).catch(() => {}) // not waited for: the tickets are there
    return true
  }

  return {
    /**
     * Takes a request in. The work follows; the one who asked does not wait for it.
     * Returns { queued, ref, done } or { queued: false, why }. `done` settles when the tickets are written.
     */
    take({ request, as, role = null, product = "shop" }) {
      const text = clip(request, 500)
      if (!text) return { queued: false, why: "There was nothing to ask." }
      // Asked twice in a row: the same request, not a second one.
      const same = requests.find((r) => r.request === text && r.as === clip(as, 80) && now() - Date.parse(r.at) < 10 * 60e3)
      if (same) return { queued: true, ref: same.ref, again: true, done: Promise.resolve() }
      const today = at().slice(0, 10)
      if (requests.filter((r) => r.at.slice(0, 10) === today).length >= PER_DAY) return { queued: false, why: "Today's limit for change requests is reached." }
      const r = { ref: `H-${randomBytes(4).toString("hex").toUpperCase().slice(0, 6)}`, at: at(), as: clip(as, 80), role, request: text, product, state: "reading", steps: [], parts: [] }
      requests.push(r); save()
      // The same change already on the boards: it joins that one, and no second ticket or draft is made.
      const done = once(r.ref, async () => { if (await joinTwin(r)) return; await work(r); await put(r) }).then(() => log(`Change request ${r.ref}: ${r.joined ? `joined ${r.joined}` : r.parts.map((p) => `${p.service}/${p.way} ${p.key ?? "no ticket yet"}`).join(", ")}`)).catch((error) => log(`Change request ${r.ref} failed: ${clip(error.message ?? error, 160)}`))
      return { queued: true, ref: r.ref, done }
    },
    /**
     * Follows the drafts after they are open: keeps the check "Ticket validated" up to date, sees the merge, and after
     * the deploy has the agent check the shop. Returns how many it looked at.
     */
    async watch() {
      // Pull requests in the shop's repository that are not the agent's own drafts get their check too. The relay
      // sets it; here a change is only written to the log, once.
      if (others) {
        const seen = await Promise.resolve(others()).catch(() => null)
        for (const c of Array.isArray(seen?.checked) ? seen.checked.slice(0, 10) : []) {
          const said = `${c.key ?? "none"}:${c.status ?? ""}:${c.check ?? ""}`
          if (checked.get(c.number) === said) continue
          checked.set(c.number, said)
          log(`Pull request #${clip(c.number, 8)} in the shop's repository${c.key ? ` (${clip(c.key, 20)}${c.status ? `, ${clip(c.status, 30)}` : ""})` : ", whose title names no ticket"}: the check "Ticket validated" is ${c.check ? clip(c.check, 12) : "not set"}.`)
        }
      }
      if (!review) return 0
      let n = 0
      for (const r of requests) {
        const p = r.parts.find((x) => x.way === "code" && x.key && x.pr && !x.verdict && !x.closed)
        if (!p || now() - Date.parse(r.at) > 30 * 86400e3 || busy.has(r.ref)) continue
        n++
        if (!p.in_review) await toReview(r, p)
        if (!p.merged) {
          const seen = await Promise.resolve(review(branchOf(themeOf(r.ref)), p.key)).catch(() => null)
          if (!seen?.found) continue
          if (seen.merged && seen.merged_sha) { p.merged = { at: at(), sha: seen.merged_sha }; step(r, "The draft pull request is merged", "The shop is deployed again with it; then the agent checks the shop.") }
          else if (!seen.open) { p.closed = at(); step(r, "The draft pull request was closed without a merge"); continue }
        }
        if (p.merged && (p.check_tries ?? 0) < 3 && await Promise.resolve(deployed(p.merged.sha)).catch(() => false)) await once(r.ref, () => verify(r, p)).catch(() => {})
      }
      return n
    },
    /** Reads the answers to the agent's open questions on tickets, and goes on with them. Returns how many it looked at. */
    revisit,
    /** Drafted kinds of step, for the job that opens them as draft pull requests in harbour-pilot. */
    forKinds() {
      return kinds.filter((k) => k.state === "drafted" && now() - Date.parse(k.at) < PR_DAYS * 86400e3).map((k) => ({
        id: k.id, branch: kindBranch(k.id), need: k.need, move: k.move, tickets: k.tickets, asked_by: k.asked_by, drafted_at: k.at, ...k.proposal,
      }))
    },
    kinds: () => kinds,
    async listen() {
      if (!comments) return 0
      let n = 0
      for (const r of requests) {
        if (now() - Date.parse(r.at) > 14 * 86400e3 || busy.has(r.ref)) continue
        for (const p of r.parts) {
          if (p.question?.open) { n++; await once(r.ref, () => listen(r, p)).catch(() => {}) }
          // A decision can be changed: a decided ticket is still read, until it is done.
          else if (p.key && p.question?.answered && !p.closed && !p.outcome) { await once(r.ref, () => relisten(r, p)).catch((error) => log(`Change request ${r.ref}: reading ${p.key} again failed (${clip(error?.message ?? error, 100)}).`)) }
        }
      }
      return n
    },
    /** What did not get through the first time: work a restart cut off, and tickets the board did not take. */
    async retry() {
      let n = 0
      for (const r of requests) {
        if (n >= 3 || now() - Date.parse(r.at) > 2 * 86400e3) continue
        if (busy.has(r.ref)) continue
        if (r.state === "reading" && now() - Date.parse(r.at) > 5 * 60e3 && (r.attempts ?? 0) < 2) { n++; await once(r.ref, () => work(r).then(() => put(r))).catch(() => {}) }
        else if (r.state === "landed") { n++; await once(r.ref, () => put(r)).catch(() => {}) }
        else {
          // A draft that failed for a passing reason before failures were tried again (21 Dec) gets its try.
          for (const p of r.parts) { const k = p.kind && kinds.find((x) => x.id === p.kind); if (k?.state === "none" && /^(It could not draft it just now|The test must)/.test(k.why_not ?? "")) { delete p.kind; delete p.kind_tries; kinds = kinds.filter((x) => x !== k); save() } }
          if (r.parts.some((p) => p.way === "data" && p.key && p.missing && !p.steps && !p.kind)) { n++; await once(r.ref, async () => { for (const p of r.parts) if (p.way === "data" && p.key && p.missing && !p.steps && !p.kind) await proposeKind(r, p) }).catch(() => {}) }
          // A draft whose pull request was not seen yet (a restart came between): look for it again.
          else { const code = r.parts.find((p) => p.way === "code" && p.key && p.proposal && !p.pr); if (code && !following.has(r.ref)) follow(r, code).catch(() => {}) }
        }
      }
      return n
    },
    /**
     * A person of Catalogue and stock chose. Returns what happened in one sentence; with `failed` nothing is
     * settled and the choice stays open.
     */
    async decided(ref, action, text) {
      const r = requests.find((x) => x.ref === ref)
      const p = r?.parts.find((x) => x.way === "data" && x.steps)
      const said = clip(text, 400)
      if (!p) return action === "do-it" ? { failed: "not known", message: "Nothing was changed: this prepared change is no longer known here." } : { message: "Nothing was changed." }
      const code = r.parts.find((x) => x.way === "code")
      if (action === "do-it") return once(`decide ${ref}`, async () => {
        if (!carry) return { failed: "not connected", message: "Nothing was changed: the shop is not connected here." }
        // The shop may have changed while this waited: everything is checked again, against the shop as it is now.
        let plan
        try { plan = checkPlan({ steps: p.steps }, { request: r.request, data: (await look()).data }) } catch { plan = { ok: false, problems: ["The shop could not be read."] } }
        if (!plan.ok) return { failed: plan.problems.join(" "), message: `Nothing was changed. The shop is no longer as it was when this was prepared: ${plan.problems.join(" ")} You can say no, with this as the reason.` }
        const out = await carry(plan.steps).catch((error) => ({ ok: false, done: [], failed: clip(error.message ?? error, 200) }))
        if (!out.ok) {
          p.stopped = { at: at(), done: out.done, failed: out.failed }; save()
          await comment(r, p, [`A person on the team said yes, and the change stopped before the end: ${out.failed}.`, out.done.length ? "Done before that:" : "Nothing was changed.", ...out.done.map((d) => `- ${d}`)])
          return { failed: out.failed, message: `The change stopped before the end: ${out.failed}. ${out.done.length ? `Done before that: ${out.done.join(" ")}` : "Nothing was changed."} You can try again, or say no.` }
        }
        p.outcome = { at: at(), action, said, done: out.done }; delete p.stopped; r.state = "data changed"; save()
        await comment(r, p, [`A person on the team said yes: "${said}"`, "The system made the change, with the team's own rights:", ...out.done.map((d) => `- ${d}`)])
        if (code?.key) await comment(r, code, [`The data part of this request is done (${p.key}):`, ...out.done.map((d) => `- ${d}`), "The request is met once this ticket's change is live too."])
        return { message: `The change was made. ${out.done.join(" ")}` }
      }, { failed: "busy", message: "This change is being made right now. Look again in a moment." })
      p.outcome = { at: at(), action, said }; r.state = action === "ask" ? "asked back" : "data not changed"; save()
      if (action === "ask") {
        await comment(r, p, [`A person on the team asks the one who asked: "${said}"`, "Nothing was changed in the shop. The prepared change is closed: a new request can follow."])
        return { message: `Catalogue and stock asks: ${said} Nothing was changed.` }
      }
      await comment(r, p, [`A person on the team said no: "${said}"`, "Nothing was changed in the shop."])
      if (code?.key) await comment(r, code, [`Catalogue and stock will not make the data change of this request (${p.key}): "${said}"`, "Without that data this ticket's change shows nothing new. The team decides whether it still wants it."])
      return { message: `Catalogue and stock will not make this change: ${said}` }
    },
    /** What the workflow on GitHub turns into draft pull requests: drafts whose ticket is on the board. */
    forPullRequests() {
      const out = []
      for (const r of requests) {
        if (now() - Date.parse(r.at) > PR_DAYS * 86400e3) continue
        const p = r.parts.find((x) => x.way === "code" && x.key && x.proposal)
        if (!p) continue
        const other = r.parts.find((x) => x !== p && x.key)
        out.push({
          finding_id: themeOf(r.ref), finding: titleOf(r.request), seen: `${r.as} asked: ${r.request}`,
          changes: p.proposal.changes, file: p.proposal.changes[0].file, edits: p.proposal.changes[0].edits,
          explanation: p.proposal.explanation, also_affects: p.proposal.also_affects, drafted_at: p.proposal.drafted_at, request: true, ticket: p.key,
          ...(other ? { other_ticket: other.key, other_team: labelOf(other) } : {}),
        })
      }
      return out
    },
    /** The trail of one request, for the page behind its reference. */
    trail(ref) {
      const r = requests.find((x) => x.ref === ref)
      if (!r) return null
      // A request that joined another shows that one's tickets.
      const shown = r.joined ? (requests.find((x) => x.ref === r.joined)?.parts ?? []) : r.parts
      return { ref: r.ref, asked_at: r.at, asked_by: r.as, request: r.request, change_request: true, state: r.state, ...(r.joined ? { joined: r.joined } : {}), steps: r.steps, parts: shown.map((p) => ({ team: labelOf(p), way: p.way, ...(p.key ? { ticket: p.key, url: BROWSE + p.key } : {}), ...(p.proposal ? { draft: true } : {}), ...(p.pr ? { pull_request: p.pr } : {}), ...(p.outcome ? { decided: p.outcome.action } : {}) })) }
    },
    find: (ref) => requests.find((x) => x.ref === ref) ?? null,
    /** How it goes, without a request's words: for the page that shows the system at work. */
    summary() {
      const of = (way) => requests.filter((r) => r.parts.some((p) => p.way === way)).length
      return { requests: requests.length, with_data: of("data"), with_code: of("code"), with_both: requests.filter((r) => r.parts.some((p) => p.way === "data") && r.parts.some((p) => p.way === "code")).length, changed_by_a_yes: requests.filter((r) => r.parts.some((p) => p.outcome?.action === "do-it")).length }
    },
  }
}
