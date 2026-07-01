# AI Coach OS — AI System Spec

## Purpose

AI is the main product differentiator, but it must act as an assistant to the coach, not as an uncontrolled autopilot.

AI responsibilities:

1. Parse messy text/voice into structured workout logs.
2. Generate workouts from client context.
3. Recommend load/reps.
4. Explain progress.
5. Generate reports.
6. Suggest alternatives.
7. Respect safety constraints.

---

## Hard rules

1. AI output must always be validated.
2. AI never writes directly to DB without confirmation for important actions.
3. AI must use structured JSON.
4. AI must not invent exercise IDs.
5. AI must respect client constraints.
6. AI must avoid medical diagnosis.
7. AI must explain recommendations.
8. AI must expose uncertainty/confidence.

---

## AI modules

```text
AI Orchestrator
  ├── Text Workout Parser
  ├── Voice Workout Parser
  ├── Workout Generator
  ├── Load Recommendation Engine
  ├── Recovery Explanation Engine
  ├── Report Generator
  └── Exercise Alternative Suggester
```

---

## Text Workout Parser

### Input

Raw user text in Russian/English/mixed gym slang.

Example:

```text
жим 50 на 8 три подхода потом тяга верхнего 45 на 12 4 подхода rpe 8
```

### Context passed to parser

- current client recent exercises;
- global exercise aliases;
- coach common exercises;
- current workout exercises;
- supported units.

### Output schema

```ts
type ParsedWorkout = {
  exercises: {
    exerciseNameRaw: string;
    matchedExerciseId: string | null;
    confidence: number;
    sets: {
      weightKg?: number | null;
      reps?: number | null;
      durationSeconds?: number | null;
      rpe?: number | null;
      rir?: number | null;
      notes?: string;
    }[];
    notes?: string;
  }[];
  warnings: string[];
}
```

### Ambiguity examples

“жим” may mean:

- жим лёжа;
- жим гантелей;
- жим ногами;
- жим сидя.

Resolve with:

1. exact alias;
2. recent client context;
3. current workout context;
4. coach common exercises;
5. confidence threshold;
6. ask confirmation if needed.

---

## Voice Workout Parser

Pipeline:

```text
Audio
  -> STT
  -> transcript
  -> text parser
  -> structured JSON
  -> coach confirmation
```

For MVP voice can be later. But schema should support audio metadata.

---

## Load Recommendation Engine

This part should be deterministic first, AI-assisted second.

### Inputs

- last performances;
- best set;
- e1RM;
- RPE;
- recovery;
- goal;
- experience level;
- break duration;
- constraints.

### Output

```ts
type LoadRecommendation = {
  recommendedWeightKg: number | null;
  repRange: [number, number];
  targetRpe: number;
  confidence: number;
  reason: string;
  alternatives: {
    weightKg: number;
    reps: string;
    useCase: string;
  }[];
}
```

### Rules MVP

- If last set hit upper reps and RPE <= 8: increase 2.5–5%.
- If RPE >= 9: maintain or decrease.
- If long break > 21 days: decrease 5–15%.
- If readiness < 40: reduce volume/intensity or avoid muscle.
- Beginner: use smaller jumps.
- No history: conservative default and ask coach confirmation.

---

## Calculators

### Epley

```text
e1RM = weight * (1 + reps / 30)
```

### Brzycki

```text
e1RM = weight * 36 / (37 - reps)
```

### Predicted reps from Epley

```text
predicted_reps = 30 * (estimated_1rm / target_weight - 1)
```

These are estimates and must be shown as approximate.

---

## Recovery Engine

MVP recovery is deterministic heuristic, not pure LLM.

### Input per workout set

- exercise_id;
- muscle contributions;
- weight;
- reps;
- RPE;
- set type;
- date.

### Simple model

```text
set_stress = contribution * rpe_factor * set_type_factor
muscle_fatigue += set_stress
remaining_fatigue = fatigue * exp(-k * days_since)
readiness = clamp(100 - remaining_fatigue * 10, 0, 100)
```

