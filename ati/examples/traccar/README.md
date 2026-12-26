# Traccar: a second system for the explorer

Traccar (https://www.traccar.org, Apache 2.0) follows vehicles. Here it holds a made-up courier company: six vehicles, three drivers, four logins and three days of trips. The company, the people and the trips are invented; only the software is real. It has nothing to do with a client.

It is here because the explorer had only ever seen Harbour's shop. `contract.json` is Traccar's own OpenAPI contract, shortened by `ati/system-contract.mjs`, with what differs from the shop at the top (how parts are named, what is closed, how its own things are known).

| File | What |
|---|---|
| `google.sh` | Makes, opens and removes one small server on Google Cloud. Run it in Google's Cloud Shell |
| `server.sh` | Runs on that server at every start. Installs once, then only checks |
| `fleet.py` | Makes the company once, and drives its vehicles every minute |
| `traccar.xml` | Traccar's settings. No position is sent to an outside service for street names |

- The server has no open door to the internet. Only somebody signed in to the Google project gets to it.
- Logins are made on the server, and are in no repository.
- The explorer does not run on Google. It was run against a copy with the same files.
