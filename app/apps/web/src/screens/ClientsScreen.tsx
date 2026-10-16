import heroCoachClient from '../assets/hero/coach-client.webp';
import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { pluralRu, readinessStatus } from '@fit/domain';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Chip, Ring, SearchField, ScrollRow, EmptyState, LoadError, ListCard, ListRow, Button, CountUp } from '../components/ui.js';
import { photoUrl } from '../lib/media.js';
import { useTransitionNav, vtName } from '../lib/transitions.js';
import { TRAIN_FORMAT_INFO } from '../lib/trainFormat.js';
import { PAUSE_INFO, pauseUntil } from '../components/Pause.js';
import { readinessColor } from '../components/MuscleMap.js';
import { useApp } from '../store/app.js';

type SortBy = 'attention' | 'recent' | 'name' | 'readiness';
const SORT_OPTIONS: { key: SortBy; label: string }[] = [
  { key: 'attention', label: 'Внимание' },
  { key: 'recent', label: 'Недавние' },
  { key: 'name', label: 'А–Я' },
  { key: 'readiness', label: 'Готовность' },
];

/**
 * Кому нужно внимание — прямо в строке списка, как в тренерских платформах: раньше
 * это было видно только на «Сегодня», а в списке у всех одинаковая серая подпись.
 * Данные — те же запросы, что на «Сегодня» (кэш общий, лишних запросов нет).
 * priority: 3 — срочно (пропал, плохо себя чувствует), 2 — скоро (пакет, еда), 1 — к сведению.
 */
type Signal = { text: string; tone: string; priority: number };

function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function sameLocalDay(iso: string, now = new Date()): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function buildSignals(input: {
  analytics?: { expiringPackages: Array<{ clientId: string; left: number; daysLeft?: number | null }>; atRiskClients: Array<{ clientId: string; daysSinceVisit: number }>; overtrainingRisk?: Array<{ clientId: string }>; endingPrograms?: Array<{ clientId: string; left: number }> } | null;
  feel: Array<{ clientId: string; sleep: number; soreness: number; energy: number }>;
  food: Array<{ clientId: string; flag: string; daysSinceLast: number }>;
  sessions: Array<{ clientId: string; scheduledAt: string; status?: string }>;
}): Map<string, Signal[]> {
  const out = new Map<string, Signal[]>();
  const add = (id: string, sig: Signal) => out.set(id, [...(out.get(id) ?? []), sig]);
  for (const r of input.analytics?.atRiskClients ?? []) add(r.clientId, { text: `${r.daysSinceVisit} дн. без тренировок`, tone: 'var(--c-red)', priority: 3 });
  for (const f of input.feel) {
    const worst = Math.min(f.sleep, f.soreness, f.energy);
    if (worst <= 2) {
      // без рода: «не выспался/не выспалась» зависело бы от пола, которого в анкете может не быть
      const what = f.sleep === worst ? 'плохой сон сегодня' : f.soreness === worst ? 'болят мышцы' : 'мало сил сегодня';
      add(f.clientId, { text: what, tone: 'var(--c-red)', priority: 3 });
    }
  }
  for (const r of input.analytics?.overtrainingRisk ?? []) add(r.clientId, { text: 'мышцы не восстановились', tone: 'var(--c-red)', priority: 3 });
  for (const p of input.analytics?.expiringPackages ?? []) add(p.clientId, {
    // абонемент на срок — по дням, пакет занятий — по занятиям
    text: p.daysLeft != null
      ? p.daysLeft <= 0 ? 'абонемент закончился' : `абонемент: ${p.daysLeft} дн.`
      : p.left <= 0 ? 'пакет закончился' : `пакет: осталось ${p.left}`,
    tone: 'var(--c-yellow)', priority: 2,
  });
  for (const p of input.analytics?.endingPrograms ?? []) add(p.clientId, { text: p.left <= 0 ? 'программа пройдена' : `программа: осталось ${p.left}`, tone: 'var(--c-yellow)', priority: 2 });
  for (const f of input.food) {
    if (f.flag === 'silent') add(f.clientId, { text: `еду не пишет ${f.daysSinceLast} дн.`, tone: 'var(--c-yellow)', priority: 2 });
    else if (f.flag === 'lowProtein') add(f.clientId, { text: 'мало белка', tone: 'var(--c-yellow)', priority: 1 });
  }
  const now = new Date();
  for (const s of input.sessions) {
    if (s.status === 'done' || !sameLocalDay(s.scheduledAt, now)) continue;
    if ((out.get(s.clientId) ?? []).some((x) => x.text.startsWith('сегодня в'))) continue;
    add(s.clientId, { text: `сегодня в ${hhmm(s.scheduledAt)}`, tone: 'var(--c-blue)', priority: 1 });
  }
  for (const [id, list] of out) out.set(id, list.sort((a, b) => b.priority - a.priority));
  return out;
}


