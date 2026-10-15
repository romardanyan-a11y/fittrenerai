/**
 * Генератор программ на 12 анкетах (docs/PROGRAM_SCIENCE.md): тренировка влезает в своё
 * время, при «Колени» нет тяжёлого жима ногами, при «Поясница» — приседа со штангой.
 * PROGRAM_AUDIT_OUT=файл — записать программы целиком, чтобы прочитать глазами.
 */
import { test, expect } from 'vitest';
import { EXERCISES } from '../../shared/src/data/index.js';
import {
  buildMicrocycle, expandProgram, balanceWeeklyVolume, emphasisMuscles, programBias, refineMuscles, muscleShares,
  programVolumeRows, loadModelFor, completeBaselines, guardedParts, riskyForParts, splitForWeekdays, softenForGuard, normMuscle, pickIsolationFor, exercisesForMinutes, type LoadModel,
} from './index.js';
import { writeFileSync } from 'node:fs';

const HOME_OK = new Set(['bodyweight', 'dumbbells', 'pull_up_bar', 'resistance_band', 'kettlebell', 'bench']);
const byId = new Map(EXERCISES.map((e) => [e.id, e]));
type P = { name: string; level: 'beginner' | 'intermediate' | 'advanced'; sex: 'male' | 'female'; bw: number; days: number; minutes: number; env: 'gym' | 'home'; focus: string[]; injuries: string[]; weekdays?: number[]; weeks?: number };
const PERSONAS: P[] = [
  { name: 'Новичок М, зал, 3×60', level: 'beginner', sex: 'male', bw: 80, days: 3, minutes: 60, env: 'gym', focus: [], injuries: [] },
  { name: 'Новичок Ж, дом, 2×45', level: 'beginner', sex: 'female', bw: 60, days: 2, minutes: 45, env: 'home', focus: [], injuries: [] },
  { name: 'Новичок Ж, зал, 3×60, ягодицы', level: 'beginner', sex: 'female', bw: 62, days: 3, minutes: 60, env: 'gym', focus: ['Ягодицы'], injuries: [] },
  { name: 'Средний М, зал, 4×75', level: 'intermediate', sex: 'male', bw: 85, days: 4, minutes: 75, env: 'gym', focus: [], injuries: [] },
  { name: 'Средний Ж, зал, 4×60, ягодицы+ноги', level: 'intermediate', sex: 'female', bw: 63, days: 4, minutes: 60, env: 'gym', focus: ['Ягодицы', 'Ноги'], injuries: [] },
  { name: 'Средний М, зал, 3×60, колени', level: 'intermediate', sex: 'male', bw: 90, days: 3, minutes: 60, env: 'gym', focus: [], injuries: ['Колени'] },
  { name: 'Средний М, зал, 5×90, грудь+руки', level: 'intermediate', sex: 'male', bw: 82, days: 5, minutes: 90, env: 'gym', focus: ['Грудь', 'Руки'], injuries: [] },
  { name: 'Опытный М, зал, 6×75', level: 'advanced', sex: 'male', bw: 90, days: 6, minutes: 75, env: 'gym', focus: [], injuries: [] },
  { name: 'Опытный Ж, зал, 4×90, поясница', level: 'advanced', sex: 'female', bw: 65, days: 4, minutes: 90, env: 'gym', focus: [], injuries: ['Поясница'] },
  { name: 'Средний М, дом, 3×45, плечи травма', level: 'intermediate', sex: 'male', bw: 78, days: 3, minutes: 45, env: 'home', focus: [], injuries: ['Плечи'] },
  { name: 'Новичок М, зал, 3×30 (мало времени)', level: 'beginner', sex: 'male', bw: 95, days: 3, minutes: 30, env: 'gym', focus: [], injuries: [] },
  { name: 'Средний Ж, зал, пн+вт+чт (подряд)', level: 'intermediate', sex: 'female', bw: 58, days: 3, minutes: 60, env: 'gym', focus: [], injuries: [], weekdays: [1, 2, 4] },
];

