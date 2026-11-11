import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Client, ClientProgram } from '@fit/shared';
import { hasBackToBack } from '@fit/domain';
import { useApp } from '../store/app.js';
import { useOnboardingDraft } from '../store/onboarding.js';
import { useOverlay } from '../store/ui.js';
import { takeStartedWorkout } from '../lib/startedWorkout.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useMyClient } from '../lib/me.js';
import { todaysProgramSession, repsLabel, plainProgramSummary } from '../lib/program.js';
import { errorText } from '../lib/errors.js';
import { UpgradeNudge } from '../components/UpgradeNudge.js';
import { backButton, haptics } from '../platform/telegram.js';
import { Button, Card, Chip, Segmented } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { TechniqueThumb, hasTechniqueArt } from '../components/TechniqueThumb.js';
import { SwapExerciseSheet, type SwapTarget } from '../components/SwapExerciseSheet.js';
import { WEEKDAYS, SHORT, startOptions, daysFrom, firstSessionDate, effectiveStart } from '../components/ProgramScheduleCard.js';
import { bySex } from '../lib/gender.js';
import { rain } from '../lib/confetti.js';
import { pendingBookProgram, clearBookLink } from '../lib/bookLink.js';
import type { BookProgram } from '@fit/shared/data';

type Step = 'plan' | 'days' | 'thinking' | 'ready' | 'error';

// до 150: бодибилдеру на объёмной программе и 2 часов бывает мало для «90 максимум»
const DURATIONS = [30, 45, 60, 75, 90, 120, 150];
/** Время — сеткой, без прокрутки: выбранное по умолчанию 19:00 иначе пряталось за краем. */
const TIMES = ['07:00', '08:00', '09:00', '12:00', '17:00', '18:00', '19:00', '20:00', '21:00'];
const PROGRAM_WEEKS = 8;

/**
 * Сколько тренировок в неделю советуем: новичку хватает трёх, опытному — четыре. Кто
 * признался в анкете, что раньше бросал, — не больше трёх: перегруз в начале — главная
 * причина бросить.
 */
function suggestedDays(level: string | null | undefined, relapse?: boolean | null): number {
  return level === 'advanced' && !relapse ? 4 : 3;
}
/** Подписи к дням и минутам — как у Symmetry: число и что оно значит. */
const DAY_LABEL: Record<number, string> = { 2: 'Хорошее начало', 3: 'Стабильно', 4: 'Всерьёз', 5: 'Мощно', 6: 'Без отговорок' };
const MIN_LABEL: Record<number, string> = { 30: 'Быстро', 45: 'Эффективно', 60: 'Основательно', 75: 'С запасом', 90: 'Интенсивно', 120: 'Объёмно', 150: 'Максимум' };

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

/**
 * Первые минуты занимающегося сам: сразу после анкеты — своя программа.
 *
 * Раньше после анкеты человек попадал на пустую главную с кнопкой «Составить
 * программу», а дальше — мастер для тренеров с 1ПМ, неделями и оборудованием.
 * Новичку это стена. Здесь три коротких вопроса (сколько раз, сколько минут,
 * какие дни), остальное приложение решает само: программа на 8 недель, расписание
 * с напоминаниями бота и кнопка «начать» — чтобы первая тренировка случилась,
 * пока интерес горячий.
 *
 * Тот же поток открывается и потом, по любой кнопке «Составить программу» у
 * занимающегося сам (оверлей «newProgram», см. NewProgramOverlay ниже): раньше там
 * открывалась большая тренерская форма, и способов составить программу было два.
 * Форма никуда не делась — она за ссылкой «Больше настроек».
 *
 * onboarding — первый вход (шаг после анкеты); иначе — по кнопке, поверх экрана.
 */
