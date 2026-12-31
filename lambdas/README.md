# Lambdas

Source of the Lambda functions behind the transformAItive demos (AWS eu-west-1).
This folder is the source of truth: change the code here, then deploy it to the function of the same name.
Settings such as API keys live in each function's configuration, never in this folder.

- `evalution-jev-relay` — relays typed questions to TypeSafe Jev, with usage caps. `PER_DAY` (5000) is what the sites and the first Harbour may ask in a day together: `PER_DAY_SITE` (1000 when it is not set) is the sites' part, the rest is the first Harbour's. A copy has `PER_DAY` for itself. An origin can be made up, so the sites' day can be used up by a stranger; Harbour's cannot.
- `evalution-brief` — writes a sample brief for the first demo (Bedrock), with usage caps.
- `evalution-phrase` — rewrites the intake's drafted questions for the first demo (Bedrock), with usage caps.
- `harbour-agent-relay` — model relay (Bedrock) for the Harbour agents; only a Harbour server gets in; daily cap per server. `PER_DAY` is the cap for background work, `PER_DAY_TALK` for the larger model; `PER_DAY_TALK_COPY` gives a guest copy its own cap for the larger model (without it: the same). A conversation sent with `"size": "small"` counts on the budget for conversations and is answered by the smaller model.
- `harbour-ticket-relay` — writes tickets from the Harbour playground into Jira; only the Harbour server gets in; daily cap. Each product has its own Jira project: `JIRA_PROJECTS` is a JSON object from product to project key (`{"promotions-pricing":"PP","catalogue":"CAT","orders":"ORD","accounts":"ACC"}`), and what has no product goes to `JIRA_PROJECT` (`TRA`). A project can have its own kind of ticket: `JIRA_ISSUE_TYPES` (`{"TRA":"Epic"}`) opens what goes to TRA as an Epic, the rest as `JIRA_ISSUE_TYPE` (Task). A ticket with a theme is one ticket per theme and project: later requests become a comment and raise the count in its title. Only what reached the board is counted; a ticket with `"count": false` (the developer agent's) keeps its title. `"shop":"SHOP"` sends change requests for the shop front to the SHOP board. A new ticket can name the tickets it belongs with (`"relates": ["CAT-1"]`): one request that two teams each have a part in is one ticket on each team's board, and the relay links the two in Jira (link type `Relates`, or the one in `JIRA_LINK_TYPE`). The answer then says which links were made (`"linked"`); a link Jira refuses does not cost the ticket. The Jira key is in the function's settings (`JIRA_TOKEN`).
- `harbour-outside-reader` — the half of the opportunity agent that reads outside: AWS Web Search in Dutch and in English, a few pages, and short findings with the sentence they rest on. It has no login for the shop or for Harbour. Only the first Harbour gets in. Daily caps: `SEARCHES_PER_DAY` (100, inside AWS's free 5,000 a month), `MODEL_CALLS_PER_DAY` (150), `PAGES_PER_DAY` (300). Put on its function by hand. `python3 lambdas/test_outside_reader.py` checks it, and the job `Tests` runs that.

A Harbour server is recognised by the fingerprint of its key, in the setting `ATI_KEY_SHA256`. The setting may hold several fingerprints with commas between them: the first Harbour first, then its copies. A copy counts against daily totals of its own. `python3 lambdas/test_servers.py` checks this for the relay to TypeSafe and the relay to the model.

## Updating the ticket relay
A merged change to `lambdas/harbour-ticket-relay/index.py` is put on the function by the GitHub job `Update the ticket relay`. It signs in as the role `harbour-relay-deploy`, which can replace the code of that one function and nothing else. The job keeps the code that ran before as a version, reads the result back and compares it with what it sent. It never prints the function's settings. Settings (keys, limits) are still changed by hand in AWS.

## The check "Ticket validated" in harbour-shop
The relay sets it from the status of the ticket a pull request's title starts with: it passes when a person moved that ticket to Validated. For the developer agent's own drafts the server asks for it with their request (`review`). For any other open pull request the server asks every few minutes (`review-others`). The check is written only when it changed.

### A rule's ticket follows the rules desk (22 Dec 2026)

`{"action": "rule-ticket", "key": "CAT-20", "confirmed": true}` is for tickets with the label `rule` only. A rule is
confirmed at the rules desk, by a named person; the ticket only shows it. Confirmed at the desk: the relay moves the
ticket to Validated, the one case in which it sets that status. Not confirmed and put on Validated or Done by hand:
the relay moves it back to In Review. A ticket without the label is refused.
