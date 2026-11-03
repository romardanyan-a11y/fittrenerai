/**
 * «Режим дня» — ежедневные привычки, от которых зависит результат тренировок
 * (идея и тексты — из приложения владельца «Рома», переписаны под любого человека:
 * нормы считаются от веса тела, а не зашиты под одного).
 *
 * Только то, у чего есть хорошая доказательная база, со ссылками на работы:
 * тренировка даёт сигнал к росту, а растут мышцы во сне, из белка и при нормальном
 * восстановлении. Растяжку и подобное не включаем — данных за неё для роста мало.
 */

export interface HabitDef {
  id: string;
  /** подпись; {protein} и {water} подставляются по весу тела */
  title: string;
  /** короткая подпись под пузырьком */
  short: string;
  emoji: string;
  color: string;
  /** включена у нового человека */
  defaultOn: boolean;
  /** зачем — в пару слов (выбор привычек при первом входе) */
  pitch: string;
  why: string;
  evidence: string;
  how: string;
}

export const HABITS: HabitDef[] = [
  {
    id: 'sleep', title: 'Сон 7–9 часов', short: 'Сон', emoji: '😴', color: '#7C6CF0', defaultOn: true, pitch: 'мышцы растут во сне',
    why: 'Во сне идёт основной синтез мышечного белка, а нервная система восстанавливается после тяжёлых подходов. Тренировка даёт сигнал к росту — сон превращает его в мышцы.',
    evidence: 'Одна бессонная ночь снижает синтез мышечного белка на 18 % (Lamon, 2021). Неделя по 5 часов снижает тестостерон на 10–15 % (Leproult, 2011). У спортсменов, спящих меньше 8 часов, травмы случаются в 1,7 раза чаще (Milewski, 2014).',
    how: 'Отбой и подъём в одно время, даже в выходные. Тёмная прохладная спальня, телефон в сторону за 30–60 минут до сна.',
  },
  {
    id: 'protein', title: 'Белок {protein}+ г', short: 'Белок', emoji: '🥩', color: '#E0533F', defaultOn: true, pitch: 'строительный материал для мышц',
    why: 'Белок — строительный материал. Без нормы белка тренировка даёт сигнал к росту, но строить не из чего.',
    evidence: 'Прирост мышц растёт примерно до 1,6 г белка на кг веса в день и дальше выходит на плато; 2,2 г на кг покрывает всех с запасом (Morton, 2018).',
    how: '3–5 приёмов по 30–50 г: мясо, рыба, яйца, творог, бобовые, протеин. Удобно — один приём перед сном, например творог.',
  },
  {
    id: 'water', title: 'Вода {water} л', short: 'Вода', emoji: '💧', color: '#2F9BE6', defaultOn: true, pitch: 'сила и выносливость в подходах',
    why: 'Мышца на три четверти состоит из воды. Обезвоживание бьёт по силе и особенно по выносливости в подходах.',
    evidence: 'Потеря воды около 3 % веса тела снижает силу и мощность на несколько процентов, а работу в подходах — сильнее (Judelson, 2007).',
    how: 'Около 35 мл на кг веса в день. Бутылка с собой, 0,5–0,7 л за тренировку. Светлая моча — норма.',
  },
  {
    id: 'steps', title: '8000+ шагов', short: 'Шаги', emoji: '👟', color: '#23A461', defaultOn: true, pitch: 'восстановление и расход энергии',
    why: 'Ходьба — лёгкая активность, которая помогает восстановлению, сердцу и расходу энергии и почти не мешает силовым.',
    evidence: 'Риск смерти от всех причин снижается с числом шагов и выходит на плато около 8–10 тысяч в день у взрослых до 60 лет (Paluch, 2022, 15 исследований).',
    how: 'Пешком до зала или магазина, прогулка после ужина, звонки — на ходу.',
  },
  {
    id: 'noalc', title: 'Без алкоголя', short: 'Без алкоголя', emoji: '🚫', color: '#7E878F', defaultOn: true, pitch: 'не мешает восстановлению и сну',
    why: 'Алкоголь мешает мышцам восстанавливаться после тренировки и делает сон поверхностным.',
    evidence: 'Алкоголь после нагрузки снижает синтез мышечного белка на 24 %, даже если съесть белок (Parr, 2014).',
    how: 'Если пьёшь — редко, немного и не в дни тренировок или накануне.',
  },
  {
    id: 'creatine', title: 'Креатин 3–5 г', short: 'Креатин', emoji: '💊', color: '#B05FD6', defaultOn: false, pitch: 'больше повторов с тем же весом',
    why: 'Креатин пополняет запас быстрой энергии в мышцах: больше повторов с тем же весом — больше стимула для роста.',
    evidence: 'Самая изученная и безопасная спортивная добавка: при тех же тренировках даёт больше прироста силы и сухой массы, чем плацебо (позиция ISSN, Kreider, 2017).',
    how: 'Каждый день в любое время, вместе с едой. Эффект накопительный — пропуски снижают насыщение мышц.',
  },
  {
    id: 'caffeine', title: 'Кофеин до 15:00', short: 'Кофе до 15', emoji: '☕', color: '#A0673A', defaultOn: false, pitch: 'кофе не крадёт глубокий сон',
    why: 'Кофеин помогает тренироваться, но держится в крови 5–6 часов и крадёт глубокий сон, а сон — привычка номер один.',
    evidence: 'Кофеин даже за 6 часов до сна сокращает сон больше чем на час, и человек этого часто не замечает (Drake, 2013).',
    how: 'Кофе и предтрен — в первой половине дня. Вечерняя тренировка — без кофеина.',
  },
];

