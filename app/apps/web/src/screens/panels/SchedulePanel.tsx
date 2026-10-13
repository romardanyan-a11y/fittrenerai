import type React from 'react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { ScheduledSession } from '../../api/types.js';
import { fmtTime } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { haptics } from '../../platform/telegram.js';
import { Panel, Card, Button, Chip, SectionTitle, ScrollRow, Sheet, Segmented } from '../../components/ui.js';
import { Header } from '../../components/Header.js';
import { WeekDays, DotsLegend } from '../../components/Momentum.js';
import { Icon } from '../../components/Icon.js';
import { ResponseBadge } from '../../components/ResponseBadge.js';
import { storageGet, storageSet } from '../../lib/storage.js';
import { sessionRoute } from '../../lib/startSession.js';


/** Слоты времени под реальный график тренера: утро, день, вечер. */
// каждый час с 7 до 22: раньше в сетке не было 13:00 и 14:00 — «дневные» записи шли через ручной ввод
const TIME_SLOTS = Array.from({ length: 16 }, (_, i) => `${String(i + 7).padStart(2, '0')}:00`);

/** Часы дня, занятые записями: «18:00» → имя клиента. Проведённые и отменённые не мешают. */
function busyHours(sessions: ScheduledSession[], day: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const sn of sessions) {
    if (sn.status && sn.status !== 'planned') continue;
    const d = new Date(sn.scheduledAt);
    if (dayKey(d) !== day) continue;
    out.set(`${String(d.getHours()).padStart(2, '0')}:00`, shortName(sn.clientName));
  }
  return out;
}

/** Час уже прошёл (для сегодняшнего дня): записывать «на утро» вечером — почти всегда ошибка. */
function slotPassed(day: string, slot: string): boolean {
  return day === todayStr() && new Date(`${day}T${slot}`).getTime() <= Date.now();
}

const WEEKDAY_SHORT_RU = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** Ближайшие N дней для чипов выбора («Сегодня», «Завтра», «ср 21»). */
function nextDays(n: number): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i);
    out.push({
      value: dayKey(d),
      label: i === 0 ? 'Сегодня' : i === 1 ? 'Завтра' : `${WEEKDAY_SHORT_RU[d.getDay()]} ${d.getDate()}`,
    });
  }
  return out;
}