test('генератор на 12 анкетах', () => {
  const out: string[] = [];
  for (const p of PERSONAS) {
    const focusMuscles = emphasisMuscles(p.focus);
    const bias = programBias(focusMuscles);
    const split = p.weekdays && bias === 'balanced' ? splitForWeekdays(p.weekdays, 'auto') : 'auto';
    const guarded = guardedParts(p.injuries);
    const available = (id: string) => {
      const ex = byId.get(id);
      if (!ex) return false;
      if (riskyForParts(ex, guarded)) return false;
      return p.env !== 'home' || ex.equipment.every((q) => HOME_OK.has(q));
    };
    const draft = buildMicrocycle({ daysPerWeek: p.days, minutes: p.minutes, level: p.level, split, bias, available });
    const musclesOf = (id: string) => { const e = byId.get(id); return e ? refineMuscles({ primary: e.primaryMuscles, secondary: e.secondaryMuscles }, { name: `${e.nameEn} ${e.nameRu}`, movementType: e.movementType }) : null; };
    const { days: bal, notes } = balanceWeeklyVolume(draft, { level: p.level, minutes: p.minutes, emphasis: focusMuscles, musclesOf, addFor: (m, inDay) => pickIsolationFor(EXERCISES.filter((e) => available(e.id)), m, inDay), maxExercises: exercisesForMinutes(p.minutes) });
    const micro = softenForGuard(bal, guarded, (id) => (musclesOf(id)?.primary ?? []).map(normMuscle));
    const models = new Map<string, LoadModel | null>(EXERCISES.map((e) => [e.id, loadModelFor(e)]));
    const baselines = completeBaselines({}, { bodyWeightKg: p.bw, sex: p.sex, level: p.level });
    const weeks = expandProgram({ micro, weeks: p.weeks ?? 8, level: p.level, baselines, models, prefs: {}, minutes: p.minutes });
    out.push(`\n==================== ${p.name} (bias=${bias}, split=${split})`);
    out.push(`baselines: ${Object.entries(baselines).map(([k, v]) => `${k}=${(v as { kg: number }).kg}`).join(' ')}`);
    out.push(`phases: ${weeks.map((w) => `${w.week}:${w.phase}`).join(' ')}`);
    if (notes.length) out.push(`notes: ${notes.join(' | ')}`);
    const w1 = weeks.find((w) => w.phase !== 'deload')!;
    for (const d of w1.days) {
      const sets = d.exercises.reduce((n, e) => n + e.sets, 0);
      const secs = d.exercises.reduce((n, e) => n + e.sets * (40 + e.restSeconds), 0) + 8 * 60;
      out.push(`  [${d.title}] ${d.exercises.length} упр, ${sets} подх, ~${Math.round(secs / 60)} мин`);
      // ~40 с на подход + отдых + 8 минут разминки: не дольше выбранного времени с запасом 10 минут
      expect(secs / 60, `${p.name} · ${d.title}`).toBeLessThanOrEqual(p.minutes + 10);
      if (p.injuries.includes('Колени')) for (const e of d.exercises) expect(e.role === 'main' && byId.get(e.exerciseId)?.primaryMuscles[0] === 'quads', `${p.name}: ${e.exerciseId}`).toBe(false);
      if (p.injuries.includes('Поясница')) expect(d.exercises.some((e) => e.exerciseId === 'ex_squat' || e.exerciseId === 'ex_deadlift')).toBe(false);
      for (const e of d.exercises) {
        const ex = byId.get(e.exerciseId);
        out.push(`     ${e.role.padEnd(9)} ${(ex?.nameRu ?? e.exerciseId).slice(0, 34).padEnd(34)} ${e.sets}×${e.repsMin ?? e.reps}-${e.repsMax ?? e.reps} ${e.weightKg ?? '-'}кг RPE${e.targetRpe ?? '-'} отд${e.restSeconds}`);
      }
    }
    const rows = programVolumeRows(w1.days, (id) => { const m = musclesOf(id); return m ? muscleShares(m) : null; }, { level: p.level, emphasis: new Set(focusMuscles) });
    out.push(`  объём/нед: ${rows.map((r: any) => `${r.muscle}=${r.sets}${r.target ? `(${r.target[0]}-${r.target[1]})` : ''}`).join(' ')}`);
    // прогрессия главного упражнения по неделям
    const main = w1.days[0]!.exercises[0]!;
    out.push(`  прогрессия «${byId.get(main.exerciseId)?.nameRu}»: ${weeks.map((w) => { const e = w.days[0]!.exercises.find((x) => x.exerciseId === main.exerciseId); return e ? `${w.week}:${e.sets}×${e.repsMin}-${e.repsMax}@${e.weightKg}/RPE${e.targetRpe}` : `${w.week}:-`; }).join('  ')}`);
  }
  if (process.env.PROGRAM_AUDIT_OUT) writeFileSync(process.env.PROGRAM_AUDIT_OUT, out.join('\n'));
});
