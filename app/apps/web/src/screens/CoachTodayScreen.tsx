import heroCoachClient from '../assets/hero/coach-client.webp';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { attentionRows, birthdayInfo, type AttentionAct, type AttentionRow } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Button, Card, EmptyState, LoadError, Skeleton } from '../components/ui.js';
import { useTodaySessions, NextSessionHero, UrgentLine, NoSessionsCard, RestSessions, CoachWeekCard, StaleWorkoutBanner, localToday } from '../components/CoachDay.js';
import { HomeHead } from '../components/ChalkHome.js';
import { photoUrl } from '../lib/media.js';
import { haptics } from '../platform/telegram.js';
import { sessionRoute } from '../lib/startSession.js';
import { useTransitionNav } from '../lib/transitions.js';
import { errorText } from '../lib/errors.js';
import { CoachFeed } from '../components/CoachFeed.js';
import { BotMoveCard } from '../components/BotMoveCard.js';
import { CoachFirstSteps } from '../components/FirstSteps.js';
import { HomeScreenHint, InstallAppHint } from '../components/HomeScreenRow.js';
import { AttentionList } from '../components/AttentionList.js';
import { reportSummary } from '../components/WeeklyReport.js';
import { whatsNewDot } from '../components/WhatsNew.js';

/** «Доброе утро» по часам телефона — приветствие, как у клиента, а не сухое «Сегодня». */
function greeting(): string {
  const h = new Date().getHours();
  return h >= 5 && h < 12 ? 'Доброе утро' : h >= 12 && h < 17 ? 'Добрый день' : h >= 17 && h < 23 ? 'Добрый вечер' : 'Доброй ночи';
}

/**
 * «Сегодня» — первая вкладка тренера (выбор владельца, сентябрь 2026): день одним
 * экраном. Кто и во сколько тренируется, кто пришёл невыспавшимся, кто пропал и
 * кому пора продлить пакет — то, что раньше было разбросано по «Клиентам»,
 * «Моему бизнесу» и карточкам клиентов, и о чём тренер вспоминал уже в зале.
 *
 * Вид — как у клиента («Рома», сентябрь 2026): приветствие с аватаркой, кольца и
 * неделя одной карточкой, ближайшая тренировка большой цветной карточкой. Тренер и
 * клиент пользуются одним приложением — и оно должно выглядеть одним.
 *
 * Кому нужно внимание — одним списком «Нужно внимание» (выбор владельца, октябрь 2026):
 * раньше это были четыре раздела, и один клиент мог стоять в трёх.
 *
 * «Меньше кнопок» (владелец 04.10.2026: «слишком много кнопок — человек теряется», образец —
 * ONLYFITS): было восемь разделов подряд, стало пять — ближайшая тренировка, «Ещё сегодня»,
 * «Нужно внимание», «Сделали тренировку» и неделя. Отчёты за неделю, питание клиентов и
 * ближайшие дни рождения стали поводами в «Нужно внимание» — один список дел на день.
 *
 * Разбор экранов тренера (08.10.2026, владелец: «экраны тренера всё ещё слабоваты»): каркас —
 * тот же, что у главной клиента (.home-chalk): приветствие с аватаром, ближайшая тренировка —
 * та же карточка дня с блинами, сразу под ней «Неделя» в цветах блинов и три плитки
 * (раньше кольца и неделя тушью стояли в самом низу), дальше — списки.
 */
