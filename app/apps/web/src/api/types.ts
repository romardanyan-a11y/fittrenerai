import type { LiftTrend, Momentum, SleepInsight, StrengthIndexResult } from '@fit/domain';
import type { HabitsConfig } from '@fit/shared/data';

/** Сообщение в переписке клиента с тренером. mine — написал тот, кто смотрит. */
export interface ChatMessage { id: string; author: 'coach' | 'client'; text: string; at: string; mine: boolean; read: boolean }
/** Реплика в чате с ИИ-тренером (только у занимающихся сами). */
export interface CoachChatMessage { id: string; role: 'user' | 'assistant'; text: string; at: string }
export interface CoachChatState {
  /** ИИ подключён на сервере */
  available: boolean;
  /** вопросов в этом месяце: сколько задано и лимит (−1 — без лимита) */
  used: number;
  limit: number;
  messages: CoachChatMessage[];
}

export interface HabitsState {
  today: string;
  config: HabitsConfig;
  /** «YYYY-MM-DD» → отмеченные привычки */
  days: Record<string, string[]>;
}
import type {
  Client, CreateClient, ClientConstraint, MuscleReadiness, WorkoutSummary, Workout,
  BodyMeasurement, MeasurementZone, Gamification, AssignedWorkout, NutritionDay, NutritionPlan, ProgressSeries, Plan, Subscription, Exercise, Session,
  ParsedWorkout, GeneratedWorkout, GeneratedPlan, GenerateWorkoutRequest,
  TrainingPackage, CreatePackage, WorkoutTemplate, TemplateExercise, WorkoutReport, CoachAnalytics,
  ClientProgram, ProgramWeek, Achievement, WeeklyDigest, ClientNote,
  WorkoutAnalysis, AnalyzeWorkoutRequest, ConstraintType,
  StrengthInfo, BaselineInput, ProgramRequestInput, ProgramDraft, ProgramSchedule, ProgramScheduleInput,
  Availability, BookingSlots, MyBooking, SavedNutritionPlan, FoodItem, FoodRecognition, MealSlot, QuickFoods,
  ImportParseResult, ImportProgramRequest, ImportHistoryRequest, WeeklyReportDto, WeeklyReportAnswersDto, WeeklyReportStatsDto,
} from '@fit/shared';

/** Что сняло «Мало времени» к моменту завершения: минуты и рабочие подходы по упражнению каталога. */
export interface TimeBoxReport { minutes: number; cut: Array<{ exerciseId: string; sets: number }> }

export interface ProgramTemplateInfo { id: string; title: string; weeks: number; daysPerWeek: number; createdAt: string }

/** Рецепт тренера: та же форма, что встроенные (domain Recipe), продукты из справочника. */
export interface CoachRecipe { id: string; title: string; meals: string[]; minutes: number; servings: number; items: [string, number][]; steps: string[]; updatedAt: string }

export interface GymInfo { id: string; name: string; home: boolean; current: boolean; workouts: number }
export interface GymsState { gyms: GymInfo[]; homeGymId: string | null; currentGymId: string | null }

export interface ExerciseAlternative {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  equipment: string[];
  primaryMuscles: string[];
  /** то же базовое движение — замена без потери смысла дня */
  sameLift: boolean;
  /** ходовое упражнение; редкие идут ниже, под «Реже используют» */
  common?: boolean;
  weightKg: number | null;
  /** откуда вес: своя история, перенос со старого упражнения, силовые; none — подобрать самому */
  weightSource?: 'history' | 'transfer' | 'program' | 'none';
  /** последняя тренировка этого упражнения — «в прошлый раз 26 × 10» */
  last?: { weightKg: number; reps: number; date: string } | null;
}

export interface ProgramScheduleResult {
  created: number;
  removed: number;
  first: string | null;
  last: string | null;
  schedule: ProgramSchedule;
}

export interface ActiveWorkout {
  id: string;
  clientId: string;
  title: string;
  startedAt: string | null;
  exercisesCount: number;
  setsDone: number;
  setsTotal: number;
}

export interface BroadcastTemplate {
  id: string;
  title: string;
  text: string;
}

export interface StartWorkoutOpts {
  templateId?: string;
  programWeek?: number;
  programDay?: number;
  repeatWorkoutId?: string;
  /** когда начали на самом деле — при пересохранении тренировки, которой нет на сервере */
  startedAt?: string;
  /** у клиента уже идёт тренировка (начата на другом устройстве) — вернуть её. Без этого сервер
   *  отказывает (WORKOUT_IN_PROGRESS): ИИ-генератор, конструктор и группа положили бы поверх свои упражнения */
  resume?: boolean;
}

/**
 * Ответ фоновой отправки. merged — тренировку уже закрыл сервер по старому срезу, и отметки телефона
 * дописаны в неё. remote и gone — строки, которых это устройство не трогало, а на сервере они другие
 * (отметка с другого устройства) или их уже нет (удалили там): устройство берёт их к себе.
 */
export interface SyncResult {
  status: string;
  merged?: boolean;
  remote?: Array<{ id: string; done: boolean; weight: number; reps: number; rpe: number | null }>;
  gone?: string[];
}

/** Ответ старта: resumed — это уже идущая тренировка (с другого устройства), а не новая. */
export type StartedWorkout = Workout & { resumed?: boolean; lastActiveAt?: string | null; mode?: string };

export interface ProgressPhoto {
  id: string;
  fileId: string;
  weightKg: number | null;
  note: string | null;
  takenAt: string; // ISO
}

export interface DailyCheckIn {
  sleepQuality: number;
  soreness: number;
  energy: number;
  note: string | null;
}
export interface DailyCheckInHistory extends DailyCheckIn {
  date: string;
}

export interface SetVideo {
  id: string;
  fileId: string;
  coachNote: string | null;
  createdAt: string;
}

export interface ScheduledSession {
  id: string;
  clientId: string;
  clientName: string;
  title: string;
  scheduledAt: string; // ISO
  /** ответ клиента на напоминание накануне: «Приду» / «Перенести» (бот) */
  clientResponse?: 'confirmed' | 'reschedule' | null;
  /** 'done' — уже проведённая (сетка недели показывает и прошедшие дни) */
  status?: 'planned' | 'done';
  /** тренеру: сколько оплаченных тренировок осталось у клиента (действующие пакеты); нет пакета — нет полей */
  packageLeft?: number;
  packageTotal?: number;
}

