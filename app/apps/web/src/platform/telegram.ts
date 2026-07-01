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

export function initPlatform(): void {
  try {
    WebApp.ready();
    WebApp.expand();
    // We control our own theme (brand accent) but keep header in sync.
    WebApp.setHeaderColor?.('#0c0d10');
  } catch {
    /* not in Telegram — no-op */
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

export const backButton = {
  show(onClick: () => void) {
    try {
      WebApp.BackButton.show();
      WebApp.BackButton.onClick(onClick);
    } catch {
      /* no-op */
    }
  },
  hide() {
    try {
      WebApp.BackButton.hide();
    } catch {
      /* no-op */
    }
  },
};

export function shareToTelegram(url: string, text: string): void {
  const link = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  try {
    WebApp.openTelegramLink(link);
  } catch {
    window.open(link, '_blank');
  }
}
