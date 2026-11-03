import crypto from 'node:crypto';
import { safeEqual } from './security.js';

/**
 * Проверка initData мини-приложения Telegram: подпись токеном бота (постоянное сравнение) и срок.
 * Строка ходит через адрес на зеркало, в beacon и в историю браузера: без срока перехваченная
 * давала бы вход навсегда. Telegram выдаёт свежую при каждом открытии, а вход живёт своей сессией
 * на 30 дней, поэтому долгая открытая тренировка от срока initData не зависит.
 */
const MAX_AGE_SEC = 24 * 3600;
/** Часы телефона могут спешить: на столько auth_date из будущего ещё верим. */
const CLOCK_SKEW_SEC = 300;

export interface TelegramUser {
  id: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  /** t.me/<bot>/app?startapp=XXX → Telegram кладёт XXX сюда (инвайт-код клиента) */
  startParam?: string;
  /** есть только у пользователей с открытым фото профиля — бесплатный аватар «из коробки» */
  photoUrl?: string;
  /** человек разрешил боту писать ему первым (allows_write_to_pm) */
  allowsWriteToPm?: boolean;
}

export function validateInitData(initData: string, botToken: string, now = Date.now()): TelegramUser | null {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  if (!safeEqual(computed, hash)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0) return null;
  const age = now / 1000 - authDate;
  if (age > MAX_AGE_SEC || age < -CLOCK_SKEW_SEC) return null;

  try {
    const user = JSON.parse(params.get('user') ?? '{}');
    return {
      id: String(user.id),
      username: user.username,
      firstName: user.first_name,
      lastName: user.last_name,
      startParam: params.get('start_param') ?? undefined,
      photoUrl: typeof user.photo_url === 'string' ? user.photo_url : undefined,
      allowsWriteToPm: user.allows_write_to_pm === true,
    };
  } catch {
    return null;
  }
}

