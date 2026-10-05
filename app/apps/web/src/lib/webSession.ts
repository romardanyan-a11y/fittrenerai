import { storageGet, storageSet, storageRemove } from './storage.js';

/**
 * Сессия сайта — приложение открыто не в Telegram, а в браузере или значком на экране
 * телефона. Внутри Telegram вход каждый раз по подписи Telegram, токен хранить незачем;
 * на сайте вход — через бота один раз (WebLoginScreen), дальше токен живёт здесь.
 */
const KEY = 'fit.webToken.v1';

export const webToken = (): string | null => storageGet(KEY);
export const saveWebToken = (token: string) => storageSet(KEY, token);
export const clearWebToken = () => storageRemove(KEY);

/** Открыто значком с экрана телефона (установленное приложение), а не вкладкой браузера. */
export function isStandalone(): boolean {
  try {
    return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/**
 * Приложение работает как сайт: не в Telegram и с настоящим сервером. Демо (mock) изображает
 * Telegram — там «сайтовые» подсказки только после демо-входа ?weblogin=1.
 */
export function webMode(): boolean {
  let inTelegram = false;
  try {
    inTelegram = Boolean((window as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData);
  } catch {
    /* нет Telegram — значит, сайт */
  }
  if (inTelegram) return false;
  return (import.meta.env.VITE_API_MODE as string) === 'live' || storageGet('fit.mock.webIn') === '1';
}
