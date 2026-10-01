#!/bin/sh
# Резервная копия базы Setly: раз в сутки в 00 UTC (03 МСК), хранится KEEP_DAYS дней.
#   sh /backup.sh now   — сделать копию сейчас (docker compose exec backup sh /backup.sh now)
# Восстановить: pg_restore -h db -U fit -d fittrenerai --clean --if-exists --no-owner файл.dump
# Не crond: он запускает задания без переменных окружения, и пароль базы до pg_dump не дошёл бы.
set -u
KEEP_DAYS="${KEEP_DAYS:-14}"

run() {
  f="/backups/setly-$(date -u +%Y-%m-%d-%H%M).dump"
  if pg_dump -Fc -f "$f.part"; then
    mv "$f.part" "$f"
    echo "backup: $f ($(du -h "$f" | cut -f1))"
  else
    rm -f "$f.part"
    echo "backup: НЕ УДАЛАСЬ" >&2
  fi
  find /backups -name 'setly-*.dump' -mtime +"$KEEP_DAYS" -delete
}

if [ "${1:-}" = "now" ]; then run; exit 0; fi

echo "backup: жду 00 UTC (03 МСК), храню $KEEP_DAYS дней"
last=""
while true; do
  today=$(date -u +%F)
  if [ "$(date -u +%H)" = "00" ] && [ "$last" != "$today" ]; then
    run
    last="$today"
  fi
  sleep 600
done