export function FirstProgramScreen({ client, onDone, onboarding = false }: { client: Client; onDone: () => void; onboarding?: boolean }) {
  const qc = useQueryClient();
  const go = useTransitionNav();
  const toast = useApp((s) => s.toast);
  const show = useOverlay((s) => s.show);
  const closing = useOverlay((s) => s.closing) && !onboarding;
  const firstName = client.fullName.split(' ')[0] ?? client.fullName;
  // программа уже есть — новая её заменит; человек должен знать это до «Составить»
  const { data: current } = useQuery({ queryKey: ['program', client.id], queryFn: () => api.getProgram(client.id), enabled: !onboarding });

  const [step, setStep] = useState<Step>('plan');
  // из анкеты первого входа: оборудование, рабочие веса, «раньше бросал»
  const draft = useOnboardingDraft();
  const advice = suggestedDays(client.experienceLevel, draft.relapse);
  const [days, setDays] = useState(advice);
  const [minutes, setMinutes] = useState(60);
  // время — из анкеты («утром / днём / вечером»), без ответа — вечер, как раньше
  const initialTime = draft.trainTime === 'morning' ? '08:00' : draft.trainTime === 'day' ? '12:00' : '19:00';
  const [time, setTime] = useState(initialTime);
  const starts = startOptions();
  const [start, setStart] = useState(starts[0]!.value);
  const [weekdays, setWeekdays] = useState<number[]>(() => daysFrom(advice, effectiveStart(starts[0]!.value, initialTime)));
  // дни выбраны руками — смена старта их не трогает
  const [daysTouched, setDaysTouched] = useState(false);
  // плавающий график: без дней недели — на главной всегда следующая по порядку
  const [floatingMode, setFloatingMode] = useState(false);
  // дни, время и старт уже подобраны — показываем одной строкой, а 23 кнопки — по «Изменить»
  // (разбор Impeccable 05.10: «Когда удобно?» — 23 цели на одном экране)
  const [editSchedule, setEditSchedule] = useState(false);
  // частота и длительность уже подобраны по анкете — одной строкой, а 12 вариантов — по
  // «Изменить» (разбор Impeccable 05.10: два решения и 12 кнопок на первом шаге)
  const [editPlan, setEditPlan] = useState(false);
  const [program, setProgram] = useState<ClientProgram | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitHit, setLimitHit] = useState(false);
  // пришёл по ссылке «Открыть в Setly» из книги «РОСТ» — та программа первой, одним шагом.
  // Ссылку гасим сразу: закрыл или выбрал своё — больше не предлагаем (программы книги есть в «Программе»)
  const [offered] = useState<BookProgram | null>(() => pendingBookProgram());
  const [book, setBook] = useState<BookProgram | null>(null);
  useEffect(() => { if (offered) clearBookLink(); }, [offered]);

  function pickDays(n: number) {
    haptics.selection();
    setDays(n);
    setWeekdays(daysFrom(n, effectiveStart(start, time)));
    setDaysTouched(false);
  }
  function pickStart(v: string) {
    setStart(v);
    if (!daysTouched) setWeekdays(daysFrom(days, effectiveStart(v, time)));
  }
  function pickTime(t: string) {
    setTime(t);
    if (!daysTouched) setWeekdays(daysFrom(days, effectiveStart(start, t)));
  }
  function toggleWeekday(d: number) {
    haptics.selection();
    setDaysTouched(true);
    setWeekdays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  }

  // строка под днями — честная: «начинаем сегодня», только если сегодня и правда тренировка
  const first = firstSessionDate(weekdays, start, time);
  const startLabel = (starts.find((o) => o.value === start)?.label ?? '').toLowerCase();
  const firstLine = !first ? `начинаем ${startLabel}`
    : first.toDateString() === new Date(`${start}T12:00:00`).toDateString() ? `начинаем ${startLabel}`
    : `первая — ${first.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}`;

  /** Полная форма генератора: срок, акценты, силовые, оборудование. */
  function openFullForm() {
    onDone();
    show('ai', { clientId: client.id, mode: 'program' });
  }

  // Нативная «назад» Telegram, когда поток открыт по кнопке: со второго шага — на
  // первый, иначе закрыть. Пока программа составляется, закрывать нечего: запрос
  // уже ушёл, и программа всё равно сохранится.
  useEffect(() => {
    if (onboarding || step === 'thinking') return;
    backButton.show(() => (step === 'days' ? setStep('plan') : onDone()));
    return () => backButton.hide();
  }, [onboarding, step, onDone]);

  async function build(schedule: boolean) {
    setStep('thinking');
    setError(null);
    try {
      // оборудование и рабочие веса из анкеты: без них дома в программу попадала бы штанга,
      // а стартовые веса считались бы грубо — от веса тела и опыта
      const built = book
        // программа из книги — как в книге; веса — от рабочих весов из анкеты
        ? await api.bookProgramDraft(client.id, book.key, draft.baselines)
        : await api.draftProgram(client.id, {
          weeks: PROGRAM_WEEKS, daysPerWeek: days, minutesPerSession: minutes, focus: draft.focus,
          baselines: draft.baselines, equipment: draft.equipment, avoidExerciseIds: draft.avoidExerciseIds,
        });
      await api.saveProgram(client.id, built);
      if (schedule) {
        const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
        await api.scheduleProgram(client.id, { weekdays, time, startDate: start, mode: 'self', restart: true, tz });
      } else if (current?.schedule) {
        // новая программа встаёт в прежнее расписание; выбран плавающий график —
        // значит, старые дни недели больше не нужны
        await api.unscheduleProgram(client.id);
      }
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', client.id] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      setProgram(await api.getProgram(client.id));
      haptics.success();
      setStep('ready');
    } catch (e) {
      setLimitHit(e instanceof Error && e.message === 'LIMIT_REACHED');
      setError(e instanceof Error && e.message === 'LIMIT_REACHED'
        ? 'Лимит составления программ на этот месяц исчерпан. Начни со свободной тренировки — программу можно будет составить позже.'
        : errorText(e, 'Не получилось составить программу — проверь соединение и попробуй ещё раз.'));
      setStep('error');
    }
  }

  async function startFirst() {
    if (!program) return;
    // сегодняшняя по расписанию, а если её нет — ближайшая из расписания раньше срока
    // («Сделать первую сегодня»), как «Сделать сегодня» на синей карточке главной
    const booked = todaysProgramSession(program) ?? program.upcoming?.[0] ?? null;
    try {
      if (booked) {
        const w = await api.startAssignedWorkout(booked.id);
        takeStartedWorkout(w);
        onDone();
        go(`/clients/${client.id}/workout`);
      } else {
        onDone();
        go(`/clients/${client.id}/workout?pw=1&pd=1`);
      }
    } catch (e) {
      toast(errorText(e, 'Не удалось начать тренировку'));
    }
  }

  // по кнопке поток открывается и с вкладки «Программа» — «на главную» там было бы неправдой
  const laterLabel = onboarding ? 'Позже — на главную' : 'Позже';
  const doneLabel = onboarding ? 'На главную' : 'Готово';

  return (
    <div
      className="app-frame"
      style={{
        // поверх нижних вкладок: анкета уже заполнена, и вкладки появились —
        // но пока человек не прошёл эти шаги, отвлекать их нечем
        position: 'fixed', inset: 0, zIndex: 750, overflowY: 'auto', background: 'var(--bg)',
        display: 'flex', flexDirection: 'column', padding: '24px 24px calc(24px + env(safe-area-inset-bottom, 0px))',
        // по кнопке — въезжает и уезжает, как остальные панели
        ...(onboarding ? null : {
          animation: closing ? 'panel-out .2s var(--ease-in) forwards' : 'panel-in .3s var(--ease-out)',
          pointerEvents: closing ? 'none' as const : undefined,
        }),
      }}
    >
      {step === 'plan' && (
        <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <Progress at={0} />
          <div className="display" style={{ fontSize: 24, fontWeight: 650 }}>{onboarding ? `${firstName}, теперь программа` : 'Новая программа'}</div>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            Два вопроса — остальное приложение сделает само.
          </div>
          {current && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, color: 'var(--text-dim)', marginTop: 12, lineHeight: 1.45 }}>
              <Icon name="warning" size={15} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 1 }} />
              <span>Новая программа заменит текущую «{current.title}».</span>
            </div>
          )}

          {offered && (
            <>
              <div style={{ marginTop: 18, padding: '14px 16px', borderRadius: 16, background: 'var(--surface)', boxShadow: 'var(--card-shadow)' }}>
                <div style={{ fontSize: 13, color: 'var(--text-mute)', fontWeight: 600 }}>Из книги «РОСТ» · {offered.chapter.toLowerCase()}</div>
                <div style={{ fontWeight: 650, fontSize: 17, marginTop: 4 }}>{offered.short}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3, lineHeight: 1.45 }}>
                  {offered.daysPerWeek} {offered.daysPerWeek >= 2 && offered.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю · {offered.weeks} недель · {offered.who}
                </div>
                <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.45 }}>
                  Упражнения, подходы и повторы — как в книге, веса посчитаю по анкете.
                </div>
                <Button full onClick={() => { haptics.selection(); setBook(offered); pickDays(offered.daysPerWeek); setStep('days'); }} style={{ marginTop: 12, minHeight: 48 }}>
                  Взять эту программу
                </Button>
              </div>
              <Label>Или составить свою</Label>
            </>
          )}

          {!editPlan ? (
            // подобранное — одной строкой, как дни и время на следующем шаге
            <div style={{ marginTop: 18, padding: '14px 16px', borderRadius: 16, background: 'var(--surface)', boxShadow: 'var(--card-shadow)' }}>
              <div style={{ fontWeight: 650, fontSize: 16 }}>
                {days} {days < 5 ? 'раза' : 'раз'} в неделю · {minutes} минут
              </div>
              <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3, lineHeight: 1.45 }}>
                {days <= 3 ? 'каждая тренировка — на всё тело' : days === 4 ? 'верх и низ тела по очереди' : 'каждая мышца — дважды в неделю'} · подобрано по анкете
              </div>
              <Button variant="surface" full onClick={() => { haptics.selection(); setEditPlan(true); }} style={{ marginTop: 12, minHeight: 44 }}>
                Изменить частоту и время
              </Button>
            </div>
          ) : (
          <>
          <Label>Сколько раз в неделю {bySex(client.sex, 'готов', 'готова')} тренироваться?</Label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {[2, 3, 4, 5, 6].map((n) => (
              <RowChoice key={n} active={days === n} onClick={() => pickDays(n)}
                title={`${n} ${n < 5 ? 'раза' : 'раз'} в неделю`} hint={n === advice ? `${DAY_LABEL[n]} · совет` : DAY_LABEL[n]!} />
            ))}
          </div>
          {draft.relapse && days > 3 && <Hint>Ты {bySex(client.sex, 'говорил', 'говорила')}, что раньше {bySex(client.sex, 'бросал', 'бросала')}. Начни с трёх — прибавить можно через месяц, когда войдёт в привычку.</Hint>}
          <Hint>
            {days <= 3 ? 'Каждая тренировка — на всё тело: так каждая мышца работает несколько раз в неделю.'
              : days === 4 ? 'Верх и низ тела по очереди — каждая мышца дважды в неделю.'
              : 'Много тренировок — хорошо, если есть время восстанавливаться. Начать можно и с трёх.'}
          </Hint>

          <Label>Сколько минут на тренировку?</Label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 6 }}>
            {DURATIONS.map((m) => (
              <BigChoice key={m} active={minutes === m} onClick={() => { haptics.selection(); setMinutes(m); }} title={String(m)} hint="мин" />
            ))}
          </div>
          <Hint>{MIN_LABEL[minutes]}: {minutes <= 45 ? 'меньше упражнений, только главное.' : minutes <= 75 ? 'база и пара упражнений на отстающие мышцы.' : 'больше упражнений и подходов на каждую мышцу.'}</Hint>
          {minutes >= 120 && <Hint>Длинная тренировка — больше упражнений и подходов. Следи за восстановлением: если к следующей тренировке не отдыхаешь, лучше короче.</Hint>}

          </>
          )}

          {/* большая форма — для тех, кто хочет сам выбрать срок, акценты и силовые */}
          {/* таблеткой, а не голым текстом: серый текст не читался как кнопка (владелец 13.10) */}
          <Button variant="surface" onClick={openFullForm} style={{ alignSelf: 'flex-start', marginTop: 16, minHeight: 44, padding: '0 16px', fontSize: 14 }}>
            Больше настроек
            <Icon name="chevron" size={13} strokeWidth={2.4} />
          </Button>

          <div style={{ flex: 1, minHeight: 24 }} />
          {/* прилипает к низу: на невысоком экране «Дальше» уходила за край (разбор 05.10) */}
          <div style={{ position: 'sticky', bottom: 0, margin: '0 -24px', padding: '12px 24px 0', background: 'var(--bg)' }}>
            {/* главная кнопка экрана одна: при программе из книги «Взять» — в её карточке */}
            <Button full variant={offered ? 'surface' : undefined} onClick={() => setStep('days')} style={{ minHeight: 52 }}>{offered ? 'Дальше — своя программа' : 'Дальше'}</Button>
            <button onClick={onDone} style={{ display: 'block', width: '100%', marginTop: 6, minHeight: 44, background: 'none', border: 0, color: 'var(--text-mute)', fontSize: 14, fontWeight: 600 }}>
              {onboarding ? 'Пропустить — составить позже' : 'Отмена'}
            </button>
          </div>
        </div>
      )}

      {step === 'days' && (
        <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <Progress at={1} />
          <div className="display" style={{ fontSize: 22, fontWeight: 650 }}>Когда удобно?</div>
          <div style={{ marginTop: 14 }}>
            <Segmented<'fixed' | 'floating'>
              value={floatingMode ? 'floating' : 'fixed'}
              onChange={(v) => { haptics.selection(); setFloatingMode(v === 'floating'); }}
              options={[{ value: 'fixed', label: 'По дням недели' }, { value: 'floating', label: 'Плавающий график' }]}
            />
          </div>
          {floatingMode ? (
            <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 14, lineHeight: 1.55 }}>
              Программа не привязана к дням недели: на главной всегда <b style={{ color: 'var(--text)' }}>следующая тренировка по порядку</b>. Пропустил день — ничего не сдвигается и не теряется, продолжишь с того же места.
            </div>
          ) : (
          <>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.5 }}>
            Поставлю тренировки в расписание, а утром в день тренировки бот напомнит, что сегодня по плану.
          </div>
          {!editSchedule ? (
            // подобранное — одной строкой; править — по кнопке
            <div style={{ marginTop: 14, padding: '14px 16px', borderRadius: 16, background: 'var(--surface)', boxShadow: 'var(--card-shadow)' }}>
              <div style={{ fontWeight: 650, fontSize: 16 }}>
                {WEEKDAYS.filter((d) => weekdays.includes(d.value)).map((d) => d.label).join(', ')} · {time}
              </div>
              <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3 }}>
                {/* «через день» — только когда дни и правда не подряд: Пн, Вт, Чт, Пт подписывались «через день»;
                    подряд программа сама разводит мышцы (splitForWeekdays) */}
                {firstLine}{book ? (hasBackToBack(weekdays) ? '' : ' · через день, чтобы мышцы успевали восстановиться') : ` · ${hasBackToBack(weekdays) ? 'в соседние дни — разные мышцы, каждая успевает восстановиться' : 'через день, чтобы мышцы успевали восстановиться'}`}
              </div>
              <Button variant="surface" full onClick={() => { haptics.selection(); setEditSchedule(true); }} style={{ marginTop: 12, minHeight: 44 }}>
                Изменить дни и время
              </Button>
            </div>
          ) : (
          <>
          <Label right={<span style={{ color: weekdays.length === days ? 'var(--text)' : 'var(--partial)' }}>{weekdays.length} из {days}</span>}>Дни</Label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gap: 4 }}>
            {WEEKDAYS.map((d) => {
              const on = weekdays.includes(d.value);
              return (
                <button
                  key={d.value}
                  onClick={() => toggleWeekday(d.value)}
                  aria-pressed={on}
                  style={{
                    minHeight: 46, padding: 0, borderRadius: 12, fontSize: 14, fontWeight: 600,
                    border: '1px solid', borderColor: on ? 'transparent' : 'var(--line)',
                    background: on ? 'var(--volt)' : 'var(--surface)', color: on ? 'var(--volt-ink)' : 'var(--text-dim)',
                  }}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
          <Hint>Лучше через день — мышцам нужно время на восстановление.</Hint>

          <Label>Время</Label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {TIMES.map((t) => <Chip key={t} label={t} active={time === t} onClick={() => pickTime(t)} />)}
          </div>

          <Label>Начинаем</Label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {starts.map((o) => <Chip key={o.value} label={o.label} active={start === o.value} onClick={() => pickStart(o.value)} />)}
          </div>
          </>
          )}
          </>
          )}

          <div style={{ flex: 1, minHeight: 24 }} />
          <div style={{ position: 'sticky', bottom: 0, margin: '0 -24px', padding: '12px 24px 0', background: 'var(--bg)', display: 'flex', gap: 10 }}>
            <Button variant="surface" onClick={() => { if (book) { setBook(null); pickDays(advice); } setStep('plan'); }} style={{ minWidth: 100 }}>Назад</Button>
            <Button full disabled={!floatingMode && weekdays.length !== days} onClick={() => void build(!floatingMode)} style={{ minHeight: 52 }}>
              {!book && <Icon name="sparkles" size={16} />}
              {book ? 'Поставить программу' : 'Составить программу'}
            </Button>
          </div>
        </div>
      )}

      {step === 'thinking' && <Thinking days={days} />}

      {step === 'error' && (
        <div style={{ margin: 'auto 0', textAlign: 'center' }}>
          <div style={{ color: 'var(--partial)', display: 'grid', placeItems: 'center' }}><Icon name="warning" size={32} /></div>
          <div style={{ fontSize: 14, lineHeight: 1.5, color: 'var(--text-dim)', margin: '12px 0 20px' }}>{error}</div>
          {limitHit && <div style={{ marginBottom: 12, textAlign: 'left' }}><UpgradeNudge kind="program" /></div>}
          <Button full onClick={() => setStep('days')}>Попробовать ещё раз</Button>
          <button onClick={onDone} style={{ marginTop: 10, minHeight: 44, background: 'none', border: 0, color: 'var(--text-mute)', fontSize: 14, fontWeight: 600 }}>
            {onboarding ? 'На главную' : 'Закрыть'}
          </button>
        </div>
      )}

      {step === 'ready' && program && <Ready program={program} clientId={client.id} onSwapped={() => void api.getProgram(client.id).then(setProgram).catch(() => {})} onStart={() => void startFirst()} onHome={onDone} laterLabel={laterLabel} doneLabel={doneLabel} />}
    </div>
  );
}

