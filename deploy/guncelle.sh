#!/usr/bin/env bash
# =====================================================================
#  Batak Online — güncelleme betiği
#    sudo bash deploy/guncelle.sh
#  Son sürümü çeker, bağımlılıkları kurar ve servisi yeniden başlatır.
#  Not: Yeniden başlatma, devam eden oyunları sonlandırır.
# =====================================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE="batak"
cd "$APP_DIR"

if [ -d .git ]; then
  echo "==> Son sürüm çekiliyor"
  git pull --ff-only
fi

echo "==> Bağımlılıklar kuruluyor"
if [ -f package-lock.json ]; then
  npm ci --omit=dev --no-audit --no-fund
else
  npm install --omit=dev --no-audit --no-fund
fi

if [ -d /run/systemd/system ] && [ -f "/etc/systemd/system/${SERVICE}.service" ]; then
  systemctl restart "$SERVICE"
  sleep 2
  systemctl is-active --quiet "$SERVICE" && echo "==> Güncellendi, servis çalışıyor." || {
    journalctl -u "$SERVICE" -n 30 --no-pager
    exit 1
  }
elif command -v pm2 >/dev/null 2>&1 && pm2 describe batak >/dev/null 2>&1; then
  pm2 restart batak
  echo "==> Güncellendi (pm2)."
else
  echo "==> Güncellendi. Sunucuyu yeniden başlatmayı unutmayın."
fi
