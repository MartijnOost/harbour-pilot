#!/bin/bash
# Runs on the server on Google, as root, at every start of that server. The first time it installs and fills Traccar;
# after that it only makes sure that everything runs. Nothing it made before is made again or overwritten.
set -euo pipefail
IMAGE=traccar/traccar:6.18.1-ubuntu
HOME_=/opt/traccar-example
from_google() { curl -fsS -H "Metadata-Flavor: Google" "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1"; }

mkdir -p "$HOME_/data"
from_google fleet > "$HOME_/fleet.py.new" && mv "$HOME_/fleet.py.new" "$HOME_/fleet.py"
from_google config > "$HOME_/traccar.xml.new" && mv "$HOME_/traccar.xml.new" "$HOME_/traccar.xml"

if ! command -v docker >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -yq docker.io
fi

# Port 8082 is the screen and the API; Google's firewall lets in only its own sign-in tunnel. Port 5055, where vehicles
# report, is open on this machine only.
if ! docker inspect traccar >/dev/null 2>&1; then
  docker run -d --name traccar --restart always --memory 1400m \
    --log-opt max-size=10m --log-opt max-file=2 \
    -v "$HOME_/data:/opt/traccar/data" -v "$HOME_/traccar.xml:/opt/traccar/conf/traccar.xml:ro" \
    -p 8082:8082 -p 127.0.0.1:5055:5055 \
    "$IMAGE" -Xmx700m -jar tracker-server.jar conf/traccar.xml
fi
docker start traccar >/dev/null
for _ in $(seq 120); do curl -fs http://127.0.0.1:8082/api/server >/dev/null && break; sleep 1; done

python3 "$HOME_/fleet.py" setup

cat > /etc/systemd/system/traccar-drive.service <<UNIT
[Unit]
Description=Drives the made-up vehicles of the Traccar example
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 $HOME_/fleet.py drive
UNIT
cat > /etc/systemd/system/traccar-drive.timer <<UNIT
[Unit]
Description=Every minute
[Timer]
OnCalendar=minutely
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now traccar-drive.timer
echo "Traccar example is ready."
