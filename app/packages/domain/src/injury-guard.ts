/**
 * Беречь суставы — правилом в коде, а не только словами для ИИ (разбор 12.10.2026: человек
 * отметил в анкете «Колени», а первая тренировка началась с приседаний). Отмеченную часть
 * тела находим в тексте ограничения («Беречь: колени, поясница. …»), рискованные для неё
 * упражнения убираем из набора ещё до составления программы — их не выберет ни модель,
 * ни запасной шаблон, ни подбор замен. Список осторожный: только то, что прямо грузит
 * сустав; остальное решает тренер или сам человек.
 */
export type GuardPart = 'knee' | 'lowback' | 'shoulder' | 'elbow' | 'neck';

const PART_WORDS: Array<[GuardPart, RegExp]> = [
  ['knee', /колен|knee/i],
  ['lowback', /поясниц|грыж|протруз|low(er)? ?back/i],
  ['shoulder', /плеч|shoulder/i],
  ['elbow', /локт|локоть|запяст|кист|elbow|wrist/i],
  // \b в JS не знает кириллицы — границы слова задаём сами («шея», «шею», но не «шейкер»)
  ['neck', /(^|[^а-яё])ше(я|и|ю|е|ей)(?![а-яё])|шейн|neck/i],
];

const RISKY: Record<GuardPart, RegExp> = {
  knee: /присед|squat|выпад|lunge|разгибани\S* (ног|голен)|leg extension|прыж|jump|зашагив|step.?up|пистолет|pistol|болгар|sissy|гакк|hack/i,
  // присед со штангой на спине и груди: на L3–L4 — 6–10 весов тела (Cappozzo 1985, по обзорам);
  // гоблет-присед и жим ногами остаются
  lowback: /станов|deadlift|румынск|good.?morning|гуд.?морнинг|наклон\S* со штанг|тяга штанги в наклоне|bent.?over|гиперэкст|hyperext|т-гриф|t-bar|back squat|front squat|barbell (full |back |front )?squat|присед\S* со штанг|фронтальн\S* присед/i,
  shoulder: /shoulder press|overhead press|military press|arnold|behind the neck|upright row|\bdips?\b|жим\S* над головой|армейск|жим гантелей сидя|жим штанги (стоя|сидя)|из-за головы|тяга к подбородку|брусь|арнольд/i,
  elbow: /французск|skull.?crusher|lying triceps extension|из-за головы|wrist curl|сгибани\S* запяст|reverse curl|обратным хватом на бицепс/i,
  neck: /шраг|shrug|behind the neck|из-за головы|мост на шее|neck/i,
};

export const GUARD_PART_RU: Record<GuardPart, string> = {
  knee: 'колени', lowback: 'поясницу', shoulder: 'плечи', elbow: 'локти и запястья', neck: 'шею',
};

/** Какие части тела человек просил беречь — по текстам ограничений. */
export function guardedParts(texts: Array<string | null | undefined>): GuardPart[] {
  const all = texts.filter(Boolean).join(' ');
  return PART_WORDS.filter(([, re]) => re.test(all)).map(([p]) => p);
}

/** Упражнение прямо грузит одну из частей, которые бережём. */
export function riskyForParts(ex: { nameRu: string; nameEn?: string | null }, parts: GuardPart[]): GuardPart | null {
  if (!parts.length) return null;
  const name = `${ex.nameEn ?? ''} ${ex.nameRu}`;
  return parts.find((p) => RISKY[p].test(name)) ?? null;
}

/**
 * Беречь колени — не только убрать присед и выпады. Жим ногами остаётся (в нём меньше
 * сжатия в колене, чем в приседе: Escamilla 2001), но не тяжёлым главным упражнением
 * на 4–6 повторов: при «Колени» упражнение, где главная мышца — квадрицепс, идёт
 * вспомогательным — 8–12 повторов с запасом. Возвращает копию дней.
 */
export function softenForGuard<E extends { exerciseId: string; role: string }, D extends { exercises: E[] }>(
  days: D[],
  parts: GuardPart[],
  primaryOf: (id: string) => readonly string[],
): D[] {
  if (!parts.includes('knee')) return days;
  return days.map((d) => ({
    ...d,
    exercises: d.exercises.map((e) => (e.role === 'main' && primaryOf(e.exerciseId)[0] === 'quads' ? { ...e, role: 'secondary' } : e)),
  }));
}
