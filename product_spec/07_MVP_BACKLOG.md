# AI Coach OS — MVP Backlog

## Epic 1 — Project setup

### TASK 1.1 Repo setup

- Create Next.js project.
- Add TypeScript.
- Add Tailwind.
- Add shadcn/ui.
- Add ESLint/Prettier.
- Add env validation.

### TASK 1.2 Database setup

- Add PostgreSQL.
- Add Prisma.
- Create initial schema.
- Add migrations.
- Add seed script.

### TASK 1.3 App shell

- Layout.
- Navigation.
- Loading states.
- Error states.
- Mobile-first UI.

---

## Epic 2 — Auth and tenant

### TASK 2.1 Telegram auth

- Implement `/auth/telegram`.
- Validate Telegram initData.
- Create/find user.
- Create tenant for new coach.
- Create session.

### TASK 2.2 Email auth fallback

- Register.
- Login.
- Logout.
- Password hash.

### TASK 2.3 Tenant middleware

- Resolve current tenant.
- Protect routes.
- Add tenant filter helpers.

---

## Epic 3 — Clients

### TASK 3.1 Client list

- GET /clients.
- UI list.
- Search.
- Empty state.

### TASK 3.2 Create client

- Form.
- Validation.
- Save.
- Redirect to profile.

### TASK 3.3 Client profile

- Overview.
- Notes.
- Goal.
- Experience level.
- Recent workouts.

### TASK 3.4 Client constraints

- Add injury/limitation/preference.
- Active/inactive.
- Show warnings.

---

## Epic 4 — Exercise DB

### TASK 4.1 Seed muscle groups

- Create muscle seed.
- RU/EN names.

### TASK 4.2 Seed exercises

- 100–200 exercises.
- Aliases.
- Muscles.
- Equipment.

### TASK 4.3 Exercise search

- Search by name/alias.
- Filter by equipment.
- Return muscles.

---

## Epic 5 — Workout logging

### TASK 5.1 Create workout

- POST workout.
- Draft/planned/in_progress statuses.

### TASK 5.2 Add exercise to workout

- Exercise search modal.
- Add planned sets/reps/weight.

### TASK 5.3 Add set

- Add actual weight/reps/RPE.
- Mark complete.
- Fast mobile UI.

### TASK 5.4 Complete workout

- Set completed_at.
- Trigger readiness recalculation.
- Trigger PR detection.

### TASK 5.5 Workout history

- List workouts.
- Workout detail.

---

## Epic 6 — Progress and calculators

### TASK 6.1 e1RM formulas

- Epley.
- Brzycki.
- Unit tests.

### TASK 6.2 Exercise history endpoint

- Last 5 performances.
- Best set.
- Best e1RM.
- Times performed.

### TASK 6.3 Recommendation v1

- Rule-based recommendation.
- Reason text.
- Edge cases.

### TASK 6.4 Progress UI

- Exercise history modal.
- Client progress tab.

---

## Epic 7 — AI text parser

### TASK 7.1 Parser schema

- Zod schema.
- Validation.
- Error handling.

### TASK 7.2 AI prompt

- RU-first prompt.
- Candidate exercises.
- Strict JSON.

### TASK 7.3 Parse endpoint

- POST /ai/parse-workout-text.
- Log AI request.
- Return parsed JSON.

### TASK 7.4 Confirmation UI

- Show parsed exercises.
- Allow edits.
- Save to workout.

### TASK 7.5 Parser eval cases

- Add test dataset.
- Track accuracy.

---

## Epic 8 — Recovery engine

### TASK 8.1 Exercise-muscle contribution

- Ensure exercises have muscle contributions.

### TASK 8.2 Fatigue calculation

- Implement deterministic model.
- Unit tests.

### TASK 8.3 Readiness endpoint

- GET /clients/:id/readiness.

### TASK 8.4 Readiness UI

- Muscle list.
- Colors/status.
- Explanation.

---

## Epic 9 — AI workout generator

### TASK 9.1 Context builder

- Client profile.
- Constraints.
- Recent workouts.
- Readiness.
- Exercise candidates.
- Coach preferences.

### TASK 9.2 Generator prompt

- Strict JSON.
- Safety.
- Use candidates only.

### TASK 9.3 Validation

- Exercise IDs.
- Constraints.
- Load jumps.
- Volume.
- Readiness.

### TASK 9.4 Review UI

