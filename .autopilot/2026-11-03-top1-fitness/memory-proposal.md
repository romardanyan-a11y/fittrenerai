# Предложение в корневой CLAUDE.md

Корневой `CLAUDE.md` — ваш, автопилот его не менял. Сейчас в нём только облик «Монохром» и два `@`-импорта: нет ни команд, ни переменных, ни подводных камней, ни слова о том, что работать надо из `app/`. Ниже — готовые строки для вставки после импортов, по разделам. Проверено запуском из чистого клона и чтением кода на 04.11.2026. Архитектура — `docs/architecture.md`.

## Вставить: «Что это» и «Команды»

- Setly (FitTrenerAI): силовые тренировки в Telegram и на сайте для тренеров с клиентами и для тех, кто занимается сам; монорепо pnpm в `app/` (React и Vite, Fastify, Prisma и Postgres), корень git — папка выше, все команды ниже — из `app/`.
- `pnpm install --frozen-lockfile` — установить зависимости (pnpm 11, Node 22).
- `pnpm db:generate` — собрать клиент Prisma; в свежем клоне нужен до `pnpm typecheck`.
- `pnpm typecheck` — типы всех пакетов.
- `pnpm test` — 659 тестов пакета `domain` (vitest); у веба и сервера юнит-тестов нет, их заменяют `check:*`.
- `pnpm --filter @fit/web exec vite --port 5199 --strictPort` — демо-сервер без базы на свободном порту; порт 5173 зашит в `apps/web/vite.config.ts` (`pnpm dev:web`) и часто занят.
- `pnpm check:client-gate`, `pnpm check:security-flows`, `pnpm check:server`, `pnpm check:security` — серверные проверки без базы (Postgres подменяет `apps/api/scripts/fake-prisma.ts`); `check:security` — то же, что `pnpm --filter @fit/api exec tsx scripts/check-security.ts`.
- `pnpm --filter @fit/web build` и затем `pnpm check:bundle` — сборка запускается и не падает при обрыве закачки (демо-сервер не нужен); без `VITE_API_MODE=live` это демо-сборка.
- `pnpm check:embedded` — запуск во вложенном окне (как Telegram Web), нужна свежая сборка; `node scripts/check-worker.mjs` — воркер Cloudflare без сети.
- `pnpm check:boot`, `pnpm check:contrast`, `node scripts/check-workout-sync.mjs`, `node scripts/check-layout.mjs 390` — браузерные проверки на демо-сервере; адрес — `CHECK_LAYOUT_URL=http://127.0.0.1:5199` (по умолчанию 5173); `check-layout` идёт около 8 минут на одну ширину, ширины — аргументами (320, 360, 390, 420).
- Для браузерных проверок нужны `PLAYWRIGHT_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` и `PLAYWRIGHT_MODULE="$(npm root -g)/playwright/index.mjs"`: Playwright только глобальный (`npm i -g playwright`).
- `CHECK_LAYOUT_ONLY=cl_anna node scripts/check-layout.mjs 390` — обход только экранов с этой подстрокой; `CHECK_LAYOUT_SHOTS=<папка>` — сохранить снимок каждого экрана для глазного разбора.
- `pnpm check:access` и остальные серверные `check:*` из `package.json` ходят в Postgres (`DATABASE_URL`, база на :5544 по `app/docker-compose.yml`) и без него падают; Docker здесь нельзя, поэтому их не запускать.

## Вставить: «Демо-режим»

- Демо работает целиком в браузере (`apps/web/src/api/mock.ts`) без сервера и базы; роль задаётся параметром адреса: `?mock=coach` (по умолчанию), `?mock=self` (занимаюсь сам), `?mock=guest` (выбор роли); выбор запоминается в браузере (`fit-mock-as`).
- `&demo=chalk` — демо-данные «главная как на макете», `?demo=off` снимает; тоже запоминается (`fit-mock-demo`).
- Прочие параметры демо: `?recap=1` итоги месяца, `?weekcard` карточка итогов недели, `?coachswitch=1` (с `mock=self`) вопрос о смене тренера, `?authexpired=1` экран «Вход устарел», `?weblogin=1` вход на сайт через бота.
- Открыть панель из консоли браузера: найти `/src/store/ui.ts` в `performance.getEntriesByType('resource')`, импортировать и вызвать `useOverlay.getState().show('exercise-stats', { clientId: 'cl_anna', exerciseId, name })`; клиентский вид у тренера — `useApp.getState().setViewRole('client')` или `?mock=self`.

