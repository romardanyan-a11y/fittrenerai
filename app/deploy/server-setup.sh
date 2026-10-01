#!/usr/bin/env bash
# Setly — подготовка свежего VPS (Ubuntu 22.04/24.04), один раз, от root:
#   ssh root@IP 'bash -s' < deploy/server-setup.sh
# Ставит Docker (с зеркалами Docker Hub на случай блокировок), включает файрвол (22, 80,
# 443), подкачку (сборка образов на 2 ГБ памяти без неё падает) и автообновления
# безопасности. Код и секреты кладут deploy/push.sh и deploy/secrets.sh.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

echo "==> Пакеты"
apt-get update -y
apt-get install -y ca-certificates curl rsync ufw unattended-upgrades openssl

echo "==> Docker"
if ! command -v docker >/dev/null 2>&1; then
  # официальный скрипт; если download.docker.com недоступен — пакет Ubuntu
  curl -fsSL --max-time 60 https://get.docker.com | sh || apt-get install -y docker.io docker-compose-v2
fi
mkdir -p /etc/docker
# Docker Hub из РФ уже закрывался (май 2024): сначала зеркало Timeweb, потом Google, потом сам Hub
cat > /etc/docker/daemon.json <<'JSON'
{
  "registry-mirrors": ["https://dockerhub.timeweb.cloud", "https://mirror.gcr.io"],
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" }
}
JSON
systemctl enable docker
systemctl restart docker
docker compose version

echo "==> Подкачка 2 ГБ"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Файрвол: SSH, HTTP, HTTPS (и HTTP/3)"
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "==> Автообновления безопасности"
dpkg-reconfigure -f noninteractive unattended-upgrades || true

mkdir -p /opt/setly/app /opt/setly/backups
chmod 700 /opt/setly
echo ""
echo "Готово: Docker $(docker --version | cut -d' ' -f3 | tr -d ,), папка /opt/setly."
echo "Дальше: deploy/secrets.sh (секреты) и deploy/push.sh (код и запуск)."
