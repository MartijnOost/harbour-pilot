/**
 * Finds the OpenAPI contract of an API from an address someone gives.
 *
 * It reads only what is public: plain GET requests, no sign-in, to the address itself, to a contract that a
 * documentation page there points at, and to a short list of well-known places on the same host.
 *
 * Because this server makes the requests, the address is checked first: https only, the standard port only,
 * and never a private, local or cloud-internal address. The connection is made to the exact address that was
 * checked, and every redirect is checked again. Only a document that really is an OpenAPI contract is passed on.
 */
import https from "node:https"
import http from "node:http"
import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

const TEST = process.env.SPEC_FETCH_TEST === "1" // lets the tests use a server on this machine
const MAX_BYTES = 3_000_000
const WELL_KNOWN = ["/openapi.json", "/swagger.json", "/v3/api-docs", "/openapi.yaml", "/api/openapi.json", "/v2/swagger.json", "/api/v3/openapi.json", "/swagger/v1/swagger.json", "/v2/api-docs", "/api-docs", "/.well-known/openapi.json"]
const AGENT = "transformAItive-contract-check/1.0 (+https://transformaitive.nl/api-check)"

function privateAddress(address) {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  const v6 = address.toLowerCase()
  if (v6.startsWith("::ffff:")) return privateAddress(v6.slice(7))
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff") || v6.startsWith("64:ff9b") || v6.startsWith("2001:db8")
}

/** Checks an address and returns where to connect. Throws a plain message when it may not be read. */
export async function vet(raw) {
  let url
  try { url = new URL(raw) } catch { throw new Error("That is not a web address.") }
  if (url.protocol !== "https:" && !(TEST && url.protocol === "http:")) throw new Error("Only https addresses can be read.")
  if (url.username || url.password) throw new Error("An address with a name or password in it cannot be read.")
  if (url.port && !TEST) throw new Error("Only the standard https port can be read.")
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (!TEST && (/(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i.test(host) || !host.includes("."))) throw new Error("That address is not on the public internet.")
  let addresses
  try { addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }) } catch { throw new Error("That address could not be found.") }
  if (!addresses.length) throw new Error("That address could not be found.")
  if (!TEST && addresses.some((a) => privateAddress(a.address))) throw new Error("That address is not on the public internet.")
  return { url, pinned: addresses[0] }
}

function get(url, pinned) {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "http:" ? http : https).request(url, {
      method: "GET", timeout: 8000,
      headers: { "user-agent": AGENT, accept: "application/json, application/yaml, text/yaml, text/html;q=0.5, */*;q=0.1" },
      // Connect to the address that was checked, not to whatever the name points at a moment later.
      lookup: (hostname, options, callback) => (options?.all ? callback(null, [pinned]) : callback(null, pinned.address, pinned.family)),
    }, (response) => {
      const chunks = []
      let size = 0
      response.on("data", (chunk) => { size += chunk.length; if (size > MAX_BYTES) { request.destroy(); reject(new Error("too large")) } else chunks.push(chunk) })
      response.on("end", () => resolve({ status: response.statusCode, location: response.headers.location, type: String(response.headers["content-type"] ?? ""), text: Buffer.concat(chunks).toString("utf8") }))
    })
    request.on("timeout", () => request.destroy(new Error("timeout")))
    request.on("error", reject)
    request.end()
  })
}

/** One address, following at most three redirects, each checked like the first. */
async function read(raw) {
  let next = raw
  for (let hop = 0; hop < 4; hop++) {
    const { url, pinned } = await vet(next)
    const answer = await get(url, pinned)
    if ([301, 302, 303, 307, 308].includes(answer.status) && answer.location) { next = new URL(answer.location, url).href; continue }
    return { ...answer, url: url.href }
  }
  throw new Error("too many redirects")
}

/** Is this text an OpenAPI contract? Returns "json", "yaml" or null. */
export function contractKind(text) {
  const start = text.trimStart()
  if (start[0] === "{") {
    try { const doc = JSON.parse(text); return doc && (doc.openapi || doc.swagger) && doc.paths && typeof doc.paths === "object" ? "json" : null } catch { return null }
  }
  return /^(openapi|swagger)\s*:/m.test(text) && /^paths\s*:/m.test(text) ? "yaml" : null
}

/** Addresses in a page or script that look like a contract. */
const namedIn = (text) => [...text.matchAll(/["'(=\s]((?:https?:\/\/|\.{0,2}\/)?[^"'()\s<>]*(?:openapi|swagger|api-docs)[^"'()\s<>]*?(?:\.json|\.ya?ml|\/v[23]\/api-docs))["')\s>]/gi)].map((m) => m[1]).slice(0, 3)

/** Finds the contract. Returns { text, kind, found_at, tried } or throws a plain message. */
export async function findContract(raw) {
  const given = String(raw ?? "").trim().slice(0, 500)
  const first = /^https?:\/\//i.test(given) ? given : `https://${given}`
  const { url: start } = await vet(first) // a bad address stops here, with its reason
  const deadline = Date.now() + 25000
  const tried = []
  const queue = [start.href]
  const seen = new Set()
  let pageRead = false, scriptRead = false
  while (queue.length && tried.length < 12 && Date.now() < deadline) {
    const candidate = queue.shift()
    if (seen.has(candidate)) continue
    seen.add(candidate)
    let answer
    try { answer = await read(candidate) } catch (error) { tried.push({ at: candidate, result: /timeout/i.test(String(error.message)) ? "no answer in time" : /public internet|https|port/.test(String(error.message)) ? "not allowed to read" : "could not connect" }); if (!pageRead) { pageRead = true; queue.push(...WELL_KNOWN.map((p) => new URL(p, start.origin).href)) } continue }
    const kind = answer.status === 200 ? contractKind(answer.text) : null
    tried.push({ at: candidate, result: kind ? "the contract" : answer.status === 200 ? "a page, but not a contract" : answer.status === 404 ? "nothing there" : [401, 403].includes(answer.status) ? "needs signing in" : `answered ${answer.status}` })
    if (kind) return { text: answer.text, kind, found_at: answer.url, tried: tried.length }
    // A docs page often keeps the address of its contract in a small settings script: read that next.
    if (answer.status === 200 && /html/i.test(answer.type) && !scriptRead) {
      const script = answer.text.match(/<script[^>]+src=["']([^"']*(?:initializer|swagger-config)[^"']*)["']/i)?.[1]
      if (script) { scriptRead = true; try { queue.unshift(new URL(script, answer.url).href) } catch { /* not an address */ } }
    }
    if (answer.status === 200 && /javascript/i.test(answer.type)) {
      for (const link of namedIn(answer.text)) { try { queue.unshift(new URL(link, answer.url).href) } catch { /* not an address */ } }
      continue
    }
    if (!pageRead) {
      pageRead = true
      // A documentation page often names its contract. Those come first, then the well-known places.
      const named = answer.status === 200 ? namedIn(answer.text) : []
      for (const link of named) { try { queue.push(new URL(link, answer.url).href) } catch { /* not an address */ } }
      const folder = new URL("./", start.href)
      queue.push(...["openapi.json", "swagger.json"].map((p) => new URL(p, folder).href), ...WELL_KNOWN.map((p) => new URL(p, start.origin).href))
    }
  }
  const error = new Error("No public OpenAPI contract was found at this address. Many APIs do not publish theirs: paste the contract or choose the file instead.")
  error.looked = tried
  throw error
}
