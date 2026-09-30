import type React from 'react';
import { useEffect, useState } from 'react';
import { APP_NAME } from '@fit/shared';
import { addToHomeScreen, checkHomeScreen, type HomeScreenStatus } from '../platform/telegram.js';
import { useApp } from '../store/app.js';
import { ListRow } from './ui.js';
import { Icon } from './Icon.js';

/**
 * «На экран телефона» — иконка приложения рядом с остальными (Telegram, Bot API 8.0+):
 * открывать в одно касание, а не искать бота в чатах. Строка видна, только если
 * Telegram это умеет и иконки ещё нет.
 */
export function HomeScreenRow({ icon }: { icon: React.ReactNode }) {
  const toast = useApp((s) => s.toast);
  const [status, setStatus] = useState<HomeScreenStatus | null>(null);
  useEffect(() => { checkHomeScreen(setStatus); }, []);
  if (status !== 'missed' && status !== 'unknown') return null;
  return (
    <ListRow onClick={() => addToHomeScreen(() => { setStatus('added'); toast(`${APP_NAME} — на экране телефона ✓`); })}>
      {icon}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>На экран телефона</div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>иконка {APP_NAME} среди приложений — открывать в одно касание</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}
