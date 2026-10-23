import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu, reviewCardVisible } from '@fit/domain';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { errorText } from '../lib/errors.js';
import { Card, Button, Panel, Skeleton, LoadError } from './ui.js';
import { Icon } from './Icon.js';
import { fmtReportWeek } from './WeeklyReport.js';

/**
 * «Итоги недели» для того, кто занимается сам (22.10.2026, docs/SELF_PRO_STRATEGY.md): тренера нет —
 * в понедельник никто не скажет, как прошла неделя и что менять. Цифры и советы — правилами
 * (domain weekReview), бесплатно; «Разбор ИИ-тренера» — один в месяц бесплатно, в Setly Pro —
 * каждую неделю. Карточка на главной — с понедельника по среду, панель — 'week-recap'.
 */

const kg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const tons = (n: number) => kg(Math.round(n / 100) / 10);

/** Демо: ?weekcard — карточка в любой день. */
function cardDay(today: string): boolean {
  if (api.mode === 'mock' && typeof location !== 'undefined' && new URLSearchParams(location.search).has('weekcard')) return true;
  return reviewCardVisible(today);
}

export function WeekReviewCard({ clientId }: { clientId: string }) {
  const show = useOverlay((s) => s.show);
  const visible = cardDay(new Date().toLocaleDateString('en-CA'));
  const { data } = useQuery({ queryKey: ['week-review', clientId], queryFn: () => api.getWeekReview(clientId), enabled: visible });
  const key = data ? `fit.weekReview.${clientId}.${data.weekStart}` : '';
  const [hidden, setHidden] = useState<string | null>(null);
  const r = data?.review;
  if (!visible || !r || (r.workouts === 0 && r.prevWorkouts === 0)) return null;
  if (hidden === key || storageGet(key) === '1') return null;
  const line = [
    r.workouts ? `${r.workouts} из ${r.goal}` : 'без тренировок',
    r.gains[0] ? `${r.gains[0].name} +${kg(r.gains[0].gainKg)} кг` : r.stalls[0] ? `${r.stalls[0].name} встал` : null,
  ].filter(Boolean).join(' · ');
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <span aria-hidden className="wr-icon"><Icon name="chart" size={19} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3 }}>Итоги недели</div>
          <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 3, lineHeight: 1.45 }}>{line}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="surface" onClick={() => { haptics.selection(); show('week-recap', { clientId }); }} style={{ flex: 1, minHeight: 44 }}>Смотреть</Button>
        <Button variant="ghost" onClick={() => { storageSet(key, '1'); setHidden(key); }} style={{ minHeight: 44, padding: '0 16px' }}>Скрыть</Button>
      </div>
    </Card>
  );
}