/** Прогресс по одному упражнению: значение тренировки — 1ПМ (кг), повторы или секунды. */
export interface ExerciseProgressItem {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  kind: 'weight' | 'reps' | 'time';
  sessions: Array<{ date: string; value: number; weightKg: number; reps: number }>;
  first: number;
  best: number;
  last: number;
  changePct: number | null;
  monthPct: number | null;
  lastDate: string;
  count: number;
}

/** Сырьё для карточек «Прогресса» и «Питания»: выводы считает домен на экране. */
export interface ClientInsights {
  /** сегодня по часам телефона, YYYY-MM-DD */
  today: string;
  goal: 'lose' | 'gain' | 'keep';
  level: 'beginner' | 'intermediate' | 'advanced';
  /** съедено по дням за 28 дней, дней без записей нет */
  foodDays: Array<{ date: string; kcal: number }>;
  /** подходы по мышцам за 4 недели, старые первыми */
  muscleWeeks: Array<Record<string, number>>;
}

/** «Сегодня» тренера в цифрах: кольца и полоса недели, как у клиента. */
export interface CoachDay {
  /** сегодня по часам тренера, YYYY-MM-DD */
  today: string;
  todayDone: number;
  /** проведено + ещё записано на сегодня */
  todayTotal: number;
  /** понедельник–воскресенье этой недели */
  week: Array<{ date: string; planned: number; done: number }>;
  clients: number;
  /** тренировались за последние 7 дней */
  activeClients: number;
  /** записывали еду за последние 7 дней */
  foodTrackers: number;
}

export type WorkoutReaction = '👏' | '🔥' | '💪';

/** Строка ленты тренера: кто что сделал. */
export interface CoachFeedItem {
  id: string;
  clientId: string;
  clientName: string;
  avatarFileId: string | null;
  title: string;
  /** inperson — вёл тренер; online — клиент сам */
  mode: string;
  completedAt: string;
  minutes: number | null;
  doneSets: number;
  /** после «Мало времени» — полный план, а не урезанный */
  totalSets: number;
  /** тренировку сжимали под время («12/16 · подходы · сжата») */
  timeBoxed?: boolean;
  tonnageKg: number;
  reaction: WorkoutReaction | null;
  /** последняя пара слов тренера о тренировке («💬») */
  comment: string | null;
  /** комментарий клиента к тренировке («новый зал, тренажёры другие») */
  clientNote?: string | null;
  /** сколько ещё комментариев к упражнениям и подходам */
  clientNotes?: number;
  /** круглая по счёту тренировка клиента (10, 25, 50…) — повод поздравить */
  milestone?: number | null;
}

/** Настройки тренера: что бот присылает сам и реквизиты для счетов. */
export interface CoachSettings {
  morningPlan: boolean;
  paymentDetails: string | null;
  /** бот предлагает клиенту продлить пакет, когда осталось 1–2 занятия */
  renewalOffers: boolean;
  /** итог недели клиентам в воскресенье вечером */
  weeklyRecaps: boolean;
  /** занимающемуся сам: бот зовёт вернуться после нескольких дней без тренировки */
  comebackNudges: boolean;
}

/** Счёт клиенту за пакет, отправленный в Telegram (оплата переводом, подтверждает тренер). */
export interface PackageInvoice {
  id: string;
  clientId: string;
  totalSessions: number;
  /** абонемент на срок (08.10.2026) */
  periodMonths?: number | null;
  periodDays?: number | null;
  priceRub: number;
  note: string | null;
  /** sent — у клиента; claimed — клиент нажал «Я оплатил»; paid — тренер подтвердил; cancelled */
  status: 'sent' | 'claimed' | 'paid' | 'cancelled';
  createdAt: string;
  claimedAt: string | null;
  paidAt: string | null;
}

/** Single contract for the data layer. `mock` (in-browser) and `live` (Fastify) both implement it. */
/** заметка к упражнению прошлой тренировки: id — упражнение в той тренировке */
export interface ExerciseNote {
  id: string;
  workoutId: string;
  date: string;
  text: string;
  weightKg?: number | null;
  reps?: number | null;
  setsCount?: number;
}

/** «Итоги недели» (GET /clients/:id/week-review) */
export interface WeekReviewData {
  weekStart: string;
  review: import('@fit/domain').WeekReview | null;
  ai: { text: string; at: string } | null;
  /** сколько разборов ИИ осталось в этом месяце; null — без ограничения */
  aiLeft: number | null;
  aiAvailable: boolean;
  /** лимит разборов — как в Setly Pro (оплачен, пробный или всё открыто, пока нет оплаты) */
  pro: boolean;
}

/** План из бота «БАЗА» (сервер: baza-plan-app.ts): первая неделя открыта, остальные — после оплаты в боте. */
export interface BotPlan {
  orderId: string;
  goal: 'bench' | 'mass' | 'fat';
  title: string;
  name: string | null;
  /** уже стоит программой */
  installed: boolean;
  /** остальные недели дописались этим самым запросом */
  unlockedNow: boolean;
  paid: boolean;
  /** оплачен другой план — с новыми ответами */
  paidOrderId: string | null;
  consent: boolean;
  /** название своей программы, которую план заменит */
  replaces: string | null;
  weeks: number;
  openWeeks: number;
  workouts: number;
  perWeek: number;
  week: { days: Array<{ title: string; exercises: Array<{ name: string; exerciseId: string; mediaId: string | null; sets: number; reps: number; repsMin: number | null; repsMax: number | null; weightKg: number | null }> }> };
  locked: Array<{ week: number; phase: string | null; days: string[]; sets: number }>;
  /** null — оплачено или день отдыха: тогда ни цены, ни кнопки */
  price: number | null;
  payUrl: string | null;
  rest: boolean;
}

export interface AdaptRequest { weekdays: number[]; optionalDays: number[]; time?: string; tz?: string; weights?: string[] }

