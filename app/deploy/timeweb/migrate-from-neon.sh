#!/usr/bin/env bash
# Перенос данных Neon → своя база setly. Один раз, при переезде, от setly:
#   ~/apps/prod/app/deploy/timeweb/migrate-from-neon.sh
# Neon только читается. Рабочий Setly на время переноса остановлен. Числа строк сверяются;
# не сошлись — ничего не включаем, Render работает как раньше.
set -euo pipefail
C="$HOME/config"
[ -f "$C/neon.url" ] || { echo "Нет адреса Neon — сначала secrets.sh"; exit 1; }
N=$(cat "$C/neon.url")
N="${N/-pooler./.}"                       # pg_dump — напрямую, не через пул соединений
mode=$(printf '%s' "$N" | grep -oE 'sslmode=[a-z-]+' || echo 'sslmode=require')
N="${N%%\?*}?$mode"
export PGPASSWORD=$(cat "$C/db.pass")
L="postgresql://setly@127.0.0.1:5432/setly"

ver=$(psql "$N" -tAc 'show server_version_num'); mine=$(pg_dump --version | grep -oE '[0-9]+' | head -1)
echo "==> Neon: версия ${ver:0:2}, pg_dump на сервере: $mine"
[ "${ver:0:2}" -le "$mine" ] || { echo "Neon новее pg_dump на сервере — нужен postgresql-client-${ver:0:2}"; exit 1; }

sudo systemctl stop setly-api@prod 2>/dev/null || true
D="$HOME/backups/neon-$(date +%F-%H%M).dump"
echo "==> Копия из Neon → $D"
pg_dump "$N" -Fc --no-owner --no-privileges -f "$D"
ls -lh "$D" | awk '{print "    " $5}'
echo "==> В свою базу"
pg_restore -d "$L" --clean --if-exists --no-owner --no-privileges "$D" || echo "    (были предупреждения — смотрим сверку)"

echo "==> Сверка строк: Neon → своя"
bad=0
for t in User Client Workout WorkoutExercise ClientProgram DailyCheckIn ClientHabitDay Payment Subscription ProductEvent; do
  a=$(psql "$N" -tAc "select count(*) from \"$t\"" 2>/dev/null || echo "—")
  b=$(psql "$L" -tAc "select count(*) from \"$t\"" 2>/dev/null || echo "—")
  m="✓"; [ "$a" = "$b" ] || { m="✗"; bad=1; }
  printf '    %s %-16s %8s → %s\n' "$m" "$t" "$a" "$b"
done
[ "$bad" = 0 ] || { echo "Не сошлось — ничего не включаю."; exit 1; }
rm -f "$C/neon.url"
echo "Данные перенесены, адрес Neon с сервера удалён."
