# AI Coach OS — Exercise Seed Data

## Goal

For MVP we need 100–200 exercises with enough metadata for:

- search;
- text parser;
- AI generation;
- recovery calculation;
- alternatives.

---

## Exercise schema

```json
{
  "slug": "bench_press",
  "name_ru": "Жим лёжа",
  "name_en": "Bench Press",
  "aliases": [
    "жим",
    "жим штанги",
    "жим штанги лёжа",
    "barbell bench press"
  ],
  "movement_type": "push",
  "movement_pattern": "horizontal_push",
  "equipment": ["barbell", "bench"],
  "difficulty": "intermediate",
  "is_unilateral": false,
  "is_bodyweight": false,
  "muscles": [
    { "slug": "chest", "involvement": "primary", "contribution": 1.0 },
    { "slug": "triceps", "involvement": "secondary", "contribution": 0.5 },
    { "slug": "front_delts", "involvement": "secondary", "contribution": 0.4 }
  ],
  "alternatives": [
    "dumbbell_bench_press",
    "machine_chest_press",
    "push_up"
  ],
  "risk_tags": ["shoulder_stress"]
}
```

---

## Muscle groups MVP

```text
chest — грудь
back — спина
lats — широчайшие
traps — трапеции
shoulders — плечи
front_delts — передняя дельта
side_delts — средняя дельта
rear_delts — задняя дельта
biceps — бицепс
triceps — трицепс
forearms — предплечья
quads — квадрицепс
hamstrings — бицепс бедра
glutes — ягодицы
calves — икры
abs — пресс
obliques — косые мышцы
lower_back — поясница
adductors — приводящие
abductors — отводящие
```

---

## Movement types

```text
push
pull
squat
hinge
lunge
carry
rotation
isolation
cardio
mobility
core
```

---

## Equipment values

```text
barbell
dumbbells
kettlebell
machine
cable
smith_machine
bench
pull_up_bar
bodyweight
resistance_band
trx
medicine_ball
cardio_machine
```

---

## MVP exercise categories

### Chest

- Жим лёжа
- Жим гантелей лёжа
- Жим на наклонной скамье
- Сведение рук в кроссовере
- Разводка гантелей
- Отжимания
- Жим в тренажёре

### Back

- Тяга верхнего блока
- Подтягивания
- Тяга штанги в наклоне
- Тяга гантели одной рукой
- Горизонтальная тяга
- Тяга Т-грифа
- Пуловер в блоке

### Legs

- Присед
- Жим ногами
- Выпады
- Болгарские выпады
- Румынская тяга
- Сгибание ног
- Разгибание ног
- Ягодичный мост
- Подъём на икры

### Shoulders

- Жим гантелей сидя
- Жим штанги стоя
- Махи в стороны
- Махи в наклоне
- Тяга к подбородку
- Face pull

### Arms

- Подъём штанги на бицепс
- Подъём гантелей на бицепс
- Молотки
- Разгибание рук на блоке
- Французский жим
- Отжимания на брусьях

### Core

- Планка
- Скручивания
- Подъём ног в висе
- Pallof press
- Боковая планка

---

## Parser-specific aliases

Need slang aliases:

```text
жим -> ambiguous
верхний блок -> lat pulldown
тяга верхнего -> lat pulldown
тяга блока -> ambiguous
горизонталка -> seated row
бицуха -> biceps curl
трицепс блок -> cable triceps pushdown
ноги пресс -> leg press
румынка -> romanian deadlift
становая -> deadlift
гипер -> hyperextension
махи -> lateral raise or rear delt raise depending context
```

Ambiguous aliases should have lower confidence and require context/confirmation.

---

## Seed strategy

1. Start with 50 most common gym exercises.
2. Add aliases manually.
3. Add muscle contribution.
4. Add alternatives.
5. Test parser on real trainer phrases.
6. Expand to 200 exercises.

---

## Need to create

- `muscle_groups.seed.json`
- `exercises.seed.json`
- `exercise_aliases.seed.json`
- `exercise_muscles.seed.json`
