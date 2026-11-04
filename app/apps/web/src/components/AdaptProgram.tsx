import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dayIsOptional, pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { nextProgramDay } from '../lib/program.js';
import { Button, Card, Panel, Skeleton, LoadError } from './ui.js';
import { Icon } from './Icon.js';
import { dayChipLabel } from './ProgramDayPick.js';

/**
 * Подстроить идущую программу (владелец 03.11.2026): выбрал новые дни и какие тренировки по желанию,
 * а приложение расставило дни так, чтобы мышцы успевали отдохнуть, сверило веса с последними
 * тренировками и учло заметки. Считает domain/program-adapt.ts; ничего не меняется до «Применить».
 */
const WEEK: Array<{ d: number; label: string; full: string }> = [
  { d: 1, label: 'Пн', full: 'понедельник' }, { d: 2, label: 'Вт', full: 'вторник' }, { d: 3, label: 'Ср', full: 'среда' },
  { d: 4, label: 'Чт', full: 'четверг' }, { d: 5, label: 'Пт', full: 'пятница' }, { d: 6, label: 'Сб', full: 'суббота' }, { d: 0, label: 'Вс', full: 'воскресенье' },
];
const fmt = (n: number) => String(n).replace('.', ',');

export function AdaptProgramPanel() {
  const { ctx, close } = useOverlay();
  const clientId = (ctx as { clientId?: string } | null)?.clientId ?? '';
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: program, isLoading, error, refetch } = useQuery({ queryKey: ['program', clientId], queryFn: () => api.getProgram(clientId), enabled: !!clientId });

  // дни идущей недели: относительно них считается всё остальное
  const week = useMemo(() => {
    if (!program) return null;
    const pos = nextProgramDay(program);
    return program.weeks.find((w) => w.week === pos.week) ?? program.weeks[0] ?? null;
  }, [program]);
  const [weekdays, setWeekdays] = useState<number[] | null>(null);
  const [optional, setOptional] = useState<number[] | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  useEffect(() => {
    if (!program || !week || optional) return;
    setOptional(week.days.flatMap((d, i) => (dayIsOptional(d) ? [i + 1] : [])));
    setWeekdays(program.schedule?.weekdays ?? []);
    setTime(program.schedule?.time ?? '18:00');
  }, [program, week, optional]);

  const need = (week?.days.length ?? 0) - (optional?.length ?? 0);
  const ready = !!weekdays && weekdays.length === need && need > 0;
  const body = {
    weekdays: weekdays ?? [], optionalDays: optional ?? [], ...(time ? { time } : {}),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const { data: preview, isFetching, error: previewError, refetch: repreview } = useQuery({
    queryKey: ['program-adapt', clientId, weekdays, optional, time],
    queryFn: () => api.adaptProgramPreview(clientId, body),
    enabled: ready,
    staleTime: 0,
  });
  useEffect(() => { setAiText(null); }, [weekdays, optional]);

  function toggleDay(d: number) {
    haptics.selection();
    setWeekdays((cur) => (cur ?? []).includes(d) ? (cur ?? []).filter((x) => x !== d) : [...(cur ?? []), d]);
  }
  function toggleOptional(d: number) {
    haptics.selection();
    setOptional((cur) => (cur ?? []).includes(d) ? (cur ?? []).filter((x) => x !== d) : [...(cur ?? []), d]);
  }
  async function apply() {
    if (!preview?.ok || busy) return;
    setBusy(true);
    try {
      await api.adaptProgramApply(clientId, { ...body, weights: preview.weights.map((w) => w.exerciseId).filter((id) => !rejected.includes(id)) });
      haptics.success();
      void qc.invalidateQueries();
      close();
      toast('Программа подстроена');
    } catch (e) {
      toast(errorText(e, 'Не получилось — попробуй ещё раз'));
    } finally {
      setBusy(false);
    }
  }
  async function askAi() {
    if (aiBusy) return;
    setAiBusy(true);
    try {
      setAiText((await api.adaptProgramAi(clientId, body)).text);
    } catch (e) {
      toast(errorText(e, 'ИИ-тренер сейчас недоступен'));
    } finally {
      setAiBusy(false);
    }
  }

  const chosen = weekdays?.length ?? 0;
  const footer = (
    <Button full disabled={!preview?.ok || busy} onClick={() => void apply()} style={{ minHeight: 52, fontSize: 15 }}>
      {busy ? 'Сохраняем…' : ready ? 'Применить' : `Выбери ${pluralRu(need, 'день', 'дня', 'дней')}`}
    </Button>
  );
  return (
    <Panel open onClose={close} title="Подстроить программу" subtitle="прошлые тренировки не изменятся" footer={footer}>
      {isLoading && <Skeleton height={220} radius={22} />}
      {error && <LoadError error={error} what="программу" onRetry={() => void refetch()} />}
      {week && weekdays && optional && (
        <>
          <Card>
            <h3 style={H3}>Какие тренировки по желанию</h3>
            <p style={P}>Получится — хорошо, нет — следующая тренировка не собьётся.</p>
            <div style={ROW}>
              {week.days.map((d, i) => {
                const on = optional.includes(i + 1);
                return (
                  <button key={d.title + i} type="button" aria-pressed={on} aria-label={`${d.title}: по желанию`} onClick={() => toggleOptional(i + 1)} style={chip(on, 44)}>
                    {dayChipLabel(d.title, i + 1)}
                  </button>
                );
              })}
            </div>
          </Card>
          <Card style={{ marginTop: 12 }}>
            <h3 style={H3}>Когда можешь ходить</h3>
            <p style={P}>Нужно {pluralRu(need, 'день', 'дня', 'дней')}: по одному на обязательную тренировку{chosen ? ` · выбрано ${chosen}` : ''}.</p>
            <div style={{ ...ROW, gap: 6 }}>
              {WEEK.map((w) => {
                const on = weekdays.includes(w.d);
                return (
                  <button key={w.d} type="button" aria-pressed={on} aria-label={w.full} onClick={() => toggleDay(w.d)} style={{ ...chip(on, 40), flex: '1 1 0', minHeight: 44, height: 44 }}>
                    {w.label}
                  </button>
                );
              })}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12, fontSize: 15 }}>
              Время
              <input type="time" value={time ?? ''} onChange={(e) => setTime(e.target.value || null)} style={{ minHeight: 44, padding: '0 12px', borderRadius: 12, border: 0, background: 'var(--surface-2)', color: 'var(--text)', font: 'inherit' }} />
            </label>
          </Card>

          {ready && isFetching && !preview && <div style={{ marginTop: 12 }}><Skeleton height={180} radius={22} /></div>}
          {previewError && <div style={{ marginTop: 12 }}><LoadError compact error={previewError} what="расчёт" onRetry={() => void repreview()} /></div>}
          {ready && preview?.ok && (
            <>
              <Card style={{ marginTop: 12 }}>
                <h3 style={H3}>Как встанут тренировки</h3>
                <p style={P}>С недели {preview.fromWeek}{preview.restOrder.length ? ', а оставшиеся на этой неделе — в ближайшие дни' : ''}.</p>
                {preview.slots.map((s) => (
                  <div key={s.weekday} style={LINE}>
                    <b style={{ width: 28, flexShrink: 0, fontWeight: 650 }}>{WEEK.find((w) => w.d === s.weekday)?.label}</b>
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{s.title}</span>
                  </div>
                ))}
                {preview.warnings.map((w) => (
                  <p key={w} style={{ ...P, margin: '10px 0 0', color: 'var(--partial)' }}>{w}</p>
                ))}
              </Card>

              {preview.weights.length > 0 && (
                <Card style={{ marginTop: 12 }}>
                  <h3 style={H3}>Веса по последним тренировкам</h3>
                  <p style={P}>Сними отметку, если вес менять не нужно.</p>
                  {preview.weights.map((w) => {
                    const on = !rejected.includes(w.exerciseId);
                    return (
                      <button
                        key={w.exerciseId}
                        type="button"
                        aria-pressed={on}
                        onClick={() => { haptics.selection(); setRejected((r) => (on ? [...r, w.exerciseId] : r.filter((x) => x !== w.exerciseId))); }}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 56, padding: '8px 0', border: 0, background: 'none', color: 'var(--text)', font: 'inherit', textAlign: 'left' }}
                      >
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{w.name}: {fmt(w.fromKg)} → {fmt(w.toKg)} кг</span>
                          <span style={{ display: 'block', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.35 }}>{w.why}</span>
                        </span>
                        <span aria-hidden style={{ width: 28, height: 28, flexShrink: 0, borderRadius: 999, display: 'grid', placeItems: 'center', background: on ? 'var(--text)' : 'none', color: 'var(--bg)', boxShadow: on ? 'none' : 'inset 0 0 0 1.5px var(--text-mute)' }}>
                          {on && <Icon name="check" size={16} strokeWidth={2.6} />}
                        </span>
                      </button>
                    );
                  })}
                </Card>
              )}

              {preview.tips.length > 0 && (
                <Card style={{ marginTop: 12 }}>
                  <h3 style={H3}>Подсказки</h3>
                  {preview.tips.map((t) => <p key={t} style={{ ...P, margin: '8px 0 0', color: 'var(--text)' }}>{t}</p>)}
                </Card>
              )}

              {preview.notes.length > 0 && (
                <Card style={{ marginTop: 12 }}>
                  <h3 style={H3}>Твои заметки</h3>
                  {preview.notes.map((n) => (
                    <p key={n.name + n.date} style={{ ...P, margin: '8px 0 0' }}><b style={{ color: 'var(--text)', fontWeight: 600 }}>{n.name}:</b> {n.text}</p>
                  ))}
                </Card>
              )}

              <Card style={{ marginTop: 12 }}>
                <h3 style={H3}>Разбор ИИ-тренера</h3>
                {aiText
                  ? <p style={{ ...P, margin: '8px 0 0', color: 'var(--text)', whiteSpace: 'pre-line' }}>{aiText}</p>
                  : (
                    <>
                      <p style={P}>Объяснит изменения словами и учтёт заметки.</p>
                      <Button full variant="surface" disabled={aiBusy} onClick={() => void askAi()}>{aiBusy ? 'Думает…' : 'Разобрать'}</Button>
                    </>
                  )}
              </Card>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

const H3: React.CSSProperties = { margin: '0 0 2px', fontSize: 17, fontWeight: 650 };
const P: React.CSSProperties = { margin: '0 0 10px', fontSize: 14, lineHeight: 1.4, color: 'var(--text-mute)' };
const ROW: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8 };
const LINE: React.CSSProperties = { display: 'flex', gap: 10, alignItems: 'baseline', padding: '6px 0', fontSize: 15, lineHeight: 1.35 };
const chip = (on: boolean, size: number): React.CSSProperties => ({
  width: size, height: size, minWidth: 0, padding: 0, border: 0, borderRadius: 999, font: 'inherit', fontSize: 15, fontWeight: 600,
  background: on ? 'var(--volt)' : 'var(--surface-2)', color: on ? 'var(--volt-ink)' : 'var(--text)',
});
