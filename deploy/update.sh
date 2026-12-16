#!/bin/bash
# Deploys what is on main. Run as root; bootstrap.sh and cron call it.
set -euo pipefail
ROOT=/opt/harbour
STATUS=/var/www/harbour-status/status.txt
step() { echo "$(date -u +%H:%M:%S) $1" >> "$STATUS"; }
as() { sudo -u harbour -H bash -lc "$1"; }
trap 'step "FAILED during deploy (line $LINENO). Last log lines:"; tail -n 25 /var/log/harbour-deploy.log 2>/dev/null | grep -viE "password|secret|postgres://|_PW_" >> "$STATUS" || true' ERR

if [ "${1:-}" != "--deploy" ]; then
  as "cd $ROOT && git fetch -q origin main"
  if [ "${1:-}" = "--if-changed" ] && [ "$(as "cd $ROOT && git rev-parse HEAD")" = "$(as "cd $ROOT && git rev-parse origin/main")" ]; then exit 0; fi
  as "cd $ROOT && git reset -q --hard origin/main"
  # Continue with the version of this script that was just fetched.
  exec bash "$ROOT/deploy/update.sh" --deploy
fi
step "deploying $(as "cd $ROOT && git rev-parse --short HEAD")"
cp "$ROOT/deploy/Caddyfile" /etc/caddy/Caddyfile && systemctl reload caddy

ENVB="set -a && . /etc/harbour/backend.env && set +a"
# The admin screen is on (15 Dec): a person logs in there to show the backend. It has its own login.
sed -i 's/^DISABLE_MEDUSA_ADMIN=.*/DISABLE_MEDUSA_ADMIN=false/' /etc/harbour/backend.env
sed -i 's#^ADMIN_CORS=.*#ADMIN_CORS=https://harbour.transformaitive.nl,https://api.harbour.transformaitive.nl#' /etc/harbour/backend.env
sed -i 's#^AUTH_CORS=.*#AUTH_CORS=https://harbour.transformaitive.nl,https://api.harbour.transformaitive.nl#' /etc/harbour/backend.env
# The tester's member account needs a password the seed can use.
grep -q "^HARBOUR_PW_MEMBER=" /etc/harbour/secrets.env || echo "HARBOUR_PW_MEMBER=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_MEMBER=" /etc/harbour/backend.env || grep "^HARBOUR_PW_MEMBER=" /etc/harbour/secrets.env >> /etc/harbour/backend.env
# The Purchasing team's account, added after the server was first set up: same way.
grep -q "^HARBOUR_PW_PURCHASING=" /etc/harbour/secrets.env || echo "HARBOUR_PW_PURCHASING=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_PURCHASING=" /etc/harbour/backend.env || grep "^HARBOUR_PW_PURCHASING=" /etc/harbour/secrets.env >> /etc/harbour/backend.env
# The Catalogue and stock team's account: same way.
grep -q "^HARBOUR_PW_CATALOGUE=" /etc/harbour/secrets.env || echo "HARBOUR_PW_CATALOGUE=$(openssl rand -hex 16)" >> /etc/harbour/secrets.env
grep -q "^HARBOUR_PW_CATALOGUE=" /etc/harbour/backend.env || grep "^HARBOUR_PW_CATALOGUE=" /etc/harbour/secrets.env >> /etc/harbour/backend.env

step "installing dependencies"
as "cd $ROOT/backend && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund)"

step "migrating and seeding the database"
as "cd $ROOT/backend/apps/backend && $ENVB && npx medusa db:migrate"
if [ "$(sudo -u postgres psql -d harbour -tAc "SELECT count(*) FROM region")" = "0" ]; then
  as "cd $ROOT/backend/apps/backend && $ENVB && npx medusa exec ./src/migration-scripts/initial-data-seed.ts"
