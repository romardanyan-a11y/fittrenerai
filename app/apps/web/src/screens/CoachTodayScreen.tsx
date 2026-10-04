import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { attentionRows, birthdayInfo, pluralRu, type AttentionAct, type AttentionRow } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Button, Card, EmptyState, ListCard, ListRow, SectionTitle } from '../components/ui.js';
import { BirthdayStrip, TodaySessions, CoachWeekStrip, StaleWorkoutBanner, localToday } from '../components/CoachDay.js';
import { RingsWeek } from '../components/Momentum.js';
import { photoUrl } from '../lib/media.js';
import { haptics } from '../platform/telegram.js';
import { sessionRoute } from '../lib/startSession.js';
import { useTransitionNav } from '../lib/transitions.js';
import { errorText } from '../lib/errors.js';
import { CoachFeed } from '../components/CoachFeed.js';
import { BotMoveCard } from '../components/BotMoveCard.js';
import { WeeklyReportsCard } from '../components/WeeklyReport.js';
import { AttentionList } from '../components/AttentionList.js';
import { WhatsNewDot, whatsNewDot } from '../components/WhatsNew.js';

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
 */
export function CoachTodayScreen() {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const session = useApp((s) => s.session);
  const { data: clients = [], isLoading } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients('') });
  const { data: day } = useQuery({ queryKey: ['coach-day'], queryFn: () => api.getCoachDay(), enabled: clients.length > 0 });
  // «Новое в Setly» — в профиле; здесь только точка на аватарке
  const newsDot = whatsNewDot(clients.length > 0);
  const { data: a } = useQuery({ queryKey: ['coach-analytics'], queryFn: () => api.getCoachAnalytics(), enabled: clients.length > 0 });
  const { data: feel = [] } = useQuery({ queryKey: ['checkins-today'], queryFn: () => api.getTodayCheckIns(), enabled: clients.length > 0 });
  // питание клиентов за неделю — только тех, кто ведёт дневник
  const { data: food = [] } = useQuery({ queryKey: ['nutrition-analytics'], queryFn: () => api.getNutritionAnalytics(), enabled: clients.length > 0 });
  const [nudged, setNudged] = useState<Set<string>>(new Set());

  const date = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  // самочувствие с жалобами, пропавшие, пакеты и программы на исходе — строка на клиента
  const today = localToday();
  // дни рождения сегодня — строкой в «Нужно внимание» с «Поздравить» (была отдельная карточка над лентой)
  const birthdays = clients.flatMap((c) => {
    const b = birthdayInfo(c.birthDate, today);
    return b && b.daysUntil === 0 ? [{ clientId: c.id, clientName: c.fullName, turns: b.turns }] : [];
  });
  const attention = attentionRows({ feel, atRisk: a?.atRiskClients, expiring: a?.expiringPackages, ending: a?.endingPrograms, birthdays });
  const congratulate = (c: { id: string; fullName: string }) => show('broadcast', {
    clientIds: [c.id],
    text: `${c.fullName.split(' ')[0]}, с днём рождения! 🎉 Здоровья, сил и новых рекордов — рад, что тренируемся вместе 💪`,
  });
  const birthdaysSoon = clients.some((c) => (birthdayInfo(c.birthDate, today)?.daysUntil ?? 99) <= 7);

  /** кнопка строки «Нужно внимание»: напомнить, продлить пакет или готовить следующую программу */
  function act(r: AttentionRow, what: AttentionAct) {
    if (what === 'nudge') { void nudge(r.clientId, r.clientName); return; }
    if (what === 'congratulate') { congratulate({ id: r.clientId, fullName: r.clientName }); return; }
    go(`/clients/${r.clientId}`);
    setTimeout(() => show(what, { clientId: r.clientId }), 60);
  }

  async function nudge(clientId: string, clientName: string) {
    try {
      const r = await api.nudgeClient(clientId);
      setNudged((s) => new Set(s).add(clientId));
      toast(r.sent ? `Напоминание отправлено: ${clientName.split(' ')[0]} ✓` : 'Клиент не подключил Telegram');
    } catch (e) {
      toast(e instanceof Error && e.message === 'NO_TELEGRAM' ? 'Клиент не подключил Telegram' : errorText(e));
    }
  }

  const name = session?.user.displayName ?? 'Тренер';
  const hello = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1 className="display" style={{ fontSize: 22, fontWeight: 800, margin: 0, overflowWrap: 'anywhere' }}>
          {greeting()}, {name.split(' ')[0]}
        </h1>
        <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4 }}>{date}</div>
      </div>
      {/* аватарка — вход в «Я», как у клиента */}
      <button
        onClick={() => { haptics.selection(); go('/profile', 'tab'); }}
        aria-label={newsDot ? 'Профиль и настройки — есть новое' : 'Профиль и настройки'}
        style={{ position: 'relative', padding: 0, border: 0, background: 'none', borderRadius: 999, flexShrink: 0 }}
      >
        <Avatar name={name} size={46} src={session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null} />
        {newsDot && <WhatsNewDot />}
      </button>
    </div>
  );

  if (!isLoading && clients.length === 0) {
    return (
      <>
        <Header />
        <div className="screen" style={{ paddingBottom: 96 }}>
          {hello}
          <EmptyState
            icon="users"
            title="Здесь будет твой день"
            description="Записи на сегодня, самочувствие клиентов, кто давно не был и кому пора продлить пакет. Начни с первого клиента."
          />
          <Button onClick={() => show('invite')} style={{ width: '100%', marginTop: 12 }}>
            <Icon name="plus" size={16} />
            Пригласить клиента
          </Button>
        </div>
      </>
    );
  }

  const calm = !attention.length && !birthdaysSoon && !food.some((f) => f.flag !== 'ok');

  return (
    <>
      <Header />
      <div className="screen stagger-in" style={{ paddingBottom: 96 }}>
        {hello}

        <BotMoveCard />
        <StaleWorkoutBanner />

        <TodaySessions
          onStart={async (clientId, sessionId) => {
            const to = await sessionRoute(clientId, sessionId);
            if (to) go(to);
          }}
          onOpen={(clientId) => go(`/clients/${clientId}`)}
          onPlan={() => go('/schedule?book=1', 'tab')}
        />

        {/* кому нужно внимание — выше ленты: здесь то, что надо сделать сегодня */}
        <AttentionList
          rows={attention}
          nudged={nudged}
          onOpen={(clientId) => go(`/clients/${clientId}`)}
          onAct={act}
        />

        {/* отчёты клиентов за неделю — прочитать и ответить (черновик пишет ИИ) */}
        <WeeklyReportsCard />

        {/* что клиенты сделали за последние дни — и «👏» одним касанием */}
        <CoachFeed onOpen={(clientId) => go(`/clients/${clientId}`)} />

        {/* ближайшие дни рождения — тихой строкой; сегодняшние уже в «Нужно внимание» */}
        <BirthdayStrip soonOnly clients={clients} onCongratulate={congratulate} />

        {food.length > 0 && (
          <>
            <SectionTitle icon="apple">Питание клиентов</SectionTitle>
            <ListCard>
              {food.slice(0, 8).map((f, i) => (
                <ListRow key={f.clientId} first={i === 0} onClick={() => { go(`/clients/${f.clientId}`); setTimeout(() => show('nutrition', { clientId: f.clientId }), 60); }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{f.clientName}</div>
                    <div style={{ fontSize: 'var(--t-xs)', color: f.flag === 'ok' ? 'var(--text-mute)' : f.flag === 'silent' ? 'var(--c-red)' : 'var(--partial)', marginTop: 2 }}>
                      {FOOD_TEXT[f.flag](f)}
                    </div>
                  </div>
                  <span className="mono" title="дней с записями за неделю" style={{ fontSize: 12, color: 'var(--text-mute)', flexShrink: 0 }}>{f.loggedDays}/7</span>
                  <Icon name="chevron" size={16} color="var(--text-mute)" />
                </ListRow>
              ))}
            </ListCard>
          </>
        )}

        {/* кольца и неделя — как у клиента, одной карточкой: день и неделя тренера одним
            взглядом. Тап по кольцам — «Мой бизнес», по дню недели — расписание на этот день */}
        {day && (
          <div data-tour="coach-rings" style={{ marginTop: 14 }}>
            <RingsWeek
              onRings={() => show('analytics')}
              ringsLabel="Мой бизнес: тренировки, посещаемость и питание клиентов"
              rows={[
                {
                  label: 'Тренировки сегодня', value: day.todayDone, max: day.todayTotal,
                  shown: day.todayTotal ? String(day.todayDone) : '—', unit: day.todayTotal ? `/${day.todayTotal}` : undefined, color: 'var(--rg1)',
                },
                { label: 'Были на неделе', value: day.activeClients, max: day.clients, shown: String(day.activeClients), unit: `/${day.clients}`, color: 'var(--rg2)' },
                { label: 'Ведут питание', value: day.foodTrackers, max: day.clients, shown: String(day.foodTrackers), unit: `/${day.clients}`, color: 'var(--rg3)' },
              ]}
            >
              <CoachWeekStrip day={day} onPick={(d) => go(`/schedule?d=${d}`, 'tab')} />
            </RingsWeek>
          </div>
        )}

        {calm && !isLoading && (
          <Card style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}>
            <span className="cp-icon" aria-hidden><Icon name="check" size={18} /></span>
            <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
              Спокойный день: все ходят, пакеты в порядке, жалоб на самочувствие нет.
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

type FoodRow = { flag: 'silent' | 'lowProtein' | 'over' | 'under' | 'ok'; kcalPct: number; proteinPct: number; daysSinceLast: number };
const FOOD_TEXT: Record<FoodRow['flag'], (f: FoodRow) => string> = {
  silent: (f) => `${pluralRu(f.daysSinceLast, 'день', 'дня', 'дней')} не записывает еду`,
  lowProtein: (f) => `белок — ${f.proteinPct}% нормы`,
  over: (f) => `калории — ${f.kcalPct}% нормы`,
  under: (f) => `ест мало: ${f.kcalPct}% нормы калорий`,
  ok: () => 'в норме',
};
