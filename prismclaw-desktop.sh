#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ELECTRON_BIN="${APP_DIR}/node_modules/.bin/electron"

# Prefer the mature frameless Electron desktop application (zero OS top black bar)
if [ -x "${ELECTRON_BIN}" ]; then
  cd "${APP_DIR}"
  exec "${ELECTRON_BIN}" "${APP_DIR}" --class="Corda" "$@" >/dev/null 2>&1 &
  exit 0
fi

# Fallback if electron is unavailable
PORT="${PRISMCLAW_PORT:-4319}"
HOST="${PRISMCLAW_HOST:-127.0.0.1}"
URL="http://${HOST}:${PORT}"
mkdir -p "${APP_DIR}/data"
if ! curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  nohup node "${APP_DIR}/server/index.mjs" >"${APP_DIR}/data/prismclaw-server.log" 2>&1 &
  for _ in $(seq 1 40); do
    curl -sf "${URL}/api/health" >/dev/null 2>&1 && break
    sleep 0.15
  done
fi
exec xdg-open "${URL}" >/dev/null 2>&1 &
