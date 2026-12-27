#!/bin/bash
# Deploys what is on main. Run as root; bootstrap.sh and cron call it.
# -E: a step that fails inside a function is said on the status page too.
set -Eeuo pipefail
# The timer starts this in /root, where the other accounts may not look; a command run as one of them would fail there.
cd /
ROOT=/opt/harbour
STATUS=/var/www/harbour-status/status.txt
step() { echo "$(date -u +%H:%M:%S) $1" >> "$STATUS"; }
# The status page is public: no key, not even a public half, is shown on it. Lines an older version wrote are removed.
[ -f "$STATUS" ] && sed -i '/ssh-ed25519/d' "$STATUS"
as() { sudo -u harbour -H bash -lc "$1"; }
. "$ROOT/deploy/accounts.sh"
trap 'step "FAILED during deploy (line $LINENO). Last log lines:"; tail -n 25 /var/log/harbour-deploy.log 2>/dev/null | grep -viE "password|secret|postgres://|_PW_" >> "$STATUS" || true' ERR

# The shop's code lives in its own repository, harbour-shop, checked out under backend/. It is public (21 Dec 2026),
# so a server reads it without a key of its own: a copy of Harbour needs nothing added in GitHub.
SHOP_URL="https://github.com/MartijnOost/harbour-shop.git"
if [ "${1:-}" != "--deploy" ]; then
  # Getting the newest code comes before anything that can fail: a mistake in these scripts can then always be
  # corrected with a new change. After a move to separate accounts that was cut off halfway, the whole deploy runs again.
  cut_off=no
  if [ ! -f "$MOVED" ]; then cut_off=yes; chown root:root "$ROOT" && chown -Rh root:root "$ROOT/.git"; fi
  git -C "$ROOT" fetch -q origin main
  # A change in either repository is a reason to deploy: the wrap's in this one, the shop's in harbour-shop.
  shop_changed=no
  if [ -d "$ROOT/backend/.git" ] && as "cd $ROOT/backend && git fetch -q --depth 20 $SHOP_URL main:refs/remotes/origin/main" 2>/dev/null; then
    [ "$(as "cd $ROOT/backend && git rev-parse HEAD")" = "$(as "cd $ROOT/backend && git rev-parse origin/main")" ] || shop_changed=yes
  fi
  was="$(git -C "$ROOT" rev-parse HEAD)"
  if [ "$cut_off" = yes ]; then was=""; fi
  if [ "${1:-}" = "--if-changed" ] && [ "$cut_off" = no ] && [ "$shop_changed" = no ] && [ "$was" = "$(git -C "$ROOT" rev-parse origin/main)" ]; then exit 0; fi
  git -C "$ROOT" reset -q --hard origin/main
  # Continue with the version of this script that was just fetched. It is told what this server ran until now and
  # whether the shop's code changed, so it can leave alone what did not change.
  exec bash "$ROOT/deploy/update.sh" --deploy "$was" "$shop_changed"
fi
. "$ROOT/deploy/names.sh"
# Each part of Harbour runs under an account of its own (accounts.sh). The first time this moves the server over.
separate

# How much is done depends on what changed. The whole deploy rebuilds the API and the shop, which takes minutes.
# A change to the AI layer alone needs only that layer's restart. A change to the relay's code, the GitHub jobs or
# the notes changes nothing on this server. In any doubt the whole deploy runs: when the shop's code changed, when
# the last whole deploy did not finish, when it is not known what ran before, or when any other file changed.
WAS="${2:-}"; SHOP_CHANGED="${3:-yes}"
FULL_OK=/var/lib/harbour/full-deploy-ok
how=all
if [ "$SHOP_CHANGED" = no ] && [ -f "$FULL_OK" ] && [[ "$WAS" =~ ^[0-9a-f]{7,64}$ ]]; then
  if changed="$(git -C "$ROOT" diff --name-only "$WAS" HEAD 2>/dev/null)" && [ -n "$changed" ]; then
    if ! grep -qvE '^(lambdas/|\.github/|[^/]+\.md$)' <<<"$changed"; then
      how=nothing
    elif ! grep -qvE '^(ati/|ontology/|lambdas/|\.github/|[^/]+\.md$)' <<<"$changed"; then
      how=ati
    fi
  fi
