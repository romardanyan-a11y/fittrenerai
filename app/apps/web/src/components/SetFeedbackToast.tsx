import { useEffect, useMemo, useRef, useState } from 'react';
import { perHandWeight } from '../lib/perHand.js';
import { useQuery } from '@tanstack/react-query';
import { estimate1rm, setFeedback, nextSetWeight, pluralRu, loadStep, type SetFeedback } from '@fit/domain';
import { isTimedExercise } from '@fit/shared';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { playSound } from '../lib/sound.js';
import { burstAtPointer, rain } from '../lib/confetti.js';
import { Icon, type IconName } from './Icon.js';

export const FEEDBACK_LOOK: Record<SetFeedback['kind'], { icon: IconName; color: string }> = {
  record: { icon: 'trophy', color: 'var(--c-yellow)' },
  better: { icon: 'up', color: 'var(--c-green)' },
  less: { icon: 'bolt', color: 'var(--text-dim)' },
  short: { icon: 'down', color: 'var(--partial)' },
  easy: { icon: 'up', color: 'var(--c-blue)' },
  failure: { icon: 'warning', color: 'var(--partial)' },
  cue: { icon: 'check', color: 'var(--text-dim)' },
};

// многосуставное — по мышцам или по названию (жим, присед, тяга…): другие подсказки по технике
const COMPOUND = /жим|присед|тяга|станов|выпад|подтяг|отжим|трастер|толчок|рывок/i;
const rirOf = (rpe: number | null) => (rpe != null ? Math.min(4, Math.max(0, 10 - rpe)) : 0);

const RIRS = [0, 1, 2, 3, 4] as const;
const kgText = (n: number) => String(n).replace('.', ',');

export type ShownFeedback = { fb: SetFeedback; key: number; exId: string; setId: string; rir: boolean };

/**
 * Подсказка после каждого отмеченного подхода: «лучше прошлого раза», «новый рекорд»
 * (с конфетти и фанфарой), «меньше — бывает», совет по технике из темпа и запаса программы.
 * Щелчок и «вылетающие» частицы — на каждый подход.
 *
 * Расчёт общий: тост ниже (лист и режим зала) и нижняя полоса режима фокуса. `quiet` —
 * без вопроса «сколько ещё мог бы» после каждого подхода: режим фокуса спрашивает о тяжести
 * сам, один раз на упражнение, в той же нижней полосе (владелец 04.10: «слишком много кнопок»);
 * совет «+2,5 кг» / «−5 %» остаётся — одной кнопкой и только когда он есть.
 */
