import { useState } from 'react';
import type { ProgramTemplate } from '@fit/shared/data';
import { Chip, ScrollRow } from './ui.js';
import { PHOTOS, type PhotoKey } from './AirHome.js';

/**
 * Готовые программы — каталогом с фото (облик «Монохром», референс — Onlyfits): кадры наши
 * («Живой зал», BRAND.md), текст только снизу на затемнении. Сверху — выбор по цели.
 */

type GoalKey = 'mass' | 'strength' | 'cut' | 'home' | 'shape';
const GOALS: Array<{ key: GoalKey | ''; label: string }> = [
  { key: '', label: 'Все' },
  { key: 'mass', label: 'Масса' },
  { key: 'strength', label: 'Сила' },
  { key: 'cut', label: 'Похудение' },
  { key: 'shape', label: 'Форма' },
  { key: 'home', label: 'Дома' },
];

function goalOf(t: ProgramTemplate): GoalKey {
  if (t.environment === 'home') return 'home';
  if (/масса/i.test(t.goal)) return 'mass';
  if (/сила/i.test(t.goal)) return 'strength';
  if (/похуд|рельеф/i.test(t.goal)) return 'cut';
  return 'shape';
}

// кадров меньше, чем программ: идём по кругу, чтобы соседние карточки не повторялись
const PHOTO_ORDER: PhotoKey[] = ['upper', 'legs', 'done', 'back', 'rest'];

export function ProgramCatalog({ templates, envRu, busyKey, onPick }: {
  templates: readonly ProgramTemplate[];
  envRu: (env: ProgramTemplate['environment']) => string;
  busyKey: string | null;
  onPick: (key: string) => void;
}) {
  const [goal, setGoal] = useState<GoalKey | ''>('');
  const list = goal ? templates.filter((t) => goalOf(t) === goal) : templates;
  return (
    <>
      <ScrollRow style={{ marginBottom: 10 }}>
        {GOALS.map((g) => <Chip key={g.label} label={g.label} active={goal === g.key} onClick={() => setGoal(g.key)} />)}
      </ScrollRow>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {list.map((t, i) => {
          const p = PHOTOS[PHOTO_ORDER[i % PHOTO_ORDER.length]!];
          return (
            <button key={t.key} type="button" className="pc-card" disabled={busyKey != null} onClick={() => onPick(t.key)}>
              <img src={p.src} alt="" draggable={false} style={{ objectPosition: p.pos }} />
              <span className="pc-body">
                <b>{t.title}</b>
                <span>{busyKey === t.key ? 'Считаю веса…' : `${t.daysPerWeek} ${t.daysPerWeek >= 2 && t.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю · ${t.goal} · ${envRu(t.environment)}`}</span>
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
