# Границы и правила проекта

## Правила проекта (читать первым)
- Облик: первый раздел `app/apps/web/DESIGN.md` «Монохром» (до заголовка «Облик Воздух»). Голос: `app/apps/web/BRAND.md`.
- Всё по-русски: комментарии, интерфейс, тесты, коммиты. Идентификаторы по-английски. Импорты с `.js`. TS strict, `arr[i]!`. Именованные экспорты. Прямой `localStorage` нельзя (`lib/storage.ts`). Браузерные API — в try/catch. `prefersReducedMotion()` гасит анимацию. Домен без lookbehind в регэкспах.
- Клиенту на «ты», тренеру на «вы». Без эмодзи и восклицаний в интерфейсе. Хвалим числом, спад не ругаем. Без жаргона: не «RPE», не «1ПМ», а «запас» и «на один раз».
- Шрифт Onest, цвет почти отсутствует: зелёный — сделано, жёлтый — рекорд, тон «устал» — беда. Цели касания не меньше 44 px. Текст 15/14, мельче 12 — только метки. Дроби с запятой.
- Новых библиотек нет. Секреты не читать, `app/.env` не открывать, к рабочему серверу не обращаться.
- Коммит делает оркестратор, исполнитель НЕ коммитит.
- Команды из `app/`: `pnpm typecheck`, `pnpm test`, запуск проверок с `nice -n 10`. Docker нельзя. Playwright только глобальный: `PLAYWRIGHT_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`, `PLAYWRIGHT_MODULE="$(npm root -g)/playwright/index.mjs"`. Демо-сервер: http://localhost:5173 (уже запущен). Панель из браузера: `performance.getEntriesByType('resource')` найти `/src/store/ui.ts`, импортировать, `useOverlay.getState().show('key',{clientId:'cl_anna'})`. Клиентский вид: `?mock=self` или `useApp.getState().setViewRole('client')`.

## Границы, решённые в спецификации
Домен (`packages/domain/src`, реэкспорт в `index.ts`, тесты рядом):
- `adaptive-energy.ts`: `adaptiveEnergy(input: { days: Array<{ date: string; kcal: number | null }>; weights: Array<{ date: string; kg: number }>; goal: 'lose'|'gain'|'keep'; today: string }): { ready: boolean; missing: { foodDays: number; weighIns: number }; tdeeKcal: number | null; suggestedKcal: number | null; weeklyChangeKg: number | null; confidence: 'low'|'medium'|'high' }`
- `bodyweight.ts` дополняется: `weightTrendLine(entries: Array<{ date: string; kg: number }>): Array<{ date: string; kg: number; trend: number }>`, `weeklyRateKg(line): number | null`
- `lift-trend.ts`: `liftTrend(sessions: Array<{ at: string; e1rm: number }>): { verdict: 'up'|'flat'|'down'|'few'; pctPerMonth: number | null; advice: string | null }`
- `muscle-balance.ts`: `muscleBalance(weeks: Array<Record<string, number>>, opts): { rows: Array<{ muscle: string; name: string; setsPerWeek: number; status: 'low'|'ok'|'high' }>; pushPull: number | null; quadHam: number | null; advice: string | null }`
- `time-box.ts`: `fitWorkout(exercises: Array<{ id: string; role?: string; sets: number; restSeconds: number; reps: number }>, minutes: number, pace?: { secPerSet: number }): { keep: Array<{ id: string; sets: number; restSeconds: number }>; estimatedMin: number; dropped: string[] }`; `workoutPace(history: Array<{ minutes: number; sets: number }>): { secPerSet: number } | null`; `estimateMinutes(...)`
- `next-session.ts`: `nextSessionLoad(ex: { name: string; sets: Array<{ weight: number; reps: number; rpe: number | null; done: boolean }>; targetReps: number; targetRpe: number | null; equipment?: string[] }): { weight: number; reps: number; why: string; kind: 'up'|'same'|'down' } | null`
- `rep-records.ts`: `repRecords(sets: Array<{ at: string; weight: number; reps: number }>): { byReps: Array<{ reps: 1|3|5|8|10; weight: number | null; at: string | null; estimated: boolean }>; best: {...} | null }`
- `workout-print.ts`: `workoutPrint(exercises): { bars: Array<{ h: number; exercise: number; record: boolean }> }` — высоты 0..1 по весу × повторы подхода.

