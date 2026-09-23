import { useCallback } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, type NavigateOptions } from 'react-router-dom';
import { motionState, prefersReducedMotion } from './motion.js';

/**
 * Переходы между экранами на View Transitions API.
 *
 * Браузер сам делает снимок «до», мы синхронно отрисовываем новый экран, и он
 * анимирует разницу: страница уезжает по оси, а элементы с одинаковым
 * view-transition-name (кольцо готовности клиента в списке и в профиле)
 * перелетают из одного места в другое.
 *
 * Есть в Chrome/Android-webview и Safari 18+. Где API нет, стоит «уменьшить
 * движение» или вкладка скрыта — просто выполняем переход, как раньше.
 * Любая ошибка внутри API не должна стоить перехода: навигация важнее анимации.
 */
export type TransitionKind = 'forward' | 'back' | 'tab' | 'theme';

type ViewTransitionLike = { finished: Promise<void>; ready: Promise<void> };
type DocWithVT = Document & { startViewTransition?: (cb: () => void | Promise<void>) => ViewTransitionLike };

let seq = 0;

export function supportsViewTransitions(): boolean {
  try {
    return typeof (document as DocWithVT).startViewTransition === 'function' && !prefersReducedMotion();
  } catch {
    return false;
  }
}

/**
 * Выполнить обновление интерфейса как анимированный переход. Возвращает сам переход (или null).
 * Синхронное обновление отрисовывается через flushSync; асинхронное (возврат по
 * истории — popstate приходит не сразу) должно само дождаться новой отрисовки.
 */
export function withTransition(update: () => void | Promise<void>, kind: TransitionKind = 'forward'): ViewTransitionLike | null {
  const doc = document as DocWithVT;
  if (!supportsViewTransitions() || document.hidden) {
    update();
    return null;
  }
  const root = document.documentElement;
  let ran = false;
  // быстрый второй тап запускает новый переход, а старый браузер обрывает —
  // его «конец» не должен снимать разметку с нового
  const token = ++seq;
  try {
    root.dataset.vt = kind;
    motionState.viewTransition = true;
    const t = doc.startViewTransition!(() => {
      ran = true;
      // flushSync: браузеру нужен готовый новый экран в момент снимка «после»
      let result: void | Promise<void> = undefined;
      flushSync(() => { result = update(); });
      return result;
    });
    const done = () => {
      if (token !== seq) return;
      motionState.viewTransition = false;
      delete root.dataset.vt;
    };
    t.finished.then(done, done);
    // Пропущенный переход (дубль имени, свёрнутое окно) отклоняет ready, но колбэк
    // браузер вызывает всё равно — повторять update здесь нельзя: был бы второй
    // переход по истории. Только гасим «необработанное отклонение».
    t.ready.catch(() => undefined);
    return t;
  } catch {
    motionState.viewTransition = false;
    delete root.dataset.vt;
    if (!ran) void update();
    return null;
  }
}

/**
 * Шаг назад по истории с анимацией «назад». history.back() асинхронный: новый
 * экран появится только после popstate. React рисует обновление из popstate
 * синхронно (дискретное событие) ещё до ближайшей макрозадачи, поэтому ждём
 * popstate + setTimeout(0). requestAnimationFrame здесь нельзя: пока браузер
 * ждёт колбэк перехода, отрисовка приостановлена и кадры не наступают — раньше
 * это превращало каждое «назад» в заморозку на 350 мс. Страховка по таймеру
 * осталась — если назад идти некуда, popstate не придёт.
 */
function backUpdate(goBack: () => void): () => Promise<void> {
  return () =>
    new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.removeEventListener('popstate', onPop);
        resolve();
      };
      const onPop = () => setTimeout(finish, 0);
      window.addEventListener('popstate', onPop);
      setTimeout(finish, 350);
      goBack();
    });
}

/**
 * Пока переход ждёт новый экран, страница ещё жива и принимает нажатия: второй
 * тап по «назад» ушёл бы на два экрана. Лишние вызовы в это время игнорируем.
 */
let navPending = false;

/**
 * Навигация с переходом. go('/clients/1') — вперёд, go(-1) — назад,
 * go('/library', 'tab') — смена вкладки (без направления, мягкий подъём).
 */
export function useTransitionNav() {
  const nav = useNavigate();
  return useCallback(
    (to: string | number, kind?: TransitionKind, opts?: NavigateOptions) => {
      if (navPending) return;
      const t = typeof to === 'number'
        ? withTransition(backUpdate(() => nav(to)), kind ?? 'back')
        : withTransition(() => nav(to, opts), kind ?? 'forward');
      if (!t) return; // без анимации переход уже случился синхронно
      navPending = true;
      const release = () => { navPending = false; };
      const done = (t as { updateCallbackDone?: Promise<void> }).updateCallbackDone ?? t.finished;
      done.then(release, release);
      setTimeout(release, 1500); // страховка: навигацию нельзя заблокировать навсегда
    },
    [nav],
  );
}

/**
 * Смена темы «кругом» из точки нажатия: новая тема растекается от кнопки.
 * Анимация задаётся из JS (Web Animations), потому что центр круга — координаты
 * пальца, а в CSS их не передать надёжно во все движки.
 */
export function revealTheme(update: () => void, origin?: { x: number; y: number }) {
  const t = withTransition(update, 'theme');
  if (!t) return;
  const x = origin?.x ?? window.innerWidth - 40;
  const y = origin?.y ?? 40;
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  t.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', pseudoElement: '::view-transition-new(root)' } as KeyframeAnimationOptions,
      );
    })
    .catch(() => undefined);
}

/** Имя общего элемента для перелёта между экранами (должно быть CSS-идентификатором). */
export function vtName(kind: string, id: string): string {
  return `vt-${kind}-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}
