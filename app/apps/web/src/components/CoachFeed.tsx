import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { CoachFeedItem } from '../api/types.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { photoUrl } from '../lib/media.js';
import { haptics } from '../platform/telegram.js';
import { Avatar, ListCard, ListRow, SectionTitle } from './ui.js';

const DAY = 86_400_000;

function when(iso: string): string {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} мин назад`;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - day.getTime()) / DAY);
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return `сегодня в ${hm}`;
  if (diff === 1) return `вчера в ${hm}`;
  return d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' });
}

function summary(w: CoachFeedItem): string {
  return [
    w.title,
    w.minutes ? `${w.minutes} мин` : null,
    w.totalSets ? `${w.doneSets}/${w.totalSets} подх.` : null,
    w.tonnageKg >= 100 ? `${String(Math.round(w.tonnageKg / 100) / 10).replace('.', ',')} т` : null,
  ].filter(Boolean).join(' · ');
}

/**
 * «Сделали тренировку» — лента на «Сегодня»: что клиенты сделали за последние дни,
 * и одно касание «👏» — клиенту уходит похвала в бота. Раньше тренер узнавал о
 * тренировке онлайн-клиента, только открыв его карточку, а похвалить можно было,
 * лишь написав руками в Telegram.
 */
export function CoachFeed({ onOpen }: { onOpen: (clientId: string) => void }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: feed = [] } = useQuery({ queryKey: ['coach-feed'], queryFn: () => api.getCoachFeed() });
  const [all, setAll] = useState(false);
  const recent = feed.filter((w) => Date.now() - new Date(w.completedAt).getTime() < 3 * DAY);
  if (!recent.length) return null;
  const shown = all ? recent : recent.slice(0, 4);

  async function react(w: CoachFeedItem) {
    if (w.reaction) return;
    haptics.impact('medium');
    // сразу на экране, не дожидаясь сервера
    qc.setQueryData<CoachFeedItem[]>(['coach-feed'], (list) => list?.map((x) => (x.id === w.id ? { ...x, reaction: '👏' } : x)));
    try {
      const r = await api.reactToWorkout(w.id, '👏');
      toast(r.sent ? `${w.clientName.split(' ')[0]} получит 👏 в Telegram` : 'Отмечено 👏');
    } catch (e) {
      qc.setQueryData<CoachFeedItem[]>(['coach-feed'], (list) => list?.map((x) => (x.id === w.id ? { ...x, reaction: null } : x)));
      toast(errorText(e, 'Не удалось отправить'));
    }
  }

  return (
    <>
      <SectionTitle icon="check">Сделали тренировку</SectionTitle>
      <ListCard>
        {shown.map((w, i) => (
          <ListRow key={w.id} first={i === 0} onClick={() => onOpen(w.clientId)}>
            <Avatar name={w.clientName} size={40} src={w.avatarFileId ? photoUrl(w.avatarFileId) : null} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '2px 6px', minWidth: 0 }}>
                {/* переносится, а не обрезается: на 320px «Дмитрий Кузнецов» не влезал рядом с «сам» */}
                <span style={{ fontWeight: 700, fontSize: 14.5, overflowWrap: 'anywhere', minWidth: 0 }}>{w.clientName}</span>
                {w.mode === 'online' && (
                  <span style={{ flexShrink: 0, padding: '1px 7px', borderRadius: 999, background: 'var(--surface-2)', color: 'var(--text-mute)', fontSize: 11, fontWeight: 700 }}>сам</span>
                )}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.35 }}>
                {summary(w)}
                <span style={{ whiteSpace: 'nowrap' }}> · {when(w.completedAt)}</span>
              </div>
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); void react(w); }}
              aria-label={w.reaction ? `Вы отметили: ${w.reaction}` : `Похвалить: ${w.clientName}`}
              aria-pressed={!!w.reaction}
              disabled={!!w.reaction}
              style={{
                flexShrink: 0, width: 44, height: 44, borderRadius: 999, border: 0, fontSize: w.reaction ? 21 : 19, lineHeight: 1,
                display: 'grid', placeItems: 'center',
                background: w.reaction ? 'color-mix(in srgb, var(--c-yellow) 22%, transparent)' : 'var(--surface-2)',
                filter: w.reaction ? undefined : 'grayscale(0.35)',
                animation: w.reaction ? 'check-pop .35s var(--ease-spring)' : undefined,
              }}
            >
              👏
            </button>
          </ListRow>
        ))}
      </ListCard>
      {recent.length > 4 && !all && (
        <button onClick={() => setAll(true)} style={{ display: 'block', margin: '8px auto 0', padding: '6px 12px', border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 13, fontWeight: 700 }}>
          Показать все · {recent.length}
        </button>
      )}
    </>
  );
}
