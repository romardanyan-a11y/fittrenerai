#!/usr/bin/env bash
# Выложить Setly на общем сервере: на сервере, от setly.
#   ~/apps/prod/app/deploy/timeweb/deploy.sh test          — тестовый, последний main
#   ~/apps/prod/app/deploy/timeweb/deploy.sh prod          — рабочий, тот же коммит, что на тестовом
#   ~/apps/prod/app/deploy/timeweb/deploy.sh prod <коммит> — рабочий, конкретный коммит
# Порядок всегда: сначала test, проверка, потом prod. Не поднялся за минуту — откат на прежний коммит.
set -euo pipefail
NAME="${1:?prod или test}"
case "$NAME" in prod) PORT=8790 ;; test) PORT=8791 ;; *) echo "prod или test"; exit 1 ;; esac
DIR="$HOME/apps/$NAME"
export PATH="$HOME/.local/node/bin:$PATH" COREPACK_ENABLE_DOWNLOAD_PROMPT=0
cd "$DIR"
PREV=$(git rev-parse HEAD)
git fetch -q origin main
if [ -n "${2:-}" ]; then REF="$2"
elif [ "$NAME" = prod ]; then REF=$(git -C "$HOME/apps/test" rev-parse HEAD)   # на рабочий — то, что проверено на тестовом
else REF=origin/main; fi
git reset -q --hard "$REF"
NEW=$(git rev-parse --short HEAD)
echo "==> $NAME: $(git rev-parse --short "$PREV") → $NEW"

build() {
  cd "$DIR/app"
  pnpm install --frozen-lockfile --filter @fit/api... --filter @fit/db... --filter @fit/web... --reporter=silent
  pnpm --filter @fit/db exec prisma generate >/dev/null
  pnpm --filter @fit/api build >/dev/null
  # сайт ходит на тот же адрес (/api); «Глазами клиента» — владельцу
  VITE_API_MODE=live VITE_PREVIEW_TG_IDS=826652615 pnpm --filter @fit/web build >/dev/null
  set -a; . "$HOME/config/$NAME.env"; [ -f "$HOME/config/$NAME.secrets.env" ] && . "$HOME/config/$NAME.secrets.env"; set +a
  if [ -f apps/api/scripts/check-baza-render.ts ]; then
    if [ -z "${CHROMIUM_PATH:-}" ]; then
      pnpm --filter @fit/api exec playwright-core install --only-shell chromium || return 1
    fi
    pnpm --filter @fit/api exec tsx scripts/check-baza-render.ts || return 1
  fi
  pnpm --filter @fit/db exec prisma migrate deploy >/dev/null
}

healthy() {
  for i in $(seq 1 60); do
    want=$(git -C "$DIR" rev-parse --short=7 HEAD)
    curl -fsS -m 3 "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q "\"version\":\"$want\"" && { echo "    отвечает, версия $want"; return 0; }
    sleep 1
  done
  return 1
}

release() { echo "GIT_COMMIT=$(git -C "$DIR" rev-parse HEAD)" > "$HOME/config/$NAME.release.env"; }

if build && release && sudo systemctl restart "setly-api@$NAME" && healthy; then
  echo "==> $NAME работает на $NEW"
else
  echo "!!! $NAME не поднялся — откатываю на $(git -C "$DIR" rev-parse --short "$PREV")"
  git -C "$DIR" reset -q --hard "$PREV"
  build || true
  release
  sudo systemctl restart "setly-api@$NAME"
  healthy || echo "!!! и после отката не отвечает: journalctl -u setly-api@$NAME -n 80"
  exit 1
fi
