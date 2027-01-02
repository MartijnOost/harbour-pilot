# Working on harbour-pilot

Rules learned from mistakes made here. Each one cost a fix; follow them before opening a pull request.

## Where the code is
- This repository holds the AI layer (the wrap, the agents, the rules desk, the explorers, the relay). The shop itself (Medusa backend, shop front, set-up script) is in its own repository, harbour-shop, which is public too (decided 21 Dec 2026).
- On the server and for the tests, harbour-shop is checked out under `backend/` (ignored here), so paths such as `backend/apps/storefront/...` stay the same. Before running the tests: `git clone https://github.com/MartijnOost/harbour-shop backend`.
- The developer agent's drafts are branches and pull requests in harbour-shop, opened by the workflow here with the secret `SHOP_TOKEN`.
- The folder `site/` here is an old copy that nothing publishes: no job or script reads it, and the live pages are the files of the site's own repository (compared on 30 Dec 2026). What has to change on a page or in the contract the site shows goes to the site's stream, and publishing waits for Martijn.

## Tests
- A test must not depend on today's date. Pass a fixed `now` to everything that keeps or expires something, also to a second instance made inside the same test.
- A test must not depend on code that the agents themselves change (the shop front, the shop's data). Take what it needs from the file as it is (see `FIND` in `ati/change-request.test.mjs`), or check only what stays true.
- A check that guards real files is tested against every real file it guards, not only against chosen examples (`ati/allowed.test.mjs`). A name such as `[...category]` must not look like a step up out of a folder.
- A stand-in is held to the real thing by a test. The stand-in shop's rights are compared with the shop's own code (`ati/shop-rights.test.mjs`); a contract of ours may only allow calls the shop allows that team. On 21 Dec 2026 a person's yes stopped on a call the stand-in allowed and the shop refused.
- A change to what a team may do in the shop is tried on the real shop before it goes to a person. It runs in a Claude session in about a minute: Postgres and Redis are there, `npx medusa db:migrate`, the Harbour seed, `npx medusa develop`.
- An agent that holds a conversation is tested with a conversation: at least one case where the person answers the agent's own question in a word or two ("all", "yes", "the first"), in the unit tests, in the test set and in the QA agent's round (`ati/agent-conversation.test.mjs`). On 25 Dec 2026 every test was one message, all were green, and a person's "all" was stopped by the agent's own gate, which read only the person's words.
- What the screen says about a request comes from what happened to it. "Asked" is only for what was sent (`sent` in the agent's answer); under "I did not send it" the screen said "What I asked in your name" (25 Dec 2026).
- A new subject gets its own test file. Two pull requests that both add to the end of one big file collide (#118 and #119, 22 Dec 2026).
- Before opening a pull request: update from `main` and run the whole suite there (`node --test ati/*.test.mjs` and `python3 lambdas/harbour-ticket-relay/test_index.py`). A branch that passed yesterday can fail on today's `main`.

## Side effects
- Starting a job, sending a mail, writing a ticket or a comment happens once per item. Store that it was done before or as it is done, and check that on every later run: retries and restarts look again, they do not act again.
- What the QA agent makes in the shop goes through `ati/trials.mjs`: a campaign goes only after its promotion, a call that got no answer is made again, and each run starts by removing what an earlier one left. On 29 Dec 2026 a deploy restarted the shop during the tidying up: two trial promotions stayed without a campaign, so without an end, and twelve checks failed for a day.
- Every ticket and every comment counts against the ticket relay's daily limit (`PER_DAY`). Retries and comments add up; size the limit for real use and keep comments to what a team needs.
- A check or status is written only when it changed. GitHub keeps at most 1,000 statuses for one commit and one check; writing the same answer on every look uses them up, and then the check can never turn green.

## Files and uploads
- Binary files (pictures, icons, zips) never go through the AWS connector of a Claude session: it passes text only and garbles every other byte. The site is published by its own GitHub job; the relay's code is put on its function by the GitHub job `Update the ticket relay` (see `lambdas/README.md`).
- After any upload, read the result back and compare it with what was sent.

## After a merge
- Check the real result end to end, not only the stand-ins: the deploy, the trail, the ticket on the board, the draft pull request and its link. The tests use stand-ins for the model, the board and GitHub; only a real request shows what they do.

- After every merge, look at all open pull requests in the three repositories (`gh api repos/…/pulls/N` gives `mergeable`). One of ours that now has a conflict is updated from `main` in the same go, not when someone sees the banner.
- A job on GitHub gets this repository's code with a plain clone: the repository uses SHA-256 object names, which the checkout action cannot fetch. `ati/jobs.test.mjs` holds every job file to it. After a merge that changes a job, start that job once and read its run. On 30 Dec 2026 the job for the public issues got the checkout action: its script had tests, the way the job gets the script had none, and every run failed until somebody looked.

## Rules and the rules desk (22 Dec 2026)
- A team's decision is a rule, not a comment. It is proposed in the register (`ati/rule-register.mjs`), gets its own ticket with the label `rule` on the team's board, and is in force only after a named person's yes at the one rules desk (`/ati/desk`, service picked at the top).
- The ticket follows the desk: the relay sets Validated after that yes and moves a rule's ticket back when it was set by hand. A rule is never in force because of a ticket's status.
- A rule is held by its examples: a situation, one action and the result that must follow, in plain sentences (`ontology/rule-examples.json`). Each example is tried on a fresh copy of the real shop on every pull request (`Real shop`) and every hour on the shop itself by the QA agent; the desk shows per rule whether its examples are true. No "Given, When, Then" labels; the three parts are the principle.
- The developer agent reads the rules in force before it works anything out, and waits for the yes before it works with a new or changed decision.

## Test first (30 Dec 2026)
- A check that fails is a question to a person before it is a finding (`ati/test-answers.mjs`, page `/ati/tests`). One named person of the team that owns the part answers: the test is right, the test is wrong (with the reason), or right, but not now (until a day). Until then it waits, and the developer agent does not get it. Only "the test is right" makes a finding: tickets, dashboards, counts of findings and the public GitHub issues (`.github/scripts/tester-issues.mjs`) follow that answer, not `status`.
- A new kind of check gets an owner that `serviceOf` knows, or nobody but an admin can answer it. `ati/test-answers.test.mjs` holds the owners.
- The QA agent's report is open to anyone (`/ati/health`): per failing check it says where it stands (`asked`) and numbers, never who answered or why. Names and reasons are on `/ati/tests`, behind a sign-in with a role.
- "Wrong" on a contract check holds for the differences the person saw (`ati/contract-check.mjs` names each one by its place, without the number of an item). A new difference is a new question.
- Where the shop leaves a field empty or out that our copy of the contract calls filled, the copy is corrected, not answered (`ati/harbour-contract.openapi.json`). `Real shop` holds the copy to the real shop, with promotions of the shapes the teams make, and `ati/contract-copy.test.mjs` keeps a fresh cut from bringing the old words back. Three such checks failed from 6 to 30 Dec 2026 before somebody was asked.
- An answer given outside the page goes into `ontology/test-answers.json` with who, when and how it got there, never as a sign-in. The later of the two counts.
- A test on something that is still open in the shop stays out of this repository and out of the report until the shop's fix is live: both are public. That is about a way past a rule. Where the shop refuses more than a rule asks, nothing has to be kept back.
- What the QA agent thinks up itself is a proposed test, no check (`ati/proposed-tests.mjs`, in the explorer). It counts only after a named person of the owning team answered on `/ati/tests`: right or not now make it a check from the next run, wrong ends it. What was called wrong is not tried again, and the model reads the reason.
- The report says how many tests are proposed and nothing of what they are; neither does a page that is read without a sign-in. Of a request the QA agent thought up, anyone may read the words only when the shop refused it (`shownWords`, `forReport`); the draft of the team's terms at `/ati/ontology`, which anyone can read, is drawn without the others (`forDraft`). A new place that shows such a request goes through these.
- A proposed test that a person called right is a finding. While the shop still accepts its request, anyone may know that there is a finding and nothing of what it is (Martijn, 30 Dec 2026). The report holds `FINDING` in place of its words, so what is made from the report follows by itself: the public issue, the site, the dashboards. The developer agent writes its ticket on the team's own board and never a draft (`KEPT_IN`): a draft can be fetched by anyone and becomes a public pull request. A new place that shows a finding takes its words from the report, or stays behind the sign-in (`ati/finding-words.test.mjs`).
- A proposed test comes in front of people only when the system did the same on two runs in a row, and when its team has room for one more (`takeTurns`; see "What we watch"). A way past a rule goes first. A new source of proposed tests goes through it.
- A shop that is down, busy or does not know the sender says nothing about a request (`answerOf`). A check must not turn green, a proposed test must not leave, and a new request must not count as refused, because of a 502.

## General questions (30 Dec 2026)
- Besides the rules, the QA agent asks every rule five general questions: does it hold exactly at its limit and just over it, when something is changed afterwards, when two requests come at the same moment, does it count what it should and nothing else, and does it hold for a request in another form (`ati/general-questions.mjs`). A test comes from the rule's own setting at the desk, never from what the shop does today, and says which question and which rule it comes from.
- A test that holds is a check at once. One that fails and never held is a proposed test: it takes its turn with the explorer's (`takeTurns`), a way past a rule first. One that held before and fails is a failing check at once, so a question on `/ati/tests`.
- A test that shows a way past a rule stands in the report under a name that says nothing, with one fixed sentence (`PAST`), until the shop passes it again. Its words are on `/ati/tests` for people who are signed in, and on the team's ticket. The tests are in this public repository, so somebody who compares them with the report can work out which one is missing: the report itself must never say it.
- A refusal counts as a rule's only when the shop says so: status 400 with `type: "not_allowed"`, and for "together" only when the answer names no other promotion than the test's own. Everything else is no clear answer and changes nothing: no check turns, no proposed test comes or leaves.
- A shop that is busy (408, 409, 429) is asked again: `patient` and `BUSY` in `ati/trials.mjs`. Since 30 Dec 2026 the shop makes and changes promotions one call at a time, and answers 409 to a call that waited too long (`ati/busy-shop.test.mjs`).
- When the shop gave no clear answer to these tests for three hours, one check says so (`general-clear-answer`). The tests themselves stay as they were.
- The unit tests run on a stand-in for the shop's promotions (`ati/standin-promotions.mjs`). `Real shop` tries every test on the real shop and on the stand-in, and holds the two to the same answer, word for word. What changes in the shop's rules changes there too.
- A new rule with a number in it gets its tests at the limit and just over it; a new way to change a promotion or a campaign gets its test under "changed afterwards".

## No room for a trial (31 Dec 2026)
- The QA agent's trial promotion needs room next to the promotions that really run. Without room the shop rightly refuses it, and the check is `not checked` (`ati/room.mjs`): it does not hold, does not fail, and nobody is asked. On 31 Dec 2026 two promotions left over from a test made six checks fail on the guest copy.
- The shop's own words are not enough for that: the room is worked out here from the promotions there are. When that does not agree with the refusal, the check fails.
- A check has three outcomes now: count what holds with `status === "pass"`, never with "not fail". A new check that makes a promotion in the present goes through `roomFor` in `ati/tester.mjs`; one that does not have to look at the present uses a period far ahead.

## Tests that waver, and words that are kept back (30 Dec 2026)
- A failing check is tried once more at the end of the same run (`ati/wavers.mjs`). One that holds then, or that went from holding to failing twice in six runs, wavers: it has a part of its own on `/ati/tests` and is no question to people. A person's answer still counts, and one that wavers for a week is asked after all.
- When the shop did what a rule says it must refuse, that is never called wavering: once is enough. A check that can see this says so with `past: true`, and a new check on a rule does too. Its observation gets `mustNot`.
- The open report holds a check or an example with `past` under a name that says nothing (`ati/kept-back.mjs`), as the QA agent's own tests. Its words are on `/ati/tests`, at the rules desk and on the team's ticket. The coordinator chose this after Martijn's choice for proposed tests; he can still turn it around.
- The job for the public issues does not know the state `wavers`, so it opens and closes nothing for it. That is meant.

## Faults planted on purpose (30 Dec 2026)
- `ati/planted-faults.mjs` plants one fault at a time in the stand-in for the shop's rules and counts how many the QA agent's tests notice. A new rule, or a new way to change a promotion, gets its faults there too. One that nothing notices needs a new test first, never a lower score.
- The faults are changes in the text of `ati/standin-promotions.mjs`: when that text changes, their places change with it, and the test says which one is lost.
- The score stands in `ontology/own-score.json`, in the report and on `/ati/tests`. It counts only faults somebody thought of; no text may call it proof.
- "What counts" and "In another form" are the general questions that came out of it: a rule must count everything it should and nothing else, and hold for a draft, a missing or turned-around date, two brands, and a team without the right.

## Tests a model thinks up (30 Dec 2026)
- `ati/thought-up-tests.mjs`: twice a day the smaller model writes 20 whole tests from the desk's rules: a situation, an action or two at the same moment, and what must follow. Code reads them in one strict form and puts them in words; the model's own sentence stands only under "why". `ati/explorer.mjs` goes on next to it, for other forms of one promotion.
- What holds is dropped. What fails goes past TypeSafe and is then a proposed test like any other: two runs in a row, room in the team's queue, and nothing of what it is in the report.
- Martijn chose the smaller model twice over the larger one once: on the 37 planted faults two runs of Haiku 5.5 together noticed 24, one of Sonnet 5.5 23, at a fifteenth of the price a run. Before the model or its instructions change, measure them on the planted faults again.
- Two things the measure showed: a rule the instructions left out (the two brands are separate shops) came back as wrong tests; and a list of what was tried before made the model think until its answer was cut off. The relay stops an answer at 8,000 tokens.

## Every call in the contract, and wrong input (30 Dec 2026)
- `ati/contract-questions.mjs` makes its requests from our copy of the contract: every call as the contract says it, and with wrong input. A call that is new in the contract gets them by itself; one that makes something needs one right request in `right`, or the tests stop. One test holds all requests with one cause, so a person answers once.
- On the shop itself the QA agent only reads. What makes something is tried on the fresh copy in the job `Real shop`, and its outcome stands in `ontology/copy-tests.json`. That job is red when the file and the shop differ, also after a fix in the shop: run `ati/real-shop.check.mjs` with `COPY_TESTS_OUT` and `COPY_TESTS_ON`, and commit the file. Between two pull requests here nobody sees a change in the shop.
- That file and these tests are public. Something that is a way past a rule does not go in them.
- What the shop makes a thing without is not `required` in our copy of the contract (`ati/contract-copy.test.mjs`).

## The pages people use (30 Dec 2026)
- `ati/page-checks.mjs` reads the shop front's pages and the open pages of the control room as the server sends them: names, labels, nested buttons, pictures, title and language, broken links, and the server's time. What must hold comes from WCAG 2.2 (A and AA) and web.dev, never from what a page does today.
- There is no browser on the server. Contrast, the size of a button and what only appears after a click are not seen. A page that is green here is not proved accessible, and no text may say so.
- On 30 Dec 2026 it was held to axe-core in a real browser on five live pages: it found the same nameless button, unlabelled field, nested link and broken link, and nothing axe did not. After a change in how it reads a page, compare again.
- These tests belong to the team that owns the pages, so they take their turn in that team's queue.

## Reading a request (30 Dec 2026)
- `ati/request-words.mjs` reads the discount and the period, exactly or not at all: what can mean two things is a question to the asker, never a guess. A wording that was read wrong gets its line in `ati/request-words.test.mjs`.
- `ati/plan-check.mjs` holds the prepared plan next to the request. A check on the request, or on the rules, does not see a plan that was read wrong: "pay 70%" passed as 70% off. Before its questions change, look at the set `evals/plan-check.json` on the live server, because only there TypeSafe answers.
- Trying something from outside always counts as a visitor: what ends with a person is mailed to Martijn.

## The cockpit (23 Dec 2026)
- `/ati/cockpit` (`ati/cockpit.mjs`): an expert sets how sure TypeSafe must be and who handles a request. A change holds at once, so it is kept with who made it and what it was before, and one step back is always there. An expert is an admin, or somebody an admin gave the cockpit under `/ati/people`. Looking takes a sign-in with a role.
- Floors are not settings: code produces money, law and stock; everything is recorded; a request TypeSafe could not check goes to a person.
- A slider that only steers a language model says so on the screen. Hard limits stay in code.

- How often a day the QA agent runs, and how often new tests are thought up, are settings there too (`ati/how-often.mjs`, 30 Dec 2026). The server's timer still starts it every hour: it looks at the clock and stops when it is not yet time. After a restart of the AI layer it always runs. By hand: `node tester.mjs now`.
- A setting that is added later is missing in what the server kept: give it a default, and let a step back over an older change leave it alone. What it costs a day stands next to it, measured from the relay's log.

## The map in the cockpit (31 Dec 2026)
- The map stands on top of the cockpit (`ati/map.mjs`). A click on a part, an agent or a coloured line brings its card beside the map. The card is moved, never copied: a setting stands on the page once, and the list under the map works without the map.
- `ontology/map.json` holds the links, and the places the published map gave. Nobody moves a part, a person nor an agent: the facts do (see the next section). What the system can say itself (which parts are wrapped, what came along a line) is read, never written there.
- A coloured line has settings of its own (`lines` in `ati/cockpit.mjs`), for the teams or for partners and customers: stricter than the part, never looser. Every place that decides on a request asks `cockpit.along(role)`, not the sliders; `forLine` takes the strictest of the two. A new kind of asker gets its line in `lineOf`.
- A new agent in `AGENTS` (`ati/acts.mjs`) gets its place on the map, or its reason under `agents_not_on_it`; a test holds it. The map on the site is another file, in the site's stream.

## What would it take to move to the right? (31 Dec 2026)
- Martijn, 31 Dec: no dragging; agents advise; the facts decide a place, nobody confirms it. `ati/evolve.mjs` holds the loop. It runs when somebody presses the button at a part, or when something new happens to that part (`on` in the map's file), at most once a month for one part. Never from a clock.
- A part has two places. The market: the published map, and at most one column further when two makers sell it ready-made, or three offer it as a standard service, each on a sentence TypeSafe is sure of. How you treat it: files of the system (`made`); the lowest column that is true counts. A new part gets its `made`, `look_for`, `team` and `on`.
- When a file named in `made` moves, the part moves too. That is meant when the thing itself changed; after a mere rename, correct the file name in the map's file.
- Outside go only the words in `look_for`, written by us. The model reads which column the market is in, never what a stranger wrote.
- The advice is one step, or to leave it. It goes to the owning team as a suggestion, in the same queue, with the same twelve looks a day; "leave it" asks nobody. A no is read before the next advice.
- `ati/evolve.json` is the server's own file. TypeSafe's questions on a step are in the set `evals/opportunity-agent.json` (the cases with `part`).

## What we watch (30 Dec 2026)
- The card in the cockpit for the opportunity agent (`ati/watch.mjs`): how far it looks, what starts a look, sources, subjects, how sure, whose requests count, and the room in a team's queue. Since 31 Dec 2026 the agent looks outside too (see below). News from a source starts no look yet, and the card says so in its first lines. Those words change in the same pull request that builds it.
- Each team has one queue for what agents ask it (`ati/team-queue.mjs`), in place of five proposed tests a week. The opportunity agent's suggestions are in it too. "Promotions & Pricing" and "Promotions & Pricing: ATI" are one team. A failing check is not in it.
- The room is worked out from when each question was asked and answered, never kept. It grows only after a full queue: a queue that was not full says nothing of a team's limit. What left by itself is no answer.
- How often the QA agent thinks up tests does not follow the queue: what it finds waits, the most serious first.
- The card has its own list of changes and its own step back. A step back of the sliders leaves it alone, and the other way round.
- A source is a page on the open web (`webAddress`): whatever reads it later must check the address again, also after a redirect.

## The opportunity agent (31 Dec 2026)
- `ati/opportunity.mjs` takes the place of the assessing agent. When something happens (`eventsOf` in `ati/watch.mjs`) it looks at what the system already has, and asks the owning team one question. A look starts from an event, never from a clock: the round of ten minutes only reads what is new. One look per event, at most twelve a day.
- What exists comes from a list that code makes (`insideOf`), with the system's own words and an address. The model picks from it by id. A new part of the system gets its line in `ontology/known-parts.json`.
- TypeSafe gets one small question for the fact inside and one for each part; the lowest answer counts. Its test set is `evals/opportunity-agent.json`. Below the bar on the card nobody sees the suggestion; the page says how many.
- What people are asked, and their answers, are in `ati/suggestions.mjs`, page `/ati/suggestions`. The server alone writes `ati/suggestions.json`, the QA agent alone writes `explorer.json`; the room of a queue is worked out from both. A way past a rule goes first.
- "Explore it" makes one ticket, once. No answer changes the shop. A yes to a first question (`ontology/first-questions.json`) puts a line on the card, only by somebody who may change that card.
- A finding whose words are kept back starts no look. The log says numbers, never what was asked.
- Its model was chosen on 31 Dec 2026 with 13 made-up examples (`evals/models/opportunity-agent.json`): the smaller model held 31 of 39 with the first instructions and 14 of 16 with the present ones, the larger one 12 of 13 with the first. So the smaller one stays. Its mistake was pointing to "a person looks at it" as something that exists already. Before the model or the instructions change: `node ati/opportunity-examples.mjs 3`.
- It does not run on the guest copy: nobody can sign in there, so nobody could answer.
- Nothing in these two files may reach outside; a test holds it. The half that reads outside is a function of its own on AWS that cannot reach the system (`lambdas/harbour-outside-reader`).

## The look outside (31 Dec 2026)
- `ati/outside.mjs` is the only way to the half that reads outside. Out go general words (`generalWords`, then TypeSafe) and the sources on the card. Back come short findings, each with its sentence and address. A new thing that has to cross goes through this file and its test.
- What a stranger wrote goes to people and to TypeSafe, never into a question or an instruction to a model here. The option to read it first, and its question, are code's words (`shown`). A page's own sentence stays off the ticket, because agents may read tickets.
- A finding TypeSafe is not sure of is left out; the suggestion stays. A ticket or a finding for which nothing exists inside is asked about only when something was found outside.
- Each page is read again at most a day before a person sees the suggestion (`fresh`); `turns` shows nothing that was not.
- AWS's terms: show the source's link with each result, and keep no bulk copy. 100 searches a day, one look takes four.
- Its address is set for the first Harbour only, in `ati/server.mjs`. The function knows that one server's key.
- What it finds on law can be old: the date is the one the search gives, which can be the day a page changed.

## Made-up customers and the jobs they try to get done (1 Jan 2027)
- `ontology/customers.json` holds ten made-up customers with a situation, approved by Martijn. They can be swapped without code. `ontology/customers-jobs.json` is the answer key: the job behind each, or `null` for one who misses nothing. Only `ati/job-score.mjs` reads it. It never reaches the one who plays the customer, nor the opportunity agent, and neither does the outcome of a comparison (`ati/customers.test.mjs` holds this).
- `ati/customers.mjs`: one visit each five minutes until all have come, then once a week, and at once when a situation changed. The model chooses, code carries out and holds the money, the steps and the questions. They ask through the door visitors use. They order as guests, so the shop has real orders of them, with `<id>.made-up@harbour.test`.
- What they ask is marked (`visit`, `made_up`) in the log of requests and in `unplaced.jsonl`. It opens no ticket, mails nobody, is handed to no team, and counts nowhere as demand. A new reader of those logs leaves out lines with a `visit`.
- `ati/customer-jobs.mjs`: the opportunity agent reads only what the shop could see (`traces`), and drafts the job. Code holds its quotes to the customer's words, letter for letter; the lowest of three answers of TypeSafe counts. A job above the bar on the card "What we watch" starts a look, as the start "A job customers try to get done".
- A job is a story: When …, I want to …, so I can …. The last part is the most important one (Martijn, 2 Jan 2027): what becomes possible for the customer, said positively, one step further than what they want now. Code refuses a job without it. It is read from the visit and seldom said, so at `/ati/genesis` a person can add a reading in better words. What a Genesis agent did is judged by whether it came closer.
- `/ati/customers` (sign-in) lays draft and key next to each other. It shows that the agent works, never that real customers have this job; no text may say otherwise. The log of the relay gets one line with the outcome per customer.
- Not on the guest copy. The switch for made-up customers on the card "What we watch" stops them.
- `ati/jobs.test.mjs` is about the jobs on GitHub, not about these.

## Genesis agents (1 Jan 2027)
- `ati/genesis.mjs` (the agents), `ati/problem.mjs` (the problem side), pages `/ati/genesis` and `/ati/genesis/<id>` (`ati/genesis-page.mjs`). For each job both sides stay open at the same time and change each other (Martijn, 2 Jan 2027): other readings of the job with evidence, next to small, temporary agents that try something. No rounds, no gate in between.
- Agents start and stop by themselves, with made-up customers and within the borders and the limits of a day (Martijn, 148, "y for now"). When one stops, the problem is looked at again and another idea takes its place, for the least tried reading. People add, drop, tell, stop and close at any moment.
- Nothing narrows too early: at least two readings stay open until a person closes the job, two get ideas at the same time, and "There is no job here" always stays on the page. Do not sort jobs or ideas by an estimate of their value (Martijn, 152): TypeSafe's four answers on value are there to read and steer nothing.
- No idea meets a real customer before real people told about the problem and a person said yes (Martijn, 149). There is no way for it in the code.
- Only what a person fills in as told by a real person counts as real. Pages from the web stand next to it, made-up customers never count. What a stranger wrote goes to TypeSafe and to people, never to a model, and the sentence itself is not kept: it may say something personal.
- The function that reads outside has a second set of questions for this (`about: "people"`), put on AWS by hand on 2 Jan 2027; version 1 there is the one from before.
- The interview plan follows Bob Moesta: one time that really happened, never what somebody would want. `checkPlan` refuses an opening question that asks for a wish. Agents may ask real people about the problem once the team says yes, and offer help only after real people told about it (Martijn, 163 a, 2 Jan 2027). See the next section. Once a person changed the plan, no agent does.
- The borders are in code and in `BORDERS`, and the two say the same. An agent changes its own words, way of working and rules of thumb, never a border. What it asks beyond them goes to a person (`room`).
- It talks with made-up customers and with people who are signed in, never with a real customer. It gets what the shop shows and nothing else: no login, no key, no answer key. An order a made-up customer places with it never reaches the shop, and the opportunity agent does not read those visits.
- An answer goes out only after code and TypeSafe let it pass. Without TypeSafe there is a fixed sentence. Prices and totals come from code.
- Each call to the model is counted and kept before it is made, those of its made-up customer too: 25 a day and 250 in all for one agent, 1,000 a day for all of them together (Martijn, 154 a, 2 Jan 2027: about $15 a month). The relay's own limit for background work (`PER_DAY`, a setting of `harbour-agent-relay` on AWS) has to leave room for it.
- It decides its own steps (Martijn, 2 Jan 2027: more agentic). In one turn it may count a basket, look back at its own earlier conversations, or answer: `TOOLS`, at most two things before an answer, each call counted. A new tool stays inside the borders, gives back words only, and says plainly when it went wrong. Looking back never shows what a signed-in person typed.
- What is judged, shown and learned from is the whole trajectory (`ati/trajectory.mjs`), not only the end: each step in order, without plumbing, with what went wrong and how it recovered. Code puts the labels, never the agent. The idea is from https://cobusgreyling.medium.com/from-agent-traces-to-agent-trajectories-ae6e9c3f62a3.
- A change names the step it comes from, and code looks whether that step is there. Without it the change does not go through.
- A change goes one at a time and only after its tests (`tried`). It stops by itself when its calls are used up, when the last eight customers did not use it, when it helped in two or fewer of its last eight conversations about the job, or when one rule of thumb broke five times in a row.
- Whether it helps is counted only with customers who have the job, and with people who tried it (`aboutJob`). A customer without that job may use it for something else: a surprise, never a failure to learn from or to stop on. A customer with the job comes again after six hours. Until 2 Jan 2027 the other nine counted too, so an agent that helped its own customer could not grow and would have been stopped. Growth with one made-up customer who comes back says that the agent works, not that many people want it.
- An agent starts small (`LIMITS.start` calls) and grows on value (Martijn, 153 and 155, 2 Jan 2027; `ati/growth.test.mjs`). Value is what TypeSafe saw in a conversation that happened, over all its steps (`valued`): closer to the job, something done with it, steps that did not go astray. Never an estimate beforehand, and never a talk with a signed-in person. One that earns nothing runs out and stops.
- One that grew may make a variation of itself: one thing changed, from a step that exists. Each has `parent`, starts small again and passes the same questions and tests. At most two variations work for one job, and they never take the places of new ideas. Every third conversation goes first to an agent that hardly had any.
- Used for something else than it was made for is a surprise: the problem is read again with it.
- What grew, varied, surprised and stopped stands on top of `/ati/genesis`. People follow variations there; no mail for each, so the three mails a day stay for what needs somebody.
- The calls are spread over the day (`meet`). The map shows at most twelve agents, the log too.
- It writes no code of its own yet. That needs a place without this server's keys and files; do not run its code here.
- Everybody with a role looks and talks. A member of the shop front's team, or an admin, steers, steps back, stops and starts. That one person may do all of it is how it is now.
- People hear by mail when one keeps helping or asks for more room, at most three mails a day. The log has one line, "Genesis agents:", with numbers and never a word of a conversation.
- Not on the guest copy. The switch for made-up customers on the card "What we watch" stops them too.
- On 1 Jan 2027 the instructions were tried on the live model outside the server; TypeSafe could not be asked from there. Look at how many answers it holds on the live page before its questions change.

## Agents that talk with real people (2 Jan 2027)
- `ati/interviews.mjs`, page `/ati/genesis/talk/<job>` (`ati/interview-page.mjs`). Two ways on one engine (Martijn, 166 a): the agent asks alone, or it sits next to somebody who asks and suggests the next question from their notes.
- Behind the sign-in, for who may steer the Genesis agents. Or with a link (`ati/talk-links.mjs`, page `/ati/talk`, Martijn, 167 a and 171 y): ten links in all, one for each person, made by an admin who sends it on himself.
- Links stay closed until two things are true: `privacy_line` in `ontology/talk-links.json` holds the address of the line on the privacy page (the site's stream; fill it in only once it is live), and the super admin had a conversation up to its summary (the server notes that by itself, and says it once in the log).
- Somebody with a link agrees before the first word leaves the page, and again to the summary. The same link takes the summary back: from the job and from every agent that got it (`forget`, by the number of the evidence). A new place that copies what was told takes that number along. After 360 days it removes itself. The privacy page says all this, so a change here is a change there.
- The server keeps no name and no address with a link, and never the link itself. It stands after the # and in the body of a request, never in an address.
- It says first that it is AI, in code's own words (`HELLO`): EU law asks for it since 2 August 2026.
- Kept is only the summary the person agreed to, without a name (168 a). The conversation is never written to a file or a log, and is gone after a yes, a no, an hour or a restart. Do not add a place where it stays.
- The agent that asks gets the topic and what to listen for, never our readings of the job: it would lead people to them.
- Each question passes code and TypeSafe (`askQuestions`): it leads to nothing, pries for nothing and asks for no wish. Otherwise, and without TypeSafe or the model, a fixed question goes out.
- What was kept goes to the job as told by a real person; TypeSafe says for which reading it speaks (`weigh`), not the person and not the agent.
- On the live model (2 Jan 2027) the summary kept a first name and a shop's name until the instruction held an example of leaving them out. Try that again when the instruction changes.

## The stop button (27 Dec 2026)
- One button in the control room stops every agent (`ati/stop.mjs`). It is held where every agent has to pass: `callModel`, `session` (the shop), the relay, `triage.choose`, the server's door and the QA agent's start. A new agent goes through these; a new way out gets `goOn`.
- While stopped, every address that takes something in is closed, except the list `PEOPLE` in `ati/stop.mjs`. A new address is closed by itself; opening it is a choice, and `ati/stop.test.mjs` names every one that is open.
- A new timer in `ati/server.mjs` goes through `round(…)` (left out while stopped) or `stop.whenRunning(…)` (done after the start).
- Admins and team members may stop; admins and experts of the cockpit may start again. A state that cannot be read counts as stopped. The guest copy follows the first Harbour's button.

## The log of acts (27 Dec 2026)
- `ati/acts.mjs` keeps one line for each act: which agent, for whom, with whose access, and who said yes. An act changes something or takes something out of the shop. A new agent gets a name in `AGENTS`; a new way to act gets its `acts.add` (tickets go through `ticketBy`).
- No line holds what was asked, only its reference. A name stands there only for a yes: from a sign-in or from Teams. A mail or its link proves the mailbox, not the person, and the line says so.
- The guest copy has no way in to that log (the ticket relay knows only the first Harbour), so its lines stay on that server and its page says so.
- The server copies the lines to the log of `harbour-ticket-relay` on AWS every minute; it can add there and change nothing. That log takes 2,000 lines a day for both servers together (`LOG_LINES_PER_DAY`), so the QA agent's own looks are left out of it.

## Signing in (24 Dec 2026)
- A named person signs in at `/ati/signin` with a one-time link by mail (`ati/sign-in.mjs`): 15 minutes, once, then 30 days for that browser. Only fingerprints are kept; the token travels after the `#`.
- The mail goes to the mailbox the mail service is set to (the team's). No address is typed or kept on the server. A person's own address needs a change in the mail service first.
- The answer to "mail me a link" says plainly what happened: sent, nobody of that name, the limit, or why the mail could not be sent (Martijn, 24 Dec). A link whose mail was not sent is taken back.
- There is no team key and there are no own links any more (27 Dec 2026). Somebody without a Microsoft account is named by an admin under `/ati/people` and signs in by mail (`ati/people.mjs` keeps the name and nothing else). Do not bring a shared key back.

## Accounts and roles (26 Dec 2026)
- `ati/microsoft.mjs` says who somebody is, `ati/accounts.mjs` what they may do. Every page and button asks one place: `who(keyOf(req, input), service)` in `ati/server.mjs`. Do not ask `people.who` or `signIn` directly for a right.
- Super admin is one account, by the fingerprint in `ontology/super-admin.sha256`. No screen gives it, and the mail link never does.
- An account counts by its number, never by its name: a colleague with the same name gets nothing of it.
- There is no switch to skip a check of Microsoft's statement, also not for a test: a test signs its own.
- The sign-in is in a cookie a script cannot read. The pages keep only the word "cookie" in the browser's storage, to know that they should ask the server.
- Reading the control room, the desk, the cockpit and the trails takes a sign-in with a role; the gate is one place in `ati/server.mjs`, and what it guards is listed in `ati/reading.mjs`. A new page there gets its line in that list and in `ati/reading.test.mjs`.
- For anyone there is `/ati/public`. What it shows is built field by field, never by leaving fields out of a fuller record. The short reference opens no trail; the asker's own link carries a key.
- The guest copy reads without a sign-in until its address stands in `ontology/sign-in.json` and is registered at Microsoft.
- An admin may choose and approve the same rule, and the record says that one person did both. A team member may not.
- The numbers in `ontology/sign-in.json` are no secret. There is no client secret; do not add one without need.

## Every click shows (24 Dec 2026)
- A click changes the screen at once: the button says what is happening ("Sending…") and a box says what the server is asked. When the answer is there the screen changes again and says what was done, green, or why not, red. Never the same screen as before the click.
- Where a form has done its work it makes way for what to do next.
- A page's test presses its buttons and holds this: the screen before, during and after must differ, also when the server refuses or does not answer (`ati/every-click.test.mjs` with `ati/page-harness.mjs`, and `ati/sign-in.test.mjs`). A new button gets its line there.
- Messages go in a box (`said ok`, `said no`, `said busy`), not in a small grey line.

## Questions in Teams (24 Dec 2026)
- `ati/teams.mjs`: the question that goes to a person by mail also goes to a Teams channel or chat, with the same choices. Mail stays. Off unless `TEAMS_APP_ID`, `TEAMS_TENANT_ID` and `TEAMS_APP_SECRET` are set on the server; Martijn sets them himself.
- Only messages signed by Microsoft for this bot, from our own organisation, get in. There is no switch to skip that check, also not for a test: a test signs its messages.
- Every way to answer (mail, link, Teams) ends in `triage.choose`. A new channel listens with `triage.listen` and does nothing of its own to the shop.
- Until a real question has been answered in a real Teams, the site says nothing of Teams as running.

## The language model (26 Dec 2026)
- Every agent asks the model through `callModel` in `ati/model.mjs`; `ati/model.test.mjs` holds that. The thinking time per agent is in one list there (`EFFORT`). It changes on the result of a comparison, not on a guess.
- Which agents run on the smaller model is in `ON_SMALL` there: the short replies and the person's own agent, since the comparison of 26 Dec 2026. They count on the budget for conversations. Before a model, a thinking time or an instruction of one of them changes, run the examples with the old and the new one: `node ati/model-examples.mjs` (examples in `evals/models/`). A mistake in real use becomes an example there.
- The person's own agent speaks before its request goes out, and the request can still be held: it says that it will ask, never that it sent it.
- What stays the same between the calls of one job goes in `fixed`: the relay keeps it for five minutes, so it is not paid in full each time.
- Input that was cut and an answer that was cut off are said in the log. Do not cut input quietly before `callModel`. The relay logs one line per call: agent, sizes and counts, never what was asked or answered.
- The relay `harbour-agent-relay` is put on its function by hand: publish a version of the old code first, compare the fingerprint after, and do it before the merge of code that needs it.

## Other systems (26 Dec 2026)
- The explorer reads a system that is not the shop from its contract file: `depth`, `closed`, `ids`, `kinds`, `arrays`, `notes` at the top, `acts` and `form` per operation (`ati/service-explorer.mjs`, `ati/other-system.test.mjs`). Without them it is read as the shop's. `ati/system-contract.mjs` makes that file from any OpenAPI contract.
- What a call changes can stand in its address, its query or its body. The guard reads all three; a new system gets its own test over its whole contract.

## The explorer on other systems (27 Dec 2026)
- `/ati/explore` on the first Harbour looks at two example systems that are not Harbour's (`ati/outside-systems.mjs`): the lender (lender-example) and the courier company (traccar-example). In a guest copy the same page looks at the shop's services. Never at the first Harbour's own shop.
- Their logins pass no person and no chat: each example server locks a few with the key at `/ati/explore/key` and shows them at `/_explorer.txt`. The private key is `ati/explorer-key.json`, on the server only. When it is gone, the example servers lock again within ten minutes. The owner's login of a system is never handed over.
- Reading takes a sign-in with a role, starting a role as admin or team member. Every call to those systems asks the stop button first.
- A look removes what it made at the end (`tidy`), as far as that system allows. What stays is said. A restart of the AI layer in the middle of a look leaves its test items.

## The wholesaler on Salesforce (29 Dec 2026)
- `ati/wholesaler.mjs` is the way of our agent into the account of a made-up food wholesaler on Salesforce. That company's own repository (private) sets the account and its limits. It is no part of Harbour's shop and never shown as a client.
- The agent has its own login, without a password. This server makes the key (`ati/wholesaler-key.json`, on the server only); Salesforce has the certificate, which ends five years after it was made. When the key file is gone, the new certificate has to be put in Salesforce again.
- The account's address and the agent's name there stay out of this public repository: they are in `ati/examples/wholesaler/account.locked`, locked with `/ati/explore/key`.
- Salesforce's terms: no monitoring of Salesforce. So no timer looks at it; `/ati/wholesaler/ready` asks only when somebody looks, and at most once in ten minutes.
- `ati/sales-agent.mjs` is the agent a salesperson talks to. The model only makes a plan; code holds it to the limits, repeats it in its own words, and saves exactly that after a yes, all of it or none. The model sees only that salesperson's own customers. Nothing here can give the manager's yes: that happens in Salesforce.
- The page has an address of its own, https://wholesaler.transformaitive.com: another company does not belong in Harbour's control room (Martijn, 29 Dec). It answers only what `ON_WHOLESALER` in `ati/server.mjs` names. Its web address is in `deploy/Caddyfile.first`, which a copy of Harbour never gets. The sign-in there is a second one: a cookie counts for one address.
- `/ati/wholesaler` is its page (`ati/sales-desk.mjs`): a sign-in with a role to look, admin or team member to talk. Each person has a practice account (the stand-in). The real account is only for the super admin, who has its logins: Salesforce's terms let nobody else use it. The page always says which of the two it is.
- `ati/standin-salesforce.mjs` refuses what the real account refuses, in its words. A rule that changes in wholesaler-example changes there too.
- TypeSafe gets one small question for each part of the plan (`CHECKS`), with only what was taken from the conversation. One broad question gave 42% for a right plan, small ones 95% and more for the same one (29 Dec 2026). A change there is tried on the live page in the practice account: from a Claude session TypeSafe cannot be asked. A doubt is shown with the plan; it never makes the model write another one.
- Before its model or instructions change: `node ati/sales-examples.mjs` (examples in `evals/models/sales-agent.json`). No names of people in that account: Salesforce's terms.

## Words
- Text for people (tickets, mails, pages) says what is asked in plain words, links are real links, and a title is cut at a word, never inside one.

## Merging and deploying (21 Dec 2026)
- The job `Tests` runs the whole suite and the public check on every pull request. Nothing is merged while it is red.
- The job `Real shop` starts the real shop with its own database and holds the stand-in to it (`ati/real-shop.check.mjs`). It is as binding as `Tests`. A new right or a new kind of step gets its line there.
- Claude merges its own pull requests when `Tests` is green, except changes under `deploy/`, `.github/` or `lambdas/harbour-ticket-relay/`: those wait for Martijn. Merges in harbour-shop are always Martijn's.
- The server looks for changes every minute. A change under `ati/` or `ontology/` alone restarts only the AI layer; a change to the relay's code, the GitHub jobs or the notes changes nothing on the server; anything else runs the whole deploy.
- This repository is public: no key and no person's address in it. `node .github/scripts/public-check.mjs` checks that.
- A test clears every setting its code reads before it sets its own: GitHub's runners set `GITHUB_WORKFLOW` and other `GITHUB_…` names, which the relay would take for its own settings.

## Accounts on the server (27 Dec 2026)
- `deploy/accounts.sh` says who owns and runs what: `harbour` the API, `harbour-web` the shop front, `harbour-ati` the AI layer and the QA agent. Root owns the code and the settings files.
- The AI layer writes only files of its own, straight in `ati/`. A new file elsewhere, or a change to a file of the repository while it runs, is refused.
- A mistake in `deploy/` is corrected with a new change, not by going back to a version from before these accounts: that version runs git as `harbour`, in a folder that is root's now.
- A change in `deploy/` is tried on a full test server first: from the version that runs, cut off halfway, and on an empty server.
- It is also tried the way the server starts it: by the timer, as root, in `/root`. On 27 Dec 2026 the move worked when started by hand and stopped halfway when the timer started it, on both servers.
- `update.sh` gets the newest code before it does anything that can fail. Otherwise a mistake there cannot be corrected from here.
