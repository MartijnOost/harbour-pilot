#!/bin/sh
# First-boot script for a copy of Harbour (Ubuntu 24.04, 4 GB). Give it to the new server as its launch script.
#
# Fill in the copy's own address below. Three addresses must point at the server before the shop is built,
# about eight minutes after it starts: <address>, api.<address> and ati.<address>.
# After that, follow https://<address>/_status.txt. The whole first start takes about twelve minutes.
#
# The server runs a launch script with sh, so this part only writes the real script and starts it with bash.
# It tries up to three times: a first boot can lose a download or find the package manager busy.
cat > /root/harbour-launch.sh <<'LAUNCH'
#!/bin/bash
set -euo pipefail
HARBOUR_HOST="guest.harbour.transformaitive.nl"
HARBOUR_KIND="guest"

export DEBIAN_FRONTEND=noninteractive
mkdir -p /etc/harbour
printf 'HARBOUR_HOST=%s\nHARBOUR_KIND=%s\n' "$HARBOUR_HOST" "$HARBOUR_KIND" > /etc/harbour/environment
apt-get -o DPkg::Lock::Timeout=300 update -y
apt-get -o DPkg::Lock::Timeout=300 install -y git
[ -d /opt/harbour/.git ] || { rm -rf /opt/harbour; git clone https://github.com/MartijnOost/harbour-pilot /opt/harbour; }
bash /opt/harbour/deploy/bootstrap.sh
LAUNCH
n=0
until bash /root/harbour-launch.sh >> /var/log/harbour-launch.log 2>&1; do
  n=$((n+1)); if [ "$n" -ge 3 ]; then break; fi; sleep 60
done
