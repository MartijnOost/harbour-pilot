#!/bin/bash
# First-boot script for a copy of Harbour (Ubuntu 24.04, 4 GB). Give it to the new server as its launch script.
#
# Fill in the copy's own address below. Three addresses must point at the server before the shop is built,
# about eight minutes after it starts: <address>, api.<address> and ati.<address>.
# After that, follow https://<address>/_status.txt. The whole first start takes about twelve minutes.
set -euo pipefail
HARBOUR_HOST="guest.harbour.transformaitive.nl"
HARBOUR_KIND="guest"

export DEBIAN_FRONTEND=noninteractive
apt-get update -y && apt-get install -y git
mkdir -p /etc/harbour
printf 'HARBOUR_HOST=%s\nHARBOUR_KIND=%s\n' "$HARBOUR_HOST" "$HARBOUR_KIND" > /etc/harbour/environment
[ -d /opt/harbour/.git ] || git clone https://github.com/MartijnOost/harbour-pilot /opt/harbour
bash /opt/harbour/deploy/bootstrap.sh
