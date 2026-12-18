import { useEffect, useId, useRef, useState } from 'react';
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

/**
 * Живой огонёк серии: когда день засчитан — сочный градиентный огонь с тёплым ядром
 * и лёгким дыханием (в духе Duolingo / Apple Fitness); когда нет — чистый контур.
 */
function StreakFlame({ lit, size = 22 }: { lit: boolean; size?: number }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `fl-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={lit ? 'streak-flame-svg lit' : 'streak-flame-svg'}
      style={{ display: 'block', flexShrink: 0, overflow: 'visible' }}
    >
      {lit ? (
        <>
          <defs>
            <linearGradient id={gradId} x1="12" y1="22" x2="12" y2="2" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FF4D1A" />
              <stop offset="52%" stopColor="#FF8A00" />
              <stop offset="100%" stopColor="#FFD43B" />
            </linearGradient>
          </defs>
          <path
            d="M12.3 2.2c.4 2.7 2.2 4.8 4.1 6.5 1.8 1.6 3.1 3.5 3.1 6a7.5 7.5 0 1 1-15 0c0-1.9.7-3.6 1.8-4.9.3 1.4 1.1 2.4 2.2 2.6-.4-2.4.7-5.6 3.8-10.2z"
            fill={`url(#${gradId})`}
          />
          <path
            d="M12.1 12.2c1.4 1.5 2.7 3 2.7 4.9a2.8 2.8 0 1 1-5.6 0c0-1.2.6-2.3 1.4-3.1.2.8.6 1.3 1.1 1.4-.1-1 .1-2.1.4-3.2z"
            fill="#FFF3B0"
          />
        </>
      ) : (
        <path
          d="M12.3 2.6c.4 2.6 2.1 4.6 3.9 6.2 1.7 1.5 3 3.4 3 5.8a7.2 7.2 0 1 1-14.4 0c0-1.8.7-3.4 1.7-4.6.3 1.3 1.1 2.2 2.1 2.4-.4-2.3.7-5.3 3.7-9.8z"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function StreakChip({ daily, onOpen }: { daily: Daily; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={daily.todayDone ? 'streak-chip on' : 'streak-chip'}
      onClick={() => { haptics.selection(); onOpen(); }}
      aria-label={`Серия: ${daily.current} ${daysWord(daily.current)} подряд${daily.todayDone ? ', сегодня засчитано' : ', сегодня ещё не отмечено'}`}
    >
      <StreakFlame lit={daily.todayDone} size={22} />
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
        <span className="streak-hero-flame" aria-hidden><StreakFlame lit={daily.todayDone} size={46} /></span>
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
        <span className="streak-party-title">{daysWord(days)} подряд</span>
        <p>{days >= 30 ? 'Это уже привычка. Таких — единицы.' : days >= 14 ? 'Две недели без перерыва — режим уже держит тебя сам.' : days >= 7 ? 'Неделя без перерыва — так и строится результат.' : 'Хорошее начало. Завтра — ещё один.'}</p>
        <Button full onClick={onClose} style={{ minHeight: 52 }}>Дальше</Button>
      </div>
    </div>
  );
}