fi
# The AI layer answers on its own port once it has started.
ati_up() { for i in $(seq 1 30); do curl -fs http://127.0.0.1:9100/ati/health >/dev/null && return 0; sleep 2; done; return 1; }
NOW="$(git -C "$ROOT" rev-parse --short HEAD)"
if [ "$how" = nothing ]; then
  step "deploying $NOW: nothing on this server changes (the relay's code, GitHub jobs or notes only)"
  exit 0
fi
if [ "$how" = ati ]; then
  step "deploying $NOW: the AI layer only (the shop and the API stay as they are)"
  systemctl restart harbour-ati
  if ! ati_up; then step "FAILED: the AI layer did not answer after its restart"; exit 1; fi
  step "DONE: the AI layer is restarted"
  systemctl start --no-block harbour-tester.service
  step "tester started"
  exit 0
fi
# The whole deploy. Until it has finished, no smaller deploy is trusted.
rm -f "$FULL_OK"
step "deploying $NOW"
# The shop's code: harbour-shop, read over https. A checkout made earlier with a key is pointed at the same address.
if ! as "git ls-remote -q $SHOP_URL main" >/dev/null 2>&1; then
  # The shop keeps running on what was built before: nothing is restarted.
  step "STOPPED: this server cannot read harbour-shop at $SHOP_URL."
  exit 1
fi
if [ ! -d "$ROOT/backend/.git" ]; then
  install -d -o harbour -g harbour "$ROOT/backend"
  as "cd $ROOT/backend && git init -q -b main && git remote add origin $SHOP_URL"
fi
as "cd $ROOT/backend && git remote set-url origin $SHOP_URL && git fetch -q --depth 20 origin main && git reset -q --hard origin/main"
step "the shop's code: harbour-shop $(as "cd $ROOT/backend && git rev-parse --short HEAD")"
# The Caddyfile is written for the first Harbour; a copy gets its own address in it.
sed "s/harbour\.transformaitive\.nl/$HARBOUR_HOST/g" "$ROOT/deploy/Caddyfile" > /etc/caddy/Caddyfile && systemctl reload caddy

own_database
own_redis
ENVB="set -a && . /etc/harbour/backend.env && set +a"
# The admin screen is on (15 Dec): a person logs in there to show the backend. It has its own login.
sed -i 's/^DISABLE_MEDUSA_ADMIN=.*/DISABLE_MEDUSA_ADMIN=false/' /etc/harbour/backend.env
sed -i "s#^ADMIN_CORS=.*#ADMIN_CORS=https://$HARBOUR_HOST,https://api.$HARBOUR_HOST#" /etc/harbour/backend.env
sed -i "s#^AUTH_CORS=.*#AUTH_CORS=https://$HARBOUR_HOST,https://api.$HARBOUR_HOST#" /etc/harbour/backend.env
# The tester's member account needs a password the seed can use.
grep -q "^HARBOUR_PW_MEMBER=" /etc/harbour/secrets.env || echo "HARBOUR_PW_MEMBER=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_MEMBER=" /etc/harbour/backend.env || grep "^HARBOUR_PW_MEMBER=" /etc/harbour/secrets.env >> /etc/harbour/backend.env
# The Purchasing team's account, added after the server was first set up: same way.
grep -q "^HARBOUR_PW_PURCHASING=" /etc/harbour/secrets.env || echo "HARBOUR_PW_PURCHASING=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_PURCHASING=" /etc/harbour/backend.env || grep "^HARBOUR_PW_PURCHASING=" /etc/harbour/secrets.env >> /etc/harbour/backend.env
# The Catalogue and stock team's account: same way.
grep -q "^HARBOUR_PW_CATALOGUE=" /etc/harbour/secrets.env || echo "HARBOUR_PW_CATALOGUE=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_CATALOGUE=" /etc/harbour/backend.env || grep "^HARBOUR_PW_CATALOGUE=" /etc/harbour/secrets.env >> /etc/harbour/backend.env
# The teams of Orders and of Customer accounts: same way. The seed of the shop makes the accounts.
grep -q "^HARBOUR_PW_ORDERS=" /etc/harbour/secrets.env || echo "HARBOUR_PW_ORDERS=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_ORDERS=" /etc/harbour/backend.env || grep "^HARBOUR_PW_ORDERS=" /etc/harbour/secrets.env >> /etc/harbour/backend.env
grep -q "^HARBOUR_PW_ACCOUNTS=" /etc/harbour/secrets.env || echo "HARBOUR_PW_ACCOUNTS=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_ACCOUNTS=" /etc/harbour/backend.env || grep "^HARBOUR_PW_ACCOUNTS=" /etc/harbour/secrets.env >> /etc/harbour/backend.env

# A guest copy starts again from nothing when deploy/guest-reset.txt changes: an empty shop, seeded as on the first day,
# and nothing left of what the wrap wrote. The first Harbour never does this.
if [ "$HARBOUR_KIND" = guest ] && [ "$(cat "$ROOT/deploy/guest-reset.txt" 2>/dev/null)" != "$(cat /etc/harbour/reset.done 2>/dev/null)" ]; then
  step "guest copy: starting again from nothing"
  systemctl stop harbour-tester.timer harbour-tester.service harbour-ati harbour-api 2>/dev/null || true
  sudo -u postgres dropdb --force --if-exists harbour
  sudo -u postgres createdb -O harbour harbour
  REDISCLI_AUTH="$(sed -n 's/^REDIS_PASSWORD=//p' /etc/harbour/secrets.env)" redis-cli flushall >/dev/null 2>&1 || true
  # What the wrap wrote on this server (its log, what waits for a person, its findings; the list is the one in .gitignore)
  # is set aside, not thrown away: what a guest tried may become a test case. It stays on this server for 90 days.
  KEPT="/var/lib/harbour/kept/$(date -u +%Y%m%d-%H%M%S)"
  mkdir -p "$KEPT"
  (grep -E '^ati/[A-Za-z0-9._-]+$' "$ROOT/.gitignore" || true) | while read -r f; do if [ -f "$ROOT/$f" ]; then mv -- "$ROOT/$f" "$KEPT/" || true; fi; done
  chmod -R go-rwx /var/lib/harbour/kept
  find /var/lib/harbour/kept -mindepth 1 -maxdepth 1 -type d -mtime +90 -exec rm -rf {} + 2>/dev/null || true
  cp "$ROOT/deploy/guest-reset.txt" /etc/harbour/reset.done
fi

step "installing dependencies"
as "cd $ROOT/backend && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund)"

step "migrating and seeding the database"
as "cd $ROOT/backend/apps/backend && $ENVB && npx medusa db:migrate"
if [ "$(sudo -u postgres psql -d harbour -tAc "SELECT count(*) FROM region")" = "0" ]; then
  as "cd $ROOT/backend/apps/backend && $ENVB && npx medusa exec ./src/migration-scripts/initial-data-seed.ts"
fi
# The seed is told which Harbour this is: a guest copy counts stock and starts with one promotion.
SEED=$(as "cd $ROOT/backend/apps/backend && $ENVB && HARBOUR_KIND=$HARBOUR_KIND npx medusa exec ./src/scripts/seed-harbour.ts" | grep "^HARBOUR_SEED " | sed 's/^HARBOUR_SEED //')
SHOP_KEY=$(echo "$SEED" | jq -r .publishable_keys.fresh)
# It goes into the settings of the AI layer, so it is a key and nothing else.
[[ "$SHOP_KEY" =~ ^pk_[0-9a-f]+$ ]]
as_ati() { sudo -u harbour-ati -H bash -c "umask 077; cd $ROOT/ati && $1"; }
as_ati "cat > seed.json" <<<"$SEED"

step "building the API"
as "cd $ROOT/backend/apps/backend && $ENVB && npx medusa build"
systemctl restart harbour-api
for i in $(seq 1 60); do curl -fs http://127.0.0.1:9000/health >/dev/null && break; sleep 3; done
curl -fs http://127.0.0.1:9000/health >/dev/null
step "API is up"

grep -q "^JEV_KEY=" /etc/harbour/secrets.env || echo "JEV_KEY=$(openssl rand -hex 32)" >> /etc/harbour/secrets.env
. /etc/harbour/secrets.env
# VISITOR_AGENT switches the visitor's own agent on. ACCESS_URL is the mail service that hands out its keys
# (the skill funnel); without it the agent stays closed to visitors. TICKET_URL is the relay to the Jira board.
# A guest copy opens no tickets on the real board and takes no replies by mail: both belong to the first Harbour.
if [ "$HARBOUR_KIND" = guest ]; then TICKETS=""; REPLIES=""; else TICKETS=https://v2jjdzv47leju4pommp52lxdtu0xenzc.lambda-url.eu-west-1.on.aws/; REPLIES=reply.transformaitive.com; fi
cat > /etc/harbour/ati.env <<ENV
JEV_KEY=$JEV_KEY
HARBOUR_API=http://127.0.0.1:9000
ATI_PORT=9100
ATI_CORS=$SITE_ORIGINS
HARBOUR_SHOP_KEY=$SHOP_KEY
ATI_JUDGE=jev
JEV_URL=https://lk6pqbzy6uq5viwdeje4m4thm40eaotp.lambda-url.eu-west-1.on.aws/
AGENT_URL=https://jdsemdgt2tm7lcmnmanu5tw2pi0ajutl.lambda-url.eu-west-1.on.aws/
VISITOR_AGENT=on
SECURITY_GATE=on
CLIENT_GATE=on
WORDED_ANSWERS=on
AI_TRANSLATION=on
ATI_PUBLIC_URL=https://ati.$HARBOUR_HOST
TRIAGE_REPLY_DOMAIN=$REPLIES
TRIAGE_MAIL_URL=https://t5pbxztwr52xyedg66btoxc7ke0jraxd.lambda-url.eu-west-1.on.aws/triage
ACCESS_URL=https://t5pbxztwr52xyedg66btoxc7ke0jraxd.lambda-url.eu-west-1.on.aws/pg
TICKET_URL=$TICKETS
HARBOUR_PW_PLATFORM=$HARBOUR_PW_PLATFORM
HARBOUR_PW_FRESH=$HARBOUR_PW_FRESH
HARBOUR_PW_MARKET=$HARBOUR_PW_MARKET
HARBOUR_PW_PARTNER=$HARBOUR_PW_PARTNER
HARBOUR_PW_PURCHASING=$HARBOUR_PW_PURCHASING
HARBOUR_PW_CATALOGUE=$HARBOUR_PW_CATALOGUE
HARBOUR_PW_ORDERS=$HARBOUR_PW_ORDERS
HARBOUR_PW_ACCOUNTS=$HARBOUR_PW_ACCOUNTS
HARBOUR_PW_MEMBER=$HARBOUR_PW_MEMBER
ENV
# The workshop runs in a guest copy only. Its mails go through the same mail service, which keeps the addresses.
if [ "$HARBOUR_KIND" = guest ]; then
  { echo "WORKSHOP=on"; echo "WORKSHOP_MAIL_URL=https://t5pbxztwr52xyedg66btoxc7ke0jraxd.lambda-url.eu-west-1.on.aws/ws"; } >> /etc/harbour/ati.env
fi
# Questions in Microsoft Teams: only when all three settings stand in secrets.env, and never in a guest copy.
if [ "$HARBOUR_KIND" != guest ] && [ -n "${TEAMS_APP_ID:-}" ] && [ -n "${TEAMS_TENANT_ID:-}" ] && [ -n "${TEAMS_APP_SECRET:-}" ]; then
  { echo "TEAMS_APP_ID=$TEAMS_APP_ID"; echo "TEAMS_TENANT_ID=$TEAMS_TENANT_ID"; echo "TEAMS_APP_SECRET=$TEAMS_APP_SECRET"; } >> /etc/harbour/ati.env
fi
own_settings
as_ati "touch audit.jsonl visitor-roles.jsonl unplaced.jsonl assessed.json"
systemctl restart harbour-ati
if ati_up; then step "ATI is up"; else step "WARNING: the AI layer did not answer after its restart"; fi

step "building the shop"
as "cat > $ROOT/backend/apps/storefront/.env.local" <<ENV
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$SHOP_KEY
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://api.$HARBOUR_HOST
NEXT_PUBLIC_DEFAULT_REGION=fr
NEXT_PUBLIC_BASE_URL=https://$HARBOUR_HOST
ENV
# The build reads from the API over HTTPS, so wait for the certificate.
for i in $(seq 1 60); do curl -fs "https://api.$HARBOUR_HOST/health" >/dev/null && break; sleep 5; done
curl -fs "https://api.$HARBOUR_HOST/health" >/dev/null
# What the running shop front wrote is not built on: it goes first, and the new build is handed to the shop front's account.
rm -rf "$ROOT/backend/apps/storefront/.next"
as "cd $ROOT/backend/apps/storefront && npx next build"
chown -Rh harbour-web:harbour-web "$ROOT/backend/apps/storefront/.next"
systemctl restart harbour-shop
step "DONE: shop, API and ATI are running"
mkdir -p /var/lib/harbour && date -u +%Y-%m-%dT%H:%M:%SZ > "$FULL_OK"

# The tester: after every deploy and once an hour. A guest copy stands idle most days, so there it runs once a day. Promotions end with their campaign, so there is no nightly reset.
if [ "$HARBOUR_KIND" = guest ]; then TESTER_EVERY=daily; else TESTER_EVERY=hourly; fi
cat > /etc/systemd/system/harbour-tester.timer <<UNIT
[Unit]
Description=Run the Harbour tester
[Timer]
OnCalendar=$TESTER_EVERY
RandomizedDelaySec=120
[Install]
WantedBy=timers.target
UNIT
cat > /etc/cron.d/harbour <<CRON
# New commits on main are picked up within a minute. A change to the AI layer alone is live right after;
# a change that rebuilds the shop takes a few minutes more.
* * * * * root flock -n /run/harbour-update.lock bash $ROOT/deploy/update.sh --if-changed >> /var/log/harbour-deploy.log 2>&1
CRON
systemctl daemon-reload
systemctl enable --now harbour-tester.timer >/dev/null 2>&1
sleep 20
systemctl start --no-block harbour-tester.service
step "tester started"
