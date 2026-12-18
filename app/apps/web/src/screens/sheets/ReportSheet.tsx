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
import { renderReportCard, renderStickerCard } from '../../lib/reportCard.js';
import { useCountUp } from '../../lib/motion.js';
import { APP_NAME } from '@fit/shared';
import { pluralRu, tonnageComparison, averageReadiness, reportSetsLine, reportPlannedSets, reportTimeBox, type Momentum, type DuelScore } from '@fit/domain';
import { PastSelfSummary } from '../../components/PastSelf.js';
import { WorkoutPrint } from '../../components/WorkoutPrint.js';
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
  const [stickerOpen, setStickerOpen] = useState(false);
  const [stickerTone, setStickerTone] = useState<'light' | 'dark'>('light');
  const [stickerUrl, setStickerUrl] = useState<string | null>(null);
  const [stickerBlob, setStickerBlob] = useState<Blob | null>(null);

  useEffect(() => {
    if (!stickerOpen) return;
    let alive = true;
    let prevUrl: string | null = null;
    void renderStickerCard(rep, { tone: stickerTone }).then((blob) => {
      if (!alive) return;
      prevUrl = URL.createObjectURL(blob);
      setStickerBlob(blob);
      setStickerUrl(prevUrl);
    }).catch(() => undefined);
    return () => {
      alive = false;
      if (prevUrl) URL.revokeObjectURL(prevUrl);
    };
  }, [stickerOpen, stickerTone, rep]);

  async function copySticker() {
    if (!stickerBlob) return;
    try {
      const CI = (window as unknown as { ClipboardItem?: new (items: Record<string, Blob>) => ClipboardItem }).ClipboardItem;
      if (CI && navigator.clipboard?.write) {
        await navigator.clipboard.write([new CI({ 'image/png': stickerBlob })]);
        haptics.success();
        toast('Стикер скопирован — вставь поверх фото в сторис ✓');
        return;
      }
    } catch { /* fallback ниже */ }
    await downloadSticker();
  }

  async function downloadSticker() {
    if (!stickerBlob) return;
    const file = new File([stickerBlob], `setly-sticker.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `${APP_NAME} — стикер` });
        return;
      } catch { /* пользователь отменил или браузер отказал */ }
    }
    const url = URL.createObjectURL(stickerBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'setly-sticker.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    haptics.success();
    toast('Стикер PNG сохранён ✓');
  }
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
          {/* клиенту способы поделиться — кнопками под карточками итога */}
          {!forClient && (
            <Button variant="surface" style={{ flex: 1, minHeight: 52 }} onClick={() => { haptics.selection(); setShareOpen(true); }}>
              <Icon name="send" size={16} />
              Поделиться
            </Button>
          )}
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
      {forClient && (
        <ClientSummary
          report={rep}
          duel={duel}
          slides={(
            <ReportSlides
              report={rep}
              muscles={shown}
              theme={theme}
              onChat={() => { haptics.selection(); shareToTelegram(`https://t.me/${bot}`, `${report.text}\n\n— записано в ${APP_NAME}`); }}
              onStory={canShareToStory() ? () => { if (!storyBusy) void toStory(); } : undefined}
              onCard={() => { if (!sendingCard) void sendCard(); }}
              busy={storyBusy || sendingCard}
            />
          )}
        />
      )}
      {/* KPI row */}
      {!forClient && <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {/* сжатую «Мало времени» — от полного плана: 12/12 по урезанному обманывало бы тренера */}
        <Kpi value={`${report.doneSets}/${reportPlannedSets(report)}`} label={reportTimeBox(report) ? 'подходы · сжата' : 'подходы'} />
        <CountUpKpi target={report.tonnageKg} label="кг тоннаж" />
        {report.durationMinutes != null && <CountUpKpi target={report.durationMinutes} label={word(report.durationMinutes, 'минута', 'минуты', 'минут')} />}
        {report.calories != null && <CountUpKpi target={report.calories} label="ккал" prefix="~" />}
      </div>}
      {/* отпечаток: форма тренировки одним взглядом; в старых отчётах его нет */}
      {!forClient && !!report.print?.bars.length && (
        <Card style={{ padding: 14, marginBottom: 12 }}>
          <WorkoutPrint print={report.print} height={72} animate />
        </Card>
      )}
      {/* тренеру — тот же счёт обычными словами: сегодня против прошлого раза */}
      {!forClient && duel && duel.win + duel.tie + duel.loss > 0 && <PastSelfSummary score={duel} forClient={false} />}

      {/* PRs */}
      {!forClient && report.prs.length > 0 && (
        <Card style={{ background: 'var(--surface-2)', boxShadow: 'none', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 14, marginBottom: 8 }}>
            <Icon name="trophy" size={15} />
            Личные рекорды
          </div>
          {report.prs.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{p.exercise}</span>
              {/* «максимум на раз» словами, а не e1RM (разбор 04.10: аббревиатуры без расшифровки) */}
              <span className="mono" style={{ fontWeight: 650, fontSize: 14 }}>≈ {p.e1rm} кг на раз</span>
              {prDelta(p) != null && (
                <Pill color="var(--ready)" bg="var(--surface-2)">+{String(prDelta(p)).replace('.', ',')}</Pill>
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
            <div style={{ fontWeight: 650, fontSize: 15 }}>{report.streakWeeks} нед. подряд</div>
            <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>серия не прерывается — так держать</div>
          </div>
        </Card>
      )}

      {/* Что поработало — светофором: сначала всё зелёное, через полсекунды поработавшие мышцы
          становятся охрой и кирпичом — по тому, насколько устали */}
      {!forClient && report.muscles && report.muscles.length > 0 && (
        <>
          <SectionTitle>Что поработало</SectionTitle>
          <Card style={{ padding: '10px 8px' }}>
            <MuscleMap readiness={shown} sex={null} theme={theme} />
            <ReadinessLegend theme={theme} />
          </Card>
        </>
      )}

      {!forClient && <NextLoads report={report} forClient={false} />}

      {report.recovery && (
        <Card style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, marginBottom: 12, padding: 12 }}>
          <span style={{ color: 'var(--ready)', display: 'grid', placeItems: 'center' }}><Icon name="refresh" size={22} /></span>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            {report.recovery.replace(/^🔄\s*/, '')}
          </div>
        </Card>
      )}

      {/* telegram status */}
      <Card style={{ padding: 12 }}>
        {/* клиенту текст сообщения не дублируем: те же цифры уже крупно наверху */}
        {!forClient && <div style={{ fontSize: 13, color: 'var(--text-dim)', whiteSpace: 'pre-line', lineHeight: 1.5 }}>{report.text}</div>}
        <div style={{ marginTop: forClient ? 0 : 10, display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 600, color: report.sentToTelegram ? 'var(--ready)' : 'var(--text-mute)' }}>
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
          <ShareRow
            icon="camera"
            title="Стикер поверх фото (PNG)"
            hint="прозрачный фон — вставь в сторис или Reels"
            onClick={() => { haptics.selection(); setShareOpen(false); setStickerOpen(true); }}
          />
        </ListCard>
      </Sheet>

      <Sheet local open={stickerOpen} onClose={() => setStickerOpen(false)} title="Стикер для сторис">
        <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
          {(['light', 'dark'] as const).map((t) => {
            const on = stickerTone === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => { haptics.selection(); setStickerTone(t); }}
                style={{
                  flex: 1, minHeight: 38, borderRadius: 12, fontSize: 13, fontWeight: 650,
                  border: '1px solid var(--line)',
                  background: on ? 'var(--volt)' : 'var(--surface-2)',
                  color: on ? 'var(--volt-ink)' : 'var(--text-dim)',
                }}
              >
                {t === 'light' ? 'Белый (на тёмное фото)' : 'Тёмный (на светлое)'}
              </button>
            );
          })}
        </div>
        <div
          style={{
            borderRadius: 18,
            padding: 16,
            marginBottom: 14,
            minHeight: 160,
            display: 'grid',
            placeItems: 'center',
            background: stickerTone === 'light'
              ? 'repeating-conic-gradient(#26282c 0% 25%, #1c1e22 0% 50%) 50% / 18px 18px'
              : 'repeating-conic-gradient(#e7e7e5 0% 25%, #f5f5f3 0% 50%) 50% / 18px 18px',
          }}
        >
          {stickerUrl ? (
            <img src={stickerUrl} alt="Превью стикера" style={{ width: '100%', height: 'auto', display: 'block' }} />
          ) : (
            <span style={{ fontSize: 13, color: stickerTone === 'light' ? '#9da1a5' : '#626466' }}>Рисую стикер…</span>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <Button variant="primary" disabled={!stickerBlob} onClick={() => void copySticker()}>Скопировать</Button>
          <Button variant="ghost" disabled={!stickerBlob} onClick={() => void downloadSticker()}>Скачать PNG</Button>
        </div>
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
        <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>{title}</div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{hint}</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: 10, textAlign: 'center' }}>
      <div className="display mono" style={{ fontSize: 18, fontWeight: 650, lineHeight: 1.1 }}>{value}</div>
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