- Generated workout screen.
- Edit.
- Approve.
- Start.

---

## Epic 10 — Billing

### TASK 10.1 Plans and entitlements

- Plan table.
- Entitlement checks.
- Free/Pro/Studio.

### TASK 10.2 YooKassa checkout

- Create payment.
- Redirect/confirmation URL.
- Store payment.

### TASK 10.3 YooKassa webhook

- Idempotency.
- Payment success.
- Activate subscription.
- Payment failure.

### TASK 10.4 Recurring payments

- Save payment method.
- Renewal job.
- Failure handling.

### TASK 10.5 Billing UI

- Current plan.
- Upgrade.
- Usage.

---

## Epic 11 — Telegram Mini App

### TASK 11.1 Bot setup

- /start.
- Open app button.
- Deep links.

### TASK 11.2 Mini App SDK

- init data.
- theme.
- viewport.
- main button optional.

### TASK 11.3 Telegram notifications

- workout reminders;
- payment success/failure;
- report ready.

---

## Epic 12 — Polish and launch

### TASK 12.1 Landing page

- Clear positioning.
- Pricing.
- CTA Telegram.

### TASK 12.2 Onboarding

- Add first client.
- Demo client.
- First workout.

### TASK 12.3 Analytics

- PostHog/Mixpanel.
- Activation funnel.

### TASK 12.4 Error tracking

- Sentry.
- AI logs.
- Billing logs.

### TASK 12.5 Beta launch

- 5–10 trainers.
- Feedback form.
- Weekly iteration.

---

## Future Epic — Set technique media archive

Goal:

- Привязать видео, кружки и другие медиа к конкретным подходам, чтобы тренер и клиент могли через месяцы открыть прошлый подход и сравнить технику.
- Первичная ценность — история техники и контекст тренерской обратной связи, а не автоматический AI-анализ.

### TASK M.1 Media model

- Add `WorkoutSetMedia` linked to `WorkoutSet`.
- Store media source: `coach_upload`, `client_upload`, `telegram_video`, `telegram_video_note`, `external_url`.
- Store Telegram metadata when media comes from Telegram: `file_id`, `unique_file_id`, message/chat identifiers if available.
- Store storage metadata: provider, object key, mime type, duration, size, thumbnail.
- Store author role/user and optional caption.

### TASK M.2 Telegram intake

- Coach sends video/video note while a workout is active.
- Client sends video/video note to bot.
- Bot creates a pending media item and suggests linking it to the latest active set/exercise.
- Trainer can manually attach pending media to any workout set.

### TASK M.3 Set detail UI

- Show media chips/thumbnails on every set.
- Open set media timeline.
- Add trainer note: “колени внутрь”, “спина округляется”, “лучше контроль эксцентрики”.
- Filter by exercise to compare technique across dates.

### TASK M.4 Storage strategy

- Do not rely on Telegram as the only long-term media storage.
- Download Telegram media server-side and copy to object storage for paid plans.
- Keep Telegram `file_id` as metadata, not as the source of truth.
- Add retention/limits by plan.

### TASK M.5 Later AI assist

- Optional future feature: AI summary of visible technique cues.
- Must remain coach-confirmed, because technique feedback is safety-sensitive.

## Future Epic — Exercise technique knowledge base

Goal:

- Хранить эталонные видео техники по каждому упражнению и показывать их из поиска/тренировки.
- Поддержать сценарий закрытого Telegram-канала: после подписки клиент вступает в канал, а упражнение открывает конкретный пост с видео.

### TASK K.1 Exercise media model

- Add `ExerciseTechniqueMedia` linked to `Exercise`.
- Store source: `external_video`, `telegram_post`, `telegram_video`, `storage_video`.
- Store Telegram post URL/chat/message metadata and storage metadata for future in-app playback.
- Mark one media item as primary per exercise.

### TASK K.2 Knowledge base UI

- Show “Эталон техники” in exercise search results and active workout exercise cards.
- Later add a full exercise detail screen with video, cues, mistakes, regressions, progressions.

### TASK K.3 Telegram channel workflow

- Coach uploads/publishes technique videos to a private channel.
- Admin links exercise records to channel message URLs.
- After subscription, client can open the exact message from the Mini App.

### TASK K.4 In-app playback

- For paid plans, copy videos to object storage and play inside the app.
- Keep Telegram links as a distribution channel, not the only source of truth.
