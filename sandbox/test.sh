#!/bin/sh
# Construit l'image et la teste avec la configuration exacte du service
# `sandbox` de docker-compose.prod.yml. Nettoie derrière lui.
set -eu
cd "$(dirname "$0")/.."
export LOUIS_IMAGE=louis-local LOUIS_VERSION=test
export POSTGRES_PASSWORD=x S3_SECRET_ACCESS_KEY=x AUTH_SECRET=x ENCRYPTION_KEY=x
override=$(mktemp)
printf 'services: {sandbox: {environment: {SANDBOX_RUN_SECONDS: "8"}}}\n' > "$override"
compose() { docker compose -p louis-sandbox-test -f docker-compose.prod.yml -f "$override" "$@"; }
trap 'compose down -v >/dev/null 2>&1; rm -f "$override"' EXIT

docker build -q -t louis-local-sandbox:test sandbox
compose up -d --wait sandbox
docker run --rm --network none --user 1001:1001 \
  -v louis-sandbox-test_louis-sandbox:/run/sandbox:ro \
  -v "$PWD/sandbox/test_sandbox.py:/test.py:ro" \
  louis-local-sandbox:test python -I /test.py "$@" || { compose logs sandbox; exit 1; }
restarts=$(docker inspect -f '{{.RestartCount}}' "$(compose ps -q sandbox)")
[ "$restarts" = 0 ] || { echo "le superviseur a redémarré $restarts fois"; compose logs sandbox; exit 1; }
