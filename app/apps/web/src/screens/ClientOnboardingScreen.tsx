import heroAfterWorkout from '../assets/hero/after-workout.webp';
import type React from 'react';
import { habitIcon } from '../lib/habitIcons.js';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Anketa, Client, ClientConstraint, ConstraintType } from '@fit/shared';
import { e1rmFromSet, goalFromText, nutritionTargets, type ActivityLevel } from '@fit/domain';
import { useApp, useIsSelf } from '../store/app.js';
import { useOnboardingDraft } from '../store/onboarding.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { TextField, MoreButton } from '../components/ui.js';
import { Icon, type IconName } from '../components/Icon.js';
import { RulerPicker } from '../components/RulerPicker.js';
import { HABITS, HABIT_TEMPLATES, habitTitle, habitsConfigFromPick, waterGoalGlasses } from '@fit/shared/data';
import { bySex } from '../lib/gender.js';
import { ConsentCheck, useHealthConsent } from '../components/HealthConsent.js';

/**
 * Анкета первого входа — по вопросу на экран, как у Symmetry (выбор владельца, сентябрь
 * 2026). Спрашиваем только то, что реально меняет цифры, и сразу говорим, что именно:
 * цель — калории; опыт — объём, повторы, разгрузки и стартовые веса; место и
 * оборудование — какие упражнения попадут в программу; пол, возраст, рост, вес —
 * веса, питание, нормы белка и воды, восстановление; активность вне зала — калории;
 * травмы — что обойти; рабочие веса — точные стартовые веса вместо оценки. Между
 * вопросами — мотивация: факт под цель, «ты не один», итог с посчитанными нормами.
 * Ответы пишутся в карточку клиента (правится потом в «Я → Моя анкета»).
 */
/**
 * Анкета ещё не заполнена?
 *
 * Признак нужен в двух местах: экран клиента решает, показывать ли анкету, а App —
 * прятать ли вкладки. Пока условие было записано в одном месте, вкладки рисовались
 * поверх анкеты, и её можно было просто пропустить тапом по «Базе».
 */
export function needsOnboarding(client: { primaryGoal?: string | null; experienceLevel?: string | null; environment?: string | null } | null | undefined): boolean {
  return client != null && (!client.primaryGoal || !client.experienceLevel || !client.environment);
}

/** Возраст из хранимой даты рождения. null — если её ещё не заполняли. */
export function ageFromBirthDate(birthDate: string | null | undefined): number | null {
  if (!birthDate) return null;
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return null;
  const years = Math.floor((Date.now() - d.getTime()) / (365.25 * 86_400_000));
  return years >= 10 && years <= 100 ? years : null;
}

/**
 * Приблизительная дата рождения по возрасту: точность до года для расчёта
 * восстановления избыточна (замедление ~6% за десятилетие), а спрашивать
 * точную дату — нет.
 */
export function birthDateFromAge(age: number): string {
  return `${new Date().getFullYear() - age}-01-01`;
}

/**
 * Цели на выбор. Цель, которую когда-то вписал тренер своими словами, тоже
 * показываем — иначе при правке анкеты не подсвечено ничего и кажется, что
 * цель потерялась.
 */
const BASE_GOALS = ['Похудение', 'Набор массы', 'Форма и тонус', 'Сила', 'Здоровье'];
export function goalOptions(current: string | null | undefined): string[] {
  return current && !BASE_GOALS.includes(current) ? [current, ...BASE_GOALS] : BASE_GOALS;
}

/**
 * «Травмы и ограничения» из анкеты — это записи ClientConstraint (их же видит
 * тренер в карточке клиента, и их читает генератор программ). Тип `limitation`
 * закреплён за тем, что человек написал о себе сам: в анкете показываем только
 * их. Записи тренера (injury / avoid_exercise / note — ConstraintsEditor) клиенту
 * не показываем: туда же при переносе попали старые заметки тренера из карточки,
 * которые писались как «для себя».
 */
export const ANKETA_CONSTRAINT_TYPE: ConstraintType = 'limitation';
export function isAnketaConstraint(c: ClientConstraint): boolean {
  return c.active !== false && c.type === ANKETA_CONSTRAINT_TYPE;
}
export const INJURY_PLACEHOLDER = 'Например: болит левое колено';
/** Сервер принимает описание до 300 символов. */
export const INJURY_MAX = 300;

type Level = 'beginner' | 'intermediate' | 'advanced';
type Env = 'home' | 'studio' | 'gym';