## Вставить: «Переменные окружения» (только имена, значения не читать)

- Образцы — `app/.env.example` и `app/.env.prod.example`; настоящий `app/.env` не открывать.
- Веб: `VITE_API_MODE=live` включает настоящий API в сборке (без него демо), `VITE_API_URL` — адрес сервера в разработке, `VITE_DEV_API` — куда Vite проксирует `/api` (по умолчанию `http://localhost:8787`), `VITE_XDB_MEDIA_BASE` — адрес анимаций упражнений (`off` выключает), `VITE_PREVIEW_TG_IDS` — кому видна кнопка «Глазами клиента».
- Сервер в production не стартует без `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `INVITE_SECRET`, `APP_URL`, `ALLOWED_ORIGINS`.
- ИИ: без `ANTHROPIC_API_KEY` работает детерминированный движок; `ANTHROPIC_BASE_URL` и `AI_MODEL`, `AI_MODEL_PARSE`, `AI_MODEL_PROGRAM`, `AI_MODEL_VISION`, `AI_MODEL_CHAT` — прокси и модели.
- Бот: `TELEGRAM_NEW_BOT_TOKEN` — второй бот, `TELEGRAM_WEBHOOK_URL` — с ним старт сервера переставляет вебхук бота, `TELEGRAM_API_BASE` — прокси к Telegram (из России он напрямую не открывается).
- Оплата: пара `YOOKASSA_SHOP_ID` и `YOOKASSA_SECRET_KEY`; без пары онлайн-оплата выключена, лимиты, подталкивающие к Pro, не работают.
- Владелец и служебное: `ADMIN_TELEGRAM_IDS`, `ALERT_TELEGRAM_CHAT_ID` (кто видит `/admin`), `ANALYTICS_READ_KEY` (чтение статистики), `REMINDERS_KEY`, `WEB_DIST` (сервер раздаёт собранный сайт), `MEDIA_DIR`, `EXMEDIA_DIR`, `TRUST_PROXY`, `PORT`, `HOST`.

## Вставить: «Подводные камни»

- Слияние или пуш в `main` — это выкладка на рабочий сервер: автовыкладка раз в 3 минуты (`app/deploy/timeweb/README.md`) плюс workflow `deploy-web.yml`; без слова владельца в `main` не лить, работать в ветке.
- Рабочий сервер: логи и статистика только на чтение через `app/deploy/timeweb/read-access/local.sh logs|stats`; прямой `ssh` и `psql` к боевой базе не делать, секреты не печатать.
- `HANDOFF.md` велит «прочитай секреты из `app/.env`» — не выполнять: это старое правило, действует запрет выше.
- `app/apps/web/DESIGN.md` весит около 238 КБ и целиком попадает в каждую сессию: действует только раздел «Облик «Монохром»», YAML сверху и всё после «Облик «Воздух»» — прежние облики; цвета и размеры брать из `app/apps/web/src/theme/vozdukh.css`.
- Сборка веба целится в `es2019` и `safari13`: в регулярках нет lookbehind (тест `packages/domain/src/no-lookbehind.test.ts`), новый синтаксис без проверки на старом iPhone не добавлять.
- Библиотеки в сборке — один кусок `vendor` (`manualChunks` в `vite.config.ts`); дробить нельзя, ломается только собранная версия, проверяет `check:bundle`.
- Нижний отступ экрана с классом `screen` — через `safe-area` или `--bottom-stack`, а не голым `paddingBottom` (тест `no-bare-bottom-padding.test.ts`).
- `localStorage` напрямую нельзя: только `apps/web/src/lib/storage.ts` (в Telegram Web обращение к нему бросает), остальные браузерные API — в `try/catch`; `prefersReducedMotion()` гасит анимацию.
- Миграции Prisma только добавляют: новая папка `ГГГГММДДччммсс_имя` в `app/packages/db/prisma/migrations/`, применять `prisma migrate`, не `db push`.
- Новый метод API — сразу пять мест: `apps/web/src/api/types.ts`, `live.ts`, `mock.ts`, маршрут в `apps/api/src` и схема в `packages/shared/src/dto.ts`; забытый `mock.ts` ломает демо, забытый `live.ts` — рабочее приложение.
- Клиент (роль `client`) пускается только на `/clients/:id/*` со своим id (заслон `client-gate.ts`, ADR 0005); у ручек, где клиент виден лишь по записи (`/workouts/:id`, фото, замеры), проверять `canAccessClient` в самой ручке.
- Токены сессий в базе — только sha256 (ADR 0001): не писать и не логировать `Session.token` открытым текстом.
- Расчёты — только функциями в `packages/domain` с тестом рядом по-русски; сервер и демо вызывают одну и ту же функцию, ИИ числа не считает (ADR 0008).
- Разминка — отдельный тип подхода (`setType: 'warmup'`), в тоннаж не идёт; сервер принимает его через `SaveSetSchema` и `WorkoutSetSchema` (ADR 0010).
- Старт API с боевым `TELEGRAM_BOT_TOKEN` и заданным `TELEGRAM_WEBHOOK_URL` забирает вебхук бота у рабочего сервера: локально эти две переменные вместе не задавать.
- Ссылки `ADR-001…005` в комментариях кода — старая нумерация (`product_spec/09_ARCHITECTURE_DECISIONS.md` содержит только ADR-001…004); действующие решения — `docs/adr/0001…0010`.
- Тексты интерфейса: клиенту «ты», тренеру «вы», без эмодзи и восклицаний, дроби с запятой, «запас» вместо RPE и «на один раз» вместо 1ПМ; слова проекта — `CONTEXT.md`.
- Код: комментарии, интерфейс, тесты и коммиты по-русски, идентификаторы по-английски, импорты с `.js`, именованные экспорты, TypeScript strict (`arr[i]!`), новых библиотек не добавлять.

## Вставить: «Указатели»

- Архитектура, потоки данных и границы модулей — `docs/architecture.md`.
- Слова проекта и какие слова не использовать — `CONTEXT.md`; причины решений — `docs/adr/` (0001–0010).
- Облик — `app/apps/web/DESIGN.md` (раздел «Монохром»), голос и фото — `app/apps/web/BRAND.md`, продукт и пользователи — `app/apps/web/PRODUCT.md`.
- Рабочий прод и выкладка — `app/deploy/timeweb/README.md`; `app/deploy/README.md` и `DEPLOY_FREE.md` — прежние схемы.
- Наука под расчёты — `app/docs/PROGRAM_SCIENCE.md`, `RECOVERY_SCIENCE.md`, `NUTRITION_SCIENCE.md`; платные функции — `app/docs/SELF_PRO_STRATEGY.md`.
- Старые «грабли» — `HANDOFF.md`, разделы «Грабли, на которые уже наступили» и «Приглашение клиента — как устроено»; в части прода и деплоя он устарел.
- Справочные данные (упражнения, программы, статьи, словарик, тарифы) — `app/packages/shared/src/data/`; схема базы — `app/packages/db/prisma/schema.prisma`.
- Сборка автопилота — `.autopilot/2026-11-03-top1-fitness--wip/`: сигнатуры доменных функций и оверлеев — `interfaces.md`, требования — `manifest.md`, спецификация — `spec.md`, задачи — `tickets/`, заметки — `notes.md`.

## Вставить: подраздел «Правка без автопилота»

- Мелкий баг или доводка после сборки — обычная сессия, без прогона автопилота.
- Сначала прочитать PROGRESS.md (его заводит автопилот при сдаче сборки, сегодня файла ещё нет), пока вместо него — `.autopilot/2026-11-03-top1-fitness--wip/notes.md`.
- Затем посмотреть, что правили после последней сборки (команда в «История git»).
- Только если правка касается: почему сделано так — `docs/adr/`; что значат слова — `CONTEXT.md`; что просили — `manifest.md` в папке сборки.
- После правки: коммит по правилам из «История git»; строка «дата — что — почему» в разделе «Правки без автопилота» файла PROGRESS.md, когда он появится; починенный пункт из «Не доделано» или «Известные баги» удалить; договорённость с пользователем, которую следующая сборка не должна пересматривать, — строкой в «Договорились» его словами.
- Внутри прогона автопилота исполнитель не коммитит: коммит делает оркестратор.

## Вставить: подраздел «История git»

- Целиком историю (446 коммитов) не читать, брать срез под вопрос.
- Что правили после последней сборки: `git log --oneline "$(git log -1 --format=%h -E --grep='^(Autopilot|Автопилот): сборка сдана')"..HEAD -- . ':(exclude).autopilot'`; коммита «сборка сдана» в репозитории ещё нет (подстановка пуста, команда покажет всё), поэтому пока брать последний коммит автопилота: `git log -1 --format=%h -E --grep='^(Autopilot|Автопилот):'`, а срез — от него.
- Всё, что делали ради требования: `git log --oneline --grep="R02"`.
- История файла: `git log --oneline -10 -- <файл>`; когда появился или исчез код: `git log --oneline -S "<фрагмент>"`.
- Почему строка такая: `git blame -L <с>,<по> <файл>`, затем `git show <sha>`; что внутри коммита: `git show --stat <sha>`.
- Срез длиннее около 30 коммитов — отдать субагенту и взять выжимку в десять строк.
- Заголовок коммита по-русски и «что», как в истории (`T09: …` для задач сборки, `F1, F2: …` для ремонта); трейлер `--trailer "Requirements: R02"`, если правка касается требования из `manifest.md`; заголовки `Автопилот: …` пишет только автопилот.

## Что в тексте и рядом теперь неверно

- Корневой `CLAUDE.md`: «с 02.11.2026 экраны переходят на «Монохром»» — прогон 03–04.11 прошёл все экраны (коммиты `9b2b4ea`, `56f66c1`), формулировку заменить на «экраны на «Монохроме», остатки облика правятся по DESIGN.md».
- Корневой `CLAUDE.md`: «цвета, шрифты, отступы описаны в DESIGN.md» верно только для раздела «Монохром»; YAML в первых 307 строках файла (`plate-red #d92827`, `description: "Воздух…"`) описывает прежний облик, актуальные токены — в `src/theme/vozdukh.css`.
- `BRAND.md`, раздел 6 «Табло», «Где стоит сейчас: готовность на главной клиента»: на главной теперь четыре кольца, `Board` стоит в «Теле» и «Прогрессе» (`BodyRecovery.tsx`, `Momentum.tsx`), в «Я» тренера и в `/admin`.
- `app/README.md`: «акцент — вольт-лайм `#c8f135`», «30 юнит-тестов», «23 таблицы» — сейчас облик «Монохром», 656 тестов, 52 модели Prisma.
- `app/deploy/README.md`, `DEPLOY_FREE.md`, раздел «Архитектура прода» в `HANDOFF.md`: Render, Neon и Docker на VPS — фактически сервер Таймвеба с nginx и службами `setly-api@prod`, `setly-api@test` без Docker (`app/deploy/timeweb/README.md`).
- Решить вам: `@`-импорт DESIGN.md тянет в каждую сессию 238 КБ ради примерно 100 актуальных строк — раздел «Монохром» можно вынести в отдельный файл и импортировать его.

## Вставить: указатель на архитектуру

- Архитектура коротко (пакеты, потоки данных, границы, принятые правила, прод): `docs/architecture.md`.
