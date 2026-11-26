#!/usr/bin/env bash
# =====================================================================
#  Batak Online — Ubuntu / Debian VDS kurulum betiği
#
#  Proje klasöründe root olarak çalıştırın:
#    sudo bash deploy/kurulum.sh                      -> http://SUNUCU_IP:3000
#    sudo bash deploy/kurulum.sh --port 80            -> http://SUNUCU_IP  (nginx'siz)
#    sudo bash deploy/kurulum.sh --alan-adi batak.ornek.com
#    sudo bash deploy/kurulum.sh --alan-adi batak.ornek.com --ssl --eposta sen@ornek.com
#
#  Betik tekrar tekrar çalıştırılabilir (ayarları günceller, servisi yeniden başlatır).
# =====================================================================
set -euo pipefail

PORT=3000
DOMAIN=""
SSL=0
EMAIL=""
SERVICE="batak"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

yesil() { printf '\033[1;32m%s\033[0m\n' "$*"; }
sari() { printf '\033[1;33m%s\033[0m\n' "$*"; }
hata() {
  printf '\033[1;31mHATA: %s\033[0m\n' "$*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2 ;;
    --alan-adi | --domain) DOMAIN="${2:-}"; shift 2 ;;
    --ssl) SSL=1; shift ;;
    --eposta | --email) EMAIL="${2:-}"; shift 2 ;;
    -h | --help) sed -n '2,13p' "$0"; exit 0 ;;
    *) hata "Bilinmeyen seçenek: $1 (yardım için --help)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || hata "Bu betiği root olarak çalıştırın: sudo bash deploy/kurulum.sh"
[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || hata "Geçersiz port: $PORT"
if [ -n "$DOMAIN" ] && ! [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]]; then hata "Geçersiz alan adı: $DOMAIN"; fi
if [ "$SSL" -eq 1 ] && [ -z "$DOMAIN" ]; then hata "--ssl için --alan-adi gerekli"; fi
command -v apt-get >/dev/null 2>&1 || hata "Bu betik Ubuntu/Debian içindir. Diğer sistemler için README.md dosyasına bakın."
[ -f "$APP_DIR/server/index.js" ] || hata "Proje dosyaları bulunamadı: $APP_DIR"

# Alan adı kullanılıyorsa 80/443'ü nginx dinler, oyun sunucusu içeride kalır
if [ -n "$DOMAIN" ] && { [ "$PORT" = "80" ] || [ "$PORT" = "443" ]; }; then PORT=3000; fi

yesil "==> Batak Online kuruluyor: $APP_DIR"

# ------------------------------------------------------------ 1) Node.js
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  if [ "$MAJOR" -ge 18 ]; then NEED_NODE=0; fi
fi
if [ "$NEED_NODE" -eq 1 ]; then
  yesil "==> Node.js 22 LTS kuruluyor"
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
NODE_BIN="$(command -v node)"
yesil "==> Node.js $(node -v) kullanılıyor"

# ------------------------------------------------------------ 2) Bağımlılıklar
cd "$APP_DIR"
yesil "==> Bağımlılıklar kuruluyor"
if [ -f package-lock.json ]; then
  npm ci --omit=dev --no-audit --no-fund
else
  npm install --omit=dev --no-audit --no-fund
fi

# ------------------------------------------------------------ 3) Servis kullanıcısı
RUN_USER="root"
if ! id -u batak >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin batak || true
fi
if id -u batak >/dev/null 2>&1 && runuser -u batak -- test -r "$APP_DIR/server/index.js" 2>/dev/null &&
  runuser -u batak -- test -r "$APP_DIR/node_modules/socket.io/package.json" 2>/dev/null; then
  RUN_USER="batak"
else
  sari "Uyarı: 'batak' kullanıcısı $APP_DIR klasörünü okuyamıyor, servis root olarak çalışacak."
  sari "       (Öneri: projeyi /opt/batak altına klonlayın.)"
fi

# ------------------------------------------------------------ 4) systemd servisi
LISTEN_HOST="0.0.0.0"
EXTRA_ENV=""
if [ -n "$DOMAIN" ]; then
  LISTEN_HOST="127.0.0.1" # sadece nginx üzerinden erişilsin
  EXTRA_ENV="Environment=TRUST_PROXY=loopback"
fi

if [ -d /run/systemd/system ]; then
  yesil "==> systemd servisi oluşturuluyor ($SERVICE, kullanıcı: $RUN_USER)"
  cat >"/etc/systemd/system/${SERVICE}.service" <<EOF
[Unit]
Description=Batak Online oyun sunucusu
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${APP_DIR}
ExecStart=${NODE_BIN} server/index.js
Environment=NODE_ENV=production
Environment=PORT=${PORT}
Environment=HOST=${LISTEN_HOST}
${EXTRA_ENV}
Restart=always
RestartSec=3
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null 2>&1
  systemctl restart "$SERVICE"
  sleep 2
  if ! systemctl is-active --quiet "$SERVICE"; then
    journalctl -u "$SERVICE" -n 30 --no-pager || true
    hata "Servis başlatılamadı (yukarıdaki kayıtlara bakın)"
  fi
else
  sari "systemd bulunamadı. Sunucuyu elle arka planda başlatabilirsiniz:"
  echo "  cd $APP_DIR && PORT=$PORT HOST=$LISTEN_HOST nohup node server/index.js > batak.log 2>&1 &"
fi

# ------------------------------------------------------------ 5) nginx + SSL (isteğe bağlı)
if [ -n "$DOMAIN" ]; then
  yesil "==> nginx ayarlanıyor: $DOMAIN"
  apt-get install -y nginx
  cat >/etc/nginx/sites-available/batak <<EOF
# Batak Online — kurulum.sh tarafından oluşturuldu
map \$http_upgrade \$batak_connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$batak_connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
EOF
  ln -sf /etc/nginx/sites-available/batak /etc/nginx/sites-enabled/batak
  nginx -t
  systemctl enable nginx >/dev/null 2>&1 || true
  systemctl reload nginx || systemctl restart nginx

  if [ "$SSL" -eq 1 ]; then
    yesil "==> Let's Encrypt SSL sertifikası alınıyor"
    apt-get install -y certbot python3-certbot-nginx
    if [ -n "$EMAIL" ]; then
      certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect
    else
      certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect
    fi
  fi
fi

# ------------------------------------------------------------ 6) Güvenlik duvarı (ufw açıksa)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  if [ -n "$DOMAIN" ]; then
    ufw allow 'Nginx Full' >/dev/null || true
  else
    ufw allow "${PORT}/tcp" >/dev/null || true
  fi
  yesil "==> ufw güvenlik duvarında gerekli port açıldı"
fi

# ------------------------------------------------------------ 7) Özet
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
yesil "==> Kurulum tamamlandı!"
if [ -n "$DOMAIN" ]; then
  if [ "$SSL" -eq 1 ]; then echo "   Adres: https://${DOMAIN}"; else echo "   Adres: http://${DOMAIN}"; fi
elif [ "$PORT" = "80" ]; then
  echo "   Adres: http://${IP:-SUNUCU_IP}"
else
  echo "   Adres: http://${IP:-SUNUCU_IP}:${PORT}"
fi
echo "   Durum:     systemctl status ${SERVICE}"
echo "   Kayıtlar:  journalctl -u ${SERVICE} -f"
echo "   Güncelle:  sudo bash deploy/guncelle.sh"
echo
sari "Not: VDS sağlayıcınızın panelinde ayrı bir güvenlik duvarı varsa ${PORT} (veya 80/443) portunu orada da açın."