const GOAL_META: Record<string, { sub: string; icon: IconName; fact: string }> = {
  'Похудение': { sub: 'минус жир, мышцы сохранить', icon: 'flame', fact: 'Силовые вместе с белком сохраняют мышцы, пока уходит жир: худеешь ты, а не твоя форма. Калории посчитаем с дефицитом около 20 % — без голодовок.' },
  'Набор массы': { sub: 'больше мышц и силы', icon: 'muscle', fact: 'Первые месяцы — время самого быстрого роста: у новичков рабочие веса в базовых упражнениях часто растут на 20–30 % за 2–3 месяца. Калории — с небольшим профицитом.' },
  'Сила': { sub: 'поднимать больше', icon: 'bolt', fact: 'Сила быстрее всего растёт в базовых движениях — присед, жим, тяга. Программа построена вокруг них, а веса подрастают от тренировки к тренировке.' },
  'Форма и тонус': { sub: 'подтянутое тело, энергия', icon: 'target', fact: 'Уже 2–3 силовые тренировки в неделю заметно меняют тело за 8–12 недель: плотнее мышцы, ровнее осанка, больше сил в течение дня.' },
  'Здоровье': { sub: 'спина, суставы, самочувствие', icon: 'sun', fact: 'Силовые тренировки 2–3 раза в неделю укрепляют кости и суставы, улучшают сон и настроение — это один из лучших вкладов в здоровье на годы вперёд.' },
};
const LEVELS: Array<{ value: Level; label: string; sub: string }> = [
  { value: 'beginner', label: 'Новичок', sub: 'меньше полугода или был долгий перерыв' },
  { value: 'intermediate', label: 'Средний', sub: 'регулярно от полугода до двух лет' },
  { value: 'advanced', label: 'Опытный', sub: 'больше двух лет, уверенная техника базы' },
];
const PLACES: Array<{ value: Env; label: string; sub: string; icon: IconName }> = [
  { value: 'gym', label: 'Зал', sub: 'штанги, тренажёры, всё есть', icon: 'dumbbell' },
  { value: 'home', label: 'Дом', sub: 'своё тело и что есть под рукой', icon: 'home' },
  { value: 'studio', label: 'Студия', sub: 'небольшой зал, оборудование не всё', icon: 'blocks' },
];
/** те же названия, что понимает генератор программ (programs.ts EQUIPMENT_CHIPS) */
const EQUIPMENT = ['Гантели', 'Штанга', 'Гиря', 'Турник', 'Эспандер', 'Тренажёры', 'Своё тело'];
const ACTIVITY: Array<{ value: ActivityLevel; label: string; sub: string }> = [
  { value: 'sedentary', label: 'Сидячая', sub: 'офис, машина, мало шагов' },
  { value: 'light', label: 'Немного хожу', sub: '5–8 тысяч шагов в день' },
  { value: 'active', label: 'На ногах', sub: 'много хожу, работа в движении' },
  { value: 'heavy', label: 'Физический труд', sub: 'тяжёлая работа руками и ногами' },
];
const BODY_PARTS = ['Колени', 'Поясница', 'Плечи', 'Локти и запястья', 'Шея'];
/** что подтянуть — те же слова, что понимает генератор (ANKETA_FOCUS → emphasisMuscles) */
export const FOCUS: Array<{ value: string; label: string }> = [
  { value: 'Ягодицы', label: 'Ягодицы' }, { value: 'Ноги', label: 'Ноги' }, { value: 'Спина', label: 'Спина и осанка' },
  { value: 'Грудь', label: 'Грудь' }, { value: 'Плечи', label: 'Плечи' }, { value: 'Руки', label: 'Руки' }, { value: 'Кор', label: 'Пресс и кор' },
];
/** чего не хочет делать — id базовых упражнений каталога */
export const AVOID: Array<{ label: string; ids: string[] }> = [
  { label: 'Становая тяга', ids: ['ex_deadlift'] },
  { label: 'Приседания со штангой', ids: ['ex_squat'] },
  { label: 'Выпады', ids: ['ex_lunge', 'ex_bulgarian'] },
  { label: 'Отжимания', ids: ['ex_pushup', 'ex_dips'] },
  { label: 'Подтягивания', ids: ['ex_pullup'] },
  { label: 'Жим над головой', ids: ['ex_ohp'] },
];
export type TrainTime = 'morning' | 'day' | 'evening' | 'any';
export const TIMES: Array<{ value: TrainTime; label: string; sub: string; icon: IconName }> = [
  { value: 'morning', label: 'Утром', sub: 'до работы — день начинается с победы', icon: 'sun' },
  { value: 'day', label: 'Днём', sub: 'в обед или в свободное окно', icon: 'timer' },
  { value: 'evening', label: 'Вечером', sub: 'после работы или учёбы', icon: 'moon' },
  { value: 'any', label: 'По-разному', sub: 'как получится — подстроимся', icon: 'refresh' },
];
export type FoodMode = 'photo' | 'basic' | 'off';
export const FOOD_MODES: Array<{ value: FoodMode; label: string; sub: string; icon: IconName }> = [
  { value: 'photo', label: 'Да, по фото', sub: 'сфотографировал тарелку — калории посчитаны', icon: 'camera' },
  { value: 'basic', label: 'Только белок и вода', sub: 'без подсчёта калорий', icon: 'apple' },
  { value: 'off', label: 'Не сейчас', sub: 'включить можно потом во вкладке «Питание»', icon: 'close' },
];
type Pace = 'calm' | 'moderate' | 'fast';
// сколько кг в неделю — не обещанием, а счётом по расходу этого человека (kgPerWeek):
// раньше у всех стояло «~0,5 кг в неделю», а девушке 55 кг расчёт давал 0,3
const PACES: Record<'loss' | 'gain', Array<{ value: Pace; label: string; sub: string }>> = {
  loss: [
    { value: 'calm', label: 'Спокойно', sub: 'легко держать' },
    { value: 'moderate', label: 'Умеренно', sub: 'оптимально' },
    { value: 'fast', label: 'Быстрее', sub: 'нужна дисциплина' },
  ],
  gain: [
    { value: 'calm', label: 'Спокойно', sub: 'почти без лишнего жира' },
    { value: 'moderate', label: 'Умеренно', sub: 'оптимально для роста мышц' },
    { value: 'fast', label: 'Быстрее', sub: 'быстрее вес, но и жира больше' },
  ],
};
export const DIETS = ['Обычное', 'Вегетарианство', 'Веганство', 'Без лактозы', 'Без глютена', 'Халяль'];
export const MOTIVATION: Array<{ value: string; label: string; sub: string; selfOnly?: boolean }> = [
  { value: 'reminders', label: 'Напоминания от бота', sub: 'в день тренировки и если пропал' },
  { value: 'recap', label: 'Итоги недели', sub: 'в воскресенье: что сделано и что выросло' },
  { value: 'progress', label: 'Видеть рост цифр', sub: 'веса, рекорды, вес тела' },
  { value: 'streaks', label: 'Серии и уровни', sub: 'не хочется прерывать серию' },
  { value: 'ai', label: 'Советы ИИ-тренера', sub: 'спросить, когда не знаешь, что делать', selfOnly: true },
];
const LIFTS: Array<{ key: 'bench' | 'squat' | 'deadlift'; label: string }> = [
  { key: 'bench', label: 'Жим лёжа' },
  { key: 'squat', label: 'Присед' },
  { key: 'deadlift', label: 'Становая тяга' },
];