export function useSetFeedback({ quiet = false }: { quiet?: boolean } = {}) {
  const workout = useWorkout((s) => s.workout);
  const lastDone = useWorkout((s) => s.lastDone);
  const clientId = workout?.clientId ?? '';
  // рекорды до этой тренировки — тот же расчёт, что в «Прогрессе» (по максимуму на раз)
  const { data } = useQuery({
    queryKey: ['exercise-progress', clientId],
    queryFn: () => api.getExerciseProgress(clientId),
    enabled: !!clientId,
    staleTime: 5 * 60_000,
  });
  const bests = useMemo(() => new Map((data?.exercises ?? []).map((e) => [e.exerciseId, e.best])), [data]);
  // лучший вес на каждое число повторов (как «Set Records» у Hevy) — по лучшим подходам тренировок
  const repBests = useMemo(() => {
    const m = new Map<string, Map<number, number>>();
    for (const e of data?.exercises ?? []) {
      if (e.kind !== 'weight') continue;
      const byReps = new Map<number, number>();
      for (const x of e.sessions) if (x.weightKg > 0 && x.reps > 0) byReps.set(x.reps, Math.max(byReps.get(x.reps) ?? 0, x.weightKg));
      m.set(e.exerciseId, byReps);
    }
    return m;
  }, [data]);
  const sessionBest = useRef(new Map<string, number>());
  const sessionRepBest = useRef(new Map<string, number>());
  // то, что отметили до открытия экрана, не озвучиваем
  const seen = useRef(lastDone?.at ?? 0);
  const [shown, setShown] = useState<ShownFeedback | null>(null);

  useEffect(() => {
    if (!lastDone || !workout || lastDone.at <= seen.current) return;
    seen.current = lastDone.at;
    const ex = workout.exercises.find((e) => e.id === lastDone.exId);
    const st = ex?.sets.find((s) => s.id === lastDone.setId);
    if (!ex || !st) return;
    const timed = isTimedExercise(ex.name);
    const weighted = !timed && st.weight > 0;
    const prior = bests.get(ex.exerciseId);
    const sb = sessionBest.current.get(ex.exerciseId);
    // рекорд — только когда есть с чем сравнить: первый в жизни подход рекордом не называем
    const best = prior == null ? null : Math.max(prior, sb ?? 0);
    const fb = setFeedback({
      weight: st.weight, reps: st.reps, rpe: st.rpe, timed, plannedReps: st.plannedReps ?? null,
      targetRpe: ex.targetRpe ?? null, tempo: ex.tempo ?? null, prev: ex.prev ?? null, best,
      compound: (ex.muscles?.length ?? 0) >= 2 || COMPOUND.test(ex.name),
      setIndex: ex.sets.filter((x) => x.done).length,
      perHand: perHandWeight(ex.name),
      // последний подход упражнения: совета про «следующий подход» не даём (разбор 03.11.2026)
      last: !ex.sets.some((x) => !x.done && x.id !== st.id),
    });
    const value = weighted ? estimate1rm(st.weight, st.reps, rirOf(st.rpe)) : st.reps;
    sessionBest.current.set(ex.exerciseId, Math.max(sb ?? 0, value));
    // рекорд веса на это число повторов (Live PR у Hevy называет тип рекорда) — если максимум
    // на раз не побит, но на 8 повторов ещё никогда столько не поднимал
    let feedback = fb;
    if (weighted && fb.kind !== 'record' && fb.kind !== 'short' && fb.kind !== 'failure') {
      const byReps = repBests.get(ex.exerciseId);
      const key = `${ex.exerciseId}:${st.reps}`;
      const was = Math.max(byReps?.get(st.reps) ?? 0, sessionRepBest.current.get(key) ?? 0);
      if (byReps && byReps.size > 0 && was > 0 && st.weight > was) {
        const kg = (n: number) => String(n).replace('.', ',');
        // «вес лёгкий» + рекорд — празднуем, но совет прибавить не теряем
        feedback = { kind: 'record', title: `Рекорд: ${kg(st.weight)} кг на ${pluralRu(st.reps, 'повтор', 'повтора', 'повторов')}`, hint: `было ${kg(was)} кг`, ...(fb.adjust ? { adjust: fb.adjust } : {}) };
      }
      sessionRepBest.current.set(key, Math.max(sessionRepBest.current.get(key) ?? 0, st.weight));
    }

    if (feedback.kind === 'record') { playSound('record'); rain(110, 'record'); haptics.success(); }
    else if (feedback.kind === 'better' || feedback.kind === 'easy') { playSound('better'); burstAtPointer(18); }
    else { playSound('set'); burstAtPointer(8); }
    // «сколько ещё мог бы» — когда есть что пересчитать: впереди подход с весом
    const hasNext = weighted && ex.sets.some((x) => !x.done && x.weight > 0);
    setShown({ fb: feedback, key: lastDone.at, exId: ex.id, setId: st.id ?? '', rir: !quiet && hasNext && !!st.id });
  }, [lastDone, workout, bests, repBests, quiet]);

  useEffect(() => {
    if (!shown) return;
    // с вопросом или советом-кнопкой — дольше: нужно успеть прочитать и нажать
    const t = window.setTimeout(() => setShown(null), shown.rir ? 9000 : shown.fb.adjust ? 5000 : shown.fb.kind === 'record' ? 4500 : 3200);
    return () => window.clearTimeout(t);
  }, [shown]);

  return { shown, dismiss: () => setShown(null) };
}

/**
 * Ответ «сколько ещё мог бы»: тяжесть подходу и вес следующим — под плановый запас
 * (как пересчёт следующего подхода в Alpha Progression), а не фиксированные «+2,5 кг» / «−5 %».
 */
export function applyRirAnswer(exId: string, setId: string, rir: number) {
  const ws = useWorkout.getState();
  const ex = ws.workout?.exercises.find((e) => e.id === exId);
  const st = ex?.sets.find((x) => x.id === setId);
  const next = ex?.sets.find((x) => !x.done && x.weight > 0);
  if (!ex || !st) return;
  ws.setSetRpe(ex.id, setId, 10 - rir);
  const targetRir = ex.targetRpe != null ? Math.max(0, Math.round(10 - ex.targetRpe)) : 2;
  const r = next ? nextSetWeight({ weight: st.weight, reps: st.reps, rir, nextReps: next.plannedReps ?? next.reps, targetRir, current: next.weight }) : null;
  if (!next || !r) return;
  if (r.delta === 0) {
    useApp.getState().toast(`Вес в самый раз — ${kgText(next.weight)} кг, так и держим`);
    return;
  }
  ws.retargetExercise(ex.id, next.weight, r.weightKg);
  // простыми словами, без «запас 0, по плану 2» (разбор 12.10.2026)
  useApp.getState().toast(`Следующий подход — ${kgText(r.weightKg)} кг: ${r.delta > 0 ? 'было легко — прибавил' : 'было тяжело — сделал легче'}`);
}

