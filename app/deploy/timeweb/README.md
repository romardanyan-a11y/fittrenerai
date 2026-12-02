# Setly на общем сервере в Таймвебе (рядом со Stop it)

С 16.10.2026: сервер Таймвеба (Москва, 2 ядра, 4 ГБ, 50 ГБ), на котором уже работает Stop it.
Домен — setlyfit.ru (рабочий) и test.setlyfit.ru (тестовый).

## Разграничение со Stop it

| | Setly | Stop it (не трогаем) |
|---|---|---|
| Пользователь Linux | `setly`, всё в `/home/setly` | `deploy`, `/var/www/stopit_*` |
| Программы | службы `setly-api@prod` (:8790), `setly-api@test` (:8791) | pm2, :3000 и :3001 |
| Node | свой 22-й в `~/.local/node` | общий 20-й |
| База | `setly`, `setly_test`, пользователь `setly` | `stop_it_prod`, `stop_it_test` |
| Доступ к чужой базе | запрещён в `pg_hba.conf` (строки `setly-separation`) | — |
| nginx | свой файл `sites-available/setly` | `sites-enabled/stop-it` |
| Потолок памяти | 1,1 ГБ на весь Setly (рабочий 640 МБ, тестовый 380 МБ) | без потолка |
| Потолок процессора | 1,5 ядра из 2 | — |

Сколько что занимает прямо сейчас: `setly-status`.

## Почему Telegram через Cloudflare

С серверов в России api.telegram.org не открывается (проверено 16.10.2026). Сервер шлёт запросы
бота в наш воркер (`TELEGRAM_API_BASE=…workers.dev/tgapi`), воркер передаёт их в Telegram.
Вебхук — напрямую на `https://setlyfit.ru/api/telegram/webhook`: адреса *.workers.dev Telegram не находит (19.10.2026), а входящие от Telegram до сервера доходят. Воркер пропускает только нашего
бота (`TG_BOT_IDS` в `worker.js`). Данные людей хранятся на сервере в России.

## Как выкладывается

```
ssh setly@176.124.218.225
~/apps/prod/app/deploy/timeweb/deploy.sh test     # сначала тестовый — последний main
~/apps/prod/app/deploy/timeweb/deploy.sh prod     # потом рабочий — тот же коммит, что на тестовом
```

Не поднялся за минуту — сам откатывается на прежний коммит.

**Сам, без рук (с 27.10.2026).** `setly-autodeploy.timer` раз в 3 минуты смотрит в main на GitHub:
появилось новое — `autodeploy.sh` выкладывает на тестовый, делает копию базы и выкладывает тот же
коммит на рабочий; итог («Выложено: abc1234» или что не вышло) бот присылает владельцу. Коммит,
который не поднялся, второй раз не пробует. Значит, «слить в main» — это и есть «выложить».

```
~/apps/prod/app/deploy/timeweb/autodeploy-install.sh   # включить — один раз, от setly
touch ~/config/autodeploy.off                         # пауза (снять — rm)
journalctl -u setly-autodeploy -n 80                  # что было
```

## Chromium для PDF и превью «Системы жима»

На действующем VPS перед первой выкладкой версии с проверкой Chromium установи системные
библиотеки Playwright. Команды запускаются пользователем `setly` с правом `sudo`:

```sh
cd ~/apps/prod/app
export PATH="$HOME/.local/node/bin:$PATH"
pnpm --filter @fit/api exec playwright-core install-deps chromium
pnpm --filter @fit/api exec playwright-core install --only-shell chromium
```

Деплой ставит совместимый с проектом Chromium Headless Shell в кеш пользователя `setly`
и запускает проверку карточки уровня, трёх превью и PDF до миграций и перезапуска API.
Если в окружении службы задан `CHROMIUM_PATH`, проверка и бот используют этот исполняемый файл.

## Первый запуск (по шагам)

1. `install.sh` — службы, подкачка 2 ГБ, сертификат, nginx.
2. `configure.sh` — несекретные настройки (`~/config/prod.env`, `test.env`).
3. Владелец в консоли Таймвеба: `sudo -u setly bash /home/setly/apps/prod/app/deploy/timeweb/secrets.sh`.
4. `deploy.sh test`, `deploy.sh prod` — рабочий пока без бота и напоминаний (их ведёт Render).
5. Переезд (ночью): `migrate-from-neon.sh` → `touch ~/config/prod.live && configure.sh` →
   `deploy.sh prod` (сервер забирает вебхук бота) → `sudo systemctl enable --now setly-cron.timer` →
   `NEW_ORIGIN=https://setlyfit.ru` в `wrangler.jsonc` → владелец: Render → Suspend.

**Откат:** Render → Resume (вебхук вернётся к нему), `NEW_ORIGIN` убрать, на сервере
`rm ~/config/prod.live && configure.sh && deploy.sh prod`.

## Перенос из Neon

Neon — Postgres 18, общая база сервера — 16. Клиент 18 распакован только для Setly в
`~/.local/pg18` (без установки в систему). Репетиция 16.10.2026: копия 770 КБ за 10 с, все 52
таблицы сошлись; единственная ошибка восстановления — настройка `transaction_timeout`, которой
нет в 16-й, она безвредна.

