import { useWorkoutSync } from './lib/workoutSync.js';
import { useEffect, useState, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useAnalytics } from './lib/analytics.js';
import { loadFlags, useFlags } from './lib/flags.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SELF_TENANT, type Session } from '@fit/shared';
import { restoreQueryCache, persistQueryCache, cacheOwner } from './lib/queryPersist.js';
import { useApp, useIsSelf } from './store/app.js';
import { Tour, useTour, tourSeen, CLIENT_TOUR, COACH_TOUR } from './components/Tour.js';
import { useWorkout } from './store/workout.js';
import { api } from './api/index.js';
import { closeMiniApp, isTelegram, onTelegramActive } from './platform/telegram.js';
import { Toasts } from './components/Toasts.js';
import { Skeleton } from './components/ui.js';
import { ConfirmDialog } from './components/ConfirmDialog.js';
import { PromptDialog } from './components/PromptDialog.js';
import { OverlayHost } from './screens/OverlayHost.js';
import { ClientsScreen } from './screens/ClientsScreen.js';
import { TabBar } from './components/TabBar.js';
import { SideNav } from './components/SideNav.js';
import { useDesktop } from './lib/desktop.js';
import { ClientHomeScreen } from './screens/ClientHomeScreen.js';
import { takePlanLink } from './lib/planLink.js';
import { RoleChoiceScreen } from './screens/RoleChoiceScreen.js';
import { needsOnboarding } from './lib/onboarding.js';
import { useDeepLink } from './lib/deepLink.js';
import { ConsentGate } from './components/HealthConsent.js';
import { useOverlay } from './store/ui.js';
import { otherOrigin, switchPath } from './lib/paths.js';
import { APP_NAME } from '@fit/shared';

/**
 * Экраны, на которые попадают не сразу, грузятся отдельными файлами по требованию.
 *
 * Смысл не в скорости ради скорости: пока код приложения не доехал ЦЕЛИКОМ, у
 * пользователя не открывается ничего. Чем меньше нужно скачать для первого экрана,
 * тем выше шанс, что на плохой связи приложение вообще запустится.
 *
 * Первые экраны (список клиентов у тренера, свой экран у клиента) оставлены в
 * основном файле — иначе после входа был бы второй заход в сеть и ещё одна пауза.
 */
const GroupWorkoutScreen = lazy(() => import('./screens/GroupWorkoutScreen.js').then((m) => ({ default: m.GroupWorkoutScreen })));
const PlanStartScreen = lazy(() => import('./screens/PlanStartScreen.js').then((m) => ({ default: m.PlanStartScreen })));
const SchedulePanel = lazy(() => import('./screens/panels/SchedulePanel.js').then((m) => ({ default: m.SchedulePanel })));
const ExerciseDbPanel = lazy(() => import('./screens/panels/ExerciseDbPanel.js').then((m) => ({ default: m.ExerciseDbPanel })));
const ClientProfileScreen = lazy(() => import('./screens/ClientProfileScreen.js').then((m) => ({ default: m.ClientProfileScreen })));
const WorkoutScreen = lazy(() => import('./screens/WorkoutScreen.js').then((m) => ({ default: m.WorkoutScreen })));
const ProfileScreen = lazy(() => import('./screens/ProfileScreen.js').then((m) => ({ default: m.ProfileScreen })));
const MyProgramScreen = lazy(() => import('./screens/MyProgramScreen.js').then((m) => ({ default: m.MyProgramScreen })));
const MyProfileScreen = lazy(() => import('./screens/MyProfileScreen.js').then((m) => ({ default: m.MyProfileScreen })));
const MyProgressScreen = lazy(() => import('./screens/MyProgressScreen.js').then((m) => ({ default: m.MyProgressScreen })));
const MyNutritionScreen = lazy(() => import('./screens/MyNutritionScreen.js').then((m) => ({ default: m.MyNutritionScreen })));
const WebLoginScreen = lazy(() => import('./screens/WebLoginScreen.js').then((m) => ({ default: m.WebLoginScreen })));
const AdminScreen = lazy(() => import('./screens/AdminScreen.js').then((m) => ({ default: m.AdminScreen })));
const ClientsSplit = lazy(() => import('./screens/ClientsSplit.js').then((m) => ({ default: m.ClientsSplit })));
const CoachTodayScreen = lazy(() => import('./screens/CoachTodayScreen.js').then((m) => ({ default: m.CoachTodayScreen })));

