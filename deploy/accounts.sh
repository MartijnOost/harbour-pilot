# Who owns and runs what on the server. bootstrap.sh and update.sh read this file.
#
#   root          the code of this repository, and every settings file in /etc/harbour
#   harbour       the shop's API: its code under backend/, its database, and backend.env to migrate and build with
#   harbour-web   the shop front, which needs no password at all
#   harbour-ati   the AI layer and the QA agent: they write their own files in ati/, and nothing else
#
# So a part that is broken into gives access to that part, and not to the others or to the whole server.
# Everything here may run again: it changes only what is not as it should be.
SETTINGS=/etc/harbour
UNITS=/etc/systemd/system
MOVED=/var/lib/harbour/own-accounts-ok
# What root writes is not for others to change.
umask 022

make_accounts() {
  local a
  for a in harbour harbour-web harbour-ati; do
    id "$a" >/dev/null 2>&1 || useradd --system --user-group --create-home --shell /usr/sbin/nologin "$a"
  done
  # The AI layer reads the history of the code with git, and git reads somebody else's folder only when told so.
  for a in "$ROOT" "$ROOT/backend"; do
    git config --system --get-all safe.directory 2>/dev/null | grep -qxF "$a" || git config --system --add safe.directory "$a"
  done
}

# The code belongs to root: root runs update.sh from it every minute. In ati/ the AI layer may add files of its own;
# the sticky bit keeps it from replacing or removing a file that is not its own.
own_code() {
  chown root:root "$ROOT" && chmod go-w "$ROOT"
  find "$ROOT" -mindepth 1 -maxdepth 1 ! -name backend ! -name ati -exec chown -Rh root:root {} + -exec chmod -R go-w {} +
  chown root:harbour-ati "$ROOT/ati" && chmod 1775 "$ROOT/ati"
  find "$ROOT/ati" -mindepth 1 -type d -exec chown -h root:root {} + -exec chmod go-w {} +
  git -C "$ROOT" ls-files -z -- ati | (cd "$ROOT" && xargs -0 -r sh -c 'chown -h root:root "$@" && chmod go-w "$@"' _)
  # What is not in the repository was written by the AI layer, and is for its eyes only: names, requests, sign-ins.
  git -C "$ROOT" ls-files -z --others -- ati | (cd "$ROOT" && xargs -0 -r chown -h harbour-ati:harbour-ati)
  (cd "$ROOT" && sudo -u harbour-ati find "$ROOT/ati" -maxdepth 1 -type f -user harbour-ati -exec chmod go-rwx {} +)
}

own_settings() {
  local f
  for f in secrets.env ati.env shop.env; do
    if [ -f "$SETTINGS/$f" ]; then chown root:root "$SETTINGS/$f" && chmod 600 "$SETTINGS/$f"; fi
  done
  if [ -f "$SETTINGS/backend.env" ]; then chown root:harbour "$SETTINGS/backend.env" && chmod 640 "$SETTINGS/backend.env"; fi
}

# The database account owns its own database and is no administrator of the database server.
own_database() { sudo -u postgres psql -qc "ALTER ROLE harbour NOSUPERUSER" >/dev/null; }

# Redis holds the shop's sessions, so it asks for a password that only the API has. It is set while Redis runs, so
# what is connected stays connected, and kept in its settings for the next start.
own_redis() {
  local conf=/etc/redis/redis.conf pw
  grep -q "^REDIS_PASSWORD=" "$SETTINGS/secrets.env" || echo "REDIS_PASSWORD=$(openssl rand -hex 24)" >> "$SETTINGS/secrets.env"
  pw="$(sed -n 's/^REDIS_PASSWORD=//p' "$SETTINGS/secrets.env")"
  if ! grep -qxF "requirepass $pw" "$conf"; then
    sed -i '/^requirepass /d' "$conf" && echo "requirepass $pw" >> "$conf"
    printf 'CONFIG SET requirepass %s\n' "$pw" | redis-cli | grep -qx OK
  fi
  sed -i "s#^REDIS_URL=.*#REDIS_URL=redis://:$pw@localhost:6379#" "$SETTINGS/backend.env"
}

unit() { # name, account, working dir, command, settings file, then lines of its own
  local file="$UNITS/$1.service" own="${6:-Restart=always
RestartSec=5}"
  cat > "$file.new" <<UNIT
[Unit]
Description=$1
After=network.target postgresql.service redis-server.service
[Service]
User=$2
WorkingDirectory=$3
EnvironmentFile=$5
ExecStart=$4
$own
# No more rights than it starts with, the system's own folders read-only, and no settings files to read.
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=full
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
ProtectProc=invisible
InaccessiblePaths=$SETTINGS
[Install]
WantedBy=multi-user.target
UNIT
  mv "$file.new" "$file"
}
write_units() {
  unit harbour-api harbour "$ROOT/backend/apps/backend/.medusa/server" "/usr/bin/npx medusa start" "$SETTINGS/backend.env"
  unit harbour-shop harbour-web "$ROOT/backend/apps/storefront" "/usr/bin/npx next start -p 8000" "$SETTINGS/shop.env"
  unit harbour-ati harbour-ati "$ROOT/ati" "/usr/bin/node server.mjs" "$SETTINGS/ati.env" "Restart=always
RestartSec=5
UMask=0077"
  # The QA agent runs once and stops; its timer starts it.
  unit harbour-tester harbour-ati "$ROOT/ati" "/usr/bin/node tester.mjs" "$SETTINGS/ati.env" "Type=oneshot
UMask=0077"
  sed -i '/^\[Install\]$/,$d' "$UNITS/harbour-tester.service"
  systemctl daemon-reload
}

# A server from before these accounts (27 December 2026) goes over in one go. The AI layer stands still for the few
# seconds in which its files change hands, so nothing it writes is lost. Cut off halfway, it starts again.
separate() {
  local moving=no
  if [ ! -f "$MOVED" ]; then moving=yes; fi
  make_accounts
  if [ "$moving" = yes ]; then systemctl stop harbour-tester.timer harbour-tester.service harbour-ati 2>/dev/null || true; fi
  own_code; own_settings; write_units
  if [ "$moving" = yes ] && [ -s "$SETTINGS/ati.env" ]; then systemctl start harbour-ati; systemctl start harbour-tester.timer 2>/dev/null || true; fi
  mkdir -p "$(dirname "$MOVED")" && touch "$MOVED"
}