/**
 * Итог карточками, которые листаются (облик «Монохром», референс — Onlyfits): сколько поднято
 * понятным сравнением, что поработало, рекорды. Похвала — числом, как велит BRAND.md.
 */
function ReportSlides({ report, muscles, theme, onChat, onStory, onCard, busy }: {
  report: WorkoutReport;
  muscles: MuscleReadiness[];
  theme: 'light' | 'dark';
  onChat: () => void;
  onStory?: () => void;
  onCard: () => void;
  busy: boolean;
}) {
  const [cur, setCur] = useState(0);
  const fun = tonnageComparison(report.tonnageKg);
  const tons = report.tonnageKg >= 1000;
  const stats = (
    <div className="rs-stats">
      <div><b>{report.durationMinutes ?? '—'}</b><span>{report.durationMinutes != null ? word(report.durationMinutes, 'минута', 'минуты', 'минут') : 'минут'}</span></div>
      <div><b>{report.doneSets}</b><span>{word(report.doneSets, 'подход', 'подхода', 'подходов')}</span></div>
      {report.calories != null && <div><b>{report.calories}</b><span>ккал</span></div>}
    </div>
  );
  const hasPrint = !!report.print?.bars.length;
  const verdict = printVerdict(report);
  const slides: React.ReactNode[] = [
    hasPrint ? (
      <div key="t" className="rs-slide">
        <div className="rs-brand">{APP_NAME}</div>
        <div className="rs-label" style={{ marginTop: 12 }}>Поднято за тренировку</div>
        <div className="rs-big">
          {tons ? String(Math.round(report.tonnageKg / 100) / 10).replace('.', ',') : <Count value={report.tonnageKg} />}
          <small> {tons ? 'т' : 'кг'}</small>
        </div>
        {/* столбики занимают всё свободное место слайда: пустоты под выводом нет */}
        <div className="rs-print"><WorkoutPrint print={report.print} height={96} animate /></div>
        <div className="rs-verdict">{verdict.main}</div>
        {verdict.sub && <div className="rs-sub">{verdict.sub}</div>}
        {stats}
      </div>
    ) : (
      // старый отчёт без подходов: как раньше, ничего не падает
      <div key="t" className="rs-slide">
        <div className="rs-brand">{APP_NAME}</div>
        <div className="rs-center">
          <div className="rs-label">Поднято за тренировку</div>
          <div className="rs-big">
            {tons ? String(Math.round(report.tonnageKg / 100) / 10).replace('.', ',') : <Count value={report.tonnageKg} />}
            <small> {tons ? 'т' : 'кг'}</small>
          </div>
          {fun && <div className="rs-fun">Больше, чем {fun.text}</div>}
        </div>
        {stats}
      </div>
    ),
  ];
  if (report.muscles?.length) {
    slides.push(
      <div key="m" className="rs-slide">
        <div className="rs-brand">{APP_NAME}</div>
        <div className="rs-label" style={{ marginTop: 2 }}>Что поработало</div>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', minWidth: 0 }}>
          <div style={{ width: '100%' }}><MuscleMap readiness={muscles} sex={null} theme={theme} /></div>
        </div>
        {stats}
      </div>,
    );
  }
  if (report.prs.length > 0) {
    slides.push(
      <div key="p" className="rs-slide">
        <div className="rs-brand">{APP_NAME}</div>
        <div className="rs-center" style={{ textAlign: 'left', justifyContent: 'flex-start', marginTop: 18 }}>
          <div className="rs-big" style={{ fontSize: 34, letterSpacing: '-0.03em' }}>{report.prs.length === 1 ? 'Новый рекорд' : `Рекордов: ${report.prs.length}`}</div>
          <div className="rs-label" style={{ marginBottom: 14 }}>Расчётный максимум на раз выше, чем когда-либо</div>
          {report.prs.slice(0, 5).map((pr, i) => (
            <div key={i} className="rs-pr">
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{pr.exercise}</span>
              <b>{prGain(pr)}</b>
            </div>
          ))}
        </div>
      </div>,
    );
  }
  return (
    <>
      <div
        className="rs-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          const w = el.firstElementChild?.clientWidth ?? 1;
          setCur(Math.min(slides.length - 1, Math.round(el.scrollLeft / (w + 10))));
        }}
      >
        {slides}
      </div>
      {slides.length > 1 && (
        <div className="rs-dots" aria-hidden>
          {slides.map((_, i) => <i key={i} className={i === cur ? 'on' : undefined} />)}
        </div>
      )}
      <div className="rs-actions" aria-busy={busy}>
        <button type="button" className="rs-action" onClick={onChat}><span><Icon name="send" size={20} /></span>В чат</button>
        {onStory && <button type="button" className="rs-action" onClick={onStory}><span><Icon name="camera" size={20} /></span>В историю</button>}
        <button type="button" className="rs-action" onClick={onCard}><span><Icon name="trophy" size={20} /></span>Открытка</button>
      </div>
    </>
  );
}

