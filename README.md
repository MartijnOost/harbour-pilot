# Harbour Group pilot — ATI on a real API (first slice)

- `backend/apps/backend` — Medusa 2.23.2 (MIT). Harbour additions:
  - `src/scripts/seed-harbour.ts` — brands, Members group, catalogue, team users
  - `src/lib/harbour-rules.ts` + `src/api/middlewares.ts` — team rights and limits, enforced by the API
  - `src/api/store/harbour/banners/route.ts` — active promotions for a brand
  - `src/lib/confirmed-rules.ts` + `ontology/promotions-pricing.rules.json` — rules the team confirmed as data; the API enforces them as written (first one: the highest discount). `GET /store/harbour/rules` shows them and how many rule checks already run on confirmed rules
- `backend/apps/storefront` — Medusa Next.js storefront (MIT) as Harbour Fresh, with the promotion banner
- `ati/` — the ATI front door (`server.mjs`, `decide.mjs`, `judge.mjs`, `contract.json`)
  - `rule-change.mjs` — a confirmed rule is changed by asking for it in plain language: AI words it, code checks the number, a workflow opens a pull request on the rules file, a person merges
  - `desk.mjs` — the rules desk, first part: one page (`/ati/desk`) with what waits for the team and the rules in force, read from the running system. It reads only; a program that asks gets the same as data. How the rules are worded for people is in `ontology/promotions-pricing.desk.json`
  - `rules-agent.mjs` — the rules agent, first part: for one decision it works out what each of the two draft rules would change in the system and answers questions about it. AI writes the sentences; code keeps out any number the desk does not hold. It names no favourite and decides nothing
  - `people.mjs` — named people per service: whoever holds the team key adds a person by name on the desk, and that person gets an own link to it. Only the name and the fingerprint of the key are kept, on the server (`ati/people.json`); no address, no password
  - `microsoft.mjs`, `accounts.mjs`, `people-page.mjs`: signing in with a Microsoft work account, the roles (super admin, admin, team member, reader), and the page where an admin gives them (`/ati/people`)
  - `reading.mjs`: who may read what: the control room, the desk, the cockpit and the trails take a sign-in; `/ati/public` shows anyone the rules in force and recent requests without names

Run: Postgres + Redis, `npm run dev` in backend and storefront, `node server.mjs` in ati
(team passwords in `ati/.env` as HARBOUR_PW_PLATFORM / FRESH / MARKET / PARTNER, not included).

## Server
`deploy/bootstrap.sh` sets up a fresh Ubuntu server once; `deploy/update.sh` deploys what is on `main` (the server looks for changes every minute). The same scripts set up a copy under its own address: see `deploy/README.md`. Progress: https://harbour.transformaitive.nl/_status.txt
