# AI Coach OS — Database Schema

## Principles

1. Every tenant-owned table must include `tenant_id`.
2. Use UUID primary keys.
3. Store planned and actual workout data separately.
4. Store AI raw input/output metadata for debugging, but avoid storing unnecessary sensitive prompts.
5. Keep exercise DB mostly global, but allow custom exercises per tenant later.
6. Keep billing provider-agnostic.

---

## Core tables

### tenants

```prisma
model Tenant {
  id        String   @id @default(uuid())
  name      String
  type      String   // solo_coach, studio, enterprise
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

### users

```prisma
model User {
  id              String   @id @default(uuid())
  email           String?  @unique
  passwordHash    String?
  displayName     String?
  telegramUserId  String?  @unique
  telegramUsername String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}
```

### tenant_memberships

```prisma
model TenantMembership {
  id        String   @id @default(uuid())
  tenantId  String
  userId    String
  role      String   // owner, coach, client, admin
  status    String   // active, invited, disabled
  createdAt DateTime @default(now())
}
```

### coach_profiles

```prisma
model CoachProfile {
  id              String   @id @default(uuid())
  tenantId        String
  userId          String
  bio             String?
  specialization  String[]
  defaultLanguage String   @default("ru")
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}
```

### clients

```prisma
model Client {
  id              String   @id @default(uuid())
  tenantId        String
  coachId         String
  userId          String?
  fullName        String
  birthDate       DateTime?
  sex             String?
  heightCm        Decimal?
  currentWeightKg Decimal?
  experienceLevel String?
  primaryGoal     String?
  notes           String?
  status          String   @default("active")
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}
```

### client_constraints

```prisma
model ClientConstraint {
  id          String   @id @default(uuid())
  tenantId    String
  clientId    String
  type        String   // injury, avoid_exercise, preference, limitation, note
  bodyPart    String?
  description String
  severity    String?
  active      Boolean  @default(true)
  createdAt   DateTime @default(now())
}
```

---

## Exercise DB

### exercises

```prisma
model Exercise {
  id              String   @id @default(uuid())
  slug            String   @unique
  nameRu          String
  nameEn          String
  movementType    String?
  movementPattern String?
  equipment       String[]
  difficulty      String?
  isUnilateral    Boolean  @default(false)
  isBodyweight    Boolean  @default(false)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}
