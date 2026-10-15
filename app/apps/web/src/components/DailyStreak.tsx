import { useEffect, useRef, useState } from 'react';
import type { Gamification } from '@fit/shared';
import { STREAK_MILESTONES, daysWord, MAX_FREEZES, FREEZE_EVERY } from '@fit/domain';
import { Sheet, Button } from './ui.js';
import { Icon } from './Icon.js';
import { haptics } from '../platform/telegram.js';
import { rain } from '../lib/confetti.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { useApp } from '../store/app.js';

/**
 * Серия активных дней, как в Duolingo (владелец 15.10.2026). Огонёк с числом — в шапке
 * главной: горит жёлтым (жёлтый блин — привычки и энергия), когда сегодня уже засчитано;
 * бледный контур — день ещё не отмечен, и серию можно потерять. Касание — шторка: неделя
 * огоньками, заморозки, следующий рубеж и как сохранить сегодня одним делом.
 * Рубеж (3, 7, 14, 30…) — праздник на весь экран, один раз.
 * Расчёт — domain/daily-streak.ts.
 */
export type Daily = NonNullable<Gamification['daily']>;

export function StreakChip({ daily, onOpen }: { daily: Daily; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={daily.todayDone ? 'streak-chip on' : 'streak-chip'}
      onClick={() => { haptics.selection(); onOpen(); }}
      aria-label={`Серия: ${daily.current} ${daysWord(daily.current)} подряд${daily.todayDone ? ', сегодня засчитано' : ', сегодня ещё не отмечено'}`}
    >
      <Icon name="flame" size={20} strokeWidth={2.2} />
      <b>{daily.current}</b>
    </button>
  );
}

const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export function StreakSheet({ open, onClose, daily, onCheckIn, onWorkout, onHabits }: {
  open: boolean;
  onClose: () => void;
  daily: Daily;
  onCheckIn: () => void;
  onWorkout: () => void;
  onHabits: () => void;
}) {
  const next = daily.nextMilestone;
  const prev = [...STREAK_MILESTONES].reverse().find((m) => m <= daily.current) ?? 0;
  const pct = next ? Math.max(4, Math.round(((daily.current - prev) / (next - prev)) * 100)) : 100;
  return (
    <Sheet local open={open} onClose={onClose} title="Серия">
      <div className={daily.todayDone ? 'streak-hero on' : 'streak-hero'}>
        <span className="streak-hero-flame" aria-hidden><Icon name="flame" size={46} strokeWidth={2} /></span>
        <div>
          <b>{daily.current}</b>
          <span>{daysWord(daily.current)} подряд</span>
        </div>
      </div>
      <p className="streak-status">
        {daily.todayDone
          ? 'Сегодня засчитано. Завтра — ещё один день в серию.'
          : `Сегодня ещё не отмечено. Одно дело — и серия станет ${daily.current + 1}.`}
      </p>

      <div className="streak-week" aria-label="Последние 7 дней">
        {daily.week.map((d) => {
          const dow = DOW[new Date(`${d.date}T12:00:00`).getDay()];
          return (
            <span key={d.date} className={`streak-day ${d.state}`}>
              <i aria-hidden>
                {d.state === 'active' && <Icon name="flame" size={16} strokeWidth={2.4} />}
                {d.state === 'frozen' && <Icon name="snow" size={16} strokeWidth={2.2} />}
                {d.state === 'paused' && <Icon name="sleep" size={14} strokeWidth={2.2} />}
              </i>
              <small>{dow}</small>
            </span>
          );
        })}
      </div>

      {!daily.todayDone && (
        <div className="streak-actions">
          <span className="streak-actions-label">Засчитать сегодня — любое одно:</span>
          <Button variant="surface" full onClick={onCheckIn} style={{ minHeight: 48 }}><Icon name="bolt" size={16} />Отметить самочувствие · 10 секунд</Button>
          <Button variant="surface" full onClick={onHabits} style={{ minHeight: 48 }}><Icon name="target" size={16} />Отметить привычку</Button>
          <Button variant="surface" full onClick={onWorkout} style={{ minHeight: 48 }}><Icon name="dumbbell" size={16} />Тренировка</Button>
        </div>
      )}

      {next && (
        <div className="streak-next">
          <div><b>До {next} {daysWord(next)}</b><span>ещё {next - daily.current}</span></div>
          <span className="streak-bar"><i style={{ width: `${pct}%` }} /></span>
        </div>
      )}

      <div className="streak-facts">
        <span><Icon name="snow" size={16} />Заморозки: {daily.freezes} из {MAX_FREEZES}</span>
        <small>Пропущенный день — заморозка спасёт серию. Новая — за каждые {FREEZE_EVERY} дней подряд.</small>
        <span><Icon name="trophy" size={16} />Лучшая серия — {daily.best} {daysWord(daily.best)}</span>
        <small>Активный день — тренировка или хотя бы одно дело для себя: самочувствие, сон, вода, белок. Каждый день тренироваться не нужно: мышцы растут, пока отдыхают.</small>
      </div>
    </Sheet>
  );
}

/**
 * Праздник рубежа — один раз на каждый (3, 7, 14, 30…), когда сегодня засчитано. И «серия +1»
 * уведомлением, если день засчитался прямо сейчас, пока главная открыта.
 */
export function useStreakCelebration(clientId: string | null, daily: Daily | undefined) {
  const toast = useApp((s) => s.toast);
  const [milestone, setMilestone] = useState<number | null>(null);
  const prevDone = useRef<boolean | null>(null);
  useEffect(() => {
    if (!clientId || !daily) return;
    const key = `fit.streak.celebrated.${clientId}`;
    const seen = Number(storageGet(key) ?? '0');
    const hit = daily.todayDone && (STREAK_MILESTONES as readonly number[]).includes(daily.current) && daily.current > seen;
    if (hit) {
      try { storageSet(key, String(daily.current)); } catch { /* без хранилища — покажем ещё раз, не страшно */ }
      setMilestone(daily.current);
    } else if (prevDone.current === false && daily.todayDone) {
      haptics.success();
      toast(`Серия: ${daily.current} ${daysWord(daily.current)} подряд`);
    }
    prevDone.current = daily.todayDone;
  }, [clientId, daily, toast]);
  return { milestone, close: () => setMilestone(null) };
}

export function StreakCelebration({ days, onClose }: { days: number; onClose: () => void }) {
  useEffect(() => {
    haptics.success();
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) rain(90);
  }, []);
  return (
    <div className="streak-party" role="dialog" aria-modal="true" aria-label={`Серия ${days} ${daysWord(days)}`}>
      <div className="streak-party-card">
        <span className="streak-party-flame" aria-hidden><Icon name="flame" size={88} strokeWidth={1.8} /></span>
        <b className="streak-party-num">{days}</b>
        <span className="streak-party-title">{daysWord(days)} подряд!</span>
        <p>{days >= 30 ? 'Это уже привычка. Таких — единицы.' : days >= 14 ? 'Две недели без перерыва — режим уже держит тебя сам.' : days >= 7 ? 'Неделя без перерыва — так и строится результат.' : 'Хорошее начало. Завтра — ещё один.'}</p>
        <Button full onClick={onClose} style={{ minHeight: 52 }}>Дальше</Button>
      </div>
    </div>
  );
}
