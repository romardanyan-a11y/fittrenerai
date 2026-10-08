---
target: экраны тренера
total_score: 27
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 5
target_identity: "file:/Users/home/Desktop/приложухи/design_handoff_fittrenerai/app/apps/web/src/screens/CoachTodayScreen.tsx"
target_fingerprint: "sha256:3748ed70a3a0f1acbf5b6fc4414f9ebcc7b81b6317335a3c8bebd3215be3f10a"
target_path: /Users/home/Desktop/приложухи/design_handoff_fittrenerai/app/apps/web/src/screens/CoachTodayScreen.tsx
timestamp: 2026-10-08T12-18-33Z
slug: src-screens-coachtodayscreen-tsx
---
Method: dual-agent (A: design review · B: detector + browser + colour census)

# Экраны тренера — 27/40
Цвет (доля цветного): «Сегодня» тренера — текст 0 %, значки 10 %, фон 19 % (только красная карточка); «Я» — 0/0/1 %; клиент — текст 8 %, значки 25 %, фон 23 %.

## Priority issues
- [P1] «Сегодня»: ниже карточки дня нет цвета и сводки; неделя тушью и кольца — в самом низу (CoachTodayScreen, CoachDay, Momentum). DESIGN «Week Strip: зелёного нет» — заменить.
- [P1] Карточка ближайшей тренировки слабее карточки клиента: кнопка-прямоугольник, нет названия Day title и веса первого подхода, аватар на блинах (CoachDay SessionHero).
- [P1] «Нужно внимание» — стена текста: 3–4 повода тушью на строку; одна строка — один повод со значком по смыслу, до 3 клиентов + «Все N» (AttentionList, attentionRows).
- [P1] Режим зала у тренера без имени клиента (WorkoutScreen, FocusWorkout, GymMode).
- [P1] Противоречия: пауза не гасит «пропал», «18 тренировок» vs «13 записей» (проверить на живых данных).
- [P2] Карточка клиента «Обзор» без цветной карточки дня, 13 целей (ClientProfileScreen).
- [P2/P3] «Клиенты» оливковые кольца, «Я» 17 серых строк, «Мой бизнес» без цвета; мелкие цели в «Моём бизнесе» (32, 38 px), 11 px подпись.

## Detector
13 CLI — все записанные исключения или клиентские; реальные: AnalyticsPanel 11 px, кнопки 32/38 px.
