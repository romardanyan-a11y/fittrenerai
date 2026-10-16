#!/usr/bin/env bash
# Ключи Setly — вводит ВЛАДЕЛЕЦ в консоли сервера Таймвеба (Claude их не видит):
#   sudo -u setly bash /home/setly/apps/prod/app/deploy/timeweb/secrets.sh
# Значения берём на Render: dashboard.render.com → fittrenerai-api → Environment.
# Ввод скрыт. Сохраняется в ~/config/prod.secrets.env (доступ только у setly);
# тестовому — копия без ЮKassa. Адрес Neon — отдельно, один раз, для переноса базы.
set -euo pipefail
umask 077
C=/home/setly/config
F=$C/prod.secrets.env
old() { [ -f "$F" ] && grep -E "^$1=" "$F" | head -1 | cut -d= -f2- || true; }
out=""
ask() { # имя, подсказка, обязательно
  local cur v=""; cur=$(old "$1")
  while true; do
    printf '\n%s — %s%s\n> ' "$1" "$2" "${cur:+ [уже есть, Enter — оставить]}"
    read -r -s v; echo
    v="${v:-$cur}"
    [ -n "$v" ] || [ "$3" = 0 ] && break
    echo "  это обязательно"
  done
  [ -n "$v" ] && out+="$1=$v"$'\n'
  return 0
}
echo "Вставляйте значение (⌘V) и Enter. Символы не видны — так и задумано."
ask TELEGRAM_BOT_TOKEN "токен бота с Render" 1
ask INVITE_SECRET "с Render, тот же самый (иначе старые приглашения перестанут работать)" 1
ask ANTHROPIC_API_KEY "ключ ИИ (provod.ai) с Render" 0
ask MEDIA_CHAT_ID "с Render, если есть" 0
ask ALERT_TELEGRAM_CHAT_ID "с Render, если есть" 0
ask YOOKASSA_SHOP_ID "с Render, если есть" 0
ask YOOKASSA_SECRET_KEY "с Render, если есть" 0
printf '%s' "$out" > "$F"
grep -vE '^(YOOKASSA_|ALERT_TELEGRAM_CHAT_ID)' "$F" > "$C/test.secrets.env" || true
if [ ! -f "$C/neon.url" ]; then
  printf '\nDATABASE_URL с Render (адрес базы Neon) — один раз, для переноса данных; пусто — пропустить\n> '
  read -r -s neon; echo
  [ -n "$neon" ] && { printf '%s\n' "$neon" > "$C/neon.url"; echo "  сохранён до переноса"; }
fi
echo; echo "Готово. Задано:"; cut -d= -f1 "$F" | sed 's/^/  ✓ /'
