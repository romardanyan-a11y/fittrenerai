import type { Plan } from '../dto.js';

/** Billing plans (03_BILLING_STRATEGY) — RU pricing. */
export const PLANS: Plan[] = [
  {
    code: 'start',
    name: 'Старт',
    priceMonthlyRub: 0,
    maxClients: 2,
    features: ['До 2 клиентов', 'Ручное ведение тренировок', '5 AI-парсингов / мес', 'Базовая история'],
  },
  {
    code: 'pro',
    name: 'Pro',
    priceMonthlyRub: 1490,
    maxClients: 50,
    features: [
      'До 50 клиентов',
      'AI-парсер текста — без лимита',
      'AI-генератор тренировок — без лимита',
      'Карта восстановления',
      'Аналитика прогресса',
      'Уведомления в Telegram',
    ],
  },
  {
    code: 'studio',
    name: 'Студия',
    priceMonthlyRub: 4900,
    maxClients: 200,
    features: [
      'Команда тренеров',
      '200+ клиентов',
      'Общие шаблоны',
      'Дашборд студии',
      'Приоритетная поддержка',
    ],
  },
];