// Подсказка на экране ошибки входа (никогда не молчим белым экраном).
// Экран видят и тренер, и клиент, и оба — в момент, когда что-то пошло не так.
// Раньше главным текстом шли технические причины («подпись не сошлась», «токен
// другого бота»), понятные только разработчику. Человеку нужно одно: что сделать
// прямо сейчас. Код ошибки остаётся мелкой строкой внизу — для разбора по скриншоту.
function authHint(code: string, bot: string): string {
  if (code === 'AUTH_REQUIRED' && !isTelegram()) {
    return `Приложение открывается только внутри Telegram — через кнопку меню бота @${bot}.`;
  }
  if (code === 'AUTH_REQUIRED' || code === 'AUTH_INVALID') {
    return 'Закройте приложение и откройте его заново из Telegram — кнопкой меню бота. Если не поможет, обновите Telegram.';
  }
  // сервер свой и отвечает сразу: не дозвались три раза — это связь телефона, а не «сервер спит»
  if (code === 'NETWORK_ERROR' || code === 'BAD_RESPONSE' || /^HTTP_5\d\d$/.test(code)) return 'Не получается связаться с сервером — похоже, сейчас слабый интернет. Проверьте связь или включите Wi-Fi и нажмите «Повторить».';
  if (code === 'RATE_LIMITED') return 'Слишком много попыток подряд. Подождите минуту и нажмите «Повторить».';
  return 'Нажмите «Повторить». Если не поможет — откройте приложение заново из Telegram.';
}

/**
 * Открыл ссылку другого тренера, а бот мог не суметь написать: спрашиваем и здесь.
 * Без согласия ничего не меняется: человек остаётся у нынешнего тренера, анкета никуда не уходит.
 */
function coachSwitchText(leaving: string | null): string {
  return [
    'Анкета будет передана: рост, вес, цель, ограничения.',
    leaving ? `От нынешнего тренера (${leaving}) ты открепишься, история тренировок останется у него.` : null,
    'Если ссылку прислал незнакомый человек, нажми «Остаться».',
  ].filter(Boolean).join(' ');
}

