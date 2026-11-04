import type React from 'react';
import { useMemo, useState } from 'react';
import type { ClientProgram, ProgramDay } from '@fit/shared';
import { MESO_EMPHASIS_RU, programVolumeRows, volumeBreakdown, dayForMuscle, type PrescriptionLevel, type VolumeRow } from '@fit/domain';
import { haptics } from '../platform/telegram.js';
import { useApp } from '../store/app.js';
import { programWeeksSummary, type ProgramPhase } from '../lib/program.js';
import { Card, Button } from './ui.js';
import { Icon } from './Icon.js';

// целыми словами: «интенс» и «разгр» в таблице читались шифром (разбор Impeccable 05.10);
// колонка недели листается вбок, место есть
const PHASE_SHORT: Record<ProgramPhase, string> = { intro: 'вход', build: 'набор', peak: 'интенсив', deload: 'разгрузка' };
const PHASE_COLOR: Record<ProgramPhase, string> = { intro: 'var(--text-mute)', build: 'var(--text-dim)', peak: 'var(--text)', deload: 'var(--ready)' };
const fmt = (n: number) => String(n).replace('.', ',');

/**
 * Программа целиком — для тренера, который хочет понять, как ИИ выстроил недели:
 * таблица «неделя → фаза, запас повторов, подходов всего, веса главных движений»,
 * блоки (мезоциклы), объём по мышцам против нормы (с акцентом — у фокуса норма
 * выше, у остальных поддерживающая) и как программа составлена.
 * Тап по неделе в таблице открывает её дни ниже — как столбики фаз.
 */
