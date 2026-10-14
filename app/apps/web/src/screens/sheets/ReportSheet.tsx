import type React from 'react';
import { useEffect, useState } from 'react';
import type { WorkoutReport, MuscleReadiness } from '@fit/shared';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram, haptics, canShareToStory, shareToStory } from '../../platform/telegram.js';
import { useBotUsername } from '../../components/BotMoveCard.js';
import { Panel, Card, Pill, Button, SectionTitle, Sheet, ListCard, ListRow } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { MuscleMap, ReadinessLegend } from '../../components/MuscleMap.js';
import { useApp } from '../../store/app.js';
import { api } from '../../api/index.js';
import { renderReportCard } from '../../lib/reportCard.js';
import { useCountUp } from '../../lib/motion.js';
import { APP_NAME } from '@fit/shared';
import { pluralRu, tonnageComparison, averageReadiness, type Momentum, type DuelScore } from '@fit/domain';
import { PastSelfSummary } from '../../components/PastSelf.js';
import { useQuery } from '@tanstack/react-query';
import { ChalkWeek } from '../../components/ChalkHome.js';
import { habitsCount } from '../../components/Habits.js';
import { useMyClient } from '../../lib/me.js';
import { Confetti } from '../../components/Confetti.js';
import { NewAchievements, useFreshAchievements } from '../../components/Medals.js';

/**
 * Итог тренировки: что уходит клиенту в Telegram (тоннаж, PR, стрик, остаток пакета).
 *
 * Сервер шлёт итог в Telegram тому, чья это тренировка (клиенту), — и тогда,
 * когда её завершил сам клиент или занимающийся сам. Им писать «отчёт клиенту»
 * бессмысленно: клиент — это они; поэтому им те же факты, но на «ты».
 */