/**
 * Тост подсказки — снизу, над кнопками открытого вида (см. lib/bottomStack.ts; сверху до неё
 * было не дотянуться пальцем), на пару секунд. Если впереди ещё подход с весом — вопрос
 * «Сколько ещё мог бы?» (0…4+). Не ответил — вес остаётся, тяжесть считается плановой.
 */
export function SetFeedbackToast() {
  const { shown, dismiss } = useSetFeedback();
  const workout = useWorkout((s) => s.workout);
  const lastDone = useWorkout((s) => s.lastDone);
  if (!shown) return null;
  const look = FEEDBACK_LOOK[shown.fb.kind];
  // «вес тяжеловат» / «отказ» / «вес лёгкий» — совет сразу действием на оставшиеся подходы
  // (как пересчёт следующего подхода в Alpha Progression)
  const exId = lastDone?.exId ?? null;
  const adjust = shown.fb.adjust;
  const nextSet = exId ? workout?.exercises.find((e) => e.id === exId)?.sets.find((s) => !s.done && s.weight > 0) : undefined;
  // точный пересчёт по запасу заменяет грубое «+2,5 кг» / «−5 %»
  const canAdjust = !!adjust && !!exId && !!nextSet && !shown.rir;
  const upStep = nextSet ? String(loadStep(nextSet.weight, perHandWeight(workout?.exercises.find((e) => e.id === exId)?.name ?? ''))).replace('.', ',') : '2,5';

  function answerRir(rir: number) {
    const { exId: ex, setId } = shown!;
    dismiss();
    applyRirAnswer(ex, setId, rir);
  }

  return (
    <div
      key={shown.key}
      role="status"
      aria-live="polite"
      onClick={dismiss}
      style={{
        // над режимом зала (850) и «по одному упражнению» (790), под шторками (900)
        position: 'fixed', left: 12, right: 12, bottom: 'calc(var(--bottom-stack, 96px) + 8px)', zIndex: 870,
        maxWidth: 'var(--frame-w)', margin: '0 auto', padding: '10px 12px',
        borderRadius: 16, background: 'var(--raised)', border: `1px solid ${shown.fb.kind === 'record' ? 'var(--c-yellow)' : 'var(--line)'}`,
        boxShadow: 'var(--card-shadow)', animation: 'pop-in .32s var(--ease-quick) both',
      }}
    >
     <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ width: 34, height: 34, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: look.color }}>
        <Icon name={look.icon} size={18} strokeWidth={2.2} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 650, fontSize: 'var(--t-sm)', lineHeight: 1.3 }}>{shown.fb.title}</div>
        {shown.fb.hint && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.35, marginTop: 1 }}>{shown.fb.hint}</div>}
      </div>
      {canAdjust && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            const st = useWorkout.getState();
            const kg = adjust === 'up' ? st.heavierExercise(exId!) : st.lightenExercise(exId!, 0.95);
            dismiss();
            if (kg != null) useApp.getState().toast(`Следующие подходы — ${String(kg).replace('.', ',')} кг`);
          }}
          aria-label={adjust === 'up' ? 'Следующие подходы тяжелее' : 'Следующие подходы на 5 % легче'}
          style={{ flexShrink: 0, minHeight: 44, padding: '0 14px', borderRadius: 999, border: 0, background: 'var(--text)', color: 'var(--bg)', fontSize: 14, fontWeight: 650 }}
        >
          {adjust === 'up' ? `+${upStep} кг` : '−5 %'}
        </button>
      )}
     </div>
      {shown.rir && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 9, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-dim)', marginRight: 2 }}>Сколько ещё мог бы?</span>
          {/* на узком экране кнопки уходят под подпись целым рядом, а не за край (320 px, режим зала) */}
          <span style={{ display: 'flex', gap: 6, flex: '1 1 216px', minWidth: 0 }}>
            {RIRS.map((r) => (
              <button
                key={r}
                onClick={(e) => { e.stopPropagation(); answerRir(r); }}
                aria-label={r === 4 ? 'Ещё 4 повтора и больше' : r === 0 ? 'Ни одного — до отказа' : `Ещё ${pluralRu(r, 'повтор', 'повтора', 'повторов')}`}
                // 44 px (было 34): отвечают между подходами, мокрым пальцем
                style={{ flex: 1, minWidth: 36, minHeight: 44, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}
              >
                {r === 4 ? '4+' : r}
              </button>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}
