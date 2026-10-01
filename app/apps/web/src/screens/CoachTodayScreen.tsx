import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { birthdayInfo, pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Button, Card, EmptyState, ListCard, ListRow, SectionTitle } from '../components/ui.js';
import { BirthdayStrip, TodaySessions, CoachWeekCard, StaleWorkoutBanner, localToday } from '../components/CoachDay.js';
import { RingStack } from '../components/Momentum.js';
import { photoUrl } from '../lib/media.js';
import { haptics } from '../platform/telegram.js';
import { sessionRoute } from '../lib/startSession.js';
import { useTransitionNav } from '../lib/transitions.js';
import { errorText } from '../lib/errors.js';
import { CoachFeed } from '../components/CoachFeed.js';
import { WhatsNewCard } from '../components/WhatsNew.js';
import { BotMoveCard } from '../components/BotMoveCard.js';
import { WeeklyReportsCard } from '../components/WeeklyReport.js';

type Feel = { clientId: string; clientName: string; sleep: number; soreness: number; energy: number; note: string | null };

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
 * Вид — как у клиента («Рома», сентябрь 2026): приветствие с аватаркой, кольца,
 * полоса недели и ближайшая тренировка большой цветной карточкой. Тренер и клиент
 * пользуются одним приложением — и оно должно выглядеть одним.
 */
