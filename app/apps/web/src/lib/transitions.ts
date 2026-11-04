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

/**
 * Гриф летит в тренировку (разбор облика 03.11.2026, приём 2): экран сменился, а гриф не исчез —
 * долетел с карточки дня на своё место в первом упражнении.
 *
 * Имя view-transition-name ставится только отсюда и только на время перехода: два элемента с одним
 * именем на экране — и браузер отменяет весь переход. Поэтому сначала снимаем его с прошлого.
 */
const BAR_NAME = 'setly-bar';
// рисунок, а не блок с подписью: у подписи своё место, а так снимки «до» и «после» одной формы
const FEED_BAR = '[data-focus-scroll] .loaded-bar svg';
const HOME_BAR = '.gym-card .loaded-bar svg';
/** Тренировка открывается не мгновенно: запрос старта. Дольше держать старый экран нельзя — лучше обычный переход. */
const BAR_WAIT_MS = 420;
export type BarFlight = 'to-workout' | 'to-home';

let namedBar: (HTMLElement | SVGElement) | null = null;
function nameBar(el: HTMLElement | SVGElement | null) {
  if (namedBar && namedBar !== el) namedBar.style.removeProperty('view-transition-name');
  namedBar = el;
  el?.style.setProperty('view-transition-name', BAR_NAME);
}

/** Первый гриф, который реально виден: спрятанный (display: none) и за краем экрана не летят. */
function visibleBar(selector: string): SVGElement | null {
  for (const el of document.querySelectorAll<SVGElement>(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.top + r.height / 2 > 0 && r.top + r.height / 2 < window.innerHeight) return el;
  }
  return null;
}

/**
 * Откуда летим. Гриф под панелью или другим экраном не летит: вылетел бы из ниоткуда. Шторка не в счёт:
 * «Начать тренировку» в шторке самочувствия закрывает её тем же нажатием, а это самый частый старт.
 */
function flightSource(flight: BarFlight): SVGElement | null {
  const el = visibleBar(flight === 'to-workout' ? HOME_BAR : FEED_BAR);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const top = stack.find((hit) => !hit.closest('.sheet-scrim'));
  const host = el.closest('.gym-card, [data-focus-scroll]');
  return top && host?.contains(top) ? el : null;
}

/** Новый экран готов: имя переходит на гриф-цель. Экрана ещё нет — ждём на таймерах (кадры сейчас не идут). */
function landBar(flight: BarFlight): void | Promise<void> {
  nameBar(null);
  const selector = flight === 'to-workout' ? FEED_BAR : HOME_BAR;
  const found = visibleBar(selector);
  if (found) { nameBar(found); return; }
  if (flight !== 'to-workout') return;
  const giveUpAt = Date.now() + BAR_WAIT_MS;
  return new Promise<void>((resolve) => {
    const look = () => {
      const bar = visibleBar(selector);
      if (bar) nameBar(bar);
      // экран тренировки уже стоит, а грифа нет — первое упражнение без штанги, ждать нечего
      if (bar || document.querySelector('[data-focus-scroll]') || Date.now() >= giveUpAt) { resolve(); return; }
      setTimeout(look, 24);
    };
    setTimeout(look, 0);
  });
}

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
export function withTransition(update: () => void | Promise<void>, kind: TransitionKind = 'forward', barFlight?: BarFlight): ViewTransitionLike | null {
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
    const source = barFlight ? flightSource(barFlight) : null;
    nameBar(source);
    const t = doc.startViewTransition!(() => {
      ran = true;
      // flushSync: браузеру нужен готовый новый экран в момент снимка «после»
      let result: void | Promise<void> = undefined;
      flushSync(() => { result = update(); });
      if (!source || !barFlight) return result;
      const flight = barFlight;
      const pending = result as Promise<void> | undefined;
      return pending ? pending.then(() => landBar(flight)) : landBar(flight);
    });
    const done = () => {
      if (token !== seq) return;
      motionState.viewTransition = false;
      delete root.dataset.vt;
      nameBar(null);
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
    nameBar(null);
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
        ? withTransition(backUpdate(() => nav(to)), kind ?? 'back', 'to-home')
        : withTransition(() => nav(to, opts), kind ?? 'forward', /\/workout(\?|$)/.test(to) ? 'to-workout' : undefined);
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
