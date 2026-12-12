# Ontology

One light ontology per team: what the product's things are, how they relate, which rules the API enforces, and what the team answered about its intent.

- The explorer drafts it from the published contract and the observed behaviour, and drafts it again when either changes. The latest draft is at https://transformaitive.nl/ati-api-demo#ontology.
- A draft arrives here as a pull request. The owning team edits it, answers the questions, and merges. Merged means confirmed.
- The confirmed file (`promotions-pricing.json`) is the reference for the tester and the agents.

## Rules the API enforces as written

`promotions-pricing.rules.json` holds the rules that have moved out of the code. Each has a statement in plain language and the value the API enforces. The team changes a rule by changing this file in a pull request; merging is confirming, and the change is live within five minutes. No code changes.

- A check on every pull request refuses a file the API could not read, and a statement that does not match its value.
- If the API cannot read a rule anyway, it falls back to the limit built into the code, and the QA agent reports that within the hour.
- To change a rule without touching the file yourself: on the pilot page, tab Ontology, ask for the change in your own words ("lower the highest discount to 25%"). AI words the rule; code checks that the value is a number you wrote and that the statement states it; with the team key the proposal is kept, and within the hour a workflow opens the pull request. Merging it is confirming.
- The first rule here is the highest discount. The others (campaign length, own brand only, team rights) are still in `backend/apps/backend/src/lib/harbour-rules.ts`.
