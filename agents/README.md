# Client agents of the Harbour pilot

These agents keep the pilot busy. They follow the [Claint](https://claint.be/) pattern: an agent that represents
a customer (or a team), with a charter anyone can read. An agent is a gatekeeper for the one it represents,
not a sales bot.

| Agent | Represents | Charter |
|---|---|---|
| Noor | A member household that shops at Harbour Fresh | [noor.md](noor.md) |
| Sam | A shopper without an account at Harbour Fresh | [sam.md](sam.md) |
| Mila | The Harbour Fresh marketing team | [mila.md](mila.md) |

What they do is synthetic: it is not real demand. Everything they ask at the front door is logged with the
source "agent", and every dashboard shows them apart from visitors and from the QA agent.

How they work: once an hour a model reads the agent's charter and the situation (the offers in the shop, the
catalogue, what happened last time) and chooses what to do. Code carries it out with the rights of the one
the agent represents, and code holds the limits of the charter: the model cannot spend more, ask more often
or give more discount than the charter allows. What each agent did and noticed is on the pilot page, tab
"Agents".
