# One Harbour, or more than one

Harbour is the shop, its backend and the wrap, on one server. These scripts set up such a server from nothing.

- `bootstrap.sh` runs once on an empty Ubuntu server and installs everything. Keys and passwords are made on the server and stay there.
- `update.sh` deploys what is on `main`. A timer on the server looks every minute; a change to the AI layer alone restarts only that layer, anything else runs the whole deploy.
- `names.sh` says which Harbour a server is. Both scripts read it.
- `accounts.sh` says who owns and runs what: the shop, the shop front and the AI layer each have an account of their own on the server, and the code belongs to root. A server from before goes over by itself at its next deploy.

## The first Harbour

`harbour.transformaitive.nl`, with `api.` and `ati.` in front for the backend and the wrap. It has no settings file: the scripts fall back to these addresses.

## A copy

A copy is a second server with the same code and its own shop, its own data and its own keys. What happens in a copy stays in that copy.

To make one:

1. Start an Ubuntu 24.04 server with 4 GB and give it `launch.sh` as its launch script, with the copy's own address filled in. Open only the web ports, 80 and 443.
2. Give the server a fixed IP address and point three names at it: the address, `api.` the address and `ati.` the address. Do this right away: the shop is built about eight minutes after the start and needs them.
3. Wait for `https://<address>/_status.txt` to say `DONE`. A first start takes about twelve minutes. The probe workflow reads it from outside: give it the copy's name in the field `harbour`.
4. Let the outside services recognise the new server. Each recognises a server by the fingerprint of a key that only that server holds. The server shows its fingerprint at `https://ati.<address>/ati/relay-key-hash`. Add it, after a comma, to the setting `ATI_KEY_SHA256` of:
   - `evalution-jev-relay`, the relay to TypeSafe;
   - `harbour-agent-relay`, the relay to the model;
   - the mail service, if people in the copy should get mail.

   Without the first two the copy runs, but nothing in it is checked by TypeSafe or worded by a model.

A copy differs from the first Harbour in four things:

- It has its own addresses.
- It opens no tickets on the Jira board.
- It takes no replies by mail. The links in a mail work.
- Its QA agent runs once a day and after each deploy, not every hour.
- The workshop runs there (`WORKSHOP=on`).
- Its shop counts stock, and it starts with one running promotion: Harbour Market gives 20% off the olive oil. An order is still taken when a product has run out, as on the first Harbour, where no stock is counted. Whether that stops is one of the choices a guest makes in the workshop.

Each copy has daily totals of its own at the two relays, so a busy copy cannot use up the first Harbour's day.

The guest copy made on 17 December 2026 is `guest.harbour.transformaitive.nl`, on the server `harbour-guest`.

## Starting a guest copy again from nothing

Change the line in `guest-reset.txt` and merge. Within a few minutes every guest copy empties its shop, seeds it as on the first day and sets aside what the wrap wrote: its log, what waits for a person and its findings. Those files stay on the copy's own server for 90 days, under `/var/lib/harbour/kept`, because what a guest tried may become a test case. Nothing reads them from there yet. It also takes the newest code. This takes a few minutes, and the status page shows it.

The first Harbour never does this.

Do not merge anything during a guest's hour: every merge restarts the copy for two to three minutes.

## Stopping a copy

Delete the server, its fixed IP address and its three names, and take its fingerprint out of the settings above.
