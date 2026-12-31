#!/usr/bin/env bash
# Builds the image, starts it with docker-compose.yml like a new installation, and checks it. It stays behind as "image-check".
set -euo pipefail

if [ "${CI:-}" != true ]; then
  echo "Only for the automatic checks: container and volume have the same names as a real installation on this computer." >&2
  exit 1
fi

export IMAGE_TAG=check
version="$(jq --raw-output .version package.json)"

# --provenance=false: one plain image, so that the two architectures can be put together later
docker build --pull --provenance=false --tag image-check \
  --label "org.opencontainers.image.version=$version" --label "org.opencontainers.image.revision=${GITHUB_SHA:-}" .
docker tag image-check "$(docker compose config --images)"

trap 'docker compose logs' ERR
docker compose up --detach --pull never --wait --wait-timeout 120 # until the HEALTHCHECK of the image reports "healthy"
container="$(docker compose ps --quiet)"

echo "Reachable from outside, in the right version"
curl --fail --silent --show-error http://127.0.0.1:5195/api/health | jq --exit-status --arg v "$version" '.ok and .version == $v'

echo "Does not run as root"
[ "$(docker exec "$container" stat -c %u /proc/1)" -ne 0 ]

echo "Shows the setup code in the log"
[ "$(docker compose logs --no-color | grep -cE 'Setup code: ([A-Z2-9]{4}-){2}[A-Z2-9]{4}')" -eq 1 ]

echo "Stops cleanly"
docker compose stop
[ "$(docker inspect --format '{{.State.ExitCode}}' "$container")" -eq 0 ]
