/**
 * Переводчик названий упражнений EN→RU (для импорта free-exercise-db).
 * Приоритет: полный курируемый словарь data/ru-names.json (все 700+ названий,
 * переведены вручную) → точный мини-словарь → пословный глоссарий → EN как есть.
 * nameEn всегда сохраняется — поиск работает по обоим.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let RU_NAMES: Record<string, string> = {};
try {
  const raw: Record<string, string> = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'data/ru-names.json'), 'utf8'),
  );
  // регистронезависимый индекс: ключи датасетов различаются капитализацией
  for (const [k, v] of Object.entries(raw)) RU_NAMES[k.toLowerCase()] = v;
} catch {
  /* словаря нет — работаем по глоссарию */
}

/* Точные переводы самых ходовых упражнений (приоритет над глоссарием) */
const EXACT: Record<string, string> = {
  'barbell bench press - medium grip': 'Жим штанги лёжа средним хватом',
  'barbell full squat': 'Приседания со штангой',
  'barbell squat': 'Приседания со штангой',
  'barbell deadlift': 'Становая тяга',
  'romanian deadlift': 'Румынская тяга',
  'barbell shoulder press': 'Жим штанги стоя',
  'standing military press': 'Армейский жим',
  'pullups': 'Подтягивания',
  'pull-up': 'Подтягивания',
  'chin-up': 'Подтягивания обратным хватом',
  'dips - triceps version': 'Отжимания на брусьях (трицепс)',
  'push-up': 'Отжимания',
  'pushups': 'Отжимания',
  'bent over barbell row': 'Тяга штанги в наклоне',
  'seated cable rows': 'Тяга блока сидя',
  'wide-grip lat pulldown': 'Тяга верхнего блока широким хватом',
  'barbell curl': 'Сгибание рук со штангой',
  'hammer curls': 'Молотковые сгибания',
  'triceps pushdown': 'Разгибание рук на блоке',
  'crunches': 'Скручивания',
  'plank': 'Планка',
  'russian twist': 'Русские скручивания',
  'barbell hip thrust': 'Ягодичный мост со штангой',
  'barbell lunge': 'Выпады со штангой',
  'leg press': 'Жим ногами',
  'standing calf raises': 'Подъёмы на носки стоя',
  'face pull': 'Тяга к лицу',
  'front barbell squat': 'Фронтальные приседания',
  'incline dumbbell press': 'Жим гантелей на наклонной скамье',
  'dumbbell bench press': 'Жим гантелей лёжа',
  'dumbbell shoulder press': 'Жим гантелей сидя',
  'side lateral raise': 'Махи гантелями в стороны',
  'dumbbell bicep curl': 'Сгибание рук с гантелями',
  'concentration curls': 'Концентрированные сгибания',
  'dumbbell flyes': 'Разводка гантелей лёжа',
  'kettlebell swings': 'Махи гирей',
  'goblet squat': 'Гоблет-присед',
  'good morning': 'Наклоны со штангой (Good Morning)',
  'hanging leg raise': 'Подъём ног в висе',
  'sumo deadlift': 'Становая тяга сумо',
  't-bar row': 'Тяга Т-грифа',
  'upright barbell row': 'Тяга штанги к подбородку',
  'bulgarian split squat': 'Болгарские выпады',
};

