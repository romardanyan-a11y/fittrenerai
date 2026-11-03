window.STATE =
{
  "version": 2,
  "slug": "top1-fitness",
  "dir": "2026-11-03-top1-fitness--wip",
  "title": "Setly: лучшее фитнес-приложение",
  "mode": "full",
  "depth": "deep",
  "tier": "T3",
  "briefFile": "2026-11-03-brief.md",
  "memoryFile": "CLAUDE.md",
  "memoryOwner": "user",
  "skillDir": "/Users/home/.claude/skills/autopilot",
  "baseCommit": null,
  "startedAt": "2026-11-03T23:50:06+03:00",
  "updatedAt": "2026-11-04T00:13:19+03:00",
  "finishedAt": null,
  "stages": [
    {
      "id": "preflight",
      "status": "done",
      "startedAt": "2026-11-03T23:50:06+03:00",
      "finishedAt": "2026-11-03T23:50:27+03:00"
    },
    {
      "id": "manifest",
      "status": "done",
      "startedAt": "2026-11-03T23:50:27+03:00",
      "finishedAt": "2026-11-03T23:51:40+03:00"
    },
    {
      "id": "briefing",
      "status": "skipped",
      "startedAt": "2026-11-03T23:50:34+03:00",
      "finishedAt": "2026-11-03T23:50:34+03:00",
      "note": "полный автомат — самобрифинг"
    },
    {
      "id": "spec",
      "status": "done",
      "startedAt": "2026-11-03T23:51:40+03:00",
      "finishedAt": "2026-11-04T00:11:59+03:00"
    },
    {
      "id": "plan",
      "status": "active",
      "startedAt": "2026-11-04T00:11:59+03:00"
    },
    {
      "id": "build",
      "status": "pending"
    },
    {
      "id": "review",
      "status": "pending"
    },
    {
      "id": "final",
      "status": "pending"
    }
  ],
  "requirements": {
    "total": 18,
    "done": 0,
    "inTicket": 18,
    "inSpec": 0,
    "placeholder": 0,
    "deferred": 0,
    "dropped": 0
  },
  "tickets": [
    {
      "id": "01",
      "title": "Закрыть дыры безопасности",
      "requirements": [
        "R06",
        "R07",
        "R08"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "apps/api/",
        "apps/web/src/screens/WebLoginScreen.tsx",
        "deploy/",
        "package.json",
        "pnpm-lock.yaml",
        "packages/db/"
      ],
      "review": "да — вход, сессии, удаление данных",
      "model": "сильная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "02",
      "title": "Все неудобства тренировки",
      "requirements": [
        "R16",
        "R05"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "apps/web/src/components/FocusWorkout.tsx",
        "apps/web/src/store/workout.ts",
        "apps/web/src/components/CheckIn.tsx",
        "apps/web/src/components/WorkoutSwapSheet.tsx",
        "apps/web/src/components/PastSelf.tsx",
        "apps/web/src/screens/panels/ExerciseDbPanel.tsx",
        "apps/web/src/screens/WorkoutScreen.tsx",
        "packages/domain/src/set-feedback.ts",
        "packages/domain/src/units.ts"
      ],
      "review": "нет",
      "model": "обычная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "03",
      "title": "Новые расчёты",
      "requirements": [
        "R12"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "packages/domain/src/adaptive-energy*",
        "lift-trend*",
        "muscle-balance*",
        "time-box*",
        "next-session*",
        "rep-records*",
        "workout-print*",
        "bodyweight*",
        "index.ts"
      ],
      "review": "нет",
      "model": "сильная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "04",
      "title": "Весь облик одним языком",
      "requirements": [
        "R04",
        "R01",
        "R13"
      ],
      "blockedBy": [
        "02"
      ],
      "wave": 2,
      "zone": [
        "apps/web/src/lib/reportCard.ts",
        "progressCard.ts",
        "strengthCard.ts",
        "confetti.ts",
        "fx.ts",
        "apps/web/src/components/MonthRecap.tsx",
        "WaterCard.tsx",
        "Habits.tsx",
        "Medals.tsx",
        "Rewards.tsx",
        "Confetti.tsx",
        "CheckIn.tsx",
        "apps/web/src/components/ui.tsx",
        "apps/web/src/theme/global.css",
        "apps/web/src/theme/vozdukh.css",
        "apps/web/src/screens/panels/NutritionPanel.tsx"
      ],
      "review": "нет",
      "model": "обычная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "05",
      "title": "Свои приёмы движения",
      "requirements": [
        "R03",
        "R01"
      ],
      "blockedBy": [
        "02"
      ],
      "wave": 2,
      "zone": [
        "apps/web/src/components/LoadedBar.tsx",
        "Odometer.tsx",
        "AirHome.tsx",
        "DayBoard.tsx",
        "apps/web/src/components/FocusWorkout.tsx",
        "apps/web/src/lib/transitions.ts",
        "apps/web/src/theme/motion.css"
      ],
      "review": "нет",
      "model": "сильная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "06",
      "title": "«Прогресс» и «Питание» с новыми расчётами",
      "requirements": [
        "R12",
        "R13",
        "R05"
      ],
      "blockedBy": [
        "03",
        "04"
      ],
      "wave": 3,
      "zone": [
        "apps/web/src/screens/panels/ProgressPanel.tsx",
        "apps/web/src/screens/panels/NutritionPanel.tsx",
        "apps/web/src/components/BodyWeightCard.tsx",
        "LoadCorridor.tsx",
        "ExerciseProgress.tsx",
        "ProgressPickers.tsx",
        "apps/web/src/components/energy/",
        "apps/web/src/screens/panels/MeasurePanel.tsx"
      ],
      "review": "нет",
      "model": "обычная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "07",
      "title": "Отпечаток, «Мало времени», веса на следующий раз",
      "requirements": [
        "R02",
        "R12",
        "R13",
        "R05"
      ],
      "blockedBy": [
        "01",
        "02",
        "03",
        "04",
        "05"
      ],
      "wave": 3,
      "zone": [
        "apps/web/src/screens/sheets/ReportSheet.tsx",
        "apps/web/src/components/WorkoutPrint.tsx",
        "apps/web/src/lib/reportCard.ts",
        "apps/web/src/screens/WorkoutScreen.tsx",
        "apps/web/src/screens/MyProgramScreen.tsx",
        "apps/web/src/components/PlanParts.tsx",
        "apps/api/src/features.ts",
        "apps/web/src/api/mock.ts",
        "packages/shared/src/dto.ts"
      ],
      "review": "нет",
      "model": "обычная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "08",
      "title": "Страница упражнения, словарик, статьи, добавки",
      "requirements": [
        "R11"
      ],
      "blockedBy": [
        "03"
      ],
      "wave": 3,
      "zone": [
        "apps/web/src/screens/panels/ExerciseStatsPanel.tsx",
        "apps/web/src/screens/panels/GlossaryPanel.tsx",
        "apps/web/src/screens/OverlayHost.tsx",
        "apps/web/src/store/ui.ts",
        "packages/shared/src/data/glossary.ts",
        "packages/shared/src/data/articles.ts",
        "packages/shared/src/data/habits.ts",
        "apps/web/src/screens/sheets/TechniqueSheet.tsx",
        "apps/web/src/screens/panels/ArticlePanel.tsx",
        "apps/web/src/components/FocusWorkout.tsx"
      ],
      "review": "нет",
      "model": "обычная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "09",
      "title": "Проход по остальным экранам, повторный проход тренировки и полные проверки",
      "requirements": [
        "R05",
        "R07",
        "R08",
        "R09",
        "R10",
        "R13",
        "R14",
        "R15",
        "R16",
        "R17",
        "R18i"
      ],
      "blockedBy": [
        "01",
        "02",
        "03",
        "04",
        "05",
        "06",
        "07",
        "08"
      ],
      "wave": 4,
      "zone": [
        "apps/web/src/",
        "packages/domain/src/",
        ".autopilot/2026-11-03-top1-fitness--wip/audit-screens.md"
      ],
      "review": "нет",
      "model": "сильная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    }
  ],
  "tests": null,
  "debt": {
    "placeholders": [],
    "assumptions": [
      "Ветка та же, что PR #256: не сливаю и не выкладываю"
    ],
    "emptyEnv": []
  },
  "additions": [],
  "coverage": {
    "found": 4,
    "fixed": 4,
    "deferred": 0,
    "items": []
  },
  "concerns": [],
  "blind": null,
  "beats": [
    "2026-11-03T23:50:06+03:00",
    "2026-11-03T23:50:26+03:00",
    "2026-11-03T23:50:27+03:00",
    "2026-11-03T23:50:34+03:00",
    "2026-11-03T23:51:40+03:00",
    "2026-11-03T23:51:41+03:00",
    "2026-11-04T00:04:06+03:00",
    "2026-11-04T00:10:36+03:00",
    "2026-11-04T00:11:58+03:00",
    "2026-11-04T00:11:59+03:00",
    "2026-11-04T00:13:07+03:00",
    "2026-11-04T00:13:18+03:00",
    "2026-11-04T00:13:19+03:00"
  ],
  "rev": 15,
  "waiting": null,
  "waits": [],
  "log": [
    {
      "t": "2026-11-03T23:50:06+03:00",
      "k": "init"
    },
    {
      "t": "2026-11-03T23:50:27+03:00",
      "k": "stage",
      "id": "manifest",
      "act": "start"
    },
    {
      "t": "2026-11-03T23:50:34+03:00",
      "k": "stage",
      "id": "briefing",
      "act": "skip",
      "note": "полный автомат — самобрифинг"
    },
    {
      "t": "2026-11-03T23:51:40+03:00",
      "k": "gate",
      "g": "G1",
      "ok": false,
      "open": 18,
      "total": 18
    },
    {
      "t": "2026-11-03T23:51:40+03:00",
      "k": "stage",
      "id": "spec",
      "act": "start"
    },
    {
      "t": "2026-11-03T23:51:41+03:00",
      "k": "add",
      "key": "debt.assumptions",
      "n": 1
    },
    {
      "t": "2026-11-04T00:04:06+03:00",
      "k": "add",
      "key": "report",
      "n": 1
    },
    {
      "t": "2026-11-04T00:10:36+03:00",
      "k": "tier",
      "v": "T3"
    },
    {
      "t": "2026-11-04T00:11:58+03:00",
      "k": "gate",
      "g": "G2",
      "ok": true,
      "found": 4,
      "fixed": 4,
      "deferred": 0
    },
    {
      "t": "2026-11-04T00:11:59+03:00",
      "k": "stage",
      "id": "plan",
      "act": "start"
    },
    {
      "t": "2026-11-04T00:13:07+03:00",
      "k": "tickets",
      "n": 9
    },
    {
      "t": "2026-11-04T00:13:07+03:00",
      "k": "gate",
      "g": "G3",
      "ok": false,
      "problems": 1
    },
    {
      "t": "2026-11-04T00:13:18+03:00",
      "k": "tickets",
      "n": 9
    },
    {
      "t": "2026-11-04T00:13:19+03:00",
      "k": "gate",
      "g": "G3",
      "ok": true,
      "problems": 0
    }
  ],
  "reqList": [
    {
      "id": "R01",
      "text": "«добавь новые фишки в приложение которые точно улучшат визуал»",
      "status": "in-ticket"
    },
    {
      "id": "R02",
      "text": "«[новые фишки, которые улучшат] графику»",
      "status": "in-ticket"
    },
    {
      "id": "R03",
      "text": "«[новые фишки, которые улучшат] анимации»",
      "status": "in-ticket"
    },
    {
      "id": "R04",
      "text": "«[новые фишки, которые улучшат] дизайн»",
      "status": "in-ticket"
    },
    {
      "id": "R05",
      "text": "«[новые фишки, которые улучшат] удобство приложения»",
      "status": "in-ticket"
    },
    {
      "id": "R06",
      "text": "«поработай над безопасностью»",
      "status": "in-ticket"
    },
    {
      "id": "R07",
      "text": "«выяви недостатки и проблемы»",
      "status": "in-ticket"
    },
    {
      "id": "R08",
      "text": "«и реши их»",
      "status": "in-ticket"
    },
    {
      "id": "R09",
      "text": "«это приложение должно стать топ 1 фитнес приложением»",
      "status": "in-ticket"
    },
    {
      "id": "R10",
      "text": "«прям проработай все до мелочей»",
      "status": "in-ticket"
    },
    {
      "id": "R11",
      "text": "«добавь новую информацию»",
      "status": "in-ticket"
    },
    {
      "id": "R12",
      "text": "«Новые алгоритмы там где они нужны»",
      "status": "in-ticket"
    },
    {
      "id": "R13",
      "text": "«Что-то можешь переработать прям»",
      "status": "in-ticket"
    },
    {
      "id": "R14",
      "text": "«меня ниче не спрашивай я иду спать. Ты все на автомате делаешь»",
      "status": "in-ticket"
    },
    {
      "id": "R15",
      "text": "«потом расскажешь что сделал где улучшил»",
      "status": "in-ticket"
    },
    {
      "id": "R16",
      "text": "(дополнение) «Хочется как-то проработать такие моменты, которые улучшают тренировочный процесс»",
      "status": "in-ticket"
    },
    {
      "id": "R17",
      "text": "(дополнение) «Пока не сливай»",
      "status": "in-ticket"
    },
    {
      "id": "R18i",
      "text": "(подразумевается) приложение остаётся рабочим: типы, тесты, вёрстка и данные людей не ломаются",
      "status": "in-ticket"
    }
  ],
  "gates": {
    "G1": {
      "ok": false,
      "at": "2026-11-03T23:51:40+03:00",
      "open": 18,
      "total": 18
    },
    "G2": {
      "ok": true,
      "at": "2026-11-04T00:11:58+03:00",
      "found": 4,
      "fixed": 4,
      "deferred": 0
    },
    "G3": {
      "ok": true,
      "at": "2026-11-04T00:13:19+03:00",
      "problems": 0
    }
  },
  "result": null,
  "report": [
    "Найдена критическая дыра: заслон доступа клиента обходился закодированным символом в адресе"
  ]
}