Интерфейс (`apps/web/src/components`):
- `Odometer.tsx`: `<Odometer value={string|number} />` — разряды столбиками; при reduced motion — текст.
- `WorkoutPrint.tsx`: `<WorkoutPrint print={...} height={...} animate />`.
- `LoadedBar.tsx`: те же пропсы, анимация внутри.
- Панели: `screens/panels/ExerciseStatsPanel.tsx` (оверлей `'exercise-stats'`, ctx `{clientId, exerciseId, name}`), `screens/panels/GlossaryPanel.tsx` (оверлей `'glossary'`, ctx `{term?}`).
- Данные: `packages/shared/src/data/glossary.ts` `GLOSSARY: Array<{ id: string; term: string; text: string }>`; статьи — в `articles.ts`.

Сервер:
- Заслон клиента: `req.routeOptions.url` и `req.params.id` (server.ts).
- Отчёт о тренировке: `WorkoutReport.print` и `WorkoutReport.nextLoads` добавляются и в сервере, и в демо.
- Миграции только добавляют; токены: `Session.token` хранит sha256.

## Что построили готовые тикеты
(дополняется по ходу)

### T03 (домен)
- `adaptiveEnergy(input)`: `{ ready, missing:{foodDays,weighIns,spanDays}, tdeeKcal, suggestedKcal, weeklyChangeKg, confidence, note }`. `ready:false` при нулевом `missing` — цифры не сходятся, показать `note`. Сегодняшняя еда не считается.
- `weightTrendLine(entries)`, `weeklyRateKg(line, {days?,minWeighIns?,today?})`, `dayNumber(date)`: передавать всю линию.
- `liftTrend(sessions, {today?})`: `{verdict, pctPerMonth, advice}`.
- `muscleBalance(weeks, {level?,emphasis?})`: `{rows, pushPull, pushPullOff, quadHam, quadHamOff, advice}`.
- `fitWorkout(exercises, minutes, pace?)`: `{keep, estimatedMin, dropped, fits}`; `workoutPace(history)`; `estimateMinutes(exercises, pace?)`.
- `nextSessionLoad({name,sets,targetReps,targetRepsMin?,targetRpe,equipment?})`: `{weight,reps,why,kind}|null`; передавать `targetRepsMin`, иначе нижняя граница диапазона даст −5 %.
- `repRecords(sets)`: `{byReps:[{reps,weight,at,estimated}], best:{weight,reps,e1rm,at}|null}`.
- `workoutPrint(exercises:[{record?,sets:[{weight,reps,done?,record?}]}])`: `{bars:[{h,exercise,record}]}`.

### T01 (безопасность)
- `installClientGate(app, {session, ownClientId})`; `requestAttach(code, tgId, name, {consented?})` → `{status:'attached'|'confirm'|'removed'|'failed',…}`; `promptCoachSwitch(chatId, tgId, outcome, once?)`; `POST /telegram/invite/rotate` → как `GET /telegram/invite`; `makeShortCode(kind, id, version=0)`, `readVersionedCode('inv', code)`; `canEditProgram`, `isCoach` в http.ts; `uploadRefusal(c)`, `eraseMedia(ids)` в media.ts; `trustProxyOption(env)`; колбэки бота `cs:<код>:y|n`, `cr:<clientId>:y|n`, `wl:<id>:<код|no>`; `Membership.status 'removed'`; `CoachProfile.inviteVersion`.
- Проверки без базы: `pnpm check:client-gate`, `check:security`, `check:security-flows`, `check:server`.

