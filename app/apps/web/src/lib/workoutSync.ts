import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { Workout } from '@fit/shared';
import { setSig, touchedIds, workoutSigs } from '@fit/domain';
import { api } from '../api/index.js';
import type { SyncResult, TimeBoxReport } from '../api/types.js';
import { useWorkout } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { isNetworkError } from './errors.js';
import { storageGet, storageSet } from './storage.js';
import { timeBoxReport } from './timeBox.js';

/**
 * Отметки идущей тренировки — на сервер в фоне (разбор логов 03.11.2026). Раньше до завершения они
 * лежали только на телефоне: человек закрыл приложение после полутора часов в зале — и сервер об
 * этой тренировке не знал ничего. Теперь её можно сохранить из сообщения бота или через сутки сами
 * (apps/api/src/unfinished-workouts.ts). Тихо: сбой не мешает тренировке, повторим позже.
 */
const AFTER_CHANGE_MS = 6_000;
const AFTER_FAILURE_MS = 30_000;

let timer: number | null = null;
let inFlight: Promise<void> | null = null;
let dirty = false;
/** Идёт завершение: фоновая отправка молчит от начала и до конца, иначе подходы задвоятся. */
let finishing = false;
/** Тренировки, что уже на сервере: снятую последнюю отметку тоже надо донести. */
const sent = new Set<string>();
let onClosed: ((status: 'completed' | 'cancelled', merged: boolean) => void) | null = null;

/*
 * Что о тренировке знает сервер, по мнению этого устройства (domain/sync-delta.ts): подписи строк из
 * снимка, полученного при старте, или из последней удачной отправки, и сводка «Мало времени». Отправка
 * называет строки, которые устройство изменило само, — сервер применяет только их, и второе
 * устройство с тем же идущим занятием (тренер нажал «Начать», пока клиент ведёт её у себя) не снимает
 * чужие отметки своим старым снимком. Лежит в памяти телефона: перезагрузка посреди тренировки его
 * не теряет. Нет его (черновик из старой версии) — снимок целиком, как раньше.
 */
interface SyncBase { id: string; sigs: Record<string, string>; timeBox: string }
const BASE_KEY = 'fit.workout.syncBase';
let base: SyncBase | null = (() => {
  try {
    const raw = storageGet(BASE_KEY);
    const b = raw ? (JSON.parse(raw) as SyncBase) : null;
    return b && typeof b.id === 'string' && b.sigs && typeof b.timeBox === 'string' ? b : null;
  } catch {
    return null;
  }
})();
function saveBase(b: SyncBase) {
  base = b;
  storageSet(BASE_KEY, JSON.stringify(b));
}
/** Изменение стора, которое сделал не человек, а сама сверка: отправлять его обратно незачем. */
let quiet: Workout | null = null;

/**
 * Снимок с сервера лёг в стор (старт, продолжение идущей с другого устройства): это и есть то, что
 * знает сервер. Отправлять его обратно незачем — устройство ещё ничего не меняло; раньше через 6 с
 * оно отправляло полученный снимок и откатывало отметки, дошедшие с первого устройства за это время.
 */
export function adoptServerWorkout(workoutId: string) {
  const w = useWorkout.getState().workout;
  if (!w || w.id !== workoutId) return;
  saveBase({ id: w.id, sigs: workoutSigs(w), timeBox: 'null' });
  sent.add(w.id);
  dirty = false;
  if (timer != null) { window.clearTimeout(timer); timer = null; }
}

/** Строки, которые устройство изменило с того, что знает сервер; null — не знаем, снимок целиком. */
export function touchedFor(w: Workout): string[] | undefined {
  return base && base.id === w.id ? touchedIds(base.sigs, workoutSigs(w)) : undefined;
}

/**
 * «Мало времени» для отправки — только когда поменялось здесь с того, что знает сервер (и «Вернуть как
 * было» — null): второе устройство без сжатия его не стирает. undefined — не отправлять. То же правило
 * у сохранения перед завершением (WorkoutScreen): отмену за секунды до «Завершить» фоновая отправка
 * уже не донесёт, а отчёт иначе взял бы старое сжатие с сервера.
 */
export function timeBoxFor(w: Workout, box: TimeBoxReport | null): TimeBoxReport | null | undefined {
  return base?.id === w.id && base.timeBox === JSON.stringify(box) ? undefined : box;
}

/**
 * Сервер прислал, что у нетронутых этим устройством строк там другое (отметка с другого устройства)
 * или их там уже нет (удалили на другом устройстве). Берём это к себе, если человек здесь их с
 * отправки не трогал; тронул — его правка новее, она уйдёт следующей отправкой.
 */
