import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { isNetworkError } from './errors.js';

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
let onClosed: ((status: 'completed' | 'cancelled') => void) | null = null;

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
  inFlight = api.syncWorkout(w, { lastActiveAtMs: st.lastActiveAtMs, keepalive })
    .then((res) => {
      sent.add(w.id);
      // пока телефон молчал, тренировку закрыли: из сообщения бота, автосохранением или с другого устройства
      if ((res.status === 'completed' || res.status === 'cancelled') && useWorkout.getState().workout?.id === w.id) {
        useWorkout.getState().clear();
        onClosed?.(res.status);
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
    onClosed = (status) => {
      useApp.getState().toast(status === 'completed' ? 'Тренировка уже сохранена' : 'Тренировка отменена');
      void qc.invalidateQueries();
      if (window.location.pathname.endsWith('/workout')) nav('/', { replace: true });
    };
    const unsubscribe = useWorkout.subscribe((s, prev) => {
      if (s.workout === prev.workout || !s.workout) return;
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
