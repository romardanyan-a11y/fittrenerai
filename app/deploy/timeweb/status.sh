#!/usr/bin/env bash
# Кто сколько занимает на общем сервере: Setly отдельно, Stop it отдельно.
#   ~/apps/prod/app/deploy/timeweb/status.sh   (или просто: setly-status)
set -uo pipefail
mb() { awk -v b="$1" 'BEGIN { printf "%d МБ", b / 1048576 }'; }
cg() { cat "/sys/fs/cgroup/$1/$2" 2>/dev/null || echo 0; }
lim() { v=$(cg "$1" memory.max); [ "$v" = max ] && echo "без потолка" || mb "$v"; }
rss_of() { ps -u "$1" -o rss= 2>/dev/null | awk '{s+=$1} END {printf "%d МБ", s/1024}'; }

read -r _ mtotal _ < <(grep MemTotal /proc/meminfo)
read -r _ mavail _ < <(grep MemAvailable /proc/meminfo)
echo "ПАМЯТЬ (всего $((mtotal/1024)) МБ, свободно $((mavail/1024)) МБ)"
printf '  %-26s %10s   потолок %s\n' "Setly всего" "$(mb "$(cg setly.slice memory.current)")" "$(lim setly.slice)"
for n in prod test; do
  u="setly.slice/setly-api@$n.service"
  [ -d "/sys/fs/cgroup/$u" ] && printf '    %-24s %10s   потолок %s\n' "$( [ $n = prod ] && echo 'рабочий (setlyfit.ru)' || echo 'тестовый (test.)')" "$(mb "$(cg "$u" memory.current)")" "$(lim "$u")"
done
printf '  %-26s %10s\n' "Stop it (программы deploy)" "$(rss_of deploy)"
printf '  %-26s %10s   общая для обоих\n' "База Postgres" "$(rss_of postgres)"
printf '  %-26s %10s\n' "nginx" "$(rss_of www-data)"

echo; echo "ПРОЦЕССОР"
for s in setly.slice; do
  a=$(grep usage_usec "/sys/fs/cgroup/$s/cpu.stat" | awk '{print $2}'); sleep 2
  b=$(grep usage_usec "/sys/fs/cgroup/$s/cpu.stat" | awk '{print $2}')
  printf '  %-26s %9s%%   потолок 150%% (полтора ядра из двух)\n' "Setly сейчас" "$(( (b - a) / 20000 ))"
done
printf '  %-26s %10s\n' "весь сервер (за 1 мин)" "$(cut -d' ' -f1 /proc/loadavg) из 2 ядер"

echo; echo "ДИСК"
df -h / | awk 'NR==2 {printf "  %-26s %10s из %s, свободно %s\n", "занято всего", $3, $2, $4}'
printf '  %-26s %10s\n' "Setly: код и сборка" "$(du -sh ~/apps 2>/dev/null | cut -f1)"
printf '  %-26s %10s\n' "Setly: копии базы" "$(du -sh ~/backups 2>/dev/null | cut -f1)"
printf '  %-26s %10s\n' "Setly: кэш картинок" "$(du -sh ~/cache 2>/dev/null | cut -f1)"
export PGPASSWORD=$(cat ~/config/db.pass 2>/dev/null)
psql -h 127.0.0.1 -U setly -d setly -Atc "select datname, pg_size_pretty(pg_database_size(datname)) from pg_database where datname like 'setly%' or datname like 'stop_it%' order by 1" 2>/dev/null \
  | while IFS='|' read -r d s; do printf '  %-26s %10s\n' "база $d" "$s"; done

echo; echo "РАБОТАЕТ"
for n in prod test; do
  st=$(systemctl is-active "setly-api@$n" 2>/dev/null)
  v=$(curl -fsS -m 3 "http://127.0.0.1:$([ $n = prod ] && echo 8790 || echo 8791)/health" 2>/dev/null | grep -o '"version":"[^"]*"' | cut -d'"' -f4)
  printf '  %-26s %s%s\n' "Setly $n" "$st" "${v:+, версия $v}"
done
printf '  %-26s %s\n' "будильник напоминаний" "$(systemctl is-active setly-cron.timer 2>/dev/null)"
printf '  %-26s %s\n' "копия базы на ночь" "$(systemctl is-active setly-backup.timer 2>/dev/null), последняя: $(ls -t ~/backups/setly-*.dump 2>/dev/null | head -1 | xargs -r basename)"
