#!/bin/bash
# First boot of the Harbour pilot server (Ubuntu 24.04). Run once, as root.
# Installs everything, generates secrets on the server, then hands over to update.sh.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
ROOT=/opt/harbour
. "$ROOT/deploy/names.sh"
STATUS=/var/www/harbour-status/status.txt
mkdir -p /var/www/harbour-status /etc/harbour
step() { echo "$(date -u +%H:%M:%S) $1" >> "$STATUS"; }
trap 'step "FAILED during bootstrap (line $LINENO)"' ERR
: > "$STATUS"; step "bootstrap started"

# Swap, so builds have room.
if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo "/swapfile none swap sw 0 0" >> /etc/fstab; fi

step "installing packages"
apt-get update -y
apt-get install -y curl ca-certificates gnupg jq postgresql redis-server caddy cron
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs

id harbour >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash harbour
chown -R harbour:harbour "$ROOT"

# Secrets are made here and stay here.
if [ ! -f /etc/harbour/secrets.env ]; then
  rnd() { openssl rand -hex "$1"; }
  cat > /etc/harbour/secrets.env <<SECRETS
PG_PASSWORD=$(rnd 16)
JWT_SECRET=$(rnd 32)
COOKIE_SECRET=$(rnd 32)
AUTH_MFA_ENCRYPTION_KEY=$(rnd 32)
HARBOUR_PW_PLATFORM=$(rnd 16)
HARBOUR_PW_FRESH=$(rnd 16)
HARBOUR_PW_MARKET=$(rnd 16)
HARBOUR_PW_PARTNER=$(rnd 16)
HARBOUR_PW_PURCHASING=$(rnd 16)
HARBOUR_PW_CATALOGUE=$(rnd 16)
HARBOUR_PW_ORDERS=$(rnd 16)
HARBOUR_PW_ACCOUNTS=$(rnd 16)
SECRETS
  chown root:harbour /etc/harbour/secrets.env && chmod 640 /etc/harbour/secrets.env
fi
. /etc/harbour/secrets.env

step "setting up the database"
systemctl enable --now postgresql redis-server
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='harbour'" | grep -q 1 || sudo -u postgres psql -c "CREATE ROLE harbour LOGIN SUPERUSER PASSWORD '$PG_PASSWORD'" >/dev/null
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='harbour'" | grep -q 1 || sudo -u postgres createdb -O harbour harbour

cat > /etc/harbour/backend.env <<ENV
NODE_ENV=production
DISABLE_MEDUSA_ADMIN=false
DATABASE_URL=postgres://harbour:$PG_PASSWORD@localhost:5432/harbour
REDIS_URL=redis://localhost:6379
STORE_CORS=https://$HARBOUR_HOST
ADMIN_CORS=https://$HARBOUR_HOST,https://api.$HARBOUR_HOST
AUTH_CORS=https://$HARBOUR_HOST,https://api.$HARBOUR_HOST
JWT_SECRET=$JWT_SECRET
COOKIE_SECRET=$COOKIE_SECRET
AUTH_MFA_ENCRYPTION_KEY=$AUTH_MFA_ENCRYPTION_KEY
HARBOUR_PW_PLATFORM=$HARBOUR_PW_PLATFORM
HARBOUR_PW_FRESH=$HARBOUR_PW_FRESH
HARBOUR_PW_MARKET=$HARBOUR_PW_MARKET
HARBOUR_PW_PARTNER=$HARBOUR_PW_PARTNER
HARBOUR_PW_PURCHASING=$HARBOUR_PW_PURCHASING
HARBOUR_PW_CATALOGUE=$HARBOUR_PW_CATALOGUE
HARBOUR_PW_ORDERS=$HARBOUR_PW_ORDERS
HARBOUR_PW_ACCOUNTS=$HARBOUR_PW_ACCOUNTS
ENV
chown root:harbour /etc/harbour/backend.env && chmod 640 /etc/harbour/backend.env

# The shop talks to the API by its public name; keep that traffic on the server.
grep -q "api.$HARBOUR_HOST" /etc/hosts || echo "127.0.0.1 api.$HARBOUR_HOST" >> /etc/hosts

unit() { # name, working dir, command, env file
  cat > "/etc/systemd/system/$1.service" <<UNIT
[Unit]
Description=$1
After=network.target postgresql.service redis-server.service
[Service]
User=harbour
WorkingDirectory=$2
EnvironmentFile=$4
ExecStart=$3
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
}
unit harbour-api "$ROOT/backend/apps/backend/.medusa/server" "/usr/bin/npx medusa start" /etc/harbour/backend.env
unit harbour-shop "$ROOT/backend/apps/storefront" "/usr/bin/npx next start -p 8000" /etc/harbour/shop.env
unit harbour-ati "$ROOT/ati" "/usr/bin/node server.mjs" /etc/harbour/ati.env
echo "NODE_ENV=production" > /etc/harbour/shop.env
touch /etc/harbour/ati.env
systemctl daemon-reload
systemctl enable harbour-api harbour-shop harbour-ati >/dev/null

step "starting the web server"
# The Caddyfile is written for the first Harbour; a copy gets its own address in it.
sed "s/harbour\.transformaitive\.nl/$HARBOUR_HOST/g" "$ROOT/deploy/Caddyfile" > /etc/caddy/Caddyfile
systemctl enable caddy >/dev/null && systemctl restart caddy

cat > /etc/cron.d/harbour <<CRON
# New commits on main are picked up within a minute. A change to the AI layer alone is live right after;
# a change that rebuilds the shop takes a few minutes more.
* * * * * root flock -n /run/harbour-update.lock bash $ROOT/deploy/update.sh --if-changed >> /var/log/harbour-deploy.log 2>&1
CRON

# A new server is already empty: the first deploy must not start it again from nothing.
cp "$ROOT/deploy/guest-reset.txt" /etc/harbour/reset.done

step "bootstrap done, deploying"
flock /run/harbour-update.lock bash "$ROOT/deploy/update.sh"
