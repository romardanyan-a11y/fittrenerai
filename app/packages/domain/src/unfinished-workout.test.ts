import { describe, expect, it } from 'vitest';
import { sessionOnComplete, sessionOnDelete, unfinishedAction } from './unfinished-workout.js';

const H = 3_600_000;
const NOW = Date.parse('2026-11-03T12:00:00Z');
const base = { startedAtMs: NOW - 2 * H, lastActiveAtMs: NOW - H, doneSets: 5, noticed: false, nowMs: NOW };

describe('unfinishedAction', () => {
  it('идущую тренировку не трогает', () => {
    expect(unfinishedAction(base)).toBe('none');
  });
  it('через 3 часа простоя спрашивает, и только раз', () => {
    const idle = { ...base, lastActiveAtMs: NOW - 3 * H };
    expect(unfinishedAction(idle)).toBe('ask');
    expect(unfinishedAction({ ...idle, noticed: true })).toBe('none');
  });
  it('через сутки сохраняет отмеченное, даже если уже спрашивал', () => {
    const idle = { ...base, startedAtMs: NOW - 30 * H, lastActiveAtMs: NOW - 24 * H, noticed: true };
    expect(unfinishedAction(idle)).toBe('save');
  });
  it('без отметок на сервере не сохраняет: они могут быть на телефоне', () => {
    const idle = { ...base, startedAtMs: NOW - 48 * H, lastActiveAtMs: null, doneSets: 0 };
    expect(unfinishedAction(idle)).toBe('ask');
    expect(unfinishedAction({ ...idle, noticed: true })).toBe('none');
  });
  it('нет данных о последнем действии — считает от старта', () => {
    expect(unfinishedAction({ ...base, startedAtMs: NOW - 4 * H, lastActiveAtMs: null, doneSets: 0 })).toBe('ask');
  });
  it('старше двух недель не трогает', () => {
    expect(unfinishedAction({ ...base, startedAtMs: NOW - 15 * 24 * H, lastActiveAtMs: NOW - 15 * 24 * H })).toBe('none');
  });
});

describe('sessionOnComplete', () => {
  const done = { carryover: false, workDone: true, autoSaved: false };
  it('обычное завершение списывает', () => {
    expect(sessionOnComplete(done)).toBe('burn');
  });
  it('автосохранение не списывает, а спрашивает тренера', () => {
    expect(sessionOnComplete({ ...done, autoSaved: true })).toBe('ask_coach');
  });
  it('«Добить» и одна разминка — не занятие, и у автосохранённой спрашивать не о чем', () => {
    expect(sessionOnComplete({ ...done, carryover: true })).toBe('none');
    expect(sessionOnComplete({ ...done, workDone: false })).toBe('none');
    expect(sessionOnComplete({ carryover: true, workDone: true, autoSaved: true })).toBe('none');
    expect(sessionOnComplete({ carryover: false, workDone: false, autoSaved: true })).toBe('none');
  });
});

describe('sessionOnDelete', () => {
  it('записанный на тренировке пакет возвращает занятие', () => {
    expect(sessionOnDelete({ endsAt: null })).toBe('session');
  });
  it('записанный абонемент на срок откатывает посещение', () => {
    expect(sessionOnDelete({ endsAt: new Date('2026-12-01T00:00:00Z') })).toBe('visit');
  });
  it('записи нет — ничего не списывали, пакет не меняется', () => {
    expect(sessionOnDelete(null)).toBe('none');
  });
});
