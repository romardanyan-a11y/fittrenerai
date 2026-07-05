# FitTrenerAI — контекст проекта (хендофф для нового окна)

> Прочитай этот файл целиком — он даёт полный контекст. Потом при необходимости
> смотри `LAUNCH_PLAN.md` (стратегия/фичи) и `app/README.md` (стек/запуск).
> Секреты (токен бота, строка Neon) лежат в `app/.env` (в git не попадает) — прочитай их оттуда.

## Что это
**FitTrenerAI** — SaaS для персональных фитнес-тренеров РФ/СНГ. **Telegram Mini App** (+ Web/PWA)
на одной кодовой базе. Тренер ведёт клиентов, тренировки, восстановление; AI предлагает
тренировки/парсит текст, тренер подтверждает. Биллинг — YooKassa (тарифы Free/Pro/Studio).

**Приложение уже в ПРОДЕ и используется реальным пользователем** (владелец = Telegram id `826652615`, тариф Studio).
Общаемся с пользователем по-русски. Он не программист — объясняй просто, давай пошаговые инструкции.

## Архитектура прода (всё бесплатное)
- **Фронт**: Cloudflare Worker `fittrenerai1` → https://fittrenerai1.romardanyan.workers.dev
  Воркер: (1) отдаёт статику SPA, (2) проксирует `/api/*` на Render (обход РФ-DPI + CORS),
  (3) HTML отдаётся с `Cache-Control: no-store` (Telegram-webview иначе залипает на старом бандле).
  Конфиг: `app/wrangler.jsonc` (`run_worker_first: true`), код воркера: `app/worker.js`.
- **API**: Render (Docker) → https://fittrenerai-api.onrender.com — **автодеплой при git push** (~2-3 мин).
  ⚠️ Free-тариф **засыпает** после 15 мин; первый запрос будит ~30-60с.
- **БД**: Neon Postgres (eu-central). Строка подключения — у пользователя / в Render env / можно спросить.
  Прод-БД сидится/мигрируется **вручную** (см. ниже). Схема применяется автоматически при деплое Render (`prisma migrate deploy`).
- **Бот**: @FitTrenerAI_Bot, токен в `app/.env` (`TELEGRAM_BOT_TOKEN`). Вебхук →
  `https://fittrenerai-api.onrender.com/telegram/webhook`. Main Mini App включён (has_main_web_app=true).
- **Деплой фронта**: `cd app && npx wrangler deploy` (wrangler залогинен как romardanyan@gmail.com,
  минует медленную очередь Cloudflare-билдов). Деплой воркера = тот же `wrangler deploy`.

## Стек и структура (pnpm monorepo в `app/`)
- `apps/web` — Vite React+TS SPA. Zustand (стор), TanStack Query, react-router.
  Прод-режим: `VITE_API_MODE=live`, все запросы на same-origin `/api` (см. `apps/web/src/api/live.ts`).
- `apps/api` — Fastify+TS. Роуты: `server.ts` (auth/clients/workouts/AI), `features.ts` (пакеты/
  программы/заметки/достижения/аналитика/итоги недели), `billing.ts`, `telegram-bot.ts`, `media.ts` (видео).
- `packages/domain` — чистые алгоритмы + 30 vitest-тестов (e1RM, readiness, program-engine, achievements).
- `packages/shared` — Zod DTO + данные (упражнения, программы, планы, сид).
- `packages/db` — Prisma schema + миграции + сид + `scripts/` (grant-plan.ts, cleanup-freedb.ts).

## Как запустить локально
```bash
cd app && pnpm install
docker compose up -d db        # Postgres на host :5544
pnpm --filter @fit/db migrate  # применить миграции
pnpm db:seed                   # каталог + демо-тенант (демо-тренер: role owner, клиенты Анна/Михаил/Дмитрий)
pnpm dev:web                   # http://localhost:5173, MOCK-режим по умолчанию (без БД)
# live локально: DATABASE_URL=...5544... TELEGRAM_BOT_TOKEN=... pnpm dev:api  (порт 8787)
```
Проверки: `pnpm typecheck`, `pnpm test` (30 тестов). Превью: `.claude/launch.json` в КОРНЕ репо (имя сервера `web`).

## Деплой-циклы (что куда)
- Изменил **фронт** → `cd app && VITE_API_MODE=live pnpm --filter @fit/web build && npx wrangler deploy`.
- Изменил **API** → `git push` (Render сам пересоберёт, ~2-3 мин).
- Изменил **схему БД** → создать миграцию, применить на прод: `DATABASE_URL=<neon> pnpm --filter @fit/db exec prisma migrate deploy`. Render тоже применит при деплое.
- Изменил **данные каталога/сид** → прогнать сид на прод: `DATABASE_URL=<neon> pnpm db:seed` (5-10 мин, 1295 упр.).