/** Короткое составление по кнопке — оверлей «newProgram» поверх любого экрана. */
export function NewProgramOverlay() {
  const close = useOverlay((s) => s.close);
  const { me } = useMyClient();
  // своя карточка есть у занимающегося сам и у клиента тренера (составляет себе, пока тренер не назначил)
  if (!me) return null;
  return <FirstProgramScreen client={me} onDone={close} />;
}

function Ready({ program, clientId, onSwapped, onStart, onHome, laterLabel, doneLabel }: {
  program: ClientProgram; clientId: string; onSwapped: () => void; onStart: () => void; onHome: () => void; laterLabel: string; doneLabel: string;
}) {
  // не понравилось упражнение — меняется прямо здесь, до первой тренировки
  const [swap, setSwap] = useState<SwapTarget | null>(null);
  const next = program.upcoming?.[0] ?? null;
  const booked = todaysProgramSession(program);
  const firstDay = next ? program.weeks.find((w) => w.week === next.week)?.days[next.day - 1] : program.weeks[0]?.days[0];
  const today = !program.schedule || booked != null;
  const when = next ? `${SHORT[new Date(next.scheduledAt).getDay()]}, ${new Date(next.scheduledAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })} в ${hhmm(next.scheduledAt)}` : null;
  // пик первого входа празднуется, как «Итог» тренировки: зелёное «сделано» и конфетти
  // (разбор глазами клиента 08.10.2026 — была чёрная плитка, как в любом мастере настройки)
  useEffect(() => { haptics.success(); rain(90); }, []);
  // у части упражнений нет анимации — тогда всем номера по порядку, а не серые заглушки-гантели
  const allThumbs = !!firstDay && firstDay.exercises.slice(0, 6).every((ex) => hasTechniqueArt(ex.mediaId, ex.exerciseId));
  return (
    <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ display: 'grid', placeItems: 'center', marginTop: 8 }}>
        <span style={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--plate-green)', color: '#fff', boxShadow: '0 0 0 6px var(--tint-green)', animation: 'check-pop .5s var(--ease-quick) both' }}>
          <Icon name="check" size={32} strokeWidth={2.6} />
        </span>
      </div>
      <div className="display" style={{ fontSize: 24, fontWeight: 650, textAlign: 'center', marginTop: 16 }}>Программа готова</div>
      <div style={{ fontSize: 14, color: 'var(--text-mute)', textAlign: 'center', marginTop: 6 }}>
        {program.title} · {program.weeks.length} недель
      </div>
      {/* простыми словами, а не методикой тренера (волна, изоляция, запас повторов) */}
      <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5, marginTop: 14, textAlign: 'center' }}>{plainProgramSummary(program)}</div>

      {firstDay && (
        <Card style={{ marginTop: 18 }}>
          <div style={{ fontWeight: 650, fontSize: 16 }}>{firstDay.title}</div>
          <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 2 }}>
            {today ? 'Первая тренировка — хоть сейчас' : `Первая тренировка — ${when}`}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {firstDay.exercises.slice(0, 6).map((ex, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {allThumbs
                  ? <TechniqueThumb mediaId={ex.mediaId ?? null} exerciseId={ex.exerciseId} size={36} radius={9} />
                  : <span className="mono" aria-hidden style={{ width: 36, height: 36, flexShrink: 0, borderRadius: 9, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)', fontSize: 14, fontWeight: 650 }}>{i + 1}</span>}
                <span style={{ overflowWrap: 'break-word', flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600 }}>{ex.name}</span>
                {/* вес первой тренировки — то, что обещал первый экран анкеты («стартовые веса — не наугад») */}
                <span className="mono" style={{ fontSize: 13, color: 'var(--text-dim)', flexShrink: 0, textAlign: 'right' }}>
                  {ex.sets}×{repsLabel(ex)}
                  {ex.weightKg ? <><br /><b style={{ color: 'var(--text)', fontWeight: 600 }}>{String(ex.weightKg).replace('.', ',')} кг</b></> : null}
                </span>
                <button
                  onClick={() => setSwap({ exerciseId: ex.exerciseId, name: ex.name, week: next?.week ?? 1, day: next?.day ?? 1 })}
                  aria-label={`Заменить «${ex.name}»`}
                  // видимый квадрат 30 px внутри цели 44 px (DESIGN.md, Icon button): строка не растёт
                  style={{ width: 44, height: 44, margin: '-7px -7px -7px 0', flexShrink: 0, border: 0, background: 'none', display: 'grid', placeItems: 'center' }}
                >
                  <span style={{ width: 30, height: 30, borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center' }}>
                    <Icon name="refresh" size={13} />
                  </span>
                </button>
              </div>
            ))}
          </div>
          {/* словами, а не символом «↻»: глифы иконками и подписями не служат */}
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 10 }}>Не подходит упражнение — нажми на стрелки справа от него, предложу замену.</div>
        </Card>
      )}
      <SwapExerciseSheet clientId={clientId} target={swap} onClose={() => { setSwap(null); onSwapped(); }} />

      <div style={{ flex: 1, minHeight: 24 }} />
      {today ? (
        <>
          <Button full onClick={onStart} style={{ minHeight: 52 }}>
            <Icon name="play" size={16} strokeWidth={2.4} />
            Начать первую тренировку
          </Button>
          <button onClick={onHome} style={{ marginTop: 10, minHeight: 44, background: 'none', border: 0, color: 'var(--text-mute)', fontSize: 14, fontWeight: 600 }}>
            {laterLabel}
          </button>
        </>
      ) : (
        <>
          <Button full onClick={onHome} style={{ minHeight: 52 }}>{doneLabel}</Button>
          {/* на пике мотивации не отсылать «ждать до пятницы»: первую можно сделать сразу */}
          <Button variant="surface" full onClick={onStart} style={{ minHeight: 48, marginTop: 8 }}>Сделать первую сегодня</Button>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
            Утром в день тренировки бот напомнит, что сегодня по плану. Всё можно поменять во вкладке «План».
          </div>
        </>
      )}
    </div>
  );
}

