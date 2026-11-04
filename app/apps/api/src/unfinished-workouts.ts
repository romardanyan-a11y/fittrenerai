import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';
import { pluralRu, unfinishedAction, UNFINISHED_WINDOW_MS } from '@fit/domain';
import { tgCall, onBotCallback, closeButtons, openAppKeyboard, appUrl, type BotCallbackQuery } from './telegram-bot.js';
import { onWorkoutCompleted, saveReadinessAfterWorkout } from './features.js';
import { invalidateReadiness } from './readiness-cache.js';
import { localHour, TZ } from './time.js';
import { validTimeZone } from './program-schedule.js';

/**
 * Незавершённая тренировка: бот спрашивает, сохранить ли её, а через сутки сохраняем сами (правила —
 * domain/unfinished-workout.ts). Отметки подходов приходят с телефона в фоне (lib/workoutSync.ts).
 *
 * Только те, кто ведёт тренировку сам: занимающийся сам, клиент, который начал её сам или получил
 * назначенной (mode online, server.ts), и клиент, начавший запись тренера на своём телефоне
 * (startedByClient): для тренера она остаётся очной. Очную, которую начал тренер, не трогаем.
 *
 * Автосохранение занятие из пакета не списывает: человек ничего не подтверждал, а занятие оплачено.
 * Было ли оно, решает тренер (onWorkoutCompleted). Ответ «Сохранить» в боте — обычное завершение.
 *
 * Пишем с 9 до 21 по часам человека, как напоминание о серии; пояс неизвестен — по Москве.
 */
const HOUR_FROM = 9;
const HOUR_TO = 21;

const setsWord = (n: number) => pluralRu(n, 'подход', 'подхода', 'подходов');
const nameOf = (title: string | null) => (title ? `«${title}»` : 'без названия');

/**
 * Закрывает тренировку временем последнего действия: в тот день и без часов простоя.
 * autoSaved пишем одним обновлением со статусом: по нему решается списание (onWorkoutCompleted).
 */
async function finishAt(tenantId: string, workoutId: string, lastActiveAtMs: number | null, autoSaved: boolean) {
  const w = await prisma.workout.findFirst({
    where: { id: workoutId, tenantId },
    include: { exercises: { include: { exercise: { include: { muscles: { include: { muscleGroup: true } } } }, sets: true } } },
  });
  if (!w || w.status !== 'in_progress') return false;
  const completedAt = new Date(lastActiveAtMs ?? Date.now());
  // могли завершить в ту же секунду с телефона — засчитываем один раз
  const claimed = await prisma.workout.updateMany({ where: { id: workoutId, status: 'in_progress' }, data: { status: 'completed', completedAt, autoSaved } });
  if (claimed.count === 0) return false;
  invalidateReadiness(tenantId, w.clientId);
  await saveReadinessAfterWorkout(tenantId, w.clientId, w.exercises);
  await onWorkoutCompleted(tenantId, workoutId);
  return true;
}

function lastActiveOf(w: { lastActiveAt: Date | null; exercises: Array<{ sets: Array<{ updatedAt: Date }> }> }): number | null {
  if (w.lastActiveAt) return w.lastActiveAt.getTime();
  const times = w.exercises.flatMap((e) => e.sets.map((s) => s.updatedAt.getTime()));
  return times.length ? Math.max(...times) : null;
}