export function ProgramWeeksTable({ program, selected, now, onSelect }: {
  program: Pick<ClientProgram, 'weeks'>;
  selected: number;
  now: number;
  onSelect: (week: number) => void;
}) {
  const { weeks, lifts, blocks } = useMemo(() => programWeeksSummary(program), [program]);
  if (weeks.length < 2) return null;
  const col = (w: number): React.CSSProperties => ({
    background: w === selected ? 'var(--surface-2)' : 'transparent',
  });
  const stick: React.CSSProperties = {
    position: 'sticky', left: 0, zIndex: 1, background: 'var(--surface)', textAlign: 'left',
    padding: '6px 8px 6px 0', fontWeight: 600, color: 'var(--text-mute)', fontSize: 13, minWidth: 92, maxWidth: 112,
    lineHeight: 1.25, overflowWrap: 'anywhere',
  };
  const cell: React.CSSProperties = { padding: '6px 4px', textAlign: 'center', minWidth: 44, verticalAlign: 'top' };
  return (
    // таблица намеренно выходит на поля карточки (margin 0 −12px) и листается вбок — не обрезка
    <div style={{ marginTop: 10 }} data-clip-ok>
      {blocks.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          {blocks.map((b) => (
            <span key={b.index} style={{ padding: '4px 9px', borderRadius: 999, background: 'var(--surface-2)', fontSize: 13, fontWeight: 600, color: 'var(--text-dim)' }}>
              Блок {b.index + 1} · нед. {b.from}–{b.to}{b.emphasis && b.emphasis !== 'base' ? ` · ${MESO_EMPHASIS_RU[b.emphasis].label.toLowerCase()}` : ''}
            </span>
          ))}
        </div>
      )}
      {/* таблица шире экрана — листается вбок, первая колонка остаётся на месте */}
      <div style={{ overflowX: 'auto', margin: '0 -12px', padding: '0 12px', scrollbarWidth: 'thin' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...stick, paddingTop: 0 }}>Неделя</th>
              {weeks.map((w) => (
                <th key={w.week} scope="col" style={{ ...cell, ...col(w.week), padding: 0, borderRadius: '12px 12px 0 0' }}>
                  <button
                    onClick={() => { if (w.week !== selected) haptics.selection(); onSelect(w.week); }}
                    aria-pressed={w.week === selected}
                    aria-label={`Неделя ${w.week}${w.week === now ? ', идёт сейчас' : ''} — открыть дни`}
                    className="mono"
                    style={{
                      // цель 44 px (было 32): неделю выбирают пальцем, а таблица и так узкая
                      width: '100%', minHeight: 44, border: 0, background: 'none', padding: '6px 0 2px',
                      fontSize: 14, fontWeight: 650, color: w.week === selected ? 'var(--text)' : 'var(--text-dim)',
                    }}
                  >
                    {w.week}
                    {w.week === now && <span aria-hidden style={{ display: 'block', width: 5, height: 5, borderRadius: 9, background: 'var(--volt)', margin: '3px auto 0' }} />}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" style={stick}>Фаза</th>
              {weeks.map((w) => (
                <td key={w.week} style={{ ...cell, ...col(w.week), fontSize: 'var(--t-xs)', fontWeight: 600, color: PHASE_COLOR[w.phase] }}>{PHASE_SHORT[w.phase]}</td>
              ))}
            </tr>
            <tr>
              <th scope="row" style={stick}>Запас повторов</th>
              {weeks.map((w) => (
                <td key={w.week} className="mono" style={{ ...cell, ...col(w.week) }}>{w.phase === 'deload' ? '—' : w.rir != null ? fmt(w.rir) : '·'}</td>
              ))}
            </tr>
            <tr>
              <th scope="row" style={stick}>Подходов за неделю</th>
              {weeks.map((w) => (
                <td key={w.week} className="mono" style={{ ...cell, ...col(w.week), color: w.phase === 'deload' ? 'var(--ready)' : 'var(--text)' }}>{w.sets}</td>
              ))}
            </tr>
            {lifts.map((l) => (
              <tr key={l.exerciseId}>
                <th scope="row" style={{ ...stick, color: 'var(--text)', borderTop: '1px solid var(--line)' }}>{l.name}</th>
                {l.cells.map((c, i) => (
                  <td key={i} style={{ ...cell, ...col(weeks[i]!.week), borderTop: '1px solid var(--line)' }}>
                    {c ? (
                      <>
                        <span className="mono" style={{ display: 'block', fontWeight: 650 }}>{c.weightKg != null ? fmt(c.weightKg) : '—'}</span>
                        <span className="mono" style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>{c.reps}</span>
                      </>
                    ) : <span style={{ color: 'var(--text-mute)' }}>—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lifts.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>
          Вес в кг и повторы главных движений по неделям. Тап по неделе — её дни ниже.
        </div>
      )}
    </div>
  );
}

/** Подходы в неделю по мышцам против нормы: у акцента норма выше, у остальных — поддержка. */
/**
 * «Объём по мышцам» — рабочие подходы в неделю. Считается из дней недели прямо на экране
 * (доли мышц у каждого упражнения отдаёт сервер), поэтому замена, добавление и правка
 * дня видны сразу, ещё до сохранения. Раньше брался расчёт ИИ при составлении и после
 * замен оставался прежним (владелец 05.10.2026). Без долей — старый сохранённый расчёт.
 */
/** Раздел базы упражнений для мышцы — с него открывается «Добавить упражнение». */
export const MUSCLE_CATEGORY: Record<string, string> = {
  chest: 'Грудь', back: 'Спина', quads: 'Ноги', hamstrings: 'Ноги', glutes: 'Ноги', calves: 'Ноги',
  side_delts: 'Плечи', rear_delts: 'Плечи', front_delts: 'Плечи', biceps: 'Руки', triceps: 'Руки',
};
const shareRu = (k: number) => (k === 1 ? '1' : k === 0.5 ? '½' : fmt(k));

export function ProgramVolumeCard({ meta, days, shares, week, deload, edited, level, onAdd }: {
  meta?: ClientProgram['meta'] | null;
  /** дни показанной недели — с правкой, если день сейчас редактируется */
  days?: ProgramDay[];
  shares?: ClientProgram['muscles'];
  week?: number;
  deload?: boolean;
  edited?: boolean;
  level?: PrescriptionLevel;
  /** добрать мышце объём: открыть «Добавить упражнение» в этом дне (номер с 0) */
  onAdd?: (muscle: string, day: number) => void;
}) {
  const forClient = useApp((s) => s.viewRole === 'client');
  // мышца, у которой раскрыт разбор «откуда подходы»
  const [open, setOpen] = useState<string | null>(null);
  const v = meta?.volume;
  const live = Boolean(days && shares && Object.keys(shares).length);
  let rows: VolumeRow[];
  let shownWeek: number;
  if (live && days && shares) {
    // норма — как её посчитал генератор (у акцента выше), для остальных — по уровню
    const targets = new Map((v?.rows ?? []).map((r) => [r.muscle, [r.min, r.max] as [number, number]]));
    const emphasis = new Set((v?.rows ?? []).filter((r) => r.focus).map((r) => r.muscle));
    rows = programVolumeRows(days, (id) => shares[id], { level: meta?.level ?? level ?? 'intermediate', emphasis, targets });
    shownWeek = week ?? v?.week ?? 1;
  } else {
    if (!v || !v.rows.length) return null;
    rows = v.rows;
    shownWeek = v.week;
  }
  if (!rows.length) return null;
  rows = [...rows].sort((a, b) => Number(b.focus) - Number(a.focus) || b.sets - a.sets);
  const scale = Math.max(...rows.map((r) => Math.max(r.sets, r.max))) * 1.08 || 1;
  return (
    <Card style={{ padding: 12, marginBottom: 10 }}>
      <div style={{ fontWeight: 650, fontSize: 'var(--t-sm)' }}>Объём по мышцам</div>
      <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
        Рабочих подходов в неделю ({shownWeek}-я неделя{edited ? ', с правкой — ещё не сохранено' : ''}). Полоса — норма{meta?.focus?.length ? ': у акцента выше, у остальных — поддержка' : ''}.
        {deload ? ' Неделя разгрузочная — объём ниже нормы специально.' : ''}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
        {rows.map((r) => {
          const over = r.sets > r.max + 1;
          const under = !deload && r.min > 0 && r.sets < r.min - 1;
          const isOpen = live && open === r.muscle;
          // разбор — по тапу на мышцу: какие упражнения недели дают ей подходы
          const parts = isOpen && days && shares ? volumeBreakdown(days, (id) => shares[id], r.muscle) : [];
          const nameOf = (id: string) => days?.flatMap((d) => d.exercises).find((e) => e.exerciseId === id)?.name ?? id;
          const addDay = isOpen && days && shares ? dayForMuscle(days, (id) => shares[id], r.muscle) : 0;
          const head = (
            <>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, fontSize: 14 }}>
                <span style={{ fontWeight: 600, color: r.focus ? 'var(--text)' : 'var(--text-dim)' }}>{r.label[0]!.toUpperCase() + r.label.slice(1)}</span>
                {r.focus && <span style={{ padding: '1px 6px', borderRadius: 999, background: 'var(--volt-soft)', color: 'var(--text-dim)', fontSize: 'var(--t-xs)', fontWeight: 650 }}>акцент</span>}
                <span style={{ flex: 1 }} />
                <span className="mono" style={{ fontWeight: 650, color: over || under ? 'var(--partial)' : 'var(--text)' }}>{fmt(r.sets)}</span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>{r.min > 0 ? `норма ${r.min}–${r.max}` : `до ${r.max}`}</span>
                {live && (
                  <span aria-hidden style={{ alignSelf: 'center', display: 'grid', color: 'var(--text-mute)', transform: isOpen ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }}>
                    <Icon name="chevron" size={12} strokeWidth={2.2} />
                  </span>
                )}
              </div>
              <div aria-hidden style={{ position: 'relative', height: 6, borderRadius: 3, background: 'var(--surface-2)', marginTop: 4, overflow: 'hidden' }}>
                <span style={{ position: 'absolute', top: 0, bottom: 0, left: `${(r.min / scale) * 100}%`, width: `${((r.max - r.min) / scale) * 100}%`, background: 'var(--line)' }} />
                <span style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: `${Math.min(100, (r.sets / scale) * 100)}%`, borderRadius: 3, background: r.focus ? 'var(--text)' : 'var(--text-mute)', opacity: r.focus ? 1 : 0.6 }} />
              </div>
            </>
          );
          return (
            <div key={r.muscle}>
              {live ? (
                <button
                  onClick={() => setOpen(isOpen ? null : r.muscle)}
                  aria-expanded={isOpen}
                  style={{ display: 'block', width: '100%', minHeight: 44, padding: '7px 0', border: 0, background: 'none', color: 'var(--text)', textAlign: 'left' }}
                >
                  {head}
                </button>
              ) : <div style={{ padding: '7px 0' }}>{head}</div>}
              {isOpen && (
                <div style={{ margin: '2px 0 8px', padding: '8px 10px', borderRadius: 10, background: 'var(--surface-2)' }}>
                  {parts.length === 0 && (
                    <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45 }}>На этой неделе её не нагружает ни одно упражнение.</div>
                  )}
                  {parts.map((p) => (
                    <div key={`${p.day}-${p.exerciseId}`} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 0', fontSize: 'var(--t-sm)' }}>
                      <span style={{ flex: 1, minWidth: 0, lineHeight: 1.35 }}>
                        <span style={{ fontWeight: 600 }}>{nameOf(p.exerciseId)}</span>
                        <span style={{ color: 'var(--text-mute)' }}> · {days?.[p.day]?.title ?? `день ${p.day + 1}`}{p.share < 1 ? ' · помогает' : ''}</span>
                      </span>
                      <span className="mono" style={{ flexShrink: 0, color: 'var(--text-dim)' }}>{p.sets} × {shareRu(p.share)} = <b style={{ color: 'var(--text)' }}>{fmt(p.value)}</b></span>
                    </div>
                  ))}
                  {/* ниже нормы — добрать в день, где мышца уже работает (или в самый короткий) */}
                  {under && onAdd && !edited && (
                    <Button variant="surface" full onClick={() => onAdd(r.muscle, addDay)} style={{ marginTop: 8, fontSize: 14 }}>
                      <Icon name="plus" size={14} strokeWidth={2.4} />
                      Добавить в день «{days?.[addDay]?.title ?? `${addDay + 1}`}»
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {/* ниже нормы — одной строкой: что и как добрать */}
      {live && (() => {
        const low = rows.filter((r) => !deload && r.min > 0 && r.sets < r.min - 1);
        // кнопка «Добавить» бывает только там, где программу можно менять: клиенту с программой тренера про неё не говорим
        const where = forClient ? 'нажми на мышцу: видно, откуда подходы' : 'нажмите на мышцу: видно, откуда подходы';
        const add = onAdd ? ', и можно добавить упражнение' : '';
        return low.length > 0 ? (
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.45 }}>
            Ниже нормы: {low.map((r) => r.label).join(', ')} — {where}{add}.
            {!onAdd && forClient ? ' Если нужно больше, напиши тренеру.' : ''}
          </div>
        ) : null;
      })()}
      {/* как считаем — одной строкой: тренер спросил, почему в жиме лёжа считается только грудь */}
      <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.45 }}>
        Главная мышца упражнения получает целый подход, помогающая — половину: в жиме лёжа грудь — 1, трицепс и передняя дельта — по 0,5.
      </div>
    </Card>
  );
}

/** Как программа составлена: кем (ИИ или правила), под какой акцент и что вызывает вопросы. */
export function ProgramWhyCard({ meta }: { meta: NonNullable<ClientProgram['meta']> }) {
  if (!meta.explanation && !meta.warnings?.length) return null;
  return (
    <Card style={{ padding: 12, marginBottom: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 650, fontSize: 'var(--t-sm)' }}>Как составлена</span>
        {meta.source && (
          <span style={{ padding: '2px 8px', borderRadius: 999, background: 'var(--surface-2)', fontSize: 'var(--t-xs)', fontWeight: 650, color: 'var(--text-dim)' }}>
            {meta.source === 'ai' ? 'ИИ + правила' : meta.source === 'import' ? 'своя программа' : meta.source === 'copy' ? 'по заготовке' : meta.source === 'book' ? 'из книги «РОСТ»' : 'по правилам'}
          </span>
        )}
        {meta.focus?.map((f) => (
          <span key={f} style={{ padding: '2px 8px', borderRadius: 999, background: 'var(--volt-soft)', color: 'var(--text-dim)', fontSize: 'var(--t-xs)', fontWeight: 650 }}>{f}</span>
        ))}
      </div>
      {meta.explanation && <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5, marginTop: 8 }}>{meta.explanation}</div>}
      {meta.warnings && meta.warnings.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {meta.warnings.map((w) => (
            <li key={w} style={{ display: 'flex', gap: 6, fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.45 }}>
              <Icon name="warning" size={13} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 2 }} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