export interface Api {
  /* auth */
  authenticate(): Promise<Session>;
  /** guest выбрал «я тренер» — создаёт тенант и возвращает тренерскую сессию */
  becomeCoach(): Promise<Session>;
  /** guest выбрал «занимаюсь сам» — своё пространство, где он и владелец, и клиент */
  becomeSelf(): Promise<Session>;
  /** план из бота: с номером заказа — по кнопке из бота, без — тот, что уже стоит программой */
  getBotPlan(orderId?: string): Promise<BotPlan | null>;
  /** поставить план программой (и завести «занимаюсь сам», если ещё не заведено) */
  installBotPlan(orderId: string, health: boolean): Promise<{ session: Session; clientId: string }>;
  /** guest ввёл код/ссылку приглашения — привязка к тренеру, возвращает клиентскую сессию */
  /** consented — только из формы ввода кода и кнопки «Перейти». Без него при риске ответ несёт coachSwitch. */
  redeemInvite(code: string, opts?: { consented?: boolean }): Promise<Session>;
  /** Открепиться от тренера: история остаётся у него, человек переходит в «занимаюсь сам». */
  leaveCoach(): Promise<Session>;
  /** тренер убирает клиента у себя: карточка в архив, доступ клиента закрыт */
  removeClient(clientId: string): Promise<void>;

  /* clients */
  listClients(search?: string): Promise<Client[]>;
  getClient(id: string): Promise<Client>;
  createClient(input: CreateClient): Promise<Client>;
  updateClient(id: string, patch: Partial<Client>): Promise<Client>;
  getConstraints(clientId: string): Promise<ClientConstraint[]>;
  createConstraint(clientId: string, input: { type: ConstraintType; bodyPart?: string | null; description: string; severity?: string | null }): Promise<ClientConstraint>;
  deleteConstraint(constraintId: string): Promise<void>;
  getReadiness(clientId: string): Promise<MuscleReadiness[]>;
  getReadinessHistory(clientId: string): Promise<{ date: string; avg: number }[]>;
  getRecentWorkouts(clientId: string, limit?: number): Promise<WorkoutSummary[]>;

  /* exercises */
  searchExercises(q?: string, category?: string): Promise<Exercise[]>;
  createExercise(input: { nameRu: string; category: string; equipment?: string }): Promise<Exercise>;
  getFavoriteExerciseIds(): Promise<string[]>;
  setFavoriteExercise(exerciseId: string, favorite: boolean): Promise<void>;
  getExercise(exerciseId: string): Promise<Exercise>;
  analyzeWorkout(clientId: string, snapshot: AnalyzeWorkoutRequest): Promise<WorkoutAnalysis>;
  getExerciseHistory(exerciseId: string, clientId: string): Promise<{
    timesPerformed: number; bestE1rm: number | null; lastPerformances: { date: string; weight: number; reps: number; e1rm: number }[];
  }>;

  /* workouts */
  startWorkout(clientId: string, opts?: StartWorkoutOpts): Promise<StartedWorkout>;
  /** load — условные единицы для тепловой карты, sets — «эффективные подходы» (с contribution) для MEV/MAV/MRV */
  getMuscleWeek(clientId: string): Promise<{ load: Record<string, number>; sets: Record<string, number> }>;
  getAssignedWorkouts(clientId: string): Promise<AssignedWorkout[]>;
  /** Идёт ли прямо сейчас тренировка у этого клиента (её мог начать тренер). */
  getMyActiveWorkout(): Promise<ActiveWorkout | null>;
  assignWorkout(clientId: string, opts: { templateId?: string; scheduledAt?: string }): Promise<{ id: string }>;
  startAssignedWorkout(workoutId: string): Promise<StartedWorkout>;
  /** «Как в плане» (apply=false) / «Снова легче» (true) — поправка весов на самочувствие */
  setLoadAdjust(workoutId: string, apply: boolean): Promise<Workout>;
  getWorkout(id: string): Promise<Workout>;
  addExerciseToWorkout(workoutId: string, exerciseId: string): Promise<Workout>;
  /** touched — строки, которые устройство изменило само (lib/workoutSync.ts): в идущей сервер применяет только их */
  saveWorkout(workout: Workout, opts?: { touched?: string[]; timeBox?: TimeBoxReport | null }): Promise<Workout>;
  /**
   * Отметки идущей тренировки — в фоне, чтобы не лежали только на телефоне (lib/workoutSync.ts).
   * touched — что изменило само устройство; timeBox — «Мало времени», когда оно здесь поменялось.
   */
  syncWorkout(workout: Workout, opts: { lastActiveAtMs: number | null; keepalive?: boolean; touched?: string[]; timeBox?: TimeBoxReport | null }): Promise<SyncResult>;
  /** carryOver — сохранить сделанное, а несделанные подходы — в тренировку «Добить: …» */
  /** endedAt — когда был последний подход (тренировку забыли завершить), activeSec — сколько шла без простоя */
  /** timeBox — тренировку сжимали «Мало времени»: что снято (на сервере этих подходов уже нет), lib/timeBox.ts */
  completeWorkout(workoutId: string, opts?: { carryOver?: boolean; endedAt?: string; activeSec?: number; timeBox?: TimeBoxReport | null }): Promise<{ ok: true; report?: WorkoutReport | null; carryOverId?: string | null }>;
  /** Выйти, не завершая, и отменить: из расписания — вернётся в расписание, разовая — отменена. */
  cancelWorkout(workoutId: string): Promise<{ status: 'planned' | 'cancelled' }>;
  /** удалить проведённую тренировку; занятие из пакета возвращается */
  deleteWorkout(workoutId: string): Promise<{ ok: true; packageReturned: boolean }>;

  /* training packages («осталось N из M») */
  getPackages(clientId: string): Promise<TrainingPackage[]>;
  addPackage(clientId: string, input: CreatePackage): Promise<TrainingPackage>;
  /** ручная отметка занятия: dir=1 — засчитать, dir=-1 — отменить последнюю отметку */
  markPackageSession(packageId: string, dir: 1 | -1): Promise<TrainingPackage>;

  /* счёт клиенту в Telegram → «Я оплатил» → тренер подтверждает → пакет */
  getInvoices(clientId: string): Promise<PackageInvoice[]>;
  createInvoice(clientId: string, input: { totalSessions: number; priceRub: number; note?: string; periodMonths?: number; periodDays?: number }): Promise<PackageInvoice>;
  confirmInvoice(invoiceId: string): Promise<PackageInvoice>;
  cancelInvoice(invoiceId: string): Promise<PackageInvoice>;

