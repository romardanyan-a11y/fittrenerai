# AI Coach OS — API Spec

## General

Base URL:

```text
/api
```

Authentication:

- Telegram Mini App session;
- Web session/JWT;
- all tenant data must be scoped by tenant.

Response format:

```json
{
  "data": {},
  "error": null
}
```

Error format:

```json
{
  "data": null,
  "error": {
    "code": "CLIENT_NOT_FOUND",
    "message": "Client not found"
  }
}
```

---

## Auth

### POST /auth/telegram

Validates Telegram Mini App initData.

Request:

```json
{
  "initData": "raw telegram initData string"
}
```

Response:

```json
{
  "user": {
    "id": "uuid",
    "displayName": "Ivan",
    "telegramUserId": "123"
  },
  "tenant": {
    "id": "uuid",
    "name": "Ivan Coach"
  },
  "sessionToken": "token"
}
```

### POST /auth/register

Email/password fallback.

### POST /auth/login

### POST /auth/logout

---

## Clients

### GET /clients

Returns clients for current tenant/coach.

Query:

```text
?status=active&search=ivan
```

### POST /clients

Request:

```json
{
  "fullName": "Иван Петров",
  "experienceLevel": "beginner",
  "primaryGoal": "hypertrophy",
  "currentWeightKg": 82,
  "notes": "Новичок, тренируется 2 раза в неделю"
}
```

### GET /clients/:clientId

### PATCH /clients/:clientId

### DELETE /clients/:clientId

Soft delete or status archived.

### GET /clients/:clientId/summary

Returns:

- last workout;
- next planned workout;
- key PRs;
- readiness summary;
- recent notes.

### GET /clients/:clientId/progress

Returns:

- exercise progress;
- volume;
- e1RM history;
- PRs.

### GET /clients/:clientId/readiness

Returns readiness by muscle group.

---

## Exercises

### GET /exercises/search

Query:

```text
?q=жим&equipment=barbell
```

Response:

```json
{
  "items": [
    {
      "id": "uuid",
      "nameRu": "Жим лёжа",
      "nameEn": "Bench Press",
      "primaryMuscles": ["chest"],
      "equipment": ["barbell", "bench"]
    }
  ]
}
```

### GET /exercises/:exerciseId/history

Query:

```text
?clientId=uuid
```

Response:

```json
{
  "exerciseId": "uuid",
  "timesPerformed": 4,
  "lastPerformances": [],
  "bestSet": {},
  "bestE1rm": 63,
  "recommendation": {}
}
```

### GET /exercises/:exerciseId/alternatives

---

## Workouts

### GET /clients/:clientId/workouts

### POST /clients/:clientId/workouts

Create manual or draft workout.

Request:

```json
{
  "title": "Верх тела",
  "scheduledAt": "2026-06-22T18:00:00+03:00",
  "goal": "hypertrophy"
}
```

### GET /workouts/:workoutId

### PATCH /workouts/:workoutId

### DELETE /workouts/:workoutId

### POST /workouts/:workoutId/start

### POST /workouts/:workoutId/complete

Completes workout and triggers:

- readiness recalculation;
- PR detection;
- report generation optional;
- usage analytics.

---

## Workout exercises and sets

### POST /workouts/:workoutId/exercises

Request:

```json
{
  "exerciseId": "uuid",
  "orderIndex": 1,
  "plannedSets": 3,
  "plannedRepsMin": 8,
  "plannedRepsMax": 10,
  "plannedWeightKg": 50,
  "plannedRpe": 8,
  "restSeconds": 120
}
```

### PATCH /workout-exercises/:id

### DELETE /workout-exercises/:id

### POST /workout-exercises/:id/sets

Request:

```json
{
  "setIndex": 1,
  "actualWeightKg": 50,
  "actualReps": 8,
  "rpe": 8
}
```

### PATCH /workout-sets/:setId

### DELETE /workout-sets/:setId

---

## AI

### POST /ai/parse-workout-text

Request:

```json
{
  "clientId": "uuid",
  "workoutId": "uuid_optional",
  "text": "жим лёжа 50 на 8 три подхода, тяга блока 45 на 12 четыре подхода"
}
```

Response:

```json
{
  "parsed": {
    "exercises": [
      {
        "exerciseNameRaw": "жим лёжа",
        "matchedExerciseId": "uuid",
        "confidence": 0.94,
        "sets": [
          { "weightKg": 50, "reps": 8 },
          { "weightKg": 50, "reps": 8 },
          { "weightKg": 50, "reps": 8 }
        ]
      }
    ],
    "warnings": []
  }
}
```

### POST /ai/confirm-parsed-workout

Saves parsed data after coach confirmation.

### POST /ai/generate-workout

Request:

```json
{
  "clientId": "uuid",
  "durationMinutes": 60,
  "goal": "hypertrophy",
  "focus": "upper_body",
  "equipment": ["barbell", "dumbbells", "machines"],
  "notes": "Сегодня не грузить ноги"
}
```

Response:

```json
{
  "workout": {
    "title": "Верх тела — гипертрофия",
    "exercises": []
  },
  "warnings": [],
  "coachNotes": "Проверьте RPE после первого базового упражнения."
}
```

### POST /ai/recommend-load

Request:

```json
{
  "clientId": "uuid",
  "exerciseId": "uuid",
  "targetRepRange": [8, 10],
  "goal": "hypertrophy"
}
```

### POST /ai/generate-report

---

## Billing

### GET /billing/plans

### GET /billing/subscription

### POST /billing/create-checkout

Request:

```json
{
  "planCode": "pro_monthly",
  "provider": "yookassa"
}
```

Response:

```json
{
  "checkoutUrl": "https://...",
  "paymentId": "uuid"
}
```

### POST /billing/cancel

### POST /billing/webhooks/yookassa

### POST /billing/webhooks/stripe

---

## Telegram

### POST /telegram/webhook

Handles bot updates:

- start;
- open app actions;
- successful payments if Telegram provider used;
- commands.

### POST /telegram/send-notification

Internal/admin only or job-triggered.

---

## Reports

### GET /clients/:clientId/reports

### POST /clients/:clientId/reports

### GET /reports/:reportId

---

## Templates

### GET /templates

### POST /templates

### POST /templates/:templateId/apply

---

## Permissions

Every endpoint must check:

1. authenticated user;
2. tenant membership;
3. plan entitlements if paid feature;
4. client belongs to tenant;
5. coach can access client.
