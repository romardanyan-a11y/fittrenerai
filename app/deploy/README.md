# Setly на своём сервере

Всё приложение — база, сервер, сайт, HTTPS, напоминания бота, копии базы — на одном VPS в России.

## Зачем

- **Cloudflare.** С июня 2025 российские провайдеры (Ростелеком, МТС, МегаФон, Билайн, МГТС) обрывают соединения с Cloudflare после первых ~16 КБ. Сейчас и сайт (workers.dev), и сервер (onrender.com) идут через Cloudflare.
- **Скорость.** Сервер на Render в США, база в Neon во Франкфурте: каждый запрос к базе ≈145 мс через океан. На своём сервере база рядом — доли миллисекунды.
- **Сон.** Бесплатный Render засыпает через 15 минут, первый запрос после этого ждёт до минуты.
- Данные российских пользователей хранятся в России (152-ФЗ).

## Что делает владелец (≈15 минут и ≈1000 ₽/мес)

1. **Сервер.** Timeweb Cloud → «Облачные серверы» → создать:
   - Москва;
   - Ubuntu 24.04;
   - 2 vCPU, 2–4 ГБ памяти, 30–50 ГБ NVMe — около 600–900 ₽/мес;
   - в «SSH-ключи» вставить открытый ключ, который даст Claude.

   Записать IP сервера.
2. **Домен.** Купить домен (например, setlyapp.ru, getsetly.ru или setlyfit.ru) и в DNS добавить A-запись `@` → IP сервера.
3. **Секреты.** Когда Claude попросит — в терминале запустить `deploy/secrets.sh` (команду даст Claude) и вставить значения с Render → fittrenerai-api → Environment. Ввод скрыт, в чат ничего не попадает.
4. **После переезда:**
   - в BotFather у обоих ботов поменять адрес мини-аппа на `https://<домен>`;
   - в Render приостановить сервис fittrenerai-api (Settings → Suspend).

## Переезд — по шагам (делает Claude)

```bash
# 0. ключ для входа на сервер (открытую часть — владельцу, в Timeweb)
ssh-keygen -t ed25519 -f ~/.ssh/setly_vps -C setly-vps -N ""
cat ~/.ssh/setly_vps.pub
# в ~/.ssh/config: Host setly → HostName <IP>, User root, IdentityFile ~/.ssh/setly_vps

# 1. подготовка сервера: Docker с зеркалами Docker Hub, файрвол, подкачка
ssh setly 'bash -s' < app/deploy/server-setup.sh

# 2. код на сервер (без запуска)
app/deploy/push.sh setly --no-build

# 3. секреты — вводит владелец в своём терминале
ssh -t setly 'bash /opt/setly/app/deploy/secrets.sh'

# 4. собрать образы заранее, чтобы окно между копией базы и запуском было минутным
ssh setly 'cd /opt/setly/app && docker compose -f docker-compose.prod.yml build'
```

**Данные.** Лучше ночью, когда никто не тренируется: всё, что запишут в Neon между копией и запуском, на новый сервер не попадёт.

```bash
# 5. копия Neon → своя база, со сверкой числа строк (Neon только читается)
ssh setly 'bash /opt/setly/app/deploy/migrate-from-neon.sh'

# 6. запуск — сервер сам переводит вебхуки обоих ботов на новый адрес
app/deploy/push.sh setly
```

После запуска:

7. Проверить:
   - `https://<домен>/api/health` — версия коммита;
   - в логах `docker compose logs api` — «вебхук … зарегистрирован»;
   - бот отвечает на /start;
   - приложение открывается из бота.
8. Владелец: BotFather (адрес мини-аппа) и Suspend на Render. **До Suspend Render при любом перезапуске заберёт вебхуки себе обратно.**
9. В `wrangler.jsonc` добавить `"vars": { "NEW_ORIGIN": "https://<домен>" }` и `"keep_vars": true` (иначе выкладка воркера сотрёт переменные, заданные в панели Cloudflare) и закоммитить. Старый адрес начнёт уводить на новый, будильник Cloudflare замолчит.
10. В GitHub → Settings → Variables задать `API_URL=https://<домен>/api` для workflow напоминаний — или отключить его: на сервере свой будильник.

**Откат.** Render → Resume. Он сам переведёт вебхуки на себя при старте. В BotFather вернуть старый адрес, `NEW_ORIGIN` — пусто. Neon не менялся.

## Каждый день

- **Выложить новую версию:** `app/deploy/push.sh setly`. Это код из текущего коммита; `.env` и копии базы на сервере не трогаются.
- **Логи:** `ssh setly 'cd /opt/setly/app && docker compose -f docker-compose.prod.yml logs --tail=100 api'`.
- **Копии базы:**
  - лежат в `/opt/setly/backups`, каждый день в 03:00 МСК, хранятся 14 дней;
  - сделать сейчас: `docker compose -f docker-compose.prod.yml exec backup sh /backup.sh now`;
  - восстановить: `pg_restore -h db -U fit -d fittrenerai --clean --if-exists --no-owner <файл>` (изнутри контейнера `backup`).
- **Анимации упражнений:** сервер качает их с jsDelivr (запасной — GitHub) один раз и отдаёт с диска (`apps/api/src/exmedia.ts`). Проверка — `pnpm check:exmedia`.
