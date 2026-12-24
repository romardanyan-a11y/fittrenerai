/**
 * Telegram Mini App adapter. Wraps @twa-dev/sdk with a safe web/PWA fallback so the
 * SAME SPA runs in Telegram and in a plain browser. Domain logic never imports this.
 */
import WebApp from '@twa-dev/sdk';

export const isTelegram = (): boolean => {
  try {
    return Boolean(WebApp?.initData && WebApp.initData.length > 0);
  } catch {
    return false;
  }
};

/** Параметр ссылки t.me/<бот>?startapp=XXX — XXX (Telegram кладёт его в initDataUnsafe.start_param). */
export function startParam(): string | null {
  try {
    return WebApp?.initDataUnsafe?.start_param ?? null;
  } catch {
    return null;
  }
}

export function initPlatform(): void {
  try {
    WebApp.ready();
    WebApp.expand();
  } catch {
    /* not in Telegram — no-op */
  }
}

// фон экрана из DESIGN.md («Мел и гриф»): графит и меловой белый — шапка Telegram в тон приложению
const BG_HEX: Record<'dark' | 'light', `#${string}`> = { dark: '#171718', light: '#f7f7f6' };

/** Синхронизирует хром Telegram (шапка/фон) с активной темой приложения — иначе
 * в светлой теме шапка Telegram остаётся тёмной (был захардкожен #0c0d10). */
export function syncTelegramChrome(theme: 'dark' | 'light'): void {
  const hex = BG_HEX[theme];
  try {
    WebApp.setHeaderColor?.(hex);
    WebApp.setBackgroundColor?.(hex);
  } catch {
    /* not in Telegram — no-op */
  }
}

/** Блокирует случайное сворачивание приложения свайпом вниз — включаем во время
 * активной тренировки, где прогресс подходов хранится только локально. */
export function setVerticalSwipesEnabled(enabled: boolean): void {
  try {
    if (enabled) WebApp.enableVerticalSwipes?.();
    else WebApp.disableVerticalSwipes?.();
  } catch {
    /* older client / not in Telegram — no-op */
  }
}

/** Просит подтверждение при закрытии мини-аппа — защита от потери данных активной тренировки. */
export function setClosingConfirmation(enabled: boolean): void {
  try {
    if (enabled) WebApp.enableClosingConfirmation?.();
    else WebApp.disableClosingConfirmation?.();
  } catch {
    /* no-op */
  }
}

/** Raw initData string, sent to backend POST /auth/telegram for signature validation. */
export function getInitData(): string {
  try {
    return WebApp.initData ?? '';
  } catch {
    return '';
  }
}

/** Telegram сменил тему (пользователь переключил её в настройках) — для режима «Как в Telegram». */
export function onTelegramThemeChanged(cb: () => void): void {
  try {
    WebApp.onEvent?.('themeChanged', cb);
  } catch {
    /* not in Telegram — no-op */
  }
}

/**
 * Мини-апп свернули и развернули (Telegram 8.0+: deactivated/activated). Свёрнутый
 * мини-апп остаётся живым, а visibilitychange страница при этом получает не всегда.
 */
export function onTelegramActive(cb: (active: boolean) => void): () => void {
  const tg = WebApp as unknown as { onEvent?: (e: string, f: () => void) => void; offEvent?: (e: string, f: () => void) => void };
  const on = () => cb(true);
  const off = () => cb(false);
  try {
    tg.onEvent?.('activated', on);
    tg.onEvent?.('deactivated', off);
  } catch {
    /* старый клиент или не в Telegram */
  }
  return () => {
    try {
      tg.offEvent?.('activated', on);
      tg.offEvent?.('deactivated', off);
    } catch {
      /* то же */
    }
  };
}

export type HomeScreenStatus = 'unsupported' | 'unknown' | 'added' | 'missed';

type HomeScreenApi = {
  isVersionAtLeast?: (v: string) => boolean;
  checkHomeScreenStatus?: (cb: (s: HomeScreenStatus) => void) => void;
  addToHomeScreen?: () => void;
  onEvent?: (e: string, f: () => void) => void;
  offEvent?: (e: string, f: () => void) => void;
};

/** Только для разработки: localStorage «fit.dev.homeScreen» = missed — как будто Telegram умеет иконку. */
function devHomeScreen(): HomeScreenStatus | null {
  if (!import.meta.env.DEV) return null;
  try {
    return (localStorage.getItem('fit.dev.homeScreen') as HomeScreenStatus | null) || null;
  } catch {
    return null;
  }
}

/** Иконка мини-аппа на экране телефона (Bot API 8.0+): добавлена ли уже. Вне Telegram — unsupported. */
export function checkHomeScreen(cb: (s: HomeScreenStatus) => void): void {
  const tg = WebApp as unknown as HomeScreenApi;
  const dev = devHomeScreen();
  if (dev) { cb(dev); return; }
  try {
    if (!isTelegram() || !tg.isVersionAtLeast?.('8.0') || !tg.checkHomeScreenStatus) { cb('unsupported'); return; }
    tg.checkHomeScreenStatus(cb);
  } catch {
    cb('unsupported');
  }
}

/** Попросить Telegram добавить иконку на экран телефона; onAdded — когда человек согласился. */
export function addToHomeScreen(onAdded?: () => void): void {
  const tg = WebApp as unknown as HomeScreenApi;
  if (devHomeScreen()) {
    try { localStorage.setItem('fit.dev.homeScreen', 'added'); } catch { /* приватный режим */ }
    window.setTimeout(() => onAdded?.(), 300);
    return;
  }
  try {
    if (onAdded) {
      const done = () => { tg.offEvent?.('homeScreenAdded', done); onAdded(); };
      tg.onEvent?.('homeScreenAdded', done);
    }
    tg.addToHomeScreen?.();
  } catch {
    /* старый клиент */
  }
}

