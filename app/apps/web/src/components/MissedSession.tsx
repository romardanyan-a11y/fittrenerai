import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ClientProgram, ProgramSession } from '@fit/shared';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { haptics } from '../platform/telegram.js';
import { Button, Card, Sheet } from './ui.js';
import { Icon } from './Icon.js';

const p2 = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const whenRu = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })} в ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};

/**
 * Пропущенная тренировка программы (владелец 08.10.2026): «когда настаёт время тренировки,
 * человеку предлагается её начать, но если она пропущена и он после этого заходит в
 * приложение — отметить выполненной, пропустить или перенести». Перенести — на любую дату
 * от сегодня, и все следующие тренировки сдвигаются на столько же дней.
 *
 * Белая карточка над карточкой дня: значок календаря тоном «частично» (поводом — не цветом
 * блина), что и когда, три таблетки лункой — «Сделал» с зелёной галочкой (зелёный — сделано),
 * «Пропустить», «Перенести». Главная красная кнопка экрана остаётся на карточке дня.
 * Несколько пропущенных — по одной, старые первыми, с «ещё N».
 */
export function MissedSessionCard({ clientId, program, mineOnly = false }: {
  clientId: string;
  program: ClientProgram | null | undefined;
  /** клиент тренера решает только за свои самостоятельные (очные переносит тренер) */
  mineOnly?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const list = (program?.missed ?? []).filter((s) => !mineOnly || s.mode === 'online');
  const s = list[0];
  if (!s || !program) return null;
  const day = program.weeks.find((w) => w.week === s.week)?.days[s.day - 1];
  const title = day?.title.split(':')[0]?.trim() || 'Тренировка';

  async function run(input: Parameters<typeof api.resolveMissed>[1], done: string) {
    if (!s) return;
    setBusy(true);
    try {
      const r = await api.resolveMissed(s.id, input);
      haptics.success();
      setMoveOpen(false);
      toast(input.action === 'move' && r.shifted && r.shifted > 1 ? `${done} · следующие сдвинуты: ${r.shifted - 1}` : done);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['program', clientId] }),
        qc.invalidateQueries({ queryKey: ['momentum', clientId] }),
        qc.invalidateQueries({ queryKey: ['schedule'] }),
      ]);
    } catch (e) {
      toast(errorText(e, 'Не получилось — попробуйте ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span aria-hidden style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--partial)' }}>
          <Icon name="calendar" size={19} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3 }}>Тренировка не отмечена</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
            «{title}» · {whenRu(s.scheduledAt)}{list.length > 1 ? ` · ещё ${list.length - 1}` : ''}
          </div>
        </div>
      </div>
      {/* три в ряд; на узком телефоне «Пропустить» не влезала в треть — переносятся во второй ряд */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Button variant="surface" disabled={busy} onClick={() => void run({ action: 'done' }, 'Отмечено: сделана')} style={{ flex: '1 1 104px', minHeight: 44, padding: '0 10px', fontSize: 14, borderRadius: 999 }}>
          <Icon name="check" size={15} strokeWidth={2.6} style={{ color: 'var(--plate-green-text)' }} />
          Сделал
        </Button>
        <Button variant="surface" disabled={busy} onClick={() => void run({ action: 'skip' }, 'Пропущена')} style={{ flex: '1 1 104px', minHeight: 44, padding: '0 10px', fontSize: 14, borderRadius: 999 }}>
          Пропустить
        </Button>
        <Button variant="surface" disabled={busy} onClick={() => { haptics.selection(); setMoveOpen(true); }} style={{ flex: '1 1 104px', minHeight: 44, padding: '0 10px', fontSize: 14, borderRadius: 999 }}>
          Перенести
        </Button>
      </div>
      <MoveSheet open={moveOpen} busy={busy} session={s} title={title} onClose={() => setMoveOpen(false)} onPick={(date) => void run({ action: 'move', date }, 'Перенесена')} />
    </Card>
  );
}

/** На какой день перенести: ближайшая неделя таблетками и «другая дата» календарём. */
function MoveSheet({ open, busy, session, title, onClose, onPick }: {
  open: boolean; busy: boolean; session: ProgramSession; title: string; onClose: () => void; onPick: (date: string) => void;
}) {
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, i) => new Date(today.getTime() + i * 86_400_000));
  const label = (d: Date, i: number) => (i === 0 ? 'Сегодня' : i === 1 ? 'Завтра' : d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric' }));
  const max = ymd(new Date(today.getTime() + 120 * 86_400_000));
  return (
    <Sheet local open={open} onClose={onClose} title="Перенести тренировку">
      <p style={{ margin: '-4px 0 14px', fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>
        «{title}» встанет на выбранный день в то же время ({whenRu(session.scheduledAt).split(' в ')[1]}), а все следующие тренировки сдвинутся на столько же дней.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {days.map((d, i) => (
          <button
            key={i}
            type="button"
            disabled={busy}
            onClick={() => onPick(ymd(d))}
            style={{ minHeight: 44, padding: '0 16px', borderRadius: 999, border: 0, background: 'var(--surface-2)', boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
          >
            {label(d, i)}
          </button>
        ))}
      </div>
      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 16, fontSize: 14, fontWeight: 600 }}>
        Другая дата
        <input
          type="date"
          min={ymd(today)}
          max={max}
          disabled={busy}
          onChange={(e) => { if (e.target.value) onPick(e.target.value); }}
          style={{ minHeight: 44, padding: '0 12px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', font: 'inherit' }}
        />
      </label>
    </Sheet>
  );
}
