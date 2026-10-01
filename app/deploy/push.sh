#!/usr/bin/env bash
# Setly — выложить текущий main на свой сервер и перезапустить. Запускать с компьютера,
# где есть доступ к серверу по ключу:
#   deploy/push.sh root@IP            — собрать и перезапустить всё
#   deploy/push.sh root@IP --no-build — только скопировать код
# Без GitHub на сервере: код уходит архивом git archive (ключи к репозиторию не нужны),
# .env и копии базы на сервере не трогаются.
set -euo pipefail
HOST="${1:?укажи сервер: deploy/push.sh root@IP}"
cd "$(git rev-parse --show-toplevel)"
SHA=$(git rev-parse HEAD)
if [ -n "$(git status --porcelain -- app)" ]; then
  echo "В app/ есть незакоммиченные изменения — выкладываю только закоммиченное ($SHA)." >&2
fi

echo "==> Код ${SHA:0:7} → $HOST:/opt/setly/app"
git archive --format=tar "$SHA" app | ssh "$HOST" '
  set -e
  rm -rf /opt/setly/incoming && mkdir -p /opt/setly/incoming
  tar -x -C /opt/setly/incoming
  rsync -a --delete --exclude=.env --exclude=backups /opt/setly/incoming/app/ /opt/setly/app/
  rm -rf /opt/setly/incoming'

[ "${2:-}" = "--no-build" ] && exit 0

echo "==> Сборка и перезапуск"
ssh "$HOST" "
  set -e
  cd /opt/setly/app
  test -f .env || { echo 'Нет /opt/setly/app/.env — сначала deploy/secrets.sh'; exit 1; }
  GIT_COMMIT=$SHA docker compose -f docker-compose.prod.yml up -d --build --remove-orphans
  docker image prune -f >/dev/null
  docker compose -f docker-compose.prod.yml ps --format 'table {{.Service}}\t{{.Status}}'"

DOMAIN=$(ssh "$HOST" "grep -E '^DOMAIN=' /opt/setly/app/.env | cut -d= -f2")
echo "==> Проверка https://$DOMAIN/api/health"
for i in $(seq 1 30); do
  v=$(curl -s --max-time 5 "https://$DOMAIN/api/health" | grep -oE '"version":"[^"]*"' || true)
  if [ -n "$v" ]; then echo "    $v"; break; fi
  sleep 4
done
[ -n "${v:-}" ] || { echo "Сервер не ответил за 2 минуты: ssh $HOST 'cd /opt/setly/app && docker compose -f docker-compose.prod.yml logs --tail=80 api web'"; exit 1; }
