#!/usr/bin/env bash
# Starts the ALLORA server stack on an InstaBox machine (or any Docker host).
# Usage: ALLORA_PUBLIC_URL=https://5173-<id>.instabox.tech bash scripts/instabox-start.sh
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Port visibility. The app (web + API, which the web server proxies at /api) is all on 5173, so
# that is the one public app port; 8791 serves APK downloads and social sign-in redirects. The
# FreeLLMAPI dashboard (3001) and the dev tools MCP port (8790) stay private. Runs on every exit,
# success or failure, and retries because gh and the port forwarder can lag right after a wake.
: "${ALLORA_PUBLIC_URL:?set ALLORA_PUBLIC_URL to the public https URL of port 5173}"
for i in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
DIR="$HOME/allora-server"
mkdir -p "$DIR" && cd "$DIR"
ORIGIN="${ALLORA_PUBLIC_URL%/}"
HOST="${ORIGIN#https://}"
# This repo's own installer and Compose files (never the upstream ones it would download), so
# the stack is the one this branch defines.
for f in install-images.sh docker-compose.images.yml .env.images.example restrict-computer-egress.sh; do
  cp "$REPO/infra/compose/$f" "$f"
done
if [ ! -f .env ]; then bash install-images.sh --local --prepare-only; fi
setenv() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
# Server images built from THIS repo by .github/workflows/build-server-images.yml. Override with
# ALLORA_IMAGE / ALLORA_COMPUTER_IMAGE / ALLORA_IMAGE_TAG (e.g. a commit sha, or
# ALLORA_IMAGE=ghcr.io/elie222/rakazo/app to go back to upstream).
OWNER="$(echo "${GITHUB_REPOSITORY:-surendrarongal74-jpg/allora-agent}" | cut -d/ -f1 | tr '[:upper:]' '[:lower:]')"
APP_IMAGE="${ALLORA_IMAGE:-ghcr.io/$OWNER/allora-v2-app}"
COMPUTER_IMAGE="${ALLORA_COMPUTER_IMAGE:-ghcr.io/$OWNER/allora-v2-computer}"
IMAGE_TAG="${ALLORA_IMAGE_TAG:-latest}"
setenv RAKAZO_IMAGE "$APP_IMAGE"
setenv RAKAZO_IMAGE_TAG "$IMAGE_TAG"
setenv RAKAZO_COMPUTER_IMAGE "$COMPUTER_IMAGE"
setenv RAKAZO_COMPUTER_IMAGE_TAG "${ALLORA_COMPUTER_IMAGE_TAG:-$IMAGE_TAG}"
# Only this repo's images know the "freellmapi" media provider (images and video).
case "$APP_IMAGE" in
  *elie222*) ;;
  *) grep -q "^FREELLMAPI_MEDIA_PROVIDER=" .env || setenv FREELLMAPI_MEDIA_PROVIDER freellmapi ;;
esac
for key in FREELLMAPI_UNIFIED_KEY FREELLMAPI_ENCRYPTION_KEY; do
  grep -Eq "^$key=[^[:space:]]" .env || setenv "$key" "$(openssl rand -hex 32)"
done
# Default AI: FreeLLMAPI beside the server, so chat works with no API key. install-images.sh
# layers docker-compose.override.yml on its own; the keys above must exist first.
cp "$REPO/infra/compose/docker-compose.freellmapi.yml" docker-compose.override.yml
# The agent's build machine: the dev tools MCP server runs on the Codespace itself, where the
# toolchain from infra/devtools/install-toolchain.sh lives and preview ports can be made public.
cp "$REPO/infra/compose/docker-compose.codespace-devtools.yml" docker-compose.extra.yml
setenv BETTER_AUTH_URL "$ORIGIN"
setenv WEB_ORIGIN "$ORIGIN"
setenv API_URL "$ORIGIN"
setenv RAKAZO_HOST "$HOST"
setenv RAKAZO_ALLOWED_HOSTS "$HOST,localhost,127.0.0.1"
setenv RAKAZO_COMPUTER_MEMORY "2g"
# Continue with Google: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as Codespaces secrets.
# The Google OAuth client's redirect URI is $ORIGIN/api/auth/callback/google.
for key in GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
  if [ -n "${!key:-}" ]; then setenv "$key" "${!key}"; fi
done
# Dev tools MCP (toolchain install is opt-in here to save disk: ALLORA_DEVTOOLS=1).
if [ "${ALLORA_DEVTOOLS:-0}" = 1 ]; then
  bash "$REPO/infra/devtools/install-toolchain.sh" > /tmp/allora-toolchain.log 2>&1 || true
  bash "$REPO/infra/devtools/start.sh" || true
else
  rm -f docker-compose.extra.yml
fi
# Pull the newest images, so every restart picks up what the workflow last pushed.
compose() {
  local files=(-f docker-compose.images.yml)
  [ -f docker-compose.override.yml ] && files+=(-f docker-compose.override.yml)
  [ -f docker-compose.extra.yml ] && files+=(-f docker-compose.extra.yml)
  docker compose --env-file .env "${files[@]}" "$@"
}
if ! compose pull; then
  # A private package needs a login; the Codespace's own token can read this repo's packages.
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    echo "${GITHUB_TOKEN}" | docker login ghcr.io -u "${GITHUB_USER:-$OWNER}" --password-stdin || true
  fi
  if ! compose pull; then
    echo "Could not pull every image from GHCR; building this repo's images locally instead." >&2
    compose pull --ignore-pull-failures || true
    tag="$(grep "^RAKAZO_IMAGE_TAG=" .env | cut -d= -f2)"
    ctag="$(grep "^RAKAZO_COMPUTER_IMAGE_TAG=" .env | cut -d= -f2)"
    docker image inspect "$APP_IMAGE:$tag" >/dev/null 2>&1 ||
      docker build -t "$APP_IMAGE:$tag" --build-arg GIT_SHA="$(git -C "$REPO" rev-parse HEAD)" \
        -f "$REPO/infra/compose/Dockerfile" "$REPO"
    docker image inspect "$COMPUTER_IMAGE:$ctag" >/dev/null 2>&1 ||
      docker build -t "$COMPUTER_IMAGE:$ctag" -f "$REPO/infra/sandboxes/computer/Dockerfile" \
        "$REPO/infra/sandboxes/computer"
  fi
fi
# The computer service only pulls when missing; refresh it explicitly so a new build lands.
docker pull "$COMPUTER_IMAGE:$(grep "^RAKAZO_COMPUTER_IMAGE_TAG=" .env | cut -d= -f2)" >/dev/null 2>&1 || true
# Everything is local now: start (or recreate on new images) without pulling again.
# --wait fails when any one service is slow to report healthy; that must not stop the rest.
bash install-images.sh --local --pull-never || echo "install-images.sh reported a problem; starting every service anyway." >&2
# Start every service, whatever the step above did (a no-op for ones already running).
compose up -d --pull never --remove-orphans || compose up -d
echo "Running app image built from commit: $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$APP_IMAGE:$IMAGE_TAG" 2>/dev/null || echo unknown)"
echo "ALLORA server URL: $ORIGIN"
echo "Dev tools: connect an MCP server at http://host.docker.internal:8790/mcp (any long random token)."
