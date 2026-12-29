# Which Harbour this server is. bootstrap.sh and update.sh read this file.
#
# The first Harbour has no settings file and keeps the addresses it always had.
# A copy gets /etc/harbour/environment at first boot (see deploy/launch.sh), with:
#   HARBOUR_HOST   the shop's address; the API is api.<address>, the wrap is ati.<address>
#   HARBOUR_KIND   guest: a copy that people may change, and that starts again from nothing on request
if [ -f /etc/harbour/environment ]; then . /etc/harbour/environment; fi
HARBOUR_HOST="${HARBOUR_HOST:-harbour.transformaitive.nl}"
HARBOUR_KIND="${HARBOUR_KIND:-main}"
# The pages that may call the wrap from a browser.
SITE_ORIGINS="${SITE_ORIGINS:-https://transformaitive.nl,https://www.transformaitive.nl,https://transformaitive.com,https://www.transformaitive.com}"
# Writes the web server's settings. The Caddyfile is written for the first Harbour; a copy gets its own address in it,
# and not the addresses that only the first one has (Caddyfile.first).
web_addresses() {
  local to="${1:-/etc/caddy/Caddyfile}"
  sed "s/harbour\.transformaitive\.nl/$HARBOUR_HOST/g" "$ROOT/deploy/Caddyfile" > "$to"
  if [ "$HARBOUR_HOST" = harbour.transformaitive.nl ]; then cat "$ROOT/deploy/Caddyfile.first" >> "$to"; fi
}
