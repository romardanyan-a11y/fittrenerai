import type React from 'react';
import { isTelegram, openExternal } from '../platform/telegram.js';

/** Документы (/legal) открываются отдельно от приложения: в Telegram — браузером, на сайте — новой вкладкой. */
export function LegalLink({ path, className, children }: { path: string; className?: string; children: React.ReactNode }) {
  const url = `${window.location.origin}${path}`;
  return (
    <a
      href={url}
      className={className}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => { if (isTelegram()) { e.preventDefault(); openExternal(url); } }}
    >
      {children}
    </a>
  );
}