/** Прирост рекорда с шагом 0,5 кг. Нет прошлого значения или после округления ноль — прироста нет. */
function prDelta(pr: WorkoutReport['prs'][number]): number | null {
  if (pr.prevE1rm == null) return null;
  const delta = Math.round((pr.e1rm - pr.prevE1rm) * 2) / 2;
  return delta > 0 ? delta : null;
}
const prValue = (pr: WorkoutReport['prs'][number]) => `${String(pr.e1rm).replace('.', ',')} кг`;
/** Прирост рекорда: «+2,5 кг», а без него — само значение, «+0 кг» не бывает. */
function prGain(pr: WorkoutReport['prs'][number]): string {
  const delta = prDelta(pr);
  return delta != null ? `+${String(delta).replace('.', ',')} кг` : prValue(pr);
}

/**
 * Вывод под отпечатком — числом, как велит BRAND.md: рекорд, потом сколько упражнений готовы к
 * прибавке, потом честный счёт подходов. Сравнение с лабрадорами — подпись, а не похвала.
 */
function printVerdict(report: WorkoutReport): { main: string; sub: string | null } {
  const fun = tonnageComparison(report.tonnageKg);
  const funLine = fun ? `Больше, чем ${fun.text}` : null;
  const first = report.prs[0];
  if (first) {
    return {
      main: prDelta(first) != null ? `${prGain(first)} к рекорду: ${first.exercise}` : `Рекорд: ${first.exercise}, ${prValue(first)} на раз`,
      sub: report.prs.length > 1 ? `и ещё ${pluralRu(report.prs.length - 1, 'рекорд', 'рекорда', 'рекордов')}` : funLine,
    };
  }
  const loads = report.nextLoads ?? [];
  const up = loads.filter((l) => l.kind === 'up').length;
  if (up > 0) return { main: `В следующий раз прибавка в ${up} из ${pluralRu(loads.length, 'упражнения', 'упражнений', 'упражнений')}`, sub: funLine };
  return { main: `${report.doneSets} из ${pluralRu(reportPlannedSets(report), 'подхода', 'подходов', 'подходов')}`, sub: funLine };
}

