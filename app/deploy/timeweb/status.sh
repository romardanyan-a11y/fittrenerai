#!/usr/bin/env bash
# Кто сколько занимает на общем сервере: Setly отдельно, Stop it отдельно.
#   ~/apps/prod/app/deploy/timeweb/status.sh   (или просто: setly-status)
set -uo pipefail
mb() { awk -v b="$1" 'BEGIN { printf "%d МБ", b / 1048576 }'; }
cg() { cat "/sys/fs/cgroup/$1/$2" 2>/dev/null || echo 0; }
lim() { v=$(cg "$1" memory.max); [ "$v" = max ] && echo "без потолка" || mb "$v"; }
# строка «подпись … значение»: printf считает байты, а русская буква — два байта
row() {
  local l="$1" v="$2" r="${3:-}" n m
  n=$(printf '%s' "$l" | wc -m); m=$(printf '%s' "$v" | wc -m)
  printf '  %s%*s%s%s\n' "$l" $((40 - n - m)) '' "$v" "${r:+   $r}"
}
rss_of() { ps -u "$1" -o rss= 2>/dev/null | awk '{s+=$1} END {printf "%d МБ", s/1024}'; }

read -r _ mtotal _ < <(grep MemTotal /proc/meminfo)
read -r _ mavail _ < <(grep MemAvailable /proc/meminfo)
echo "ПАМЯТЬ (всего $((mtotal/1024)) МБ, свободно $((mavail/1024)) МБ)"
row "Setly всего" "$(mb "$(cg setly.slice memory.current)")" "потолок $(lim setly.slice)"
for n in prod test; do
  u="setly.slice/setly-api@$n.service"
  [ -d "/sys/fs/cgroup/$u" ] && row "  $( [ $n = prod ] && echo 'рабочий (setlyfit.ru)' || echo 'тестовый (test.)')" "$(mb "$(cg "$u" memory.current)")" "потолок $(lim "$u")"
done
row "Stop it (программы deploy)" "$(rss_of deploy)"
row "База Postgres (примерно)" "$(rss_of postgres)" "общая для обоих"
row "nginx" "$(rss_of www-data)"

echo; echo "ПРОЦЕССОР"
for s in setly.slice; do
  a=$(grep usage_usec "/sys/fs/cgroup/$s/cpu.stat" | awk '{print $2}'); sleep 2
  b=$(grep usage_usec "/sys/fs/cgroup/$s/cpu.stat" | awk '{print $2}')
  row "Setly сейчас" "$(( (b - a) / 20000 ))%" "потолок 150% (полтора ядра из двух)"
done
row "весь сервер (за 1 мин)" "$(cut -d' ' -f1 /proc/loadavg)" "из 2 ядер"

echo; echo "ДИСК"
read -r _ dsize dused davail _ < <(df -h / | tail -1); row "занято всего" "$dused" "из $dsize, свободно $davail"
row "Setly: код и сборка" "$(du -sh ~/apps 2>/dev/null | cut -f1)"
row "Setly: копии базы" "$(du -sh ~/backups 2>/dev/null | cut -f1)"
row "Setly: кэш картинок" "$(du -sh ~/cache 2>/dev/null | cut -f1)"
export PGPASSWORD=$(cat ~/config/db.pass 2>/dev/null)
psql -h 127.0.0.1 -U setly -d setly -Atc "select datname, pg_size_pretty(pg_database_size(datname)) from pg_database where datname like 'setly%' or datname like 'stop_it%' order by 1" 2>/dev/null \
  | while IFS='|' read -r d s; do row "база $d" "$s"; done

echo; echo "РАБОТАЕТ"
for n in prod test; do
  st=$(systemctl is-active "setly-api@$n" 2>/dev/null)
  v=$(curl -fsS -m 3 "http://127.0.0.1:$([ $n = prod ] && echo 8790 || echo 8791)/health" 2>/dev/null | grep -o '"version":"[^"]*"' | cut -d'"' -f4)
  row "Setly $( [ $n = prod ] && echo рабочий || echo тестовый)" "$st" "${v:+версия $v}"
done
row "будильник напоминаний" "$(systemctl is-active setly-cron.timer 2>/dev/null)"
row "копия базы на ночь" "$(systemctl is-active setly-backup.timer 2>/dev/null)" "последняя: $(ls -t ~/backups/setly-*.dump 2>/dev/null | head -1 | xargs -r basename)"
