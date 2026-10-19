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
    // одна строка: готовые вопросы — внутри чата, на главной они были ещё тремя кнопками
    <div style={{ background: 'var(--surface)', borderRadius: 16, padding: '14px 16px', boxShadow: 'var(--card-shadow)', marginTop: 12 }}>
      <button
        onClick={() => show('coach', { clientId })}
        style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', border: 0, background: 'transparent', padding: 0, textAlign: 'left', color: 'var(--text)' }}
      >
        <span style={{ width: 40, height: 40, borderRadius: 13, background: 'var(--surface-2)', display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
          <Icon name="note" size={20} />
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: 'block', fontSize: 16 }}>Спросить ИИ-тренера</b>
          {/* превью последнего ответа — целиком он в чате по нажатию */}
          <span data-clamp-ok style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.3, overflow: 'hidden' }}>
            {last ? last.text.replace(/\s+/g, ' ') : 'Ответит по твоей программе и тренировкам'}
          </span>
        </span>
        <Icon name="chevron" size={18} />
      </button>
    </div>
  );
}
