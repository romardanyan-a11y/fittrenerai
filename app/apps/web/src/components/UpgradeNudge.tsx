import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PLAN_LIMITS } from '@fit/shared/data';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { haptics } from '../platform/telegram.js';
import { Icon } from './Icon.js';
import { track } from '../lib/analytics.js';

/**
 * «Лимит кончился — вот что даст Pro»: в момент, когда человек упёрся в лимит ИИ на бесплатном.
 * Только когда онлайн-оплата подключена (иначе платить некуда — остаётся «новые с 1-го числа») и
 * только тому, кто платит сам: клиент тренера тариф не покупает. Сравнение — числами из того же
 * plans.ts, что и тарифы, чтобы не разъезжалось.
 */
export type NudgeKind = 'chat' | 'food' | 'program' | 'clients';

const FREE_LIMIT_KEY: Record<Exclude<NudgeKind, 'clients'>, keyof (typeof PLAN_LIMITS)[string]> = {
  chat: 'ai_coach_chat_monthly_limit',
  food: 'food_ai_monthly_limit',
  program: 'ai_workout_generation_monthly_limit',
};

function selfLine(kind: NudgeKind): string {
  if (kind === 'clients') return '';
  const key = FREE_LIMIT_KEY[kind];
  const pro = PLAN_LIMITS.self_pro![key];
  const free = PLAN_LIMITS.self_free![key];
  if (kind === 'chat') return `${pro} вопросов ИИ-тренеру в месяц вместо ${free}`;
  if (kind === 'food') return `${pro} распознаваний еды в месяц вместо ${free}`;
  return `${pro} ИИ-программ в месяц вместо ${free}`;
}

function coachLine(kind: NudgeKind): string {
  return kind === 'clients' ? 'больше мест для клиентов и ИИ без лимита' : 'ИИ-программы и разборы без лимита';
}

export function UpgradeNudge({ kind, onBeforeOpen }: { kind: NudgeKind; onBeforeOpen?: () => void }) {
  const role = useApp((s) => s.session?.role);
  const { show } = useOverlay();
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription(), enabled: role !== 'client' });
  const shown = role !== 'client' && !!sub?.billingLive && sub.status === 'free' && (sub.planCode === 'start' || sub.planCode === 'self_free');
  // сколько раз показали и сколько нажали — так видно, какой лимит продаёт Pro
  useEffect(() => { if (shown) track('upgrade_nudge', { kind, action: 'view' }); }, [shown, kind]);
  // упёрлись на платном (Pro кончился лимит) — продавать нечего, хватит «с 1-го числа»
  if (!shown || !sub) return null;
  const self = sub.audience === 'self';
  return (
    <div className="upgrade-nudge">
      <span className="upgrade-nudge-icon" aria-hidden><Icon name="sparkles" size={18} /></span>
      <span className="upgrade-nudge-text">
        <b>{self ? 'В Setly Pro' : 'На тарифе Pro'}</b>
        <small>{self ? selfLine(kind) : coachLine(kind)}</small>
      </span>
      <button
        type="button"
        className="upgrade-nudge-btn"
        onClick={() => { haptics.impact('light'); track('upgrade_nudge', { kind, action: 'click' }); onBeforeOpen?.(); show('billing'); }}
      >
        {self ? 'Тариф' : 'Тарифы'}
      </button>
    </div>
  );
}