function Thinking({ days }: { days: number }) {
  const steps = [
    'Подбираю упражнения под цель и место',
    `Раскладываю ${days} ${days < 5 ? 'тренировки' : 'тренировок'} в неделю`,
    'Считаю объём на каждую мышцу',
    'Рассчитываю стартовые веса',
  ];
  const [done, setDone] = useState(0);
  // проценты, как у Symmetry: быстро до 60, дальше медленнее — до 95, пока ждём ответ
  const [pct, setPct] = useState(0);
  // ИИ иногда отвечает долго (до 40 с, потом программу соберут правила) — после 20 с
  // говорим честно, что ждём, а не «обычно 10–20 секунд» под застывшими 95 %
  const [long, setLong] = useState(false);
  useEffect(() => {
    const l = setTimeout(() => setLong(true), 20_000);
    return () => clearTimeout(l);
  }, []);
  useEffect(() => {
    const t = setInterval(() => setDone((d) => Math.min(steps.length - 1, d + 1)), 1400);
    const p = setInterval(() => setPct((x) => Math.min(95, x + (x < 60 ? 3 : x < 85 ? 1 : 0.3))), 120);
    return () => { clearInterval(t); clearInterval(p); };
  }, [steps.length]);
  return (
    <div style={{ margin: 'auto 0', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {/* проценты меняются каждые 120 мс — диктору их не читаем; он слышит текущий шаг (ниже) */}
      <div className="display" aria-hidden style={{ fontWeight: 600, fontSize: 52, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{Math.round(pct)}%</div>
      <div className="display" style={{ fontWeight: 650, fontSize: 18, marginTop: 14 }}>Составляю программу…</div>
      <div style={{ alignSelf: 'stretch', height: 6, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden', marginTop: 16 }}>
        <i style={{ display: 'block', height: '100%', background: 'var(--text)', transformOrigin: 'left', transform: `scaleX(${pct / 100})`, transition: 'transform .12s linear' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 20, alignSelf: 'stretch' }}>
        {steps.map((s, i) => {
          const state = i < done ? 'done' : i === done ? 'now' : 'next';
          return (
            <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, opacity: state === 'next' ? 0.45 : 1, transition: 'opacity .3s ease' }}>
              <span
                style={{
                  width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: state === 'done' ? 'var(--text)' : 'var(--surface-2)', color: 'var(--bg)',
                  border: state === 'now' ? '2px solid var(--text)' : '1px solid var(--line)',
                }}
              >
                {state === 'done' && <Icon name="check" size={12} strokeWidth={3} />}
              </span>
              <span aria-live={state === 'now' ? 'polite' : undefined} style={{ fontSize: 14, fontWeight: state === 'now' ? 700 : 500, color: state === 'next' ? 'var(--text-mute)' : 'var(--text)' }}>{s}</span>
            </div>
          );
        })}
      </div>
      <div aria-live="polite" style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 20, textAlign: 'center' }}>
        {long ? 'Ещё немного — не больше 20 секунд' : 'Обычно это занимает 10–20 секунд'}
      </div>
    </div>
  );
}

function Progress({ at }: { at: number }) {
  return (
    <div style={{ display: 'flex', gap: 6, marginBottom: 24 }}>
      {[0, 1].map((i) => (
        <div key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= at ? 'var(--text)' : 'var(--line)', transition: 'background .2s' }} />
      ))}
    </div>
  );
}