export function ReportSheet() {
  const bot = useBotUsername();
  const { ctx, close } = useOverlay();
  const report = ctx.report as WorkoutReport | undefined;
  const duel = (ctx.duel as DuelScore | null | undefined) ?? null;
  if (!report) return null;
  const rep: WorkoutReport = report;
  const theme = useApp((st) => st.theme);
  const toast = useApp((s) => s.toast);
  const forClient = useApp((s) => s.viewRole === 'client');
  // новые достижения — только самому клиенту: тренер видит итог чужой тренировки
  // своя карточка — только у клиента: у тренера её нет (сервер ответит CLIENT_NOT_FOUND)
  const { data: myCard } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: forClient });
  const freshAch = useFreshAchievements(forClient ? myCard?.id ?? null : null);
  const [sendingCard, setSendingCard] = useState(false);
  async function sendCard() {
    setSendingCard(true);
    try {
      const blob = await renderReportCard(rep);
      const r = await api.shareReportCard(blob, rep.text.slice(0, 200));
      toast(r.sent ? (forClient ? 'Открытка отправлена тебе в Telegram ✓' : 'Открытка отправлена вам в Telegram ✓') : 'Не удалось отправить');
    } catch (e) {
      toast(e instanceof Error && e.message === 'NO_TELEGRAM'
        ? (forClient ? 'Подключи Telegram, чтобы получить открытку' : 'Подключите Telegram, чтобы получить открытку')
        : 'Не удалось отправить');
    } finally {
      setSendingCard(false);
    }
  }
  // «В историю» Telegram — как карточки-итоги Hevy: открытка 9:16 → склад медиа → редактор историй
  const [storyBusy, setStoryBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  async function toStory() {
    setStoryBusy(true);
    try {
      const blob = await renderReportCard(rep, { story: true });
      const r = await api.shareReportCard(blob, undefined, true);
      if (!r.fileId) throw new Error('NO_FILE');
      shareToStory(`${window.location.origin}/api/media/${encodeURIComponent(r.fileId)}`, `Тренировка в ${APP_NAME} 💪`);
    } catch {
      toast('Не удалось подготовить историю');
    } finally {
      setStoryBusy(false);
    }
  }
  // раньше стояло прямо в теле компонента — срабатывало на КАЖДЫЙ ре-рендер
  // (любое обновление где-то выше по дереву), а не один раз при открытии отчёта
  useEffect(() => {
    if (report.prs.length > 0) haptics.success();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // «До» — все мышцы свежие; через полсекунды подставляем реальные значения,
  // и заливка на карте перетекает в красный (у фигур transition на fill).
  const fresh: MuscleReadiness[] = (report.muscles ?? []).map((m) => ({ ...m, score: 100, status: 'ready' }));
  const [shown, setShown] = useState<MuscleReadiness[]>(fresh);
  useEffect(() => {
    if (!report.muscles?.length) return;
    const t = setTimeout(() => setShown(report.muscles!), 500);
    return () => clearTimeout(t);
  }, [report.muscles]);

  return (
    /* Эмодзи в заголовке экрана — единственный такой на всё приложение;
       остальные заголовки набраны шрифтом. Радость тут и так есть: конфетти
       на рекорде. */
    <Panel
      open
      onClose={close}
      title={forClient ? 'Итог' : 'Тренировка завершена'}
      subtitle={forClient ? undefined : 'отчёт клиенту'}
      // Конец тренировки — один шаг: «Готово» всегда под пальцем внизу экрана, а три способа
      // поделиться (в чат, в историю, открытка себе) — за одной кнопкой. Раньше под итогом стояли
      // четыре кнопки подряд, и до «На главную» надо было долистать (разбор Impeccable 05.10).
      footer={(
        <>
          <Button variant="surface" style={{ flex: 1, minHeight: 52 }} onClick={() => { haptics.selection(); setShareOpen(true); }}>
            <Icon name="send" size={16} />
            Поделиться
          </Button>
          <Button style={{ flex: 1.4, minHeight: 52, fontSize: 15 }} onClick={close}>
            Готово
          </Button>
        </>
      )}
    >
      {(report.prs.length > 0 || (report.facts ?? []).some((f) => f.startsWith('Первая тренировка')) || freshAch.length > 0) && <Confetti />}
      {/* новое достижение — первым: самый «дофаминовый» момент тренировки (владелец 06.10.2026) */}
      {forClient && <NewAchievements list={freshAch} />}
      {/* клиенту — как в «Роме»: большая галочка, три плитки, рекорды зелёной карточкой */}
      {forClient && <ClientSummary report={rep} duel={duel} />}
      {/* KPI row */}
      {!forClient && <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Kpi value={`${report.doneSets}/${report.totalSets}`} label="подходы" />
        <CountUpKpi target={report.tonnageKg} label="кг тоннаж" />
        {report.durationMinutes != null && <CountUpKpi target={report.durationMinutes} label="минут" />}
        {report.calories != null && <CountUpKpi target={report.calories} label="ккал" prefix="~" />}
      </div>}
      {/* тренеру — тот же счёт обычными словами: сегодня против прошлого раза */}
      {!forClient && duel && duel.win + duel.tie + duel.loss > 0 && <PastSelfSummary score={duel} forClient={false} />}

      {/* PRs */}
      {!forClient && report.prs.length > 0 && (
        <Card style={{ background: 'var(--surface-2)', boxShadow: 'none', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13, marginBottom: 8 }}>
            <Icon name="trophy" size={15} />
            Личные рекорды
          </div>
          {report.prs.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{p.exercise}</span>
              {/* «максимум на раз» словами, а не e1RM (разбор 04.10: аббревиатуры без расшифровки) */}
              <span className="mono" style={{ fontWeight: 800, fontSize: 14 }}>≈ {p.e1rm} кг на раз</span>
              {p.prevE1rm != null && (
                <Pill color="var(--ready)" bg="var(--surface-2)">+{p.e1rm - p.prevE1rm}</Pill>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* streak */}
      {!forClient && report.streakWeeks > 1 && (
        <Card style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, padding: 12 }}>
          <span style={{ color: 'var(--partial)', display: 'grid', placeItems: 'center' }}><Icon name="flame" size={24} /></span>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>{report.streakWeeks} нед. подряд</div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>серия не прерывается — так держать</div>
          </div>
        </Card>
      )}

      {/* Что поработало — светофором: сначала всё зелёное, через полсекунды поработавшие мышцы
          становятся охрой и кирпичом — по тому, насколько устали */}
      {report.muscles && report.muscles.length > 0 && (
        <>
          <SectionTitle>Что поработало</SectionTitle>
          <Card style={{ padding: '10px 8px' }}>
            <MuscleMap readiness={shown} sex={null} theme={theme} />
            <ReadinessLegend theme={theme} />
          </Card>
        </>
      )}

      {report.recovery && (
        <Card style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, padding: 12 }}>
          <span style={{ color: 'var(--ready)', display: 'grid', placeItems: 'center' }}><Icon name="refresh" size={22} /></span>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            {report.recovery.replace(/^🔄\s*/, '')}
          </div>
        </Card>
      )}

      {/* telegram status */}
      <Card style={{ padding: 12 }}>
        {/* клиенту текст сообщения не дублируем: те же цифры уже крупно наверху */}
        {!forClient && <div style={{ fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'pre-line', lineHeight: 1.5 }}>{report.text}</div>}
        <div style={{ marginTop: forClient ? 0 : 10, display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: report.sentToTelegram ? 'var(--ready)' : 'var(--text-mute)' }}>
          {report.sentToTelegram && <Icon name="check" size={14} strokeWidth={2.4} />}
          {forClient
            // не ушло — значит, бот сейчас не смог написать; сама тренировка при этом сохранена
            ? report.sentToTelegram ? 'Итог отправлен тебе в Telegram' : 'Тренировка сохранена в истории'
            : report.sentToTelegram ? 'Отчёт отправлен клиенту в Telegram' : 'Клиент получит отчёт, когда подключит Telegram'}
        </div>
      </Card>

      <Sheet local open={shareOpen} onClose={() => setShareOpen(false)} title="Поделиться">
        <ListCard style={{ background: 'var(--surface-2)' }}>
          {/* вирусная петля: результат уходит в чаты с подписью приложения */}
          <ShareRow
            first
            icon="send"
            title="В чат Telegram"
            hint={forClient ? 'друзьям или в свой канал — текстом' : 'итог тренировки текстом'}
            onClick={() => { setShareOpen(false); shareToTelegram(`https://t.me/${bot}`, `${report.text}\n\n— записано в ${APP_NAME}`); }}
          />
          {forClient && canShareToStory() && (
            <ShareRow
              icon="camera"
              title={storyBusy ? 'Готовлю картинку…' : 'В историю Telegram'}
              hint="картинка с итогом во весь экран"
              onClick={() => { if (storyBusy) return; setShareOpen(false); void toStory(); }}
            />
          )}
          {/* карточка-картинка: канвас на клиенте → sendPhoto себе в Telegram (Ф4.4.7) */}
          <ShareRow
            icon="trophy"
            title={sendingCard ? 'Отправляем…' : 'Открытка с результатом'}
            hint={forClient ? 'придёт тебе в Telegram — перешли кому хочешь' : 'придёт вам в Telegram — перешлите клиенту'}
            onClick={() => { if (sendingCard) return; setShareOpen(false); void sendCard(); }}
          />
        </ListCard>
      </Sheet>
    </Panel>
  );
}

/** Способ поделиться — строкой списка, как пункты меню тренировки: значок, что и куда. */
function ShareRow({ icon, title, hint, onClick, first }: { icon: IconName; title: string; hint: string; onClick: () => void; first?: boolean }) {
  return (
    <ListRow first={first} onClick={onClick}>
      <span
        style={{
          width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center',
          background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text-dim)',
        }}
      >
        <Icon name={icon} size={17} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{title}</div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{hint}</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: 10, textAlign: 'center' }}>
      <div className="display mono" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>{label}</div>
    </Card>
  );
}