  /* настройки тренера (утренний план, реквизиты) и подписка на календарь */
  getCoachSettings(): Promise<CoachSettings>;
  updateCoachSettings(patch: Partial<CoachSettings>): Promise<CoachSettings>;
  getCalendarLink(): Promise<{ url: string; webcalUrl: string }>;

  /* program templates */
  getTemplates(): Promise<WorkoutTemplate[]>;
  saveTemplate(title: string, exercises: TemplateExercise[]): Promise<WorkoutTemplate>;
  updateTemplate(id: string, title: string, exercises: TemplateExercise[]): Promise<WorkoutTemplate>;
  deleteTemplate(id: string): Promise<void>;

  /* «мой профиль» для вошедшего клиента (role=client) */
  getMyClient(): Promise<Client | null>;
  getMyCoach(): Promise<{ name: string | null; avatarFileId?: string | null; telegramPhotoUrl?: string | null } | null>;
  /** клиент заполняет/правит свою карточку в опеннинге */
  updateMyClient(patch: {
    fullName?: string;
    sex?: 'male' | 'female' | null;
    birthDate?: string | null;
    heightCm?: number | null;
    currentWeightKg?: number | null;
    experienceLevel?: 'beginner' | 'intermediate' | 'advanced' | null;
    primaryGoal?: string | null;
    environment?: 'home' | 'studio' | 'gym' | null;
    activityLevel?: 'sedentary' | 'light' | 'active' | 'heavy' | null;
    /** ответы анкеты, подстраивающие приложение (сливаются с прежними) */
    anketa?: import('@fit/shared').Anketa;
    /** «Показывать меня в лиге» — включает только сам клиент */
    leagueVisible?: boolean;
  }): Promise<Client>;

  /* кастомное видео техники на упражнение */
  getExerciseVideo(exerciseId: string): Promise<{ fileId: string } | null>;
  uploadExerciseVideo(exerciseId: string, file: File): Promise<{ fileId: string }>;
  deleteExerciseVideo(exerciseId: string): Promise<void>;

  /* аватарки: своя (тренер/клиент со своим Telegram-логином) и клиента (ставит тренер) */
  uploadMyAvatar(file: File): Promise<{ fileId: string }>;
  deleteMyAvatar(): Promise<void>;
  uploadClientAvatar(clientId: string, file: File): Promise<{ fileId: string }>;
  deleteClientAvatar(clientId: string): Promise<void>;

  /** Открытка с результатом тренировки (канвас на клиенте) → в свой Telegram через sendPhoto. */
  /** story — картинка для «В историю» Telegram: в склад медиа, без сообщения; вернёт fileId для /media/:fileId */
  shareReportCard(image: Blob, caption?: string, story?: boolean): Promise<{ sent: boolean; fileId?: string }>;
  /** Отчёт о прогрессе (канвас) → клиенту в Telegram. Только тренер. */
  sendProgressCard(clientId: string, image: Blob, caption?: string): Promise<{ sent: boolean }>;

  /** Таймер отдыха закончился, пока приложение свёрнуто — просим бота напомнить в чат. */
  notifyRestOver(): Promise<{ sent: boolean }>;

  /* ежедневное самочувствие клиента (сон/боль/энергия) — отдельно от вычисляемой готовности */
  getTodayCheckIn(clientId: string): Promise<DailyCheckIn | null>;
  /** «Как ты сегодня?» всех клиентов тренера за сегодня (1–5; мышцы: 5 — свежие) */
  getTodayCheckIns(): Promise<Array<{ clientId: string; clientName: string; sleep: number; soreness: number; energy: number; note: string | null }>>;
  submitCheckIn(clientId: string, input: DailyCheckIn): Promise<void>;
  getRecentCheckIns(clientId: string): Promise<DailyCheckInHistory[]>;

  /* видео к конкретному подходу тренировки (форма/техника выполнения) */
  getSetVideos(setId: string): Promise<SetVideo[]>;
  uploadSetVideo(setId: string, file: File): Promise<SetVideo>;
  deleteSetVideo(mediaId: string): Promise<void>;

  /* фото-прогресс клиента «до/после» (хранится в Telegram) */
  getProgressPhotos(clientId: string): Promise<ProgressPhoto[]>;
  uploadProgressPhoto(clientId: string, file: File, meta?: { weightKg?: number; note?: string }): Promise<ProgressPhoto>;
  updateProgressPhoto(photoId: string, meta: { weightKg?: number | null; note?: string | null; takenAt?: string }): Promise<ProgressPhoto>;
  deleteProgressPhoto(photoId: string): Promise<void>;

  /* лёгкое расписание сессий (planned workouts) */
  /** from (ГГГГ-ММ-ДД, понедельник недели) — вместе с проведёнными тренировками с этого дня */
  getSchedule(opts?: { from?: string }): Promise<ScheduledSession[]>;
  scheduleSession(clientId: string, input: { scheduledAt: string; title?: string }): Promise<ScheduledSession>;
  rescheduleSession(workoutId: string, input: { scheduledAt?: string; title?: string }): Promise<ScheduledSession>;
  cancelScheduled(workoutId: string): Promise<void>;
  /** пропущенная тренировка программы: сделал / пропустить / перенести на дату (следующие сдвигаются) */
  resolveMissed(workoutId: string, input: { action: 'done' } | { action: 'skip' } | { action: 'move'; date: string }): Promise<{ ok: true; shifted?: number }>;

  /* массовая рассылка сообщения клиентам через Telegram */
  broadcast(clientIds: string[], text: string): Promise<{ sent: number; total: number; noTelegram: number }>;
  getBroadcastTemplates(): Promise<BroadcastTemplate[]>;
  saveBroadcastTemplate(title: string, text: string): Promise<BroadcastTemplate>;
  deleteBroadcastTemplate(id: string): Promise<void>;

  /* заметки тренера о клиенте (лента) */
  getNotes(clientId: string): Promise<ClientNote[]>;
  /** toClient — «Сообщение клиенту»: клиент увидит его в приложении и получит в Telegram */
  addNote(clientId: string, text: string, opts?: { toClient?: boolean }): Promise<ClientNote>;
  updateNote(noteId: string, text: string): Promise<ClientNote>;
  deleteNote(noteId: string): Promise<void>;
  sendProgram(clientId: string): Promise<{ sent: boolean }>;

