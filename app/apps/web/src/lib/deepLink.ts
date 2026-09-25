import { useEffect } from 'react';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';

/**
 * Куда открыть приложение из сообщения бота. Кнопка под сообщением ведёт на
 * `/?article=<id>` (статья, которую прислал тренер) или `/?open=nutrition`
 * (план питания от тренера) — см. apps/api/src/client-content.ts.
 *
 * Параметры читаем один раз, при загрузке модуля, то есть до первого рендера:
 * маршрут «/» сразу перенаправляет на «/me» или «/clients» и строку запроса
 * теряет — прочитай мы её в эффекте, её бы уже не было.
 */
const initial = (() => {
  try {
    const p = new URLSearchParams(window.location.search);
    return { article: p.get('article'), open: p.get('open') };
  } catch {
    return { article: null, open: null };
  }
})();

let consumed = false;

/** Открыть нужную панель по ссылке — один раз за запуск, когда вход уже состоялся. */
export function useDeepLink(): void {
  const viewRole = useApp((s) => s.viewRole);
  useEffect(() => {
    if (consumed) return;
    consumed = true;
    const { show } = useOverlay.getState();
    // несуществующий id не страшен: панель откроет список материалов
    if (initial.article) { show('articles', { articleId: initial.article }); return; }
    // план питания — у клиента на своей карточке; тренеру такие ссылки не приходят
    if (initial.open === 'nutrition' && viewRole === 'client') {
      void api.getMyClient()
        .then((me) => { if (me) show('nutrition', { clientId: me.id }); })
        .catch(() => undefined);
    }
  }, [viewRole]);
}
