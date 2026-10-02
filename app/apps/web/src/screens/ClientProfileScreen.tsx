import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Client, TrainFormat } from '@fit/shared';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/index.js';
import {
  readinessColor, readinessTextColor, readinessStatus, readinessLabel, averageReadiness, daysUntilReadiness, projectReadiness,
} from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import type { MuscleReadiness, MuscleSlug } from '@fit/shared';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { useWorkout } from '../store/workout.js';
import { fmtRecoveryEta, fmtDateShort } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { TrendChart } from '../components/TrendChart.js';
import { Header } from '../components/Header.js';
import { Icon, type IconName } from '../components/Icon.js';
import { TodayAdvice } from '../components/TodayAdvice.js';
import { haptics } from '../platform/telegram.js';
import { Card, Button, Pill, Segmented, SectionTitle, ScrollRow, Ring, ListCard, ListRow, Sheet, Skeleton } from '../components/ui.js';
import { MuscleMap, ReadinessLegend } from '../components/MuscleMap.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { useTransitionNav, vtName } from '../lib/transitions.js';
import { DayHero } from '../components/Momentum.js';
import { AnketaRows, bodyLine, hasAnketaAnswers } from '../components/AnketaCard.js';
import { upcomingProgramDay } from '../lib/program.js';
import { sessionRoute } from '../lib/startSession.js';
import { TRAIN_FORMAT_INFO, TRAIN_FORMAT_ORDER } from '../lib/trainFormat.js';
import { PauseSheet, PAUSE_INFO, pauseUntil } from '../components/Pause.js';

// Разделы карточки — вкладками прямо в ней, а не отдельными панелями поверх:
// переключение мгновенное, открытый раздел не «пропадает», и кнопок меньше.
const loadProgress = () => import('./panels/ProgressPanel.js');
const loadNutrition = () => import('./panels/NutritionPanel.js');
const loadNotes = () => import('./panels/NotesPanel.js');
const ProgressPanel = lazy(() => loadProgress().then((m) => ({ default: m.ProgressPanel })));
const NutritionPanel = lazy(() => loadNutrition().then((m) => ({ default: m.NutritionPanel })));
const NotesPanel = lazy(() => loadNotes().then((m) => ({ default: m.NotesPanel })));

