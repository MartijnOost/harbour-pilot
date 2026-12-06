/**
 * ATI front door for the Harbour Group Promotions & Pricing API.
 *
 * Sits next to the real API. A request comes in as plain language (a team) or
 * typed JSON (another agent). The judge answers typed questions, code decides,
 * and when the request fits the contract ATI makes the real calls with the
 * requester's own token and returns what the API returned.
 *
 * ATI holds no rights of its own and enforces no business limits: the API
 * does. ATI adds only: the contract check, confirmation before a write, the
 * audit log and a rate limit.
 */
import { createServer } from "node:http"
import { randomUUID, createHash } from "node:crypto"
import { appendFileSync, readFileSync, existsSync } from "node:fs"
import { judge, QUESTIONS } from "./judge.mjs"
import { decide } from "./decide.mjs"
import { currentDraft, confirmed } from "./ontology.mjs"

const API = process.env.HARBOUR_API ?? "http://localhost:9000"
const PORT = Number(process.env.ATI_PORT ?? 9100)
const ORIGINS = (process.env.ATI_CORS ?? "http://localhost:8000").split(",")
const AUDIT = new URL("./audit.jsonl", import.meta.url)
const contract = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url)))

/** Preset requesters. Each is a real API user; ATI acts with that user's token. */
const ROLES = {
  "fresh-marketing": { label: "Harbour Fresh marketing team", kind: "team", email: "marketing@fresh.harbour.test", env: "HARBOUR_PW_FRESH" },
  "market-marketing": { label: "Harbour Market marketing team", kind: "team", email: "marketing@market.harbour.test", env: "HARBOUR_PW_MARKET" },
  "partner-agent": { label: "Partner's AI agent", kind: "agent", email: "agent@partner.harbour.test", env: "HARBOUR_PW_PARTNER" },
}

// ---- Calling the real API with the requester's own rights -------------------

const sessions = new Map()

async function session(roleId) {
  const cached = sessions.get(roleId)
  if (cached && cached.expires > Date.now()) return cached
  const role = ROLES[roleId]
  const login = await fetch(`${API}/auth/user/emailpass`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: role.email, password: process.env[role.env] }),
  })
  if (!login.ok) throw new Error(`Could not sign in as ${roleId}`)
  const { token } = await login.json()
  const me = await (await fetch(`${API}/admin/users/me`, { headers: { authorization: `Bearer ${token}` } })).json()
  const value = { token, requester: me.user.metadata ?? {}, expires: Date.now() + 30 * 60e3 }
  sessions.set(roleId, value)
  return value
}

function inContract(call) {
  const methods = Object.entries(contract.operations).find(([path]) =>
    new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(call.path)
  )?.[1]
  return !!methods?.includes(call.method.toLowerCase())
}

const pick = (object, path) => path.split(".").reduce((o, k) => o?.[k], object)

function fill(value, saved) {
  if (typeof value === "string") return value.replace(/\{\{(\w+)\}\}/g, (_, k) => saved[k] ?? "")
  if (Array.isArray(value)) return value.map((v) => fill(v, saved))
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, saved)]))
  return value
}

async function run(plan, token) {
  const saved = {}
  const steps = []
  for (const call of plan) {
    if (!inContract(call)) throw new Error(`Not in the contract: ${call.method} ${call.path}`)
    const url = new URL(API + call.path)
    for (const [k, v] of Object.entries(call.query ?? {})) url.searchParams.set(k, v)
    const body = call.body ? fill(call.body, saved) : undefined
    const response = await fetch(url, {
      method: call.method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    })
    const json = await response.json().catch(() => null)
    steps.push({ method: call.method, path: call.path + url.search, why: call.why, request: body, status: response.status, response: json })
    if (!response.ok) break // the API said no: stop the chain, relay its answer
    for (const [name, path] of Object.entries(call.save ?? {})) {
      saved[name] = pick(json, path)
      if (saved[name] == null) {
        steps.at(-1).note = `Nothing found for ${name}`
        return { steps, ok: false }
      }
    }
  }
  return { steps, ok: steps.every((s) => s.status < 300) && steps.length === plan.length }
}

function summarise(decision, result, role) {
  const last = result.steps.at(-1)
  if (!result.ok) {
    return last.status === 403
      ? `The API refused: ${last.response?.message ?? "not allowed"}. ATI has no more rights than ${role.label}.`
      : `The API refused: ${last.response?.message ?? last.note ?? "error"}`
  }
  const promotion = last.response?.promotion
  if (promotion) {
    const u = decision.understood
    const day = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    return `Done. Promotion ${promotion.code} is active: ${u.percentage}% off for ${u.audience === "Members" ? "members" : "everyone"}, ${day(u.period.starts_at)} to ${day(u.period.ends_at)}. It is applied automatically at checkout and shows as a banner in the shop.`
  }
  const list = Object.values(last.response ?? {}).find(Array.isArray)
  return list ? `${list.length} result(s) from ${last.method} ${last.path.split("?")[0]}.` : "Done."
}

// ---- Audit, rate limit, pending writes --------------------------------------

