#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8765}"
PYTHON_BIN="$APP_DIR/.venv/bin/python"
SERVER_URL="http://127.0.0.1:${PORT}"

if [ ! -x "$PYTHON_BIN" ]; then
  echo "Hata: Python sanal ortamı (.venv) bulunamadı: $PYTHON_BIN"
  read -r -p "Kapatmak için Enter'a bas..." _
  exit 1
fi

is_running() {
  curl -sf "${SERVER_URL}/api/state" >/dev/null 2>&1
}

if ! is_running; then
  echo "Rusça Edinim (Aida) sunucusu başlatılıyor..."
  nohup "$PYTHON_BIN" "$APP_DIR/app/server.py" > "$APP_DIR/state/server.log" 2>&1 &
  for _ in $(seq 1 20); do
    if is_running; then
      break
    fi
    sleep 0.25
  done
fi

if ! is_running; then
  echo "Hata: Sunucu başlatılamadı. Log: $APP_DIR/state/server.log"
  tail -n 20 "$APP_DIR/state/server.log" || true
  read -r -p "Kapatmak için Enter'a bas..." _
  exit 1
fi

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
echo ""
echo "Rusça Edinim (Aida) hazır!"
echo "  Bilgisayar: http://localhost:${PORT}"
if [ -n "$LAN_IP" ]; then
  echo "  Telefon (aynı Wi-Fi): http://${LAN_IP}:${PORT}"
fi
echo ""

open "http://localhost:${PORT}"