## Каталог упражнений и медиа (ВАЖНО)
- **1295 упражнений** из hasaneyldrm/exercises-dataset, RU-названия переведены вручную
  (`packages/db/seed/data/ru-names.json`, ~1900 имён), RU-инструкции в media.description → поле `techniqueRu`.
- **Гифки** (12 кадров, анимация): зеркало `bootstrapping-lab/exercisedb-api/media` через jsDelivr.
  `mediaId` в API: `g:<id>` = гифка. Официальный CDN exercisedb МЁРТВ, hasaneyldrm без медиа.
- **Кастомное видео тренера** на упражнение: хранится в **Telegram** (sendVideo → file_id),
  отдаётся `GET /media/:fileId` (getFile+стрим, ≤20МБ). UI: TechniqueSheet → CoachVideo.
- ⚠️ Cloudflare **R2 недоступен** (требует включения в дашборде с картой) — потому видео через Telegram.

## Реализованные фичи (всё в проде)
Клиенты (инвайт по ссылке + ручное добавление), тренировки (степпер/таймер/дельта/калории,
добавление из базы, парсер текста + голос ru-RU), AI-генератор (одиночная → сразу тренировка,
недельный план → шаблоны), месячные программы (13 шаблонов, движок подстройки под клиента,
старт дня, смена программы, отправка в TG), пакеты тренировок, TG-автоотчёт + конфетти за PR,
достижения клиента, «Итоги недели» тренеру, аналитика «Мой бизнес», заметки тренера (лента),
домашки (клиент сам ведёт тренировку из своей программы), кастомное видео техники.

## Приглашение клиента — как устроено (частый источник багов)
Ссылка = `t.me/FitTrenerAI_Bot?startapp=<inv_код>` (ГЛАВНЫЙ мини-апп, БЕЗ `/app` — named-app «app» нет).
Telegram кладёт код в `initData.start_param` → `POST /auth/telegram` валидирует HMAC → `attachClientByInvite()`
создаёт Client+membership(role=client) в тенанте тренера. Второй путь — вебхук `/start`.
Бэкенд проверен рабочим на проде.

## Грабли, на которые уже наступили (НЕ повторять)
1. **Пустое JSON-тело**: POST без body + `content-type: application/json` → Fastify 400. Фикс:
   фронт не шлёт content-type без тела (live.ts) + серверный parser терпит пустое тело → {}.
2. **Telegram кэширует мини-апп намертво**: обычная очистка кэша не помогает. Сброс: сменить цифру
   в Menu Button URL у @BotFather (`?v=N`). HTML теперь `no-store` — залипание больше не повторяется.
   В приложении есть метка версии `build 07-04·gif` на списке клиентов (для диагностики).
3. **Инвайт-ссылка `/app`** давала ошибку у клиента (named-app нет) → перешли на `?startapp=`.
4. **Вебхук был ошибочно = `t.me/bot/app`** (не адрес сервера) → переустановлен на URL API.
5. **Стабильные ID упражнений** в сиде (`ex_*`, `xdb_*`), не UUID — иначе BASE_WEIGHTS/шаблоны ломаются.
6. **getFile ≤20МБ** — кап загрузки видео на 20МБ, иначе воспроизведение не скачается.
7. Прямые запросы браузер→onrender.com из РФ душит DPI → только same-origin `/api` через воркер.
8. `SectionTitle` капсит текст — при grep-проверках UI учитывай регистр.

## Что НЕ доделано / на будущее
- Расписание + запись клиентов, напоминания по времени (нужен cron/queue).
- Реферальная петля, фото-прогресс «до/после», суперсеты.
- Биллинг YooKassa — код готов (адаптер), нужны ключи от пользователя (самозанятость/ИП).
- Медиа упражнений (bootstrapping-lab) — спорная лицензия; для белого прода свой бакет (`EXERCISE_MEDIA_BASE_URL`).

## Как проверить прод (снимок для нового окна)
Аутентификация мини-аппа делается через подпись initData (HMAC от токена). Пример проверки прода
(каталог, тариф, инвайт) — см. историю: генерим валидный initData, POST `/api/auth/telegram`,
дальше обычные запросы с Bearer-токеном. Всё через `https://fittrenerai1.romardanyan.workers.dev/api/...`.

GitHub: **romardanyan-a11y/fittrenerai** (приватный, ветка main, CI = GitHub Actions).
Коммиты завершай: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