  /* monthly client program («выбрал → получил месяц») */
  getProgram(clientId: string): Promise<ClientProgram | null>;
  createProgram(clientId: string, templateKey: string): Promise<ClientProgram>;
  /** ИИ-генератор v2: черновик программы на любой срок (клиенту не сохраняется). */
  draftProgram(clientId: string, req: ProgramRequestInput): Promise<ProgramDraft>;
  /** Сохранить черновик клиенту — заменяет текущую программу. */
  saveProgram(clientId: string, draft: ProgramDraft): Promise<ClientProgram>;
  /** Программа из книги «РОСТ» → черновик (как в книге, веса от силовых); сохраняется saveProgram. */
  bookProgramDraft(clientId: string, key: string, baselines?: BaselineInput): Promise<ProgramDraft>;
  /**
   * Перенос тренировок из своих источников: заметки, дневник, ячейки Excel и Google
   * Таблиц, CSV (в том числе выгрузки Strong и Hevy) — текстом; фото и скриншоты — картинкой.
   */
  importParse(clientId: string, text: string): Promise<ImportParseResult>;
  importParseImage(clientId: string, image: Blob): Promise<ImportParseResult>;
  /** своя программа → черновик в обычный предпросмотр; сохраняется saveProgram */
  importProgram(clientId: string, body: ImportProgramRequest): Promise<ProgramDraft>;
  /** дневник → завершённые тренировки по датам (повторный перенос не задваивает) */
  importHistory(clientId: string, body: ImportHistoryRequest): Promise<{ created: number; skipped: number; from: string | null; to: string | null }>;
  /** Индекс силы 0…100, группы мышц и перекосы (как Strength Score у Caliber); рост за месяц. */
  getStrengthIndex(clientId: string): Promise<StrengthIndexInfo>;
  /** Отчёты клиента за неделю (свои — клиенту, тренеру — его клиента), новые сверху. */
  getWeeklyReports(clientId: string): Promise<WeeklyReportDto[]>;
  /** Клиент присылает отчёт за неделю; повторно за ту же неделю — правит. */
  submitWeeklyReport(clientId: string, body: { weekStart: string; answers: WeeklyReportAnswersDto }): Promise<WeeklyReportDto>;
  /** Тренеру: отчёты без ответа за последние 8 дней. */
  getCoachWeeklyReports(): Promise<WeeklyReportDto[]>;
  /** Неделя отчёта в делах: тренировки, план, рекорды. */
  getWeeklyReportStats(clientId: string, reportId: string): Promise<WeeklyReportStatsDto>;
  /** Черновик ответа тренера: ИИ по данным недели, без него — по правилам. */
  draftWeeklyReply(clientId: string, reportId: string): Promise<{ draft: string; via: 'ai' | 'rules'; week: WeeklyReportStatsDto }>;
  /** Ответ тренера: в отчёт, клиенту в «От тренера» и в Telegram. */
  replyWeeklyReport(clientId: string, reportId: string, text: string): Promise<{ report: WeeklyReportDto; delivered: boolean }>;
  /** Бот приложения: @адрес основного, идёт ли переезд на новый и начат ли уже чат с ним. */
  getBot(): Promise<BotInfo>;
  /** То же без входа — для подсказки «откройте в Telegram». */
  getBotPublic(): Promise<{ username: string }>;
  /** Вход на сайт через бота: id для ссылки, секрет этого браузера, код из 4 цифр. */
  webLoginStart(): Promise<{ id: string; secret: string; code: string; bot: string; url: string; expiresAt: string }>;
  /** Подтвердил ли человек вход в чате бота; при «ok» — сессия (токен уже запомнен). */
  webLoginPoll(id: string, secret: string): Promise<{ status: 'pending' | 'ok' | 'denied' | 'expired' | 'used'; session?: Session }>;
  /** Выйти на сайте: токен перестаёт действовать. */
  logout(): Promise<void>;
  /** Силовые клиента (1ПМ по базовым движениям) с источниками цифр. */
  getStrength(clientId: string): Promise<StrengthInfo>;
  /** Тренер вписал 1ПМ; null — забыть цифру. */
  setStrength(clientId: string, input: BaselineInput): Promise<StrengthInfo>;
  updateProgram(clientId: string, weeks: ProgramWeek[]): Promise<ClientProgram>;
  deleteProgram(clientId: string): Promise<void>;
  /** «Мои заготовки» тренера — сохранённые программы для других клиентов */
  listProgramTemplates(): Promise<ProgramTemplateInfo[]>;
  saveProgramTemplate(clientId: string, title: string): Promise<{ id: string; title: string }>;
  /** выдать клиенту программу из заготовки (веса — под его силовые) */
  programFromTemplate(clientId: string, templateId: string): Promise<ClientProgram>;
  /** скопировать программу клиента другому клиенту (веса — под силовые того) */
  copyProgramTo(clientId: string, targetClientId: string): Promise<{ clientId: string; title: string }>;
  deleteProgramTemplate(id: string): Promise<void>;
  /** Программа → расписание: дни недели, время, с тренером или сам. Повторно — переставить. */
  scheduleProgram(clientId: string, input: ProgramScheduleInput): Promise<ProgramScheduleResult>;
  /** Снять программу с расписания (будущие тренировки программы удаляются). */
  unscheduleProgram(clientId: string): Promise<{ removed: number }>;
  /** Чем заменить упражнение дня программы: те же мышцы, сперва то же движение. */
  getProgramAlternatives(clientId: string, exerciseId: string, week: number, day: number): Promise<{ list: ExerciseAlternative[]; otherDays: number[] }>;
  /** чем заменить упражнение разовой тренировки ИИ до старта (без программы) */
  getWorkoutAlternatives(clientId: string, exerciseId: string, opts: { exclude: string[]; reps: number; weightKg: number | null }): Promise<{ list: ExerciseAlternative[] }>;
  /** вес для замены, выбранной в базе упражнений */
  getSwapWeight(clientId: string, opts: { from: string | null; to: string; reps: number; weightKg: number | null }): Promise<Pick<ExerciseAlternative, 'weightKg' | 'weightSource' | 'last'>>;
  /** Рабочие часы тренера для самозаписи клиентов. */
  getAvailability(): Promise<Availability>;
  setAvailability(av: Availability): Promise<Availability>;
  /** Клиент: свободные окна тренера на 2 недели и свои записи. */
  getBookingSlots(): Promise<BookingSlots>;
  /** Клиент записывается на окно (дата и время — по часам тренера). */
  book(date: string, time: string): Promise<MyBooking>;
  cancelBooking(id: string): Promise<void>;
  /** Заменить упражнение во всех неделях: в этом дне или везде; вес пересчитывается. */
  swapProgramExercise(clientId: string, body: { fromExerciseId: string; toExerciseId: string; day: number; scope: 'day' | 'all' }): Promise<ClientProgram & { replaced: number }>;
  /** добавить упражнение в день программы: в этой неделе или во всех с неё; exercise — как встало в эту неделю */
  addProgramExercise(clientId: string, body: { exerciseId: string; week: number; day: number; scope: 'week' | 'forward' }): Promise<ClientProgram & { added: number; exercise: import('@fit/shared').ProgramExercise | null }>;

