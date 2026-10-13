import type React from 'react';
import { Icon, type IconName } from './Icon.js';
import coverTraining from '../assets/covers/training.webp';
import coverNutrition from '../assets/covers/nutrition.webp';
import coverRecovery from '../assets/covers/recovery.webp';
import coverMotivation from '../assets/covers/motivation.webp';

/*
 * Варианты вкладки «Я» тренера (владелец 13.10.2026: «сделать прям красивее визуально,
 * поищи референсы и покажи»). Открываются по ?me=a / ?me=b — выбранный останется.
 * Референс: Onlyfits (App Store) — крупные плитки с картинкой вместо списка строк,
 * тёплые белые карточки. Цвета и шрифты — свои, «Мел и гриф».
 */

export interface MeItem { icon: IconName; title: string; hint: string; onClick: () => void }
export interface MeStat { value: string; label: string; onClick?: () => void }
interface Props {
  name: string;
  planLine: string;
  avatar: React.ReactNode;
  stats: MeStat[];
  work: MeItem[];
  business: MeItem[];
}

/** Цвет значка по смыслу блина: тренировка — красный, питание и записи — жёлтый, остальное — тушь. */
const TONE: Record<string, { bg: string; fg: string }> = {
  dumbbell: { bg: 'var(--tint-red)', fg: 'var(--plate-red)' },
  blocks: { bg: 'var(--tint-red)', fg: 'var(--plate-red)' },
  utensils: { bg: 'var(--tint-yellow)', fg: 'var(--plate-yellow-text)' },
  note: { bg: 'var(--tint-yellow)', fg: 'var(--plate-yellow-text)' },
  calendar: { bg: 'var(--tint-blue)', fg: 'var(--plate-blue-text)' },
  chart: { bg: 'var(--tint-green)', fg: 'var(--plate-green-text)' },
};
const toneOf = (icon: IconName) => TONE[icon] ?? { bg: 'var(--surface-2)', fg: 'var(--text)' };

/* ───────────────── A: «Железная карточка» + плитки ───────────────── */
export function CoachMeA({ name, planLine, avatar, stats, work, business }: Props) {
  return (
    <div className="me-a">
      <div className="me-hero">
        {avatar}
        <h1 className="me-hero-name">{name}</h1>
        <span className="me-hero-kicker">{planLine}</span>
        <div className="me-hero-stats">
          {stats.map((s) => (
            <button key={s.label} type="button" onClick={s.onClick}>
              <b>{s.value}</b>
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>

      <h2 className="me-h">Инструменты</h2>
      <div className="me-tiles">
        {work.map((it, i) => {
          const t = toneOf(it.icon);
          return (
            <button key={it.title} type="button" className={i === 0 ? 'me-tile wide' : 'me-tile'} onClick={it.onClick}>
              <span className="me-tile-ic" style={{ background: t.bg, color: t.fg }}><Icon name={it.icon} size={20} strokeWidth={2.2} /></span>
              <b>{it.title}</b>
              <small>{it.hint}</small>
              <span className="me-tile-go"><Icon name="chevron" size={16} /></span>
            </button>
          );
        })}
      </div>

      <h2 className="me-h">Бизнес</h2>
      <div className="me-tiles">
        {business.map((it, i) => {
          const t = toneOf(it.icon);
          return (
            <button key={it.title} type="button" className={i === 0 ? 'me-tile wide' : 'me-tile'} onClick={it.onClick}>
              <span className="me-tile-ic" style={{ background: t.bg, color: t.fg }}><Icon name={it.icon} size={20} strokeWidth={2.2} /></span>
              <b>{it.title}</b>
              <small>{it.hint}</small>
              <span className="me-tile-go"><Icon name="chevron" size={16} /></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────── B: светлая шапка + фото-плитки ───────────────── */
const PHOTO: Record<string, string> = {
  dumbbell: coverTraining,
  utensils: coverNutrition,
  calendar: coverRecovery,
  note: coverMotivation,
};

export function CoachMeB({ name, planLine, avatar, stats, work, business }: Props) {
  const photo = work.filter((it) => PHOTO[it.icon]);
  const plain = work.filter((it) => !PHOTO[it.icon]);
  return (
    <div className="me-b">
      <div className="me-b-head">
        {avatar}
        <div style={{ minWidth: 0 }}>
          <h1 className="display me-b-name">{name}</h1>
          <span className="me-b-plan">{planLine}</span>
        </div>
      </div>
      <div className="me-b-stats">
        {stats.map((s) => (
          <button key={s.label} type="button" onClick={s.onClick}>
            <b className="display">{s.value}</b>
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      <h2 className="me-h">Работа с клиентами</h2>
      <div className="me-photos">
        {photo.map((it) => (
          <button key={it.title} type="button" className="me-photo" onClick={it.onClick}>
            <img src={PHOTO[it.icon]} alt="" loading="lazy" />
            <span>
              <b>{it.title}</b>
              <small>{it.hint}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="me-rows">
        {[...plain, ...business].map((it) => {
          const t = toneOf(it.icon);
          return (
            <button key={it.title} type="button" className="me-row" onClick={it.onClick}>
              <span className="me-tile-ic" style={{ background: t.bg, color: t.fg }}><Icon name={it.icon} size={19} strokeWidth={2.2} /></span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{it.title}</b>
                <small>{it.hint}</small>
              </span>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
