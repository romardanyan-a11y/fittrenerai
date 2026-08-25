# FitTrenerAI

SaaS для персональных фитнес-тренеров (РФ/СНГ) — **Telegram Mini App + Web/PWA на одной кодовой базе**.
Тренер ведёт клиентов, тренировки и восстановление в одном быстром приложении, с AI-подсказками.

**Ключевой принцип:** AI **предлагает**, тренер **подтверждает**. AI всегда возвращает structured JSON и требует подтверждения тренера.

Реализовано по дизайн-спеке (`../README.md`) и продуктовым документам (`../product_spec/`).

## Стек

- **Frontend** — React 18 + TypeScript + **Vite**, единый SPA для Telegram Mini App и Web/PWA.
  Состояние: Zustand (UI/сессия) + TanStack Query (серверные данные). Роутинг: react-router.
  Telegram: `@twa-dev/sdk` (initData, тема, haptics, Back/Main). Темы: точные токены из спеки, акцент — вольт-лайм `#c8f135`.
- **Backend** — Node + **Fastify** + TypeScript (модульный монолит). REST по `05_API_SPEC`.
- **БД** — PostgreSQL + **Prisma** (23 таблицы по `04_DATABASE_SCHEMA` + биллинг).
- **AI** — Claude API (`@anthropic-ai/sdk`) со **structured output** и **детерминированным фолбэком** (ADR-006/ADR-004).
- **Биллинг** — провайдер-агностик, адаптер **YooKassa** (ADR-002).

## Структура (pnpm monorepo)

```
packages/
  domain/   чистые алгоритмы + 30 юнит-тестов: e1RM, цвет/статус готовности,
            дельта %, калории, движок усталости, расчёт нагрузки (ADR-004)
  shared/   Zod-DTO + типы API + AI-схемы + сид-данные (мышцы, упражнения, планы)
  db/       Prisma schema, миграции, seed
apps/
  web/      Vite React SPA (все экраны тренера и клиента)
  api/      Fastify REST API (auth/clients/workouts/exercises/ai/billing)
```

## Быстрый старт

### Вариант 1 — только фронтенд (мок-данные, без БД)
Демо работает целиком в браузере на сид-данных — ничего поднимать не нужно.
```bash
pnpm install
pnpm dev:web         # http://localhost:5173  (VITE_API_MODE=mock по умолчанию)
```

### Вариант 2 — полный стек (Postgres + Fastify + Vite)
```bash
pnpm install
cp .env.example .env
docker compose up -d db          # Postgres на :5544 (см. docker-compose.yml)
pnpm db:generate
pnpm --filter @fit/db migrate    # применяет prisma/migrations (dev)
pnpm db:seed                     # мышцы, упражнения, планы, демо-тенант
pnpm dev:api                     # http://localhost:8787
# в отдельном терминале — фронт в live-режиме:
VITE_API_MODE=live pnpm dev:web
```

### Production (Docker)
```bash
# API: миграции применяются на старте контейнера (prisma migrate deploy)
docker build -f Dockerfile.api -t fittrenerai-api .
docker run -p 8787:8787 --env-file .env fittrenerai-api

# Web: статика — задеплойте dist на любой статик-хостинг/nginx
pnpm --filter @fit/web build     # apps/web/dist
```
В production API **не стартует** без `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `INVITE_SECRET`, `APP_URL`, `ALLOWED_ORIGINS` (fail-fast). CORS ограничен `ALLOWED_ORIGINS`, включён rate limit (глобально 300/мин, AI-роуты 20/мин, auth 20/мин), тела запросов ≤64 КБ и валидируются Zod-схемами. Сессии хранятся в Postgres (переживают рестарты и работают с несколькими инстансами). Webhook YooKassa перепроверяется обратным запросом к API YooKassa перед активацией подписки; истёкшие подписки лениво понижаются до `start`.

### Тесты и проверки
```bash
pnpm test            # юнит-тесты доменных алгоритмов (vitest)
pnpm typecheck       # tsc по всем пакетам
pnpm --filter @fit/web build   # production-сборка SPA

# браузерные проверки (нужен playwright: pnpm add -D playwright)
pnpm dev:web &        # в соседнем терминале, MOCK-режим
pnpm check:boot       # старт: нет ли в <head> ссылок на чужие домены
pnpm check:bundle     # СОБРАННАЯ версия запускается (dev-сервер не нужен)
pnpm check:embedded   # запуск в чужом iframe с запретом хранилищ — как Telegram Web
pnpm check:layout     # вёрстка: что вылезло за края, на 320/360/390/420 px
pnpm check:contrast   # контраст текста по WCAG, обе темы

# изоляция клиентов — проверка на живой тестовой базе (не на боевой!)
DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
DATABASE_URL=postgresql://... pnpm check:access
DATABASE_URL=postgresql://... pnpm check:packages   # пакеты: любое число занятий, способ списания
DATABASE_URL=postgresql://... pnpm check:live       # тренер начал тренировку — клиент видит

