import { useSyncExternalStore } from 'react';
import { storageGet, storageSet } from './storage.js';

/**
 * Тактильный саунд-дизайн тренировки — синтез через Web Audio API, без внешних файлов.
 * Короткие фильтрованные импульсы (шум + pitch-drop + тёплые гармоники через lowpass),
 * чтобы поверх музыки в наушниках звучало как физичный инструмент, а не писк.
 * Выключаются в «Я → Оформление».
 */

export type SoundKind = 'set' | 'better' | 'record' | 'finish' | 'tap' | 'tick' | 'go' | 'plate';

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
let noiseBuf: AudioBuffer | null = null;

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

/** Короткий буфер белого шума (120 мс) для тактильных щелчков — создаётся один раз. */
function getNoise(c: Ctx): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
  const len = Math.floor(c.sampleRate * 0.12);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

/** Фильтрованный шумовой импульс — даёт физичность щелчка замка или касания. */
function clickBurst(c: Ctx, at: number, dur: number, freq: number, q: number, gain: number): void {
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(freq, at);
  filter.Q.setValueAtTime(q, at);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(at);
  src.stop(at + dur + 0.01);
}

/** Тональный удар с падением высоты (pitch-drop) — ощущение веса и механики. */
function thump(c: Ctx, at: number, fromHz: number, toHz: number, dur: number, gain: number, type: OscillatorType = 'sine'): void {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(fromHz, at);
  osc.frequency.exponentialRampToValueAtTime(Math.max(30, toHz), at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(c.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

/** Тёплая нота через lowpass — без резких верхних призвуков в наушниках. */
function warmNote(c: Ctx, freq: number, at: number, dur: number, gain = 0.06, type: OscillatorType = 'triangle', cutoff = 2400): void {
  const osc = c.createOscillator();
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(cutoff, at);
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.014);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(lp).connect(g).connect(c.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

export function playSound(kind: SoundKind): void {
  if (!soundEnabled()) return;
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.005;
  switch (kind) {
    case 'tap':
      // сухой тактильный микро-клик
      clickBurst(c, t, 0.018, 2200, 1.8, 0.045);
      thump(c, t, 760, 320, 0.028, 0.03, 'sine');
      break;
    case 'plate':
      // глухой удар блина о втулку + короткий металлический призвук
      thump(c, t, 230, 82, 0.095, 0.09, 'sine');
      clickBurst(c, t, 0.024, 1850, 3.2, 0.055);
      warmNote(c, 1380, t, 0.045, 0.018, 'triangle', 2600);
      break;
    case 'set':
      // «щелчок замка» + мягкий подтверждающий интервал вверх
      clickBurst(c, t, 0.022, 2600, 2.2, 0.05);
      thump(c, t, 460, 290, 0.045, 0.04, 'sine');
      warmNote(c, 587.3, t + 0.03, 0.11, 0.048, 'triangle', 2000);
      warmNote(c, 880, t + 0.085, 0.14, 0.045, 'sine', 2200);
      break;
    case 'better':
      // тёплая квинта вверх: обогнал прошлую тренировку
      clickBurst(c, t, 0.02, 2800, 2.0, 0.04);
      warmNote(c, 587.3, t, 0.16, 0.055, 'triangle', 2100);
      warmNote(c, 880, t + 0.08, 0.22, 0.055, 'triangle', 2400);
      warmNote(c, 1174.7, t + 0.15, 0.28, 0.045, 'sine', 2600);
      break;
    case 'record':
      // благородная глубокая фанфара (C-maj9, без писка)
      thump(c, t, 180, 90, 0.14, 0.06, 'sine');
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        warmNote(c, f, t + i * 0.075, 0.34, 0.055, 'triangle', 2400),
      );
      warmNote(c, 1174.66, t + 0.32, 0.5, 0.035, 'sine', 2200);
      break;
    case 'tick':
      // приглушённый тик механического секундомера
      clickBurst(c, t, 0.015, 3200, 4.0, 0.035);
      thump(c, t, 1100, 650, 0.02, 0.018, 'sine');
      break;
    case 'go':
      // отдых окончен: чистый двойной гонг старта
      clickBurst(c, t, 0.02, 2400, 2.0, 0.04);
      warmNote(c, 659.25, t, 0.15, 0.06, 'triangle', 2200);
      warmNote(c, 987.77, t + 0.11, 0.26, 0.065, 'triangle', 2500);
      break;
    case 'finish':
      // глубокий финальный аккорд (G-maj7): «закрыл тренировку»
      thump(c, t, 196, 98, 0.22, 0.07, 'sine');
      [392, 493.88, 587.33, 739.99].forEach((f) => warmNote(c, f, t + 0.02, 0.85, 0.032, 'sine', 1900));
      [783.99, 987.77, 1174.66].forEach((f, i) => warmNote(c, f, t + 0.14 + i * 0.085, 0.52, 0.038, 'triangle', 2200));
      break;
  }
}