### T08 (знания)
- Оверлеи `'exercise-stats'` ctx `{clientId, exerciseId, name}` и `'glossary'` ctx `{term?}`. Для «?»: `useOverlay.getState().show('glossary', { term: 'reserve' })`. Id терминов: reserve, working-set, warmup, failure, superset, deload, double-progression, one-rep-max, set, rest, tonnage, volume, plateau, tempo, progression.
- `GLOSSARY`, `glossaryTerm(key)`, `SUPPLEMENT_INFO` в `@fit/shared/data`. Статьи: working-weight, reps-in-reserve, plateau, deload-why, pain-vs-fatigue, supplements.

### T02 (тренировка)
- `loadStep(weight, perHand?)`, `loadStepLabel(step)`; `SetFeedbackInput.last?`; `techniqueCues({..., last?})`; store: `isWarmupSet(st)`, `focusActiveId`, `askedFirst`, `setFocusActive`, `markAskedFirst`, `startRest(exId|null, sec)`; `FocusWorkout` проп `onRemove(ex)`.
- Разминка ставит `setType:'warmup'`, но сервер поле не принимает: чинит таск 07 (SaveSetSchema, WorkoutSetSchema).

### T10
- `Session.coachSwitch?: {code, coachName, leaving}`; `api.rotateInvite()`; `api.redeemInvite(code, {consented?})`; `requestAttach(..., {consented?, waitForBot?})`; `rememberPeople(data)`, `scrubPeople(text)` в lib/privateNames.ts; код входа `AUTH_EXPIRED`; демо `?coachswitch=1`, `?authexpired=1`.

### T04 (облик)
- `MonthRecap.days?: string[]`; `<MonthDots month days mini?>`; `rain(count?, kind?: 'done'|'record')`, `burstAtPointer(count?, kind?)`, `ParticleKind`; `DONE_COLORS`, `RECORD_COLORS`; reportCard: `CARD` (hero, ink, good, tired), `f(weight,size)`, `setTracking`; `plainTitle()` в Medals; токены `--t-display:26px`, `--gutter:14px`; класс `.panel-head`.
- БЖУ, вода, самочувствие — тушь; привычка — плоский зелёный круг; медали — тушь на подложке, жёлтая только рекорды; жёлтый только рекорды и награды; зелёный сделано и прирост.

### T05 (движение)
- `<Odometer value decorative? className? />`; `<LoadedBar weightKg caption? />`; `withTransition(update, kind?, barFlight?: 'to-workout'|'to-home')`, `BarFlight`; имя перелёта `setly-bar`; ключ `fit.ring.closed.<key>`; `.air-rings-home`.

### T06
- `GET /clients/:id/insights?tz` → `ClientInsights {today, goal, level, foodDays, muscleWeeks}`; `api.getInsights`; `useInsights(id)`, `weighInsOf(list)`, `toFormal(text)`, `rescaleMacros(cur,kcal)`, `signed(n)`; `<AdaptiveEnergyCard/>`, `<MuscleBalanceCard/>`, `<YesterdayMeals clientId/>`, `<LiftVerdictCard/>`, `<WeightTrendCard/>`, `<QuickWeight clientId onSaved?/>`.

### T07
- `workoutReportExtras(exercises): {print, nextLoads}`; `timeBoxPlan(exercises, minutes, pace?)`; `SET_TYPE_FACTOR.warmup = 0`; dto: `WorkoutReport.print?`, `.nextLoads?`, `WorkoutSummary.print?`, `.minutes?`, `WorkoutSet.setType?`, `Workout.programDay?`; web: `<WorkoutPrint print height animate mini />`, `<TimeBoxSheet>`, `<WorkoutTimeBoxSheet>`, `<TimeBoxBanner>`, `useWorkoutPace`, `dayMinutes`, `applyTimeBox`, `undoTimeBox`, `drawWorkoutPrint`.
