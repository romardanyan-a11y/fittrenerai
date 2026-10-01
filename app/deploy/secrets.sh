#!/usr/bin/env bash
# Setly — ввод секретов на своём сервере. Запускается НА СЕРВЕРЕ, вводит владелец:
#   ssh -t root@IP 'bash /opt/setly/app/deploy/secrets.sh'
# Значения вводятся скрыто (на экране не видно) и сохраняются только в /opt/setly/app/.env
# с доступом лишь для root. Адрес базы Neon — отдельно и одноразово: после переноса данных
# deploy/migrate-from-neon.sh его удаляет.
set -euo pipefail
ROOT="${SETLY_ROOT:-/opt/setly}"
ENV="$ROOT/app/.env"
NEON="$ROOT/neon.url"
umask 077

old() { [ -f "$ENV" ] && grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2- || true; }
# без declare -A: скрипт должен работать и в старом bash 3 (macOS), не только на сервере
ORDER=()
put() { printf -v "V_$1" '%s' "$2"; ORDER+=("$1"); }
val() { local n="V_$1"; printf '%s' "${!n:-}"; }

echo ""
echo "Настройка Setly на этом сервере. Значения берём на Render:"
echo "  dashboard.render.com → fittrenerai-api → Environment (у каждой строки есть «копировать»)."
echo "Вставляйте значение и жмите Enter. Символы при вводе не видны — так и задумано."
echo "Пусто + Enter — оставить как было (или пропустить необязательное)."
echo ""

ask() { # имя, подсказка, обязательно(1/0), скрыто(1/0)
  local name="$1" hint="$2" req="$3" hidden="$4" cur v=""
  cur=$(old "$name")
  while true; do
    printf '%s\n  %s%s: ' "$name" "$hint" "${cur:+ [уже задано]}"
    if [ "$hidden" = 1 ]; then read -r -s v; echo; else read -r v; fi
    v="${v:-$cur}"
    if [ -n "$v" ] || [ "$req" = 0 ]; then break; fi
    echo "  это обязательно — без него приложение не запустится"
  done
  put "$name" "$v"
}

ask DOMAIN "домен приложения, например setlyapp.ru (без https://)" 1 0
d=$(val DOMAIN); d="${d#https://}"; d="${d#http://}"; put DOMAIN "${d%/}"
pw=$(old POSTGRES_PASSWORD); put POSTGRES_PASSWORD "${pw:-$(openssl rand -hex 24)}"
put BACKUP_DIR "$ROOT/backups"
ask INVITE_SECRET "с Render, ТОТ ЖЕ (иначе старые приглашения перестанут работать)" 1 1
ask TELEGRAM_BOT_TOKEN "токен старого бота @FitTrenerAI_Bot — с Render" 1 1
ask TELEGRAM_NEW_BOT_TOKEN "токен нового бота (после /revoke в BotFather); можно пусто" 0 1
ask MEDIA_CHAT_ID "с Render (хранилище фото); если там нет — пусто" 0 0
ask ALERT_TELEGRAM_CHAT_ID "с Render (куда приходят тревоги); если нет — пусто" 0 0
ask ANTHROPIC_API_KEY "ключ provod.ai — с Render" 0 1
cur=$(old ANTHROPIC_BASE_URL); put ANTHROPIC_BASE_URL "${cur:-https://api.provod.ai}"
ask YOOKASSA_SHOP_ID "с Render, если есть" 0 0
ask YOOKASSA_SECRET_KEY "с Render, если есть" 0 1

echo ""
echo "Есть на Render ещё переменные, кроме перечисленных и DATABASE_URL, APP_URL,"
echo "ALLOWED_ORIGINS, PORT, NODE_ENV, REMINDERS_KEY и всех RENDER_*? Вставляйте строками"
echo "ИМЯ=значение (не видно), пустая строка — конец."
while true; do
  read -r -s line || break
  [ -z "$line" ] && break
  case "$line" in
    DATABASE_URL=*|APP_URL=*|ALLOWED_ORIGINS=*|PORT=*|NODE_ENV=*|REMINDERS_KEY=*|RENDER_*) echo "  ${line%%=*} — не нужно, его задаёт сервер" ;;
    *=*) n="${line%%=*}"
         if [[ "$n" =~ ^[A-Z_][A-Z0-9_]*$ ]]; then put "$n" "${line#*=}"; echo "  принято: $n"; else echo "  «$n» — не похоже на имя переменной"; fi ;;
    *) echo "  нужно ИМЯ=значение" ;;
  esac
done

{
  echo "# Setly, $(date '+%Y-%m-%d %H:%M') — заполнено deploy/secrets.sh. Только для root."
  seen=" "
  for k in "${ORDER[@]}"; do
    case "$seen" in *" $k "*) continue ;; esac
    seen="$seen$k "
    printf '%s=%s\n' "$k" "$(val "$k")"
  done
} > "$ENV"
chmod 600 "$ENV"

echo ""
if [ ! -f "$NEON" ]; then
  printf 'DATABASE_URL с Render (адрес базы Neon) — один раз, для переноса данных; пусто — пропустить: '
  read -r -s neon; echo
  if [ -n "$neon" ]; then printf '%s\n' "$neon" > "$NEON"; chmod 600 "$NEON"; echo "  сохранён до переноса"; fi
fi

echo ""
echo "Готово. Задано:"
for k in "${ORDER[@]}"; do [ -n "$(val "$k")" ] && echo "  ✓ $k"; done | sort -u
echo "Дальше Claude перенесёт данные и запустит приложение."