export function ClientOnboardingScreen({ client, onDone }: { client: Client; onDone: () => void }) {
  const toast = useApp((s) => s.toast);
  const isSelf = useIsSelf();
  const qc = useQueryClient();
  const setDraft = useOnboardingDraft((s) => s.set);
  const firstName = client.fullName.split(' ')[0] ?? client.fullName;

  const [step, setStep] = useState(0);
  const [more, setMore] = useState(false);
  // согласие на сведения о здоровье — отметкой на первом экране (152-ФЗ, ст. 10); пока не знаем,
  // дано ли, — спрашиваем: лишняя отметка безвредна, а без неё анкету с весом и травмами не заполнить
  const { data: consent } = useHealthConsent();
  const needConsent = consent?.required !== false && !consent?.health;
  const [agreed, setAgreed] = useState(false);
  const [goal, setGoal] = useState<string>(client.primaryGoal ?? '');
  const [level, setLevel] = useState<Level | null>(client.experienceLevel ?? null);
  const [relapse, setRelapse] = useState<boolean | null>(null);
  const [environment, setEnvironment] = useState<Env | null>(client.environment ?? null);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [sex, setSex] = useState<'male' | 'female' | null>(client.sex ?? null);
  // Возраст годами, а не датой: день рождения приложению не нужен, а крутить календарь — морока
  const [age, setAge] = useState<number>(Math.max(15, ageFromBirthDate(client.birthDate) ?? 30));
  const [height, setHeight] = useState<number>(client.heightCm ?? (client.sex === 'female' ? 165 : 178));
  const [weight, setWeight] = useState<number>(client.currentWeightKg ?? (client.sex === 'female' ? 62 : 78));
  const [activity, setActivity] = useState<ActivityLevel | null>(client.activityLevel ?? null);
  const [parts, setParts] = useState<string[]>([]);
  const [healthy, setHealthy] = useState(false);
  const [injuries, setInjuries] = useState('');
  const [lifts, setLifts] = useState<Record<string, { w: string; r: string }>>({});
  const saved = client.anketa ?? null;
  const [focus, setFocus] = useState<string[]>(saved?.focus ?? []);
  const [focusAll, setFocusAll] = useState(false);
  const [avoid, setAvoid] = useState<string[]>(saved?.avoidExerciseIds ?? []);
  const [avoidNone, setAvoidNone] = useState(false);
  const [trainTime, setTrainTime] = useState<TrainTime | null>(saved?.trainTime ?? null);
  const [foodMode, setFoodMode] = useState<FoodMode | null>(saved?.nutritionMode ?? null);
  const [pace, setPace] = useState<Pace | null>(saved?.pace ?? null);
  const [diet, setDiet] = useState<string[]>(saved?.diet ?? []);
  const [motivation, setMotivation] = useState<string[]>(saved?.motivation ?? []);
  // привычки, которые человек сам берёт в работу — а не «по умолчанию все пять»
  // обычные привычки уже отмечены — лишние человек снимет (пустой «Режим дня» не помогает)
  const [habitsPick, setHabitsPick] = useState<string[]>(() => HABITS.filter((h) => h.defaultOn).map((h) => h.id));
  const [allTpl, setAllTpl] = useState(false);
  const toggleHabit = (id: string) => { haptics.selection(); setHabitsPick((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id])); };
  const [saving, setSaving] = useState(false);
  const autoTimer = useRef<number | null>(null);
  useEffect(() => () => { if (autoTimer.current) window.clearTimeout(autoTimer.current); }, []);

  const GOALS = goalOptions(client.primaryGoal);
  const meta = GOAL_META[goal];

  // «Итог»: что уже посчитано по ответам — видно, что анкета не «в никуда»
  const goalKind = goalFromText(goal);
  const targets = nutritionTargets({ weightKg: weight, heightCm: height, sex, age, goal: goalKind, activity, pace });
  const atPace = (p: Pace) => nutritionTargets({ weightKg: weight, heightCm: height, sex, age, goal: goalKind, activity, pace: p });
  const kcalAt = (p: Pace) => atPace(p).kcal;
  // «~0,3 кг в неделю» — по дефициту этого человека, а не одно число на всех
  const paceKg = (p: Pace) => { const v = Math.abs(atPace(p).kgPerWeek); return `~${(Math.max(0.05, Math.round(v * 20) / 20)).toString().replace('.', ',')} кг в неделю`; };
  // та же норма, что в «Питании» (waterGoalGlasses: 35 мл на кг, 1,5–3,5 л)
  const water = (waterGoalGlasses(weight) / 4).toString().replace('.', ',');

  function baselines() {
    const out: Record<string, number> = {};
    for (const l of LIFTS) {
      const w = Number((lifts[l.key]?.w ?? '').replace(',', '.'));
      const r = Number(lifts[l.key]?.r ?? '');
      if (w >= 10 && r >= 1 && r <= 20) out[l.key] = Math.round(e1rmFromSet(w, r) * 2) / 2;
    }
    return out;
  }

  async function finish() {
    setSaving(true);
    try {
      await api.updateMyClient({
        sex, primaryGoal: goal, experienceLevel: level, environment, currentWeightKg: weight,
        heightCm: height, activityLevel: activity, birthDate: birthDateFromAge(age),
        // то, что подстраивает приложение: акцент и «без» — программе, время — расписанию,
        // питание и темп — норме и напоминаниям, мотивация — какие напоминания включить
        anketa: {
          focus: focus as NonNullable<Anketa['focus']>, avoidExerciseIds: avoid,
          ...(trainTime ? { trainTime } : {}),
          ...(foodMode ? { nutritionMode: foodMode } : {}),
          ...(pace ? { pace } : {}),
          ...(diet.length ? { diet } : {}),
          motivation,
        },
      });
      // «Режим дня» — ровно те привычки, что выбрал (ни одной — пустой, добавит потом);
      // вопрос о привычках теперь в основной анкете — сохраняем всегда
      await api.setHabitsConfig(client.id, habitsConfigFromPick(habitsPick)).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: ['habits', client.id] });
      // занимающемуся сам — его же настройки напоминаний: включаем то, что выбрал;
      // без вопроса о мотивации напоминания остаются включёнными, как по умолчанию
      if (isSelf && more) {
        await api.updateCoachSettings({
          comebackNudges: motivation.includes('reminders'),
          weeklyRecaps: motivation.includes('recap') || motivation.includes('progress'),
        }).catch(() => undefined);
      }
      const text = [parts.length ? `Беречь: ${parts.join(', ').toLowerCase()}.` : '', injuries.trim()].filter(Boolean).join(' ');
      if (text) {
        await api.createConstraint(client.id, { type: ANKETA_CONSTRAINT_TYPE, description: text.slice(0, INJURY_MAX) });
        // повторное «Готово» после сбоя ниже не должно записать ту же травму дважды
        setParts([]); setInjuries('');
        void qc.invalidateQueries({ queryKey: ['constraints', client.id] });
      }
      // то, что нужно только составлению программы, — в черновик для FirstProgramScreen
      setDraft({ equipment: environment === 'gym' ? [] : equipment, baselines: baselines(), relapse, focus, avoidExerciseIds: avoid, trainTime });
      await qc.invalidateQueries({ queryKey: ['me-client'] });
      // занимающемуся сам дальше сразу составление программы — тост только перекрыл бы кнопку
      if (!isSelf) toast('Спасибо! Профиль заполнен ✓');
      onDone();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить — попробуй ещё раз'));
    } finally {
      setSaving(false);
    }
  }

  /** выбор одного из вариантов — сразу дальше, как в Symmetry: одно касание на вопрос */
  const [advancing, setAdvancing] = useState(false);
  function pick<T>(set: (v: T) => void, v: T) {
    haptics.selection();
    set(v);
    // пока идёт автопереход, «Дальше» не мелькает
    setAdvancing(true);
    if (autoTimer.current) window.clearTimeout(autoTimer.current);
    autoTimer.current = window.setTimeout(() => { setAdvancing(false); setStep((s) => s + 1); }, 260);
  }

  /**
   * extra — вопрос «подробнее»: по умолчанию анкета короткая (цель, опыт, место, тело, что
   * беспокоит — 10 экранов вместо 23), а акцент, питание, привычки, мотивация и рабочие веса —
   * по кнопке «Рассказать подробнее» на итоге (владелец 04.10: «чтобы не приходилось много
   * думать»; образец ONLYFITS — «подберём программу за пять вопросов»). Не отвеченное получает
   * то же, что и раньше по умолчанию, и правится потом в «Моей анкете».
   */
  type Step = {
    key: string; title?: string; body: React.ReactNode; ready?: boolean; cta?: string; hideCta?: boolean; extra?: boolean;
    /**
     * у шага-выбора без кнопки (тап сразу переносит дальше) ответ уже есть — пол из профиля
     * или вернулись «Назад»: тогда «Дальше» видна. Раньше выбранный вариант стоял без кнопки,
     * и продолжить можно было, только нажав его ещё раз (разбор Impeccable 05.10)
     */
    answered?: boolean;
  };
  const steps: Step[] = [
    {
      key: 'intro',
      cta: 'Начать',
      ready: !needConsent || agreed,
      body: (
        <div style={{ paddingTop: 12 }}>
          {/* живой кадр — «вот ради чего»: тело и радость результата (владелец 14.10.2026) */}
          <div className="first-hero intro">
            <img src={heroAfterWorkout} alt="Довольная спортсменка после тренировки" />
          </div>
          <div className="display" style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.1, marginTop: 18 }}>Привет, {firstName}!</div>
          <p style={{ fontSize: 16, color: 'var(--text-dim)', lineHeight: 1.5, margin: '12px 0 22px' }}>
            Пара минут — и приложение подстроит под тебя {isSelf ? 'программу, рабочие веса и питание' : 'нормы и расчёты, а тренер — программу'}.
            Каждый ответ что-то меняет — покажем, что именно.
          </p>
          {[
            ['target', isSelf ? 'Программа под твой опыт и место' : 'Тренер сразу видит главное о тебе'],
            ['dumbbell', 'Стартовые веса — не наугад'],
            ['apple', 'Калории, белок и вода — под твоё тело'],
          ].map(([icon, text]) => (
            <div key={text} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0' }}>
              <span style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--surface)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon name={icon as IconName} size={19} /></span>
              <span style={{ fontSize: 15, fontWeight: 600 }}>{text}</span>
            </div>
          ))}
          {needConsent && <div style={{ marginTop: 18 }}><ConsentCheck checked={agreed} onChange={setAgreed} /></div>}
        </div>
      ),
    },
    {
      key: 'goal',
      title: 'Какая у тебя цель?',
      hideCta: true,
      answered: goal !== '',
      body: (
        <Options>
          {GOALS.map((g) => (
            <Option key={g} on={goal === g} icon={GOAL_META[g]?.icon} label={g} sub={GOAL_META[g]?.sub} onClick={() => pick(setGoal, g)} />
          ))}
        </Options>
      ),
    },
    ...(meta ? [{
      key: 'fact',
      extra: true,
      cta: 'Дальше',
      body: (
        <div style={{ paddingTop: 30, textAlign: 'center' }}>
          <span style={{ display: 'inline-grid', placeItems: 'center', width: 76, height: 76, borderRadius: 24, background: 'var(--surface)' }}><Icon name={meta.icon} size={34} /></span>
          <div className="display" style={{ fontSize: 24, fontWeight: 600, margin: '18px 0 10px' }}>Хорошая новость</div>
          <p style={{ fontSize: 16, lineHeight: 1.55, color: 'var(--text-dim)', margin: 0 }}>{meta.fact}</p>
        </div>
      ),
    } satisfies Step] : []),
    {
      key: 'level',
      title: 'Какой у тебя опыт?',
      hideCta: true,
      answered: level != null,
      body: (
        <Options>
          {LEVELS.map((l) => <Option key={l.value} on={level === l.value} label={l.label} sub={l.sub} onClick={() => pick(setLevel, l.value)} />)}
          <Why>От опыта зависят повторы, объём, как часто разгрузка и с каких весов начать.</Why>
        </Options>
      ),
    },
    {
      key: 'relapse',
      extra: true,
      title: 'Узнаёшь себя?',
      hideCta: true,
      answered: relapse != null,
      body: (
        <div>
          <div style={{ margin: '18px 0 26px', padding: '28px 22px', borderRadius: 28, background: 'var(--surface)', fontSize: 18, fontStyle: 'italic', lineHeight: 1.45, textAlign: 'center' }}>
            «Раньше я начинал(а) тренироваться, но через пару недель бросал(а)»
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {([[false, 'Нет', 'close'], [true, 'Да, бывало', 'check']] as const).map(([v, label, icon]) => (
              <button key={label} aria-label={label} aria-pressed={relapse === v} onClick={() => pick(setRelapse, v)} style={{ ...optionBase, flexDirection: 'column', alignItems: 'center', gap: 12, padding: '20px 10px', boxShadow: relapse === v ? 'inset 0 0 0 2px var(--text)' : undefined }}>
                <span style={{ width: 44, height: 44, borderRadius: 999, background: 'var(--surface-2)', color: 'var(--text)', display: 'grid', placeItems: 'center' }}><Icon name={icon} size={20} strokeWidth={2.6} /></span>
                <b style={{ fontSize: 17 }}>{label}</b>
              </button>
            ))}
          </div>
        </div>
      ),
    },
    ...(relapse ? [{
      key: 'relapse-ok',
      extra: true,
      cta: 'Понятно, дальше',
      body: (
        <div style={{ paddingTop: 30, textAlign: 'center' }}>
          <span aria-hidden style={{ display: 'inline-grid', placeItems: 'center', width: 76, height: 76, borderRadius: 24, background: 'var(--surface)', color: 'var(--text-dim)' }}><Icon name="users" size={34} /></span>
          <div className="display" style={{ fontSize: 24, fontWeight: 600, margin: '18px 0 10px' }}>Так бывает у многих</div>
          <p style={{ fontSize: 16, lineHeight: 1.55, color: 'var(--text-dim)', margin: 0 }}>
            Бросают чаще всего, когда берут слишком много сразу. Поэтому начнём с посильного графика, в день тренировки бот напомнит,
            а серия недель на главной не даст забыть. Пропустил — не страшно, главное вернуться на следующей неделе.
          </p>
        </div>
      ),
    } satisfies Step] : []),
    {
      key: 'place',
      title: 'Где будешь тренироваться?',
      ready: environment != null && (environment === 'gym' || equipment.length > 0),
      cta: 'Дальше',
      body: (
        <Options>
          {PLACES.map((pl) => (
            <Option key={pl.value} on={environment === pl.value} icon={pl.icon} label={pl.label} sub={pl.sub}
              onClick={() => { haptics.selection(); setEnvironment(pl.value); if (pl.value !== 'gym' && equipment.length === 0) setEquipment(pl.value === 'home' ? ['Своё тело'] : ['Гантели', 'Тренажёры']); }} />
          ))}
          {environment && environment !== 'gym' && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 15, fontWeight: 600, margin: '4px 2px 10px' }}>Что есть под рукой?</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {EQUIPMENT.map((e) => {
                  const on = equipment.includes(e);
                  return (
                    <button key={e} onClick={() => { haptics.selection(); setEquipment((xs) => (on ? xs.filter((x) => x !== e) : [...xs, e])); }}
                      style={{ padding: '10px 14px', borderRadius: 999, border: 0, fontSize: 14, fontWeight: 600, background: on ? 'var(--volt)' : 'var(--surface)', color: on ? 'var(--volt-ink)' : 'var(--text)' }}>
                      {e}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <Why>В программу попадут только упражнения, которые можно сделать с этим оборудованием.</Why>
        </Options>
      ),
    },
    {
      key: 'sex',
      title: 'Твой пол',
      hideCta: true,
      answered: sex != null,
      body: (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
          {([['male', 'Мужчина'], ['female', 'Женщина']] as const).map(([v, label]) => (
            <button key={v} aria-label={label} aria-pressed={sex === v} onClick={() => pick(setSex, v)} style={{ ...optionBase, flexDirection: 'column', alignItems: 'center', gap: 10, padding: '26px 10px', boxShadow: sex === v ? 'inset 0 0 0 2px var(--text)' : undefined }}>
              <b style={{ fontSize: 17 }}>{label}</b>
            </button>
          ))}
          <div style={{ gridColumn: '1 / -1' }}><Why>Нужен для оценки силы и расчёта калорий.</Why></div>
        </div>
      ),
    },
    {
      key: 'age',
      title: 'Сколько тебе лет?',
      cta: 'Дальше',
      body: (
        <>
          <RulerPicker label="Возраст" min={15} max={80} step={1} major={5} value={age} onChange={setAge} unit="лет" />
          <Why>После 30 мышцам нужно чуть больше времени на восстановление — учтём в готовности мышц.</Why>
        </>
      ),
    },
    {
      key: 'height',
      title: 'Какой у тебя рост?',
      cta: 'Дальше',
      body: (
        <>
          <RulerPicker label="Рост" min={130} max={215} step={1} major={10} value={height} onChange={setHeight} unit="см" />
          <Why>Рост нужен для расчёта калорий.</Why>
        </>
      ),
    },
    {
      key: 'weight',
      title: 'Сколько ты весишь сейчас?',
      cta: 'Дальше',
      body: (
        <>
          <RulerPicker label="Вес" min={35} max={180} step={0.5} major={10} value={weight} onChange={setWeight} unit="кг" />
          <Why>От веса — стартовые рабочие веса, норма белка и воды. {isSelf ? 'Его видишь только ты.' : 'Его видят только ты и тренер.'}</Why>
        </>
      ),
    },
    {
      key: 'activity',
      extra: true,
      title: 'Сколько двигаешься вне зала?',
      hideCta: true,
      answered: activity != null,
      body: (
        <Options>
          {ACTIVITY.map((a) => <Option key={a.value} on={activity === a.value} label={a.label} sub={a.sub} onClick={() => pick(setActivity, a.value)} />)}
          <Why>У офисного сотрудника и курьера калории на день отличаются на сотни — посчитаем твои.</Why>
        </Options>
      ),
    },
    {
      key: 'injuries',
      title: 'Что-то беспокоит?',
      ready: healthy || parts.length > 0 || injuries.trim().length > 0,
      cta: 'Дальше',
      body: (
        <div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button onClick={() => { haptics.selection(); setHealthy(true); setParts([]); }}
              style={{ padding: '11px 16px', borderRadius: 999, border: 0, fontSize: 15, fontWeight: 600, background: healthy ? 'var(--volt)' : 'var(--surface)', color: healthy ? 'var(--volt-ink)' : 'var(--text)' }}>
              Ничего, всё в порядке
            </button>
            {BODY_PARTS.map((b) => {
              const on = parts.includes(b);
              return (
                <button key={b} onClick={() => { haptics.selection(); setHealthy(false); setParts((xs) => (on ? xs.filter((x) => x !== b) : [...xs, b])); }}
                  style={{ padding: '11px 16px', borderRadius: 999, border: 0, fontSize: 15, fontWeight: 600, background: on ? 'var(--volt)' : 'var(--surface)', color: on ? 'var(--volt-ink)' : 'var(--text)' }}>
                  {b}
                </button>
              );
            })}
          </div>
          {!healthy && (
            <TextField
              value={injuries}
              onChange={(e) => setInjuries(e.target.value)}
              placeholder={INJURY_PLACEHOLDER}
              maxLength={INJURY_MAX}
              aria-label="Травмы и ограничения"
              style={{ fontSize: 16, marginTop: 14 }}
            />
          )}
          <Why>{isSelf ? 'Программа обойдёт упражнения, которые могут навредить.' : 'Тренер увидит, а программа обойдёт то, что может навредить.'} С острой болью — сначала к врачу.</Why>
        </div>
      ),
    },
    {
      key: 'focus',
      extra: true,
      title: 'Что хочется подтянуть в первую очередь?',
      ready: focusAll || focus.length > 0,
      cta: 'Дальше',
      body: (
        <div>
          <Chips>
            <ChipBtn on={focusAll} strong onClick={() => { setFocusAll(true); setFocus([]); }}>Всё тело равномерно</ChipBtn>
            {FOCUS.map((f) => (
              <ChipBtn key={f.value} on={focus.includes(f.value)} onClick={() => { setFocusAll(false); setFocus((xs) => (xs.includes(f.value) ? xs.filter((x) => x !== f.value) : xs.length >= 3 ? xs : [...xs, f.value])); }}>{f.label}</ChipBtn>
            ))}
          </Chips>
          <Why>До трёх зон. Программа даст им больше подходов, не забывая остальное.</Why>
        </div>
      ),
    },
    {
      key: 'avoid',
      extra: true,
      title: 'Что точно не хочешь делать?',
      ready: avoidNone || avoid.length > 0,
      cta: 'Дальше',
      body: (
        <div>
          <Chips>
            <ChipBtn on={avoidNone} strong onClick={() => { setAvoidNone(true); setAvoid([]); }}>Делаю всё</ChipBtn>
            {AVOID.map((a) => {
              const on = a.ids.every((id) => avoid.includes(id));
              return <ChipBtn key={a.label} on={on} onClick={() => { setAvoidNone(false); setAvoid((xs) => (on ? xs.filter((x) => !a.ids.includes(x)) : [...new Set([...xs, ...a.ids])])); }}>{a.label}</ChipBtn>;
            })}
          </Chips>
          <Why>Этих упражнений не будет в программе — поставим такие же по пользе. Нелюбимое упражнение — первая причина бросить.</Why>
        </div>
      ),
    },
    {
      key: 'time',
      extra: true,
      title: 'Когда удобнее тренироваться?',
      hideCta: true,
      answered: trainTime != null,
      body: (
        <Options>
          {TIMES.map((t) => <Option key={t.value} on={trainTime === t.value} icon={t.icon} label={t.label} sub={t.sub} onClick={() => pick(setTrainTime, t.value)} />)}
          <Why>Под это время встанет расписание, и бот напомнит заранее.</Why>
        </Options>
      ),
    },
    {
      key: 'food',
      extra: true,
      title: 'Будем считать питание?',
      hideCta: true,
      answered: foodMode != null,
      body: (
        <Options>
          {FOOD_MODES.map((f) => <Option key={f.value} on={foodMode === f.value} icon={f.icon} label={f.label} sub={f.sub} onClick={() => pick(setFoodMode, f.value)} />)}
          <Why>{goalKind === 'loss' ? 'При похудении питание решает больше, чем тренировки: без подсчёта легко съесть лишнее.' : goalKind === 'gain' ? 'Для набора важно добирать калории и белок — без подсчёта обычно недоедают.' : 'Хотя бы белок и вода заметно ускоряют восстановление после тренировок.'}</Why>
        </Options>
      ),
    },
    ...(goalKind !== 'maintain' && foodMode !== 'off' ? [{
      key: 'pace',
      extra: true,
      title: goalKind === 'loss' ? 'Как быстро хочешь худеть?' : 'Как быстро хочешь набирать?',
      hideCta: true,
      answered: pace != null,
      body: (
        <Options>
          {PACES[goalKind].map((p) => (
            <Option key={p.value} on={pace === p.value} label={`${p.label} · ${kcalAt(p.value).toLocaleString('ru-RU')} ккал`} sub={`${paceKg(p.value)} — ${p.sub}`} onClick={() => pick(setPace, p.value)} />
          ))}
          <Why>От темпа зависит норма калорий на день — видно сразу у каждого варианта.</Why>
        </Options>
      ),
    } satisfies Step] : []),
    ...(foodMode && foodMode !== 'off' ? [{
      key: 'diet',
      extra: true,
      title: 'Есть особенности питания?',
      ready: diet.length > 0,
      cta: 'Дальше',
      body: (
        <div>
          <Chips>
            {DIETS.map((d) => {
              const on = diet.includes(d);
              const plain = d === 'Обычное';
              return (
                <ChipBtn key={d} on={on} strong={plain} onClick={() => setDiet((xs) => (plain ? ['Обычное'] : on ? xs.filter((x) => x !== d) : [...xs.filter((x) => x !== 'Обычное'), d]))}>{d}</ChipBtn>
              );
            })}
          </Chips>
          <Why>План питания и советы ИИ будут только из подходящих продуктов.</Why>
        </div>
      ),
    } satisfies Step] : []),
    {
      key: 'motivation',
      extra: true,
      title: 'Что поможет не бросить?',
      ready: motivation.length > 0,
      cta: 'Дальше',
      body: (
        <div>
          <Options>
            {MOTIVATION.filter((m) => isSelf || !m.selfOnly).map((m) => {
              const on = motivation.includes(m.value);
              return <Option key={m.value} on={on} label={m.label} sub={m.sub} onClick={() => { haptics.selection(); setMotivation((xs) => (on ? xs.filter((x) => x !== m.value) : [...xs, m.value])); }} />;
            })}
          </Options>
          <Why>Выбери всё, что подходит. Включим именно это — без лишних уведомлений.</Why>
        </div>
      ),
    },
    // привычки — в основной анкете, а не за «Рассказать подробнее» (владелец 08.10.2026:
    // «в самом начале можно предложить выбрать свои привычки или которые хочется внедрить»)
    {
      key: 'habits',
      title: 'Какие привычки берёшь в работу?',
      cta: habitsPick.length ? 'Дальше' : 'Пока без привычек',
      body: (
        <div>
          <Options>
            {HABITS.map((h) => (
              // значок набора, а не эмодзи в подписи (облик «Мел и гриф»)
              <Option key={h.id} on={habitsPick.includes(h.id)} icon={habitIcon(h.id, h.emoji) ?? undefined} label={habitTitle(h, weight, height)} sub={h.pitch} onClick={() => toggleHabit(h.id)} />
            ))}
          </Options>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)', margin: '18px 2px 8px' }}>Ещё — из готовых</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(allTpl ? HABIT_TEMPLATES : HABIT_TEMPLATES.filter((t, i) => i < 6 || habitsPick.includes(t.id))).map((t) => {
              const on = habitsPick.includes(t.id);
              const full = !on && habitsPick.filter((x) => x.startsWith('custom_')).length >= 8;
              return (
                <button
                  key={t.id}
                  onClick={() => { if (!full) toggleHabit(t.id); }}
                  aria-pressed={on}
                  style={{
                    // выбранный чип — тушью целиком, как выбранный фильтр (было — серым с рамкой)
                    display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 14px', borderRadius: 999, fontSize: 14, fontWeight: 600,
                    border: 0, background: on ? 'var(--text)' : 'var(--surface)',
                    color: on ? 'var(--bg)' : 'var(--text)', opacity: full ? 0.45 : 1,
                  }}
                >
                  {(() => { const ic = habitIcon(t.id, t.emoji); return ic ? <Icon name={ic} size={15} strokeWidth={1.9} /> : <span aria-hidden>{t.emoji}</span>; })()}{t.title}
                </button>
              );
            })}
          </div>
          {/* шесть готовых сразу, остальные — по касанию: 19 вариантов на шаге было слишком */}
          {!allTpl && HABIT_TEMPLATES.length > 6 && (
            <MoreButton onClick={() => setAllTpl(true)} style={{ marginInline: 0 }}>
              Ещё {HABIT_TEMPLATES.length - HABIT_TEMPLATES.filter((t, i) => i < 6 || habitsPick.includes(t.id)).length}
            </MoreButton>
          )}
          <Why>Бери то, что правда {bySex(sex, 'готов', 'готова')} соблюдать: отмечать будешь каждый день в «Режиме дня». Добавить ещё — в любой момент, там же.</Why>
        </div>
      ),
    },
    ...(isSelf ? [{
      key: 'lifts',
      extra: true,
      title: 'Знаешь свои рабочие веса?',
      cta: Object.keys(baselines()).length ? 'Дальше' : 'Не знаю — посчитай сам',
      body: (
        <div>
          <p style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5, margin: '0 0 14px' }}>
            Вес и сколько раз поднимаешь его в подходе. Необязательно: без этого посчитаем по весу тела и опыту, а после первых тренировок веса подстроятся сами.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {LIFTS.map((l) => (
              <div key={l.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 74px 10px 56px', alignItems: 'center', gap: 6, padding: '10px 12px', borderRadius: 16, background: 'var(--surface)' }}>
                {/* переносится: на 320px «Становая тяга» не влезала в строку рядом с полями */}
                <b style={{ fontSize: 15, overflowWrap: 'anywhere', lineHeight: 1.25 }}>{l.label}</b>
                <input inputMode="decimal" placeholder="кг" aria-label={`${l.label}: вес, кг`} value={lifts[l.key]?.w ?? ''}
                  onChange={(e) => setLifts((x) => ({ ...x, [l.key]: { w: e.target.value.replace(/[^\d.,]/g, '').slice(0, 5), r: x[l.key]?.r ?? '' } }))}
                  style={liftInput} />
                <span style={{ textAlign: 'center', color: 'var(--text-mute)' }}>×</span>
                <input inputMode="numeric" placeholder="раз" aria-label={`${l.label}: повторы`} value={lifts[l.key]?.r ?? ''}
                  onChange={(e) => setLifts((x) => ({ ...x, [l.key]: { w: x[l.key]?.w ?? '', r: e.target.value.replace(/\D/g, '').slice(0, 2) } }))}
                  style={liftInput} />
              </div>
            ))}
          </div>
        </div>
      ),
    } satisfies Step] : []),
    {
      key: 'summary',
      cta: saving ? 'Сохраняю…' : isSelf ? 'Составить программу' : 'Готово',
      body: (
        <div style={{ paddingTop: 12 }}>
          {/* занимающемуся сам впереди ещё два вопроса и программа — «готово» было бы неправдой */}
          <div className="display" style={{ fontSize: 26, fontWeight: 600, lineHeight: 1.15 }}>{isSelf ? 'Почти готово' : 'Готово'}, {firstName}!</div>
          <p style={{ fontSize: 15, color: 'var(--text-dim)', lineHeight: 1.5, margin: '8px 0 18px' }}>Вот что уже посчитано по твоим ответам:</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
            <Stat value={targets.kcal.toLocaleString('ru-RU')} label="ккал в день" />
            <Stat value={`${Math.round(weight * 1.6 / 10) * 10}+ г`} label="белка в день" />
            <Stat value={`${water} л`} label="воды в день" />
            <Stat value={LEVELS.find((l) => l.value === level)?.label ?? '—'} label="уровень — объём и веса" />
          </div>
          {(focus.length > 0 || avoid.length > 0 || trainTime || habitsPick.length > 0) && (
            <div style={{ marginTop: 10, padding: 14, borderRadius: 18, background: 'var(--surface)', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, lineHeight: 1.4 }}>
              {focus.length > 0 && <span><b>Акцент:</b> {focus.map((f) => FOCUS.find((x) => x.value === f)?.label ?? f).join(', ').toLowerCase()}</span>}
              {avoid.length > 0 && <span><b>Без:</b> {AVOID.filter((a) => a.ids.every((id) => avoid.includes(id))).map((a) => a.label).join(', ').toLowerCase()}</span>}
              {trainTime && trainTime !== 'any' && <span><b>Тренировки:</b> {TIMES.find((t) => t.value === trainTime)?.label.toLowerCase()}</span>}
              {habitsPick.length > 0 && (
                <span><b>Привычки:</b> {habitsPick.map((id) => HABITS.find((h) => h.id === id)?.short ?? HABIT_TEMPLATES.find((t) => t.id === id)?.title ?? id).join(', ').toLowerCase()}</span>
              )}
            </div>
          )}
          <p style={{ fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.5, margin: '16px 2px 0' }}>
            {isSelf
              ? `Дальше — сколько раз в неделю ${bySex(sex, 'готов', 'готова')} заниматься, и программа будет готова.`
              : 'Тренер увидит анкету и составит программу. Нормы появятся в «Режиме дня» и «Питании».'}
          </p>
        </div>
      ),
    },
  ];

  // основные вопросы → (подробнее) → итог; «подробнее» — только если человек сам попросил
  const ordered = [
    ...steps.filter((s) => !s.extra && s.key !== 'summary'),
    ...steps.filter((s) => s.extra),
    ...steps.filter((s) => s.key === 'summary'),
  ];
  const shown = ordered.filter((s) => more || !s.extra);
  const idx = Math.min(step, shown.length - 1);
  // занимающемуся самому после анкеты ещё два вопроса о программе — считаем их сразу:
  // «11 из 11», за которым шли новые шаги, было обманом (разбор 12.10.2026)
  const totalSteps = shown.length + (isSelf ? 2 : 0);
  const cur = shown[idx]!;
  const isLast = idx === shown.length - 1;
  const ready = cur.ready ?? true;
  /** «Дальше»; с первого экрана — сначала сохранить согласие */
  async function next() {
    if (isLast) { void finish(); return; }
    if (cur.key === 'intro' && needConsent) {
      try {
        await api.giveHealthConsent();
        void qc.invalidateQueries({ queryKey: ['consent'] });
      } catch (e) {
        toast(errorText(e, 'Не получилось сохранить отметку — попробуйте ещё раз'));
        return;
      }
    }
    setStep((s) => s + 1);
  }
  /** «Рассказать подробнее» с итога: к первому вопросу «подробнее», итог — после них */
  function tellMore() {
    haptics.selection();
    setMore(true);
    setStep(ordered.filter((s) => !s.extra && s.key !== 'summary').length);
  }

  return (
    <div className="app-frame" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', padding: 'calc(12px + env(safe-area-inset-top, 0px)) 20px calc(20px + env(safe-area-inset-bottom, 0px))' }}>
      {/* назад и сплошной прогресс, как у Symmetry */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <button
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={idx === 0 || saving}
          aria-label="Назад"
          style={{ width: 44, height: 44, borderRadius: 999, border: 0, background: 'var(--surface)', color: 'var(--text)', display: 'grid', placeItems: 'center', opacity: idx === 0 ? 0 : 1, flexShrink: 0 }}
        >
          <Icon name="back" size={18} strokeWidth={2.2} />
        </button>
        <div role="progressbar" aria-valuemin={1} aria-valuemax={totalSteps} aria-valuenow={idx + 1} aria-label="Анкета" style={{ flex: 1, height: 8, borderRadius: 999, background: 'var(--surface)', overflow: 'hidden' }}>
          <i style={{ display: 'block', height: '100%', background: 'var(--text)', transformOrigin: 'left', transform: `scaleX(${(idx + 1) / totalSteps})`, transition: 'transform .35s var(--ease-out)' }} />
        </div>
        {/* «3 из 6» словами рядом с полосой — сколько осталось (разбор Codex 09.10.2026) */}
        <span aria-hidden style={{ flexShrink: 0, minWidth: 44, textAlign: 'right', fontSize: 14, fontWeight: 600, color: 'var(--text-dim)', fontVariantNumeric: 'tabular-nums' }}>
          {idx + 1} из {totalSteps}
        </span>
      </div>

      <div key={cur.key} style={{ flex: 1, animation: 'rise-in .3s var(--ease-out)' }}>
        {cur.title && <h1 className="display" style={{ fontSize: 24, fontWeight: 600, lineHeight: 1.2, margin: '6px 0 20px', textWrap: 'balance' } as React.CSSProperties}>{cur.title}</h1>}
        {cur.body}
      </div>

      {(!cur.hideCta || (cur.answered && !advancing)) && (
        // кнопка прилипает к низу экрана: на длинном шаге (привычки) «Дальше» уезжало на
        // полэкрана вниз, и шаг выглядел тупиком (разбор 12.10.2026)
        <div style={{ position: 'sticky', bottom: 0, zIndex: 2, margin: '8px -4px 0', padding: '14px 4px calc(12px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 72%, transparent)' }}>
          <button
            disabled={saving || !ready}
            onClick={() => void next()}
            // главная кнопка — того же вида, что везде: красная таблетка (One Plate). Была плашкой
            // тушью — человек видел главное действие трёх видов (разбор Impeccable 04.10)
            style={{ width: '100%', height: 56, borderRadius: 999, border: 0, background: 'var(--volt)', color: 'var(--volt-ink)', fontSize: 17, fontWeight: 650, opacity: saving || !ready ? 0.4 : 1, transition: 'opacity .2s' }}
          >
            {cur.cta ?? 'Дальше'}
          </button>
        </div>
      )}
      {/* на итоге — необязательное «подробнее»: акцент, питание, привычки, рабочие веса */}
      {isLast && !more && (
        <button
          onClick={tellMore}
          disabled={saving}
          style={{ marginTop: 8, width: '100%', minHeight: 48, border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 15, fontWeight: 600 }}
        >
          Рассказать подробнее — ещё пара вопросов
        </button>
      )}
    </div>
  );
}

