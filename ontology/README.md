# Ontology

One light ontology per team: what the product's things are, how they relate, which rules the API enforces, and what the team answered about its intent.

- The explorer drafts it from the published contract and the observed behaviour, and drafts it again when either changes. The latest draft is at https://transformaitive.nl/ati-api-demo#ontology.
- A draft arrives here as a pull request. The owning team edits it, answers the questions, and merges. Merged means confirmed.
- The confirmed file (`promotions-pricing.json`) is the reference for the tester and the agents.

## Rules the API enforces as written

`promotions-pricing.rules.json` holds the rules that have moved out of the code. Each has a statement in plain language and the value the API enforces. The team changes a rule by changing this file in a pull request; merging is confirming, and the change is live within five minutes. No code changes.

- A check on every pull request refuses a file the API could not read, and a statement that does not match its value.
- If the API cannot read a rule anyway, it falls back to the limit built into the code, and the QA agent reports that within the hour.
- To change a rule without touching the file yourself: on the pilot page, tab Ontology, ask for the change in your own words ("lower the highest discount to 25%"). AI words the rule; code checks that the value is a number you wrote and that the statement states it; asked on the rules desk by a person who signed in for this service, the proposal is kept, and within the hour a workflow opens the pull request. Merging it is confirming.
- The first rule here is the highest discount. The others (campaign length, own brand only, team rights) are still in `backend/apps/backend/src/lib/harbour-rules.ts`.

## How the rules desk words the rules

`promotions-pricing.desk.json` gives every rule the shop checks a short name, the rule in general words and the setting it works with. The rules desk (`/ati/desk` on the wrap) shows them that way. The shop enforces the rules; this file only words them for people.

- A rule holds no number: the number is the setting. A rule that is kept as data shows the value from `promotions-pricing.rules.json`, whatever this file says.
- A test fails when this file names a rule the shop does not check, misses one it does, or holds a number in a rule.
- `promotions-pricing.questions.json` may carry `since` (a date) for a question: the day it was first put to the team. The desk shows the oldest first.

## Tickets for our own changes

`our-tickets.json` holds the tickets for changes we make ourselves in harbour-shop, where nothing is merged without one. After a merge here, the first Harbour puts each new ticket on its board once and shows the number at https://ati.harbour.transformaitive.nl/ati/our-tickets. A guest copy sends none. Changing the text of a ticket here does not change it on the board.

## Answers on failing tests

`test-answers.json` holds answers on failing tests that a person gave outside the page with the tests (`/ati/tests` in the control room): that the test is right, that it is wrong, or that it is right but not now. Each says who answered, when, and how the answer got here, so nobody takes it for a sign-in. The page keeps its own answers on the server; for one test, the later of the two counts.

- "Wrong" on a contract check holds for the differences the answer names (`accepts`), each worded as the contract check words it. A difference it does not name is a new question.
- A test fails when an answer here names a place the contract does not have, or a difference the contract cannot give.
- Where the shop leaves a field empty that the contract calls filled, our copy of the contract is corrected (`ati/harbour-contract.openapi.json`), not answered here: the check `Real shop` holds that copy to the real shop on every pull request, and `ati/contract-copy.test.mjs` keeps a fresh cut from bringing the old words back.
- This repository is public: a reason here says why the test is wrong, and nothing that is still open in the shop.

## Outcomes on a copy of the shop

`copy-tests.json` holds what a fresh copy of the shop did with the QA agent's tests that make something: right requests from the contract, and wrong input (`ati/contract-questions.mjs`). They are never tried on the shop itself. The job `Real shop` tries them on every pull request and is red when this file says something else than the shop does; it is made by `ati/real-shop.check.mjs` with `COPY_TESTS_OUT`, never by hand. A test that fails here is a question to the team on `/ati/tests`.

## The QA agent's own score

`own-score.json` holds how many faults the QA agent's tests notice when they are planted on purpose, one at a time, in the stand-in for the shop's rules (`ati/planted-faults.mjs`). `ati/planted-faults.test.mjs` measures it again on every pull request and fails when the file says something else. The QA agent puts it in its report, and `/ati/tests` shows it.