/**
 * Три мини-блина под именем (референс — три шкалы на главной WHOOP; 09.10.2026): тренировки
 * за неделю — красный, сон сегодня — синий, еда — жёлтый. Весь список читается за секунду:
 * у кого что просело. Нет данных — блин бледный и «—», место не пляшет. Блин — круг с
 * отверстием, как настоящий диск; текст — тушью (Quiet Status), цвет — только у блина.
 */
function ClientGauges({ week, sleep, food }: {
  week: number | null;
  sleep: number | null;
  food: { flag: string; daysSinceLast: number } | null;
}) {
  const foodText = !food ? 'еда —' : food.flag === 'silent' ? `еда: ${food.daysSinceLast} дн. нет` : food.flag === 'lowProtein' ? 'мало белка' : 'еда ✓';
  const items = [
    { tone: 'red', on: week != null && week > 0, warn: false, text: week != null ? `${week} трен.` : 'трен. —', spoken: week != null ? `тренировок на неделе: ${week}` : 'тренировок нет данных' },
    { tone: 'blue', on: sleep != null, warn: sleep != null && sleep <= 2, text: sleep != null ? `сон ${sleep}/5` : 'сон —', spoken: sleep != null ? `сон сегодня ${sleep} из 5` : 'самочувствие сегодня не отмечено' },
    { tone: 'yellow', on: !!food && food.flag !== 'silent', warn: food?.flag === 'silent', text: foodText, spoken: food ? `питание: ${foodText.replace('✓', 'ведёт')}` : 'питание не ведёт' },
  ];
  return (
    <span className="cg" role="img" aria-label={items.map((i) => i.spoken).join(', ')}>
      {items.map((i) => (
        <span key={i.tone} className={`cg-item${i.on ? '' : ' off'}${i.warn ? ' warn' : ''}`} aria-hidden>
          <i className={`cg-plate ${i.tone}`} />
          {i.text}
        </span>
      ))}
    </span>
  );
}

/**
 * Поводы под именем — строками с точкой смыслового тона, как в «Нужно внимание», а не
 * таблетками (DESIGN.md, Lists → Reasons): таблетки читались кнопками. Один самый срочный,
 * остальное — числом: с двумя строка клиента занимала треть экрана, и на 15 клиентов список
 * превращался в пять экранов расшифровки (разбор 12.10.2026). Остальные — в карточке клиента.
 */
