import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkoutSummary } from '@fit/shared';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import type { CoachFeedItem } from '../api/types.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { errorText } from '../lib/errors.js';
import { photoUrl } from '../lib/media.js';
import { haptics } from '../platform/telegram.js';
import { Avatar, ListCard, ListRow, SectionTitle, MoreButton } from './ui.js';
import { Icon } from './Icon.js';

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

// число с единицей — неразрывным пробелом: на 320px «9,2» оставалось на строке, а «т» уезжало на следующую
function summary(w: CoachFeedItem): string {
  return [
    w.title,
    w.minutes ? `${w.minutes}\u00a0мин` : null,
    w.totalSets ? `${w.doneSets}/${w.totalSets}\u00a0подх.${w.timeBoxed ? ' · сжата' : ''}` : null,
    w.tonnageKg >= 100 ? `${String(Math.round(w.tonnageKg / 100) / 10).replace('.', ',')}\u00a0т` : null,
  ].filter(Boolean).join(' · ');
}

/** Строка ленты → разбор тренировки (шторка «past»): подходы и веса этой сессии. */
function asSummary(w: CoachFeedItem): WorkoutSummary {
  const day = (iso: string) => { const d = new Date(iso); d.setHours(0, 0, 0, 0); return d.getTime(); };
  return {
    id: w.id,
    title: w.title,
    setsCount: w.doneSets,
    tonnage: Math.round(w.tonnageKg / 100) / 10,
    daysAgo: Math.max(0, Math.round((day(new Date().toISOString()) - day(w.completedAt)) / DAY)),
  };
}

/** Частые слова тренера о тренировке — одним касанием (как шаблоны ответов в Everfit). */
const COMMENT_SUGGESTIONS = [
  'Отличная работа! 💪',
  'Видно прогресс — так держать!',
  'Как самочувствие после?',
  'В следующий раз прибавим вес',
  'Не забудь про растяжку 🧘',
];

/**
 * Пара своих слов о тренировке (как комментарии тренера в PT Distinction и TrueCoach) —
 * клиенту в приложение и в бота. Живёт в разборе тренировки: пишут, глядя на подходы.
 */
export function useWorkoutComment() {
  const toast = useApp((s) => s.toast);
  const prompt = useApp((s) => s.prompt);
  const qc = useQueryClient();
  return async function comment(w: CoachFeedItem) {
    const first = w.clientName.split(' ')[0];
    const text = await prompt({
      title: `${first} — о тренировке`,
      message: `«${w.title}» · ${first} увидит в приложении и получит в Telegram`,
      placeholder: 'Например: хороший темп, в четверг прибавим',
      confirmLabel: 'Отправить',
      maxLength: 500,
      multiline: true,
      suggestions: COMMENT_SUGGESTIONS,
    });
    const clean = text?.trim();
    if (!clean) return;
    const before = w.comment;
    qc.setQueryData<CoachFeedItem[]>(['coach-feed'], (list) => list?.map((x) => (x.id === w.id ? { ...x, comment: clean } : x)));
    try {
      const r = await api.commentOnWorkout(w.id, clean);
      haptics.success();
      toast(r.sent ? `${first} получит сообщение в Telegram` : `Сохранено — ${first} увидит у себя в приложении`);
    } catch (e) {
      qc.setQueryData<CoachFeedItem[]>(['coach-feed'], (list) => list?.map((x) => (x.id === w.id ? { ...x, comment: before } : x)));
      toast(errorText(e, 'Не удалось отправить'));
    }
  };
}

/**
 * «Сделали тренировку» — лента на «Сегодня»: что клиенты сделали за последние дни,
 * и одно касание «👏» — клиенту уходит похвала в бота. Раньше тренер узнавал о
 * тренировке онлайн-клиента, только открыв его карточку, а похвалить можно было,
 * лишь написав руками в Telegram.
 *
 * «Меньше кнопок» (04.10.2026): в строке одна кнопка — «👏». Тап по строке открывает
 * разбор тренировки — подходы и веса, там же «Написать о тренировке» и карточка клиента.
 * Раньше в строке было три цели: строка, «Написать» и «👏».
 */