## Запасной путь (зеркало на Cloudflare)

С 26.10.2026 (владелец: «работает то с VPN, то без — от страны зависит»).

- **Основной путь** — setlyfit.ru, сервер в Москве. Из России без VPN он надёжнее всего: Cloudflare
  там режут.
- **Запасной путь** — воркер `setly-mirror` (`worker.js`, `MODE=mirror`). Он отдаёт всё — страницы,
  сборку, API, — забирая с setlyfit.ru по каналу «сервер — сервер». Выручает, когда сеть человека
  (VPN, страна) не пускает к серверу в России напрямую.
- **Старый адрес** (`fittrenerai1…workers.dev`, старые кнопки и ссылки). Открывает не слепое
  перенаправление, а развилку меньше 2 КБ: отвечает setlyfit.ru — туда, нет — в зеркало.
- **В приложении:**
  - вход не удался ни одной из трёх попыток — приложение шлёт отчёт **через другой путь**
    (`/api/diag/unreachable`, событие `signin_unreachable`) и предлагает «Открыть запасным путём»;
  - в «Где спотыкаются» это видно как «не дозвались до сервера · путь … · сеть …»;
  - в `session_start` — каким путём открыто (`path: main | mirror`).
- **Сам на другой путь** (11.11.2026):
  - код приложения не запустился за 12 с, а другой путь отвечает — `index.html` уходит туда и помнит это 6 часов;
  - открыл через зеркало или не дозвался до основного — сервер ставит человеку личную кнопку меню на развилку
    и ведёт через неё его кнопки под сообщениями (`rememberFork`, `FORK_URL`; на тестовом выключено);
  - развилка помнит выбор зеркала 6 часов. Чтобы это заработало, после выкладки сервера нужно выложить и
    воркер старого адреса (`npx wrangler deploy`, см. ниже).

Выложить воркеры (выкладка Cloudflare через GitHub не работает — Actions стоят из-за оплаты), из `app/`:
```
npx wrangler login                 # один раз, откроет браузер
npx wrangler deploy                # старый адрес: развилка
npx wrangler deploy --env mirror   # зеркало setly-mirror
```
Проверка: `https://setly-mirror.romardanyan.workers.dev/api/health` отвечает той же версией, что
setlyfit.ru. Лимиты запросов через зеркало пока считаются по адресам Cloudflare, а не человека —
при большом потоке нужен общий секрет между воркером и сервером.

## Доступ на чтение для анализа

С 26.10.2026: логи и статистика без входа в оболочку — чтобы разбирать «где спотыкаются» и «не грузит»
не только с экрана `/admin`.

- **Ключ ssh только на чтение.** В `authorized_keys` он стоит с `restrict,command=…setly-logs`.
  Им можно только: `status` (setly-status), `journal [минут]` (журнал сервиса — каждый запрос с кодом
  и временем ответа), `errors [минут]` (предупреждения и ошибки), `read-key`. Журнал читается от root
  только через `setly-journal` с проверенными аргументами (sudoers — `/etc/sudoers.d/setly-logs`).
- **Ключ статистики только на чтение.** `ANALYTICS_READ_KEY` в `~/config/prod.read.env` (отдельно от
  `prod.secrets.env`: secrets.sh переписывает тот целиком). Заголовок `x-setly-read-key` открывает три
  отчёта `/api/admin/stats`, `/friction`, `/person/:id` и ничего не меняет.

Поставить (после выкладки, где есть ключ статистики), один раз:
```
~/apps/prod/app/deploy/timeweb/read-access.sh "ssh-ed25519 AAAA… claude-setly-logs"
```
С компьютера — `read-access/local.sh logs errors 1440`, `read-access/local.sh stats friction 7`.
Убрать доступ — удалить строку с `claude-setly-logs` из `~/.ssh/authorized_keys`.

## Копии базы

Каждую ночь в 03:30 МСК → `~/backups`, 14 дней. Сделать сейчас: `~/apps/prod/app/deploy/timeweb/backup.sh`.
Вместе с базой — фото и видео (`~/backups/media-…`, жёсткие ссылки: места почти не берут).

## Фото и видео людей

С 29.10.2026 — на этом сервере, а не в Telegram-канале: `~/media/prod` и `~/media/test`
(`MEDIA_DIR`, код — `apps/api/src/storage.ts`). Фото «до/после» с именем и весом — сведения о
здоровье, по 152-ФЗ они хранятся в России, и видеть их должен только сам человек и его тренер.

- Старые файлы из канала сервер переносит сам через минуту после запуска; в журнале —
  `media from telegram` с числом перенесённых. Когда `failed` 0 и новых строк нет — канал можно удалить.
- Файлы без ссылок в базе (удалённые фото, сменённые аватары, удалённые аккаунты) стираются
  раз в сутки и при запуске; свежее суток не трогается.
- При переезде на другой сервер папку `~/media` переносить вместе с базой.