### RPE factor

```text
RPE <= 6 -> 0.7
RPE 7 -> 1.0
RPE 8 -> 1.2
RPE 9 -> 1.5
RPE 10 -> 1.8
```

### Status

```text
0–39: fatigued
40–74: partial
75–100: ready
```

### Output

```json
{
  "muscle": "chest",
  "score": 62,
  "status": "partial",
  "explanation": "Грудь нагружалась 2 дня назад: 10 рабочих подходов, средний RPE 8."
}
```

---

## Workout Generator

### Input context

```ts
type WorkoutGenerationContext = {
  clientProfile: ClientProfile;
  constraints: ClientConstraint[];
  recentWorkouts: WorkoutSummary[];
  readiness: MuscleReadiness[];
  exerciseCandidates: Exercise[];
  coachPreferences: CoachPreference[];
  request: {
    durationMinutes: number;
    goal: string;
    focus?: string;
    equipment?: string[];
    notes?: string;
  };
}
```

### Generation pipeline

1. Fetch client context.
2. Fetch recent workouts.
3. Calculate readiness.
4. Select target muscle groups.
5. Select movement patterns.
6. Choose exercises from candidate list only.
7. Recommend sets/reps/weights.
8. Validate safety.
9. Return JSON.
10. Coach reviews and confirms.

### Output schema

```ts
type GeneratedWorkout = {
  title: string;
  goal: string;
  estimatedDurationMinutes: number;
  exercises: {
    exerciseId: string;
    name: string;
    orderIndex: number;
    sets: {
      targetRepsMin: number | null;
      targetRepsMax: number | null;
      recommendedWeightKg: number | null;
      targetRpe: number | null;
    }[];
    restSeconds: number | null;
    reason: string;
  }[];
  warnings: string[];
  coachNotes?: string;
}
```

---

## Safety validation

Before showing AI workout as usable:

1. Check exercise IDs exist.
2. Check exercises are allowed by constraints.
3. Check volume reasonable.
4. Check load jumps not extreme.
5. Check readiness conflicts.
6. Check duplicate movements.
7. Check required fields.
8. Add warnings.
9. Require coach confirmation.

---

## Prompt principles

The prompt must say:

- You assist a professional fitness coach.
- You do not replace the coach.
- Use only provided exercise candidates.
- Respect constraints.
- Use JSON only.
- Explain briefly.
- Avoid medical claims.
- If uncertain, include warning.

---

## Example generator instruction

```text
Create a safe, practical gym workout for the client using only the provided exercise candidates.
Consider recent history, readiness, goal, equipment and coach notes.
Return strictly valid JSON matching the schema.
Do not make medical claims.
If a muscle group has readiness below 40, avoid heavy direct work for it unless the coach explicitly requested otherwise.
```

---

## AI eval dataset

Need test cases for:

- Russian exercise slang;
- missing units;
- “3 по 10” patterns;
- mixed exercises in one sentence;
- RPE detection;
- ambiguous “жим”;
- typos;
- voice transcription errors;
- unrealistic numbers;
- client history recommendations.

Metrics:

- exercise match accuracy;
- set count accuracy;
- weight/reps accuracy;
- RPE accuracy;
- JSON validity;
- safety violation rate.

---

## Evidence knowledge layer

Because product promises modern training knowledge, do not rely only on model memory.

Create structured training principles:

```ts
type TrainingPrinciple = {
  id: string;
  title: string;
  summary: string;
  goal: string;
  population: string;
  confidenceLevel: "low" | "medium" | "high";
  sources: string[];
  active: boolean;
  version: string;
}
```

Examples:

- hypertrophy rep ranges;
- progressive overload;
- deload heuristics;
- weekly volume ranges;
- rest periods;
- RPE/RIR usage.

All scientific/medical-ish claims should be conservative and source-backed.
