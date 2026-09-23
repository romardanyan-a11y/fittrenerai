/**
 * Человеческие сообщения об ошибках вместо кодов из API/сети.
 * Коды бросает api/live.ts (NETWORK_ERROR, RATE_LIMITED, коды бэкенда).
 * Прод на бесплатном Render засыпает — первый запрос будит его 30–60с, поэтому
 * NETWORK_ERROR чаще всего = «сервер просыпается», а не «всё сломалось».
 */
const MESSAGES: Record<string, string> = {
  NETWORK_ERROR: 'Сервер не отвечает — возможно, просыпается после простоя. Подождите ~минуту и потяните вниз, чтобы обновить.',
  BAD_RESPONSE: 'Сервер вернул неожиданный ответ. Попробуйте обновить.',
  RATE_LIMITED: 'Слишком много запросов подряд — подождите немного и повторите.',
  AUTH_REQUIRED: 'Сессия истекла — закройте и снова откройте приложение.',
  AUTH_INVALID: 'Не удалось подтвердить вход — откройте приложение заново из Telegram.',
  LIMIT_REACHED: 'Достигнут лимит по тарифу. Оформите Pro, чтобы снять ограничение.',
  FILE_TOO_LARGE: 'Файл слишком большой — максимум 20 МБ.',
  NO_TELEGRAM: 'Для этого действия нужен вход через Telegram.',
  UPLOAD_FAILED: 'Не удалось загрузить файл. Попробуйте ещё раз.',
  CLIENT_NOT_FOUND: 'Клиент не найден.',
  WORKOUT_NOT_FOUND: 'Тренировка не найдена.',
  PLAN_NOT_FOUND: 'Тариф не найден.',
  FORBIDDEN: 'Нет доступа к этому действию.',
  CLIENT_NO_TELEGRAM: 'Клиент ещё не подключил Telegram — сначала отправьте ему приглашение.',
  NO_PAYMENT_DETAILS: 'Сначала укажите реквизиты для оплаты во вкладке «Я».',
  SEND_FAILED: 'Не удалось отправить в Telegram — возможно, клиент заблокировал бота.',
  INVOICE_CANCELLED: 'Этот счёт уже отменён.',
  INVOICE_PAID: 'Этот счёт уже оплачен.',
};

/** Код ошибки или Error → короткое понятное сообщение на русском. */
export function errorText(e: unknown, fallback = 'Что-то пошло не так. Попробуйте ещё раз.'): string {
  const code = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return MESSAGES[code] ?? fallback;
}

/** true, если ошибка — про недоступную сеть/сервер (для особого «сервер просыпается» UX). */
export function isNetworkError(e: unknown): boolean {
  const code = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return code === 'NETWORK_ERROR' || code === 'RATE_LIMITED';
}
