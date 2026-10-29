#!/usr/bin/env bash
# Несекретные настройки Setly на общем сервере: ~/config/prod.env и ~/config/test.env.
# Перезаписываются целиком при каждом запуске; секреты — отдельно (secrets.sh → *.secrets.env).
set -euo pipefail
umask 077
C="$HOME/config"; mkdir -p "$C" "$HOME/cache/exmedia-prod" "$HOME/cache/exmedia-test"
P=$(cat "$C/db.pass")
WORKER=https://fittrenerai1.romardanyan.workers.dev
common() { cat <<EOT
NODE_ENV=production
HOST=127.0.0.1
TRUST_PROXY=1
TZ=Europe/Moscow
# Telegram из России напрямую недоступен — через воркер Cloudflare (worker.js, /tgapi)
TELEGRAM_API_BASE=$WORKER/tgapi
TELEGRAM_BOT_USERNAME=FitTrenerAI_Bot
ANTHROPIC_BASE_URL=https://api.provod.ai
AI_MODEL=gemini-3-flash-preview
AI_MODEL_PARSE=gemini-2.5-flash
# владелец Setly — страница /admin и сводка в 9:00
ADMIN_TELEGRAM_IDS=826652615
EOT
}
{
  echo "# рабочий Setly — setlyfit.ru (configure.sh, не править руками)"
  common
  echo "PORT=8790"
  echo "DATABASE_URL=postgresql://setly:$P@127.0.0.1:5432/setly?connection_limit=10"
  echo "APP_URL=https://setlyfit.ru"
  echo "ALLOWED_ORIGINS=https://setlyfit.ru,$WORKER"
  echo "WEB_DIST=$HOME/apps/prod/app/apps/web/dist"
  echo "EXMEDIA_DIR=$HOME/cache/exmedia-prod"
  echo "MEDIA_DIR=$HOME/media/prod"   # фото и видео людей (storage.ts)
  # вебхук бота и напоминания — только у рабочего и только после переезда (файл ~/config/prod.live):
  # до этого бот у Render, и два сервера не должны писать людям одно и то же
  if [ -f "$C/prod.live" ]; then
    # напрямую, не через воркер: Telegram не находит адреса *.workers.dev (19.10.2026)
    echo "TELEGRAM_WEBHOOK_URL=https://setlyfit.ru/api/telegram/webhook"
  else
    echo "NOTIFICATIONS_ENABLED=0"
  fi
} > "$C/prod.env.new" && mv "$C/prod.env.new" "$C/prod.env"
{
  echo "# тестовый Setly — test.setlyfit.ru: своя база, бот не пишет, будильника нет"
  common
  echo "PORT=8791"
  echo "DATABASE_URL=postgresql://setly:$P@127.0.0.1:5432/setly_test?connection_limit=5"
  echo "APP_URL=https://test.setlyfit.ru"
  echo "ALLOWED_ORIGINS=https://test.setlyfit.ru"
  echo "WEB_DIST=$HOME/apps/test/app/apps/web/dist"
  echo "EXMEDIA_DIR=$HOME/cache/exmedia-test"
  echo "MEDIA_DIR=$HOME/media/test"   # фото и видео людей (storage.ts)
  echo "NOTIFICATIONS_ENABLED=0"
} > "$C/test.env"
ls -l "$C" | tail -n +2 | awk '{print "  " $1, $NF}'