```

### exercise_technique_media

Эталонные видео техники выполнения упражнения. Это база знаний тренера, не
история конкретного клиента.

```prisma
model ExerciseTechniqueMedia {
  id                   String   @id @default(uuid())
  exerciseId           String
  source               String
  status               String   @default("published")
  title                String?
  description          String?
  externalUrl          String?
  telegramChatId       String?
  telegramMessageId    Int?
  telegramMessageUrl   String?
  telegramFileId       String?
  telegramUniqueFileId String?
  storageProvider      String?
  storageKey           String?
  mimeType             String?
  durationSeconds      Int?
  isPrimary            Boolean  @default(false)
  sortOrder            Int      @default(0)
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt
}
```

Notes:

- `telegramMessageUrl` supports a private/paid Telegram channel with one post per exercise technique video.
- `externalUrl`/storage fields support in-app playback later.
- Keep this separate from `WorkoutSetMedia`, which stores client-specific technique history.

### exercise_aliases

```prisma
model ExerciseAlias {
  id         String @id @default(uuid())
  exerciseId String
  alias      String
  language   String?
}
```

### muscle_groups

```prisma
model MuscleGroup {
  id         String @id @default(uuid())
  slug       String @unique
  nameRu     String
  nameEn     String
  parentSlug String?
}
```

### exercise_muscles

```prisma
model ExerciseMuscle {
  id            String  @id @default(uuid())
  exerciseId    String
  muscleGroupId String
  involvement   String  // primary, secondary, stabilizer
  contribution  Decimal // 0..1
}
```

---

## Workouts

### workouts

```prisma
model Workout {
  id          String   @id @default(uuid())
  tenantId    String
  clientId    String
  coachId     String
  title       String?
  status      String   // draft, planned, in_progress, completed, cancelled, skipped
  scheduledAt DateTime?
  startedAt   DateTime?
  completedAt DateTime?
  source      String?  // manual, ai_generated, template, copied
  goal        String?
  notes       String?
  aiSummary   String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

### workout_exercises

```prisma
model WorkoutExercise {
  id               String   @id @default(uuid())
  tenantId         String
  workoutId        String
  exerciseId       String
  orderIndex       Int
  plannedSets      Int?
  plannedRepsMin   Int?
  plannedRepsMax   Int?
  plannedWeightKg  Decimal?
  plannedRpe       Decimal?
  restSeconds      Int?
  notes            String?
  createdAt        DateTime @default(now())
}
```

### workout_sets

```prisma
model WorkoutSet {
  id                String   @id @default(uuid())
  tenantId          String
  workoutExerciseId String
  setIndex          Int
  setType           String   @default("working")
  plannedWeightKg   Decimal?
  plannedReps       Int?
  actualWeightKg    Decimal?
  actualReps        Int?
  durationSeconds   Int?
  rpe               Decimal?
  rir               Decimal?
  restSeconds       Int?
  completed         Boolean  @default(false)
  notes             String?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
}
```

### workout_set_media — future

Media attachments linked to concrete sets. This is planned for Telegram video,
Telegram video notes (“кружки”), direct uploads, and external URLs.

```prisma
model WorkoutSetMedia {
  id              String   @id @default(uuid())
  tenantId        String
  workoutSetId    String
  clientId        String
  workoutId       String
  workoutExerciseId String
  source          String   // coach_upload | client_upload | telegram_video | telegram_video_note | external_url
  status          String   // pending | attached | failed | deleted
  authorUserId    String?
  authorRole      String?  // coach | client
  telegramFileId  String?
  telegramUniqueFileId String?
  telegramChatId  String?
  telegramMessageId String?
  storageProvider String?  // s3 | r2 | local | telegram_only
  storageKey      String?
  mimeType        String?
  sizeBytes       Int?
  durationSeconds Int?
  thumbnailKey    String?
  caption         String?
  coachNote       String?
  createdAt       DateTime @default(now())
  attachedAt      DateTime?
}
```

Notes:

- Telegram file identifiers are metadata, not guaranteed long-term storage.
- Paid/production plans should copy media to controlled object storage.
- AI technique feedback must be coach-confirmed and safety-gated.

---

## Analytics

### readiness_scores

```prisma
model ReadinessScore {
  id            String   @id @default(uuid())
  tenantId      String
  clientId      String
  muscleGroupId String
  score         Decimal
  status        String   // ready, partial, fatigued
  explanation   String?
  calculatedAt  DateTime @default(now())
}
```

### body_measurements

```prisma
model BodyMeasurement {
  id             String   @id @default(uuid())
  tenantId       String
  clientId       String
  measuredAt     DateTime
  weightKg       Decimal?
  bodyFatPercent Decimal?
  waistCm        Decimal?
  chestCm        Decimal?
  hipCm          Decimal?
  armCm          Decimal?
  thighCm        Decimal?
  notes          String?
}
```

---

## AI

### ai_requests

```prisma
model AiRequest {
  id            String   @id @default(uuid())
  tenantId      String
  userId        String?
  clientId      String?
  type          String   // parse_text, generate_workout, recommend_load, report
  inputHash     String?
  promptVersion String?
  model         String?
  status        String
  latencyMs     Int?
  tokenUsage    Json?
  errorMessage  String?
  createdAt     DateTime @default(now())
}
```

### parsed_workout_inputs

```prisma
model ParsedWorkoutInput {
  id              String   @id @default(uuid())
  tenantId        String
  workoutId       String?
  clientId        String
  rawText         String
  parsedJson      Json
  confidence      Decimal?
  confirmedByUser Boolean  @default(false)
  createdAt       DateTime @default(now())
}
```

---

## Billing

Use schema from `03_BILLING_STRATEGY.md`.

---

## Indexes

Important indexes:

```text
clients(tenant_id, coach_id)
workouts(tenant_id, client_id, completed_at)
workout_exercises(tenant_id, workout_id)
workout_sets(tenant_id, workout_exercise_id)
exercise_aliases(alias)
readiness_scores(tenant_id, client_id, muscle_group_id)
subscriptions(tenant_id, status)
payments(provider, provider_payment_id)
users(telegram_user_id)
```

---

## Tenant security rule

Every service method must require tenant context.

Bad:

```ts
db.client.findMany()
```

Good:

```ts
db.client.findMany({ where: { tenantId: ctx.tenantId } })
```
