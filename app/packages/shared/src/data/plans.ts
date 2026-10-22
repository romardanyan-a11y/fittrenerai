import type { Plan } from '../dto.js';

/**
 * Тарифы Setly — решение владельца 07.10.2026 («кто платит, сколько и за что»):
 * - тренер платит по числу клиентов (как TRNR, Trenda Coach, TrueCoach), клиенты тренера —
 *   бесплатно всегда; ИИ — во всех тарифах; за год −20 %;
 * - занимающийся сам — основа бесплатно, «Setly Pro» 299 ₽/мес или 1 990 ₽/год;
 * - ИИ-тренер клиентам тренера — в платных тарифах, до 30 вопросов на клиента в месяц.
 *
 * Здесь же лимиты (а не строками в таблице тарифов): один источник правды для сервера,
 * приложения и демо, и смена цены — обычная правка кода, без ручных правок прод-БД.
 */

/** Лимиты тарифа; −1 — без ограничения. */
export type PlanLimits = {
  max_clients: number;
  /** разбор текста тренировки, перенос дневника */
  ai_text_parse_monthly_limit: number;
  /** ИИ-тренировки и программы */
  ai_workout_generation_monthly_limit: number;
  /** ИИ-тренер в чате — у занимающегося сам (на весь аккаунт) */
  ai_coach_chat_monthly_limit: number;
  /** ИИ-тренер у клиента тренера — на каждого клиента в месяц; 0 — нет */
  client_ai_chat_monthly_limit: number;
  /** распознавание еды (фото, текст, этикетка) — на каждого человека в месяц */
  food_ai_monthly_limit: number;
  /** разбор недели ИИ-тренером — только у занимающегося сам (у клиента тренера неделю разбирает тренер) */
  ai_week_review_monthly_limit: number;
};

const COACH_PAID: Omit<PlanLimits, 'max_clients'> = {
  ai_text_parse_monthly_limit: -1,
  ai_workout_generation_monthly_limit: -1,
  ai_coach_chat_monthly_limit: 100,
  client_ai_chat_monthly_limit: 30,
  food_ai_monthly_limit: 120,
  ai_week_review_monthly_limit: 0,
};

export const PLAN_LIMITS: Record<string, PlanLimits> = {
  // бесплатный у тренера: до 3 клиентов, ИИ понемногу, ИИ-тренера у клиентов нет
  start: { max_clients: 3, ai_text_parse_monthly_limit: 10, ai_workout_generation_monthly_limit: 5, ai_coach_chat_monthly_limit: 10, client_ai_chat_monthly_limit: 0, food_ai_monthly_limit: 30, ai_week_review_monthly_limit: 0 },
  pro10: { max_clients: 10, ...COACH_PAID },
  pro25: { max_clients: 25, ...COACH_PAID },
  pro50: { max_clients: 50, ...COACH_PAID },
  studio: { max_clients: 200, ...COACH_PAID },
  // прежний «Pro» (подарки по приглашениям до 07.10.2026) — как Pro 50, в продаже нет
  pro: { max_clients: 50, ...COACH_PAID },
  // занимающийся сам: основа бесплатно, Pro — щедро. Разбор недели бесплатно — один в месяц
  // (попробовать), в Pro — каждую неделю (22.10.2026, docs/SELF_PRO_STRATEGY.md)
  self_free: { max_clients: 1, ai_text_parse_monthly_limit: 20, ai_workout_generation_monthly_limit: 3, ai_coach_chat_monthly_limit: 10, client_ai_chat_monthly_limit: 0, food_ai_monthly_limit: 30, ai_week_review_monthly_limit: 1 },
  self_pro: { max_clients: 1, ai_text_parse_monthly_limit: 60, ai_workout_generation_monthly_limit: 10, ai_coach_chat_monthly_limit: 100, client_ai_chat_monthly_limit: 0, food_ai_monthly_limit: 120, ai_week_review_monthly_limit: 6 },
};

/** 14 дней Pro новому тренеру — как у конкурентов. */
export const TRIAL_DAYS = 14;
export const TRIAL_PLAN = 'pro25';
/**
 * И занимающемуся сам — 14 дней Setly Pro (23.10.2026, docs/SELF_PRO_STRATEGY.md): за две недели
 * приходят два «Итога недели» с разбором ИИ — человек видит, за что платить. Пробные 17–32 дня
 * конвертируют в оплату лучше коротких (RevenueCat 2025); 14 — как у тренеров.
 */
export const SELF_TRIAL_PLAN = 'self_pro';
/** Первым 50 платящим тренерам — −50 % навсегда. */
export const FOUNDING_SLOTS = 50;
export const FOUNDING_DISCOUNT_PCT = 50;

export const PLANS: Plan[] = [
  {
    code: 'start', name: 'Бесплатный', audience: 'coach', priceMonthlyRub: 0, priceYearlyRub: 0, maxClients: 3, public: true,
    features: ['До 3 клиентов', 'Все функции приложения', 'ИИ — понемногу: 5 программ и 10 разборов текста в месяц'],
  },
  {
    code: 'pro10', name: 'Pro 10', audience: 'coach', priceMonthlyRub: 990, priceYearlyRub: 9490, maxClients: 10, public: true,
    features: ['До 10 клиентов', 'ИИ-программы и разборы — без лимита', 'ИИ-тренер у клиентов — 30 вопросов в месяц', 'Журнал Excel, переписка, залы'],
  },
  {
    code: 'pro25', name: 'Pro 25', audience: 'coach', priceMonthlyRub: 1990, priceYearlyRub: 18990, maxClients: 25, public: true,
    features: ['До 25 клиентов', 'Всё из Pro 10'],
  },
  {
    code: 'pro50', name: 'Pro 50', audience: 'coach', priceMonthlyRub: 2990, priceYearlyRub: 28690, maxClients: 50, public: true,
    features: ['До 50 клиентов', 'Всё из Pro 10'],
  },
  {
    code: 'studio', name: 'Студия', audience: 'coach', priceMonthlyRub: 4900, priceYearlyRub: 46990, maxClients: 200, public: true,
    features: ['До 200 клиентов', 'Всё из Pro 10', 'Для зала или команды тренеров'],
  },
  {
    code: 'pro', name: 'Pro', audience: 'coach', priceMonthlyRub: 1490, priceYearlyRub: null, maxClients: 50, public: false,
    features: ['До 50 клиентов', 'Всё из Pro 10'],
  },
  {
    code: 'self_pro', name: 'Setly Pro', audience: 'self', priceMonthlyRub: 299, priceYearlyRub: 1990, maxClients: 1, public: true,
    // что получает человек, а не квоты: первым — разбор недели, ради него и платят (как Hevy Trainer, Fitbod)
    features: ['Разбор недели от ИИ-тренера — каждую неделю', 'ИИ-тренер — 100 вопросов в месяц', 'Еда по фото и голосом — 120 в месяц', 'ИИ-программы — 10 в месяц'],
  },
];

export const planByCode = (code: string | null | undefined): Plan | undefined => PLANS.find((p) => p.code === code);
/** Цена с учётом периода и скидки первых тренеров. */
export function planPrice(plan: Plan, period: 'month' | 'year', discountPct = 0): number {
  const base = period === 'year' ? plan.priceYearlyRub ?? plan.priceMonthlyRub * 12 : plan.priceMonthlyRub;
  return Math.round((base * (100 - discountPct)) / 100);
}
