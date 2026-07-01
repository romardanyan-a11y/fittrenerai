# AI Coach OS — Platform Strategy

## Решение

Первая версия продукта должна быть:

> Telegram Mini App + Web/PWA на общей кодовой базе.

Это значит, что приложение технически является web-приложением, но основной вход для РФ/СНГ-аудитории — через Telegram.

---

## Почему Telegram Mini App first

### Плюсы

- Не нужно устанавливать приложение.
- Telegram привычен для РФ/СНГ-аудитории.
- Можно запускать продукт через бота.
- Удобные уведомления через Telegram Bot API.
- Быстрый onboarding.
- Легко отправлять клиентам приглашения и отчёты.
- Быстрее MVP, чем native mobile app.

### Минусы

- Ограничения UX по сравнению с native app.
- Неидеальный offline mode.
- Меньше контроля над push/фоновой работой.
- Камера/видео/health integrations сложнее.
- Оплата цифровых услуг внутри Telegram может требовать Telegram Stars.

---

## Архитектурное правило

Нельзя делать Telegram-only архитектуру.

Правильно:

```text
Core Backend
  ├── Auth
  ├── Clients
  ├── Workouts
  ├── AI
  ├── Billing
  ├── Analytics
  └── Notifications

Clients:
  ├── Telegram Mini App
  ├── Web/PWA
  └── Native App later
```

Неправильно:

```text
Telegram Bot содержит всю бизнес-логику
```

Бот должен быть только каналом:

- login;
- notifications;
- deep links;
- quick actions;
- support.

---

## Client apps

### 1. Telegram Mini App

Primary MVP client.

Функции:

- dashboard;
- clients;
- workout session;
- AI generate;
- text parser;
- billing screen;
- settings.

### 2. Web/PWA

Fallback и удобный кабинет.

Функции:

- same app at app.domain.ru;
- удобнее для аналитики;
- админка;
- настройки;
- billing;
- reports.

### 3. Native app later

React Native / Expo можно добавить после product-market validation.

Когда нужен native app:

- тренеры используют продукт каждый день;
- нужен offline-first;
- нужен продвинутый voice/video;
- нужны push;
- нужны Apple Health / Google Fit;
- нужен более быстрый UX.

---

## Telegram auth

Telegram Mini App передаёт initData. Backend должен:

1. принять initData;
2. проверить подпись;
3. найти или создать user;
4. создать session/JWT;
5. связать user с tenant.

Нужно хранить:

- telegram_user_id;
- username;
- first_name;
- last_name;
- photo_url optional;
- auth_date.

---

## Telegram bot

Bot functions:

- `/start`;
- open Mini App button;
- invite client link;
- subscription reminders;
- workout reminders;
- report ready;
- payment success/fail;
- support.

---

## Deep links

Examples:

```text
https://t.me/ai_coach_os_bot/app?startapp=client_123
https://t.me/ai_coach_os_bot/app?startapp=workout_456
```

Backend должен валидировать доступ, а не доверять startapp параметру.

---

## Offline strategy

Для MVP:

- сохранять текущую тренировку локально в browser storage;
- sync при восстановлении сети;
- показывать sync status.

Later:

- service worker;
- local DB IndexedDB;
- conflict resolution.

---

## UI principles for Telegram Mini App

- Mobile-first.
- Большие кнопки.
- Минимум таблиц.
- Основные действия внизу экрана.
- Быстрый workout screen.
- Не перегружать AI-текстами.
- Всегда показывать “прошлый результат” рядом с текущим вводом.
- Подтверждение AI-парсинга одним тапом.

---

## Technique media in Telegram

Telegram Mini App + bot should support a future workflow where coach/client videos
or Telegram video notes (“кружки”) are attached to concrete workout sets.

Product intent:

- During a session, coach can send a video/video note to the client or receive one from the client.
- The system links that media to the exact exercise/set, so future sessions can compare technique over time.
- This is a coaching memory feature first; AI technique analysis is optional and later.

Implementation direction:

- Telegram bot receives video/video_note messages and creates pending media records.
- Mini App lets the trainer attach pending media to the latest set or choose another set manually.
- Telegram `file_id` should be stored as metadata, but long-term paid storage should copy the file to our object storage.
- Keep media attachment independent of Telegram where possible, so Web/PWA uploads can use the same backend model.

## Exercise technique knowledge base

The app should also support coach-owned reference videos for correct exercise
technique. These are not attached to a client set; they belong to the exercise
library.

Product intent:

- Coach can maintain a curated technique library.
- Paid clients can be invited to a private Telegram channel after subscription.
- Tapping an exercise can open the exact Telegram post with the reference video, or play the video in-app when storage is configured.

Implementation direction:

- Store reference media in `ExerciseTechniqueMedia`.
- Keep Telegram post URLs/message metadata and optional storage metadata.
- Show the primary reference video in exercise search and workout exercise cards.
- Later add admin tooling to publish/link Telegram channel posts automatically.

---

## Platform roadmap

### Phase 1

Telegram Mini App + Web/PWA same codebase.

### Phase 2

PWA improvements:

- installable;
- offline workout draft;
- desktop analytics.

### Phase 3

Native mobile app:

- React Native;
- camera/video;
- offline-first;
- push;
- integrations.

---

## Official docs to verify during implementation

- Telegram Mini Apps: https://core.telegram.org/bots/webapps
- Telegram Bot Payments: https://core.telegram.org/bots/payments
- Telegram Stars digital goods: https://core.telegram.org/bots/payments-stars
- Telegram Bot Features payments note: https://core.telegram.org/bots/features