  /* достижения клиента + недельный разбор тренера */
  getGamification(clientId: string): Promise<Gamification>;
  getAchievements(clientId: string): Promise<Achievement[]>;
  getWeeklyDigest(): Promise<WeeklyDigest>;

  /* coach analytics + client nudge */
  getCoachAnalytics(): Promise<CoachAnalytics>;
  nudgeClient(clientId: string, text?: string): Promise<{ sent: boolean }>;
  /** Пауза в тренировках (болею / травма / отпуск): серия недель не сгорает. */
  setPause(clientId: string, reason: 'sick' | 'injury' | 'vacation', days: number): Promise<{ reason: string; until: string }>;
  /** «Вернулся раньше» — пауза заканчивается. */
  endPause(clientId: string): Promise<void>;
  /** Лента тренера: сделанные клиентами тренировки за неделю, новые сверху. */
  getCoachFeed(): Promise<CoachFeedItem[]>;
  /** «👏» тренера на сделанную тренировку — клиенту уходит в бота (один раз). */
  reactToWorkout(workoutId: string, reaction: WorkoutReaction): Promise<{ reaction: WorkoutReaction; sent: boolean }>;
  /** «💬» — пара слов тренера о тренировке: клиенту в бота. Только тренер. */
  commentOnWorkout(workoutId: string, text: string): Promise<{ comment: string; sent: boolean }>;

