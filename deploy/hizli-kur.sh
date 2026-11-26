#!/usr/bin/env bash
# Batak Online - Linux tek satir kurulum:
#   curl -fsSL https://raw.githubusercontent.com/rhymer263-netizen/Batak/ccr-a8afd8af-hg1925/deploy/hizli-kur.sh | sudo bash
# Ek secenekler (kurulum.sh'e aynen gecer):
#   ... | sudo bash -s -- --port 80
set -euo pipefail

REPO="https://github.com/rhymer263-netizen/Batak.git"
BRANCH="ccr-a8afd8af-hg1925"
DIR="/opt/batak"

[ "$(id -u)" -eq 0 ] || { echo "Root olarak calistirin (sudo)."; exit 1; }
command -v apt-get >/dev/null 2>&1 || { echo "Bu betik Ubuntu/Debian icindir."; exit 1; }

if ! command -v git >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y git
fi

if [ -d "$DIR/.git" ]; then
  echo "==> Mevcut kurulum guncelleniyor"
  git -C "$DIR" fetch origin "$BRANCH"
  git -C "$DIR" checkout -q "$BRANCH"
  git -C "$DIR" pull --ff-only origin "$BRANCH"
else
  echo "==> Oyun indiriliyor: $DIR"
  git clone -b "$BRANCH" "$REPO" "$DIR"
fi

exec bash "$DIR/deploy/kurulum.sh" "$@"
