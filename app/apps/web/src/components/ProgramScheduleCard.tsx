import { useState, type CSSProperties } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ClientProgram, ProgramSchedule } from '@fit/shared';
import { requiredDaysPerWeek } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp, useIsSelf } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { Card, Button, Chip, Segmented, ScrollRow } from './ui.js';
import { Icon } from './Icon.js';

/**
 * «Программа → расписание одной кнопкой».
 *
 * Раньше программа на 12 недель и расписание жили отдельно: тренер записывал
 * каждую тренировку руками — 36 раз. Здесь он выбирает дни недели и время, и все
 * тренировки программы встают в календарь: очные — с напоминаниями клиенту и в
 * утренний план тренера, самостоятельные — клиенту на главную «сегодня по программе».
 */

export const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: 'Пн' }, { value: 2, label: 'Вт' }, { value: 3, label: 'Ср' }, { value: 4, label: 'Чт' },
  { value: 5, label: 'Пт' }, { value: 6, label: 'Сб' }, { value: 0, label: 'Вс' },
];
export const SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
export const TIMES = ['07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00'];

/** Дни по умолчанию: через день, чтобы мышцы успевали восстановиться. */
export const DEFAULT_DAYS: Record<number, number[]> = {
  1: [3], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6],
};

/**
 * Дни «через день», но от дня старта: «начинаем сегодня» в четверг давало Пн, Ср, Пт — и в
 * первый же день на главной «Сегодня отдых» (разбор глазами клиента 08.10.2026). Теперь
 * первый день узора — день старта: в четверг — Чт, Сб, Пн.
 */
export function daysFrom(n: number, startIso: string): number[] {
  const base = DEFAULT_DAYS[n] ?? [];
  const dow = new Date(`${startIso}T12:00:00`).getDay();
  if (!base.length || base.length >= 7 || base.includes(dow) || Number.isNaN(dow)) return base;
  const shift = dow - base[0]!;
  return base.map((d) => (d + shift + 7) % 7).sort((a, b) => a - b);
}

/**
 * С какого дня на деле пойдут тренировки: старт сегодня, а время уже прошло — сервер
 * (layoutProgram) ставит первую на следующую подходящую дату, значит и узор — от завтра.
 */
export function effectiveStart(startIso: string, time: string, now = new Date()): string {
  if (startIso !== ymd(now)) return startIso;
  const [h, m] = time.split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < (h ?? 0) * 60 + (m ?? 0)) return startIso;
  const t = new Date(now); t.setDate(now.getDate() + 1);
  return ymd(t);
}

/** Первая дата тренировки с даты старта по дням недели (0 — вс), с учётом прошедшего времени. */
export function firstSessionDate(weekdays: number[], startIso: string, time: string): Date | null {
  const d = new Date(`${effectiveStart(startIso, time)}T12:00:00`);
  if (Number.isNaN(d.getTime()) || !weekdays.length) return null;
  for (let i = 0; i < 7; i++) {
    if (weekdays.includes(d.getDay())) return d;
    d.setDate(d.getDate() + 1);
  }
  return null;
}

