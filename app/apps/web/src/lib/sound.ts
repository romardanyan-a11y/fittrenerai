import { useSyncExternalStore } from 'react';
import { storageGet, storageSet } from './storage.js';

/**
 * Звуки тренировки — синтезом (WebAudio), без файлов: ничего не качается и не весит.
 * Просьба владельца: «чтобы кнопки нажимаем — какие-то звуки… дофаминово».
 * Тихие и короткие: подход отмечен — щелчок, лучше прошлого — перезвон, рекорд —
 * фанфара, тренировка завершена — аккорд. Выключаются в «Я → Оформление».
 */

export type SoundKind = 'set' | 'better' | 'record' | 'finish' | 'tap' | 'tick' | 'go';

const KEY = 'fit.sound';
const listeners = new Set<() => void>();

export function soundEnabled(): boolean {
  return storageGet(KEY) !== 'off';
}

export function setSoundEnabled(on: boolean): void {
  storageSet(KEY, on ? 'on' : 'off');
  listeners.forEach((l) => l());
  if (on) playSound('tap');
}

export function useSoundEnabled(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    soundEnabled,
    () => true,
  );
}

type Ctx = AudioContext;
let ctx: Ctx | null = null;
function audio(): Ctx | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Одна нота: мягкая атака и затухание, чтобы не щёлкало. */
function note(c: Ctx, freq: number, at: number, dur: number, gain = 0.07, type: OscillatorType = 'sine'): void {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(c.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

export function playSound(kind: SoundKind): void {
  if (!soundEnabled()) return;
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  switch (kind) {
    case 'tap':
      note(c, 880, t, 0.06, 0.04, 'triangle');
      break;
    case 'set':
      // «тук-тук» вверх: подход засчитан
      note(c, 660, t, 0.09, 0.06, 'triangle');
      note(c, 990, t + 0.07, 0.12, 0.05, 'triangle');
      break;
    case 'better':
      note(c, 784, t, 0.14, 0.06);
      note(c, 1175, t + 0.1, 0.22, 0.06);
      break;
    case 'record':
      // фанфара: до-ми-соль-до
      [523, 659, 784, 1047].forEach((f, i) => note(c, f, t + i * 0.09, 0.28, 0.07, 'triangle'));
      note(c, 1568, t + 0.4, 0.45, 0.04);
      break;
    case 'tick':
      // отсчёт последних секунд отдыха — едва слышно
      note(c, 1320, t, 0.05, 0.03, 'sine');
      break;
    case 'go':
      // отдых окончен: «пора» — две ноты вверх, заметнее отсчёта
      note(c, 880, t, 0.12, 0.06, 'triangle');
      note(c, 1320, t + 0.12, 0.22, 0.06, 'triangle');
      break;
    case 'finish':
      [392, 494, 587, 784].forEach((f) => note(c, f, t, 0.9, 0.035, 'sine'));
      [784, 988, 1175].forEach((f, i) => note(c, f, t + 0.18 + i * 0.1, 0.5, 0.04, 'triangle'));
      break;
  }
}