export function CoachFeed() {
  const toast = useApp((s) => s.toast);
  const show = useOverlay((s) => s.show);
  const qc = useQueryClient();
  const { data: feed = [] } = useQuery({ queryKey: ['coach-feed'], queryFn: () => api.getCoachFeed() });
  const [all, setAll] = useState(false);
  const recent = feed.filter((w) => Date.now() - new Date(w.completedAt).getTime() < 3 * DAY);
  if (!recent.length) return null;
  const shown = all ? recent : recent.slice(0, 3);

  async function react(w: CoachFeedItem) {
    if (w.reaction) return;
    haptics.impact('medium');
    // сразу на экране, не дожидаясь сервера
    qc.setQueryData<CoachFeedItem[]>(['coach-feed'], (list) => list?.map((x) => (x.id === w.id ? { ...x, reaction: '👏' } : x)));
    try {
      const r = await api.reactToWorkout(w.id, '👏');
      toast(r.sent ? (w.milestone ? `${w.clientName.split(' ')[0]} получит поздравление с ${w.milestone}-й тренировкой` : `${w.clientName.split(' ')[0]} получит 👏 в Telegram`) : 'Отмечено 👏');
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
          <ListRow
            key={w.id}
            first={i === 0}
            onClick={() => show('past', { workout: asSummary(w), clientId: w.clientId, feedId: w.id })}
            openLabel={`Разбор тренировки: ${w.clientName}`}
          >
            <Avatar name={w.clientName} size={40} src={w.avatarFileId ? photoUrl(w.avatarFileId) : null} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '2px 6px', minWidth: 0 }}>
                {/* переносится, а не обрезается: на 320px «Дмитрий Кузнецов» не влезал рядом с «без вас» */}
                <span style={{ fontWeight: 600, fontSize: 14, overflowWrap: 'anywhere', minWidth: 0 }}>{w.clientName}</span>
                {w.mode === 'online' && (
                  <span style={{ flexShrink: 0, padding: '1px 7px', borderRadius: 999, background: 'var(--surface-2)', color: 'var(--text-mute)', fontSize: 12, fontWeight: 600 }}>без вас</span>
                )}
              </div>
              <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.35 }}>
                {summary(w)}
                <span style={{ whiteSpace: 'nowrap' }}> · {when(w.completedAt)}</span>
              </div>
              {/* круглая тренировка — повод поздравить (👏 справа уйдёт клиенту с числом) */}
              {w.milestone ? (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 5, padding: '3px 9px 3px 6px', borderRadius: 999, background: 'var(--tint-yellow)', color: 'var(--plate-yellow-text)', fontSize: 14, fontWeight: 650 }}>
                  <Icon name="trophy" size={14} strokeWidth={2.2} />
                  {w.milestone}-я тренировка{w.reaction ? '' : ' — поздравьте'}
                </div>
              ) : null}
              {/* что написал клиент — первым: «новый зал», «плечо щёлкает» объясняют цифры */}
              {(w.clientNote || (w.clientNotes ?? 0) > 0) && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, marginTop: 4, color: 'var(--text)', fontSize: 14, fontWeight: 600, lineHeight: 1.35 }}>
                  <Icon name="chat" size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {w.clientNote ? `«${w.clientNote}»` : ''}
                    {(w.clientNotes ?? 0) > 0 && (
                      <span style={{ color: 'var(--text-mute)', fontWeight: 500 }}>
                        {w.clientNote ? ' · ' : ''}{pluralRu(w.clientNotes!, 'комментарий', 'комментария', 'комментариев')} к упражнениям
                      </span>
                    )}
                  </span>
                </div>
              )}
              {/* что тренер уже написал — строкой, а не кнопкой: написать ещё — в разборе */}
              {w.comment && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, marginTop: 4, color: 'var(--text-dim)', fontSize: 14, fontWeight: 600, lineHeight: 1.35 }}>
                  <Icon name="note" size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  {/* целиком, переносом: комментарий клиента короткий, и прятать его конец незачем */}
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    «{w.comment}»
                  </span>
                </div>
              )}
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); void react(w); }}
              aria-label={w.reaction ? `Вы отметили: ${w.reaction}` : `Похвалить: ${w.clientName}`}
              aria-pressed={!!w.reaction}
              disabled={!!w.reaction}
              style={{
                flexShrink: 0, width: 44, height: 44, borderRadius: 999, border: 0, fontSize: w.reaction ? 21 : 19, lineHeight: 1,
                display: 'grid', placeItems: 'center',
                // отмечено — обводкой тушью, как выбранное в списке, без жёлтой заливки
                background: 'var(--surface-2)', boxShadow: w.reaction ? 'inset 0 0 0 1.5px var(--text)' : undefined,
                filter: w.reaction ? undefined : 'grayscale(0.35)',
                animation: w.reaction ? 'check-pop .35s var(--ease-quick)' : undefined,
              }}
            >
              👏
            </button>
          </ListRow>
        ))}
      </ListCard>
      {recent.length > 3 && !all && (
        <MoreButton onClick={() => setAll(true)}>Показать все · {recent.length}</MoreButton>
      )}
    </>
  );
}