/* Глоссарий: оборудование/паттерны/части тела. Порядок сборки: [снаряд] [движение] [уточнения] */
const WORDS: [RegExp, string][] = [
  [/\bbarbell\b/g, 'со штангой'],
  [/\bdumbbell\b/g, 'с гантелями'],
  [/\bkettlebell\b/g, 'с гирей'],
  [/\bcable\b/g, 'на блоке'],
  [/\bmachine\b/g, 'в тренажёре'],
  [/\bsmith\b/g, 'в Смите'],
  [/\bez[- ]bar\b/g, 'с EZ-грифом'],
  [/\bband\b/g, 'с резинкой'],
  [/\bbodyweight\b|\bbody weight\b/g, 'со своим весом'],
  [/\bmedicine ball\b/g, 'с медболом'],
  [/\bexercise ball\b|\bstability ball\b/g, 'на фитболе'],
  [/\bbench press\b/g, 'жим лёжа'],
  [/\bshoulder press\b|\boverhead press\b|\bmilitary press\b/g, 'жим над головой'],
  [/\bpress\b/g, 'жим'],
  [/\bsquat\b/g, 'присед'],
  [/\bdeadlift\b/g, 'становая тяга'],
  [/\blunge\b/g, 'выпады'],
  [/\brow\b/g, 'тяга'],
  [/\bpulldown\b/g, 'тяга верхнего блока'],
  [/\bpull[- ]?up\b/g, 'подтягивания'],
  [/\bchin[- ]?up\b/g, 'подтягивания обратным хватом'],
  [/\bpush[- ]?up\b/g, 'отжимания'],
  [/\bdip\b|\bdips\b/g, 'отжимания на брусьях'],
  [/\bcurl\b/g, 'сгибание'],
  [/\bextension\b/g, 'разгибание'],
  [/\bkickback\b/g, 'разгибание в наклоне'],
  [/\braise\b/g, 'подъём'],
  [/\bfly\b|\bflyes?\b/g, 'разводка'],
  [/\bcrunch\b/g, 'скручивания'],
  [/\btwist\b/g, 'повороты'],
  [/\bplank\b/g, 'планка'],
  [/\bshrug\b/g, 'шраги'],
  [/\bcalf\b|\bcalves\b/g, 'на носки'],
  [/\bswing\b/g, 'махи'],
  [/\bthruster\b/g, 'трастер'],
  [/\bclean\b/g, 'взятие'],
  [/\bsnatch\b/g, 'рывок'],
  [/\bjerk\b/g, 'толчок'],
  [/\bcarry\b/g, 'переноска'],
  [/\bwalk\b/g, 'ходьба'],
  [/\bjump\b/g, 'прыжки'],
  [/\bstretch\b/g, 'растяжка'],
  [/\bhold\b/g, 'удержание'],
  [/\bbridge\b/g, 'мост'],
  [/\bhip thrust\b/g, 'ягодичный мост'],
  [/\bstanding\b/g, 'стоя'],
  [/\bseated\b/g, 'сидя'],
  [/\blying\b/g, 'лёжа'],
  [/\bincline\b/g, 'на наклонной скамье'],
  [/\bdecline\b/g, 'на скамье с отрицательным наклоном'],
  [/\bbent[- ]over\b/g, 'в наклоне'],
  [/\bwide[- ]grip\b/g, 'широким хватом'],
  [/\bclose[- ]grip\b/g, 'узким хватом'],
  [/\breverse[- ]grip\b/g, 'обратным хватом'],
  [/\bone[- ]arm\b|\bsingle[- ]arm\b/g, 'одной рукой'],
  [/\bone[- ]leg\b|\bsingle[- ]leg\b/g, 'на одной ноге'],
  [/\balternating\b|\balternate\b/g, 'попеременно'],
  [/\bfront\b/g, 'фронтальный'],
  [/\bside\b|\blateral\b/g, 'в сторону'],
  [/\brear\b/g, 'задний'],
  [/\boverhead\b/g, 'над головой'],
  [/\bhammer\b/g, 'молотковый'],
  [/\bconcentration\b/g, 'концентрированный'],
  [/\bpreacher\b/g, 'на скамье Скотта'],
  [/\bsumo\b/g, 'сумо'],
  [/\bromanian\b/g, 'румынская'],
  [/\bbulgarian\b/g, 'болгарский'],
  [/\bgoblet\b/g, 'гоблет'],
  [/\bleg\b/g, 'ногами'],
  [/\blegs\b/g, 'ноги'],
  [/\barm\b/g, 'рукой'],
  [/\btriceps?\b/g, 'на трицепс'],
  [/\bbiceps?\b/g, 'на бицепс'],
  [/\bshoulders?\b/g, 'плечи'],
  [/\bchest\b/g, 'грудь'],
  [/\bback\b/g, 'спина'],
  [/\bglutes?\b/g, 'ягодицы'],
  [/\babs?\b|\babdominal\b/g, 'пресс'],
  [/\boblique\b/g, 'косые'],
  [/\bwrist\b/g, 'запястье'],
  [/\bneck\b/g, 'шея'],
  [/\bhip\b/g, 'таз'],
  [/\bknee\b/g, 'колено'],
  [/\bfloor\b/g, 'на полу'],
  [/\bsmith machine\b/g, 'в машине Смита'],
  [/\bt[- ]bar\b/g, 'Т-гриф'],
  [/\bv[- ]bar\b/g, 'V-рукоять'],
  [/\brope\b/g, 'канат'],
  [/\bsled\b/g, 'санки'],
  [/\bbox\b/g, 'на тумбу'],
  [/\bwall\b/g, 'у стены'],
  [/\bfarmers?\b/g, 'фермерская'],
  [/\bgood morning\b/g, 'наклоны Good Morning'],
];

export function translateName(en: string): string {
  const key = en.trim().toLowerCase();
  if (RU_NAMES[key]) return RU_NAMES[key]; // курируемый полный словарь (1900+ имён)
  if (EXACT[key]) return EXACT[key];
  let s = ` ${key.replace(/[()]/g, ' ')} `;
  for (const [re, ru] of WORDS) s = s.replace(re, ru);
  s = s.replace(/\s+/g, ' ').replace(/\s*-\s*/g, ' — ').trim();
  // капитализация первой буквы; если перевод не изменил строку — оставляем EN как есть
  const out = s.charAt(0).toUpperCase() + s.slice(1);
  return /[а-яё]/i.test(out) ? out : en;
}

/* ------- маппинг таксономий free-exercise-db → наши enum'ы ------- */
export const MUSCLE_MAP: Record<string, string> = {
  abdominals: 'abs',
  quadriceps: 'quads',
  shoulders: 'shoulders',
  chest: 'chest',
  hamstrings: 'hamstrings',
  triceps: 'triceps',
  biceps: 'biceps',
  lats: 'lats',
  'middle back': 'back',
  calves: 'calves',
  'lower back': 'lower_back',
  forearms: 'forearms',
  glutes: 'glutes',
  traps: 'traps',
  adductors: 'adductors',
  abductors: 'abductors',
  neck: 'traps',
};

export const EQUIPMENT_MAP: Record<string, string> = {
  barbell: 'barbell',
  dumbbell: 'dumbbells',
  cable: 'cable',
  machine: 'machine',
  kettlebells: 'kettlebell',
  bands: 'resistance_band',
  'medicine ball': 'medicine_ball',
  'exercise ball': 'medicine_ball',
  'body only': 'bodyweight',
  'e-z curl bar': 'barbell',
  'foam roll': 'bodyweight',
  other: 'bodyweight',
};
