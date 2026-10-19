import { Icon } from './Icon.js';

/** «придёт» / «просит перенести» — ответ клиента кнопкой в боте. */
export function ResponseBadge({ response }: { response: 'confirmed' | 'reschedule' }) {
  const ok = response === 'confirmed';
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0, fontWeight: 600,
        color: ok ? 'var(--ready)' : 'var(--partial)',
      }}
    >
      <Icon name={ok ? 'check' : 'refresh'} size={11} strokeWidth={2.6} />
      {ok ? 'придёт' : 'просит перенести'}
    </span>
  );
}