export function App() {
  const nav = useNavigate();
  const setSession = useApp((s) => s.setSession);
  const session = useApp((s) => s.session);
  const viewRole = useApp((s) => s.viewRole);
  const qc = useQueryClient();
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  // «Повторить» на экране ошибки — снова войти, без перезагрузки и повторной закачки приложения
  const [attempt, setAttempt] = useState(0);
  // кнопка «Начать тренировку» в боте «БАЗА» (?plan=…): сначала первая неделя плана, а не выбор роли
  const [planOrder, setPlanOrder] = useState(takePlanLink);
  // вход сам повторяет запрос на слабой сети (api/live.ts) — показываем это на заставке
  const [retrying, setRetrying] = useState<{ attempt: number; of: number } | null>(null);
  useEffect(() => {
    const onRetry = (e: Event) => setRetrying((e as CustomEvent<{ attempt: number; of: number }>).detail);
    window.addEventListener('setly:signin-retry', onRetry);
    return () => window.removeEventListener('setly:signin-retry', onRetry);
  }, []);
  // открыли не в Telegram — подсказать @адрес бота (при переезде — нового), без входа
  const { data: botPublic } = useQuery({
    queryKey: ['bot-public'], queryFn: () => api.getBotPublic(), enabled: authErr === 'AUTH_REQUIRED' && !isTelegram(), retry: false,
  });

  async function askCoachSwitch(o: NonNullable<Session['coachSwitch']>) {
    const { confirm, toast } = useApp.getState();
    const ok = await confirm({ title: `Перейти к тренеру ${o.coachName}?`, message: coachSwitchText(o.leaving), confirmLabel: 'Перейти', cancelLabel: 'Остаться', danger: false });
    if (!ok) return;
    try {
      const moved = await api.redeemInvite(o.code, { consented: true });
      qc.clear();
      setSession(moved);
      nav('/me', { replace: true });
      toast(`Ты у тренера ${o.coachName}`);
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      toast(code === 'COACH_FULL' ? 'У тренера сейчас нет свободных мест — мы сообщили ему' : code === 'INVALID_INVITE' ? 'Ссылка не подошла, попроси тренера прислать новую' : 'Не получилось перейти. Ты остаёшься, где был');
    }
  }

  useEffect(() => {
    let cancelled = false;
    setAuthErr(null);
    setSlow(false);
    setRetrying(null);
    // дольше 5 с — сеть медленная: покажем, что мы не зависли
    const slowTimer = setTimeout(() => { if (!cancelled) setSlow(true); }, 5000);
    api.authenticate()
      .then(async (s) => {
        if (cancelled) return;
        // авто-привязка по коду из ссылки-приглашения (?redeem=inv_…): приглашённому не нужно
        // вручную вставлять ссылку — если он ещё «гость», привязываем к тренеру автоматически.
        const redeem = new URLSearchParams(window.location.search).get('redeem');
        if (s.role === 'guest' && redeem) {
          try {
            const cs = await api.redeemInvite(redeem);
            if (!cancelled) {
              setSession(cs);
              if (cs.coachSwitch) void askCoachSwitch(cs.coachSwitch);
              return;
            }
          } catch { /* не вышло — покажем экран выбора роли, там можно вставить вручную */ }
        }
        if (cancelled) return;
        // последние данные этого человека — сразу на экраны, свежие подтянутся поверх
        if (api.mode === 'live') {
          restoreQueryCache(qc, cacheOwner(s.user.id, s.tenant.id, s.tenant.type === SELF_TENANT ? 'client' : s.role));
          // …но они могли устареть (тренер успел назначить программу): открытые экраны
          // покажут сохранённое и тихо обновятся. Иначе вход через полминуты после прошлого
          // показывал старое — «программа не назначена», и «Начать» запускало пустую тренировку
          void qc.invalidateQueries({ refetchType: 'none' });
        }
        setSession(s);
        // «уже видел» с сервера — до экскурсии и праздников
        if (api.mode === 'live') void loadFlags(); else useFlags.setState({ ready: true });
        if (s.coachSwitch) void askCoachSwitch(s.coachSwitch);
      })
      .catch((e) => { if (!cancelled) setAuthErr(e instanceof Error ? e.message : 'UNKNOWN'); })
      .finally(() => clearTimeout(slowTimer));
    return () => { cancelled = true; clearTimeout(slowTimer); };
  }, [setSession, qc, attempt]);

  // Вернулся после паузы — обновить открытые экраны. Обновление «при возврате» выключено
  // для всех запросов (лишняя нагрузка на каждое переключение), а Telegram держит
  // свёрнутый мини-апп живым: без этого экран не узнавал о новом неделями открытой вкладки.
  useEffect(() => {
    if (api.mode !== 'live') return;
    let awayAt = 0;
    const away = () => { awayAt ||= Date.now(); };
    const back = () => {
      if (awayAt && Date.now() - awayAt > 60_000) void qc.invalidateQueries({ refetchType: 'active' });
      awayAt = 0;
    };
    const onVisibility = () => (document.visibilityState === 'hidden' ? away() : back());
    document.addEventListener('visibilitychange', onVisibility);
    const offTelegram = onTelegramActive((active) => (active ? back() : away()));
    return () => { document.removeEventListener('visibilitychange', onVisibility); offTelegram(); };
  }, [qc]);

  // сохраняем свежие ответы — для следующего открытия (свой кусок на человека и режим)
  useEffect(() => {
    if (!session || api.mode !== 'live') return;
    return persistQueryCache(qc, cacheOwner(session.user.id, session.tenant.id, viewRole));
  }, [session, viewRole, qc]);

  // сайт (не Telegram) без сохранённого входа — вход через бота
  if (authErr === 'WEB_LOGIN') return <Suspense fallback={null}><WebLoginScreen /></Suspense>;

  // Свёрнутое мини-приложение перезагрузилось с данными входа старше суток: повтор их не обновит, нужно открыть заново.
  // Кто перед нами, ещё неизвестно: без «ты» и «вы». Идущая тренировка лежит в хранилище телефона (store/workout)
  if (authErr === 'AUTH_EXPIRED') {
    return (
      <div className="app-frame" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', padding: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 320 }}>
          <div className="display" style={{ fontSize: 22, color: 'var(--volt-text)', marginBottom: 10 }}>{APP_NAME}</div>
          <div style={{ color: 'var(--text)', fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Вход устарел</div>
          <div style={{ color: 'var(--text-dim)', fontSize: 14, lineHeight: 1.5, marginBottom: 18 }}>
            Приложение долго было свёрнуто, а данные входа от Telegram действуют сутки. Нужно закрыть {APP_NAME} и открыть заново. Идущая тренировка не пропадёт: она сохранена на телефоне.
          </div>
          <button
            onClick={() => closeMiniApp()}
            style={{ background: 'var(--volt)', color: 'var(--volt-ink)', border: 'none', borderRadius: 999, padding: '11px 22px', minHeight: 44, fontWeight: 600, fontSize: 14 }}
          >
            Закрыть {APP_NAME}
          </button>
        </div>
      </div>
    );
  }

  if (authErr) {
    // сеть не пустила к серверу: можно попробовать второй путь (lib/paths.ts); уже на втором — честно сказать
    const network = authErr === 'NETWORK_ERROR' || authErr === 'BAD_RESPONSE' || /^HTTP_5\d\d$/.test(authErr);
    const triedOther = new URLSearchParams(window.location.search).has('alt');
    const canSwitch = network && !triedOther && !!otherOrigin();
    return (
      <div className="app-frame" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', padding: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 320 }}>
          <div className="display" style={{ fontSize: 22, color: 'var(--volt-text)', marginBottom: 10 }}>{APP_NAME}</div>
          <div style={{ color: 'var(--text)', fontSize: 14, fontWeight: 600, marginBottom: 8 }}>Не удалось войти</div>
          <div style={{ color: 'var(--text-mute)', fontSize: 14, lineHeight: 1.5, marginBottom: 18 }}>
            {network && triedOther
              ? 'Не получилось ни основным, ни запасным путём. Похоже, интернет сейчас ограничен: в части регионов мобильный пускает только на разрешённые сайты. Попробуйте Wi-Fi или включить либо выключить VPN.'
              : authHint(authErr, botPublic?.username ?? 'FitTrenerAI_Bot')}
          </div>
          <button
            onClick={() => setAttempt((a) => a + 1)}
            style={{ background: 'var(--volt)', color: 'var(--volt-ink)', border: 'none', borderRadius: 999, padding: '11px 22px', minHeight: 44, fontWeight: 600, fontSize: 14 }}
          >
            Повторить
          </button>
          {canSwitch && (
            <button
              onClick={() => switchPath()}
              style={{ display: 'block', margin: '10px auto 0', background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 999, padding: '11px 22px', minHeight: 44, fontWeight: 600, fontSize: 14 }}
            >
              Открыть запасным путём
            </button>
          )}
          {/* код — не сообщение, а зацепка для поддержки: мелко и в самом низу */}
          <div style={{ color: 'var(--text-mute)', fontSize: 10, marginTop: 22, overflowWrap: 'anywhere' }}>для поддержки: {authErr}</div>
        </div>
      </div>
    );
  }

  if (!session) {
    // та же заставка, что в index.html (классы boot-* там), только без повторного «влёта»
    return (
      <div className="boot-wrap boot-still">
        <div className="boot-inner">
          <div className="boot-mark"><img className="boot-logo" src="/icon-192.png" alt="" width={104} height={104} /></div>
          <div className="boot-name">{APP_NAME}</div>
          <div className="boot-bar"><i /></div>
          <div className="boot-tip">
            {retrying ? `Связь медленная — пробую ещё раз (${retrying.attempt} из ${retrying.of})` : slow ? 'Связь медленная — ещё чуть-чуть' : 'Разминаемся…'}
          </div>
        </div>
      </div>
    );
  }

  if (planOrder) {
    return (
      <div className="app-frame">
        <AnalyticsHost />
        <Suspense fallback={<ScreenLoading />}><PlanStartScreen orderId={planOrder} onLeave={() => setPlanOrder(null)} /></Suspense>
        <Toasts />
      </div>
    );
  }

  // гость (холодный вход без приглашения) — сперва выбирает роль, а не падает в пустой экран тренера
  if (session.role === 'guest') {
    return (
      <div className="app-frame">
        <AnalyticsHost />
        <RoleChoiceScreen />
        <Toasts />
        {/* «Я тренер» переспрашивает: роль потом не сменить */}
        <ConfirmDialog />
      </div>
    );
  }

  return (
    <div className="app-frame">
      <AnalyticsHost />
      <WorkoutClock />
      <AppRoutes />
      <OverlayHost />
      <Toasts />
      <ConfirmDialog />
      <PromptDialog />
    </div>
  );
}

/** Экраны и панели — в статистику владельца (lib/analytics.ts). */
function AnalyticsHost() {
  useAnalytics();
  return null;
}

/**
 * Секундомер сессии и таймер отдыха тикают на уровне приложения, а не экрана
 * тренировки: тренер уходит в расписание или каталог, а время идёт — центральная
 * кнопка внизу показывает его и возвращает обратно одним тапом.
 */
function WorkoutClock() {
  useEffect(() => {
    const handle = setInterval(() => {
      if (useWorkout.getState().workout) useWorkout.getState().tick();
    }, 1000);
    return () => clearInterval(handle);
  }, []);
  return null;
}

/**
 * Экраны второго шага подтягиваются заранее, когда приложение уже открылось и
 * простаивает. Старт от этого не тяжелеет (грузим после первого экрана), а
 * переход в карточку клиента или тренировку больше не упирается в сеть —
 * и анимации перехода есть что показать, а не пустой экран загрузки.
 */
function usePreloadScreens(isClient: boolean) {
  useEffect(() => {
    const load = () => {
      const jobs: Array<() => Promise<unknown>> = isClient
        ? [
            () => import('./screens/MyProgramScreen.js'),
            () => import('./screens/WorkoutScreen.js'),
            () => import('./screens/MyNutritionScreen.js'),
            () => import('./screens/MyProgressScreen.js'),
            () => import('./screens/MyProfileScreen.js'),
          ]
        : [
            () => import('./screens/CoachTodayScreen.js'),
            () => import('./screens/ClientProfileScreen.js'),
            () => import('./screens/WorkoutScreen.js'),
            () => import('./screens/panels/SchedulePanel.js'),
            () => import('./screens/panels/ExerciseDbPanel.js'),
            () => import('./screens/ProfileScreen.js'),
            () => import('./screens/sheets/QuickStartSheet.js'),
          ];
      // по одному: на слабой связи параллельные загрузки мешали бы тому, что
      // пользователь открывает прямо сейчас
      void jobs.reduce<Promise<unknown>>((p, job) => p.then(job).catch(() => undefined), Promise.resolve());
    };
    // requestIdleCallback нет в Safari — там просто откладываем на пару секунд
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    const idle = typeof w.requestIdleCallback === 'function';
    const handle = idle ? w.requestIdleCallback!(load, { timeout: 4000 }) : window.setTimeout(load, 2500);
    return () => {
      if (idle) w.cancelIdleCallback?.(handle);
      else clearTimeout(handle);
    };
  }, [isClient]);
}

function AppRoutes() {
  const viewRole = useApp((s) => s.viewRole);
  const isClient = viewRole === 'client';
  usePreloadScreens(isClient);
  // кнопка под сообщением бота («Читать», «Открыть питание») открывает нужную панель
  useDeepLink();
  useWorkoutSync();
  // тот же запрос, что и на экране клиента — react-query отдаёт его из кэша
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: isClient });
  const onboarding = isClient && needsOnboarding(me);
  // компьютер: боковое меню вместо дока (макет А, 11.11.2026). Тренировка остаётся колонкой
  // телефона без меню: в ней одна задача, а меню сбоку только отвлекало бы
  const desk = useDesktop();
  const { pathname } = useLocation();
  const inWorkout = /\/workout$|^\/group-workout/.test(pathname);
  const side = desk && !onboarding && !inWorkout;
  useEffect(() => {
    const el = document.documentElement;
    if (side) el.dataset.desk = '1';
    else delete el.dataset.desk;
    return () => { delete el.dataset.desk; };
  }, [side]);
  return (
    <>
      {side && <SideNav forClient={isClient} />}
      <Suspense fallback={<ScreenLoading />}>
      <Routes>
        <Route path="/" element={<Navigate to={isClient ? '/me' : '/today'} replace />} />
        <Route path="/today" element={<CoachTodayScreen />} />
        {/* на компьютере — список и карточка рядом (ClientsSplit) */}
        <Route path="/clients" element={desk ? <ClientsSplit /> : <ClientsScreen />} />
        <Route path="/clients/:id" element={desk ? <ClientsSplit /> : <ClientProfileScreen />} />
        <Route path="/clients/:id/workout" element={<WorkoutScreen />} />
        {/* корневая вкладка тренера: расписание — та же панель, но экраном. База упражнений
            больше не вкладка (открывается из «Я» и «Плана»); старый адрес ведёт на главную */}
        <Route path="/schedule" element={<SchedulePanel asTab />} />
        <Route path="/library" element={<Navigate to="/" replace />} />
        <Route path="/profile" element={<ProfileScreen />} />
        <Route path="/group-workout" element={<GroupWorkoutScreen />} />
        <Route path="/me" element={<ClientHomeScreen />} />
        <Route path="/me/program" element={<MyProgramScreen />} />
        <Route path="/me/nutrition" element={<MyNutritionScreen />} />
        <Route path="/me/progress" element={<MyProgressScreen />} />
        <Route path="/me/profile" element={<MyProfileScreen />} />
        {/* статистика владельца: воронка тренеров, источники, кто где застрял */}
        <Route path="/admin" element={<AdminScreen />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      {/* Вкладки теперь у обоих, просто разные. Раньше у клиента их не было
          совсем — один экран без навигации, из которого некуда деться.
          Во время анкеты их не показываем: иначе её можно пропустить тапом
          по «Базе», а без ответов расчёты остаются общими для всех. */}
      {!onboarding && <TabBar forClient={isClient} />}
      {!onboarding && <TourHost isClient={isClient} />}
      {/* согласие на сведения о здоровье — тем, кто пользовался до 07.10.2026 (новым — в анкете) */}
      {isClient && !onboarding && <ConsentGate />}
    </>
  );
}

/**
 * Экскурсия по приложению: сама — один раз, когда человек впервые на главной (после анкеты
 * и первой программы); повторить — «Я → Как пользоваться приложением». Ждём, пока главная
 * действительно на экране: у клиента — карточка тренировки дня, у тренера — вкладки.
 */
function TourHost({ isClient }: { isClient: boolean }) {
  const kind = useTour((s) => s.kind);
  const start = useTour((s) => s.start);
  const stop = useTour((s) => s.stop);
  const session = useApp((s) => s.session);
  const isSelf = useIsSelf();
  const { pathname } = useLocation();
  // превью тренера «глазами клиента» — не повод показывать ему клиентскую экскурсию
  const real = isClient ? session?.role === 'client' || isSelf : session?.role === 'owner' || session?.role === 'coach';
  // тренеру — с первым клиентом: на пустом «Сегодня» экскурсия рассказывала о том, чего ещё нет,
  // и закрывала единственную нужную кнопку «Пригласить клиента»
  const { data: coachClients } = useQuery({ queryKey: ['clients'], queryFn: () => api.listClients(), enabled: !isClient && real });
  const ready = isClient || (coachClients?.length ?? 0) > 0;
  const tourKind = isClient ? 'client' : 'coach';
  const home = isClient ? '/me' : '/today';
  const flagsReady = useFlags((s) => s.ready);
  // поверх панели («Программа готова» после составления) экскурсия подсвечивала карточку дня под ней
  // и закрывала «Начать первую тренировку» (разбор 23.10.2026): ждём, пока панель закроют
  const overlayOpen = useOverlay((s) => s.open);
  useEffect(() => {
    // в автоматическом браузере (проверки вёрстки) сама не стартует — только из «Я»
    if (kind || overlayOpen || !real || !ready || !flagsReady || pathname !== home || tourSeen(tourKind) || navigator.webdriver) return;
    const anchor = isClient ? '[data-tour="today-hero"]' : '[data-tour="tab-/today"]';
    let tries = 0;
    const t = window.setInterval(() => {
      tries += 1;
      // шторка (самочувствие, «Сделал») тоже закрывает главную — подождём её
      if (document.querySelector(anchor) && !document.querySelector('.sheet-scrim')) { window.clearInterval(t); window.setTimeout(() => { if (!useOverlay.getState().open) start(tourKind); }, 700); }
      else if (tries > 20) window.clearInterval(t);
    }, 500);
    return () => window.clearInterval(t);
  }, [kind, overlayOpen, real, ready, flagsReady, pathname, home, tourKind, isClient, start]);
  if (!kind) return null;
  return <Tour kind={kind} steps={kind === 'client' ? CLIENT_TOUR(isSelf) : COACH_TOUR} onDone={stop} />;
}

/** Пока подгружается экран. Пусто, но не мигает: подписи тут были бы навязчивы. */
/** Пока грузится код экрана — каркас вместо пустоты: видно, что экран уже открывается. */
function ScreenLoading() {
  return (
    <div className="screen" style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 70 }} aria-busy="true">
      <Skeleton height={28} width="55%" radius={10} />
      <Skeleton height={150} radius={22} />
      <Skeleton height={88} radius={18} />
      <Skeleton height={88} radius={18} />
    </div>
  );
}

function NotFound() {
  const nav = useNavigate();
  return (
    <div className="screen" style={{ display: 'grid', placeItems: 'center' }}>
      <div style={{ textAlign: 'center' }}>
        <p style={{ color: 'var(--text-mute)' }}>Экран не найден</p>
        <button onClick={() => nav('/')} style={{ color: 'var(--volt-text)' }}>На главную</button>
      </div>
    </div>
  );
}