export function CoachTodayScreen() {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const session = useApp((s) => s.session);
  const { data: clients = [], isLoading } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients('') });
  const { data: day } = useQuery({ queryKey: ['coach-day'], queryFn: () => api.getCoachDay(), enabled: clients.length > 0 });
  const { data: a } = useQuery({ queryKey: ['coach-analytics'], queryFn: () => api.getCoachAnalytics(), enabled: clients.length > 0 });
  const { data: feel = [] } = useQuery({ queryKey: ['checkins-today'], queryFn: () => api.getTodayCheckIns(), enabled: clients.length > 0 });
  // питание клиентов за неделю — только тех, кто ведёт дневник
  const { data: food = [] } = useQuery({ queryKey: ['nutrition-analytics'], queryFn: () => api.getNutritionAnalytics(), enabled: clients.length > 0 });
  const [nudged, setNudged] = useState<Set<string>>(new Set());

  const date = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  const atRisk = (a?.atRiskClients ?? []).slice(0, 5);
  const expiring = a?.expiringPackages ?? [];
  const ending = a?.endingPrograms ?? [];
  // хуже всего себя чувствующие — первыми: к ним на тренировке нужен другой план
  const worst = (f: Feel) => Math.min(f.sleep, f.soreness, f.energy);
  const feelSorted = [...feel].sort((x, y) => worst(x) - worst(y));
  const today = localToday();
  const birthdaysSoon = clients.some((c) => (birthdayInfo(c.birthDate, today)?.daysUntil ?? 99) <= 7);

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
          {greeting()}, {name.split(' ')[0]} 👋
        </h1>
        <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4 }}>{date}</div>
      </div>
      {/* аватарка — вход в «Я», как у клиента */}
      <button
        onClick={() => { haptics.selection(); go('/profile', 'tab'); }}
        aria-label="Профиль и настройки"
        style={{ padding: 0, border: 0, background: 'none', borderRadius: 999, flexShrink: 0 }}
      >
        <Avatar name={name} size={46} src={session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null} />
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

  const calm = !feel.length && !atRisk.length && !expiring.length && !ending.length && !birthdaysSoon && !food.some((f) => f.flag !== 'ok');

  return (
    <>
      <Header />
      <div className="screen stagger-in" style={{ paddingBottom: 96 }}>
        {hello}

        <BotMoveCard />
        <StaleWorkoutBanner />

        {/* кольца и неделя — как у клиента: день и неделя тренера одним взглядом.
            Тап по кольцам — «Мой бизнес», по дню недели — расписание на этот день */}
        {day && (
          <div data-tour="coach-rings" style={{ marginBottom: 14 }}>
            <RingStack
              onClick={() => show('analytics')}
              rows={[
                {
                  label: 'Тренировки сегодня', value: day.todayDone, max: day.todayTotal,
                  shown: day.todayTotal ? String(day.todayDone) : '—', unit: day.todayTotal ? `/${day.todayTotal}` : undefined, color: 'var(--rg1)',
                },
                { label: 'Были на неделе', value: day.activeClients, max: day.clients, shown: String(day.activeClients), unit: `/${day.clients}`, color: 'var(--rg2)' },
                { label: 'Ведут питание', value: day.foodTrackers, max: day.clients, shown: String(day.foodTrackers), unit: `/${day.clients}`, color: 'var(--rg3)' },
              ]}
            />
            <CoachWeekCard day={day} onPick={(d) => go(`/schedule?d=${d}`, 'tab')} />
          </div>
        )}


        <TodaySessions
          onStart={async (clientId, sessionId) => {
            const to = await sessionRoute(clientId, sessionId);
            if (to) go(to);
          }}
          onOpen={(clientId) => go(`/clients/${clientId}`)}
          onPlan={() => go('/schedule?book=1', 'tab')}
        />

        {/* что нового — под ближайшей тренировкой: она на «Сегодня» главнее */}
        {day && <WhatsNewCard role="coach" eligible={day.clients > 0} />}
        {/* отчёты клиентов за неделю — прочитать и ответить (черновик пишет ИИ) */}
        <WeeklyReportsCard />

        {/* что клиенты сделали за последние дни — и «👏» одним касанием */}
        <CoachFeed onOpen={(clientId) => go(`/clients/${clientId}`)} />

        <BirthdayStrip clients={clients} onCongratulate={(c) => show('broadcast', {
          clientIds: [c.id],
          text: `${c.fullName.split(' ')[0]}, с днём рождения! 🎉 Здоровья, сил и новых рекордов — рад, что тренируемся вместе 💪`,
        })} />

        {feelSorted.length > 0 && (
          <>
            <SectionTitle icon="bolt">Самочувствие сегодня</SectionTitle>
            <ListCard>
              {feelSorted.slice(0, 8).map((f, i) => (
                <ListRow key={f.clientId} first={i === 0} onClick={() => go(`/clients/${f.clientId}`)}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{f.clientName}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
                      <FeelChip label="сон" v={f.sleep} />
                      <FeelChip label="мышцы" v={f.soreness} />
                      <FeelChip label="энергия" v={f.energy} />
                    </div>
                    {f.note && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5, overflowWrap: 'anywhere' }}>«{f.note}»</div>}
                  </div>
                  <Icon name="chevron" size={16} color="var(--text-mute)" />
                </ListRow>
              ))}
            </ListCard>
            {feelSorted.some((f) => worst(f) <= 2) && (
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '6px 2px 0', lineHeight: 1.45 }}>
                Красное — 1–2 из 5: такому клиенту сегодня легче вес или меньше подходов.
              </div>
            )}
          </>
        )}

        {atRisk.length > 0 && (
          <>
            <SectionTitle icon="warning">Давно не были</SectionTitle>
            <ListCard>
              {atRisk.map((r, i) => (
                <ListRow key={r.clientId} first={i === 0} onClick={() => go(`/clients/${r.clientId}`)}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{r.clientName}</div>
                    <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                      {pluralRu(r.daysSinceVisit, 'день', 'дня', 'дней')} без тренировок
                    </div>
                  </div>
                  <Button
                    variant="surface"
                    disabled={nudged.has(r.clientId)}
                    onClick={(e) => { e?.stopPropagation(); void nudge(r.clientId, r.clientName); }}
                    style={{ minHeight: 36, padding: '0 12px', fontSize: 13, flexShrink: 0 }}
                  >
                    {nudged.has(r.clientId) ? 'Отправлено' : 'Напомнить'}
                  </Button>
                </ListRow>
              ))}
            </ListCard>
          </>
        )}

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

        {expiring.length > 0 && (
          <>
            <SectionTitle icon="ticket">Кончаются пакеты</SectionTitle>
            <ListCard>
              {expiring.map((p, i) => (
                <ListRow key={p.clientId} first={i === 0} onClick={() => go(`/clients/${p.clientId}`)}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{p.clientName}</div>
                    <div style={{ fontSize: 'var(--t-xs)', color: p.left === 0 ? 'var(--c-red)' : 'var(--text-mute)', marginTop: 2 }}>
                      {p.left === 0 ? 'пакет закончился' : `осталось ${p.left} из ${p.total}`}
                    </div>
                  </div>
                  <Button
                    variant="surface"
                    onClick={(e) => { e?.stopPropagation(); go(`/clients/${p.clientId}`); setTimeout(() => show('package', { clientId: p.clientId }), 60); }}
                    style={{ minHeight: 36, padding: '0 12px', fontSize: 13, flexShrink: 0 }}
                  >
                    Продлить
                  </Button>
                </ListRow>
              ))}
            </ListCard>
          </>
        )}

        {/* программа кончается (как Due Soon у TrueCoach) — следующую лучше готовить заранее */}
        {ending.length > 0 && (
          <>
            <SectionTitle icon="calendar">Кончаются программы</SectionTitle>
            <ListCard>
              {ending.map((p, i) => (
                <ListRow key={p.clientId} first={i === 0} onClick={() => go(`/clients/${p.clientId}`)}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{p.clientName}</div>
                    <div style={{ fontSize: 'var(--t-xs)', color: p.left === 0 ? 'var(--c-red)' : 'var(--text-mute)', marginTop: 2 }}>
                      {p.left === 0 ? 'программа пройдена' : `осталось ${pluralRu(p.left, 'тренировка', 'тренировки', 'тренировок')}`}
                    </div>
                  </div>
                  <Button
                    variant="surface"
                    onClick={(e) => { e?.stopPropagation(); go(`/clients/${p.clientId}`); setTimeout(() => show('program', { clientId: p.clientId }), 60); }}
                    style={{ minHeight: 36, padding: '0 12px', fontSize: 13, flexShrink: 0 }}
                  >
                    Следующая
                  </Button>
                </ListRow>
              ))}
            </ListCard>
          </>
        )}

        {calm && !isLoading && (
          <Card style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}>
            <span aria-hidden style={{ fontSize: 24 }}>🌿</span>
            <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
              Спокойный день: все ходят, пакеты в порядке, жалоб на самочувствие нет.
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

/** «сон 2/5» — красным, если 1–2: на это тренеру стоит посмотреть до тренировки. */
function FeelChip({ label, v }: { label: string; v: number }) {
  const bad = v <= 2;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 999, fontSize: 12, fontWeight: 600,
      background: bad ? 'color-mix(in srgb, var(--c-red) 16%, transparent)' : 'var(--surface-2)',
      color: bad ? 'var(--c-red)' : 'var(--text-dim)',
    }}>
      {label} {v}/5
    </span>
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
