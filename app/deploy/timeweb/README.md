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

## Копии базы

Каждую ночь в 03:30 МСК → `~/backups`, 14 дней. Сделать сейчас: `~/apps/prod/app/deploy/timeweb/backup.sh`.
