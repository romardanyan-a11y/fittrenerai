import type React from 'react';
import { useEffect, useState } from 'react';
import { APP_NAME } from '@fit/shared';
import { addToHomeScreen, checkHomeScreen, haptics, type HomeScreenStatus } from '../platform/telegram.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { useApp } from '../store/app.js';
import { Card, Button, ListRow } from './ui.js';
import { Icon } from './Icon.js';

/** Подсказку на главной показываем один раз: добавил или сказал «Не сейчас» — больше не всплывает. */
const HINT_KEY = 'fit.homeScreenHint.v1';

function useHomeScreenStatus() {
  const [status, setStatus] = useState<HomeScreenStatus | null>(null);
  useEffect(() => { checkHomeScreen(setStatus); }, []);
  return [status, setStatus] as const;
}

/**
 * «На экран телефона» — иконка приложения рядом с остальными (Telegram, Bot API 8.0+):
 * открывать в одно касание, а не искать бота в чатах. Строка видна, только если
 * Telegram это умеет и иконки ещё нет.
 */
export function HomeScreenRow({ icon }: { icon: React.ReactNode }) {
  const toast = useApp((s) => s.toast);
  const [status, setStatus] = useHomeScreenStatus();
  if (status !== 'missed' && status !== 'unknown') return null;
  return (
    <ListRow onClick={() => addToHomeScreen(() => { setStatus('added'); storageSet(HINT_KEY, '1'); toast(`${APP_NAME} — на экране телефона ✓`); })}>
      {icon}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>На экран телефона</div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>иконка {APP_NAME} среди приложений — открывать в одно касание</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}

/**
 * Та же иконка — подсказкой на главной, один раз и в удачный момент (после первой
 * тренировки у клиента, с первым клиентом у тренера). Строка в профиле была, но её
 * не находили: владелец 05.10 спросил, нельзя ли «вывести на экран домой» — а это уже было.
 * Только когда Telegram точно знает, что иконки нет (missed): при «unknown» карточка
 * могла бы уговаривать того, у кого иконка уже стоит.
 */
export function HomeScreenHint({ formal, style }: { formal?: boolean; style?: React.CSSProperties }) {
  const toast = useApp((s) => s.toast);
  const [status, setStatus] = useHomeScreenStatus();
  const [hidden, setHidden] = useState(() => storageGet(HINT_KEY) === '1');
  if (hidden || status !== 'missed') return null;
  const close = () => { storageSet(HINT_KEY, '1'); setHidden(true); };
  return (
    <Card style={style}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
          <Icon name="home" size={18} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 'var(--t-md)', lineHeight: 1.3 }}>{APP_NAME} — в одно касание</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 3 }}>
            {formal
              ? 'Добавьте иконку на экран телефона: приложение откроется сразу, без поиска бота в чатах.'
              : 'Добавь иконку на экран телефона: приложение откроется сразу, без поиска бота в чатах.'}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button
          variant="surface"
          full
          onClick={() => {
            haptics.selection();
            addToHomeScreen(() => { setStatus('added'); close(); toast(`${APP_NAME} — на экране телефона ✓`); });
          }}
        >
          {/* коротко: «Добавить на экран» на 320 px переносился на две строки */}
          Добавить
        </Button>
        <Button variant="ghost" onClick={() => { haptics.selection(); close(); }} style={{ flexShrink: 0 }}>
          Не сейчас
        </Button>
      </div>
    </Card>
  );
}