fi
SEED=$(as "cd $ROOT/backend/apps/backend && $ENVB && npx medusa exec ./src/scripts/seed-harbour.ts" | grep "^HARBOUR_SEED " | sed 's/^HARBOUR_SEED //')
SHOP_KEY=$(echo "$SEED" | jq -r .publishable_keys.fresh)
[ -n "$SHOP_KEY" ] && [ "$SHOP_KEY" != "null" ]
echo "$SEED" > "$ROOT/ati/seed.json" && chown harbour:harbour "$ROOT/ati/seed.json"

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
cat > /etc/harbour/ati.env <<ENV
JEV_KEY=$JEV_KEY
HARBOUR_API=http://127.0.0.1:9000
ATI_PORT=9100
ATI_CORS=https://transformaitive.nl,https://www.transformaitive.nl,https://transformaitive.com,https://www.transformaitive.com
HARBOUR_SHOP_KEY=$SHOP_KEY
ATI_JUDGE=jev
JEV_URL=https://lk6pqbzy6uq5viwdeje4m4thm40eaotp.lambda-url.eu-west-1.on.aws/
AGENT_URL=https://jdsemdgt2tm7lcmnmanu5tw2pi0ajutl.lambda-url.eu-west-1.on.aws/
VISITOR_AGENT=on
SECURITY_GATE=on
CLIENT_GATE=on
WORDED_ANSWERS=on
AI_TRANSLATION=on
ATI_PUBLIC_URL=https://ati.harbour.transformaitive.nl
TRIAGE_REPLY_DOMAIN=reply.transformaitive.com
TRIAGE_MAIL_URL=https://t5pbxztwr52xyedg66btoxc7ke0jraxd.lambda-url.eu-west-1.on.aws/triage
ACCESS_URL=https://t5pbxztwr52xyedg66btoxc7ke0jraxd.lambda-url.eu-west-1.on.aws/pg
TICKET_URL=https://v2jjdzv47leju4pommp52lxdtu0xenzc.lambda-url.eu-west-1.on.aws/
HARBOUR_PW_PLATFORM=$HARBOUR_PW_PLATFORM
HARBOUR_PW_FRESH=$HARBOUR_PW_FRESH
HARBOUR_PW_MARKET=$HARBOUR_PW_MARKET
HARBOUR_PW_PARTNER=$HARBOUR_PW_PARTNER
HARBOUR_PW_PURCHASING=$HARBOUR_PW_PURCHASING
HARBOUR_PW_CATALOGUE=$HARBOUR_PW_CATALOGUE
HARBOUR_PW_MEMBER=$HARBOUR_PW_MEMBER
TEAM_KEY_SHA256=$(cat "$ROOT/ontology/team-key.sha256" 2>/dev/null | tr -d '[:space:]')
ENV
chown root:harbour /etc/harbour/ati.env && chmod 640 /etc/harbour/ati.env
touch "$ROOT/ati/audit.jsonl" && chown harbour:harbour "$ROOT/ati/audit.jsonl"
touch "$ROOT/ati/visitor-roles.jsonl" && chown harbour:harbour "$ROOT/ati/visitor-roles.jsonl"
touch "$ROOT/ati/unplaced.jsonl" && chown harbour:harbour "$ROOT/ati/unplaced.jsonl"
touch "$ROOT/ati/assessed.json" && chown harbour:harbour "$ROOT/ati/assessed.json"
systemctl restart harbour-ati
step "ATI is up"

step "building the shop"
cat > "$ROOT/backend/apps/storefront/.env.local" <<ENV
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$SHOP_KEY
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://api.harbour.transformaitive.nl
NEXT_PUBLIC_DEFAULT_REGION=fr
NEXT_PUBLIC_BASE_URL=https://harbour.transformaitive.nl
ENV
chown harbour:harbour "$ROOT/backend/apps/storefront/.env.local"
# The build reads from the API over HTTPS, so wait for the certificate.
for i in $(seq 1 60); do curl -fs https://api.harbour.transformaitive.nl/health >/dev/null && break; sleep 5; done
curl -fs https://api.harbour.transformaitive.nl/health >/dev/null
as "cd $ROOT/backend/apps/storefront && npx next build"
systemctl restart harbour-shop
step "DONE: shop, API and ATI are running"

# The tester: after every deploy and once an hour. Promotions end with their campaign, so there is no nightly reset.
cat > /etc/systemd/system/harbour-tester.service <<UNIT
[Unit]
Description=Harbour tester
After=harbour-api.service harbour-ati.service
[Service]
Type=oneshot
User=harbour
WorkingDirectory=$ROOT/ati
EnvironmentFile=/etc/harbour/ati.env
ExecStart=/usr/bin/node tester.mjs
UNIT
cat > /etc/systemd/system/harbour-tester.timer <<UNIT
[Unit]
Description=Run the Harbour tester every hour
[Timer]
OnCalendar=hourly
RandomizedDelaySec=120
[Install]
WantedBy=timers.target
UNIT
cat > /etc/cron.d/harbour <<CRON
# New commits on main are deployed within five minutes.
*/5 * * * * root flock -n /run/harbour-update.lock bash $ROOT/deploy/update.sh --if-changed >> /var/log/harbour-deploy.log 2>&1
CRON
systemctl daemon-reload
systemctl enable --now harbour-tester.timer >/dev/null 2>&1
sleep 20
systemctl start --no-block harbour-tester.service
step "tester started"
