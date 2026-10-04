import type React from 'react';
import { useState } from 'react';
import type { MonthRecap } from '@fit/domain';
import { pluralRu } from '@fit/domain';
import { APP_NAME } from '@fit/shared';
import { storageGet, storageSet } from '../lib/storage.js';
import { shareToTelegram, haptics } from '../platform/telegram.js';
import { Card, CountUp } from './ui.js';
import { Icon } from './Icon.js';
import { useBotUsername } from './BotMoveCard.js';

const GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

const fmt = (n: number) => String(n).replace('.', ',');
/** Слово к числу без самого числа: 1 тонна, 2 тонны, 5 тонн. */
const word = (n: number, one: string, few: string, many: string) => pluralRu(n, one, few, many).replace(/^\S+ /, '');

/** «▲ +2» / «▼ −1» к прошлому месяцу; меньше — серым, не красным: не стыдим. */
function Delta({ now, before, unit = '' }: { now: number; before: number; unit?: string }) {
  if (!before && !now) return null;
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return <span style={{ color: 'var(--text-mute)' }}>как раньше</span>;
  const up = d > 0;
  return (
    <span style={{ color: up ? 'var(--c-green-text)' : 'var(--text-mute)', fontWeight: 700 }}>
      {up ? '▲ +' : '▼ −'}{fmt(Math.abs(d))}{unit}
    </span>
  );
}

/**
 * «Итоги сентября» — первые 7 дней месяца на главной (как месячный отчёт Hevy):
 * тренировки, тоннаж и где вырос максимум — против месяца раньше. Крестик убирает
 * до следующего месяца.
 */
export function MonthRecapCard({ clientId, recap }: { clientId: string; recap: MonthRecap }) {
  const key = `fit.monthRecap.${clientId}.${recap.month}`;
  const [hidden, setHidden] = useState(() => storageGet(key) === '1');
  const bot = useBotUsername();
  if (hidden) return null;
  const mi = Number(recap.month.slice(5, 7)) - 1;
  const prevMi = (mi + 11) % 12;
  const tons = Math.round(recap.tonnageKg / 100) / 10;
  const prevTons = Math.round(recap.prevTonnageKg / 100) / 10;
  const top = recap.gains[0];

  function share() {
    haptics.selection();
    const lines = [
      `Мои итоги ${GEN[mi]} в ${APP_NAME}:`,
      `🏋️ ${pluralRu(recap.workouts, 'тренировка', 'тренировки', 'тренировок')}`,
      tons > 0 ? `⚖️ ${fmt(tons)} т поднято` : '',
      ...recap.gains.map((g) => `📈 ${g.name}: +${fmt(g.gainKg)} кг к максимуму`),
    ].filter(Boolean);
    shareToTelegram(`https://t.me/${bot}`, lines.join('\n'));
  }

  return (
    <Card style={{ marginTop: 12, position: 'relative', overflow: 'hidden' }}>
      <button
        onClick={() => { storageSet(key, '1'); setHidden(true); }}
        aria-label="Скрыть итоги месяца"
        style={{ position: 'absolute', top: 10, right: 10, width: 32, height: 32, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text-mute)', display: 'grid', placeItems: 'center' }}
      >
        <Icon name="close" size={14} />
      </button>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-mute)' }}>Месяц позади</div>
      <div className="display" style={{ fontSize: 22, fontWeight: 700, margin: '4px 40px 12px 0' }}>Итоги {GEN[mi]}</div>
      {/* пустые плитки не показываем: «— тонн поднято» и «0 упражнений выросло» читались как
          «ничего не сделал», хотя тренировки были (разбор Impeccable 04.10) */}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${1 + Number(tons > 0) + Number(recap.gains.length > 0)}, minmax(0, 1fr))`, gap: 8 }}>
        <Tile value={<CountUp value={recap.workouts} />} label={word(recap.workouts, 'тренировка', 'тренировки', 'тренировок')}
          delta={<Delta now={recap.workouts} before={recap.prevWorkouts} />} />
        {tons > 0 && <Tile value={fmt(tons)} label={`${Number.isInteger(tons) ? word(tons, 'тонна', 'тонны', 'тонн') : 'тонны'} поднято`} delta={<Delta now={tons} before={prevTons} unit=" т" />} />}
        {recap.gains.length > 0 && <Tile value={<CountUp value={recap.gains.length} />} label={word(recap.gains.length, 'упражнение выросло', 'упражнения выросли', 'упражнений выросло')} delta={null} />}
      </div>
      {top && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13.5, lineHeight: 1.4 }}>
          <Icon name="up" size={16} style={{ color: 'var(--c-green-text)', flexShrink: 0 }} />
          <span><b>{top.name}</b>: +{fmt(top.gainKg)} кг к максимуму на раз — сильнее, чем в {PREP[prevMi]}</span>
        </div>
      )}
      <button onClick={share} style={{ marginTop: 12, width: '100%', minHeight: 42, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        <Icon name="send" size={15} />
        Поделиться итогами
      </button>
    </Card>
  );
}

function Tile({ value, label, delta }: { value: React.ReactNode; label: string; delta: React.ReactNode }) {
  return (
    // узко: на 320px «тренировок» не влезало в треть карточки — поля и подпись поменьше
    <div style={{ background: 'var(--surface-2)', borderRadius: 14, padding: '10px 8px 9px', minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 22, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.25, marginTop: 3 }}>{label}</span>
      {delta && <span style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{delta}</span>}
    </div>
  );
}