function CountUpKpi({ target, label, prefix = '' }: { target: number; label: string; prefix?: string }) {
  const value = useCountUp(target);
  return <Kpi value={`${prefix}${value}`} label={label} />;
}

/** Неделя с отмеченным сегодняшним днём: не считал — считаем сами, посчитал — не трогаем. */
function withTodayDone(m: Momentum): Momentum {
  const start = new Date(`${m.week.start}T12:00:00`);
  const now = new Date();
  const i = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() - start.getTime()) / 86_400_000);
  if (i < 0 || i > 6 || (m.week.days[i] ?? 0) > 0) return m;
  const days = [...m.week.days];
  days[i] = 1;
  return { ...m, week: { ...m.week, days, done: m.week.done + 1 } };
}

/** Итог клиенту: неделя мелом, три плитки (минуты, подходы, тонны), рекорды. */
/** Вехи серии недель: первые недели празднуем каждую, дальше — круглые (Strava: 2–5, 10, 15, 25…). */
const STREAK_MILESTONES = new Set([2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 52, 78, 104, 156]);

function ClientSummary({ report, duel }: { report: WorkoutReport; duel: DuelScore | null }) {
  const all = report.doneSets >= report.totalSets;
  // заголовок по доле сделанного: «Почти всё» после 1 подхода из 11 обманывало (разбор 08.10.2026)
  const share = report.totalSets ? report.doneSets / report.totalSets : 1;
  const most = all || share >= 0.75;
  const milestone = report.firstOfWeek === true && STREAK_MILESTONES.has(report.streakWeeks);
  const fun = tonnageComparison(report.tonnageKg);
  const tons = Math.round(report.tonnageKg / 100) / 10;
  // неделя мелом, как на главной: сегодняшняя черта пишется на глазах — это и есть «сделано»
  // (разбор Impeccable 04.10: «Итог» был чужим — галочка, золото, машинки; пик тренировки — в мире)
  const { clientId } = useMyClient();
  const { data: momentum } = useQuery({ queryKey: ['momentum', clientId], queryFn: () => api.getMomentum(clientId), enabled: !!clientId });
  const { data: habitsState } = useQuery({ queryKey: ['habits', clientId], queryFn: () => api.getHabits(clientId), enabled: !!clientId });
  const { data: readiness = [] } = useQuery({ queryKey: ['readiness', clientId], queryFn: () => api.getReadiness(clientId), enabled: !!clientId });
  const avg = averageReadiness(readiness.map((r) => r.score));
  // сегодняшняя тренировка уже сделана — черта на сегодняшней плашке, даже если сервер
  // ещё не успел её посчитать (итог открывается сразу после сохранения)
  const week = momentum ? withTodayDone(momentum) : null;
  return (
    <>
      {/* сделано всё или почти — зелёная плашка «сделано», как карточка «Тренировка сделана» для
          отправки; меньше — честно и без заливки: начало положено */}
      <div className={most ? 'report-head done' : 'report-head'}>
        <h2 className="display">{all ? 'Тренировка закончена' : most ? 'Почти всё' : 'Начало положено'}</h2>
        <p>{all ? `${report.doneSets} ${word(report.doneSets, 'подход', 'подхода', 'подходов')} — все по плану` : `${report.doneSets} из ${report.totalSets} ${word(report.totalSets, 'подхода', 'подходов', 'подходов')}${most ? '' : ' — остальное в следующий раз'}`}</p>
      </div>
      <div style={{ textAlign: 'center', padding: '0 0 4px' }}>
        {milestone ? (
          // веха серии — на первой тренировке недели (как у Hevy и Strava: 2–5 недель, потом 10, 15, 25…);
          // зелёным, как медали «недели подряд» в наградах (белый на заливке «Сегодня сделано» держит 4,5:1)
          <div
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8, margin: '10px 0 0', padding: '8px 14px', borderRadius: 999,
              fontWeight: 800, fontSize: 14, color: '#fff', background: 'var(--hero-green)',
              animation: 'badge-pop .6s var(--ease-quick) .5s both',
            }}
          >
            <Icon name="flame" size={17} />
            {report.streakWeeks} {word(report.streakWeeks, 'неделя', 'недели', 'недель')} подряд — новая веха!
          </div>
        ) : report.streakWeeks > 1 && (
          <p style={{ color: 'var(--text-mute)', margin: '6px 0 0', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Icon name="flame" size={14} /> {report.streakWeeks} нед. подряд — серия не прерывается
          </p>
        )}
      </div>
      {/* сегодня против прошлого раза: в скольких упражнениях впереди себя прошлого */}
      {duel && duel.win + duel.tie + duel.loss + duel.first > 0 && <PastSelfSummary score={duel} forClient />}
      {week && (
        <div className="report-week">
          <ChalkWeek m={week} habits={habitsCount(habitsState)} recovery={avg} />
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, margin: '12px 0' }}>
        {/* цифры добегают с нуля — момент «вот что я сделал» чувствуется, а не просто читается */}
        <Tile value={report.durationMinutes != null ? <Count value={report.durationMinutes} /> : '—'} label={report.durationMinutes != null ? word(report.durationMinutes, 'минута', 'минуты', 'минут') : 'минут'} />
        <Tile value={<Count value={report.doneSets} />} label={`${word(report.doneSets, 'подход', 'подхода', 'подходов')} из ${report.totalSets}`} />
        {/* «0,2 тонны», «1 тонна», «5 тонн» — раньше было «1 минут», «1 подходов», «0,2 тонн» */}
        <Tile value={<Count value={tons} />} label={`${Number.isInteger(tons) ? word(tons, 'тонна', 'тонны', 'тонн') : 'тонны'} за тренировку`} />
      </div>
      {/* тоннаж понятным сравнением (как шуточные сравнения в итогах Hevy) — «6,2 т» не впечатляют,
          «2 легковушки» — да; словами, без эмодзи-картинки (эмодзи у мира иконками не служат) */}
      {fun && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 12px', padding: '10px 14px', borderRadius: 16, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', fontSize: 14, fontWeight: 600, lineHeight: 1.35, animation: 'rise-in .5s var(--ease-out) .6s both' }}>
          <Icon name="dumbbell" size={18} style={{ flexShrink: 0, color: 'var(--text-dim)' }} />
          <span>За тренировку поднято больше, чем {fun.text}</span>
        </div>
      )}
      {/* факты из настоящих цифр (как итоги Apple Workout Buddy, но без выдумок) */}
      {(report.facts ?? []).length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 12px' }}>
          {(report.facts ?? []).map((f, i) => (
            <span key={f} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 999, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', fontSize: 13, fontWeight: 700, animation: `rise-in .5s var(--ease-out) ${0.7 + i * 0.12}s both` }}>
              <Icon name="check" size={14} style={{ color: 'var(--text-dim)' }} />
              {f}
            </span>
          ))}
        </div>
      )}
      {report.prs.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 17 }}>Новые рекорды</h3>
          {report.prs.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
              <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{p.exercise}</span>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                {p.prevE1rm != null ? `+${String(Math.round((p.e1rm - p.prevE1rm) * 2) / 2).replace('.', ',')} кг` : `${String(p.e1rm).replace('.', ',')} кг`}
              </span>
            </div>
          ))}
          <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--text-mute)' }}>Расчётный максимум на раз выше, чем когда-либо раньше.</p>
        </Card>
      )}
    </>
  );
}

/** Слово к числу без самого числа: 1 подход, 3 подхода, 5 подходов. */
const word = (n: number, one: string, few: string, many: string) => pluralRu(n, one, few, many).replace(/^\S+ /, '');

/** Число, добегающее с нуля; дробное — с запятой. */
function Count({ value }: { value: number }) {
  return <>{String(useCountUp(value, 900)).replace('.', ',')}</>;
}

function Tile({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div style={{ background: 'var(--surface)', borderRadius: 18, padding: '13px 12px', boxShadow: 'var(--card-shadow)', minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 20, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 12.5, color: 'var(--text-mute)', lineHeight: 1.25, marginTop: 4 }}>{label}</span>
    </div>
  );
}
