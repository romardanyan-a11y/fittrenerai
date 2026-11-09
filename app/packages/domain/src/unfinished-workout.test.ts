import { describe, expect, it } from 'vitest';
import { lateSyncAction, liveRunning, sessionOnComplete, sessionOnDelete, startDecision, unfinishedAction } from './unfinished-workout.js';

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

describe('lateSyncAction', () => {
  const closed = NOW - 24 * H;
  const late = { status: 'completed', autoSaved: true, noticed: true, completedAtMs: closed, localLastActiveAtMs: closed + 40 * 60_000, editedAfterClose: false, ownChanges: false, nowMs: NOW };
  it('автосохранение по старому срезу, у телефона отметки новее — принимает', () => {
    expect(lateSyncAction(late)).toBe('merge');
  });
  it('«Сохранить» в боте по старому срезу, телефон новее — принимает', () => {
    expect(lateSyncAction({ ...late, autoSaved: false, noticed: true })).toBe('merge');
  });
  it('у телефона ничего новее нет — тренировка закрыта', () => {
    expect(lateSyncAction({ ...late, localLastActiveAtMs: closed })).toBe('closed');
    expect(lateSyncAction({ ...late, localLastActiveAtMs: closed - H })).toBe('closed');
  });
  it('закрыл сам человек с другого устройства, телефон шлёт снимок целиком — не переписывает', () => {
    expect(lateSyncAction({ ...late, autoSaved: false, noticed: false })).toBe('closed');
    expect(lateSyncAction({ ...late, autoSaved: false, noticed: false, completedAtMs: NOW - H, nowMs: NOW })).toBe('closed');
  });
  describe('закрыл человек с другого устройства, телефон называет свои строки', () => {
    const person = { ...late, autoSaved: false, noticed: false, ownChanges: true, completedAtMs: NOW - 10 * 60_000 };
    it('отметки не успели дойти до «Завершить» — принимает, даже если на телефоне они раньше закрытия', () => {
      expect(lateSyncAction({ ...person, localLastActiveAtMs: NOW - 12 * 60_000 })).toBe('merge');
      expect(lateSyncAction({ ...person, localLastActiveAtMs: NOW - 5 * 60_000 })).toBe('merge');
      expect(lateSyncAction({ ...person, localLastActiveAtMs: null })).toBe('merge');
    });
    it('своих правок нет — нечего добавлять', () => {
      expect(lateSyncAction({ ...person, ownChanges: false })).toBe('closed');
    });
    it('закрыта больше суток назад — не трогаем', () => {
      expect(lateSyncAction({ ...person, completedAtMs: NOW - 25 * H })).toBe('closed');
      expect(lateSyncAction({ ...person, completedAtMs: NOW - 24 * H })).toBe('merge');
    });
    it('отменённую, вернувшуюся в расписание и правленную в истории — не трогаем', () => {
      expect(lateSyncAction({ ...person, status: 'cancelled' })).toBe('closed');
      expect(lateSyncAction({ ...person, status: 'planned' })).toBe('closed');
      expect(lateSyncAction({ ...person, editedAfterClose: true })).toBe('closed');
    });
  });
  it('отменённую и вернувшуюся в расписание не оживляет', () => {
    expect(lateSyncAction({ ...late, status: 'cancelled' })).toBe('closed');
    expect(lateSyncAction({ ...late, status: 'planned' })).toBe('closed');
  });
  it('после закрытия правили в истории — старый телефон не затирает правку', () => {
    expect(lateSyncAction({ ...late, editedAfterClose: true })).toBe('closed');
  });
  it('нет времени у телефона или у закрытия — сравнивать не с чем', () => {
    expect(lateSyncAction({ ...late, localLastActiveAtMs: null })).toBe('closed');
    expect(lateSyncAction({ ...late, completedAtMs: null })).toBe('closed');
  });
});

describe('liveRunning', () => {
  const M = 60_000;
  it('начата 10 минут назад, отметок нет — идёт', () => {
    expect(liveRunning({ startedAtMs: NOW - 10 * M, lastActiveAtMs: null, nowMs: NOW })).toBe(true);
  });
  it('3 часа без действий — уже не идёт', () => {
    expect(liveRunning({ startedAtMs: NOW - 5 * H, lastActiveAtMs: NOW - (3 * H - M), nowMs: NOW })).toBe(true);
    expect(liveRunning({ startedAtMs: NOW - 5 * H, lastActiveAtMs: NOW - 3 * H, nowMs: NOW })).toBe(false);
  });
  it('решает простой, а не возраст', () => {
    expect(liveRunning({ startedAtMs: NOW - 5 * 24 * H, lastActiveAtMs: NOW - H, nowMs: NOW })).toBe(true);
  });
  it('без отметок считает от старта', () => {
    expect(liveRunning({ startedAtMs: NOW - 4 * H, lastActiveAtMs: null, nowMs: NOW })).toBe(false);
  });
});

describe('startDecision', () => {
  const live = { startedAtMs: NOW - H, lastActiveAtMs: NOW - 5 * 60_000 };
  const base = { assign: false, resave: false, resume: false, running: live, nowMs: NOW };
  it('назначить в расписание можно при любой идущей', () => {
    expect(startDecision({ ...base, assign: true })).toBe('create');
  });
  it('пересохранение потерянной идёт мимо проверки', () => {
    expect(startDecision({ ...base, resave: true })).toBe('create');
  });
  it('идёт живая и просят продолжить — продолжаем её', () => {
    expect(startDecision({ ...base, resume: true })).toBe('resume');
  });
  it('идёт живая, продолжить не просили — отказ', () => {
    expect(startDecision(base)).toBe('busy');
  });
  it('брошенная больше 3 часов назад новой не мешает', () => {
    expect(startDecision({ ...base, resume: true, running: { startedAtMs: NOW - 6 * H, lastActiveAtMs: NOW - 4 * H } })).toBe('create');
    expect(startDecision({ ...base, running: null })).toBe('create');
  });
});
