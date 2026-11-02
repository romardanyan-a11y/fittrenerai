import { searchByName } from '@fit/domain';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Momentum } from '@fit/domain';
import { APP_NAME } from '@fit/shared';
import { useApp } from '../store/app.js';
import { Card, Sheet, ListCard, ListRow, Button, MoreButton, SearchField } from './ui.js';
import { storageGet, storageSet } from '../lib/storage.js';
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
  // какие упражнения на картинке — выбирает сам (владелец 15.10.2026: «добавить конкретные
  // упражнения, а не просто те, что по умолчанию»); по умолчанию — пять самых частых
  const key = `fit.share.lifts.${clientId}`;
  const [chosen, setChosen] = useState<string[] | null>(() => {
    try { const v = JSON.parse(storageGet(key) ?? 'null') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null; } catch { return null; }
  });
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const all = (data?.exercises ?? []).filter((x) => x.kind === 'weight' && x.best > 0).sort((a, b) => b.count - a.count);
  const picked = chosen?.filter((id) => all.some((x) => x.exerciseId === id)) ?? [];
  const lifts = picked.length ? all.filter((x) => picked.includes(x.exerciseId)) : all.slice(0, 5);
  if (!all.length) return null;
  const MAX = 6;
  function toggle(id: string) {
    haptics.selection();
    const base = picked.length ? picked : lifts.map((x) => x.exerciseId);
    const next = base.includes(id) ? base.filter((x) => x !== id) : base.length >= MAX ? base : [...base, id];
    setChosen(next);
    try { storageSet(key, JSON.stringify(next)); } catch { /* нет хранилища — выбор живёт до закрытия */ }
  }
  const list = searchByName(all, q, (x) => x.name);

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
      // рост — только по тем упражнениям, что на картинке
      gains: (momentum?.progress ?? []).filter((p) => lifts.some((l) => l.exerciseId === p.exerciseId)).map((p) => ({ label: p.name, kg: p.gainKg })),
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
          <div style={{ fontWeight: 600, fontSize: 14 }}>Поделиться силовыми</div>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 1 }}>картинкой — без скриншотов: {lifts.length} {lifts.length === 1 ? 'упражнение' : lifts.length < 5 ? 'упражнения' : 'упражнений'} и рост</div>
        </div>
        <Icon name="chevron" size={16} color="var(--text-mute)" />
      </Card>
      <Sheet local open={open} onClose={() => { setOpen(false); setPicking(false); }} title={picking ? 'Что на картинке' : 'Поделиться силовыми'}>
        {picking ? (
          <>
            <p style={{ margin: '-4px 0 12px', fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>
              {forClient ? 'Отметь' : 'Отметьте'} до {MAX} упражнений — на картинке будет максимум на раз и лучший подход каждого. Выбор запомнится.
            </p>
            {all.length > 8 && <SearchField value={q} onChange={setQ} placeholder="Найти упражнение" style={{ marginBottom: 10 }} />}
            <div className="pick-list">
              {list.map((x) => {
                const on = lifts.some((l) => l.exerciseId === x.exerciseId);
                const full = !on && lifts.length >= MAX;
                return (
                  <button key={x.exerciseId} type="button" role="checkbox" aria-checked={on} disabled={full} className={on ? 'pick-row on' : 'pick-row'} onClick={() => toggle(x.exerciseId)} style={full ? { opacity: 0.5 } : undefined}>
                    <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                      <b>{x.name}</b>
                      <small>около {n(x.best)} кг на раз · тренировок: {x.count}</small>
                    </span>
                    <i aria-hidden>{on && <Icon name="check" size={14} strokeWidth={3} />}</i>
                  </button>
                );
              })}
              {!list.length && <div style={{ fontSize: 14, color: 'var(--text-mute)', padding: '10px 2px' }}>Ничего не нашлось</div>}
            </div>
            <Button full disabled={!lifts.length} onClick={() => setPicking(false)} style={{ marginTop: 12 }}>
              {lifts.length ? `Готово · ${lifts.length} из ${MAX}` : 'Отметьте хотя бы одно'}
            </Button>
          </>
        ) : (
          <>
            <p style={{ margin: '-4px 0 10px', fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>
              На картинке — {lifts.map((x) => x.name.toLowerCase()).join(', ')}: максимум на раз, лучший подход и рост за месяц.
            </p>
            <MoreButton full onClick={() => { haptics.selection(); setQ(''); setPicking(true); }} style={{ marginBottom: 12 }}>
              Выбрать упражнения · {lifts.length}
            </MoreButton>
            <ListCard style={{ background: 'var(--surface-2)' }}>
              {rows.map((r, i) => (
                <ListRow key={r.id} first={i === 0} onClick={busy ? undefined : r.onClick}>
                  <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface)', color: 'var(--text-dim)' }}>
                    <Icon name={r.icon} size={17} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>{busy === r.id ? 'Готовлю картинку…' : r.title}</div>
                    <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 1 }}>{r.hint}</div>
                  </div>
                  <Icon name="chevron" size={16} color="var(--text-mute)" />
                </ListRow>
              ))}
            </ListCard>
          </>
        )}
      </Sheet>
    </>
  );
}
