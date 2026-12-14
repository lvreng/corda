#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ELECTRON_BIN="${APP_DIR}/node_modules/.bin/electron"

# Manage standalone decoupled cordad daemon
if [ "${1:-}" = "--daemon-start" ]; then
  exec node "${APP_DIR}/server/daemon.mjs" start
fi
if [ "${1:-}" = "--daemon-stop" ]; then
  exec node "${APP_DIR}/server/daemon.mjs" stop
fi
if [ "${1:-}" = "--daemon-status" ]; then
  exec node "${APP_DIR}/server/daemon.mjs" status
fi

# Cleanly stop any running Corda desktop AND standalone cordad daemon instance
if [ "${1:-}" = "--quit" ] || [ "${1:-}" = "--stop" ]; then
  node "${APP_DIR}/server/daemon.mjs" stop >/dev/null 2>&1 || true
  PIDS="$(ps -eo pid,args | grep -E "${APP_DIR}/node_modules/electron|${APP_DIR}/node_modules/\.bin/electron|${APP_DIR}/server/(index|daemon)\.mjs" | grep -v grep | awk '{print $1}' || true)"
  if [ -n "${PIDS}" ]; then
    kill -TERM ${PIDS} 2>/dev/null || true
    sleep 1
    STILL="$(ps -eo pid,args | grep -E "${APP_DIR}/node_modules/electron|${APP_DIR}/node_modules/\.bin/electron|${APP_DIR}/server/(index|daemon)\.mjs" | grep -v grep | awk '{print $1}' || true)"
    if [ -n "${STILL}" ]; then
      kill -KILL ${STILL} 2>/dev/null || true
    fi
    echo "Corda（界面壳 + 后台守护引擎 cordad）已彻底关闭。"
  else
    echo "当前没有正在运行的 Corda 进程。"
  fi
  exit 0
fi

# Prefer the mature frameless Electron desktop application (zero OS top black bar)
if [ -x "${ELECTRON_BIN}" ]; then
  cd "${APP_DIR}"
  exec "${ELECTRON_BIN}" "${APP_DIR}" --class="Corda" "$@" >/dev/null 2>&1 &
  exit 0
fi

# Fallback if electron is unavailable: start decoupled cordad and open browser
PORT="${PRISMCLAW_PORT:-4319}"
HOST="${PRISMCLAW_HOST:-127.0.0.1}"
URL="http://${HOST}:${PORT}"
node "${APP_DIR}/server/daemon.mjs" start >/dev/null 2>&1 || true
exec xdg-open "${URL}" >/dev/null 2>&1 &
