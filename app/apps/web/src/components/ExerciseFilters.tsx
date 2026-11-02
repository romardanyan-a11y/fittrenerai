import { useEffect, useState } from 'react';
import type { Exercise } from '@fit/shared';
import { Chip, ScrollRow } from './ui.js';

/**
 * Найти упражнение, не зная названия (владелец 02.11.2026: «не все знают, как всё называется»):
 * раздел тела → какая именно мышца, и снаряд, который есть под рукой. Считается по уже
 * полученному списку, поэтому работает вместе с поиском.
 */

const MUSCLES: Record<string, Array<{ label: string; slugs: string[] }>> = {
  Спина: [{ label: 'Широчайшие', slugs: ['lats'] }, { label: 'Трапеции', slugs: ['traps'] }, { label: 'Поясница', slugs: ['lower_back'] }],
  Ноги: [
    { label: 'Перед бедра', slugs: ['quads'] }, { label: 'Зад бедра', slugs: ['hamstrings'] }, { label: 'Ягодицы', slugs: ['glutes', 'abductors'] },
    { label: 'Икры', slugs: ['calves'] }, { label: 'Внутренняя часть', slugs: ['adductors'] },
  ],
  Плечи: [{ label: 'Перед', slugs: ['front_delts'] }, { label: 'Середина', slugs: ['side_delts'] }, { label: 'Зад', slugs: ['rear_delts'] }],
  Руки: [{ label: 'Бицепс', slugs: ['biceps'] }, { label: 'Трицепс', slugs: ['triceps'] }, { label: 'Предплечья', slugs: ['forearms'] }],
  Кор: [{ label: 'Пресс', slugs: ['abs'] }, { label: 'Косые', slugs: ['obliques'] }],
};

const GEAR: Array<{ label: string; keys: string[] }> = [
  { label: 'Штанга', keys: ['barbell'] },
  { label: 'Гантели', keys: ['dumbbells'] },
  { label: 'Тренажёр', keys: ['machine', 'smith_machine'] },
  { label: 'Блок', keys: ['cable'] },
  { label: 'Своё тело', keys: ['bodyweight', 'pull_up_bar'] },
  { label: 'Гиря', keys: ['kettlebell'] },
  { label: 'Резинка', keys: ['resistance_band'] },
];

export function useExerciseFilters(category: string) {
  const [muscle, setMuscle] = useState<string | null>(null);
  const [gear, setGear] = useState<string | null>(null);
  // сменили раздел — мышца из прошлого раздела больше ни к чему
  useEffect(() => { setMuscle(null); }, [category]);
  const slugs = MUSCLES[category]?.find((m) => m.label === muscle)?.slugs;
  const keys = GEAR.find((g) => g.label === gear)?.keys;
  const apply = <T extends Pick<Exercise, 'primaryMuscles' | 'equipment'>>(list: readonly T[]): T[] => list.filter((e) =>
    (!slugs || e.primaryMuscles.some((m) => slugs.includes(m)))
    && (!keys || e.equipment.some((q) => keys.includes(q))));
  return { category, muscle, setMuscle, gear, setGear, apply, active: !!muscle || !!gear };
}

export function ExerciseFilters({ f }: { f: ReturnType<typeof useExerciseFilters> }) {
  const muscles = MUSCLES[f.category];
  return (
    <>
      {muscles && (
        <ScrollRow style={{ marginBottom: 8 }}>
          {muscles.map((m) => <Chip key={m.label} label={m.label} active={f.muscle === m.label} onClick={() => f.setMuscle(f.muscle === m.label ? null : m.label)} />)}
        </ScrollRow>
      )}
      <ScrollRow style={{ marginBottom: 12 }}>
        {GEAR.map((g) => <Chip key={g.label} label={g.label} active={f.gear === g.label} onClick={() => f.setGear(f.gear === g.label ? null : g.label)} />)}
      </ScrollRow>
    </>
  );
}

/** Ничего не нашлось: что сделать дальше, а не тупик. */
export function ExerciseNotFound({ q, filtered, onReset, sections }: { q: string; filtered: boolean; onReset: () => void; sections?: (key: string) => void }) {
  return (
    <div style={{ padding: '14px 2px', textAlign: 'center' }}>
      <div style={{ fontSize: 16, fontWeight: 650 }}>{q ? `Не нашли «${q}»` : 'Таких упражнений нет'}</div>
      <p style={{ margin: '4px 0 12px', fontSize: 14, lineHeight: 1.45, color: 'var(--text-mute)' }}>
        {q ? 'Напишите иначе или укажите мышцу и снаряд: «бицепс гантели», «ноги тренажёр».' : 'Снимите часть фильтров — вариантов станет больше.'}
      </p>
      {(q || filtered) && (
        <button type="button" onClick={onReset} style={{ minHeight: 44, padding: '0 18px', border: 0, borderRadius: 999, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}>
          Показать все упражнения
        </button>
      )}
      {sections && q && (
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 10 }}>
          {['Грудь', 'Спина', 'Ноги', 'Плечи', 'Руки', 'Кор'].map((s) => <Chip key={s} label={s} active={false} onClick={() => sections(s)} />)}
        </div>
      )}
    </div>
  );
}
