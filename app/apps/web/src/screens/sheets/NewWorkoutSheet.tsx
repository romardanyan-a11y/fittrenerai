import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { useIsSelf } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { useBuilder } from '../../store/builder.js';
import { withTransition } from '../../lib/transitions.js';
import { sessionRoute } from '../../lib/startSession.js';
import { Sheet, ListCard, ListRow } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';

/**
 * «Новая тренировка» — центральная «+» у клиента и у занимающегося сам.
 *
 * Раньше «+» сразу открывал пустую тренировку: собрать план заранее (упражнения,
 * подходы, вес) клиент не мог — конструктор был только у тренера, а ИИ на одну
 * тренировку спрятан за «Больше настроек». Здесь все способы начать — рядом.
 */
export function NewWorkoutSheet() {
  const { ctx, close, closeNow, show } = useOverlay();
  const clientId = ctx.clientId as string;
  const isSelf = useIsSelf();
  const nav = useNavigate();
  const { data: recent = [] } = useQuery({ queryKey: ['recent', clientId], queryFn: () => api.getRecentWorkouts(clientId) });
  const last = recent[0];

  async function go(query = '') {
    const to = await sessionRoute(clientId);
    if (!to) return;
    withTransition(() => { closeNow(); nav(`${to}${query}`); }, 'forward');
  }

  const rows: Array<{ icon: IconName; title: string; hint: string; onClick: () => void }> = [
    {
      icon: 'blocks', title: 'Собрать самому', hint: 'упражнения, подходы и вес — заранее',
      onClick: () => { useBuilder.getState().start({ clientId }); show('builder'); },
    },
    // ИИ на одну тренировку — тратит AI-лимит; у клиента с тренером он тренерский,
    // поэтому генератор ему не открываем (сервер тоже пускает только владельца)
    ...(isSelf ? [{
      icon: 'sparkles' as IconName, title: 'Составит ИИ', hint: 'под цель и то, какие мышцы отдохнули',
      onClick: () => show('ai', { clientId, mode: 'workout' }),
    }] : []),
    ...(last ? [{
      icon: 'refresh' as IconName, title: `Повторить «${last.title}»`, hint: 'те же упражнения и веса',
      onClick: () => void go(`?repeat=${encodeURIComponent(last.id)}`),
    }] : []),
    {
      icon: 'play', title: 'Пустая тренировка', hint: 'упражнения добавишь по ходу',
      onClick: () => void go(),
    },
  ];

  return (
    <Sheet open onClose={close} title="Новая тренировка">
      <ListCard className="stagger-in" style={{ background: 'var(--surface-2)' }}>
        {rows.map((r, i) => (
          <ListRow key={r.title} first={i === 0} onClick={r.onClick}>
            <span
              style={{
                width: 38, height: 38, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center',
                background: i === 0 ? 'var(--volt-soft)' : 'var(--surface)', border: '1px solid var(--line)',
                color: i === 0 ? 'var(--volt-text)' : 'var(--text-dim)',
              }}
            >
              <Icon name={r.icon} size={18} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.title}</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{r.hint}</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        ))}
      </ListCard>
    </Sheet>
  );
}
