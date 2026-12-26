#!/bin/bash
# Traccar with a made-up company, on one small server on Google Cloud in Belgium. Run it in Google's Cloud Shell.
#
#   bash google.sh start       makes the server (about $19 a month, list price; run it again and nothing is made twice)
#   bash google.sh ready       says whether the server has finished installing
#   bash google.sh open        opens the way to the screen, for you only: then choose Web Preview, port 8080
#   bash google.sh logins      shows the logins in this window only
#   bash google.sh remove      takes everything away, so nothing costs money any more
#
# The server has no open door to the internet: only somebody signed in to this Google project gets to it.
set -euo pipefail
cd "$(dirname "$0")"
NAME=traccar-example ZONE=europe-west1-b REGION=europe-west1
PROJECT=$(gcloud config get-value project 2>/dev/null)
if [ -z "$PROJECT" ] || [ "$PROJECT" = "(unset)" ]; then echo "Choose a project first, at the top of the Google Cloud page, and open Cloud Shell again."; exit 1; fi
is_there() { gcloud compute "$@" >/dev/null 2>&1; }

case "${1:-}" in
start)
  gcloud services enable compute.googleapis.com iap.googleapis.com
  is_there networks describe $NAME || gcloud compute networks create $NAME --subnet-mode=custom
  is_there networks subnets describe $NAME --region=$REGION || gcloud compute networks subnets create $NAME --network=$NAME --region=$REGION --range=10.10.0.0/24
  # 35.235.240.0/20 is Google's own sign-in tunnel. Nothing else gets in.
  is_there firewall-rules describe $NAME-tunnel || gcloud compute firewall-rules create $NAME-tunnel --network=$NAME --direction=INGRESS --action=allow --rules=tcp:22,tcp:8082 --source-ranges=35.235.240.0/20
  is_there instances describe $NAME --zone=$ZONE || gcloud compute instances create $NAME --zone=$ZONE --machine-type=e2-small \
    --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud --boot-disk-size=20GB --boot-disk-type=pd-balanced \
    --subnet=$NAME --no-service-account --no-scopes --shielded-secure-boot \
    --metadata-from-file=startup-script=server.sh,fleet=fleet.py,config=traccar.xml
  echo; echo "The server is made. It installs itself now; that takes some minutes. Look with: bash google.sh ready"
  ;;
ready)
  if gcloud compute instances get-serial-port-output $NAME --zone=$ZONE 2>/dev/null | grep -q "Traccar example is ready."; then
    echo "Ready. Now: bash google.sh open"
  else
    echo "Not ready yet, or it stopped on something. The last lines it wrote:"
    gcloud compute instances get-serial-port-output $NAME --zone=$ZONE 2>/dev/null | grep startup-script | tail -5 || true
  fi
  ;;
open)
  echo "Leave this running. Choose Web Preview at the top right of Cloud Shell, then 'Preview on port 8080'. Ctrl+C closes it."
  gcloud compute start-iap-tunnel $NAME 8082 --local-host-port=localhost:8080 --zone=$ZONE
  ;;
logins)
  gcloud compute ssh $NAME --zone=$ZONE --tunnel-through-iap --command="sudo cat /etc/traccar-example/logins.json"
  ;;
remove)
  read -rp "This removes the server and everything on it, in project $PROJECT. Type yes: " yes
  [ "$yes" = yes ] || { echo "Nothing was removed."; exit 0; }
  if is_there instances describe $NAME --zone=$ZONE; then gcloud compute instances delete $NAME --zone=$ZONE --quiet; fi
  if is_there firewall-rules describe $NAME-tunnel; then gcloud compute firewall-rules delete $NAME-tunnel --quiet; fi
  if is_there networks subnets describe $NAME --region=$REGION; then gcloud compute networks subnets delete $NAME --region=$REGION --quiet; fi
  if is_there networks describe $NAME; then gcloud compute networks delete $NAME --quiet; fi
  echo "Removed."
  ;;
*) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