const p2 = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const ddmm = (iso: string) => { const d = new Date(iso); return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}`; };
const hhmm = (iso: string) => { const d = new Date(iso); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const workoutsWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11 ? 'тренировка'
    : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'тренировки' : 'тренировок';

export function startOptions(): { value: string; label: string }[] {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  const monday = new Date(today); monday.setDate(today.getDate() + (((8 - today.getDay()) % 7) || 7));
  const out = [
    { value: ymd(today), label: 'Сегодня' },
    { value: ymd(tomorrow), label: 'Завтра' },
  ];
  // в воскресенье «завтра» и есть понедельник: второй такой же чип путал (и давал
  // одинаковый ключ в списке — check:live-ui поймал 04.10.2026, в воскресенье)
  if (ymd(monday) !== ymd(tomorrow)) out.push({ value: ymd(monday), label: `С пн ${ddmm(monday.toISOString())}` });
  return out;
}

/** «пн · ср · пт в 19:00» */
export function scheduleSummary(s: ProgramSchedule): string {
  return `${s.weekdays.map((d) => SHORT[d]).join(' · ')} в ${s.time}`;
}

export function ProgramScheduleCard({ clientId, program }: { clientId: string; program: ClientProgram }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  // занимается сам — тренера нет, выбирать «с тренером» не из чего
  const isSelf = useIsSelf();
  const perWeek = program.weeks[0]?.days.length ?? 0;
  // дни «по желанию» в календарь можно не ставить: тогда хватает дней на обязательные
  const required = requiredDaysPerWeek(program.weeks[0]?.days ?? []);
  const countOk = (n: number) => n === perWeek || n === required;
  const total = program.weeks.reduce((n, w) => n + w.days.length, 0);
  const current = program.schedule ?? null;

  const [editing, setEditing] = useState(false);
  // дни, которые назвали в мастере программы («когда удобно заниматься»), — сразу здесь
  const askedDays = program.meta?.prefs?.weekdays?.length === perWeek ? program.meta.prefs.weekdays : undefined;
  const [days, setDays] = useState<number[]>(current?.weekdays ?? askedDays ?? DEFAULT_DAYS[perWeek] ?? []);
  const [time, setTime] = useState(current?.time ?? '19:00');
  const starts = startOptions();
  const [start, setStart] = useState(starts[1]!.value);
  const [mode, setMode] = useState<'coach' | 'self'>(isSelf ? 'self' : current?.mode ?? 'coach');
  const [restart, setRestart] = useState(false);
  const [saving, setSaving] = useState(false);

  function toggleDay(d: number) {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  }

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['program', clientId] }),
      qc.invalidateQueries({ queryKey: ['schedule'] }),
    ]);
  }

  async function save() {
    if (!countOk(days.length)) { toast(required < perWeek ? `Выберите ${required} или ${perWeek} дн. — по дню на тренировку` : `Выберите ${perWeek} дн. — по дню на тренировку`); return; }
    setSaving(true);
    try {
      // пояс устройства тренера: «19:00» — по его часам, как и всё остальное расписание
      const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
      // впервые в расписание — со следующего несделанного дня: клиент мог уже начать программу
      // сам, и с первой недели он повторил бы сделанное (у новой программы это и есть 1-й день)
      const r = await api.scheduleProgram(clientId, { weekdays: days, time, startDate: start, mode, restart: current ? restart : false, tz });
      await refresh();
      setEditing(false);
      toast(r.created
        ? `В расписании ${r.created} ${workoutsWord(r.created)}${r.first && r.last ? ` — с ${ddmm(r.first)} по ${ddmm(r.last)}` : ''} ✓`
        : 'Программа уже пройдена — новых тренировок нет');
    } catch (e) {
      toast(errorText(e, 'Не удалось поставить в расписание'));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: 'Снять программу с расписания?',
      message: 'Будущие тренировки программы уйдут из календаря. Прошедшие останутся.',
      confirmLabel: 'Снять', cancelLabel: 'Оставить',
    });
    if (!ok) return;
    try {
      const r = await api.unscheduleProgram(clientId);
      await refresh();
      toast(r.removed ? `Снято ${r.removed} ${workoutsWord(r.removed)}` : 'Расписание снято');
    } catch (e) {
      toast(errorText(e, 'Не удалось снять'));
    }
  }

  const next = program.upcoming?.[0];
  const isToday = next ? new Date(next.scheduledAt).toDateString() === new Date().toDateString() : false;
  const nextDay = next ? program.weeks.find((w) => w.week === next.week)?.days[next.day - 1] : undefined;

  /* ---------- свёрнуто ---------- */
  if (!editing) {
    if (!current) {
      return (
        <button
          onClick={() => setEditing(true)}
          style={{
            width: '100%', textAlign: 'left', padding: 14, marginBottom: 10,
            borderRadius: 'var(--r-lg)', border: 0, boxShadow: 'var(--card-shadow)', background: 'var(--surface)', color: 'var(--text)',
            display: 'flex', alignItems: 'center', gap: 12,
          }}
        >
          <span style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text)' }}>
            <Icon name="calendar" size={20} strokeWidth={2.2} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 650, fontSize: 'var(--t-md)' }}>Поставить в расписание</div>
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', marginTop: 2, lineHeight: 1.4 }}>
              Все {total} {workoutsWord(total)} встанут в календарь за один раз
            </div>
          </div>
          <Icon name="chevron" size={16} style={{ color: 'var(--text-mute)', flexShrink: 0 }} />
        </button>
      );
    }
    return (
      <Card style={{ padding: 12, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--volt-soft)', color: 'var(--text-dim)' }}>
            <Icon name="calendar" size={17} strokeWidth={2.2} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 650, fontSize: 'var(--t-sm)' }}>
              {scheduleSummary(current)}{isSelf ? '' : current.mode === 'self' ? ' · сам' : ' · с тренером'}
            </div>
            <div style={{ overflowWrap: 'break-word', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
              {next
                ? `${isToday ? 'Сегодня' : `Следующая: ${SHORT[new Date(next.scheduledAt).getDay()]} ${ddmm(next.scheduledAt)}`} в ${hhmm(next.scheduledAt)} — ${nextDay?.title ?? 'тренировка'}, нед. ${next.week}`
                : 'Все тренировки программы прошли'}
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8, marginTop: 10 }}>
          <Button variant="surface" onClick={() => { setRestart(!next); setEditing(true); }}>
            <Icon name="edit" size={14} />
            Изменить
          </Button>
          <Button variant="surface" onClick={remove} style={{ color: 'var(--fatigued)' }}>
            <Icon name="close" size={14} />
            Снять
          </Button>
        </div>
      </Card>
    );
  }

  /* ---------- настройка ---------- */
  const label: CSSProperties = { fontSize: 'var(--t-xs)', fontWeight: 650, color: 'var(--text-mute)', margin: '12px 2px 6px' };
  return (
    <Card style={{ padding: 12, marginBottom: 10, animation: 'rise-in .32s var(--ease-quick) both' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="calendar" size={16} style={{ color: 'var(--text)' }} />
        <div style={{ flex: 1, fontWeight: 650, fontSize: 'var(--t-md)' }}>{current ? 'Переставить расписание' : 'В расписание'}</div>
        <button
          onClick={() => setEditing(false)}
          aria-label="Закрыть"
          style={{ width: 32, height: 32, display: 'grid', placeItems: 'center', border: 0, background: 'transparent', color: 'var(--text-mute)' }}
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div style={{ ...label, display: 'flex', justifyContent: 'space-between' }}>
        <span>Дни недели</span>
        <span style={{ color: countOk(days.length) ? 'var(--text)' : 'var(--partial)' }}>
          {days.length} из {required < perWeek && days.length <= required ? `${required} (+${perWeek - required} по желанию)` : perWeek}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gap: 4 }}>
        {WEEKDAYS.map((d) => {
          const on = days.includes(d.value);
          return (
            <button
              key={d.value}
              onClick={() => toggleDay(d.value)}
              aria-pressed={on}
              style={{
                // 44 px и таблетка, как остальные ряды выбора (DESIGN.md, Chips)
                minHeight: 44, padding: 0, borderRadius: 999, fontSize: 14, fontWeight: 600,
                border: '1px solid', borderColor: on ? 'transparent' : 'var(--line)',
                background: on ? 'var(--volt)' : 'var(--surface)', color: on ? 'var(--volt-ink)' : 'var(--text-dim)',
                transition: 'background .2s ease, color .2s ease',
              }}
            >
              {d.label}
            </button>
          );
        })}
      </div>

      <div style={label}>Время</div>
      <ScrollRow gap={6} fadeTo="var(--surface)">
        {TIMES.map((t) => <Chip key={t} label={t} active={time === t} onClick={() => setTime(t)} />)}
      </ScrollRow>

      <div style={label}>Начать</div>
      <ScrollRow gap={6} fadeTo="var(--surface)">
        {starts.map((o) => <Chip key={o.value} label={o.label} active={start === o.value} onClick={() => setStart(o.value)} />)}
      </ScrollRow>

      {isSelf ? (
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '12px 2px 0' }}>
          Утром в день тренировки бот напомнит, что сегодня по программе, а на главной будут упражнения и веса.
        </div>
      ) : (
        <>
          <div style={label}>Как тренируется</div>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[{ value: 'coach', label: 'С тренером' }, { value: 'self', label: 'Сам' }]}
          />
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '6px 2px 0' }}>
            {mode === 'coach'
              ? 'Клиенту — напоминание накануне с «Приду / Перенести», вам — утренний план дня.'
              : 'Клиент видит тренировку дня у себя на главной и начинает сам — упражнения и веса из программы.'}
          </div>
        </>
      )}

      {current && (
        <div style={{ marginTop: 10 }}>
          <Chip label={restart ? 'С 1-й недели заново' : 'Продолжить с того же места'} active={restart} onClick={() => setRestart((v) => !v)} />
        </div>
      )}

      <Button full onClick={save} disabled={saving || !countOk(days.length)} style={{ marginTop: 12 }}>
        {saving ? '…' : current && !restart ? 'Переставить' : `Поставить ${total} ${workoutsWord(total)}`}
      </Button>
    </Card>
  );
}
