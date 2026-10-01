#!/usr/bin/env bash
# Setly — перенос данных из Neon в свою базу. На сервере, от root, ОДИН раз при переезде:
#   ssh root@IP 'bash /opt/setly/app/deploy/migrate-from-neon.sh'
# Порядок (deploy/README.md): образы уже собраны, api ещё НЕ запущен — иначе он займёт
# вебхуки ботов раньше, чем приедут данные. Адрес Neon — из /opt/setly/neon.url
# (deploy/secrets.sh); после удачного переноса файл удаляется. Neon не меняется: только чтение.
set -euo pipefail
ROOT="${SETLY_ROOT:-/opt/setly}"
cd "$ROOT/app"
NEON_FILE="$ROOT/neon.url"
DC="docker compose -f docker-compose.prod.yml"
[ -f "$NEON_FILE" ] || { echo "Нет $NEON_FILE — сначала deploy/secrets.sh (вопрос про DATABASE_URL с Render)"; exit 1; }
NEON_URL=$(cat "$NEON_FILE")
# для pg_dump — прямой адрес, а не пул соединений (-pooler), и без параметров Prisma
# (pgbouncer=, connection_limit= libpq не понимает): оставляем только sslmode
NEON_URL="${NEON_URL/-pooler./.}"
mode=$(printf '%s' "$NEON_URL" | grep -oE 'sslmode=[a-z-]+' || echo 'sslmode=require')
NEON_URL="${NEON_URL%%\?*}?$mode"
PG="docker run --rm -i postgres:17-alpine"

echo "==> Версия базы в Neon"
ver=$($PG psql "$NEON_URL" -tAc 'show server_version_num')
echo "    $ver"
[ "${ver:0:2}" -le 17 ] || { echo "Neon новее 17 — поднимите образ db в docker-compose.prod.yml до этой версии"; exit 1; }

echo "==> Своя база (api не трогаем)"
$DC stop api >/dev/null 2>&1 || true
$DC up -d db
for i in $(seq 1 30); do $DC exec -T db pg_isready -U fit -d fittrenerai >/dev/null 2>&1 && break; sleep 2; done

DUMP="$ROOT/backups/neon-$(date -u +%Y-%m-%d-%H%M).dump"
echo "==> Копия из Neon → $DUMP"
$PG pg_dump "$NEON_URL" -Fc --no-owner --no-privileges > "$DUMP"
ls -lh "$DUMP" | awk '{print "    " $5}'

echo "==> Восстанавливаю в свою базу"
# --clean: если api уже успел создать пустые таблицы — они заменяются данными из Neon
$DC exec -T db pg_restore -U fit -d fittrenerai --clean --if-exists --no-owner --no-privileges < "$DUMP" || echo "    (pg_restore сообщил предупреждения — смотрим сверку ниже)"

echo "==> Сверка: строк в таблицах Neon → своя база"
bad=0
for t in User Client Workout ClientProgram ClientNote DailyCheckIn WeeklyReport; do
  a=$($PG psql "$NEON_URL" -tAc "select count(*) from \"$t\"" 2>/dev/null || echo "—")
  b=$($DC exec -T db psql -U fit -d fittrenerai -tAc "select count(*) from \"$t\"" 2>/dev/null || echo "—")
  mark="✓"; [ "$a" = "$b" ] || { mark="✗"; bad=1; }
  printf '    %s %-14s %8s → %s\n' "$mark" "$t" "$a" "$b"
done
[ "$bad" = 0 ] || { echo "Числа не сходятся — не запускаю. Neon не тронут, Render работает как раньше."; exit 1; }

rm -f "$NEON_FILE"
echo "Данные перенесены, адрес Neon удалён с сервера. Дальше: $DC up -d"