  /* measurements / nutrition / progress */
  getMeasurements(clientId: string): Promise<BodyMeasurement[]>;
  getMeasurementZones(clientId: string): Promise<MeasurementZone[]>;
  setMeasurementZones(clientId: string, zones: MeasurementZone[]): Promise<MeasurementZone[]>;
  addMeasurement(clientId: string, m: Omit<BodyMeasurement, 'id'>): Promise<BodyMeasurement[]>;
  deleteMeasurement(measurementId: string): Promise<void>;
  /** День дневника «YYYY-MM-DD» (без даты — сегодня) по часовому поясу телефона. */
  getNutrition(clientId: string, date?: string): Promise<NutritionDay>;
  addNutritionEntry(clientId: string, input: { name: string; kcal: number; protein?: number; fat?: number; carbs?: number; meal?: MealSlot; date?: string }): Promise<{ id: string; name: string; kcal: number; time: string }>;
  /** Распознанное по фото или тексту — после правки граммов. */
  addNutritionItems(clientId: string, input: { items: FoodItem[]; meal: MealSlot; source: 'photo' | 'text' | 'label' | 'repeat' | 'recipe'; photoId?: string; date?: string }): Promise<{ count: number }>;
  /** Этикетка упаковки: КБЖУ на 100 г и масса нетто — граммы выбирает человек. */
  recognizeFoodLabel(clientId: string, photo: Blob): Promise<FoodRecognition>;
  /** Частая еда за 30 дней и вчерашние приёмы, которых сегодня ещё нет, — запись в один тап. */
  getQuickFoods(clientId: string): Promise<QuickFoods>;
  /** Питание клиентов за неделю: кто пропал из дневника, мало белка, перебор/недобор. Только тренер. */
  /** Своя клиентская карточка тренера («Глазами клиента» на себе); повторный вызов — та же. */
  ensureSelfClient(): Promise<{ id: string; created: boolean }>;
  /** Прогресс по каждому упражнению из истории (1ПМ / повторы / секунды по тренировкам). */
  getExerciseProgress(clientId: string): Promise<{ exercises: ExerciseProgressItem[] }>;
  /** еда по дням и подходы по мышцам за 4 недели — для расхода и баланса мышц */
  getInsights(clientId: string): Promise<ClientInsights>;
  /** сделанные подходы и тоннаж по неделям (10 недель, текущая последней) — «коридор нагрузки» */
  getLoadWeeks(clientId: string): Promise<{ today: string; weeks: Array<{ start: string; sets: number; tonnageKg: number }> }>;
  /** заметки к упражнениям из прошлых тренировок клиента: по id упражнения, новые сверху */
  getExerciseNotes(clientId: string, exerciseIds: string[], excludeWorkoutId?: string): Promise<{ notes: Record<string, ExerciseNote[]> }>;
  /** стереть заметку прошлой тренировки */
  deleteExerciseNote(noteId: string): Promise<{ ok: true }>;
  /** Кольца и неделя для «Сегодня» тренера. */
  getCoachDay(): Promise<CoachDay>;
  getNutritionAnalytics(): Promise<Array<{
    clientId: string; clientName: string; flag: 'silent' | 'lowProtein' | 'over' | 'under' | 'ok';
    loggedDays: number; kcalPct: number; proteinPct: number; daysSinceLast: number;
  }>>;
  /** Комментарий тренера к приёму пищи за день; пустой текст — убрать. Клиенту приходит в Telegram. */
  commentMeal(clientId: string, input: { date: string; meal: MealSlot; text: string }): Promise<void>;
  /** Вода за день стаканами по 250 мл; на норме привычка «Вода» отмечается сама. */
  setWater(clientId: string, glasses: number, date?: string): Promise<{ glasses: number; goal: number }>;
  /** Вечернее «в дневнике пусто» в Telegram — только своё. */
  setFoodReminders(clientId: string, on: boolean): Promise<void>;
  /** Еда по фото: черновик с граммами и КБЖУ, в дневник не пишет. */
  recognizeFoodPhoto(clientId: string, photo: Blob): Promise<FoodRecognition>;
  /** «2 яйца и тост с маслом» → то же, что по фото. */
  recognizeFoodText(clientId: string, text: string): Promise<FoodRecognition>;
  deleteNutritionEntry(entryId: string): Promise<void>;
  /** Составляет план и сразу сохраняет его как последний для клиента (клиенту тренера — FORBIDDEN). */
  generateNutritionPlan(clientId: string): Promise<NutritionPlan>;
  getSavedNutritionPlan(clientId: string): Promise<SavedNutritionPlan | null>;
  /**
   * План, составленный или поправленный тренером руками. applyTargets: true — нормы плана
   * становятся нормами клиента в дневнике, false — вернуть расчёт по анкете.
   */
  saveNutritionPlan(clientId: string, plan: NutritionPlan, opts?: { applyTargets?: boolean }): Promise<SavedNutritionPlan>;
  /** Нормы на день от тренера; null — расчёт по анкете. */
  setNutritionTargets(clientId: string, targets: { kcal: number; protein: number; fat: number; carbs: number } | null): Promise<void>;
  /** Сохранённый план — клиенту в Telegram. Только тренер. */
  sendNutritionPlan(clientId: string): Promise<{ sent: boolean }>;
  /** Статья из «Полезного» — клиенту в Telegram с кнопкой, открывающей её. Только тренер. */
  /** материал клиенту в Telegram: asPdf — файлом PDF, иначе анонс и кнопка «Читать» */
  sendArticle(clientId: string, articleId: string, asPdf?: boolean): Promise<{ sent: boolean }>;
  getProgress(clientId: string): Promise<ProgressSeries[]>;
  /** «Режим дня»: отметки привычек за 4 недели и выбор привычек */
  getHabits(clientId: string): Promise<HabitsState>;
  toggleHabit(clientId: string, habitId: string, on: boolean, date?: string): Promise<{ date: string; done: string[] }>;
  setHabitsConfig(clientId: string, config: HabitsConfig): Promise<HabitsConfig>;
  /** Переписка клиента с тренером: лента (открыл — прочитал), отправить, непрочитанное */
  getChat(clientId: string): Promise<{ messages: ChatMessage[] }>;
  sendChat(clientId: string, text: string): Promise<{ message: ChatMessage; delivered: boolean }>;
  /** непрочитанное; клиенту — ещё последнее сообщение тренера (карточка на главной, не отмечает прочитанным) */
  getChatUnread(): Promise<{ total: number; byClient: Record<string, number>; last?: ChatMessage | null }>;
  /** рецепты тренера: читают все в тенанте, пишет тренер (и занимающийся сам) */
  getCoachRecipes(): Promise<{ recipes: CoachRecipe[]; canEdit: boolean }>;
  saveCoachRecipe(id: string | null, body: Omit<CoachRecipe, 'id' | 'updatedAt'>): Promise<CoachRecipe>;
  deleteCoachRecipe(id: string): Promise<void>;
  /** залы клиента: у тренажёров в каждом свои веса */
  getGyms(clientId: string): Promise<GymsState>;
  addGym(clientId: string, name: string): Promise<GymsState>;
  updateGym(clientId: string, gymId: string, patch: { name?: string; home?: true }): Promise<GymsState>;
  setCurrentGym(clientId: string, gymId: string): Promise<GymsState>;
  deleteGym(clientId: string, gymId: string): Promise<GymsState>;
  /** зал тренировки: подсказки по тренажёрам этого зала */
  setWorkoutGym(workoutId: string, gymId: string): Promise<{ gymId: string; gymName: string; home: boolean; exercises: Array<{ id: string; exerciseId: string; dependent: boolean; prev: { weight: number; reps: number } | null; gym: { newHere: boolean; home: { weight: number; reps: number } | null } | null }> }>;
  /** комментарии к уже сделанной тренировке */
  saveWorkoutNotes(workoutId: string, body: { note?: string | null; exercises?: Array<{ id: string; note: string | null }> }): Promise<Workout | null>;
  /** журнал тренировок таблицей Excel: в Telegram — файлом от бота, на сайте — скачать */
  sendJournal(clientId: string): Promise<{ sent: boolean; workouts: number }>;
  downloadJournal(clientId: string): Promise<{ blob: Blob; fileName: string }>;
  /** ИИ-тренер в чате: переписка и лимит; вопрос → обе реплики; «новый разговор» */
  getCoachChat(clientId: string): Promise<CoachChatState>;
  askCoach(clientId: string, text: string): Promise<{ used: number; limit: number; messages: CoachChatMessage[] }>;
  clearCoachChat(clientId: string): Promise<void>;
  /** цель недели, серия недель, прогресс в весах за месяц — для главной */
  getMomentum(clientId: string): Promise<Momentum>;
  /** «Расчётный максимум на раз» по упражнениям за полгода — плитки «Прогресса» */
  getLifts(clientId: string): Promise<LiftTrend[]>;
  /** «Сон и выполнение плана»; tracking — сон вообще отмечается (привычка или чек-ин) */
  getSleepInsight(clientId: string): Promise<SleepInsight & { tracking: boolean }>;

  /* AI */
  parseWorkoutText(clientId: string, text: string): Promise<ParsedWorkout>;
  /** Расшифровка голосовой заметки (Ф2.4) — блоб из MediaRecorder, формат какой дал браузер. */
  transcribeAudio(clientId: string, audio: Blob): Promise<{ text: string | null }>;
  generateWorkout(req: GenerateWorkoutRequest): Promise<GeneratedWorkout | GeneratedPlan>;

