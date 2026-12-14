# Lambdas

Source of the Lambda functions behind the transformAItive demos (AWS eu-west-1).
This folder is the source of truth: change the code here, then deploy it to the function of the same name.
Settings such as API keys live in each function's configuration, never in this folder.

- `evalution-jev-relay` — relays typed questions to TypeSafe Jev, with usage caps.
- `evalution-brief` — writes a sample brief for the first demo (Bedrock), with usage caps.
- `evalution-phrase` — rewrites the intake's drafted questions for the first demo (Bedrock), with usage caps.
- `harbour-agent-relay` — model relay (Bedrock) for the Harbour agents; only the Harbour server gets in; daily cap.
- `harbour-ticket-relay` — writes tickets from the Harbour playground into Jira; only the Harbour server gets in; daily cap. Each product has its own Jira project: `JIRA_PROJECTS` is a JSON object from product to project key (`{"promotions-pricing":"PP","catalogue":"CAT","orders":"ORD","accounts":"ACC"}`), and what has no product goes to `JIRA_PROJECT` (`TRA`). A project can have its own kind of ticket: `JIRA_ISSUE_TYPES` (`{"TRA":"Epic"}`) opens what goes to TRA as an Epic, the rest as `JIRA_ISSUE_TYPE` (Task). A ticket with a theme is one ticket per theme and project: later requests become a comment and raise the count in its title. The Jira key is in the function's settings (`JIRA_TOKEN`).
