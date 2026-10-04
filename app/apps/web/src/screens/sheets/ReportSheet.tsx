import type React from 'react';
import { useEffect, useState } from 'react';
import type { WorkoutReport, MuscleReadiness } from '@fit/shared';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram, haptics, canShareToStory, shareToStory } from '../../platform/telegram.js';
import { useBotUsername } from '../../components/BotMoveCard.js';
import { Panel, Card, Pill, Button, SectionTitle } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { MuscleMap } from '../../components/MuscleMap.js';
import { useApp } from '../../store/app.js';
import { api } from '../../api/index.js';
import { renderReportCard } from '../../lib/reportCard.js';
import { useCountUp } from '../../lib/motion.js';
import { APP_NAME } from '@fit/shared';
import { pluralRu, tonnageComparison } from '@fit/domain';

/** Разовый салют при личных рекордах — чистый CSS, без зависимостей. */
function Confetti() {
  const pieces = Array.from({ length: 36 }, (_, i) => i);
  const colors = ['#c8f135', '#ffd23f', '#ff7a5c', '#7ac7ff', '#c99cff'];
  return (
    <div style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, pointerEvents: 'none', zIndex: 900, overflow: 'hidden' }} aria-hidden>
      <style>{`@keyframes cf-fall { 0% { transform: translateY(-6vh) rotate(0deg); opacity: 1; } 100% { transform: translateY(105vh) rotate(720deg); opacity: 0.4; } }`}</style>
      {pieces.map((i) => (
        <span
          key={i}
          style={{
            position: 'absolute',
            top: 0,
            left: `${(i * 137) % 100}%`,
            width: 7 + (i % 3) * 3,
            height: 10 + (i % 4) * 3,
            borderRadius: 2,
            background: colors[i % colors.length],
            animation: `cf-fall ${2.2 + (i % 5) * 0.35}s ease-in ${(i % 7) * 0.12}s 1 forwards`,
          }}
        />
      ))}
    </div>
  );
}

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
  if (!report) return null;
  const rep: WorkoutReport = report;
  const theme = useApp((st) => st.theme);
  const toast = useApp((s) => s.toast);
  const forClient = useApp((s) => s.viewRole === 'client');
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
    <Panel open onClose={close} title={forClient ? 'Итог' : 'Тренировка завершена'} subtitle={forClient ? undefined : 'отчёт клиенту'}>
      {(report.prs.length > 0 || (report.facts ?? []).some((f) => f.startsWith('Первая тренировка'))) && <Confetti />}
      {/* клиенту — как в «Роме»: большая галочка, три плитки, рекорды зелёной карточкой */}
      {forClient && <ClientSummary report={rep} />}
      {/* KPI row */}
      {!forClient && <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Kpi value={`${report.doneSets}/${report.totalSets}`} label="подходы" />
        <CountUpKpi target={report.tonnageKg} label="кг тоннаж" />
        {report.durationMinutes != null && <CountUpKpi target={report.durationMinutes} label="минут" />}
        {report.calories != null && <CountUpKpi target={report.calories} label="ккал" prefix="~" />}
      </div>}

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
              <span className="mono" style={{ fontWeight: 800, fontSize: 14 }}>e1RM {p.e1rm} кг</span>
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

      {/* прогноз восстановления нагруженных мышц */}
      {/* карта тела тушью, как готовность на главной: свежее — густое, забитое — бледнеет */}
      {report.muscles && report.muscles.length > 0 && (
        <>
          <SectionTitle>Что забили</SectionTitle>
          <Card style={{ padding: '10px 8px' }}>
            <MuscleMap readiness={shown} sex={null} theme={theme} />
            <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: 10 }}>
              бледное — нагружено сильнее всего, тёмное — свежее
            </div>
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

      {/* вирусная петля: результат уходит в чаты с подписью приложения */}
      <Button
        full
        variant="surface"
        style={{ marginTop: 10 }}
        onClick={() => shareToTelegram(`https://t.me/${bot}`, `${report.text}\n\n— записано в ${APP_NAME}`)}
      >
        <Icon name="send" size={16} />
        Поделиться результатом
      </Button>
      {forClient && canShareToStory() && (
        <Button full variant="surface" style={{ marginTop: 8 }} disabled={storyBusy} onClick={() => void toStory()}>
          <Icon name="camera" size={16} />
          {storyBusy ? 'Готовлю картинку…' : 'В историю Telegram'}
        </Button>
      )}

      {forClient && (
        <button
          onClick={close}
          style={{ width: '100%', height: 58, marginTop: 14, borderRadius: 18, border: 0, background: 'var(--text)', color: 'var(--bg)', fontSize: 17, fontWeight: 700 }}
        >
          На главную
        </button>
      )}

      {/* карточка-картинка: канвас на клиенте → sendPhoto себе в Telegram (Ф4.4.7) */}
      <Button
        full
        variant="surface"
        style={{ marginTop: 8 }}
        disabled={sendingCard}
        onClick={sendCard}
      >
        <Icon name="camera" size={16} />
        {sendingCard ? 'Отправляем…' : 'Открытка с результатом в Telegram'}
      </Button>
    </Panel>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: 10, textAlign: 'center' }}>
      <div className="display mono" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 3 }}>{label}</div>
    </Card>
  );
}

function CountUpKpi({ target, label, prefix = '' }: { target: number; label: string; prefix?: string }) {
  const value = useCountUp(target);
  return <Kpi value={`${prefix}${value}`} label={label} />;
}