export async function runUnfinishedWorkouts(now = new Date()) {
  const rows = await prisma.workout.findMany({
    where: {
      status: 'in_progress',
      startedAt: { gte: new Date(now.getTime() - UNFINISHED_WINDOW_MS) },
      client: { user: { telegramUserId: { not: null } } },
      OR: [{ mode: 'online' }, { startedByClient: true }, { client: { tenant: { type: SELF_TENANT } } }],
    },
    select: {
      id: true, tenantId: true, title: true, startedAt: true, lastActiveAt: true, unfinishedNoticeAt: true,
      client: { select: { timeZone: true, user: { select: { telegramUserId: true } }, coach: { select: { comebackNudges: true } } } },
      exercises: { select: { sets: { where: { completed: true }, select: { updatedAt: true } } } },
    },
    take: 500,
  });
  let asked = 0;
  let saved = 0;
  for (const w of rows) {
    const chat = w.client.user?.telegramUserId;
    if (!chat || !w.startedAt) continue;
    const hour = localHour(now, validTimeZone(w.client.timeZone ?? TZ));
    if (hour < HOUR_FROM || hour >= HOUR_TO) continue;
    const doneSets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
    const lastActiveAtMs = lastActiveOf(w);
    const action = unfinishedAction({
      startedAtMs: w.startedAt.getTime(), lastActiveAtMs, doneSets, noticed: !!w.unfinishedNoticeAt, nowMs: now.getTime(),
    });
    if (action === 'save') {
      if (!(await finishAt(w.tenantId, w.id, lastActiveAtMs, true))) continue;
      saved += 1;
      await tgCall('sendMessage', {
        chat_id: chat,
        text: `Тренировка ${nameOf(w.title)} сохранена: ${setsWord(doneSets)}. Поправить можно в истории тренировок.`,
        reply_markup: openAppKeyboard('Открыть', '/me/program'),
      }).catch(() => null);
    } else if (action === 'ask' && w.client.coach?.comebackNudges !== false) {
      const claimed = await prisma.workout.updateMany({ where: { id: w.id, unfinishedNoticeAt: null }, data: { unfinishedNoticeAt: now } });
      if (claimed.count === 0) continue;
      asked += 1;
      await tgCall('sendMessage', doneSets > 0 ? {
        chat_id: chat,
        text: `Тренировка ${nameOf(w.title)} не завершена: отмечено ${setsWord(doneSets)}. Сохранить?`,
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ Сохранить', callback_data: `uw:${w.id}` }],
            [{ text: 'Продолжить', web_app: { url: appUrl('/me') } }],
          ],
        },
      } : {
        chat_id: chat,
        text: `Тренировка ${nameOf(w.title)} не завершена. Если она сделана, открой приложение и заверши: отметки лежат на телефоне. Там же её можно отменить.`,
        reply_markup: openAppKeyboard('Открыть', '/me'),
      }).catch(() => null);
    }
  }
  return { asked, saved };
}

async function onSaveAnswer(q: BotCallbackQuery, workoutId: string) {
  const w = await prisma.workout.findUnique({
    where: { id: workoutId },
    select: {
      id: true, tenantId: true, status: true, lastActiveAt: true, mode: true, startedByClient: true, unfinishedNoticeAt: true,
      client: { select: { tenant: { select: { type: true } }, user: { select: { telegramUserId: true } } } },
      exercises: { select: { sets: { where: { completed: true }, select: { updatedAt: true } } } },
    },
  });
  if (!w) { await closeButtons(q, 'Этой тренировки уже нет.'); return 'Неактуально'; }
  if (w.client.user?.telegramUserId !== String(q.from.id)) return 'Эта кнопка не для вас';
  // кнопка от прошлого запуска: запись отменили, и теперь её ведёт тренер. Отмена стирает отметку о вопросе
  const rescued = w.mode === 'online' || w.startedByClient || w.client.tenant.type === SELF_TENANT;
  if (w.status !== 'in_progress' || !rescued || !w.unfinishedNoticeAt) { await closeButtons(q, 'Эта тренировка уже закрыта.'); return 'Уже закрыта'; }
  const ok = await finishAt(w.tenantId, w.id, lastActiveOf(w), false);
  await closeButtons(q, ok ? '✅ Сохранена — засчитана в неделю и серию.' : 'Эта тренировка уже закрыта.');
  return ok ? 'Сохранена' : 'Уже закрыта';
}

export function registerUnfinishedWorkouts() {
  onBotCallback('uw', onSaveAnswer);
}
