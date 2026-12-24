/**
 * Signing in by mail.
 *
 * A named person asks for a sign-in link. The link comes by mail, works once and for a short time. Opening it
 * signs that browser in for thirty days, or until "Sign out". No password and no team key.
 *
 *   asking    A person gives the name they are named under. The answer is the same whether the name is known
 *             or not, so the page does not tell who is named here.
 *   the mail  Goes through the mail service, to the mailbox that service is set to: the team's own. The
 *             address is not typed here and not kept here. Until the mail service can send to a person's own
 *             address, this works for whoever reads that mailbox.
 *   the link  Carries its token after the "#", which a browser does not send to a server, so the token is in no
 *             server log. Looking at the link (a mail scanner does) does not use it: the page hands it in.
 *   being in  The browser keeps a key of its own. Here only fingerprints are kept, of links and of keys.
 *
 * A sign-in counts for the name: the person is who that name is in each service, and nobody once the name is
 * removed everywhere.
 */
import { createHash, randomBytes } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"

const fingerprint = (v) => createHash("sha256").update(String(v)).digest("hex")
const TOKEN = /^[A-Za-z0-9_-]{24,80}$/
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

export const ASKED = "If that name is named here, a sign-in link is on its way to the team's mailbox. It works once, for 15 minutes."

export function makeSignIn({
  file, now = () => new Date(), newKey = () => randomBytes(24).toString("base64url"),
  knows = () => false, mail = async () => ({ sent: false }), base = "", log = () => {},
  minutes = 15, days = 30, perNameHour = 3, perDay = 20, maxSessions = 100,
} = {}) {
  let kept = { links: [], sessions: [], asked: [] }
  try { if (file && existsSync(file)) kept = { ...kept, ...JSON.parse(readFileSync(file, "utf8")) } } catch { /* start empty */ }
  for (const k of ["links", "sessions", "asked"]) if (!Array.isArray(kept[k])) kept[k] = []
  const t = () => now().getTime()
  const fresh = () => ({
    links: kept.links.filter((l) => l.until > t()),
    sessions: kept.sessions.filter((s) => s.until > t()),
    asked: kept.asked.filter((a) => a.at > t() - 24 * 3600e3),
  })
  const save = (next) => { if (file) writeFileSync(file, JSON.stringify(next, null, 1)); kept = next }
  const lower = (name) => String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase()

  return {
    /** Asks for a link. The answer never says whether the name is known. */
    async ask(name) {
      const who = lower(name)
      if (!who || who.length > 40) return { status: 400, message: "Give the name you are named under." }
      const answer = { status: 200, message: ASKED }
      if (!knows(who)) return answer
      const state = fresh()
      if (state.asked.filter((a) => a.name === who && a.at > t() - 3600e3).length >= perNameHour || state.asked.length >= perDay) { log("sign-in: limit reached, no mail sent"); return answer }
      const token = newKey()
      try { save({ ...state, links: [...state.links, { t: fingerprint(token), name: who, until: t() + minutes * 60e3 }], asked: [...state.asked, { name: who, at: t() }] }) }
      catch { log("sign-in: the link could not be kept, no mail sent"); return answer }
      const sent = await mail({
        kind: "triage",
        subject: "[Sign-in] A sign-in link for the control room",
        text: [
          `Someone asked to sign in to Harbour's control room as "${who}".`,
          "",
          `Sign in: ${base}/ati/signin#t=${token}`,
          "",
          `The link works once, for ${minutes} minutes. It signs in the browser that opens it, for ${days} days.`,
          "Was this not you? Then do nothing: without this link nobody is signed in.",
        ].join("\n"),
      }).catch(() => ({ sent: false, why: "the mail service failed" }))
      if (!sent?.sent) log(`sign-in: the mail was not sent (${sent?.why ?? "unknown"})`)
      return answer
    },

    /** Hands a link in. It works once: the answer holds the browser's own key, the only time it is known. */
    use(token) {
      if (typeof token !== "string" || !TOKEN.test(token)) return { status: 403, message: "This link is not a sign-in link." }
      const state = fresh()
      const link = state.links.find((l) => l.t === fingerprint(token))
      if (!link || !knows(link.name)) return { status: 403, message: "This link was used already or is too old. Ask for a new one." }
      const key = newKey()
      const until = t() + days * 24 * 3600e3
      try { save({ ...state, links: state.links.filter((l) => l !== link), sessions: [...state.sessions, { k: fingerprint(key), name: link.name, until }].slice(-maxSessions) }) }
      catch { return { status: 500, message: "The sign-in could not be kept on this server. Try again." } }
      return { status: 200, message: "You are signed in.", key, name: link.name, until: new Date(until).toISOString() }
    },

    /** The name a browser's key is signed in as, or null. */
    name(key) {
      if (typeof key !== "string" || !TOKEN.test(key)) return null
      const print = fingerprint(key)
      return kept.sessions.find((s) => s.k === print && s.until > t())?.name ?? null
    },

    /** Signs a browser out. */
    out(key) {
      if (typeof key !== "string" || !TOKEN.test(key)) return { status: 200, message: "Signed out." }
      const state = fresh()
      try { save({ ...state, sessions: state.sessions.filter((s) => s.k !== fingerprint(key)) }) } catch { return { status: 500, message: "The sign-out could not be kept on this server." } }
      return { status: 200, message: "Signed out." }
    },
  }
}