function Label({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, fontSize: 14, fontWeight: 650, margin: '22px 0 10px' }}>
      <span>{children}</span>
      {right && <span style={{ fontSize: 13, fontWeight: 600 }}>{right}</span>}
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.5, marginTop: 8 }}>{children}</div>;
}

/** Строка выбора, как у Symmetry: «3 раза в неделю · Стабильно»; выбранная — светлая. */
function RowChoice({ active, onClick, title, hint }: { active: boolean; onClick: () => void; title: string; hint: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      style={{
        // выбранная строка — обводкой тушью и мягкой подложкой, как остальной выбор в анкете
        // (Ink Mark Rule); была залита чёрным — «выбрано» выглядело четырьмя способами
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 54, padding: '0 16px', borderRadius: 16, border: 0,
        background: active ? 'var(--surface-2)' : 'var(--surface)', color: 'var(--text)',
        boxShadow: active ? 'inset 0 0 0 2px var(--text)' : undefined,
        transition: 'background .15s ease, box-shadow .15s ease',
      }}
    >
      <b style={{ fontSize: 16 }}>{title}</b>
      <span style={{ fontSize: 14, color: active ? 'var(--text-dim)' : 'var(--text-mute)' }}>{hint}</span>
    </button>
  );
}

function BigChoice({ active, onClick, title, hint }: { active: boolean; onClick: () => void; title: string; hint?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      style={{
        minHeight: 64, padding: '8px 0', borderRadius: 14, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
        border: active ? '1.5px solid var(--text)' : '1px solid var(--line)',
        background: active ? 'var(--volt-soft)' : 'var(--surface)',
        color: 'var(--text)',
        transition: 'background .15s ease, border-color .15s ease',
      }}
    >
      <span className="display" style={{ fontSize: 22, fontWeight: 650, lineHeight: 1 }}>{title}</span>
      <span style={{ fontSize: 'var(--t-xs)', fontWeight: 600, color: active ? 'var(--text-dim)' : 'var(--text-mute)', minHeight: 13 }}>{hint ?? ''}</span>
    </button>
  );
}
