# Бесплатный деплой FitTrenerAI (0 ₽/мес)

Стек: **Neon** (Postgres, free) + **Render** (API, free) + **Cloudflare Pages** (фронт, free).
Ни один сервис не требует карты. Общая стоимость: **0 ₽/мес**.

> Компромисс бесплатного тарифа: API на Render «засыпает» после 15 минут без запросов,
> первый запрос после сна отвечает ~30–60 сек. Для беты терпимо; при первых платящих
> тренерах — переезд на VPS за ~300 ₽/мес (см. вариант B в LAUNCH_PLAN).

## 1. База данных — neon.tech (≈3 мин)
1. Зарегистрируйся на https://neon.tech (через GitHub).
2. Create project → регион EU (Frankfurt) → скопируй **Connection string**
   (вида `postgresql://user:pass@ep-xxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`).

## 2. API — render.com (≈5 мин)
1. Зарегистрируйся на https://render.com (через GitHub).
2. New → **Blueprint** → выбери репозиторий `fittrenerai` (Render прочитает `render.yaml`).
3. Заполни секреты, которые он спросит:
   - `DATABASE_URL` — строка из Neon (шаг 1)
   - `TELEGRAM_BOT_TOKEN` — токен бота
   - `APP_URL` и `ALLOWED_ORIGINS` — пока поставь `https://placeholder.pages.dev`, обновишь после шага 3
   - `ANTHROPIC_API_KEY` — можно оставить пустым (работает детерминированный AI)
4. Deploy. Миграции применятся автоматически при старте контейнера.
5. Запомни URL сервиса: `https://fittrenerai-api.onrender.com` (проверь `/health`).
6. Один раз засеять справочники (мышцы/упражнения/планы): локально
   `DATABASE_URL="<строка из Neon>" pnpm db:seed` из папки `app/`.

## 3. Фронт — Cloudflare Pages (≈5 мин)
1. Зарегистрируйся на https://dash.cloudflare.com → Workers & Pages → Create → Pages →
   Connect to Git → репозиторий `fittrenerai`.
2. Настройки сборки:
   - **Root directory:** `app`
   - **Build command:** `corepack enable && pnpm install && pnpm --filter @fit/web build`
   - **Build output directory:** `apps/web/dist`
   - **Environment variables:**
     - `VITE_API_MODE` = `live`
     - `VITE_API_URL` = URL API из шага 2
     - `NODE_VERSION` = `22`
3. Deploy → получишь `https://<имя>.pages.dev`.
4. Вернись в Render и обнови `APP_URL` и `ALLOWED_ORIGINS` на этот URL.

## 4. Привязка Telegram Mini App (≈3 мин)
В @BotFather:
1. `/mybots` → @FitTrenerAI_Bot → **Bot Settings → Menu Button** → указать URL фронта.
2. `/newapp` → выбрать бота → название/описание/иконка → Web App URL = URL фронта.
3. Webhook бота (инвайты клиентов): открой в браузере
   `https://api.telegram.org/bot<ТОКЕН>/setWebhook?url=<URL API>/telegram/webhook`

## 5. Проверка
- Открой бота на телефоне → кнопка меню → приложение открывается, вход по Telegram работает.
- Добавь клиента → «Пригласить» → перейди по ссылке вторым аккаунтом.

## Что НЕ входит в бесплатный вариант
- **Приём платежей YooKassa** — подключается позже теми же env (`YOOKASSA_*`), код готов.
- **Кастомный домен** — необязателен (pages.dev/onrender.com уже с HTTPS). Свой `.ru` ~250 ₽/год.

## Когда переезжать на платное (~300 ₽/мес)
Как только появится первый платящий тренер или сон API начнёт мешать демо:
VPS Timeweb/Beget (~250–350 ₽/мес) — всё в одном Docker Compose, без сна, латентность РФ.
