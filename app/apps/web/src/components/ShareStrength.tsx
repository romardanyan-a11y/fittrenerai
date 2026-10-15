import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Momentum } from '@fit/domain';
import { APP_NAME } from '@fit/shared';
import { useApp } from '../store/app.js';
import { Card, Sheet, ListCard, ListRow } from './ui.js';
import { Icon, type IconName } from './Icon.js';
import { renderStrengthCard, type StrengthCardData } from '../lib/strengthCard.js';
import { canShareToStory, shareToStory, isTelegram, haptics } from '../platform/telegram.js';

const n = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');

/**
 * «Поделиться силовыми» — картинкой, а не скриншотом экрана (владелец 15.10.2026). Пять
 * самых частых упражнений с весом: максимум на раз, лучший подход и рост за месяц.
 * В Telegram картинка приходит в чат с ботом — оттуда её пересылают другу; можно и в историю.
 * На сайте — системное «Поделиться» телефона.
 */
export function ShareStrengthRow({ clientId, name, momentum }: { clientId: string; name: string; momentum?: Momentum | null }) {
  const toast = useApp((s) => s.toast);
  const forClient = useApp((s) => s.viewRole === 'client');
  const { data } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId) });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const lifts = (data?.exercises ?? []).filter((x) => x.kind === 'weight' && x.best > 0).sort((a, b) => b.count - a.count).slice(0, 5);
  if (!lifts.length) return null;

  function cardData(): StrengthCardData {
    return {
      name,
      subtitle: `по тренировкам в ${APP_NAME} · ${new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}`,
      lifts: lifts.map((x) => {
        const top = x.sessions.reduce((a, s) => (s.value > a.value ? s : a), x.sessions[0]!);
        const pct = x.monthPct ?? null;
        return {
          label: x.name,
          kg: Math.round(x.best * 2) / 2,
          sub: [top ? `лучший подход ${n(top.weightKg)} × ${top.reps}` : null, pct != null && pct > 0.4 ? `+${n(pct)} % за месяц` : null].filter(Boolean).join(' · '),
        };
      }),
      gains: (momentum?.progress ?? []).map((p) => ({ label: p.name, kg: p.gainKg })),
    };
  }

  async function toChat() {
    setBusy('chat');
    try {
      const blob = await renderStrengthCard(cardData());
      if (!isTelegram() && typeof navigator.share === 'function' && navigator.canShare?.({ files: [new File([blob], 'strength.png', { type: 'image/png' })] })) {
        await navigator.share({ files: [new File([blob], 'setly-strength.png', { type: 'image/png' })], title: `Силовые · ${APP_NAME}` });
      } else {
        const r = await api.shareReportCard(blob, `Мои силовые · ${APP_NAME}`);
        toast(r.sent ? (forClient ? 'Картинка в чате с ботом — перешли её другу' : 'Картинка в чате с ботом — перешлите её') : 'Не удалось отправить');
      }
      haptics.success();
      setOpen(false);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      toast(e instanceof Error && e.message === 'NO_TELEGRAM' ? 'Войди через Telegram, чтобы получить картинку' : 'Не удалось подготовить картинку');
    } finally {
      setBusy(null);
    }
  }
  async function toStory() {
    setBusy('story');
    try {
      const blob = await renderStrengthCard(cardData(), { story: true });
      const r = await api.shareReportCard(blob, undefined, true);
      if (!r.fileId) throw new Error('NO_FILE');
      shareToStory(`${window.location.origin}/api/media/${encodeURIComponent(r.fileId)}`, `Мои силовые в ${APP_NAME} 💪`);
      setOpen(false);
    } catch {
      toast('Не удалось подготовить историю');
    } finally {
      setBusy(null);
    }
  }

  const rows: Array<{ id: string; icon: IconName; title: string; hint: string; onClick: () => void }> = [
    {
      id: 'chat', icon: 'send', title: isTelegram() ? 'Картинкой в чат с ботом' : 'Поделиться картинкой',
      hint: isTelegram() ? 'оттуда перешлёшь другу' : 'в мессенджер или сохранить',
      onClick: () => void toChat(),
    },
    ...(canShareToStory() ? [{ id: 'story', icon: 'sparkles' as IconName, title: 'В историю Telegram', hint: 'картинка 9:16 — в редактор историй', onClick: () => void toStory() }] : []),
  ];

  return (
    <>
      <Card onClick={() => { haptics.selection(); setOpen(true); }} style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', minHeight: 56 }}>
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
          <Icon name="send" size={17} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Поделиться силовыми</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 1 }}>картинкой — без скриншотов: {lifts.length} {lifts.length === 1 ? 'упражнение' : lifts.length < 5 ? 'упражнения' : 'упражнений'} и рост</div>
        </div>
        <Icon name="chevron" size={16} color="var(--text-mute)" />
      </Card>
      <Sheet local open={open} onClose={() => setOpen(false)} title="Поделиться силовыми">
        <p style={{ margin: '-4px 0 12px', fontSize: 13, lineHeight: 1.45, color: 'var(--text-dim)' }}>
          На картинке — {lifts.map((x) => x.name.toLowerCase()).slice(0, 3).join(', ')}{lifts.length > 3 ? ' и другие' : ''}: максимум на раз, лучший подход и рост за месяц.
        </p>
        <ListCard style={{ background: 'var(--surface-2)' }}>
          {rows.map((r, i) => (
            <ListRow key={r.id} first={i === 0} onClick={busy ? undefined : r.onClick}>
              <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface)', color: 'var(--text-dim)' }}>
                <Icon name={r.icon} size={17} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{busy === r.id ? 'Готовлю картинку…' : r.title}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 1 }}>{r.hint}</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          ))}
        </ListCard>
      </Sheet>
    </>
  );
}
