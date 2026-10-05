import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readinessStatus } from '@fit/domain';
import { api } from '../api/index.js';
import { photoUrl } from '../lib/media.js';
import { Avatar, ListCard, ListRow, SearchField, EmptyState } from './ui.js';
import { Icon } from './Icon.js';

const STATUS_DOT: Record<string, string> = {
  ready: 'var(--ready)',
  partial: 'var(--partial)',
  fatigued: 'var(--fatigued)',
};

/**
 * Список клиентов тренера с поиском — везде, где надо выбрать «кого»: «Кого
 * тренируем?» у кнопки «+» и в конструкторе тренировки, «Кому отправить?» у
 * статьи. Один список на все места: клиент везде выглядит одинаково (аватар,
 * точка готовности, цель), и правка в одном месте не расходится с остальными.
 */
export function ClientPickList({
  onPick,
  trailing,
  empty,
  exclude,
}: {
  onPick: (clientId: string) => void;
  /** кого не показывать (например, того, чью программу копируем) */
  exclude?: string[];
  /** что справа в строке (по умолчанию — шеврон): например, «отправлено» */
  trailing?: (clientId: string) => React.ReactNode;
  /** что показать, когда клиентов нет совсем */
  empty?: React.ReactNode;
}) {
  const [search, setSearch] = useState('');
  // тот же ключ, что у «Кого тренируем?», — список не грузится второй раз
  const { data: clients = [], isLoading } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients('') });

  const q = search.trim().toLowerCase();
  const pool = exclude?.length ? clients.filter((c) => !exclude.includes(c.id)) : clients;
  const shown = q ? pool.filter((c) => c.fullName.toLowerCase().includes(q)) : pool;

  if (!isLoading && clients.length === 0) {
    return <>{empty ?? <EmptyState icon="users" title="Пока нет клиентов" />}</>;
  }
  return (
    <>
      {clients.length > 6 && (
        <SearchField value={search} onChange={setSearch} placeholder="Найти клиента" style={{ marginBottom: 10, background: 'var(--surface-2)' }} />
      )}
      <ListCard className="stagger-in" style={{ background: 'var(--surface-2)' }}>
        {shown.map((c, i) => {
          const st = readinessStatus(c.avgReadiness);
          return (
            <ListRow key={c.id} first={i === 0} onClick={() => onPick(c.id)}>
              <Avatar name={c.fullName} size={38} src={c.avatarFileId ? photoUrl(c.avatarFileId) : null} dot={st ? STATUS_DOT[st] : 'var(--idle)'} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{c.fullName}</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {/* готовность словами, а не только цветом точки на аватаре (разбор Impeccable 05.10) */}
                  {[c.avgReadiness != null ? `готовность ${c.avgReadiness}` : null, c.primaryGoal, c.lastVisit].filter(Boolean).join(' · ') || 'цель не задана'}
                </div>
              </div>
              {trailing ? trailing(c.id) : <Icon name="chevron" size={16} color="var(--text-mute)" />}
            </ListRow>
          );
        })}
        {q && shown.length === 0 && (
          <div style={{ padding: 'var(--s-4)', fontSize: 'var(--t-sm)', color: 'var(--text-mute)', textAlign: 'center' }}>Никого не нашлось</div>
        )}
      </ListCard>
    </>
  );
}