/** Итог клиенту: галочка, три плитки (минуты, подходы, тонны), рекорды — как в «Роме». */
/** Вехи серии недель: первые недели празднуем каждую, дальше — круглые (Strava: 2–5, 10, 15, 25…). */
const STREAK_MILESTONES = new Set([2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 52, 78, 104, 156]);

function ClientSummary({ report }: { report: WorkoutReport }) {
  const all = report.doneSets >= report.totalSets;
  const milestone = report.firstOfWeek === true && STREAK_MILESTONES.has(report.streakWeeks);
  const fun = tonnageComparison(report.tonnageKg);
  const tons = Math.round(report.tonnageKg / 100) / 10;
  return (
    <>
      <div style={{ textAlign: 'center', padding: '12px 0 8px' }}>
        {/* kinetics.colorion.co · «Success Check»: кольцо дорисовывается (.5s), затем галочка (.3s) —
            «сделано» рисуется на глазах, а не просто появляется */}
        <svg width={84} height={84} viewBox="0 0 84 84" aria-hidden style={{ display: 'block', margin: '0 auto 12px', animation: 'badge-pop .7s var(--ease-quick)' }}>
          <circle cx={42} cy={42} r={35} fill="var(--text)" />
          <circle
            cx={42} cy={42} r={40} fill="none" stroke="var(--text)" strokeOpacity={0.35} strokeWidth={3} strokeLinecap="round"
            strokeDasharray={251.3} strokeDashoffset={251.3} transform="rotate(-90 42 42)"
            style={{ animation: 'draw-stroke .5s cubic-bezier(.65,0,.35,1) .1s forwards' }}
          />
          <path
            d="M28 43 l9.5 9.5 l19 -20" fill="none" stroke="var(--bg)" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round"
            strokeDasharray={44} strokeDashoffset={44}
            style={{ animation: 'draw-stroke .3s ease-out .45s forwards' }}
          />
        </svg>
        <h2 className="display" style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{all ? 'Тренировка закончена' : 'Почти всё'}</h2>
        {milestone ? (
          // веха серии — на первой тренировке недели (как у Hevy и Strava: 2–5 недель, потом 10, 15, 25…)
          <div
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8, margin: '10px 0 0', padding: '8px 14px', borderRadius: 999,
              fontWeight: 800, fontSize: 14.5, color: '#1a1206',
              background: 'linear-gradient(110deg, #ffb547 0%, #ffd56b 40%, #fff1b8 50%, #ffd56b 60%, #ffb547 100%)',
              backgroundSize: '250% 100%', animation: 'badge-pop .6s var(--ease-quick) .5s both, sheen 2.4s ease-in-out 1.1s 2',
            }}
          >
            <Icon name="flame" size={17} />
            {report.streakWeeks} {word(report.streakWeeks, 'неделя', 'недели', 'недель')} подряд — новая веха!
          </div>
        ) : report.streakWeeks > 1 && (
          <p style={{ color: 'var(--text-mute)', margin: '6px 0 0', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Icon name="flame" size={14} style={{ color: 'var(--partial)' }} /> {report.streakWeeks} нед. подряд — серия не прерывается
          </p>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, margin: '12px 0' }}>
        {/* цифры добегают с нуля — момент «вот что я сделал» чувствуется, а не просто читается */}
        <Tile value={report.durationMinutes != null ? <Count value={report.durationMinutes} /> : '—'} label={report.durationMinutes != null ? word(report.durationMinutes, 'минута', 'минуты', 'минут') : 'минут'} />
        <Tile value={<Count value={report.doneSets} />} label={`${word(report.doneSets, 'подход', 'подхода', 'подходов')} из ${report.totalSets}`} />
        {/* «0,2 тонны», «1 тонна», «5 тонн» — раньше было «1 минут», «1 подходов», «0,2 тонн» */}
        <Tile value={<Count value={tons} />} label={`${Number.isInteger(tons) ? word(tons, 'тонна', 'тонны', 'тонн') : 'тонны'} за тренировку`} />
      </div>
      {/* тоннаж понятным сравнением (как шуточные сравнения в итогах Hevy) — «6,2 т» не впечатляют, «4 машины» — да */}
      {fun && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 12px', padding: '10px 14px', borderRadius: 16, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', fontSize: 14.5, fontWeight: 600, lineHeight: 1.35, animation: 'rise-in .5s var(--ease-out) .6s both' }}>
          <span aria-hidden style={{ fontSize: 26, lineHeight: 1 }}>{fun.emoji}</span>
          <span>За тренировку поднято больше, чем {fun.text}</span>
        </div>
      )}
      {/* факты из настоящих цифр (как итоги Apple Workout Buddy, но без выдумок) */}
      {(report.facts ?? []).length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 12px' }}>
          {(report.facts ?? []).map((f, i) => (
            <span key={f} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 999, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', fontSize: 13.5, fontWeight: 700, animation: `rise-in .5s var(--ease-out) ${0.7 + i * 0.12}s both` }}>
              <Icon name="sparkles" size={14} style={{ color: 'var(--c-yellow)' }} />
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
              <span style={{ flex: 1, fontSize: 14.5, fontWeight: 600, color: 'var(--ready)' }}>{p.exercise}</span>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                {p.prevE1rm != null ? `+${Math.round((p.e1rm - p.prevE1rm) * 2) / 2} кг` : `${p.e1rm} кг`}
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
      <b className="display" style={{ display: 'block', fontSize: 21, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 12.5, color: 'var(--text-mute)', lineHeight: 1.25, marginTop: 4 }}>{label}</span>
    </div>
  );
}