type Tab = 'overview' | 'progress' | 'nutrition' | 'notes';
const TABS: Array<{ value: Tab; label: string; icon: IconName }> = [
  { value: 'overview', label: 'Обзор', icon: 'user' },
  { value: 'progress', label: 'Прогресс', icon: 'chart' },
  { value: 'nutrition', label: 'Питание', icon: 'apple' },
  { value: 'notes', label: 'Заметки', icon: 'note' },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

export function ClientProfileScreen() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const theme = useApp((s) => s.theme);
  const toast = useApp((s) => s.toast);
  const show = useOverlay((s) => s.show);
  const [recoveryView, setRecoveryView] = useState<'anatomy' | 'grid'>('anatomy');
  const [previewDays, setPreviewDays] = useState(0);
  const [otherOpen, setOtherOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [anketaOpen, setAnketaOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  /** Пункт из шторки: шторка уезжает, потом открывается панель — не поверх неё. */
  const fromSheet = (closeSheet: () => void, action: () => void) => { closeSheet(); setTimeout(action, 180); };

  // Раздел — в адресе (?tab=…): вернулся с тренировки или из панели — открыт тот же
  const [params, setParams] = useSearchParams();
  const tab: Tab = isTab(params.get('tab')) ? (params.get('tab') as Tab) : 'overview';
  // открытые разделы остаются смонтированными: второй раз вкладка открывается мгновенно,
  // без скелетонов и прыжков
  const [visited, setVisited] = useState<Tab[]>([tab]);
  useEffect(() => { setVisited((v) => (v.includes(tab) ? v : [...v, tab])); }, [tab]);
  // код разделов подтягиваем заранее, пока тренер смотрит «Обзор»
  useEffect(() => {
    const t = window.setTimeout(() => { void loadProgress(); void loadNutrition(); void loadNotes(); }, 700);
    return () => window.clearTimeout(t);
  }, []);

  // вкладки прилипают под шапкой — высоту шапки берём живую (у iPhone сверху вырез)
  const [headerH, setHeaderH] = useState(64);
  useLayoutEffect(() => {
    const h = document.querySelector('.app-header');
    if (!h) return;
    const upd = () => setHeaderH(Math.round(h.getBoundingClientRect().height));
    upd();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(upd);
    ro.observe(h);
    return () => ro.disconnect();
  }, []);
  // метка над вкладками: по ней видно, прилипли ли они, и к ней прокручиваем при смене раздела
  const [tabsTopEl, setTabsTopEl] = useState<HTMLDivElement | null>(null);
  // вкладки прилипли под шапкой — тогда под ними мягкий край (содержимое уходит под них)
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!tabsTopEl || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([e]) => setStuck(!!e && !e.isIntersecting && e.boundingClientRect.top <= headerH + 1),
      { rootMargin: `-${headerH + 1}px 0px 0px 0px`, threshold: 0 },
    );
    io.observe(tabsTopEl);
    return () => io.disconnect();
  }, [tabsTopEl, headerH]);
  function selectTab(t: Tab) {
    setParams(t === 'overview' ? {} : { tab: t }, { replace: true });
    // уже пролистали ниже вкладок — новый раздел показываем с начала, а не с середины
    const anchor = tabsTopEl;
    if (anchor && anchor.getBoundingClientRect().top < headerH) {
      requestAnimationFrame(() => anchor.scrollIntoView({ block: 'start' }));
    }
  }

  const go = useTransitionNav();
  const qc = useQueryClient();
  // Пока карточка грузится, шапку рисуем по строке из списка клиентов: имя и
  // готовность там уже есть. Без этого переход из списка приземлялся на
  // «Загрузка профиля…», и кольцу с именем некуда было перелететь.
  const { data: client } = useQuery({
    queryKey: ['client', id],
    queryFn: () => api.getClient(id),
    placeholderData: () =>
      qc.getQueriesData<Client[]>({ queryKey: ['clients'] })
        .flatMap(([, list]) => list ?? [])
        .find((c) => c.id === id),
  });
  const { data: readiness = [], isSuccess: readinessLoaded } = useQuery({ queryKey: ['readiness', id], queryFn: () => api.getReadiness(id) });
  const { data: readinessHistory = [] } = useQuery({ queryKey: ['readiness-history', id], queryFn: () => api.getReadinessHistory(id) });
  const { data: constraints = [] } = useQuery({ queryKey: ['constraints', id], queryFn: () => api.getConstraints(id) });
  const { data: recent = [] } = useQuery({ queryKey: ['recent', id], queryFn: () => api.getRecentWorkouts(id) });
  const { data: assigned = [] } = useQuery({ queryKey: ['assigned', id], queryFn: () => api.getAssignedWorkouts(id) });
  const { data: program } = useQuery({ queryKey: ['program', id], queryFn: () => api.getProgram(id) });
  // выполнение плана за 4 недели — главное, что тренер хочет знать о клиенте на расстоянии
  const { data: momentum } = useQuery({ queryKey: ['momentum', id], queryFn: () => api.getMomentum(id) });
  const adherence = adherenceOf(momentum);
  const { data: packages = [] } = useQuery({ queryKey: ['packages', id], queryFn: () => api.getPackages(id) });
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.getTemplates() });
  // тот же ключ, что и внутри CheckInStrip — react-query дедуплицирует запрос
  const { data: todayCheckin } = useQuery({ queryKey: ['checkin-today', id], queryFn: () => api.getTodayCheckIn(id) });
  // нижняя «Начать тренировку» дублировала бы кнопку большой карточки программы —
  // показываем её, только когда карточка уехала за экран
  const [heroEl, setHeroEl] = useState<HTMLDivElement | null>(null);
  const [heroVisible, setHeroVisible] = useState(false);
  useEffect(() => {
    if (!heroEl || typeof IntersectionObserver === 'undefined') { setHeroVisible(false); return; }
    const io = new IntersectionObserver(([e]) => setHeroVisible(!!e?.isIntersecting), { threshold: 0.15 });
    io.observe(heroEl);
    return () => io.disconnect();
  }, [heroEl]);
  const activePkg = packages.find((p) => p.status === 'active');
  const pkgLeft = activePkg ? activePkg.totalSessions - activePkg.usedSessions : null;

  if (!client) {
    return (
      <>
        <Header back />
        <div className="screen" style={{ display: 'grid', placeItems: 'center', minHeight: '50vh', color: 'var(--text-mute)', fontSize: 13 }}>
          Загрузка профиля…
        </div>
      </>
    );
  }

  const next = upcomingProgramDay(program);
  async function startNext() {
    if (!next) return;
    const to = await sessionRoute(id, next.session?.id);
    if (!to) return;
    // без записи в расписании — день программы по номеру, веса подставит экран тренировки
    go(!next.session && to === `/clients/${id}/workout` ? `${to}?pw=${next.week}&pd=${next.dayNumber}` : to);
  }

  const format = client.anketa?.trainFormat ?? null;
  async function pickFormat(f: TrainFormat) {
    setFormatOpen(false);
    if (f === format) return;
    // отметка видна сразу; сервер догоняет
    qc.setQueryData<Client>(['client', id], (old) => (old ? { ...old, anketa: { ...(old.anketa ?? {}), trainFormat: f } } : old));
    try {
      await api.updateClient(id, { anketa: { trainFormat: f } });
      void qc.invalidateQueries({ queryKey: ['clients'] });
      haptics.success();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить формат'));
      void qc.invalidateQueries({ queryKey: ['client', id] });
    }
  }

  // до ответа по мышцам — средняя из списка, чтобы кольцо не мигало «—» → число
  const avg = readinessLoaded ? averageReadiness(readiness.map((r) => r.score)) : client.avgReadiness ?? null;
  const fatigued = [...readiness].filter((r) => r.score != null).sort((a, b) => (a.score! - b.score!))[0];
  // персональный множитель восстановления клиента (одинаков для всех мышц) — с бэка
  const recoveryMult = readiness[0]?.recoveryMultiplier ?? 1;

  // предпросмотр «как будет через N дней» — та же готовность, спроецированная decay вперёд без новой нагрузки
  const previewReadiness: MuscleReadiness[] = previewDays === 0 ? readiness : readiness.map((r) => {
    if (r.score == null) return r;
    const score = projectReadiness(r.muscle, r.score, previewDays, recoveryMult);
    return { ...r, score, status: readinessStatus(score) };
  });

  const feelsBad = todayCheckin != null
    && (todayCheckin.soreness <= 2 || todayCheckin.sleepQuality <= 2 || todayCheckin.energy <= 2);
  const aiHint = fatigued?.score != null && fatigued.score < 50
    ? `${muscleName(fatigued.muscle)} ещё утомлена (${fatigued.score}). Предлагаю акцент на восстановившиеся группы и лёгкий объём на утомлённые.`
    : feelsBad
    ? 'По нагрузке всё восстановлено, но по самочувствию сегодня клиенту не очень — стоит спросить и не форсировать объём.'
    : 'Большинство групп восстановлено — можно планировать полноценную тренировку.';
  const body = bodyLine(client);
  const nameWords = client.fullName.trim().split(/\s+/);
  const nameTail = nameWords.pop() ?? '';
  const nameHead = nameWords.join(' ');

  const overview = (
    <>
      {/* Главное действие — как «Тренировка дня» у клиента: следующая тренировка по его
          программе с весами, одна кнопка. Нет программы — совет, что тренировать сегодня. */}
      {next ? (
        <div ref={setHeroEl} style={{ marginBottom: 12 }}>
          <DayHero
            day={next.day}
            dayNumber={next.dayNumber}
            week={next.week}
            phase={next.phase}
            minutes={program?.meta?.minutesPerSession ?? null}
            readiness={null}
            onStart={() => void startNext()}
            onOpen={() => show('program', { clientId: id })}
            note={format === 'online'
              ? 'Онлайн: клиент сделает её сам у себя в приложении — результат придёт вам.'
              : next.session
              ? `По расписанию — ${fmtSession(next.session.scheduledAt)}.`
              : 'Следующая по порядку — график плавающий.'}
          />
        </div>
      ) : null}

      {/* что тренировать сегодня: по восстановлению и недобору объёма за неделю.
          Это и есть вход в ИИ-генератор; карточка ниже — запасной вариант, когда совета нет. */}
      {!next && <div style={{ marginBottom: 12 }}>
        <TodayAdvice
          clientId={id}
          onPick={(splitKey) => show('ai', { clientId: id, focusSplit: splitKey })}
          fallback={
            <Card>
              <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.5, marginBottom: 'var(--s-3)', color: 'var(--text-dim)' }}>{aiHint}</div>
              <Button variant="surface" full onClick={() => show('ai', { clientId: id })}>
                <Icon name="sparkles" size={16} />
                Сгенерировать тренировку
              </Button>
            </Card>
          }
        />
      </div>}

      {/* самочувствие сегодня — субъективный сигнал от клиента, отдельно от готовности по нагрузке */}
      <CheckInStrip clientId={id} />

      {/* ограничения — до всего остального: их нужно помнить, планируя тренировку */}
      {constraints.length > 0 && (
        <Card accent="var(--fatigued)" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
            <Icon name="warning" size={14} />
            Ограничения / травмы
          </div>
          {constraints.map((c) => (
            <div key={c.id} style={{ fontSize: 13, color: 'var(--text-dim)' }}>• {c.description}</div>
          ))}
        </Card>
      )}

      {/* программа и пакет — одной поверхностью, две строки */}
      <ListCard style={{ marginTop: 12 }}>
        <ListRow first onClick={() => show('program', { clientId: id })}>
          <RowIcon icon="calendar" tone={program ? 'accent' : 'plain'} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              {program ? program.title : 'Программа не выбрана'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
              {program
                ? `${program.weeks.length} нед. · клиент видит её у себя`
                : 'выберите программу — она появится у клиента'}
            </div>
          </div>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </ListRow>
        <ListRow onClick={() => show('package', { clientId: id })}>
          <RowIcon icon="ticket" tone={pkgLeft != null && pkgLeft <= 2 ? 'warn' : 'plain'} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              {activePkg ? `Пакет: осталось ${pkgLeft} из ${activePkg.totalSessions}` : 'Пакет не продан'}
            </div>
            <div style={{ fontSize: 12, color: pkgLeft != null && pkgLeft <= 2 ? 'var(--fatigued)' : 'var(--text-mute)' }}>
              {activePkg
                ? pkgLeft != null && pkgLeft <= 2 ? 'заканчивается — предложите продление' : `куплен ${activePkg.purchasedAt}`
                : 'продайте первый пакет занятий'}
            </div>
          </div>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </ListRow>
      </ListCard>

      {/* recovery card. Своего крупного числа готовности у неё нет: то же среднее уже
          стоит кольцом в шапке, а два одинаковых числа заставляли сверять, какое «настоящее». */}
      <Card style={{ marginTop: 12 }}>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Восстановление</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
            {previewDays === 0
              ? recoveryMult > 1.05 ? 'модель усталости · темп ниже среднего'
                : recoveryMult < 0.95 ? 'модель усталости · темп выше среднего'
                : 'модель усталости'
              : `прогноз через ${previewDays} дн — без новой нагрузки`}
          </div>
        </div>

        {/* слайдер времени — «покрутить» карту тела вперёд, не трогая реальные данные */}
        <ScrollRow gap={6} fadeTo="var(--surface)" style={{ marginBottom: 12 }}>
          {[0, 1, 2, 3, 5, 7].map((d) => (
            <button
              key={d}
              onClick={() => setPreviewDays(d)}
              style={{
                flexShrink: 0, minHeight: 30, padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                border: previewDays === d ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                background: previewDays === d ? 'var(--volt-soft)' : 'var(--surface-2)',
                color: previewDays === d ? 'var(--volt-text)' : 'var(--text-mute)',
              }}
            >
              {d === 0 ? 'Сегодня' : `+${d} дн`}
            </button>
          ))}
        </ScrollRow>

        <Segmented
          value={recoveryView}
          onChange={setRecoveryView}
          options={[
            { value: 'anatomy', label: 'Анатомия' },
            { value: 'grid', label: 'Сетка зон' },
          ]}
        />

        <div style={{ marginTop: 14 }}>
          {recoveryView === 'anatomy' ? (
            <MuscleMap readiness={previewReadiness} sex={client.sex} theme={theme} ink />
          ) : (
            <ReadinessGrid readiness={previewReadiness} theme={theme} />
          )}
        </div>
        <ReadinessLegend theme={theme} />
      </Card>

      {/* динамика готовности во времени — снимок после каждой тренировки */}
      {readinessHistory.length >= 2 && (
        <Card style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 14, marginBottom: 2 }}>
            <Icon name="chart" size={15} />
            Динамика восстановления
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 10 }}>
            общая готовность тела сразу после тренировок — интенсивная сессия проседает её сильнее
          </div>
          <TrendChart
            points={readinessHistory.map((h) => ({ label: fmtDateShort(h.date), value: h.avg }))}
            unit=""
          />
        </Card>
      )}

      {/* назначено клиенту: он выполняет сам, тренеру таймер не нужен */}
      {assigned.length > 0 && (
        <>
          <SectionTitle>Назначено клиенту</SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {assigned.map((a) => (
              <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                <span
                  style={{
                    width: 36, height: 36, borderRadius: 11, display: 'grid', placeItems: 'center',
                    background: 'var(--volt-soft)', color: 'var(--volt-text)', flexShrink: 0,
                  }}
                >
                  <Icon name="play" size={16} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{a.title}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                    {a.exercisesCount} упр. · {a.setsCount} подходов · {a.carryOver ? 'недоделанное с прошлой' : 'ждёт клиента'}
                  </div>
                </div>
                {a.carryOver ? (
                  // «Добить» — продолжить с тренером: те же подходы, что не успели
                  <Button
                    variant="surface"
                    onClick={async () => {
                      try {
                        const w = await api.startAssignedWorkout(a.id);
                        useWorkout.getState().setWorkout(w);
                        void qc.invalidateQueries({ queryKey: ['assigned', id] });
                        go(`/clients/${id}/workout`);
                      } catch (e) {
                        toast(errorText(e, 'Не удалось начать'));
                      }
                    }}
                    style={{ minHeight: 36, padding: '0 12px', fontSize: 12.5, flexShrink: 0 }}
                  >
                    Добить
                  </Button>
                ) : (
                  <Pill color="var(--volt-text)" bg="var(--volt-soft)">онлайн</Pill>
                )}
              </Card>
            ))}
          </div>
        </>
      )}

      {/* recent workouts */}
      <SectionTitle>Последние тренировки</SectionTitle>
      <ListCard>
        {recent.map((w, i) => (
          <ListRow key={w.id} first={i === 0} onClick={() => show('past', { workout: w, clientId: id })}>
            <TechniqueThumb mediaId={null} size={42} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{w.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                {w.setsCount} подходов · {w.tonnage} т
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{w.daysAgo} дн</div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        ))}
        {recent.length === 0 && (
          <ListRow first>
            <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>Пока нет тренировок.</span>
          </ListRow>
        )}
      </ListCard>
    </>
  );

  return (
    <>
      <Header back />
      <div className="screen screen-sticky stagger-in">
        {/* Шапка как у клиента в «Я» («Рома»): подпись сверху, крупное имя, справа —
            готовность кольцом. Кольцо и имя перелетают сюда из списка клиентов.
            Анкета — здесь же, у имени: карандаш правит данные, чипы показывают главное. */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--s-3)', margin: '6px 0 0' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: '0 0 4px', fontSize: 13.5, color: 'var(--text-mute)', fontWeight: 500 }}>
              {[client.primaryGoal ?? 'цель не задана', levelRu(client.experienceLevel)].join(' · ')}
            </p>
            {/* карандаш — сразу за именем, в той же строке: «анкета рядом с именем» */}
            <h1
              className="display"
              /* overflowWrap — страховка: имя может оказаться длиннее любого расчёта
                 («Константинопольская»), а сломанное слово читается, обрезанное нет. */
              style={{ fontSize: 28, fontWeight: 700, margin: 0, lineHeight: 1.15, overflowWrap: 'anywhere', viewTransitionName: vtName('name', id), width: 'fit-content', maxWidth: '100%' }}
            >
              {nameHead && `${nameHead} `}
              {/* последнее слово и карандаш не разрываем — иначе карандаш уезжал на
                  отдельную строку; очень длинному слову разрешаем перенос (узкий экран) */}
              <span style={{ whiteSpace: nameTail.length <= 12 ? 'nowrap' : undefined }}>
                {nameTail}
                <button
                  onClick={() => { haptics.selection(); show('edit', { clientId: id }); }}
                  aria-label="Изменить данные клиента"
                  style={{
                    display: 'inline-grid', placeItems: 'center', verticalAlign: 'middle', position: 'relative', top: -3,
                    width: 34, height: 34, marginLeft: 8, borderRadius: 999,
                    background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text-dim)',
                  }}
                >
                  <Icon name="edit" size={15} />
                </button>
              </span>
            </h1>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              <HeaderChip
                icon={format ? TRAIN_FORMAT_INFO[format].icon : 'plus'}
                label={format ? TRAIN_FORMAT_INFO[format].label : 'Формат занятий'}
                ariaLabel="Формат занятий"
                dashed={!format}
                onClick={() => setFormatOpen(true)}
              />
              <HeaderChip icon="doc" label={hasAnketaAnswers(client) ? 'Анкета' : 'Анкета пуста'} ariaLabel="Анкета клиента" onClick={() => setAnketaOpen(true)} />
              {/* пауза: на паузе — «🤒 до 5 окт» (снять — тап), нет — пунктиром «Пауза» (поставить) */}
              <HeaderChip
                icon="sleep"
                label={client.pause ? `${PAUSE_INFO[client.pause.reason].emoji} ${PAUSE_INFO[client.pause.reason].short} ${pauseUntil(client.pause.until)}` : 'Пауза'}
                ariaLabel="Пауза в тренировках"
                dashed={!client.pause}
                onClick={() => setPauseOpen(true)}
              />
              {adherence && (
                <HeaderChip
                  icon="check"
                  dot={adherence.pct >= 80 ? 'var(--c-green)' : adherence.pct >= 50 ? 'var(--c-yellow)' : 'var(--c-red)'}
                  label={`${adherence.done} из ${adherence.plan} за 4 нед.`}
                  ariaLabel={`Выполнение плана: ${adherence.done} из ${adherence.plan} ${adherence.plan % 10 === 1 && adherence.plan % 100 !== 11 ? 'тренировки' : 'тренировок'} за 4 недели`}
                  onClick={() => selectTab('progress')}
                />
              )}
              {body && (
                <span style={{ display: 'inline-flex', alignItems: 'center', minHeight: 32, padding: '0 4px', fontSize: 12.5, fontWeight: 600, color: 'var(--text-mute)' }}>
                  {body}
                </span>
              )}
            </div>
          </div>
          <Ring
            value={avg ?? 0}
            size={64}
            stroke={6}
            color={readinessColor(avg, theme)}
            track="var(--surface-2)"
            style={{ viewTransitionName: vtName('ring', id), flexShrink: 0 }}
          >
            <div style={{ textAlign: 'center' }}>
              <div
                key={avg ?? 'none'}
                className="num"
                style={{ fontSize: 'var(--t-xl)', fontWeight: 800, color: readinessTextColor(avg, theme), animation: 'count-pop .3s ease' }}
              >
                {avg ?? '—'}
              </div>
              <div style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: -2 }}>готов.</div>
            </div>
          </Ring>
        </div>

        {/* Разделы — вкладками. Было шесть плиток, открывавших панели поверх экрана
            (и «Фото» с «Замерами» отдельно от «Прогресса»): тренер терялся, а каждая
            панель грузилась заново. Теперь четыре раздела, прилипающих под шапкой. */}
        <div ref={setTabsTopEl} style={{ scrollMarginTop: headerH }} />
        <SectionTabs value={tab} onChange={selectTab} top={headerH} stuck={stuck} />

        <div hidden={tab !== 'overview'}>{overview}</div>
        {visited.includes('progress') && (
          <div hidden={tab !== 'progress'}>
            <Suspense fallback={<TabSkeleton />}>
              <ProgressPanel embedded clientId={id} />
            </Suspense>
            <ListCard style={{ marginTop: 16 }}>
              <MoreRow first icon="doc" title="Отчёт о прогрессе" hint="карточка для клиента: сила, тело, посещения" onClick={() => show('progressReport', { clientId: id })} />
            </ListCard>
          </div>
        )}
        {visited.includes('nutrition') && (
          <div hidden={tab !== 'nutrition'}>
            <Suspense fallback={<TabSkeleton />}>
              <NutritionPanel embedded clientId={id} />
            </Suspense>
          </div>
        )}
        {visited.includes('notes') && (
          <div hidden={tab !== 'notes'}>
            <Suspense fallback={<TabSkeleton />}>
              <NotesPanel embedded clientId={id} />
            </Suspense>
          </div>
        )}

        <Sheet local open={formatOpen} onClose={() => setFormatOpen(false)} title="Формат занятий">
          <div style={{ fontSize: 13, color: 'var(--text-mute)', margin: '-2px 0 12px', lineHeight: 1.4 }}>
            Как вы работаете с клиентом — отметка видна в карточке и в списке клиентов.
          </div>
          <ListCard style={{ background: 'var(--surface-2)' }}>
            {TRAIN_FORMAT_ORDER.map((f, i) => {
              const on = f === format;
              const info = TRAIN_FORMAT_INFO[f];
              return (
                <ListRow key={f} first={i === 0} onClick={() => void pickFormat(f)}>
                  <span
                    style={{
                      width: 38, height: 38, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center',
                      background: on ? 'var(--text)' : 'var(--surface)', color: on ? 'var(--bg)' : 'var(--text-dim)',
                      transition: 'background .2s ease, color .2s ease',
                    }}
                  >
                    <Icon name={info.icon} size={18} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{info.label}</div>
                    <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.35 }}>{info.hint}</div>
                  </div>
                  {on && <Icon name="check" size={18} color="var(--text)" strokeWidth={2.4} />}
                </ListRow>
              );
            })}
          </ListCard>
        </Sheet>

        <Sheet local open={anketaOpen} onClose={() => setAnketaOpen(false)} title="Анкета клиента">
          <AnketaRows client={client} />
          <Button
            variant="surface"
            full
            style={{ marginTop: 16 }}
            onClick={() => fromSheet(() => setAnketaOpen(false), () => show('edit', { clientId: id }))}
          >
            <Icon name="edit" size={15} />
            Изменить данные
          </Button>
        </Sheet>

        <PauseSheet open={pauseOpen} onClose={() => setPauseOpen(false)} clientId={id} pause={client.pause} forClient={false} />

        <Sheet local open={otherOpen} onClose={() => setOtherOpen(false)} title="Другая тренировка">
          <ListCard style={{ background: 'var(--surface-2)' }}>
            <MoreRow first icon="sparkles" title="Сгенерировать ИИ" hint="под восстановление мышц и цель" onClick={() => fromSheet(() => setOtherOpen(false), () => show('ai', { clientId: id }))} />
            <MoreRow icon="blocks" title="Собрать свою" hint="упражнения вручную — начать или отправить клиенту" onClick={() => fromSheet(() => setOtherOpen(false), () => { useBuilder.getState().start({ clientId: id }); show('builder'); })} />
            {next && (
              <MoreRow icon="play" title="Пустая тренировка" hint="упражнения добавите по ходу" onClick={() => fromSheet(() => setOtherOpen(false), () => go(`/clients/${id}/workout`))} />
            )}
          </ListCard>
          {templates.length > 0 && (
            <>
              <SectionTitle>Из шаблона</SectionTitle>
              <ListCard style={{ background: 'var(--surface-2)' }}>
                {templates.map((t, i) => (
                  <MoreRow key={t.id} first={i === 0} icon="doc" title={t.title} hint="начать по шаблону" onClick={() => fromSheet(() => setOtherOpen(false), () => nav(`/clients/${id}/workout?tpl=${t.id}`))} />
                ))}
              </ListCard>
            </>
          )}
        </Sheet>
      </div>

      {/* Начать тренировку — на «Обзоре»; в разделах она только мешала бы читать */}
      {tab === 'overview' && (
        <div
          style={{
            position: 'sticky', bottom: 0, padding: 14, background: 'linear-gradient(to top, var(--bg) 70%, transparent)', display: 'flex', gap: 8,
            transform: heroVisible ? 'translateY(110%)' : 'none', opacity: heroVisible ? 0 : 1,
            pointerEvents: heroVisible ? 'none' : undefined, transition: 'transform .25s var(--ease-out), opacity .2s ease',
          }}
        >
          <Button
            variant="surface"
            aria-label="Другая тренировка"
            onClick={() => setOtherOpen(true)}
            style={{ minHeight: 52, width: 50, padding: 0, flexShrink: 0 }}
          >
            <Icon name="more" size={20} />
          </Button>
          <Button
            variant="surface"
            aria-label="Расписание клиента"
            onClick={() => show('schedule', { clientId: id })}
            style={{ minHeight: 52, width: 50, padding: 0, flexShrink: 0 }}
          >
            <Icon name="calendar" size={20} />
          </Button>
          <Button
            full
            className="cta-tight"
            style={{ minHeight: 52, fontSize: 15, gap: 7, padding: '0 10px' }}
            // есть программа — та же тренировка, что в большой карточке наверху: две
            // одинаковые кнопки, делающие разное (программа / пустая), путали
            onClick={() => (next ? void startNext() : go(`/clients/${id}/workout`))}
          >
            <Icon name="play" size={15} strokeWidth={2.2} />
            Начать тренировку
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * Переключатель разделов карточки клиента. Активный раздел — «таблетка» цвета текста,
 * как в нижнем меню: один и тот же знак «вы здесь». Подложка — у самой кнопки (а не
 * отдельной ездящей плашкой), чтобы подпись всегда лежала на своём фоне.
 */
function SectionTabs({ value, onChange, top, stuck }: { value: Tab; onChange: (t: Tab) => void; top: number; stuck: boolean }) {
  return (
    <div style={{ position: 'sticky', top, zIndex: 30, margin: '0 -14px', padding: '14px 14px 10px', background: 'var(--bg)' }}>
      <div
        role="tablist"
        aria-label="Разделы карточки клиента"
        style={{
          display: 'grid', gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))`, gap: 2, padding: 4,
          borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--card-shadow)',
        }}
      >
        {TABS.map((t) => {
          const on = t.value === value;
          return (
            <button
              key={t.value}
              role="tab"
              aria-selected={on}
              onClick={() => { if (!on) { haptics.selection(); onChange(t.value); } }}
              style={{ minWidth: 0, padding: 0, borderRadius: 14, background: 'transparent' }}
            >
              <span
                key={on ? 'on' : 'off'}
                style={{
                  minHeight: 54, padding: '6px 2px', borderRadius: 14, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center', gap: 4,
                  background: on ? 'var(--text)' : 'transparent', color: on ? 'var(--bg)' : 'var(--text-mute)',
                  animation: on ? 'tab-pill-in .42s var(--ease-quick)' : undefined,
                }}
              >
                <Icon name={t.icon} size={19} strokeWidth={on ? 2.1 : 1.8} />
                <span style={{ fontSize: 11.5, fontWeight: on ? 800 : 650, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.label}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {/* мягкий край: содержимое растворяется, уходя под прилипшие вкладки
          (пока они на своём месте, край закрывал бы верх первого блока) */}
      <div aria-hidden style={{ position: 'absolute', left: 0, right: 0, top: '100%', height: 12, background: 'linear-gradient(to bottom, var(--bg), transparent)', pointerEvents: 'none', opacity: stuck ? 1 : 0, transition: 'opacity .2s ease' }} />
    </div>
  );
}

/** Чип в шапке карточки: формат занятий, анкета. Пустое значение — пунктиром, как приглашение отметить. */
/**
 * Сколько тренировок из плана за последние 4 недели: план — дней в неделю по программе
 * (без программы — цель 3), факт — из календаря постоянства. Новичок без единой
 * тренировки — не показываем (0 из 12 у того, кто пришёл вчера, — неправда).
 */
function adherenceOf(m: { week: { goal: number }; history?: Array<{ date: string; count: number }> } | undefined) {
  if (!m?.history?.length) return null;
  const d = new Date(Date.now() - 27 * 86_400_000);
  const since = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const done = m.history.filter((h) => h.date >= since).reduce((n, h) => n + h.count, 0);
  const plan = Math.max(1, m.week.goal) * 4;
  return { done, plan, pct: Math.round(Math.min(1, done / plan) * 100) };
}

function HeaderChip({ icon, label, ariaLabel, dashed, dot, onClick }: { icon: IconName; label: string; ariaLabel: string; dashed?: boolean; dot?: string; onClick: () => void }) {
  return (
    <button
      onClick={() => { haptics.selection(); onClick(); }}
      aria-label={ariaLabel}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32, padding: '0 12px 0 10px', borderRadius: 999,
        border: dashed ? '1px dashed var(--line)' : '1px solid var(--line)', background: dashed ? 'transparent' : 'var(--surface)',
        color: dashed ? 'var(--text-mute)' : 'var(--text-dim)', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap',
      }}
    >
      {dot ? <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: dot, marginRight: 1 }} /> : <Icon name={icon} size={14} />}
      {label}
    </button>
  );
}

/** Значок строки в списке «программа / пакет». */
function RowIcon({ icon, tone }: { icon: IconName; tone: 'accent' | 'warn' | 'plain' }) {
  return (
    <span
      style={{
        width: 36, height: 36, borderRadius: 11, display: 'grid', placeItems: 'center', flexShrink: 0,
        background: 'var(--surface-2)', color: tone === 'accent' ? 'var(--volt-text)' : tone === 'warn' ? 'var(--fatigued)' : 'var(--text-dim)',
      }}
    >
      <Icon name={icon} size={18} />
    </span>
  );
}

function TabSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
      <Skeleton height={44} radius={12} />
      <Skeleton height={160} radius={16} />
      <Skeleton height={110} radius={16} />
    </div>
  );
}

function ReadinessGrid({ readiness, theme }: { readiness: MuscleReadiness[]; theme: 'dark' | 'light' }) {
  // top muscle groups (exclude sub-groups for a clean grid)
  const top = MUSCLE_GROUPS.filter((m) => m.parentSlug == null);
  const bySlug = new Map(readiness.map((r) => [r.muscle, r]));
  const mult = readiness[0]?.recoveryMultiplier ?? 1;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
      {top.map((m) => {
        const r = bySlug.get(m.slug);
        const score = r?.score ?? null;
        const eta = score != null ? daysUntilReadiness(m.slug, score, 75, mult) : null;
        return (
          <div
            key={m.slug}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 10,
              background: 'var(--surface-2)',
              border: '1px solid var(--line)',
            }}
          >
            <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: readinessColor(score, theme) }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.nameRu}</div>
              <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>
                {score == null ? '—' : eta != null && eta > 0 ? `${readinessLabel(score)} · ${fmtRecoveryEta(eta)}` : readinessLabel(score)}
              </div>
            </div>
            <span className="mono" style={{ fontWeight: 700, fontSize: 14, color: readinessTextColor(score, theme) }}>
              {score ?? '—'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MoreRow({ icon, title, hint, onClick, first }: { icon: IconName; title: string; hint: string; onClick: () => void; first?: boolean }) {
  return (
    <ListRow first={first} onClick={onClick}>
      <span
        style={{
          width: 34, height: 34, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center',
          background: 'var(--surface)', color: 'var(--volt-text)',
        }}
      >
        <Icon name={icon} size={18} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{title}</div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>{hint}</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}

function muscleName(slug: string): string {
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}
/** «сегодня в 18:00» / «чт, 2 окт, 18:00» — когда следующая запись по программе. */
function fmtSession(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `сегодня в ${time}`;
  return `${d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

function levelRu(l: string | null): string {
  return l === 'beginner' ? 'Новичок' : l === 'advanced' ? 'Продвинутый' : l === 'intermediate' ? 'Средний' : '—';
}

/** Компактная лента: то, что клиент сегодня отметил о своём самочувствии (сон/боль/энергия). */
function CheckInStrip({ clientId }: { clientId: string }) {
  const { data } = useQuery({ queryKey: ['checkin-today', clientId], queryFn: () => api.getTodayCheckIn(clientId) });
  if (!data) return null;
  const rows: { label: string; value: number }[] = [
    { label: 'сон', value: data.sleepQuality },
    { label: 'мышцы', value: data.soreness },
    { label: 'энергия', value: data.energy },
  ];
  const low = rows.filter((r) => r.value <= 2);
  return (
    // на узком экране пометка уходит на вторую строку, а не за край
    <Card style={{ marginTop: 12, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px 10px' }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-mute)', flexShrink: 0 }}>Сегодня:</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', flex: '1 1 auto', minWidth: 0 }}>
        {rows.map((r) => (
          <span
            key={r.label}
            style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4, fontSize: 12, color: r.value <= 2 ? 'var(--fatigued)' : 'var(--text-dim)' }}
          >
            {r.label}
            <b className="mono" style={{ fontWeight: 800 }}>{r.value}</b>
          </span>
        ))}
      </div>
      {/* плохой день сам снижает веса на старте тренировки (day-adjust) — тренер видит это заранее */}
      {low.length > 0 && <Pill color="var(--fatigued)" bg="var(--surface-2)">веса будут легче</Pill>}
    </Card>
  );
}