# напоминания — проверка на живой тестовой базе (не на боевой!)
DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-reminders.ts
```
`check:layout` появился после того, как на экране тренировки кнопка «отметить
подход» уезжала за правый край: такие вещи плохо ловятся глазами, особенно на
ширинах, которых нет под рукой. `check:contrast` — после того, как в светлой
теме нашлось 171 место ниже нормы (мелкий серый 2.9:1, акцент как текст 1.6:1).
`check:embedded` — после дня, потраченного на чёрный экран у живого пользователя:
Telegram Web открывает мини-апп в iframe с чужого домена, браузер запрещает там
localStorage, и обращение к нему БРОСАЕТ. Исключение на верхнем уровне модуля
убивало приложение до монтирования React. Ни dev-режим, ни обычная загрузка
страницы этого не воспроизводят. `check:bundle` — после того, как разрезание бандла на куски уронило приложение
с «Cannot read properties of undefined (reading createContext)»: в dev-режиме
всё было зелено, потому что там код не режется. Он же проверяет, что приложение
переживает обрыв закачки. `check:boot` — после того, как мини-апп открылся чёрным окном: в `<head>` стояли
`<link>` на fonts.googleapis.com и `<script>` на telegram.org, оба блокируют
отрисовку, а в РФ отвечают через раз. Теперь шрифты свои, а SDK — из бандла;
проверка падает, если кто-то снова добавит внешнюю ссылку в шапку.

## Переменные окружения (`.env.example`)
- `DATABASE_URL` — Postgres.
- `TELEGRAM_BOT_TOKEN` — для валидации `initData` подписи и уведомлений. Пусто в dev → демо-тренер.
- `ANTHROPIC_API_KEY` — Claude. Пусто → детерминированный движок (тот же контракт structured JSON).
- `VITE_API_MODE` — `mock` (по умолчанию) | `live`.
- `VITE_PREVIEW_TG_IDS` — кому показывать кнопку «Глазами клиента» (превью клиентского
  вида): Telegram-ID через запятую. Пусто → не видит никто. В проде задаётся
  **переменной** GitHub `PREVIEW_TG_IDS` (Settings → Secrets and variables → Actions →
  вкладка Variables), не секретом: ID не тайна, а править его удобнее в переменных.
  Свой ID тренер видит на вкладке «Я» — карточка «Мой Telegram-ID», нажатие копирует.
- `CLOUDFLARE_API_TOKEN` — **только в GitHub Secrets**, не в `.env`. Им воркфлоу
  «Выложить фронт» деплоит мини-апп на Cloudflare Workers. Право: Workers Scripts → Edit.
  Если у токена доступ к нескольким аккаунтам, добавьте ещё `CLOUDFLARE_ACCOUNT_ID`.
- `REMINDERS_KEY` — общий секрет для `POST /reminders/run`. **Пусто → напоминания
  выключены**, ручка отвечает 404 (не 401: наружу не видно, что она существует).
  Тот же секрет кладётся в GitHub Secrets — оттуда раз в час приходит запрос,
  см. `.github/workflows/reminders.yml`.
- `REMINDERS_LEAD_MINUTES` — за сколько минут до старта напоминать (по умолчанию 120).
- `APP_TIMEZONE` — пояс для подписи времени в напоминании (по умолчанию `Europe/Moscow`).
  Отдельного пояса у тенанта нет, поэтому он один на всё приложение.

## Ключевые алгоритмы (1:1 со спекой, `packages/domain`)
- **e1RM (Epley):** `weight × (1 + reps/30)` (+ Brzycki, predicted reps).
- **Цвет готовности:** `hue = score≤40 ? score/40×25 : 25 + (score−40)/60×105`; `hsl(hue 72% 48%)` (dark) / `hsl(hue 66% 43%)` (light); `null → idle`. Статусы: ≥75 «Восстановлена», ≥40 «Частично», иначе «Утомлена».
- **Дельта %:** по e1RM лучшего сделанного подхода против прошлой тренировки.
- **Калории:** `(5·3.5·bodyKg/200)·(sec/60) + doneSets·6`, **вес тела — из профиля**.
- **AI-вес:** `base × styleMult × intensityMult`, округление до 2.5; число упражнений `clamp(round(min/13),3..9)`; утомлённые (<45) → меньше подходов + пометка.
- **Движок восстановления:** экспоненциальный спад усталости по RPE-факторам (06_AI_SYSTEM_SPEC), пересчёт при завершении тренировки.

## Фичи роста (LAUNCH_PLAN §4)

- **Пакеты тренировок** — «осталось N из M»: продажа пакета на профиле клиента (панель «Пакет тренировок»), автосписание занятия при завершении тренировки, предупреждение «пора продлить» при остатке ≤2.
- **Автоотчёт клиенту в Telegram** — после завершения тренировки: подходы, тоннаж, ккал, личные рекорды (e1RM vs прошлые тренировки), серия недель, остаток пакета. Шторка-отчёт для тренера + best-effort отправка клиенту в TG.
- **Шаблоны программ** — кнопка 📋 в тренировке сохраняет её как шаблон; на профиле клиента селектор 📋 запускает тренировку из шаблона (mock и live).
- **Голосовой ввод** — кнопка 🎙 у парсера («жим шестьдесят на восемь…»), Web Speech API ru-RU, graceful-скрытие если не поддерживается.
- **«Мой бизнес»** — кнопка 📊 на списке клиентов: выручка за месяц, занятия (с дельтой к прошлому), активные пакеты, «пора продлить пакет» (переход к продаже) и «риск ухода» (без тренировок ≥14 дн, кнопка «Напомнить» шлёт nudge в TG).
- **Live-контракт закрыт** — GET/PATCH workout, add-exercise, recent, progress (реальные замеры + e1RM-рекорды из тренировок), nutrition (demo).

## Заметки
- **Карта мышц** — data-driven SVG (контуры по мотивам `melihcolpan/MuscleMap`, MIT), male/female × спереди/сзади, подсветка по readiness той же шкалой, что «Сетка зон». Пол — из поля клиента `gender`.
- **Медиа упражнений** — в dev тянутся с зеркала `hasaneyldrm/exercises-dataset` (jsDelivr) с graceful-fallback; лицензия non-commercial → в проде хостить своё через `ExerciseTechniqueMedia`.
- **Питание** — демо-дневник (вне MVP-скоупа заказчика, помечено в UI).
- Роль (`owner/coach/client/admin`) — из авторизации, не из тумблера. Кнопка «Превью» в шапке — для просмотра клиентского вида владельцем.