function pullRemote(sentW: Workout, res: SyncResult): Record<string, string> {
  const sentSigs = workoutSigs(sentW);
  const remote = new Map((res.remote ?? []).map((r) => [r.id, r]));
  const gone = new Set(res.gone ?? []);
  const cur = useWorkout.getState().workout;
  if (!cur || cur.id !== sentW.id || (!remote.size && !gone.size)) return sentSigs;
  const curSigs = workoutSigs(cur);
  const untouched = (id: string) => curSigs[id] === sentSigs[id];
  let changed = false;
  const exercises = cur.exercises
    .filter((e) => !(gone.has(e.id) && untouched(e.id) && e.sets.every((st) => !st.id || untouched(st.id))))
    .map((e) => {
      const sets = e.sets
        .filter((st) => !(st.id && gone.has(st.id) && untouched(st.id)))
        .map((st) => {
          const r = st.id ? remote.get(st.id) : undefined;
          if (!r || !untouched(st.id!)) return st;
          changed = true;
          const next = { ...st, done: r.done, weight: r.weight, reps: r.reps, rpe: r.rpe };
          sentSigs[st.id!] = setSig(e.id, next);
          return next;
        });
      if (sets.length !== e.sets.length) changed = true;
      return sets.length === e.sets.length ? (sets.some((x, i) => x !== e.sets[i]) ? { ...e, sets } : e) : { ...e, sets };
    });
  if (exercises.length !== cur.exercises.length) changed = true;
  // убранное с телефона больше не «знает» и сервер (упражнение — вместе с его подходами)
  for (const e of cur.exercises) {
    if (exercises.some((x) => x.id === e.id)) continue;
    delete sentSigs[e.id];
    for (const st of e.sets) if (st.id) delete sentSigs[st.id];
  }
  for (const id of gone) if (untouched(id)) delete sentSigs[id];
  if (changed) {
    quiet = { ...cur, exercises };
    useWorkout.setState({ workout: quiet });
  }
  return sentSigs;
}

function schedule(ms: number) {
  if (finishing) return;
  if (timer != null) window.clearTimeout(timer);
  timer = window.setTimeout(() => { timer = null; flush(); }, ms);
}

function flush(keepalive = false) {
  if (timer != null) { window.clearTimeout(timer); timer = null; }
  if (finishing || inFlight || !dirty) return;
  const st = useWorkout.getState();
  const w = st.workout;
  dirty = false;
  // в сторе бывает и завершённая — её открыли на правку; правка сохраняется своей кнопкой
  if (!w || w.status === 'completed') return;
  if (!sent.has(w.id) && !w.exercises.some((e) => e.sets.some((s) => s.done))) return;
  const touched = touchedFor(w);
  const report = timeBoxReport(st.timeBox);
  const timeBox = timeBoxFor(w, report);
  inFlight = api.syncWorkout(w, { lastActiveAtMs: st.lastActiveAtMs, keepalive, ...(touched ? { touched } : {}), ...(timeBox !== undefined ? { timeBox } : {}) })
    .then((res) => {
      sent.add(w.id);
      // теперь сервер знает отправленное (и подтянутое с другого устройства). Только если в сторе всё
      // та же тренировка: ответ мог опоздать, а её за это время отменили и начали другую — её основу
      // и строки чужой ответ не трогает
      if (res.status === 'in_progress' && useWorkout.getState().workout?.id === w.id) {
        saveBase({ id: w.id, sigs: pullRemote(w, res), timeBox: JSON.stringify(report) });
      }
      // пока телефон молчал, тренировку закрыли: из сообщения бота, автосохранением или с другого устройства.
      // merged — закрыл сервер по старому срезу, и отметки с телефона уже дописаны: черновик больше не нужен
      if ((res.status === 'completed' || res.status === 'cancelled') && useWorkout.getState().workout?.id === w.id) {
        useWorkout.getState().clear();
        onClosed?.(res.status, res.merged === true);
      }
    })
    .catch((e: unknown) => {
      if (isNetworkError(e)) { dirty = true; schedule(AFTER_FAILURE_MS); }
    })
    .finally(() => {
      inFlight = null;
      if (dirty && timer == null) schedule(AFTER_CHANGE_MS);
    });
}

/** Вышли из тренировки или свернули: отправить, что есть, не дожидаясь паузы. */
export function flushWorkoutSync() {
  dirty = true;
  flush();
}

/**
 * Перед завершением: два сохранения разом создали бы новые подходы дважды. Отправка, что уже идёт,
 * может упасть и снова попроситься в очередь, поэтому молчим до resumeWorkoutSync, а не один раз.
 */
export async function settleWorkoutSync() {
  finishing = true;
  if (timer != null) { window.clearTimeout(timer); timer = null; }
  dirty = false;
  await inFlight;
}

/** Завершение кончилось. Не удалось, и тренировка ещё здесь: отметки снова уходят в фоне. */
export function resumeWorkoutSync() {
  finishing = false;
  if (!useWorkout.getState().workout) { dirty = false; return; }
  dirty = true;
  schedule(AFTER_CHANGE_MS);
}

export function useWorkoutSync() {
  const nav = useNavigate();
  const qc = useQueryClient();
  useEffect(() => {
    onClosed = (status, merged) => {
      useApp.getState().toast(status === 'cancelled' ? 'Тренировка отменена'
        : merged ? 'Тренировка сохранена — отметки с телефона добавлены' : 'Тренировка уже сохранена');
      void qc.invalidateQueries();
      if (window.location.pathname.endsWith('/workout')) nav('/', { replace: true });
    };
    const unsubscribe = useWorkout.subscribe((s, prev) => {
      if (s.workout === prev.workout || !s.workout || s.workout === quiet) return;
      dirty = true;
      schedule(AFTER_CHANGE_MS);
    });
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(true); };
    const onOnline = () => flush();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onHidden);
    window.addEventListener('online', onOnline);
    // открыли приложение с незавершённой — отправить, что есть, и узнать, не закрыта ли она
    if (useWorkout.getState().workout) { dirty = true; schedule(1_500); }
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onHidden);
      window.removeEventListener('online', onOnline);
      onClosed = null;
    };
  }, [nav, qc]);
}
