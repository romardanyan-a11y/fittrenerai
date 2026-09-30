/**
 * Упражнения на время: планка, растяжка, изометрия, «стульчик», удержания. У них
 * записываем секунды, а не повторы и вес — «планка 15 повторов» ничего не значит
 * (жалоба владельца, сентябрь 2026).
 *
 * Признак — по названию: отдельного поля в каталоге нет, а названия у нас свои
 * и единообразные. Динамические варианты («отжимания с переходом в планку», «подъём
 * таза из планки», «боковая планка с отведением бедра») — на повторы.
 *
 * Секунды лежат в том же поле `reps`: схема подходов не меняется, старые записи
 * читаются как были, а тоннаж и рекорды у таких упражнений и так нулевые (вес 0).
 */
// \b в JS не работает с кириллицей — границы слова «вис» задаём пробелами
const TIMED_RU = /(планк|растяжк|изометрич|стульчик|удержани|статическ|(^|\s)вис(\s|$))/i;
const DYNAMIC_RU = /(отжиман|подъ[её]м|касани|отведени|приведени|разводк|с переходом|марш|покачиван|динамическ|раскачиван|шраги|взятие|рывок|наклон|скалолаз|дворник|кругов|выпад)/i;
const TIMED_EN = /(plank|side bridge|\bstretch\b|isometric|\bhold\b|wall sit|dead hang|l-sit|hollow)/i;
const DYNAMIC_EN = /(push-?up|butt-?ups|\btap\b|abduction|adduction|raise|march|dynamic|rocking|slinger|clean|snatch|shrug|good morning|climber|\bfly\b|wiper|circle|lunge)/i;

export function isTimedExercise(name: string | null | undefined, nameEn?: string | null): boolean {
  if (name && TIMED_RU.test(name)) return !DYNAMIC_RU.test(name);
  if (nameEn && TIMED_EN.test(nameEn)) return !DYNAMIC_EN.test(nameEn);
  return false;
}

/**
 * Секунды для упражнения на время, если в плане стоят «повторы» (старые программы и
 * шаблоны писали планке 15): до 20 — это явно не секунды, берём по уровню.
 */
export function timedSeconds(reps: number | null | undefined, level?: string | null): number {
  if (reps != null && reps >= 20) return Math.round(reps);
  return level === 'advanced' ? 60 : level === 'intermediate' ? 45 : 30;
}

/** 45 → «45 с», 90 → «1:30», 600 → «10:00». */
export function fmtSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} с`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