  /* billing */
  getPlans(): Promise<Plan[]>;
  getSubscription(): Promise<Subscription>;
  createCheckout(planCode: string, period?: 'month' | 'year'): Promise<{ checkoutUrl: string; paymentId: string; provider: string; amountRub?: number }>;
  /** итоги недели занимающегося сам: цифры и советы правилами + сохранённый разбор ИИ (week-review.ts) */
  getWeekReview(clientId: string): Promise<WeekReviewData>;
  /** Подстроить идущую программу: новые дни, «по желанию», веса по факту (domain/program-adapt.ts). */
  adaptProgramPreview(clientId: string, body: AdaptRequest): Promise<import('@fit/domain').AdaptPreview>;
  adaptProgramApply(clientId: string, body: AdaptRequest): Promise<{ first: string | null }>;
  adaptProgramAi(clientId: string, body: AdaptRequest): Promise<{ text: string }>;
  /** разбор недели ИИ-тренером: один на неделю, по лимиту тарифа */
  askWeekReviewAI(clientId: string, weekStart: string): Promise<{ text: string; at: string }>;
  /** пока онлайн-оплата не подключена: «хочу» вместо «оформить» — бот напишет, когда откроется */
  joinProWaitlist(planCode: string, period?: 'month' | 'year'): Promise<{ joined: true; position: number | null }>;
  /** Dev/тестовый провайдер: завершает «оплату» без реального платёжного шлюза (NOT_AVAILABLE в проде с реальным YooKassa). */
  confirmStubPayment(paymentId: string, planCode: string, period?: 'month' | 'year'): Promise<{ ok: true }>;
  /** не продлевать автоматически — тариф доработает до конца оплаченного */
  cancelSubscription(): Promise<void>;
  /** передумал — автопродление обратно */
  resumeSubscription(): Promise<void>;
  /** отвязать сохранённую карту: автопродление выключается, списаний больше нет */
  unlinkPaymentMethod(): Promise<void>;
  /** согласие на обработку сведений о здоровье: нужно ли его спрашивать и когда дано */
  getConsent(): Promise<{ required: boolean; health: string | null }>;
  giveHealthConsent(): Promise<void>;
  /** удалить аккаунт и все данные (клиент, занимающийся сам); confirm — слово «удалить» */
  deleteMyData(confirm: string): Promise<void>;
  /** тренер: запрос владельцу на удаление аккаунта (в кабинете — данные клиентов) */
  requestAccountDeletion(): Promise<void>;
  /** ссылка-приглашение карточки, заведённой вручную; connected — клиент уже в приложении */
  /** «Первые шаги» тренера: сколько клиентов, подключённых, программ, записей, тренировок */
  getCoachFirstSteps(): Promise<{ clients: number; connected: number; programs: number; scheduled: number; workouts: number; firstClientId: string | null; firstUnconnectedId: string | null }>;
  getClientInvite(clientId: string): Promise<{ connected: boolean; code?: string; deeplink?: string }>;
  /** вернулись со страницы оплаты — сверить свежий платёж, не дожидаясь уведомления ЮKassa */
  syncBilling(): Promise<{ status: 'succeeded' | 'pending' | 'canceled' | 'none'; planCode?: string }>;
  /** ИИ-тренер этому человеку: у занимающегося сам или в платном тарифе тренера */
  getCoachChatAccess(clientId: string): Promise<{ available: boolean; withCoach: boolean }>;

  /* telegram invite deeplink */
  getInvite(): Promise<{ code: string; deeplink: string; miniAppLink: string; spokenCode?: string }>;
  /** «Сменить ссылку»: старая ссылка и код перестают работать, подключённые клиенты остаются. */
  rotateInvite(): Promise<{ code: string; deeplink: string; miniAppLink: string; spokenCode?: string }>;

  /* реферальная петля: «приведи тренера → месяц Pro + бейдж» */
  /** «Позови друга»: ссылка с кодом fr_ — друг провёл первую тренировку → месяц Setly Pro обоим */
  getFriendLink(): Promise<{ code: string; url: string; joined: number; rewarded: number }>;
  getReferral(): Promise<{
    code: string; deeplink: string; miniAppLink: string;
    referredCount: number; monthsEarned: number; badge: string | null;
  }>;

  /* «уже видел» интерфейса — на сервере (lib/flags.ts) */
  getFlags(): Promise<{ flags: Record<string, string> }>;
  setFlags(set: Record<string, string | null>): Promise<unknown>;

  /* статистика владельца (воронка тренеров, «где теряются») */
  trackEvents(events: Array<{ name: string; props?: Record<string, string | number | boolean | null>; at?: number }>): Promise<unknown>;
  adminWhoami(): Promise<{ admin: boolean }>;
  adminStats(q: { days: number; src?: string }): Promise<AdminStats>;
  adminPerson(userId: string): Promise<{ events: Array<{ name: string; at: string; props: Record<string, unknown> | null }> }>;
  /** где спотыкаются: ошибки, отказы, «злые» касания; где уходят; что нажимают */
  adminFriction(q: { days: number }): Promise<AdminFriction>;

  /* meta */
  readonly mode: 'mock' | 'live';
  readonly aiLive: boolean;
}

/** Бот приложения при переезде на новый адрес (см. api telegram-bot.ts). */
export interface BotInfo {
  username: string;
  move: { to: string; from: string } | null;
  /** чат с новым ботом уже начат — плашка «Подключите» не нужна */
  connected: boolean;
}

/** Индекс силы клиента: результат domain strengthIndex + рост за месяц (по общим движениям). */
export interface StrengthIndexInfo extends StrengthIndexResult {
  trend: number | null;
  bodyWeightKg: number | null;
}

/** Статистика владельца — apps/api/src/analytics.ts. */
export interface AdminStep { key: string; label: string; count: number }
export interface AdminPerson {
  userId: string;
  name: string;
  username: string | null;
  telegramUserId: string | null;
  source: string;
  createdAt: string;
  kind: 'coach' | 'self' | 'guest';
  steps: string[];
  furthest: string;
  next: string | null;
  lastSeen: string;
  clients: number;
}
export interface AdminFrictionRow { name: string; key: string; path: string; n: number; users: number; who?: string[] }
export interface AdminFriction {
  from: string;
  problems: AdminFrictionRow[];
  exits: AdminFrictionRow[];
  taps: AdminFrictionRow[];
  screens: Array<{ path: string; visits: number; medianSec: number }>;
}

export interface AdminStats {
  from: string;
  coach: AdminStep[];
  self: AdminStep[];
  sources: Array<{ source: string; name: string; came: number; coaches: number; self: number; client: number; paid: number }>;
  days: Array<{ date: string; came: number; coaches: number }>;
  people: AdminPerson[];
}
