/**
 * Signing in by mail.
 *
 * A named person asks for a sign-in link. The link comes by mail, works once and for a short time. Opening it
 * signs that browser in for thirty days, or until "Sign out". No password and no team key.
 *
 *   asking    A person gives the name they are named under. The answer says plainly what happened: the mail
 *             was sent, nobody has that name, the limit is reached, or the mail could not be sent and why
 *             (Martijn, 24 Dec 2026: say what the machinery did). The names are on the rules desk anyway.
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

export const ASKED = "A mail with the sign-in link was sent to the team's mailbox just now. The link works once, for 15 minutes."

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
    /** Asks for a link. The answer says what happened. */
    async ask(name) {
      const who = lower(name)
      if (!who || who.length > 40) return { status: 400, message: "Give the name you are named under." }
      if (!knows(who)) return { status: 404, message: `Nobody is named “${who}” here. Type the name as it stands under People on a rules desk.` }
      const state = fresh()
      if (state.asked.filter((a) => a.name === who && a.at > t() - 3600e3).length >= perNameHour) return { status: 429, message: `${perNameHour} links were mailed for this name in the last hour. Use the newest mail, or try again later.` }
      if (state.asked.length >= perDay) return { status: 429, message: "Today's limit for sign-in mails is reached. Try again tomorrow." }
      const token = newKey()
      const link = { t: fingerprint(token), name: who, until: t() + minutes * 60e3 }
      try { save({ ...state, links: [...state.links, link], asked: [...state.asked, { name: who, at: t() }] }) }
      catch { return { status: 500, message: "The link could not be kept on this server, so no mail was sent." } }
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
      if (!sent?.sent) {
        // A link nobody received is taken back; the try still counts against the limit.
        log(`sign-in: the mail was not sent (${sent?.why ?? "unknown"})`)
        try { save({ ...kept, links: kept.links.filter((l) => l.t !== link.t) }) } catch { /* it ends by itself */ }
        return { status: 502, message: `No mail was sent: ${sent?.why ?? "the mail service gave no reason"}.` }
      }
      return { status: 200, message: ASKED }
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

/**
 * The one page for signing in and out.
 *
 * Every click shows at once that it was taken (the button says what is happening) and ends in a box that says
 * what was done: green when it worked, red when it did not. After asking for a link the form makes way for
 * what to do next, so the screen is never the same as before the click.
 */
export function signInPage({ style = "", nonce = "", owner = true } = {}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Sign in · Harbour</title><style>${style}
.narrow{max-width:34rem}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:.6rem}.row input{flex:1;min-width:12rem}
.said{font-size:15px;margin:12px 0 0}.said.busy{background:#22303a;color:#bcd7ea}.said.bad{background:#3a2222;color:#f2b8b8}
.steps{margin:12px 0 0;padding-left:20px}.steps li{margin-bottom:6px}.btn[disabled]{opacity:.6;cursor:progress}</style></head>
<body><div class="page narrow">
<header class="top"><div><span class="brand">Sign in</span><span class="muted">Harbour · control room</span></div></header>
<section class="card"><h1 id="head">Sign in</h1><p id="state" class="soft">One moment.</p>
<div id="ask" hidden><label for="name" class="small">The name you are named under</label>
<div class="row"><input id="name" autocomplete="off" maxlength="40"><button id="send" class="btn">Mail me a sign-in link</button></div>
<p class="tiny muted">The link goes to the team's mailbox. It works once, for 15 minutes, and keeps this browser signed in for 30 days.</p></div>
<div id="sent" hidden><ol class="steps"><li>Open the mail “[Sign-in] A sign-in link for the control room” in the team's mailbox.</li><li>Open its link within 15 minutes, in this browser.</li></ol>
<p class="tiny muted">No mail after a minute? Look in the spam folder of that mailbox.${owner ? " “Owner sign-in” at the bottom of a rules desk still works." : ""}</p>
<div class="row"><button id="again" class="btn plain">Ask again</button></div></div>
<div id="in" hidden><div class="row"><a id="go" class="btn" href="/ati/control">Go on</a><button id="out" class="btn plain">Sign out</button></div></div>
<p id="said" class="said" role="status" aria-live="polite" hidden></p>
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
  // The box that says what is happening (busy), what was done (ok) or what went wrong (bad).
  const say = (kind, line) => { $("said").className = "said " + kind; $("said").textContent = line; $("said").hidden = !line; };
  const show = (part, head, state) => { for (const id of ["ask", "sent", "in"]) $(id).hidden = id !== part; $("head").textContent = head; $("state").textContent = state; };
  const busy = (id, label) => { const b = $(id); b.dataset.label = b.dataset.label || b.textContent; b.disabled = true; b.textContent = label; return () => { b.disabled = false; b.textContent = b.dataset.label; }; };
  const look = () => { const key = read();
    if (!key) return show("ask", "Sign in", "You are not signed in on this browser.");
    post("/ati/desk/me", { key }).then(({ status, body }) => status === 200 && body.person ? show("in", "Signed in as " + body.person.name, "This browser is signed in.") : show("ask", "Sign in", "The sign-in of this browser no longer works. Ask for a new link.")); };
  const token = (location.hash.match(/^#t=([A-Za-z0-9_-]{24,80})$/) || [])[1];
  if (token) {
    history.replaceState(null, "", location.pathname + location.search);
    show("", "Signing in…", "Handing the link in.");
    say("busy", "Checking the link with the server…");
    post("/ati/signin/use", { token }).then(({ status, body }) => {
      if (status !== 200 || !body.me) { show("ask", "Sign in", "You are not signed in on this browser."); return say("bad", body.error || "The sign-in did not work. Ask for a new link."); }
      try { localStorage.setItem(KEY, body.me); } catch { show("ask", "Sign in", "You are not signed in."); return say("bad", "This browser does not keep a sign-in (private window?). Open the link in a normal window."); }
      show("in", "Signed in as " + body.person.name, "This browser is signed in.");
      say("ok", "The link was right and is now used up. You stay signed in on this browser until " + String(body.until).slice(0, 10) + ".");
    });
  } else look();
  $("send").addEventListener("click", () => { const name = $("name").value.trim();
    if (!name) { say("bad", "Type your name first."); return $("name").focus(); }
    const done = busy("send", "Sending…"); say("busy", "Asking the server for a sign-in link for “" + name + "”…");
    post("/ati/signin/ask", { name }).then(({ status, body }) => { done();
      if (status !== 200) return say("bad", body.error || (status === 0 ? "The server did not answer. Check your connection and try again." : "That did not work. Try again in a moment."));
      show("sent", "Check the team's mailbox", "The mail for “" + name + "” is sent.");
      say("ok", body.message); }); });
  $("name").addEventListener("keydown", (e) => { if (e.key === "Enter") $("send").click(); });
  $("again").addEventListener("click", () => { show("ask", "Sign in", "You are not signed in on this browser."); say("", ""); $("name").focus(); });
  $("out").addEventListener("click", () => { const key = read(); const done = busy("out", "Signing out…"); say("busy", "Ending the sign-in of this browser…");
    post("/ati/signin/out", { key }).then(() => { try { localStorage.removeItem(KEY); } catch {} done(); show("ask", "Sign in", "You are not signed in on this browser."); say("ok", "You are signed out on this browser."); }); });
})();
</script></body></html>`
}
