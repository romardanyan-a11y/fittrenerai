import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Client, TrainFormat } from '@fit/shared';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/index.js';
import {
  readinessLabel, averageReadiness, pluralRu, periodDaysLeft,
} from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import type { MuscleReadiness } from '@fit/shared';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { useWorkout } from '../store/workout.js';
import { fmtDateShort } from '../lib/dates.js';
import { RecoverySlider, projectAll } from '../components/BodyRecovery.js';
import { errorText } from '../lib/errors.js';
import { TrendChart } from '../components/TrendChart.js';
import { Header } from '../components/Header.js';
import { Icon, type IconName } from '../components/Icon.js';
import { TodayAdvice } from '../components/TodayAdvice.js';
import { haptics } from '../platform/telegram.js';
import { Card, Button, Pill, Segmented, SectionTitle, ListCard, ListRow, Sheet, Skeleton } from '../components/ui.js';
import { MuscleMap, ReadinessLegend, readinessColor } from '../components/MuscleMap.js';
import { ClientConnectCard } from '../components/ClientConnect.js';
import { useTransitionNav, vtName } from '../lib/transitions.js';
import { DayHero } from '../components/Momentum.js';
import { AnketaRows, bodyLine, hasAnketaAnswers } from '../components/AnketaCard.js';
import { upcomingProgramDay } from '../lib/program.js';
import { sessionRoute } from '../lib/startSession.js';
import { TRAIN_FORMAT_INFO, TRAIN_FORMAT_ORDER } from '../lib/trainFormat.js';
import { PauseSheet, PAUSE_INFO, pauseUntil } from '../components/Pause.js';
import { reportSummary } from '../components/WeeklyReport.js';
import { ChatThread } from '../components/ChatThread.js';
import { MissedSessionCard } from '../components/MissedSession.js';
import { JournalExport } from '../components/JournalExport.js';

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
  // переписка с клиентом и личные заметки о нём (вкладка «Чат» с 06.10.2026, по «Роме» владельца)
  { value: 'notes', label: 'Чат', icon: 'chat' },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

