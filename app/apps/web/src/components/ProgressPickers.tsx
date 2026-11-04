import { searchByName } from '@fit/domain';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ProgressSeries } from '@fit/shared';
import { api } from '../api/index.js';
import type { ExerciseProgressItem } from '../api/types.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Card, Segmented, SectionTitle, Sheet, SearchField, MoreButton, Button } from './ui.js';
import { TrendChart } from './TrendChart.js';
import { Icon } from './Icon.js';

/*
 * «Динамика» и «свои упражнения» в силовых (владелец 13.10.2026).
 *
 * Раньше график максимума строился по одному, самому частому упражнению — его выбирал
 * сервер, и переключить было нельзя («почему показывается только сгибание ног?»).
 * Данные по каждому упражнению уже есть (тот же запрос, что у списка «Упражнения»),
 * поэтому выбор — на экране: вид графика переключателем, упражнение — списком.
 */

const kg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Упражнения с весом, у которых есть что показать; частые — первыми. */
function useLifts(clientId: string, minSessions: number): ExerciseProgressItem[] {
  const { data } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId), staleTime: 5 * 60_000 });
  return useMemo(
    () => (data?.exercises ?? []).filter((e) => e.kind === 'weight' && e.sessions.length >= minSessions).sort((a, b) => b.count - a.count),
    [data, minSessions],
  );
}

type Tab = 'volume' | 'max' | 'weight';

export function DynamicsCard({ clientId, series }: { clientId: string; series: ProgressSeries[] }) {
  const lifts = useLifts(clientId, 2);
  const volume = series.find((s) => s.metric.startsWith('Объём'));
  const weight = series.find((s) => s.metric === 'Вес тела');
  const tabs: Array<{ value: Tab; label: string }> = [
    ...(lifts.length ? [{ value: 'max' as const, label: 'Максимум' }] : []),
    ...(volume && volume.points.length > 1 ? [{ value: 'volume' as const, label: 'Объём' }] : []),
    ...(weight && weight.points.length > 1 ? [{ value: 'weight' as const, label: 'Вес тела' }] : []),
  ];
  const [tab, setTab] = useState<Tab | null>(null);
  const exKey = `fit.dyn.ex.${clientId}`;
  const [exId, setExId] = useState<string | null>(() => storageGet(exKey));
  if (!tabs.length) return null;
  const cur = tabs.find((t) => t.value === tab)?.value ?? tabs[0]!.value;
  const lift = lifts.find((l) => l.exerciseId === exId) ?? lifts[0];
  const points = cur === 'max'
    ? (lift?.sessions.slice(-12).map((s) => ({ label: dm(s.date), value: Math.round(s.value * 10) / 10 })) ?? [])
    : (cur === 'volume' ? volume : weight)?.points ?? [];
  const caption = cur === 'max'
    ? 'лучший подход тренировки, пересчитанный в максимум на один раз, кг'
    : cur === 'volume' ? 'сколько тонн поднято за неделю · 8 недель' : 'по замерам, кг';
  return (
    <>
      <SectionTitle icon="chart">Динамика</SectionTitle>
      {tabs.length > 1 && <Segmented value={cur} onChange={(v) => setTab(v as Tab)} options={tabs} />}
      <Card style={{ marginTop: 10 }}>
        {cur === 'max' && lift && (
          // упражнение — обычным списком телефона: их может быть тридцать, чипы не поместятся
          <label className="dyn-pick">
            <span>Упражнение</span>
            <select
              className="select"
              value={lift.exerciseId}
              onChange={(e) => { haptics.selection(); setExId(e.target.value); storageSet(exKey, e.target.value); }}
            >
              {lifts.map((l) => <option key={l.exerciseId} value={l.exerciseId}>{l.name}</option>)}
            </select>
          </label>
        )}
        <TrendChart points={points} height={150} headline deltaNote={cur === 'max' && lift ? (lift.sessions.length > 12 ? 'за 12 тренировок' : 'с начала') : undefined} />
        <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>{caption}</div>
      </Card>
    </>
  );
}

/**
 * Свои упражнения в «Силовых»: к пяти базовым движениям человек добавляет любые из тех,
 * что делал, — «мне важны подтягивания с весом и жим ногами». Выбор хранится на устройстве.
 */
export function ExtraLifts({ clientId, forClient }: { clientId: string; forClient: boolean }) {
  const all = useLifts(clientId, 1);
  const key = `fit.strength.extra.${clientId}`;
  const [picked, setPicked] = useState<string[]>(() => {
    try { return JSON.parse(storageGet(key) ?? '[]') as string[]; } catch { return []; }
  });
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  if (!all.length) return null;
  const rows = picked.map((id) => all.find((e) => e.exerciseId === id)).filter((e): e is ExerciseProgressItem => !!e);
  const toggle = (id: string) => {
    haptics.selection();
    setPicked((p) => {
      const next = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
      storageSet(key, JSON.stringify(next));
      return next;
    });
  };
  const list = searchByName(all, q, (e) => e.name);
  return (
    <>
      {rows.length > 0 && (
        <Card style={{ padding: 4, marginTop: 10 }}>
          {rows.map((e, i) => (
            <div key={e.exerciseId} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '10px 10px', borderTop: i === 0 ? 'none' : '1px solid var(--line)' }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 600, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{e.name}</span>
                <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                  по тренировке {dm(e.lastDate)}{e.best > e.last ? ` · лучший ${kg(e.best)} кг` : ' · это лучший результат'}
                </span>
              </span>
              <span className="mono" style={{ fontSize: 'var(--t-lg)', fontWeight: 650 }}>{kg(e.last)}</span>
              <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>кг</span>
            </div>
          ))}
        </Card>
      )}
      <MoreButton full onClick={() => setOpen(true)}>
        {rows.length ? 'Изменить свои упражнения' : 'Добавить свои упражнения'}
      </MoreButton>
      <Sheet local open={open} onClose={() => setOpen(false)} title="Какие упражнения показывать">
        <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, margin: '-4px 0 12px' }}>
          {forClient ? 'Отметь упражнения' : 'Отметьте упражнения'} — их максимум на раз появится в «Силовых» рядом с базовыми. Считается по сделанным подходам.
        </div>
        {all.length > 8 && <SearchField value={q} onChange={setQ} placeholder="Найти упражнение" style={{ marginBottom: 10 }} />}
        <div className="pick-list">
          {list.map((e) => {
            const on = picked.includes(e.exerciseId);
            return (
              <button key={e.exerciseId} type="button" role="checkbox" aria-checked={on} className={on ? 'pick-row on' : 'pick-row'} onClick={() => toggle(e.exerciseId)}>
                <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <b>{e.name}</b>
                  <small>около {kg(e.last)} кг на раз · тренировок: {e.count}</small>
                </span>
                <i aria-hidden>{on && <Icon name="check" size={14} strokeWidth={3} />}</i>
              </button>
            );
          })}
          {!list.length && <div style={{ fontSize: 14, color: 'var(--text-mute)', padding: '10px 2px' }}>Ничего не нашлось</div>}
        </div>
        <Button full onClick={() => setOpen(false)} style={{ marginTop: 12 }}>Готово{picked.length ? ` · выбрано ${picked.length}` : ''}</Button>
      </Sheet>
    </>
  );
}