/** Своя привычка человека («без сладкого» и т. п.) — без научной справки. */
export interface CustomHabit { id: string; title: string; emoji: string }

export interface HabitsConfig {
  /** выключенные из стандартных */
  off: string[];
  /** включённые, которые по умолчанию выключены */
  on: string[];
  custom: CustomHabit[];
}

export const DEFAULT_HABITS_CONFIG: HabitsConfig = { off: [], on: [], custom: [] };

/**
 * Шаблоны своих привычек — добавить одним касанием (просьба владельца: «при добавлении
 * были уже какие-то шаблоны»). Научной справки у них нет: это выбор человека. id
 * постоянные — один шаблон нельзя добавить дважды.
 */
export const HABIT_TEMPLATES: CustomHabit[] = [
  // добавки — первыми: их удобнее всего отмечать здесь, рядом с тренировками (владелец 03.11.2026)
  { id: 'custom_omega3', title: 'Омега-3', emoji: '💊' },
  { id: 'custom_vitd', title: 'Витамин D', emoji: '💊' },
  { id: 'custom_magnesium', title: 'Магний', emoji: '💊' },
  { id: 'custom_whey', title: 'Протеин', emoji: '🥤' },
  { id: 'custom_multivit', title: 'Витамины', emoji: '💊' },
  { id: 'custom_nosugar', title: 'Без сладкого', emoji: '🍬' },
  { id: 'custom_veggies', title: 'Овощи в каждый приём', emoji: '🥦' },
  { id: 'custom_protbreakfast', title: 'Завтрак с белком', emoji: '🍳' },
  { id: 'custom_bed23', title: 'Лечь до 23:00', emoji: '🌙' },
  { id: 'custom_noscreen', title: 'Без экрана за час до сна', emoji: '📵' },
  { id: 'custom_walkout', title: 'Прогулка на улице', emoji: '🌳' },
  { id: 'custom_stretch', title: 'Растяжка 10 минут', emoji: '🧘' },
  { id: 'custom_fooddiary', title: 'Записать всю еду', emoji: '📒' },
  { id: 'custom_nofastfood', title: 'Без фастфуда', emoji: '🍔' },
  { id: 'custom_nosmoke', title: 'Без сигарет', emoji: '🚭' },
  { id: 'custom_morningwater', title: 'Стакан воды утром', emoji: '🥛' },
  { id: 'custom_breathe', title: 'Дыхание 5 минут', emoji: '🧠' },
];

/** Конфиг из выбранного списка: стандартные — включены ровно выбранные, шаблоны — своими. */
export function habitsConfigFromPick(ids: readonly string[]): HabitsConfig {
  const picked = new Set(ids);
  return {
    off: HABITS.filter((h) => h.defaultOn && !picked.has(h.id)).map((h) => h.id),
    on: HABITS.filter((h) => !h.defaultOn && picked.has(h.id)).map((h) => h.id),
    custom: HABIT_TEMPLATES.filter((t) => picked.has(t.id)).slice(0, 8),
  };
}

/**
 * Подпись привычки с нормой под вес: белок — не меньше 1,6 г на кг (Morton 2018), вода —
 * та же, что в «Питании» (waterGoalGlasses). Белок при лишнем весе — на «скорректированный»
 * вес, как в нормах питания (domain/nutrition.ts → proteinWeightKg): нормальный вес при
 * этом росте плюс треть лишнего. Без роста — на фактический вес.
 */
export function habitTitle(h: HabitDef, weightKg: number | null | undefined, heightCm?: number | null): string {
  const w = weightKg && weightKg > 30 ? weightKg : 70;
  const ideal = heightCm && heightCm > 100 ? 25 * (heightCm / 100) ** 2 : Infinity;
  const ref = w <= ideal ? w : ideal + (w - ideal) / 3;
  const protein = Math.round((ref * 1.6) / 10) * 10;
  const water = (waterGoalGlasses(w) / 4).toString().replace('.', ',');
  return h.title.replace('{protein}', String(protein)).replace('{water}', water);
}

/**
 * Норма воды в стаканах по 250 мл — та же, что в подписи привычки «Вода»:
 * 35 мл на кг веса, округлено до полулитра (70 кг → 2,5 л → 10 стаканов).
 */
export function waterGoalGlasses(weightKg: number | null | undefined): number {
  const w = weightKg && weightKg > 30 ? weightKg : 70;
  // 35 мл на кг, но в пределах 1,5–3,5 л: мужчине 120 кг выходило 4,2 л. EFSA — 2,0 л в день
  // женщине и 2,5 л мужчине со всей водой, из них ~80 % — питьё; тренировка добавляет 0,5–1 л
  const litres = Math.min(3.5, Math.max(1.5, Math.round((w * 0.035) * 2) / 2));
  return Math.round(litres * 4);
}

/** Включённые привычки человека: стандартные по умолчанию ± его выбор, плюс свои. */
export function activeHabits(cfg: HabitsConfig | null | undefined): Array<{ id: string; def?: HabitDef; custom?: CustomHabit }> {
  const c = cfg ?? DEFAULT_HABITS_CONFIG;
  const std = HABITS
    .filter((h) => (h.defaultOn ? !c.off.includes(h.id) : c.on.includes(h.id)))
    .map((h) => ({ id: h.id, def: h }));
  return [...std, ...c.custom.map((x) => ({ id: x.id, custom: x }))];
}