export function ClientProfileScreen() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const theme = useApp((s) => s.theme);
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const show = useOverlay((s) => s.show);
  // ползунок времени на карте тела: часов вперёд (как в «Роме» владельца, 06.10.2026)
  const [previewHours, setPreviewHours] = useState(0);
  const [gridOpen, setGridOpen] = useState(false);
  // новое от клиента в переписке — точкой на вкладке «Чат»
  const { data: chatInfo } = useQuery({ queryKey: ['chat-unread'], queryFn: () => api.getChatUnread(), refetchInterval: 60_000 });
  const chatUnread = chatInfo?.byClient[id] ?? 0;
  const [otherOpen, setOtherOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [anketaOpen, setAnketaOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  // «Формат», «Пауза», «Анкета» — настройки, нужны редко: свёрнуты в «Ещё о клиенте»
  const [moreOpen, setMoreOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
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
  const { data: program, isSuccess: programLoaded } = useQuery({ queryKey: ['program', id], queryFn: () => api.getProgram(id) });
  // выполнение плана за 4 недели — главное, что тренер хочет знать о клиенте на расстоянии
  const { data: momentum } = useQuery({ queryKey: ['momentum', id], queryFn: () => api.getMomentum(id) });
  const adherence = adherenceOf(momentum);
  const { data: packages = [] } = useQuery({ queryKey: ['packages', id], queryFn: () => api.getPackages(id) });
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.getTemplates() });
  // тот же ключ, что и внутри CheckInStrip — react-query дедуплицирует запрос
  const { data: todayCheckin } = useQuery({ queryKey: ['checkin-today', id], queryFn: () => api.getTodayCheckIn(id) });
  // отчёт за неделю без ответа — строкой в «Сегодня»: с «Нужно внимание» сюда ведёт тап по строке клиента
  const { data: weeklyReports = [] } = useQuery({ queryKey: ['weekly-reports', id], queryFn: () => api.getWeeklyReports(id) });
  const pendingReport = weeklyReports.find((r) => !r.coachReply && Date.now() - new Date(r.createdAt).getTime() < 8 * 86_400_000) ?? null;
  // Нижняя «Начать тренировку» нужна, когда кнопки большой карточки не видно: на маленьком
  // экране (320×640) она ниже сгиба уже при входе — тренер оставался без кнопки старта.
  // Смотрим на саму кнопку, а не на карточку; пока программа грузится — полосу не показываем
  // (иначе она мелькала), а спрятанная полоса недоступна с клавиатуры (inert).
  const hasHero = programLoaded ? upcomingProgramDay(program) != null : null;
  const [heroEl, setHeroEl] = useState<HTMLDivElement | null>(null);
  const [startVisible, setStartVisible] = useState(true);
  useEffect(() => {
    if (hasHero === null) return;
    if (!hasHero) { setStartVisible(false); return; }
    const btn = heroEl?.querySelector('[data-hero-start]');
    if (!btn || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setStartVisible(!!e?.isIntersecting), { threshold: 0.6 });
    io.observe(btn);
    return () => io.disconnect();
  }, [heroEl, hasHero]);
  const [barEl, setBarEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => { if (barEl) barEl.inert = startVisible; }, [barEl, startVisible]);
  const activePkg = packages.find((p) => p.status === 'active');
  // абонемент на срок: «осталось N дней» вместо занятий; пакет занятий — как было
  const pkgDays = activePkg?.endsAt ? periodDaysLeft(`${activePkg.endsAt}T23:59:59`) - 1 : null;
  const pkgLeft = activePkg && pkgDays == null ? activePkg.totalSessions - activePkg.usedSessions : null;
  const pkgEnds = activePkg?.endsAt ? new Date(`${activePkg.endsAt}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : null;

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

  async function removeClient() {
    if (!client) return;
    const first = client.fullName.split(' ')[0] ?? client.fullName;
    const ok = await confirm({
      title: `Удалить ${first} из клиентов?`,
      message: `${first} пропадёт из вашего списка и расписания, место на тарифе освободится. История тренировок останется у вас; если клиент в Setly, бот скажет, что можно заниматься самому. Вернуть — пригласить снова по ссылке.`,
      confirmLabel: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.removeClient(id);
      haptics.success();
      toast(`${first} — больше не ваш клиент`);
      await qc.invalidateQueries({ queryKey: ['clients'] });
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      nav('/clients', { replace: true });
    } catch (e) {
      toast(errorText(e, 'Не получилось удалить'));
    }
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
  const previewReadiness: MuscleReadiness[] = projectAll(readiness, previewHours);

  const feelsBad = todayCheckin != null
    && (todayCheckin.soreness <= 2 || todayCheckin.sleepQuality <= 2 || todayCheckin.energy <= 2);
  const aiHint = fatigued?.score != null && fatigued.score < 50
    ? `${muscleName(fatigued.muscle)} ещё утомлена (${fatigued.score}). Предлагаю акцент на восстановившиеся группы и лёгкий объём на утомлённые.`
    : feelsBad
    ? 'По нагрузке всё восстановлено, но по самочувствию сегодня клиенту не очень — стоит спросить и не форсировать объём.'
    : 'Большинство групп восстановлено — можно планировать полноценную тренировку.';
  const body = bodyLine(client);
  // одна строка фактов в шапке — без кнопок: что видно о клиенте с расстояния
  const facts = [
    adherence ? `${adherence.done} из ${adherence.plan} ${adherence.plan % 10 === 1 && adherence.plan % 100 !== 11 ? 'тренировки' : 'тренировок'} за 4 нед.` : null,
    body || null,
    client.pause ? `на паузе: ${PAUSE_INFO[client.pause.reason].short} ${pauseUntil(client.pause.until)}` : null,
  ].filter((f): f is string => !!f);
  const nameWords = client.fullName.trim().split(/\s+/);
  const nameTail = nameWords.pop() ?? '';
  const nameHead = nameWords.join(' ');

  // «Сегодня» — что важно знать перед тренировкой: только факты. Действия — ниже, строками
  // «Ведение клиента». Разбор Impeccable (01.10): в шапке статусы были вперемешку с кнопками.
  const lowFeel = todayCheckin != null && Math.min(todayCheckin.sleepQuality, todayCheckin.soreness, todayCheckin.energy) <= 2;
  const status: Array<{ icon: IconName; text: string; warn?: boolean; tone?: 'blue' | 'red' | 'yellow'; onClick?: () => void }> = [
    // отчёт ждёт ответа — первым: это действие тренера, а не справка (под «Ещё N» его не видно)
    ...(pendingReport ? [{
      icon: 'note' as IconName,
      text: `Отчёт за неделю ждёт ответа: ${reportSummary(pendingReport.answers)}`,
      onClick: () => show('weekly-review', { clientId: id, reportId: pendingReport.id }),
    }] : []),
    ...(todayCheckin ? [{
      icon: 'sleep' as IconName,
      tone: 'blue' as const,
      text: `Самочувствие: сон ${todayCheckin.sleepQuality}, мышцы ${todayCheckin.soreness}, энергия ${todayCheckin.energy} из 5${lowFeel ? ' — веса на старте будут легче' : ''}`,
      warn: lowFeel,
    }] : []),
    ...constraints.map((c) => ({ icon: 'warning' as IconName, text: c.description, warn: true })),
    ...(fatigued?.score != null && fatigued.score < 50 ? [{
      icon: 'muscle' as IconName,
      tone: 'red' as const,
      text: `${muscleName(fatigued.muscle)} ещё восстанавливается — готовность ${fatigued.score}`,
      onClick: () => selectTab('progress'),
    }] : []),
    ...(activePkg && pkgLeft != null && pkgLeft <= 2 ? [{
      icon: 'ticket' as IconName,
      text: pkgLeft <= 0 ? 'Пакет закончился — предложите продление' : `В пакете осталось ${pkgLeft} из ${activePkg.totalSessions} — предложите продление`,
      warn: true,
      onClick: () => show('package', { clientId: id }),
    }] : []),
    ...(activePkg && pkgDays != null && pkgDays <= 5 ? [{
      icon: 'ticket' as IconName,
      text: pkgDays < 0 ? 'Абонемент закончился — предложите продление' : pkgDays === 0 ? 'Сегодня последний день абонемента — предложите продление' : `Абонемент до ${pkgEnds} — осталось ${pluralRu(pkgDays, 'день', 'дня', 'дней')}, предложите продление`,
      warn: true,
      onClick: () => show('package', { clientId: id }),
    }] : []),
  ];

  const overview = (
    <>
      {/* заведён вручную и ещё не в Setly — ссылка на эту же карточку (без дубля) */}
      <ClientConnectCard clientId={id} name={client.fullName} />
      {/* тренер видит и пропуски клиента: отметить, пропустить или перенести за него */}
      <MissedSessionCard clientId={id} program={program} />

      {/* Главное действие — как «Тренировка дня» у клиента: следующая тренировка по его
          программе с весами, одна кнопка. Нет программы — совет, что тренировать сегодня. */}
      {next ? (
        <div ref={setHeroEl} style={{ marginTop: 4 }}>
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
              : 'Это следующая тренировка программы: дни у клиента не закреплены.'}
          />
          {/* любой другой день программы — неделя и день на выбор (владелец 09.10.2026) */}
          <button type="button" className="cp-other-day" onClick={() => setOtherOpen(true)}>
            <Icon name="blocks" size={16} />
            Начать другую тренировку из программы
            <Icon name="chevron" size={15} />
          </button>
        </div>
      ) : null}

      {/* что тренировать сегодня: по восстановлению и недобору объёма за неделю.
          Это и есть вход в ИИ-генератор; карточка ниже — запасной вариант, когда совета нет. */}
      {!next && <div style={{ marginTop: 4 }}>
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

      {/* что знать перед тренировкой — под карточкой занятия, а не над ней (свежий разбор
          08.10.2026: наверху стояли 4 тревоги тушью). Два первых повода, остальные — по касанию */}
      {status.length > 0 && (
        <>
          <SectionTitle>Перед тренировкой</SectionTitle>
          <ListCard>
            {(statusOpen ? status : status.slice(0, 2)).map((r, i) => (
              <ListRow key={i} first={i === 0} onClick={r.onClick}>
                <span className="cp-icon" data-warn={r.warn && !r.tone ? '' : undefined} data-tone={r.tone}><Icon name={r.icon} size={17} /></span>
                <span style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 1.4 }}>{r.text}</span>
                {r.onClick && <Icon name="chevron" size={16} color="var(--text-mute)" />}
              </ListRow>
            ))}
            {!statusOpen && status.length > 2 && (
              <ListRow onClick={() => setStatusOpen(true)}>
                <span className="cp-icon"><Icon name="more" size={17} /></span>
                <span style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 1.4, color: 'var(--text-dim)' }}>
                  Ещё {status.length - 2}
                </span>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
            )}
          </ListCard>
        </>
      )}

      {/* ведение клиента: каждая строка — что сейчас и куда нажать, чтобы поменять */}
      <SectionTitle>Ведение клиента</SectionTitle>
      <ListCard>
        <ManageRow
          first
          icon="blocks"
          title="Программа"
          value={program ? `${program.title} · ${program.weeks.length} нед.` : 'не выбрана — выберите, и она появится у клиента'}
          onClick={() => show('program', { clientId: id })}
        />
        <ManageRow
          icon="ticket"
          title={pkgDays != null ? 'Абонемент' : 'Пакет занятий'}
          value={!activePkg ? 'не продан' : pkgDays != null ? `до ${pkgEnds} · осталось ${pluralRu(Math.max(0, pkgDays), 'день', 'дня', 'дней')}` : `осталось ${pkgLeft} из ${activePkg.totalSessions}`}
          warn={(pkgLeft != null && pkgLeft <= 2) || (pkgDays != null && pkgDays <= 5)}
          onClick={() => show('package', { clientId: id })}
        />
        <ManageRow
          icon="calendar"
          title="Расписание"
          value={next?.session ? `следующая запись — ${fmtSession(next.session.scheduledAt)}` : 'записать на тренировку'}
          onClick={() => show('schedule', { clientId: id })}
        />
        {/* настройки, которые нужны редко, — за одной строкой (разбор экранов тренера 08.10.2026:
            в «Обзоре» было 13 целей). Клиент на паузе — пауза видна и без раскрытия */}
        {moreOpen ? (
          <>
            <ManageRow
              icon={format ? TRAIN_FORMAT_INFO[format].icon : 'pin'}
              title="Формат занятий"
              value={format ? TRAIN_FORMAT_INFO[format].label : 'не указан'}
              onClick={() => setFormatOpen(true)}
            />
            <ManageRow
              icon="sleep"
              title="Пауза"
              value={client.pause ? `${PAUSE_INFO[client.pause.reason].short} ${pauseUntil(client.pause.until)}` : 'не на паузе'}
              onClick={() => setPauseOpen(true)}
            />
            <ManageRow
              icon="doc"
              title="Анкета"
              value={hasAnketaAnswers(client) ? 'заполнена' : 'не заполнена'}
              onClick={() => setAnketaOpen(true)}
            />
            {/* убрать клиента у себя (владелец 08.10.2026): карточка в архив, история остаётся */}
            <ManageRow
              icon="trash"
              title="Удалить клиента"
              value="отвязать от себя — история тренировок останется у вас"
              warn
              onClick={() => void removeClient()}
            />
          </>
        ) : (
          <ManageRow
            icon="more"
            title="Ещё о клиенте"
            value={[
              format ? TRAIN_FORMAT_INFO[format].label.toLowerCase() : null,
              client.pause ? `пауза ${pauseUntil(client.pause.until)}` : null,
              hasAnketaAnswers(client) ? 'анкета заполнена' : 'анкета не заполнена',
            ].filter(Boolean).join(' · ')}
            onClick={() => { haptics.selection(); setMoreOpen(true); }}
          />
        )}
      </ListCard>

      {/* назначено клиенту: он выполняет сам, тренеру таймер не нужен */}
      {assigned.length > 0 && (
        <>
          <SectionTitle>Назначено клиенту</SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {assigned.map((a) => (
              <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                <span className="cp-icon"><Icon name="play" size={16} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{a.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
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
                    style={{ minHeight: 44, padding: '0 14px', fontSize: 13, flexShrink: 0 }}
                  >
                    Добить
                  </Button>
                ) : (
                  <Pill color="var(--text-dim)" bg="var(--surface-2)">онлайн</Pill>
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
            {/* сделанная тренировка — зелёной плашкой с галочкой, как «История тренировок» у клиента */}
            <span className="plan-history-mark cp-done-mark" aria-hidden><Icon name="check" size={16} strokeWidth={2.6} /></span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{w.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                {w.setsCount} подходов · {String(w.tonnage).replace('.', ',')} т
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
      {/* весь журнал клиента файлом Excel — тренеру в чат с ботом */}
      {recent.length > 0 && <JournalExport clientId={id} standalone />}
    </>
  );

  // Восстановление и его динамика — во вкладке «Прогресс»: на «Обзоре» они занимали больше
  // экрана, чем всё решение о тренировке, и второе число готовности спорило с шапкой.
  const recovery = (
    <>
      <Card>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>Восстановление</div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
            {/* словами, без «модели усталости»: откуда цифры и как клиент восстанавливается */}
            {recoveryMult > 1.05 ? 'по нагрузке последних тренировок · восстанавливается медленнее обычного'
              : recoveryMult < 0.95 ? 'по нагрузке последних тренировок · восстанавливается быстрее обычного'
              : 'по нагрузке последних тренировок'}
          </div>
        </div>

        {/* ползунок времени — «покрутить» карту тела вперёд, не трогая реальные данные; вместо
            кнопок «Сегодня / Завтра / Через 2 дня» и надписей «через 1 день» (владелец 06.10.2026) */}
        <div style={{ marginBottom: 12 }}>
          <RecoverySlider hours={previewHours} onChange={setPreviewHours} />
        </div>

        {/* карта тела — сразу, а цифры по мышцам (и через сколько готова) — по строке ниже: был
            переключатель «Анатомия / Сетка зон», третий уровень переключателей на вкладке */}
        <div style={{ marginTop: 2 }}>
          <MuscleMap readiness={previewReadiness} sex={client.sex} theme={theme} />
        </div>
        <ReadinessLegend theme={theme} />
        <button
          onClick={() => setGridOpen((v) => !v)}
          aria-expanded={gridOpen}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minHeight: 44, marginTop: 8, border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 700 }}
        >
          {gridOpen ? 'Скрыть цифры' : 'Цифрами по мышцам'}
          <span style={{ display: 'grid', transform: gridOpen ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }}><Icon name="chevron" size={14} strokeWidth={2.2} /></span>
        </button>
        {gridOpen && <div style={{ marginTop: 6 }}><ReadinessGrid readiness={previewReadiness} theme={theme} /></div>}
      </Card>

      {/* динамика готовности во времени — снимок после каждой тренировки */}
      {readinessHistory.length >= 2 && (
        <Card style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 16, marginBottom: 2 }}>
            <Icon name="chart" size={16} />
            Динамика восстановления
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 10, lineHeight: 1.4 }}>
            общая готовность сразу после тренировок — тяжёлая тренировка роняет её сильнее
          </div>
          <TrendChart
            points={readinessHistory.map((h) => ({ label: fmtDateShort(h.date), value: h.avg }))}
            unit=""
          />
        </Card>
      )}
    </>
  );
  return (
    <>
      <Header back />
      <div className="screen screen-sticky stagger-in">
        {/* Шапка — кто и как дела: цель и уровень, имя (карандаш правит данные), одна строка
            фактов и готовность числом тушью. Кнопок-чипов здесь больше нет: «Формат», «Пауза»
            и «Анкета» — строками в «Ведении клиента», где видно и что сейчас, и куда нажать. */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--s-3)', margin: '6px 0 0' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* overflowWrap — страховка: имя может оказаться длиннее любого расчёта
                («Константинопольская»), а сломанное слово читается, обрезанное нет. */}
            <h1 className="cp-name" style={{ viewTransitionName: vtName('name', id) }}>
              {nameHead && `${nameHead} `}
              {/* последнее слово и карандаш не разрываем — иначе карандаш уезжал на
                  отдельную строку; очень длинному слову разрешаем перенос (узкий экран) */}
              <span style={{ whiteSpace: nameTail.length <= 12 ? 'nowrap' : undefined }}>
                {nameTail}
                <button
                  className="cp-edit"
                  onClick={() => { haptics.selection(); show('edit', { clientId: id }); }}
                  aria-label="Изменить данные клиента"
                >
                  <span><Icon name="edit" size={15} /></span>
                </button>
              </span>
            </h1>
            {/* цель и уровень — под именем, а не подписью над ним (craft floor: над заголовком
                ничего мелкого) */}
            <p className="cp-caption">
              {[client.primaryGoal ?? 'цель не задана', levelRu(client.experienceLevel).toLowerCase()].join(' · ')}
            </p>
            {/* переносится только между фактами: «62 кг» не остаётся одно на строке */}
            {facts.length > 0 && (
              <p className="cp-facts">
                {facts.map((f, i) => (
                  <span key={i}>{i > 0 && ' · '}<span style={{ whiteSpace: 'nowrap' }}>{f}</span></span>
                ))}
              </p>
            )}
          </div>
          <div
            className="cp-ready"
            role="img"
            aria-label={avg != null ? `Готовность ${avg} из 100` : 'Готовность: пока нет данных'}
            style={{ viewTransitionName: vtName('ring', id) }}
          >
            <b key={avg ?? 'none'}>{avg ?? '—'}</b>
            {/* светофор — точкой у подписи (Quiet Status): само число тушью, охра на белом не читается */}
            <span>{avg != null && <i aria-hidden className="cp-ready-dot" style={{ background: readinessColor(avg, theme) }} />}готовность</span>
          </div>
        </div>

        {/* Разделы — вкладками. Было шесть плиток, открывавших панели поверх экрана
            (и «Фото» с «Замерами» отдельно от «Прогресса»): тренер терялся, а каждая
            панель грузилась заново. Теперь четыре раздела, прилипающих под шапкой. */}
        <div ref={setTabsTopEl} style={{ scrollMarginTop: headerH }} />
        <SectionTabs value={tab} onChange={selectTab} top={headerH} stuck={stuck} unread={chatUnread} />

        <div hidden={tab !== 'overview'}>{overview}</div>
        {visited.includes('progress') && (
          <div hidden={tab !== 'progress'}>
            {recovery}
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
              <ChatThread embedded clientId={id} viewer="coach" otherName={client?.fullName.split(' ')[0] ?? 'клиент'} />
              <SectionTitle>Заметки для себя</SectionTitle>
              <NotesPanel embedded privateOnly clientId={id} />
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
          {/* дни текущей недели программы — начать любой одним касанием (разбор 12.10.2026:
              раньше ссылка открывала весь редактор программы) */}
          {program && next && (() => {
            const week = program.weeks.find((w) => w.week === next.week) ?? program.weeks[0];
            if (!week) return null;
            return (
              <>
                <SectionTitle>Из программы · неделя {week.week}</SectionTitle>
                <ListCard style={{ background: 'var(--surface-2)' }}>
                  {week.days.map((d, i) => (
                    <MoreRow
                      key={`${week.week}-${i}`}
                      first={i === 0}
                      icon="play"
                      title={d.title}
                      hint={`${pluralRu(d.exercises.length, 'упражнение', 'упражнения', 'упражнений')}${i + 1 === next.dayNumber ? ' · следующая по плану' : ''}`}
                      onClick={() => fromSheet(() => setOtherOpen(false), () => { void sessionRoute(id).then((to) => { if (to) go(to === `/clients/${id}/workout` ? `${to}?pw=${week.week}&pd=${i + 1}` : to); }); })}
                    />
                  ))}
                  <MoreRow icon="blocks" title="Вся программа" hint="другая неделя, правка дней и весов" onClick={() => fromSheet(() => setOtherOpen(false), () => show('program', { clientId: id }))} />
                </ListCard>
                <SectionTitle>Не из программы</SectionTitle>
              </>
            );
          })()}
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

      {/* Начать тренировку — на «Обзоре»; в разделах она только мешала бы читать. Видна,
          когда кнопки большой карточки не видно (см. startVisible) */}
      {tab === 'overview' && (
        <div
          ref={setBarEl}
          aria-hidden={startVisible || undefined}
          style={{
            position: 'sticky', bottom: 0, padding: '10px 14px 14px', background: 'var(--bg)', boxShadow: '0 -1px 0 var(--line)', display: 'flex', gap: 8,
            transform: startVisible ? 'translateY(110%)' : 'none', opacity: startVisible ? 0 : 1,
            pointerEvents: startVisible ? 'none' : undefined, transition: 'transform .25s var(--ease-out), opacity .2s ease',
          }}
        >
          {/* словом, а не «⋯»: немое многоточие рядом с главной кнопкой не говорило, что за ним */}
          <Button
            variant="surface"
            aria-label="Другая тренировка"
            onClick={() => setOtherOpen(true)}
            style={{ minHeight: 52, padding: '0 16px', flexShrink: 0, fontSize: 14 }}
          >
            Другая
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
            {/* без программы кнопка открывает пустую тренировку — так и называется */}
            {next ? 'Начать тренировку' : 'Свободная тренировка'}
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
function SectionTabs({ value, onChange, top, stuck, unread = 0 }: { value: Tab; onChange: (t: Tab) => void; top: number; stuck: boolean; unread?: number }) {
  return (
    <div style={{ position: 'sticky', top, zIndex: 30, margin: '0 -14px', padding: '14px 14px 10px', background: 'var(--bg)' }}>
      <div
        role="tablist"
        aria-label="Разделы карточки клиента"
        style={{
          display: 'grid', gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))`, gap: 2, padding: 4,
          borderRadius: 18, background: 'var(--surface)', boxShadow: 'var(--card-shadow)',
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
                  // активная — как вкладка дока: лунка и красная подпись (активное состояние, One Plate);
                  // чёрная таблетка спорила с тёмной полосой тренировки прямо под ней
                  background: on ? 'var(--surface-2)' : 'transparent', color: on ? 'var(--volt-text)' : 'var(--text-mute)',
                  animation: on ? 'tab-pill-in .42s var(--ease-quick)' : undefined,
                }}
              >
                {/* поля по бокам — место точке: иконка остаётся по центру, точка не вылезает за край */}
                <span style={{ position: 'relative', display: 'grid', padding: '0 6px' }}>
                  <Icon name={t.icon} size={19} strokeWidth={on ? 2.1 : 1.8} />
                  {/* новое от клиента — точкой тоном «устал» (Quiet Status), как «Новое в Setly» */}
                  {t.value === 'notes' && unread > 0 && (
                    <span aria-label={`новых сообщений: ${unread}`} style={{ position: 'absolute', top: -3, right: 0, width: 10, height: 10, borderRadius: 999, background: 'var(--fatigued)', border: '2px solid var(--surface)' }} />
                  )}
                </span>
                <span style={{ overflowWrap: 'break-word', fontSize: 12, fontWeight: on ? 700 : 600, maxWidth: '100%' }}>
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

