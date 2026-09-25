import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { fmtTime } from '../../lib/dates.js';
import { withTransition } from '../../lib/transitions.js';
import { sessionRoute } from '../../lib/startSession.js';
import { Sheet, ListCard, ListRow, SectionTitle, EmptyState, Button } from '../../components/ui.js';
import { ClientPickList } from '../../components/ClientPicker.js';
import { Icon } from '../../components/Icon.js';

/**
 * «Кого тренируем?» — шторка центральной кнопки «+».
 *
 * Раньше «+» без идущей тренировки просто перекидывал на вкладку «Клиенты» —
 * ту же, что лежит слева от него, — и тренер делал ещё два тапа: клиент,
 * «Начать тренировку». Теперь сверху те, кто записан на сегодня (ради них
 * и открывают приложение в зале), ниже — все клиенты; тап сразу открывает
 * тренировку.
 */
export function QuickStartSheet() {
  const { close, closeNow, show } = useOverlay();
  const nav = useNavigate();
  // список клиентов рисует ClientPickList (тот же ключ запроса — из кэша); здесь он
  // нужен только чтобы решить, показывать ли «Совместную тренировку»
  const { data: clients = [] } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients('') });
  const { data: sessions = [] } = useQuery({ queryKey: ['schedule'], queryFn: () => api.getSchedule() });

  const today = useMemo(() => {
    const d = new Date();
    return sessions.filter((s) => {
      const t = new Date(s.scheduledAt);
      return t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth() && t.getDate() === d.getDate();
    });
  }, [sessions]);

  /** Шторка исчезает вместе со старым экраном — переход анимирует обе сразу. */
  function start(path: string) {
    withTransition(() => { closeNow(); nav(path); }, 'forward');
  }
  async function startClient(clientId: string, sessionId?: string) {
    const to = await sessionRoute(clientId, sessionId);
    if (to) start(to);
  }

  return (
    <Sheet open onClose={close} title="Кого тренируем?">
      {today.length > 0 && (
        <>
          <SectionTitle icon="calendar">Сегодня по записи</SectionTitle>
          <ListCard className="stagger-in" style={{ background: 'var(--surface-2)' }}>
            {today.map((s, i) => (
              <ListRow key={s.id} first={i === 0} onClick={() => void startClient(s.clientId, s.id)}>
                <span
                  className="mono"
                  style={{
                    minWidth: 52, padding: '6px 0', borderRadius: 10, textAlign: 'center', fontWeight: 800, fontSize: 13,
                    background: 'var(--volt-soft)', color: 'var(--volt-text)',
                  }}
                >
                  {fmtTime(s.scheduledAt)}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{s.clientName}</div>
                  <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.title}
                  </div>
                </div>
                <Icon name="play" size={16} color="var(--volt-text)" />
              </ListRow>
            ))}
          </ListCard>
        </>
      )}

      <SectionTitle icon="users">{today.length > 0 ? 'Все клиенты' : 'Клиенты'}</SectionTitle>
      <ClientPickList
        onPick={(id) => void startClient(id)}
        empty={(
          <EmptyState
            icon="users"
            title="Пока нет клиентов"
            description="Добавьте первого — и тренировка начнётся отсюда в один тап."
            action={<Button onClick={() => show('invite')}><Icon name="plus" size={16} /> Добавить клиента</Button>}
          />
        )}
      />

      {clients.length > 1 && (
        <Button variant="surface" full style={{ marginTop: 12 }} onClick={() => start('/group-workout')}>
          <Icon name="users" size={16} /> Совместная тренировка
        </Button>
      )}
    </Sheet>
  );
}