function Chips({ children }: { children: React.ReactNode }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{children}</div>;
}

function ChipBtn({ on, strong, onClick, children }: { on: boolean; strong?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      aria-pressed={on}
      onClick={() => { haptics.selection(); onClick(); }}
      style={{
        padding: '11px 16px', borderRadius: 999, border: 0, fontSize: 15, fontWeight: strong ? 700 : 600,
        background: on ? 'var(--volt)' : 'var(--surface)',
        color: on ? 'var(--volt-ink)' : 'var(--text)',
      }}
    >
      {children}
    </button>
  );
}

function Options({ children }: { children: React.ReactNode }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>;
}

function Option({ on, label, sub, icon, onClick }: { on: boolean; label: string; sub?: string; icon?: IconName; onClick: () => void }) {
  return (
    // выбранное видно сразу: значок — тушью на белом наоборот и галочка справа (свежий разбор
    // 08.10.2026: серая заливка с рамкой почти не отличалась от невыбранного)
    <button onClick={onClick} aria-pressed={on} style={{ ...optionBase, boxShadow: on ? 'inset 0 0 0 2px var(--text)' : undefined, background: 'var(--surface)' }}>
      {icon && <span style={{ width: 40, height: 40, borderRadius: 12, background: on ? 'var(--text)' : 'var(--surface-2)', color: on ? 'var(--bg)' : 'var(--text)', display: 'grid', placeItems: 'center', flexShrink: 0, transition: 'background .2s, color .2s' }}><Icon name={icon} size={19} /></span>}
      <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
        <b style={{ display: 'block', fontSize: 16 }}>{label}</b>
        {sub && <span style={{ display: 'block', fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>{sub}</span>}
      </span>
      <span aria-hidden style={{ width: 24, height: 24, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: on ? 'var(--text)' : 'transparent', boxShadow: on ? undefined : 'inset 0 0 0 1.5px var(--text-mute)', color: 'var(--bg)' }}>
        {on && <Icon name="check" size={14} strokeWidth={3} />}
      </span>
    </button>
  );
}

/** «Зачем мы это спрашиваем» — как строка у Symmetry про вес и ранги. */
function Why({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16, padding: '12px 14px', borderRadius: 16, background: 'var(--surface)', fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>
      <Icon name="sparkles" size={16} style={{ flexShrink: 0, marginTop: 1 }} />
      <span>{children}</span>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div style={{ padding: 14, borderRadius: 18, background: 'var(--surface)', minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 22, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 13.5, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.3 }}>{label}</span>
    </div>
  );
}

const optionBase: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '14px 16px', borderRadius: 18, border: 0,
  background: 'var(--surface)', color: 'var(--text)', transition: 'box-shadow .2s, background .2s',
};
const liftInput: React.CSSProperties = {
  width: '100%', minWidth: 0, height: 44, borderRadius: 12, border: 0, textAlign: 'center', background: 'var(--surface-2)',
  color: 'var(--text)', font: 'inherit', fontSize: 16, fontWeight: 600,
};