export function WeekReviewPanel() {
  const { ctx, close, show } = useOverlay();
  const clientId = (ctx as { clientId?: string } | null)?.clientId ?? '';
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['week-review', clientId], queryFn: () => api.getWeekReview(clientId), enabled: !!clientId });
  const r = data?.review;

  async function askAi() {
    if (!data || busy) return;
    haptics.impact('light');
    setBusy(true);
    try {
      const ai = await api.askWeekReviewAI(clientId, data.weekStart);
      qc.setQueryData(['week-review', clientId], { ...data, ai, aiLeft: data.aiLeft == null ? null : Math.max(0, data.aiLeft - 1) });
      haptics.success();
    } catch (e) {
      toast(errorText(e, 'ИИ-тренер сейчас недоступен — советы выше посчитаны по твоим тренировкам'));
      void refetch();
    } finally {
      setBusy(false);
    }
  }

  const tonDelta = r && r.prevTonnageKg > 0 && r.tonnageKg > 0 ? Math.round((r.tonnageKg / r.prevTonnageKg - 1) * 100) : null;
  return (
    <Panel open onClose={close} title="Итоги недели" subtitle={data ? fmtReportWeek(data.weekStart) : undefined}>
      {isLoading && <Skeleton height={180} radius={22} />}
      {error && <LoadError error={error} what="итоги недели" onRetry={() => void refetch()} />}
      {data && !r && (
        <Card><div style={{ fontSize: 15, lineHeight: 1.45 }}>Пока разбирать нечего — итоги появятся после первой недели тренировок.</div></Card>
      )}
      {r && (
        <>
          <Card className="wr-head">
            <span className="wr-num"><b>{r.workouts}</b><small>из {r.goal}</small></span>
            <span className="wr-head-text">
              <b>{r.paused && r.workouts < r.goal ? 'неделя на паузе' : pluralRu(r.workouts, 'тренировка', 'тренировки', 'тренировок').replace(/^\d+ /, '')}</b>
              <small>
                {r.tonnageKg > 0 ? `${tons(r.tonnageKg)} т поднято · ${r.sets} ${pluralRu(r.sets, 'подход', 'подхода', 'подходов').replace(/^\d+ /, '')}` : 'тренировок не было'}
              </small>
              {tonDelta != null && tonDelta !== 0 && (
                <span className={tonDelta > 0 ? 'wr-delta up' : 'wr-delta'}>{tonDelta > 0 ? '+' : '−'}{Math.abs(tonDelta)} % к прошлой неделе</span>
              )}
            </span>
          </Card>

          {r.gains.length > 0 && (
            <Card className="wr-block">
              <div className="wr-title"><span className="wr-dot green" aria-hidden />Что выросло</div>
              {r.gains.map((g) => (
                <div key={g.exerciseId} className="wr-row">
                  <span className="wr-row-main"><b>{g.name}</b><small>лучший подход {kg(g.best.weight)} × {g.best.reps}</small></span>
                  <span className="wr-row-val up">+{kg(g.gainKg)} кг</span>
                </div>
              ))}
              <div className="wr-note">к максимуму на раз, против четырёх недель до этой</div>
            </Card>
          )}

          {r.stalls.length > 0 && (
            <Card className="wr-block">
              <div className="wr-title"><span className="wr-dot amber" aria-hidden />Что встало</div>
              {r.stalls.map((s) => (
                <div key={s.exerciseId} className="wr-row">
                  <span className="wr-row-main"><b>{s.name}</b><small>{pluralRu(s.sessions, 'тренировка', 'тренировки', 'тренировок')} без роста · {kg(s.best.weight)} × {s.best.reps}</small></span>
                </div>
              ))}
            </Card>
          )}

          <Card className="wr-block">
            <div className="wr-title"><span className="wr-dot" aria-hidden />На эту неделю</div>
            <ol className="wr-tips">{r.tips.map((t) => <li key={t}>{t}</li>)}</ol>
          </Card>

          <Card className="wr-block wr-ai">
            <div className="wr-title"><Icon name="sparkles" size={16} />Разбор ИИ-тренера</div>
            {data.ai ? (
              <p className="wr-ai-text">{data.ai.text}</p>
            ) : data.aiLeft === 0 && data.pro ? (
              <p className="wr-ai-hint">Разборы на этот месяц закончились — новые с 1-го числа. Советы выше посчитаны по твоим тренировкам.</p>
            ) : data.aiLeft === 0 ? (
              <>
                <p className="wr-ai-hint">Бесплатный разбор в этом месяце уже был. В Setly Pro — разбор каждую неделю.</p>
                <Button variant="surface" full onClick={() => { haptics.selection(); show('billing'); }} style={{ minHeight: 44 }}>Setly Pro</Button>
              </>
            ) : !data.aiAvailable ? (
              <p className="wr-ai-hint">ИИ-тренер сейчас недоступен — советы выше посчитаны по твоим тренировкам.</p>
            ) : (
              <>
                <p className="wr-ai-hint">Посмотрит на цифры недели, сон и силы и скажет, что поменять.{data.aiLeft != null ? ` Бесплатно — ${pluralRu(data.aiLeft, 'разбор', 'разбора', 'разборов')} в месяц.` : ''}</p>
                <Button full onClick={() => void askAi()} disabled={busy} style={{ minHeight: 48 }}>{busy ? 'Разбираю…' : 'Разобрать неделю'}</Button>
              </>
            )}
          </Card>
        </>
      )}
    </Panel>
  );
}