/** The one page for signing in and out. */
export function signInPage({ style = "", nonce = "", owner = true } = {}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Sign in · Harbour</title><style>${style}
.narrow{max-width:34rem}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:.6rem}.row input{flex:1;min-width:12rem}</style></head>
<body><div class="page narrow">
<header class="top"><div><span class="brand">Sign in</span><span class="muted">Harbour · control room</span></div></header>
<section class="card"><h1 id="head">Sign in</h1><p id="said" class="soft" role="status" aria-live="polite">One moment.</p>
<div id="ask" hidden><label for="name" class="small">The name you are named under</label>
<div class="row"><input id="name" autocomplete="off" maxlength="40"><button id="send" class="btn">Mail me a sign-in link</button></div>
<p class="tiny muted">The link goes to the team's mailbox. It works once, for 15 minutes, and keeps this browser signed in for 30 days.${owner ? " No mail? Use “Owner sign-in” at the bottom of a rules desk." : ""}</p></div>
<div id="in" hidden><div class="row"><a id="go" class="btn" href="/ati/control">Go on</a><button id="out" class="btn plain">Sign out</button></div></div>
</section>
<p class="small"><a href="/ati/control">Control room</a></p></div>
<script nonce="${esc(nonce)}">
(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = "harbour-desk-key";
  const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) })).catch(() => ({ status: 0, body: {} }));
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  // Where to go on to: only a page of this server.
  const to = new URLSearchParams(location.search).get("to");
  if (to && /^\\/ati\\/[A-Za-z0-9/?=&_.-]*$/.test(to)) $("go").href = to;
  const asking = (line) => { $("head").textContent = "Sign in"; $("said").textContent = line; $("ask").hidden = false; $("in").hidden = true; };
  const signedIn = (name, line) => { $("head").textContent = "Signed in as " + name; $("said").textContent = line; $("ask").hidden = true; $("in").hidden = false; };
  const look = () => { const key = read();
    if (!key) return asking("You are not signed in on this browser.");
    post("/ati/desk/me", { key }).then(({ status, body }) => status === 200 && body.person ? signedIn(body.person.name, "This browser is signed in.") : asking("The sign-in of this browser no longer works. Ask for a new link.")); };
  const token = (location.hash.match(/^#t=([A-Za-z0-9_-]{24,80})$/) || [])[1];
  if (token) {
    history.replaceState(null, "", location.pathname + location.search);
    $("said").textContent = "Signing in…";
    post("/ati/signin/use", { token }).then(({ status, body }) => {
      if (status !== 200 || !body.me) return asking(body.error || "The sign-in did not work. Ask for a new link.");
      try { localStorage.setItem(KEY, body.me); } catch { return asking("This browser does not keep a sign-in (private window?). Open the link in a normal window."); }
      signedIn(body.person.name, "You are signed in on this browser until " + String(body.until).slice(0, 10) + ".");
    });
  } else look();
  $("send").addEventListener("click", () => { const name = $("name").value.trim(); if (!name) { $("said").textContent = "Type your name first."; return; }
    $("send").disabled = true; $("send").textContent = "Sending…";
    post("/ati/signin/ask", { name }).then(({ status, body }) => { $("send").disabled = false; $("send").textContent = "Mail me a sign-in link";
      $("said").textContent = status === 200 ? body.message : (body.error || "That did not work. Try again in a moment."); }); });
  $("name").addEventListener("keydown", (e) => { if (e.key === "Enter") $("send").click(); });
  $("out").addEventListener("click", () => { const key = read(); $("out").disabled = true;
    post("/ati/signin/out", { key }).then(() => { try { localStorage.removeItem(KEY); } catch {} $("out").disabled = false; asking("You are signed out on this browser."); }); });
})();
</script></body></html>`
}
