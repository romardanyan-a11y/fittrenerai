#!/usr/bin/env bash
# С компьютера: логи и статистика Setly только на чтение (read-access.sh на сервере уже запущен).
#   local.sh logs status
#   local.sh logs journal 120          # журнал сервиса за 2 часа (JSON-строки pino)
#   local.sh logs errors 1440          # предупреждения и ошибки за сутки
#   local.sh stats friction 7          # «где спотыкаются» за 7 дней
#   local.sh stats stats 30            # воронка, источники, люди за 30 дней
#   local.sh stats person <userId>     # всё, что делал человек
# Ключ ssh — ~/.ssh/setly_logs (на сервере он умеет только setly-logs). Ключ статистики берётся
# с сервера командой read-key и хранится в ~/.config/setly/read-key (только у вас).
set -euo pipefail
HOST="setly@176.124.218.225"
SSH=(ssh -i "$HOME/.ssh/setly_logs" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=10 "$HOST")
KEYF="$HOME/.config/setly/read-key"

case "${1:-}" in
  logs) shift; "${SSH[@]}" "${*:-status}" ;;
  stats)
    what="${2:-friction}"; arg="${3:-7}"
    if [[ ! -s "$KEYF" ]]; then
      install -d -m 700 "$(dirname "$KEYF")"
      ( umask 077; "${SSH[@]}" read-key > "$KEYF" )
    fi
    [[ -s "$KEYF" ]] || { echo "Ключа статистики нет на сервере — запустите read-access.sh" >&2; exit 1; }
    case "$what" in
      friction|stats) path="/api/admin/$what?days=$arg" ;;
      person) path="/api/admin/person/$arg" ;;
      *) echo "stats: friction | stats | person" >&2; exit 2 ;;
    esac
    curl -fsS --max-time 30 -H "x-setly-read-key: $(cat "$KEYF")" "https://setlyfit.ru$path" ;;
  *) sed -n '2,10p' "$0" ;;
esac