/** Подпись выбранного дня (по строке даты) для кнопки записи. */
function pickedDayLabel(value: string): string {
  const found = nextDays(14).find((d) => d.value === value);
  if (found) return found.label.toLowerCase();
  const d = new Date(`${value}T00:00`);
  return Number.isNaN(d.getTime()) ? value : `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Понедельник недели, в которой лежит дата (локально, в полдень — без скачков на переводе часов). */
function mondayOf(key: string): Date {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/**
 * Расписание — как неделя у клиента: полоса дней сверху, под ней — записи выбранного
 * дня. Раньше вкладка открывалась формой записи на весь экран, а сами записи были
 * длинным списком ниже неё — чтобы понять «что у меня в четверг», надо было листать.
 * Запись клиента — шторкой по кнопке «+» или «Записать на этот день».
 */
export function SchedulePanel({ asTab }: { asTab?: boolean } = {}) {
  const { ctx, close, show } = useOverlay();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();

  const nav = useNavigate();
  const today = todayStr();
  // с понедельника этой недели: сетка показывает и проведённые тренировки прошедших дней
  const weekStart = dayKey(mondayOf(today));
  const { data: sessions = [], isLoading } = useQuery({ queryKey: ['schedule', 'week', weekStart], queryFn: () => api.getSchedule({ from: weekStart }) });

  // день из ссылки (?d= — тап по дню недели на «Сегодня»), иначе сегодня
  const fromUrl = asTab ? params.get('d') : null;
  const [selected, setSelected] = useState<string>(fromUrl && /^\d{4}-\d{2}-\d{2}$/.test(fromUrl) ? fromUrl : today);
  // Вид расписания — кому как удобно (просьба владельца): «Сетка» — вся неделя на одном
  // экране карточками дней с именами, «Список» — дни подряд с подробными записями,
  // «День» — один день. Выбор запоминается. Пришли с конкретным днём — сразу он.
  const [mode, setModeRaw] = useState<ScheduleView>(() => (fromUrl ? 'day' : savedView()));
  const setMode = (m: ScheduleView) => { setModeRaw(m); storageSet(VIEW_KEY, m); };
  // «Список»: прошедшие дни недели свёрнуты в одну строку — сверху сразу сегодня
  const [showPast, setShowPast] = useState(false);
  // запись, открытая из сетки: подробности, перенос, отмена
  const [opened, setOpened] = useState<ScheduledSession | null>(null);
  // шторка записи: с клиентом из карточки клиента или по ?book=1 — сразу открыта
  const presetClient = (ctx.clientId as string) ?? '';
  const [booking, setBooking] = useState<{ date: string; clientId: string } | null>(
    presetClient || (asTab && params.get('book')) ? { date: today, clientId: presetClient } : null,
  );
  useEffect(() => {
    if (!asTab) return;
    const d = params.get('d');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) { setSelected(d); setModeRaw('day'); }
    if (params.get('book')) setBooking((b) => b ?? { date: d ?? today, clientId: '' });
    // параметры одноразовые: «назад» не должен снова открывать шторку
    if (d || params.get('book')) setParams({}, { replace: true });
  }, [asTab, params, setParams, today]);

  const monday = mondayOf(selected);
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(d.getDate() + i); return dayKey(d); });
  const byDay = new Map<string, ScheduledSession[]>();
  for (const s of sessions) {
    const k = dayKey(new Date(s.scheduledAt));
    byDay.set(k, [...(byDay.get(k) ?? []), s]);
  }
  const dayList = byDay.get(selected) ?? [];
  const weekCount = week.reduce((a, k) => a + (byDay.get(k)?.length ?? 0), 0);
  const past = selected < today;
  const pastDone = week.filter((k) => k < today).reduce((a, k) => a + (byDay.get(k)?.length ?? 0), 0);

  function shiftWeek(dir: 1 | -1) {
    haptics.selection();
    const d = new Date(`${selected}T12:00:00`);
    d.setDate(d.getDate() + dir * 7);
    // на прошлые недели не уходим дальше текущей: прошедшие тренировки — в карточках клиентов
    const k = dayKey(d);
    setSelected(k < today ? (dayKey(mondayOf(today)) <= k ? k : today) : k);
  }

  async function cancel(id: string) {
    const ok = await confirm({ title: 'Отменить сессию?', confirmLabel: 'Отменить сессию', cancelLabel: 'Оставить' });
    if (!ok) return;
    try {
      await api.cancelScheduled(id);
      await qc.invalidateQueries({ queryKey: ['schedule'] });
      void qc.invalidateQueries({ queryKey: ['coach-day'] });
      toast('Отменено');
    } catch {
      toast('Не удалось отменить');
    }
  }

  async function reschedule(id: string, scheduledAt: string, newTitle: string) {
    try {
      await api.rescheduleSession(id, { scheduledAt, title: newTitle.trim() || undefined });
      await qc.invalidateQueries({ queryKey: ['schedule'] });
      void qc.invalidateQueries({ queryKey: ['coach-day'] });
      toast('Сессия перенесена ✓');
    } catch {
      toast('Не удалось перенести');
    }
  }

  const range = `${fmtDay(week[0]!)} – ${fmtDay(week[6]!)}`;
  const content = (
    <>
      {asTab && (
        // шапка: подпись и заголовок. «+» сверху справа убран (разбор Impeccable: до него не
        // дотянуться большим пальцем, и он без подписи) — записать клиента можно кнопкой под
        // неделей и «+» у каждого дня
        <div style={{ margin: '10px 0 14px' }}>
          <h1 className="sch-title">Расписание</h1>
          {/* сколько записей — под заголовком, а не подписью над ним (craft floor) */}
          <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-mute)', fontWeight: 500 }}>
            {isLoading ? ' ' : weekCount ? `${weekCount} ${plural(weekCount, 'запись', 'записи', 'записей')} на неделе` : 'На неделе записей нет'}
          </p>
        </div>
      )}

      <Card style={{ padding: '10px 8px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, margin: '0 2px 10px' }}>
          <button onClick={() => shiftWeek(-1)} disabled={week[0]! <= today} aria-label="Предыдущая неделя" style={weekArrow(week[0]! <= today)}>
            <Icon name="back" size={16} strokeWidth={2.2} />
          </button>
          <span style={{ fontSize: 14, fontWeight: 700 }}>{range}</span>
          <button onClick={() => shiftWeek(1)} aria-label="Следующая неделя" style={weekArrow(false)}>
            <Icon name="chevron" size={16} strokeWidth={2.2} />
          </button>
        </div>
        {/* переключатель всегда на одном месте: полоса дней — под ним, а не над ним */}
        <div style={{ margin: '0 2px' }}>
          <Segmented
            value={mode}
            onChange={(m) => { haptics.selection(); setMode(m); }}
            options={[{ value: 'grid', label: 'Сетка' }, { value: 'list', label: 'Список' }, { value: 'day', label: 'День' }]}
          />
        </div>
        {mode !== 'grid' && (
          <div style={{ marginTop: 12 }}>
            <WeekDays
              start={new Date(`${week[0]}T12:00:00`)}
              today={week.indexOf(today)}
              selected={mode === 'day' ? week.indexOf(selected) : undefined}
              onPick={(i) => { haptics.selection(); setSelected(week[i]!); setMode('day'); }}
              // точки под днём — сколько записей (проведённые — тушью), а не цифры: цифры
              // под датами читались вторым рядом чисел
              days={week.map((k) => {
                const list = byDay.get(k) ?? [];
                const done = list.filter((x) => x.status === 'done').length;
                return { dots: { done, planned: list.length - done }, dim: k < today };
              })}
            />
            {/* подпись к точкам — иначе они немые (разбор Impeccable 05.10) */}
            {week.some((k) => (byDay.get(k) ?? []).length > 0) && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}><DotsLegend /></div>
            )}
          </div>
        )}
      </Card>

      {/* главное действие экрана — подписанной кнопкой сразу под неделей: после сетки она на
          первом экране наполовину уходила под нижнюю панель (разбор Impeccable 04.10) */}
      <Button
        full
        style={{ marginTop: 12, minHeight: 52, fontSize: 15 }}
        onClick={() => { haptics.selection(); setBooking({ date: past ? today : selected, clientId: '' }); }}
      >
        <Icon name="plus" size={16} strokeWidth={2.2} />
        Записать клиента
      </Button>

      {mode === 'grid' ? (
        <>
        <WeekGrid
          week={week}
          byDay={byDay}
          today={today}
          loading={isLoading}
          onBook={(k) => { haptics.selection(); setBooking({ date: k, clientId: '' }); }}
          onOpen={(s) => {
            haptics.selection();
            // проведённая — сразу в карточку клиента; запланированная — подробности и перенос
            if (s.status === 'done') { if (!asTab) close(); nav(`/clients/${s.clientId}`); } else setOpened(s);
          }}
        />
        {/* что значат отметки в сетке — раньше их надо было помнить (разбор 12.10.2026) */}
        {sessions.length > 0 && (
          <div className="sch-legend" aria-hidden>
            <span><i className="on" />придёт</span>
            <span><i />ждём ответа</span>
            <span><Icon name="check" size={13} strokeWidth={2.6} color="var(--plate-green-text)" />проведена</span>
            <span><Icon name="refresh" size={12} strokeWidth={2.6} color="var(--partial)" />просит перенести</span>
          </div>
        )}
        </>
      ) : mode === 'list' ? (
        // неделя целиком: каждый день заголовком, под ним записи; пустые будущие дни —
        // строкой с «записать», прошедшие без записей — не показываем
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
          {!showPast && pastDone > 0 && (
            <button className="sch-past" onClick={() => { haptics.selection(); setShowPast(true); }}>
              <Icon name="check" size={15} strokeWidth={2.4} />
              <span style={{ flex: 1 }}>{`Раньше на неделе: ${pastDone} ${plural(pastDone, 'тренировка', 'тренировки', 'тренировок')}`}</span>
              <span style={{ fontWeight: 700, color: 'var(--text)' }}>Показать</span>
            </button>
          )}
          {week.filter((k) => k >= today || (showPast && (byDay.get(k)?.length ?? 0) > 0)).map((k) => {
            const list = byDay.get(k) ?? [];
            return (
              <div key={k}>
                <SectionTitle
                  action={k >= today ? (
                    <button
                      onClick={() => setBooking({ date: k, clientId: '' })}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 44, padding: '0 4px', background: 'none', border: 'none', color: 'var(--text)', fontSize: 13, fontWeight: 700 }}
                    >
                      <Icon name="plus" size={13} strokeWidth={2.4} /> записать
                    </button>
                  ) : undefined}
                >
                  {dayTitle(k)}{list.length ? ` · ${list.length}` : ''}
                </SectionTitle>
                {list.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {list.map((s) => (
                      <SessionCard key={s.id} session={s} onCancel={() => cancel(s.id)} onReschedule={(iso, t) => reschedule(s.id, iso, t)} onOpenClient={() => { if (!asTab) close(); nav(`/clients/${s.clientId}`); }} />
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: '2px 4px 6px' }}>{isLoading ? 'Загружаю…' : 'Записей нет'}</div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <>
      <SectionTitle
          action={!past ? (
            <button
              onClick={() => setBooking({ date: selected, clientId: '' })}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 44, padding: '0 4px', background: 'none', border: 'none', color: 'var(--text)', fontSize: 13, fontWeight: 700 }}
            >
              <Icon name="plus" size={13} strokeWidth={2.4} /> записать
            </button>
          ) : undefined}
        >
          {dayTitle(selected)}
        </SectionTitle>
  
        {dayList.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {dayList.map((s) => (
              <SessionCard key={s.id} session={s} onCancel={() => cancel(s.id)} onReschedule={(iso, t) => reschedule(s.id, iso, t)} onOpenClient={() => { if (!asTab) close(); nav(`/clients/${s.clientId}`); }} />
            ))}
          </div>
        ) : past ? (
          <Card style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.45 }}>
            День прошёл. Проведённые тренировки — в карточках клиентов.
          </Card>
        ) : (
          <Card style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 10, padding: '22px 16px' }}>
            <span style={{ width: 48, height: 48, borderRadius: 16, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
              <Icon name="calendar" size={22} />
            </span>
            <div style={{ fontWeight: 800, fontSize: 15 }}>{isLoading ? 'Загружаю…' : 'В этот день записей нет'}</div>
            {!isLoading && (
              <Button onClick={() => setBooking({ date: selected, clientId: '' })} style={{ minHeight: 44 }}>
                <Icon name="plus" size={16} strokeWidth={2.2} />
                Записать на {pickedDayLabel(selected)}
              </Button>
            )}
          </Card>
        )}
        </>
      )}


      {/* выгрузка в календарь телефона — внизу: настраивают один раз */}
      <button
        onClick={() => show('calendar')}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 48, marginTop: 16, padding: '12px 14px', borderRadius: 'var(--r-md)',
          border: '1px dashed var(--line)', background: 'transparent', color: 'var(--text-dim)', fontSize: 'var(--t-sm)', textAlign: 'left',
        }}
      >
        <Icon name="calendar" size={16} />
        <span style={{ flex: 1 }}>Добавить расписание в календарь телефона</span>
        <Icon name="chevron" size={15} color="var(--text-mute)" />
      </button>

      <Sheet local open={!!opened} onClose={() => setOpened(null)} title={opened ? `${dayTitle(dayKey(new Date(opened.scheduledAt)))}` : ''}>
        {opened && (
          <>
            <SessionCard
              key={opened.id}
              session={opened}
              onCancel={async () => { await cancel(opened.id); setOpened(null); }}
              onReschedule={async (iso, t) => { await reschedule(opened.id, iso, t); setOpened(null); }}
            />
            {/* начать прямо из записи (разбор 12.10.2026: отсюда вела только «Карточка клиента») */}
            <Button
              full
              style={{ marginTop: 10 }}
              onClick={() => {
                const s = opened;
                setOpened(null);
                if (!asTab) close();
                void sessionRoute(s.clientId, s.id).then((to) => { if (to) setTimeout(() => nav(to), 180); });
              }}
            >
              <Icon name="play" size={15} strokeWidth={2.4} />
              Начать тренировку
            </Button>
            <Button
              variant="surface"
              full
              style={{ marginTop: 8 }}
              onClick={() => { const id = opened.clientId; setOpened(null); if (!asTab) close(); setTimeout(() => nav(`/clients/${id}`), 180); }}
            >
              <Icon name="user" size={15} />
              Карточка клиента
            </Button>
          </>
        )}
      </Sheet>

      <BookingSheet
        open={!!booking}
        initial={booking}
        sessions={sessions}
        onClose={() => { setBooking(null); if (!asTab && presetClient) close(); }}
        onBooked={(date) => { setSelected(date); setBooking(null); if (!asTab && presetClient) close(); }}
      />
    </>
  );

  if (asTab) {
    return (
      <>
        <Header />
        <div className="screen stagger-in">{content}</div>
      </>
    );
  }
  return (
    <Panel open onClose={close} title="Расписание" subtitle="план тренировок">
      {content}
    </Panel>
  );
}

type ScheduleView = 'grid' | 'list' | 'day';
const VIEW_KEY = 'fit.schedule.view';
function savedView(): ScheduleView {
  const v = storageGet(VIEW_KEY);
  // прежние значения: «Вся неделя» — это теперь «Список»
  return v === 'grid' || v === 'list' || v === 'day' ? v : v === 'week' ? 'list' : 'grid';
}

/** «Анна Соколова» → «Анна С.»: в узкой колонке сетки влезает имя и время. */
function shortName(full: string): string {
  const [first, second] = full.trim().split(/\s+/);
  return second ? `${first} ${second[0]}.` : (first ?? full);
}

/**
 * Неделя одним экраном (по примеру владельца «Было / Стало»): карточки дней в две колонки,
 * в каждой — время и имя. Дни идут по порядку, как текст: Пн Вт / Ср Чт / Пт Сб / Вс, и у
 * каждого дня постоянное место. Раньше колонки делились по числу записей: день прыгал из
 * колонки в колонку от недели к неделе, а сетка читалась вразнобой (разбор Impeccable).
 * Карточки одного ряда — одной высоты.
 */
function WeekGrid({ week, byDay, today, loading, onBook, onOpen }: {
  week: string[];
  byDay: Map<string, ScheduledSession[]>;
  today: string;
  loading: boolean;
  onBook: (day: string) => void;
  onOpen: (s: ScheduledSession) => void;
}) {
  // подпись к билетику — только если у кого-то в неделе есть пакет
  const anyPack = week.some((k) => (byDay.get(k) ?? []).some((s) => s.packageTotal));
  return (
    <>
      {/* как в школьном дневнике (владелец 13.10.2026): слева Пн–Ср, справа Чт–Вс. Было «Пн Вт /
          Ср Чт / …» рядами — дни шли зигзагом, и неделю приходилось читать поперёк */}
      <div className="sch-grid">
        {[week.slice(0, 3), week.slice(3)].map((col, ci) => (
          <div key={ci} className="sch-col">
            {col.map((k) => (
              <DayCard key={k} day={k} sessions={byDay.get(k) ?? []} isToday={k === today} past={k < today} loading={loading} onBook={() => onBook(k)} onOpen={onOpen} />
            ))}
          </div>
        ))}
      </div>
      {anyPack && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 10, fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
          <Icon name="ticket" size={13} strokeWidth={2.2} /> — сколько оплаченных тренировок осталось
        </div>
      )}
    </>
  );
}

function DayCard({ day, sessions, isToday, past, loading, onBook, onOpen }: {
  day: string;
  sessions: ScheduledSession[];
  isToday: boolean;
  past: boolean;
  loading: boolean;
  onBook: () => void;
  onOpen: (s: ScheduledSession) => void;
}) {
  const d = new Date(`${day}T12:00:00`);
  const wd = WEEKDAY_SHORT_RU[d.getDay()]!;
  // обычными словами, без ЗАГЛАВНЫХ; сегодня — красной подписью (активное состояние)
  const label = isToday ? `Сегодня, ${d.getDate()}` : `${wd[0]!.toUpperCase()}${wd.slice(1)} ${d.getDate()}`;
  // число дня кругом, как «Неделя» на «Сегодня» (08.10.2026): сегодня — красный, все записи
  // проведены — зелёный (сделано), впереди с записями — лунка, без записей — бледно
  const allDone = sessions.length > 0 && sessions.every((s) => s.status === 'done');
  const dot = allDone ? 'done' : isToday ? 'today' : sessions.length ? 'booked' : 'empty';
  return (
    <div className="sch-day" data-past={past ? '' : undefined} data-today={isToday ? '' : undefined}>
      <div className="sch-day-head">
        <span className="sch-day-num" data-state={dot} aria-hidden>{d.getDate()}</span>
        <span className="sch-day-label" aria-label={label}>{isToday ? 'Сегодня' : `${wd[0]!.toUpperCase()}${wd.slice(1)}`}</span>
        {/* «+» у каждого дня убран (разбор 12.10.2026: семь кнопок повторяли общую «Записать
            клиента», на первом экране было 28 целей). Свободный день — касание по «свободно». */}
      </div>
      {sessions.length > 0 ? (
        sessions.map((s) => {
          const done = s.status === 'done';
          return (
            <button
              key={s.id}
              className="sch-row"
              data-done={done ? '' : undefined}
              onClick={() => onOpen(s)}
              aria-label={`${done ? 'Проведена' : 'Запись'}: ${s.clientName}, ${fmtTime(s.scheduledAt)}`}
            >
              <span className="sch-time">{fmtTime(s.scheduledAt)}</span>
              {/* длинное имя на 320px переносится, а не обрезается: «Александра» + «М.» */}
              <span className="sch-name">{shortName(s.clientName)}</span>
              <PackLeft session={s} />
              <SessionMark session={s} />
            </button>
          );
        })
      ) : (
        loading || past
          ? <div className="sch-empty">{loading ? '…' : '—'}</div>
          : <button type="button" className="sch-empty sch-empty-btn" onClick={onBook} aria-label={`Свободно. Записать на ${label}`}>свободно</button>
      )}
    </div>
  );
}

/** Отметка в строке сетки: проведена ✓, клиент подтвердил ●, просит перенести ↻, ждём ответа ○. */
/**
 * Сколько оплаченных тренировок осталось — билетик и число в строке сетки (владелец 06.10:
 * «рядом с клиентом — сколько у него осталось оплаченных»). 2 и меньше — тоном «частично»,
 * 0 — «устал»: пора продлевать. Без пакета — ничего.
 */
function PackLeft({ session }: { session: ScheduledSession }) {
  if (session.packageLeft == null || !session.packageTotal) return null;
  const left = session.packageLeft;
  const tone = left === 0 ? 'var(--fatigued)' : left <= 2 ? 'var(--partial)' : 'var(--text-mute)';
  return (
    <span
      className="sch-pack"
      title={`Оплачено ещё ${left} из ${session.packageTotal}`}
      aria-label={`оплачено ещё ${left} из ${session.packageTotal}`}
      style={{ color: tone }}
    >
      <Icon name="ticket" size={12} strokeWidth={2.2} />
      {left}
    </span>
  );
}

/** Остаток пакета словами — в карточке записи. */
function packText(s: ScheduledSession): { text: string; tone: string } | null {
  if (s.packageLeft == null || !s.packageTotal) return null;
  if (s.packageLeft === 0) return { text: 'пакет закончился', tone: 'var(--fatigued)' };
  return { text: `пакет: осталось ${s.packageLeft} из ${s.packageTotal}`, tone: s.packageLeft <= 2 ? 'var(--partial)' : 'var(--text-mute)' };
}

function SessionMark({ session }: { session: ScheduledSession }) {
  // проведена — зелёной галочкой («сделано», Plate Meaning)
  if (session.status === 'done') return <Icon name="check" size={14} strokeWidth={2.6} color="var(--plate-green-text)" />;
  if (session.clientResponse === 'reschedule') return <Icon name="refresh" size={12} strokeWidth={2.6} color="var(--partial)" />;
  const ok = session.clientResponse === 'confirmed';
  return (
    <span
      aria-hidden
      style={{ width: 8, height: 8, borderRadius: 999, flexShrink: 0, background: ok ? 'var(--text)' : 'transparent', border: ok ? 'none' : '1.5px solid var(--text-mute)' }}
    />
  );
}

/** Запись клиента на тренировку: день и время — тапом, без возни с полями даты. */
function BookingSheet({ open, initial, sessions, onClose, onBooked }: {
  open: boolean;
  initial: { date: string; clientId: string } | null;
  /** записи тренера — чтобы занятые часы были видны до нажатия, а не после */
  sessions: ScheduledSession[];
  onClose: () => void;
  onBooked: (date: string) => void;
}) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: clients = [] } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients(''), enabled: open });
  const [clientId, setClientId] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('12:00');
  const [timeTouched, setTimeTouched] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  // каждое открытие — с того дня и клиента, откуда открыли
  useEffect(() => {
    if (!initial) return;
    setClientId(initial.clientId);
    setDate(initial.date);
    setTitle('');
    setTimeTouched(false);
  }, [initial]);

  const busy = busyHours(sessions, date);
  // время по умолчанию — ближайший свободный час, который ещё не прошёл (было всегда 12:00,
  // даже в шесть вечера); выбранное руками не трогаем
  const firstFree = TIME_SLOTS.find((t) => !slotPassed(date, t) && !busy.has(t)) ?? '';
  useEffect(() => {
    if (open && !timeTouched) setTime(firstFree);
  }, [open, timeTouched, firstFree]);
  const pickTime = (t: string) => { setTimeTouched(true); setTime(t); };

  async function add() {
    if (!clientId) { toast('Выберите клиента'); return; }
    if (!time) { toast('Выберите время'); return; }
    const local = new Date(`${date}T${time}`);
    if (Number.isNaN(local.getTime())) { toast('Проверьте дату и время'); return; }
    if (local.getTime() < Date.now() - 60_000) { toast('Это время уже прошло — выберите другое'); return; }
    setSaving(true);
    try {
      await api.scheduleSession(clientId, { scheduledAt: local.toISOString(), title: title.trim() || undefined });
      await qc.invalidateQueries({ queryKey: ['schedule'] });
      void qc.invalidateQueries({ queryKey: ['coach-day'] });
      haptics.success();
      toast('Записал ✓');
      onBooked(date);
    } catch {
      toast('Не удалось записать');
    } finally {
      setSaving(false);
    }
  }

  const days = nextDays(14);
  return (
    <Sheet local open={open} onClose={onClose} title="Записать на тренировку">
      <select className="select" value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Клиент">
        <option value="" disabled>Выберите клиента</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
      </select>

      <ScrollRow gap={6} style={{ marginTop: 10 }}>
        {(days.some((d) => d.value === date) ? days : [{ value: date, label: pickedDayLabel(date) }, ...days]).map((d) => (
          <Chip key={d.value} label={d.label} active={date === d.value} onClick={() => { setDate(d.value); setTimeTouched(false); }} />
        ))}
      </ScrollRow>

      {/* auto-fill вместо жёстких 4 колонок: на узких экранах ряд сам
          перестраивается в 3 колонки, а не вылезает за шторку */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(68px, 1fr))', gap: 6, marginTop: 10 }}>
        {TIME_SLOTS.filter((t) => !slotPassed(date, t)).map((t) => {
          const who = busy.get(t);
          return (
            <button
              key={t}
              // занятый час не выбирается кнопкой: вторую запись на то же время (пара, группа)
              // тренер ставит осознанно — через «Другое время» ниже
              onClick={() => (who ? toast(`В ${t} уже ${who} — выберите другое время`) : pickTime(t))}
              aria-pressed={time === t}
              aria-label={who ? `${t} — занято: ${who}` : t}
              className={who ? 'slot-busy' : undefined}
              style={{
                minHeight: 44, borderRadius: who ? 14 : 999, fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums',
                border: '1px solid', borderColor: time === t ? 'transparent' : 'var(--line)',
                background: time === t ? 'var(--volt)' : who ? 'transparent' : 'var(--surface-2)',
                color: time === t ? 'var(--volt-ink)' : who ? 'var(--text-mute)' : 'var(--text-dim)',
              }}
            >
              {t}
              {who && time !== t && <small>{who}</small>}
            </button>
          );
        })}
      </div>
      {!firstFree && !time && (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
          На этот день свободных часов не осталось — выберите другой день или впишите время ниже.
        </div>
      )}

      <details style={{ marginTop: 10 }}>
        <summary style={{ fontSize: 12.5, color: 'var(--text-mute)', cursor: 'pointer', minHeight: 32, display: 'flex', alignItems: 'center' }}>Другое время или название</summary>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input type="date" value={date} min={todayStr()} onChange={(e) => { setDate(e.target.value); setTimeTouched(false); }} style={{ ...inputStyle, flex: 1, minWidth: 0 }} />
          <input type="time" value={time} onChange={(e) => pickTime(e.target.value)} style={{ ...inputStyle, width: 104, flexShrink: 0 }} />
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название (необязательно)" style={{ ...inputStyle, marginTop: 8 }} />
      </details>

      <Button full style={{ marginTop: 12, minHeight: 52, fontSize: 15 }} disabled={saving || !clientId || !time} onClick={add}>
        {saving ? 'Записываю…' : (
          <>
            <Icon name="calendar" size={16} strokeWidth={2} />
            {time ? `Записать · ${pickedDayLabel(date)} ${time}` : 'Выберите время'}
          </>
        )}
      </Button>
    </Sheet>
  );
}

function SessionCard({
  session, onCancel, onReschedule, onOpenClient,
}: {
  session: ScheduledSession;
  onCancel: () => void;
  onReschedule: (iso: string, title: string) => Promise<void>;
  /** проведённую тренировку не переносят — по ней открывают карточку клиента */
  onOpenClient?: () => void;
}) {
  const d = new Date(session.scheduledAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  const [time, setTime] = useState(`${p(d.getHours())}:${p(d.getMinutes())}`);
  const [title, setTitle] = useState(session.title);
  const [saving, setSaving] = useState(false);

  async function save() {
    const local = new Date(`${date}T${time || '12:00'}`);
    if (Number.isNaN(local.getTime())) return;
    setSaving(true);
    try {
      await onReschedule(local.toISOString(), title);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (session.status === 'done') {
    return (
      <Card onClick={onOpenClient} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12 }}>
        <div className="display" style={{ fontSize: 16, fontWeight: 800, lineHeight: 1, minWidth: 46, textAlign: 'center', flexShrink: 0, color: 'var(--text-dim)' }}>{fmtTime(session.scheduledAt)}</div>
        <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--line)' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{session.clientName}</div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', overflowWrap: 'anywhere' }}>{session.title}</div>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--plate-green-text)', flexShrink: 0 }}>
          <Icon name="check" size={13} strokeWidth={2.6} /> проведена
        </span>
      </Card>
    );
  }

  if (editing) {
    return (
      <Card style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)' }}>Перенести · {session.clientName}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 0 }} />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ ...inputStyle, width: 104, flexShrink: 0 }} />
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название" style={inputStyle} />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Назад</Button>
          <Button full disabled={saving} onClick={save}>{saving ? '…' : 'Сохранить'}</Button>
        </div>
        {/* отмена сессии живёт здесь, а не отдельной кнопкой в карточке: в ряду
            из трёх кнопок имени клиента оставалось ~70px, и оно обрезалось */}
        <Button variant="ghost" full disabled={saving} onClick={onCancel} style={{ color: 'var(--fatigued)' }}>
          <Icon name="close" size={14} strokeWidth={2.2} /> Отменить сессию
        </Button>
      </Card>
    );
  }

  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12 }}>
      <div style={{ textAlign: 'center', minWidth: 46, flexShrink: 0 }}>
        <div className="display" style={{ fontSize: 16, fontWeight: 800, lineHeight: 1 }}>{fmtTime(session.scheduledAt)}</div>
      </div>
      <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--line)' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{session.clientName}</div>
        <div style={{ fontSize: 12, color: 'var(--text-mute)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{session.title}</span>
          {/* ответ на напоминание бота накануне: видно, кого ждать, а кому звонить */}
          {session.clientResponse && <ResponseBadge response={session.clientResponse} />}
        </div>
        {(() => {
          const p = packText(session);
          return p ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: p.tone, marginTop: 2 }}>
              <Icon name="ticket" size={12} strokeWidth={2.2} />
              {p.text}
            </div>
          ) : null;
        })()}
      </div>
      {/* «Начать» тут больше нет: расписание — для планирования. Начинают
          тренировку из «Сегодня» на вкладке «Клиенты» или из «+» внизу — там же,
          где и все остальные старты. Третья такая же кнопка только путала. */}
      <button
        onClick={() => setEditing(true)}
        aria-label="Перенести или отменить"
        style={{ width: 44, height: 44, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center', flexShrink: 0 }}
      >
        <Icon name="edit" size={15} />
      </button>
    </Card>
  );
}

/** YYYY-MM-DD по часам телефона (toISOString давал бы день по UTC — поздние записи уезжали на завтра). */
function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function todayStr(): string {
  return dayKey(new Date());
}
/** «29 сент» для диапазона недели. */
function fmtDay(key: string): string {
  return new Date(`${key}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
}
/** «Сегодня, 29 сентября» / «Завтра, …» / «Четверг, 2 октября». */
function dayTitle(key: string): string {
  const d = new Date(`${key}T12:00:00`);
  const diff = Math.round((new Date(`${key}T12:00:00`).getTime() - new Date(`${todayStr()}T12:00:00`).getTime()) / 86_400_000);
  const date = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  if (diff === 0) return `Сегодня, ${date}`;
  if (diff === 1) return `Завтра, ${date}`;
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'long' });
  return `${wd[0]!.toUpperCase()}${wd.slice(1)}, ${date}`;
}
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
function weekArrow(disabled: boolean): React.CSSProperties {
  return {
    width: 44, height: 44, borderRadius: 999, display: 'grid', placeItems: 'center', border: '1px solid var(--line)',
    background: 'var(--surface-2)', color: 'var(--text-dim)', opacity: disabled ? 0.35 : 1, flexShrink: 0,
  };
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 14,
  fontFamily: 'inherit',
};