export function CoachTodayScreen() {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const session = useApp((s) => s.session);
  const { data: clients = [], isLoading, isError, error, refetch } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients('') });
  const { data: day } = useQuery({ queryKey: ['coach-day'], queryFn: () => api.getCoachDay(), enabled: clients.length > 0 });
  // «Новое в Setly» — в профиле; здесь только точка на аватарке
  const newsDot = whatsNewDot(clients.length > 0);
  const { data: a } = useQuery({ queryKey: ['coach-analytics'], queryFn: () => api.getCoachAnalytics(), enabled: clients.length > 0 });
  const { data: feel = [] } = useQuery({ queryKey: ['checkins-today'], queryFn: () => api.getTodayCheckIns(), enabled: clients.length > 0 });
  // питание клиентов за неделю — только тех, кто ведёт дневник; в «Нужно внимание» — только поводы
  const { data: food = [] } = useQuery({ queryKey: ['nutrition-analytics'], queryFn: () => api.getNutritionAnalytics(), enabled: clients.length > 0 });
  // отчёты за неделю без ответа — тоже поводом в «Нужно внимание» (была отдельная карточка)
  const { data: reports = [] } = useQuery({ queryKey: ['coach-weekly-reports'], queryFn: () => api.getCoachWeeklyReports(), staleTime: 60_000, enabled: clients.length > 0 });
  // сделанное в «Нужно внимание» за этот заход: на месте кнопки строки встаёт следующее дело
  const [done, setDone] = useState<Set<string>>(new Set());
  const markDone = (clientId: string, what: AttentionAct) => setDone((s) => new Set(s).add(`${clientId}:${what}`));

  const date = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  // самочувствие с жалобами, пропавшие, пакеты и программы на исходе — строка на клиента
  const today = localToday();
  // дни рождения сегодня — строкой в «Нужно внимание» с «Поздравить» (была отдельная карточка над лентой)
  const birthdays = clients.flatMap((c) => {
    const b = birthdayInfo(c.birthDate, today);
    return b && b.daysUntil === 0 ? [{ clientId: c.id, clientName: c.fullName, turns: b.turns }] : [];
  });
  // ближайшие — тихим поводом там же (были значками под лентой)
  const birthdaysSoon = clients.flatMap((c) => {
    const b = birthdayInfo(c.birthDate, today);
    return b && b.daysUntil > 0 ? [{ clientId: c.id, clientName: c.fullName, daysUntil: b.daysUntil }] : [];
  });
  const attention = attentionRows({
    feel, atRisk: a?.atRiskClients, expiring: a?.expiringPackages, ending: a?.endingPrograms, birthdays, birthdaysSoon, food,
    reports: reports.map((r) => ({ clientId: r.clientId, clientName: r.clientName ?? 'Клиент', reportId: r.id, summary: reportSummary(r.answers) })),
  });
  // срочное: жалоба (5), день рождения сегодня (4,5), пропал (4), отчёт ждёт ответа (3,5) —
  // первая такая строка, если её дело ещё не сделано
  const isUrgent = (r: AttentionRow) => (r.reasons[0]?.priority ?? 0) >= 3.5 && !(r.act && done.has(`${r.clientId}:${r.act}`));
  const urgent = attention.find(isUrgent) ?? null;
  const urgentMore = urgent ? attention.filter(isUrgent).length - 1 : 0;
  const congratulate = (c: { id: string; fullName: string }) => show('broadcast', {
    clientIds: [c.id],
    text: `${c.fullName.split(' ')[0]}, с днём рождения! 🎉 Здоровья, сил и новых рекордов — рад, что тренируемся вместе 💪`,
  });

  /** кнопка строки «Нужно внимание»: напомнить, поздравить, прочитать отчёт, продлить пакет или готовить следующую программу */
  function act(r: AttentionRow, what: AttentionAct) {
    if (what === 'nudge') { void nudge(r.clientId, r.clientName); return; }
    if (what === 'congratulate') { markDone(r.clientId, what); congratulate({ id: r.clientId, fullName: r.clientName }); return; }
    if (what === 'report') { haptics.selection(); show('weekly-review', { clientId: r.clientId, reportId: r.reportId }); return; }
    go(`/clients/${r.clientId}`);
    setTimeout(() => show(what, { clientId: r.clientId }), 60);
  }

  async function nudge(clientId: string, clientName: string) {
    try {
      const r = await api.nudgeClient(clientId);
      markDone(clientId, 'nudge');
      toast(r.sent ? `Напоминание отправлено: ${clientName.split(' ')[0]} ✓` : 'Клиент не подключил Telegram');
    } catch (e) {
      toast(e instanceof Error && e.message === 'NO_TELEGRAM' ? 'Клиент не подключил Telegram' : errorText(e));
    }
  }

  const name = session?.user.displayName ?? 'Тренер';
  const hello = (
    <HomeHead
      greet={greeting()}
      date={date}
      name={name}
      avatarSrc={session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null}
      newsDot={newsDot}
      onAvatar={() => { haptics.selection(); go('/profile', 'tab'); }}
    />
  );
  const today$ = useTodaySessions();
  const startSession = async (clientId: string, sessionId: string) => {
    const to = await sessionRoute(clientId, sessionId);
    if (to) go(to);
  };

  // сервер не ответил — это не «клиентов нет»: тренеру с базой нельзя показывать «начни с первого»
  if (isError && clients.length === 0) {
    return (
      <>
        <Header />
        <div className="screen home-chalk">
          {hello}
          <div className="hc-flow">
            <LoadError error={error} what="ваш день" onRetry={() => void refetch()} />
          </div>
        </div>
      </>
    );
  }
  if (!isLoading && clients.length === 0) {
    return (
      <>
        <Header />
        <div className="screen home-chalk">
          {hello}
          <div className="hc-flow">
            <EmptyState
              icon="users"
              photo={heroCoachClient}
              title="Здесь будет ваш день"
              description="Записи на сегодня, самочувствие клиентов, кто давно не был и кому пора продлить пакет. Начните с первого клиента."
            />
            <Button onClick={() => show('invite')} style={{ width: '100%', marginTop: 12 }}>
              <Icon name="plus" size={16} />
              Пригласить клиента
            </Button>
          </div>
        </div>
      </>
    );
  }

  const calm = !attention.length;

  return (
    <>
      <Header />
      <div className="screen home-chalk stagger-in">
        {hello}

        <div className="hc-flow">
          <BotMoveCard />
          {/* новый тренер: что дальше после первого клиента — до первой проведённой тренировки */}
          <CoachFirstSteps />
          <StaleWorkoutBanner />
        </div>

        {/* ближайшая тренировка — карточкой дня, как у клиента; записей нет — строкой «Записать» */}
        {today$.isLoading ? (
          <div className="hc-flow"><Skeleton height={236} radius={22} /></div>
        ) : today$.next ? (
          <NextSessionHero
            s={today$.next}
            now={today$.now}
            onStart={() => void startSession(today$.next!.clientId, today$.next!.id)}
            onOpen={() => go(`/clients/${today$.next!.clientId}`)}
          />
        ) : !today$.rest.length ? (
          <div className="hc-flow"><NoSessionsCard onPlan={() => go('/schedule?book=1', 'tab')} /></div>
        ) : null}

        {/* срочное — одной строкой сразу под тренировкой, до «Недели» (выбор владельца 09.10.2026) */}
        {urgent && (
          <div className="hc-flow">
            <UrgentLine
              name={urgent.clientName}
              text={urgent.reasons[0]!.text}
              tone={urgent.reasons[0]!.tone}
              more={urgentMore}
              onClick={() => (urgent.act === 'report' ? act(urgent, 'report') : go(`/clients/${urgent.clientId}`))}
            />
          </div>
        )}

        {/* день и неделя одним взглядом — сразу под карточкой (тап по дню — расписание, по плиткам — «Мой бизнес») */}
        {day && <CoachWeekCard day={day} onPick={(d) => go(`/schedule?d=${d}`, 'tab')} onStats={() => show('analytics')} />}

        <div className="hc-flow">
        <RestSessions sessions={today$.rest} titled={!!today$.next} onStart={(x) => void startSession(x.clientId, x.id)} />

        {/* кому нужно внимание — выше ленты: здесь то, что надо сделать сегодня */}
        <AttentionList
          rows={urgent ? attention.filter((r) => r !== urgent) : attention}
          done={done}
          onOpen={(clientId) => go(`/clients/${clientId}`)}
          onAct={act}
        />

        {/* что клиенты сделали за последние дни — «👏» одним касанием, тап — разбор и пара слов */}
        <CoachFeed />

        {calm && !isLoading && (
          <Card style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}>
            <span className="cp-icon" aria-hidden><Icon name="check" size={18} /></span>
            <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
              Спокойный день: все ходят, пакеты в порядке, жалоб на самочувствие нет.
            </div>
          </Card>
        )}

        {/* иконка на экран телефона — с первым клиентом: тренер открывает приложение по много раз в день */}
        <HomeScreenHint formal style={{ marginTop: 14 }} />
        <InstallAppHint formal style={{ marginTop: 14 }} />
        </div>
      </div>
    </>
  );
}