function audit(entry) {
  appendFileSync(AUDIT, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n")
}

const hits = new Map()
function limited(ip, bucket, max, windowMs) {
  const key = `${bucket}:${ip}`
  const recent = (hits.get(key) ?? []).filter((t) => t > Date.now() - windowMs)
  recent.push(Date.now())
  hits.set(key, recent)
  return recent.length > max
}

/** Writes wait here until the requester confirms. The plan cannot be changed in between. */
const pending = new Map()

// ---- HTTP -------------------------------------------------------------------

async function handleRequest(input, ip) {
  const role = ROLES[input.role]
  if (!role) return [400, { error: "Unknown requester" }]
  const text = typeof input.text === "string" ? input.text.slice(0, 500) : ""
  const agent = input.agent && typeof input.agent === "object" ? input.agent : null
  if (!text && !agent) return [400, { error: "Send `text` or `agent`" }]

  const { token, requester } = await session(input.role)
  const judged = agent ? { source: "typed request", answers: null } : await judge(text)
  const decision = decide({ text, agent, answers: judged.answers, requester, contract })
  const id = randomUUID()
  const base = {
    id,
    requester: { id: input.role, label: role.label, kind: role.kind, team: requester.team, brand: requester.brand ?? null },
    request: agent ? { agent } : { text },
    // Who sent it: a visitor on the page, or the tester. Kept apart so test traffic never counts as demand.
    source: input.source === "tester" ? "tester" : "visitor",
    judge: { source: judged.source, questions: QUESTIONS, answers: judged.answers },
    verdict: decision.verdict,
    reason: decision.reason,
    questions: decision.questions,
    understood: decision.understood,
    capability: decision.capability,
    plan: decision.plan?.map(({ save, ...call }) => call),
  }

  if (decision.verdict !== "accept") {
    audit({ ...base, plan: undefined })
    return [200, base]
  }
  const writes = decision.plan.some((c) => c.method !== "GET")
  if (writes) {
    pending.set(id, { decision, role: input.role, expires: Date.now() + 10 * 60e3 })
    audit({ ...base, state: "awaiting confirmation" })
    return [200, { ...base, needs_confirmation: true }]
  }
  const result = await run(decision.plan, token)
  const summary = summarise(decision, result, role)
  audit({ ...base, state: "executed", statuses: result.steps.map((s) => s.status) })
  return [200, { ...base, executed: true, ok: result.ok, steps: result.steps, summary }]
}

async function handleExecute(input) {
  const entry = pending.get(input.id)
  pending.delete(input.id)
  if (!entry || entry.expires < Date.now()) return [404, { error: "Nothing waiting under this id (plans expire after 10 minutes)." }]
  const role = ROLES[entry.role]
  const { token } = await session(entry.role)
  const result = await run(entry.decision.plan, token)
  const summary = summarise(entry.decision, result, role)
  audit({ id: input.id, requester: { id: entry.role }, state: "confirmed and executed", statuses: result.steps.map((s) => s.status), ok: result.ok })
  return [200, { id: input.id, executed: true, ok: result.ok, steps: result.steps, summary }]
}

createServer(async (req, res) => {
  const origin = req.headers.origin
  const send = (status, body) => {
    res.writeHead(status, {
      "content-type": "application/json",
      ...(origin && ORIGINS.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", vary: "origin" } : {}),
    })
    res.end(JSON.stringify(body))
  }
  try {
    if (req.method === "OPTIONS") return send(204, {})
    // Behind the web server every connection is local; the visitor's address is the last forwarded one.
    const direct = req.socket.remoteAddress ?? "?"
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").pop().trim()
    const ip = /^(::1|127\.|::ffff:127\.)/.test(direct) && forwarded ? forwarded : direct
    const path = new URL(req.url, "http://x").pathname

    if (req.method === "GET" && path === "/ati/roles") {
      return send(200, { roles: Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label, kind: r.kind })) })
    }
    if (req.method === "GET" && path === "/ati/contract") return send(200, contract)
    if (req.method === "GET" && path === "/ati/relay-key-hash") {
      // Only the fingerprint of this server's relay key. The relay stores it to recognise this server; the key itself never leaves.
      return send(200, { sha256: process.env.JEV_KEY ? createHash("sha256").update(process.env.JEV_KEY).digest("hex") : null })
    }
    if (req.method === "GET" && path === "/ati/banners") {
      // What the Harbour Fresh shop shows right now, straight from the store API.
      const r = await fetch(`${API}/store/harbour/banners`, { headers: { "x-publishable-api-key": process.env.HARBOUR_SHOP_KEY ?? "" } })
      return send(r.status, await r.json().catch(() => ({ banners: [] })))
    }
    if (req.method === "GET" && path === "/ati/ontology") {
      // The explorer's latest draft, and what the team has confirmed so far.
      return send(200, { draft: currentDraft(), confirmed: confirmed() })
    }
    if (req.method === "GET" && path === "/ati/ui.js") {
      // Extra tabs for the demo page, served from here so they change with the code they show.
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" })
      return res.end(readFileSync(new URL("./ui.js", import.meta.url)))
    }
    if (req.method === "GET" && path === "/ati/health") {
      const file = new URL("./health.json", import.meta.url)
      return send(200, existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { run_at: null, summary: null, checks: [] })
    }
    if (req.method === "GET" && path === "/ati/log") {
      const lines = existsSync(AUDIT) ? readFileSync(AUDIT, "utf8").trim().split("\n").filter(Boolean).slice(-50) : []
      return send(200, { log: lines.map((l) => JSON.parse(l)).reverse() })
    }
    if (req.method === "POST" && (path === "/ati/request" || path === "/ati/execute")) {
      const write = path === "/ati/execute"
      if (limited(ip, write ? "w" : "r", write ? 5 : 30, 10 * 60e3)) return send(429, { error: "Too many requests. Try again in a few minutes." })
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 10_000) return send(413, { error: "Request too large" })
      }
      const input = JSON.parse(raw || "{}")
      const [status, body] = write ? await handleExecute(input) : await handleRequest(input, ip)
      return send(status, body)
    }
    send(404, { error: "Not found" })
  } catch (error) {
    console.error(error)
    send(500, { error: "ATI could not handle this request." })
  }
}).listen(PORT, () => console.log(`ATI front door on :${PORT} → ${API}`))
