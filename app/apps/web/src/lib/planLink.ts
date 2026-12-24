/**
 * Кнопка «Начать тренировку» под бесплатной неделей в боте «БАЗА» открывает приложение с `?plan=<заказ>`.
 * Читаем при загрузке модуля, до первого рендера: маршрут «/» уводит на «/me» и теряет строку запроса.
 */
const initial = (() => {
  try {
    const raw = new URLSearchParams(window.location.search).get('plan');
    return raw && /^[\w-]{1,64}$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
})();

export const takePlanLink = (): string | null => initial;