/** Строка «Ведения клиента»: что сейчас (под заголовком) и куда нажать, чтобы поменять. */
function ManageRow({ icon, title, value, onClick, first, warn }: {
  icon: IconName;
  title: string;
  value: string;
  onClick: () => void;
  first?: boolean;
  warn?: boolean;
}) {
  return (
    <ListRow first={first} onClick={onClick}>
      <span className="cp-icon" data-warn={warn ? '' : undefined}><Icon name={icon} size={18} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
        <div style={{ fontSize: 12.5, color: warn ? 'var(--fatigued)' : 'var(--text-mute)', overflowWrap: 'anywhere' }}>{value}</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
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
  return (
    // две колонки, где помещается «Восстановлена · в пятницу», на узком экране — одна: на 320 px
    // сетка 1fr 1fr вылезала за край
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
      {top.map((m) => {
        const r = bySlug.get(m.slug);
        const score = r?.score ?? null;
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
            }}
          >
            {/* точка тем же цветом, что мышца на карте (статус — точкой, не заливкой) */}
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: readinessColor(score, theme) }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ overflowWrap: 'break-word', fontSize: 12, fontWeight: 700 }}>{m.nameRu}</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.3 }}>
                {/* «через 1 день» убрано: время показывает ползунок над картой (владелец 06.10.2026) */}
                {score == null ? '—' : `${readinessLabel(score)} · ${score}%`}
              </div>
            </div>
            <span style={{ fontWeight: 800, fontSize: 15, fontVariantNumeric: 'tabular-nums', color: score != null && score < 50 ? 'var(--text-mute)' : 'var(--text)' }}>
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
          background: 'var(--surface)', color: 'var(--text-dim)',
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
  // те же слова, что в анкете: «Опытный», а не «Продвинутый»
  return l === 'beginner' ? 'Новичок' : l === 'advanced' ? 'Опытный' : l === 'intermediate' ? 'Средний' : '—';
}