/** «В историю» Telegram (Bot API 7.8+): редактор историй с готовой картинкой. */
export function canShareToStory(): boolean {
  const tg = WebApp as unknown as { isVersionAtLeast?: (v: string) => boolean; shareToStory?: unknown };
  try {
    return isTelegram() && !!tg.isVersionAtLeast?.('7.8') && typeof tg.shareToStory === 'function';
  } catch {
    return false;
  }
}

/** mediaUrl — только HTTPS; text — подпись до 200 символов (у Premium длиннее). */
export function shareToStory(mediaUrl: string, text?: string): void {
  const tg = WebApp as unknown as { shareToStory?: (url: string, params?: { text?: string }) => void };
  try {
    tg.shareToStory?.(mediaUrl, text ? { text: text.slice(0, 200) } : undefined);
  } catch {
    /* старый клиент */
  }
}

/** Telegram colour scheme, if available ('dark' | 'light'). */
export function telegramColorScheme(): 'dark' | 'light' | null {
  try {
    return (WebApp.colorScheme as 'dark' | 'light') ?? null;
  } catch {
    return null;
  }
}

type HapticStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';
export const haptics = {
  impact(style: HapticStyle = 'light') {
    try {
      WebApp.HapticFeedback.impactOccurred(style);
    } catch {
      /* no-op */
    }
  },
  light() { haptics.impact('light'); },
  medium() { haptics.impact('medium'); },
  heavy() { haptics.impact('heavy'); },
  success() {
    try {
      WebApp.HapticFeedback.notificationOccurred('success');
    } catch {
      /* no-op */
    }
  },
  selection() {
    try {
      WebApp.HapticFeedback.selectionChanged();
    } catch {
      /* no-op */
    }
  },
};

// Отслеживаем текущий обработчик, чтобы show() не копил слушатели onClick при
// повторных вызовах (Header/Panel вызывают show() на каждый маунт/смену пропсов).
let currentBackHandler: (() => void) | null = null;
/**
 * Открыта шторка или окно — «Назад» закрывает их, а не экран под ними (ui.tsx ставит сюда
 * закрытие верхнего слоя). 29.10.2026: шторка «Заменить» поверх тренировки была не подписана
 * на «Назад», и он отменял всю тренировку — без вопроса, раз подходов ещё не было.
 */
let closeTopLayer: (() => boolean) | null = null;
export function setBackLayerCloser(fn: () => boolean) { closeTopLayer = fn; }
export const backButton = {
  show(onClick: () => void) {
    try {
      if (currentBackHandler) WebApp.BackButton.offClick(currentBackHandler);
      const handler = () => { if (!closeTopLayer?.()) onClick(); };
      currentBackHandler = handler;
      WebApp.BackButton.onClick(handler);
      WebApp.BackButton.show();
    } catch {
      /* no-op */
    }
  },
  hide() {
    try {
      if (currentBackHandler) {
        WebApp.BackButton.offClick(currentBackHandler);
        currentBackHandler = null;
      }
      WebApp.BackButton.hide();
    } catch {
      /* no-op */
    }
  },
};

// Тот же паттерн для MainButton — единственный текущий обработчик, без накопления.
let currentMainHandler: (() => void) | null = null;
export const mainButton = {
  show(text: string, onClick: () => void, opts?: { loading?: boolean; disabled?: boolean }) {
    try {
      if (currentMainHandler) WebApp.MainButton.offClick(currentMainHandler);
      currentMainHandler = onClick;
      WebApp.MainButton.setParams({
        text,
        is_visible: true,
        is_active: !opts?.disabled,
        // главное действие — чёрная таблетка, как основная кнопка приложения («Монохром»)
        color: '#15161a',
        text_color: '#ffffff',
      });
      WebApp.MainButton.onClick(onClick);
      if (opts?.loading) WebApp.MainButton.showProgress(true);
      else WebApp.MainButton.hideProgress();
    } catch {
      /* no-op */
    }
  },
  hide() {
    try {
      if (currentMainHandler) {
        WebApp.MainButton.offClick(currentMainHandler);
        currentMainHandler = null;
      }
      WebApp.MainButton.hide();
    } catch {
      /* no-op */
    }
  },
};

/** Открыть t.me-ссылку внутри Telegram (чат бота, канал); вне Telegram — новой вкладкой. */
/** Обычная ссылка во внешнем браузере: из Telegram — его openLink, вне Telegram — новая вкладка. */
/** Закрыть мини-приложение (после удаления аккаунта открытым его оставлять незачем). */
export function closeMiniApp(): void {
  try { WebApp.close(); } catch { /* не в Telegram */ }
}

export function openExternal(url: string): void {
  try {
    if (isTelegram()) { WebApp.openLink(url); return; }
  } catch {
    /* старый клиент — откроем как обычно */
  }
  window.open(url, '_blank', 'noopener');
}

export function openTelegramLink(link: string): void {
  try {
    WebApp.openTelegramLink(link);
  } catch {
    window.open(link, '_blank');
  }
}

export function shareToTelegram(url: string, text: string): void {
  const link = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  try {
    WebApp.openTelegramLink(link);
  } catch {
    window.open(link, '_blank');
  }
}