function SignalLines({ list }: { list: Signal[] }) {
  if (!list.length) return null;
  const shown = list.slice(0, 1);
  return (
    <div style={{ marginTop: 4 }}>
      {shown.map((sig, j) => (
        <div
          key={sig.text}
          style={{ position: 'relative', paddingLeft: 12, marginTop: j ? 2 : 0, fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-dim)', lineHeight: 1.35, overflowWrap: 'anywhere' }}
        >
          <span aria-hidden style={{ position: 'absolute', left: 0, top: '0.5em', width: 6, height: 6, borderRadius: 999, background: sig.tone }} />
          {sig.text}
          {j === shown.length - 1 && list.length > 1 && <span style={{ color: 'var(--text-mute)', fontWeight: 500, whiteSpace: 'nowrap' }}> · и ещё {pluralRu(list.length - 1, 'повод', 'повода', 'поводов')}</span>}
        </div>
      ))}
    </div>
  );
}

const STATUS_DOT: Record<string, string> = {
  ready: 'var(--ready)',
  partial: 'var(--partial)',
  fatigued: 'var(--fatigued)',
};

export function ClientsScreen() {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const theme = useApp((s) => s.theme);
  const [search, setSearch] = useState('');
  // кнопка бота «Добавить клиента» (новому тренеру без клиентов): ?add=1 — сразу добавление
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('add')) show('invite');
  }, [show]);
  // по умолчанию — «нужно внимание»: у тренера с 20 клиентами наверху те, кому он нужен
  // (разбор Impeccable 05.10); при равных — как отдаёт сервер, недавние сверху
  const [sortBy, setSortBy] = useState<SortBy>('attention');

  const { data: clients = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['clients', search],
    queryFn: () => api.listClients(search),
  });
  const activeCount = clients.length;
  // всего клиентов без учёта поиска (тот же кэш, что на «Сегодня»): от него — показывать ли поиск
  const { data: allClients = [] } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients('') });
  const many = allClients.length >= SEARCH_FROM || !!search;
  // тот же запрос, что на «Сегодня»: «были на неделе» — в подписи под заголовком
  const { data: day } = useQuery({ queryKey: ['coach-day'], queryFn: () => api.getCoachDay(), enabled: clients.length > 0 && !search });
  // сигналы «кому нужно внимание» — те же запросы и ключи, что на «Сегодня»
  const hasClients = clients.length > 0;
  const { data: analytics } = useQuery({ queryKey: ['coach-analytics'], queryFn: () => api.getCoachAnalytics(), enabled: hasClients });
  const { data: feel = [] } = useQuery({ queryKey: ['checkins-today'], queryFn: () => api.getTodayCheckIns(), enabled: hasClients });
  const { data: food = [] } = useQuery({ queryKey: ['nutrition-analytics'], queryFn: () => api.getNutritionAnalytics(), enabled: hasClients });
  const { data: sessions = [] } = useQuery({ queryKey: ['schedule'], queryFn: () => api.getSchedule(), enabled: hasClients });
  // новое в переписке — первым поводом под именем: клиент ждёт ответа
  const { data: chatInfo } = useQuery({ queryKey: ['chat-unread'], queryFn: () => api.getChatUnread(), enabled: hasClients, refetchInterval: 60_000 });
  const signals = useMemo(() => {
    const map = buildSignals({ analytics, feel, food, sessions });
    for (const [id, n] of Object.entries(chatInfo?.byClient ?? {})) {
      const sig: Signal = { text: n === 1 ? 'новое сообщение в чате' : `${pluralRu(n, 'новое сообщение', 'новых сообщения', 'новых сообщений')} в чате`, tone: 'var(--c-yellow)', priority: 2 };
      map.set(id, [sig, ...(map.get(id) ?? [])]);
    }
    return map;
  }, [analytics, feel, food, sessions, chatInfo]);

  /**
   * Имена для перелёта ставим только на нажатую строку, а не на все: каждое
   * имя — отдельный снимок при каждом переходе, и на слабых Android список из
   * полусотни клиентов заметно тормозил бы смену вкладок. Ставим прямо в DOM
   * перед переходом (снимок «до» делается на следующем кадре), а обратно —
   * по запомненному последнему открытому клиенту.
   */
  function openClient(clientId: string) {
    flownClientId = clientId;
    const ring = document.querySelector<HTMLElement>(`[data-vt-ring="${clientId}"]`);
    const name = document.querySelector<HTMLElement>(`[data-vt-name="${clientId}"]`);
    if (ring) ring.style.viewTransitionName = vtName('ring', clientId);
    if (name) name.style.viewTransitionName = vtName('name', clientId);
    go(`/clients/${clientId}`);
  }

  // сервер уже отдаёт по умолчанию «недавние» (createdAt desc) — сортируем на клиенте
  // только когда тренер явно выбрал другой порядок
  const sortedClients = useMemo(() => {
    if (sortBy === 'name') return [...clients].sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
    if (sortBy === 'readiness') return [...clients].sort((a, b) => (b.avgReadiness ?? -1) - (a.avgReadiness ?? -1));
    if (sortBy === 'attention') {
      const weight = (id: string) => (signals.get(id) ?? []).reduce((w, x) => w + x.priority * 10, 0);
      return [...clients].sort((a, b) => weight(b.id) - weight(a.id));
    }
    return clients;
  }, [clients, sortBy, signals]);

  return (
    <>
      <Header />
      <div className="screen">
        {/* шапка как у клиента в «Я» («Рома»): подпись сверху, крупный заголовок, справа —
            «Добавить» подписанной таблеткой. Круглый «+» без подписи читался «а что он добавит?»
            (DESIGN.md: «+» без подписи главным действием не бывает). Пока клиентов мало, главная —
            красная «Добавить клиента» под списком, и вторая наверху не нужна. */}
        {/* подпись — своей строкой: рядом с «Добавить» на 320px она рвалась на две */}
        <p style={{ margin: '10px 0 4px', fontSize: 13, color: 'var(--text-mute)', fontWeight: 500 }}>
          {isLoading && !search ? '\u00a0' : `${activeCount} ${plural(activeCount, 'активный', 'активных', 'активных')}${day ? ` · ${day.activeClients} ${plural(day.activeClients, 'был', 'были', 'были')} на неделе` : ''}`}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
          <h1 className="display" style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, margin: 0, minWidth: 0 }}>Клиенты</h1>
          {allClients.length >= FEW_CLIENTS && (
            <Button variant="surface" onClick={() => show('invite')} aria-label="Добавить клиента" style={{ minHeight: 44, padding: '0 16px', flexShrink: 0 }}>
              <Icon name="plus" size={16} strokeWidth={2.4} />
              Добавить
            </Button>
          )}
        </div>

        {/* записи на сегодня и дни рождения переехали во вкладку «Сегодня» */}
        {/* search (каталог, расписание и аналитика переехали в нижние вкладки) */}
        {/* поиск и порядок — когда клиентов много: при трёх-пяти весь список и так на экране,
            а пять лишних кнопок над ним только мешали («меньше кнопок», 04.10.2026) */}
        {many && <SearchField value={search} onChange={setSearch} placeholder="Поиск клиента" style={{ marginBottom: 14 }} />}

        {many && clients.length > 1 && (
          <ScrollRow gap={6} style={{ marginBottom: 12 }}>
            {SORT_OPTIONS.map((o) => (
              <Chip key={o.key} label={o.label} active={sortBy === o.key} onClick={() => setSortBy(o.key)} />
            ))}
          </ScrollRow>
        )}

        {/* пояснение «Справа — готовность мышц из 100…» ушло (08.10.2026): готовность в кольце —
            «63%», как на главной клиента и в «Теле», а неделя точками подписана для диктора */}
        {/* Единый список: одна поверхность, строки внутри — вместо стопки
            одинаковых карточек, из-за которой экран читался как набор блоков */}
        {/* подпись столбца над кольцами — одно слово, как в таблице (свежий разбор 08.10.2026:
            кольцо «63%» без подписи не читалось); диктор слышит «готовность» в каждой строке */}
        {sortedClients.length > 0 && (
          <div aria-hidden style={{ textAlign: 'right', fontSize: 12, fontWeight: 700, color: 'var(--text-mute)', padding: '0 6px 6px', letterSpacing: '0.02em' }}>
            готовность
          </div>
        )}
        {(isLoading || sortedClients.length > 0) && (
        <ListCard className="stagger-in">
          {isLoading && clients.length === 0 && [1, 2, 3].map((i) => (
            <ListRow key={`skeleton-${i}`} first={i === 1} style={{ opacity: 0.5 }}>
              <div style={{ width: 44, height: 44, borderRadius: 13, background: 'var(--surface-2)' }} />
              <div style={{ flex: 1 }}>
                <div style={{ height: 13, width: '55%', borderRadius: 6, background: 'var(--surface-2)', marginBottom: 7 }} />
                <div style={{ height: 10, width: '35%', borderRadius: 5, background: 'var(--surface-2)' }} />
              </div>
            </ListRow>
          ))}
          {sortedClients.map((c, i) => {
            const st = readinessStatus(c.avgReadiness);
            return (
              <ListRow key={c.id} first={i === 0} onClick={() => openClient(c.id)}>
                {/* точки состояния у аватара нет: готовность уже в кольце справа — два знака об одном */}
                <Avatar name={c.fullName} src={c.avatarFileId ? photoUrl(c.avatarFileId) : null} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* имя и кольцо перелетают в шапку профиля (lib/transitions.ts) */}
                  <div data-vt-name={c.id} style={{ fontSize: 'var(--t-lg)', fontWeight: 700, letterSpacing: 'var(--tr-snug)', viewTransitionName: c.id === flownClientId ? vtName('name', c.id) : undefined, width: 'fit-content', maxWidth: '100%' }}>
                    {c.fullName}
                    {c.self && (
                      <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 999, background: 'var(--surface-2)', color: 'var(--text-mute)', fontSize: 12, fontWeight: 700, verticalAlign: 'middle' }}>
                        это вы
                      </span>
                    )}
                  </div>
                  <div style={{ overflowWrap: 'break-word', fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
                    {[c.anketa?.trainFormat ? TRAIN_FORMAT_INFO[c.anketa.trainFormat].label.toLowerCase() : null, c.primaryGoal, c.lastVisit].filter(Boolean).join(' · ') || 'цель не задана'}
                  </div>
                  <ClientGauges
                    week={c.weekDays ? c.weekDays.reduce((a, b) => a + b, 0) : null}
                    sleep={feel.find((f) => f.clientId === c.id)?.sleep ?? null}
                    food={food.find((f) => f.clientId === c.id) ?? null}
                  />
                  <SignalLines list={c.pause
                    // на паузе (болеет, отпуск) — не «пропал»: вместо тревог — причина и срок
                    ? [{ text: `пауза: ${PAUSE_INFO[c.pause.reason].short} ${pauseUntil(c.pause.until)}`, tone: 'var(--c-blue)', priority: 1 },
                      ...(signals.get(c.id) ?? []).filter((x) => !/без тренировок|еду не пишет|сегодня в/.test(x.text))]
                    // сон и еда уже в мини-блинах выше — повод строкой не повторяем
                    : (signals.get(c.id) ?? []).filter((x) => !/плохой сон сегодня|еду не пишет|мало белка/.test(x.text))} />
                </div>
                {/* готовность кольцом: цифра одна и та же, но видно «сколько до полной»;
                    под ним — неделя точками Пн–Вс (как активность за 7 дней у Hevy Coach) */}
                <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                <div data-vt-ring={c.id} style={{ flexShrink: 0, viewTransitionName: c.id === flownClientId ? vtName('ring', c.id) : undefined }}>
                  <Ring
                    value={c.avgReadiness ?? 0}
                    size={46}
                    stroke={4}
                    // светофором, как готовность на главной клиента (решение владельца 06.10: «светофором»)
                    color={readinessColor(c.avgReadiness, theme)}
                    track="var(--surface-2)"
                  >
                    <span
                      className="num"
                      aria-label={c.avgReadiness != null ? `готовность ${c.avgReadiness}%` : 'готовность: нет данных'}
                      style={{ fontSize: (c.avgReadiness ?? 0) >= 100 ? 12 : 14, fontWeight: 800, color: 'var(--text)' }}
                    >
                      {c.avgReadiness != null ? <><CountUp value={c.avgReadiness} /><span style={{ fontSize: 'max(11px, 0.72em)' }}>%</span></> : '—'}
                    </span>
                  </Ring>
                </div>
                </div>
              </ListRow>
            );
          })}
        </ListCard>
        )}

        {isError && clients.length === 0 && <LoadError error={error} what="клиентов" onRetry={() => void refetch()} />}
        {!isLoading && !isError && clients.length === 0 && (
          <EmptyState
            icon={search ? 'search' : 'users'}
            photo={search ? undefined : heroCoachClient}
            title={search ? 'Никого не нашлось' : 'Пока нет клиентов'}
            description={
              search
                ? 'Попробуйте другой запрос или очистите поиск.'
                : 'Добавьте первого клиента — по ссылке-приглашению или вручную. Дальше можно вести тренировки и прогресс.'
            }
          />
        )}

        {/* Одно главное действие и второстепенные рядом — вместо стопки из
            четырёх одинаковых кнопок, где ничего не выделено. Реферальная
            карточка уехала во вкладку «Я», там ей и место. */}
        {/* Пока клиентов мало, «Добавить» — главное действие экрана. Когда база
            набрана, каждый день жмут не его, а «Сегодня → Начать», и большая
            светящаяся кнопка только отвлекала бы — она встаёт в ряд с остальными. */}
        {allClients.length < FEW_CLIENTS && !search && (
          <Button full style={{ marginTop: 'var(--s-4)', minHeight: 52, fontSize: 'var(--t-md)' }} onClick={() => show('invite')}>
            <Icon name="plus" size={18} /> Добавить клиента
          </Button>
        )}

        {clients.length > 0 && (
          // сетка, а не ряд: кнопки делят ширину поровну, а если на узком
          // экране не влезут — переносятся вниз, а не уезжают за край
          <div
            style={{
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: 'var(--s-2)',
              marginTop: allClients.length < FEW_CLIENTS ? 'var(--s-2)' : 'var(--s-4)',
            }}
          >
            {/* «Совместная» отсюда ушла: это способ начать тренировку, и он живёт
                там же, где остальные старты, — в шторке «+» внизу */}
            <button onClick={() => show('broadcast')} style={secondaryAction}>
              <Icon name="megaphone" size={16} />
              Рассылка
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Второстепенное действие: тише главной кнопки, но крупнее ссылки. */
const secondaryAction: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  whiteSpace: 'nowrap',
  minHeight: 46,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 'var(--s-2)',
  borderRadius: 'var(--r-md)',
  border: '1px solid var(--line-2)',
  background: 'var(--surface)',
  color: 'var(--text-dim)',
  fontSize: 'var(--t-sm)',
  fontWeight: 700,
};

/** Последний открытый из списка клиент — его строке нужны имена перелёта на обратном пути. */
let flownClientId: string | null = null;

/** С какого числа клиентов «Добавить» перестаёт быть главной кнопкой экрана и уезжает в шапку. */
const FEW_CLIENTS = 3;
/** С какого числа клиентов над списком появляются поиск и порядок. */
const SEARCH_FROM = 6;

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

