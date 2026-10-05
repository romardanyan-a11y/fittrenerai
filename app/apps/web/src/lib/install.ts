import { useEffect, useState } from 'react';

/**
 * Установка сайта значком на телефон. Android/Chrome присылает событие beforeinstallprompt —
 * держим его, чтобы кнопка «Установить» показала системное окно; iPhone такого не умеет —
 * там только подсказка «Поделиться → На экран „Домой“».
 */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

/** Вызывается один раз при старте (main.tsx): событие приходит рано, до экранов. */
export function captureInstallPrompt() {
  try {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferred = e as InstallEvent;
      notify();
    });
    window.addEventListener('appinstalled', () => { deferred = null; notify(); });
  } catch {
    /* очень старый браузер — живём без кнопки */
  }
}

/** Показать системное окно установки; true — человек согласился. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  notify();
  try {
    await e.prompt();
    return (await e.userChoice).outcome === 'accepted';
  } catch {
    return false;
  }
}

/** Есть ли системное окно установки (Android/Chrome) — для кнопки «Установить». */
export function useCanInstall(): boolean {
  const [can, setCan] = useState(Boolean(deferred));
  useEffect(() => {
    const f = () => setCan(Boolean(deferred));
    listeners.add(f);
    f();
    return () => { listeners.delete(f); };
  }, []);
  return can;
}

/** Какую подсказку показать: у iPhone и iPad — «Поделиться», у остальных — меню браузера. */
export function installPlatform(): 'ios' | 'other' {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios ? 'ios' : 'other';
}

/** Подсказка словами, если системного окна нет. */
export function installSteps(): string {
  return installPlatform() === 'ios'
    ? 'В Safari нажмите «Поделиться» внизу экрана и выберите «На экран „Домой“».'
    : 'Откройте меню браузера (⋮) и выберите «Установить приложение» или «Добавить на главный экран».';
}