const fmtKg = (n: number) => String(n).replace('.', ',');
const NEXT_ICON = { up: 'up', same: 'check', down: 'down' } as const;
const NEXT_WORD = { up: 'прибавка', same: 'тот же вес', down: 'полегче' } as const;

/**
 * Что ставить в следующий раз. Клиенту — с объяснением (оно на «ты»), тренеру — вес и одно
 * слово: тренер сам решает, как сказать клиенту. В старых отчётах этого блока нет.
 */
function NextLoads({ report, forClient }: { report: WorkoutReport; forClient: boolean }) {
  const loads = report.nextLoads ?? [];
  if (!loads.length) return null;
  return (
    <section className="next-loads" aria-label="На следующий раз">
      <h3>На следующий раз</h3>
      {loads.map((l, i) => (
        <div key={`${l.exercise}-${i}`} className={`next-load ${l.kind}`}>
          <Icon name={NEXT_ICON[l.kind]} size={18} strokeWidth={2.2} />
          <span className="next-load-name">{l.exercise}</span>
          <span className="next-load-kg">{fmtKg(l.weight)} кг × {l.reps}</span>
          <span className="next-load-why">{forClient ? l.why : NEXT_WORD[l.kind]}</span>
        </div>
      ))}
    </section>
  );
}

function ClientSummary({ report, duel, slides }: { report: WorkoutReport; duel: DuelScore | null; slides: React.ReactNode }) {
  const all = report.doneSets >= report.totalSets;
  // заголовок по доле сделанного: «Почти всё» после 1 подхода из 11 обманывало (разбор 08.10.2026)
  const share = report.totalSets ? report.doneSets / report.totalSets : 1;
  const most = all || share >= 0.75;
  const milestone = report.firstOfWeek === true && STREAK_MILESTONES.has(report.streakWeeks);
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
        {/* заголовок — по сделанному от того, на что решился; подпись — честно, если сжимали по времени */}
        <p>{reportSetsLine(report)}</p>
      </div>
      {slides}
      {/* главное после отпечатка: что ставить в следующий раз */}
      <NextLoads report={report} forClient />
      <div style={{ textAlign: 'center', padding: '0 0 4px' }}>
        {milestone ? (
          // веха серии — на первой тренировке недели (как у Hevy и Strava: 2–5 недель, потом 10, 15, 25…);
          // зелёным, как медали «недели подряд» в наградах (белый на заливке «Сегодня сделано» держит 4,5:1)
          <div
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8, margin: '10px 0 0', padding: '8px 14px', borderRadius: 999,
              fontWeight: 650, fontSize: 14, color: '#fff', background: 'var(--hero-green)',
              animation: 'badge-pop .6s var(--ease-quick) .5s both',
            }}
          >
            <Icon name="flame" size={17} />
            {report.streakWeeks} {word(report.streakWeeks, 'неделя', 'недели', 'недель')} подряд — новая веха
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
      {/* факты из настоящих цифр (как итоги Apple Workout Buddy, но без выдумок) */}
      {(report.facts ?? []).length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 12px' }}>
          {(report.facts ?? []).map((f, i) => (
            <span key={f} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 999, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', fontSize: 14, fontWeight: 600, animation: `rise-in .5s var(--ease-out) ${0.7 + i * 0.12}s both` }}>
              <Icon name="check" size={14} style={{ color: 'var(--text-dim)' }} />
              {f}
            </span>
          ))}
        </div>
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
