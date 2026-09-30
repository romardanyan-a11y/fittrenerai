import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Client } from '@fit/shared';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { haptics } from '../platform/telegram.js';
import { Button, Card, Sheet } from './ui.js';
import { Icon } from './Icon.js';

export type PauseReason = 'sick' | 'injury' | 'vacation';

export const PAUSE_INFO: Record<PauseReason, { emoji: string; label: string; short: string }> = {
  sick: { emoji: '🤒', label: 'Болею', short: 'болеет' },
  injury: { emoji: '🩹', label: 'Травма', short: 'травма' },
  vacation: { emoji: '🏖', label: 'Отпуск', short: 'отпуск' },
};

const DURATIONS: Array<{ days: number; label: string }> = [
  { days: 3, label: '3 дня' },
  { days: 7, label: 'Неделя' },
  { days: 14, label: '2 недели' },
  { days: 30, label: 'Месяц' },
];

/** «до 5 окт» — последний день паузы. */
export function pauseUntil(until: string): string {
  const d = new Date(`${until}T12:00:00`);
  return `до ${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '')}`;
}

/** Обновить всё, где видна пауза: карточка, список, серия. */
function refresh(qc: ReturnType<typeof useQueryClient>, clientId: string) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['me-client'] }),
    qc.invalidateQueries({ queryKey: ['client', clientId] }),
    qc.invalidateQueries({ queryKey: ['clients'] }),
    qc.invalidateQueries({ queryKey: ['momentum', clientId] }),
  ]);
}

/**
 * Пауза в тренировках — как «перерыв» в Gentler Streak: заболел, травма или отпуск —
 * серия недель не сгорает, бот не зовёт «вернись», тренер видит «на паузе до …».
 * forClient — клиенту на «ты», тренеру — о клиенте.
 */
export function PauseSheet({ open, onClose, clientId, pause, forClient }: {
  open: boolean;
  onClose: () => void;
  clientId: string;
  pause: Client['pause'] | null | undefined;
  forClient: boolean;
}) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [reason, setReason] = useState<PauseReason>('sick');
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const r = await api.setPause(clientId, reason, days);
      await refresh(qc, clientId);
      haptics.success();
      toast(`Пауза ${pauseUntil(r.until)} — серия недель сохранится`);
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось поставить паузу'));
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    setBusy(true);
    try {
      await api.endPause(clientId);
      await refresh(qc, clientId);
      haptics.success();
      toast(forClient ? 'С возвращением! 💪' : 'Пауза снята');
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось снять паузу'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet local open={open} onClose={onClose} title={pause ? 'Пауза в тренировках' : forClient ? 'Нужна пауза?' : 'Пауза для клиента'}>
      {pause ? (
        <>
          <p style={{ margin: '-4px 0 16px', fontSize: 14, lineHeight: 1.5, color: 'var(--text-dim)' }}>
            {PAUSE_INFO[pause.reason].emoji} {PAUSE_INFO[pause.reason].label} · {pauseUntil(pause.until)}. Серия недель на это время не сгорает.
          </p>
          <Button full disabled={busy} onClick={() => void end()}>
            <Icon name="play" size={15} />
            {forClient ? 'Вернуться к тренировкам' : 'Снять паузу'}
          </Button>
        </>
      ) : (
        <>
          <p style={{ margin: '-4px 0 14px', fontSize: 13.5, lineHeight: 1.45, color: 'var(--text-dim)' }}>
            {forClient
              ? 'Болезнь, травма или отпуск — не страшно. Серия недель не сгорит, бот не будет торопить, а тренер увидит, почему пауза.'
              : 'Клиент заболел или уехал: серия недель не сгорит, бот не будет звать вернуться, а в списке он не попадёт в «давно не был».'}
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {(Object.keys(PAUSE_INFO) as PauseReason[]).map((r) => (
              <button
                key={r}
                onClick={() => { haptics.selection(); setReason(r); }}
                aria-pressed={reason === r}
                aria-label={PAUSE_INFO[r].label}
                style={{
                  minHeight: 76, borderRadius: 16, border: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6,
                  background: reason === r ? 'var(--surface)' : 'var(--surface-2)', color: 'var(--text)', fontWeight: 700, fontSize: 14,
                  boxShadow: reason === r ? 'inset 0 0 0 2px var(--text)' : 'none',
                }}
              >
                <span style={{ fontSize: 24, lineHeight: 1 }}>{PAUSE_INFO[r].emoji}</span>
                {PAUSE_INFO[r].label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--text-mute)', margin: '16px 2px 8px' }}>Сколько</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {DURATIONS.map((d) => (
              <button
                key={d.days}
                onClick={() => { haptics.selection(); setDays(d.days); }}
                aria-pressed={days === d.days}
                style={{
                  minHeight: 40, padding: '0 14px', borderRadius: 999, border: 0, fontSize: 14, fontWeight: 700,
                  background: days === d.days ? 'var(--text)' : 'var(--surface-2)', color: days === d.days ? 'var(--bg)' : 'var(--text)',
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
          <Button full disabled={busy} onClick={() => void start()} style={{ marginTop: 18 }}>
            {busy ? 'Ставлю…' : 'Поставить паузу'}
          </Button>
        </>
      )}
    </Sheet>
  );
}

/** Плашка на главной клиента, пока идёт пауза: сколько ещё и «Вернуться». */
export function PauseBanner({ clientId, pause }: { clientId: string; pause: NonNullable<Client['pause']> }) {
  const [open, setOpen] = useState(false);
  const info = PAUSE_INFO[pause.reason];
  return (
    <>
      <Card style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }} onClick={() => setOpen(true)} ariaLabel={`Пауза · ${info.label.toLowerCase()} ${pauseUntil(pause.until)}`}>
        <span style={{ fontSize: 26, lineHeight: 1, flexShrink: 0 }}>{info.emoji}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Пауза · {info.label.toLowerCase()} {pauseUntil(pause.until)}</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.35 }}>Серия недель сохранится. Вернёшься раньше — нажми сюда.</div>
        </div>
        <Icon name="chevron" size={16} color="var(--text-mute)" />
      </Card>
      <PauseSheet open={open} onClose={() => setOpen(false)} clientId={clientId} pause={pause} forClient />
    </>
  );
}
