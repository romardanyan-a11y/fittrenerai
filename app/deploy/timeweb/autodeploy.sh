#!/usr/bin/env bash
# Автовыкладка (27.10.2026, владелец: «чтобы ты сразу это делал и не приходилось мне руками»).
# Запускает setly-autodeploy.timer раз в 3 минуты, от setly. Сервер сам смотрит в main на GitHub:
# появилось новое — выкладывает на тестовый, копирует базу и выкладывает на рабочий тот же коммит
# (deploy.sh, с откатом, если не поднялся). Итог — сообщением владельцу в Telegram.
# «Слить в main» теперь значит «выложить»: в main попадает только то, что владелец велел слить.
#   Пауза:          touch ~/config/autodeploy.off    (снять — rm ~/config/autodeploy.off)
#   Что было:       journalctl -u setly-autodeploy -n 80
#   Руками, сейчас: ~/apps/prod/app/deploy/timeweb/autodeploy.sh
# Коммит, который не поднялся, второй раз не пробуем — ждём следующий.
set -euo pipefail

# всё — в функции: deploy.sh меняет этот же файл посреди работы, а bash читает скрипт по ходу
main() {
  local C="$HOME/config" D="$HOME/apps/prod/app/deploy/timeweb"
  [ -e "$C/autodeploy.off" ] && exit 0
  exec 9>"$C/autodeploy.lock"
  flock -n 9 || exit 0   # прошлая выкладка ещё идёт

  local want have failed
  want=$(git -C "$HOME/apps/test" ls-remote -q origin refs/heads/main | cut -f1)
  [ -n "$want" ] || { echo "GitHub не ответил — в следующий раз"; exit 0; }
  have=$(git -C "$HOME/apps/prod" rev-parse HEAD)
  [ "$want" = "$have" ] && exit 0
  failed=$(cat "$C/autodeploy.failed" 2>/dev/null || true)
  [ "$want" = "$failed" ] && exit 0

  local short=${want:0:7} title log
  title=$(git -C "$HOME/apps/test" fetch -q origin main && git -C "$HOME/apps/test" log -1 --format=%s "$want" | python3 -c "import sys; print(sys.stdin.read().strip()[:120])" 2>/dev/null || echo "")
  log=$(mktemp)
  echo "==> новое в main: $short $title"

  if ! "$D/deploy.sh" test 2>&1 | tee "$log"; then
    echo "$want" > "$C/autodeploy.failed"
    tell "Не выложил $short на тестовый — рабочий не трогал.
$title

$(tail -n 8 "$log")"
    exit 1
  fi
  # тестовый мог встать не на тот коммит, если main успел уйти дальше — выкладываем то, что проверено
  short=$(git -C "$HOME/apps/test" rev-parse --short=7 HEAD)
  "$D/backup.sh" >>"$log" 2>&1 || { tell "Не сделал копию базы — $short на рабочий не выкладываю."; exit 1; }
  if "$D/deploy.sh" prod 2>&1 | tee -a "$log"; then
    rm -f "$C/autodeploy.failed"
    tell "Выложено: $short
$title"
  else
    git -C "$HOME/apps/test" rev-parse HEAD > "$C/autodeploy.failed"
    tell "Рабочий не поднялся на $short — вернул прежнюю версию.
$title

$(tail -n 8 "$log")"
    exit 1
  fi
}

# сообщение владельцу через бота (тот же путь до Telegram, что у сервера); не дошло — не беда
tell() {
  echo "$1"
  (
    set +eu
    set -a; . "$HOME/config/prod.env" 2>/dev/null; . "$HOME/config/prod.secrets.env" 2>/dev/null; set +a
    chat="${ALERT_TELEGRAM_CHAT_ID:-${ADMIN_TELEGRAM_IDS%%,*}}"
    [ -n "$TELEGRAM_BOT_TOKEN" ] && [ -n "$chat" ] || exit 0
    curl -fsS -m 20 "${TELEGRAM_API_BASE:-https://api.telegram.org}/bot$TELEGRAM_BOT_TOKEN/sendMessage" \
      --data-urlencode "chat_id=$chat" --data-urlencode "text=Setly · $1" -o /dev/null
  ) || true
}

main "$@"; exit
