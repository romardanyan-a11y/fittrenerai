#!/usr/bin/env bash
# FitTrenerAI — bootstrap свежего VPS (Ubuntu 22.04/24.04). Запускать от root:
#   bash <(curl -fsSL https://raw.githubusercontent.com/romardanyan-a11y/fittrenerai/main/app/deploy/bootstrap.sh)
# (репозиторий приватный — файл проще скопировать на сервер вручную, см. DEPLOY_VPS.md)
set -euo pipefail

echo "==> Пакеты"
apt-get update -y
apt-get install -y ca-certificates curl git openssl

echo "==> Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

echo "==> Deploy-ключ для GitHub"
if [ ! -f ~/.ssh/id_ed25519 ]; then
  ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 -C "fittrenerai-vps"
fi
ssh-keyscan github.com >> ~/.ssh/known_hosts 2>/dev/null || true
echo ""
echo "================================================================"
echo "Добавь этот ключ в GitHub: репозиторий fittrenerai →"
echo "Settings → Deploy keys → Add deploy key (галку write НЕ ставить):"
echo "================================================================"
cat ~/.ssh/id_ed25519.pub
echo "================================================================"
read -r -p "Добавил ключ? Нажми Enter... "

echo "==> Код"
if [ ! -d /opt/fittrenerai ]; then
  git clone git@github.com:romardanyan-a11y/fittrenerai.git /opt/fittrenerai
else
  git -C /opt/fittrenerai pull
fi

cd /opt/fittrenerai/app
if [ ! -f .env ]; then
  cp .env.prod.example .env
  # сразу генерируем секреты, чтобы руками вписать осталось только DOMAIN и токен бота
  sed -i "s|^POSTGRES_PASSWORD=$|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^INVITE_SECRET=$|INVITE_SECRET=$(openssl rand -hex 32)|" .env
  echo ""
  echo "==> Заполни app/.env (DOMAIN и TELEGRAM_BOT_TOKEN):  nano /opt/fittrenerai/app/.env"
  echo "==> Затем запусти:"
  echo "    cd /opt/fittrenerai/app && docker compose -f docker-compose.prod.yml up -d --build"
else
  echo "==> .env уже есть — обновляю и перезапускаю"
  docker compose -f docker-compose.prod.yml up -d --build
fi
