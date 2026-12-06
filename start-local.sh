#!/bin/bash
# Starts the whole pilot locally: Postgres, Redis, Medusa (9000), shop (8000), ATI (9100).
cd "$(dirname "$0")"
pg_ctlcluster 16 main start 2>/dev/null; redis-server --daemonize yes >/dev/null
set -a; . ati/.env; set +a
export ATI_CORS="${ATI_CORS:-http://localhost:8000,http://localhost:8080}"
(cd backend/apps/backend && nohup npm run dev > /tmp/medusa.log 2>&1 &)
(cd backend/apps/storefront && nohup npm run dev > /tmp/store.log 2>&1 &)
pkill -f "node server.mjs"; (cd ati && nohup node server.mjs > /tmp/ati.log 2>&1 &)
