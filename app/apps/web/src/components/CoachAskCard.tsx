import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { Icon } from './Icon.js';

/** Готовые вопросы ИИ-тренеру — на главной и над полем ввода в чате. */
export const COACH_QUESTIONS = [
  'Разбери последнюю тренировку',
  'Какой вес ставить сегодня?',
  'Что-то болит. Что заменить?',
  'Как идёт мой прогресс?',
  'Что поесть до и после тренировки?',
];

/**
 * Вход в чат с ИИ-тренером на главной у занимающегося сам: последняя реплика
 * тренера (если разговор уже был) и готовые вопросы — тап сразу задаёт вопрос.
 */
export function CoachAskCard({ clientId }: { clientId: string }) {
  const show = useOverlay((s) => s.show);
  const { data } = useQuery({ queryKey: ['coachChat', clientId], queryFn: () => api.getCoachChat(clientId), staleTime: 60_000 });
  if (data && !data.available) return null;
  const last = [...(data?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
  return (
    <div style={{ background: 'var(--surface)', borderRadius: 22, padding: '14px 16px 12px', boxShadow: 'var(--card-shadow)', marginTop: 12 }}>
      <button
        onClick={() => show('coach', { clientId })}
        style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', border: 0, background: 'transparent', padding: 0, textAlign: 'left', color: 'var(--text)' }}
      >
        <span style={{ width: 40, height: 40, borderRadius: 13, background: 'var(--surface-2)', display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
          <Icon name="sparkles" size={20} />
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: 'block', fontSize: 16 }}>Спроси тренера</b>
          <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.3, overflow: 'hidden' }}>
            {last ? last.text.replace(/\s+/g, ' ') : 'Ответит по твоей программе и тренировкам'}
          </span>
        </span>
        <Icon name="chevron" size={18} />
      </button>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none', margin: '12px -16px 0', padding: '0 16px 2px' }}>
        {COACH_QUESTIONS.slice(0, 3).map((q) => (
          <button
            key={q}
            onClick={() => show('coach', { clientId, question: q })}
            style={{ flex: '0 0 auto', border: 0, borderRadius: 999, padding: '8px 12px', fontSize: 13, fontWeight: 500, background: 'var(--surface-2)', color: 'var(--text)' }}
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}
