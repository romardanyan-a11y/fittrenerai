import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics, openTelegramLink } from '../platform/telegram.js';
import { Card, Button } from './ui.js';
import { Icon } from './Icon.js';

/** Бот приложения: @адрес и переезд на новый. Один запрос на все экраны. */
export function useBot() {
  return useQuery({ queryKey: ['bot'], queryFn: () => api.getBot(), staleTime: 5 * 60_000, retry: false });
}

/** @адрес основного бота — для ссылок «поделиться»; пока не загрузился — прежний. */
export function useBotUsername(): string {
  return useBot().data?.username ?? 'FitTrenerAI_Bot';
}

/**
 * «Новый адрес бота» — на главной, пока человек не начал чат с новым ботом. Первым бот
 * написать не может: пока человек не нажал «Запустить» у нового, напоминания и
 * уведомления приходят от прежнего — ничего не теряется, но и переезда не будет.
 * «Позже» прячет на три дня: уведомления всё равно идут, просто от прежнего бота.
 */
export function BotMoveCard() {
  const { data } = useBot();
  const key = data?.move ? `fit.botMove.${data.move.to}` : '';
  const [later, setLater] = useState(() => {
    const until = key ? Number(storageGet(key) ?? 0) : 0;
    return until > Date.now();
  });
  const [opened, setOpened] = useState(false);
  if (!data?.move || data.connected || later) return null;
  const { to } = data.move;
  return (
    <Card style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--volt-text)' }}>
          <Icon name="bell" size={18} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 'var(--t-md)', lineHeight: 1.3 }}>Новый адрес бота — @{to}</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 3 }}>
            {opened
              ? 'Нажмите «Запустить» в открывшемся чате — и всё готово.'
              : 'Нажмите «Подключить», затем «Запустить» — напоминания и уведомления будут приходить от нового бота.'}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button
          full
          onClick={() => { haptics.selection(); setOpened(true); openTelegramLink(`https://t.me/${to}?start=moved`); }}
        >
          Подключить
        </Button>
        <Button
          variant="surface"
          onClick={() => { haptics.selection(); storageSet(key, String(Date.now() + 3 * 86_400_000)); setLater(true); }}
          style={{ flexShrink: 0 }}
        >
          Позже
        </Button>
      </div>
    </Card>
  );
}
