import type React from 'react';
import { useEffect, useState } from 'react';
import { APP_NAME } from '@fit/shared';
import { addToHomeScreen, checkHomeScreen, haptics, isTelegram, openExternal, type HomeScreenStatus } from '../platform/telegram.js';
import { api } from '../api/index.js';
import { isStandalone, webMode } from '../lib/webSession.js';
import { installSteps, promptInstall, useCanInstall } from '../lib/install.js';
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
        <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>На экран телефона</div>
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
          <div style={{ fontWeight: 650, fontSize: 'var(--t-md)', lineHeight: 1.3 }}>{APP_NAME} — в одно касание</div>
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

/** Подсказку «поставить сайт значком» — тоже один раз. */
const INSTALL_KEY = 'fit.installHint.v1';

/**
 * Сайт (не Telegram), открытый вкладкой браузера: поставить значком на экран телефона —
 * дальше Setly открывается как приложение, без браузера и без чатов. На Android — системное
 * окно «Установить», на iPhone — подсказка «Поделиться → На экран „Домой“».
 */
export function InstallAppHint({ formal, style }: { formal?: boolean; style?: React.CSSProperties }) {
  const toast = useApp((s) => s.toast);
  const canInstall = useCanInstall();
  const [hidden, setHidden] = useState(() => storageGet(INSTALL_KEY) === '1');
  if (hidden || !webMode() || isStandalone()) return null;
  const close = () => { storageSet(INSTALL_KEY, '1'); setHidden(true); };
  return (
    <Card style={style}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
          <Icon name="home" size={18} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 'var(--t-md)', lineHeight: 1.3 }}>{APP_NAME} — значком на телефоне</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 3 }}>
            {canInstall
              ? (formal ? 'Поставьте приложение на экран: оно будет открываться сразу, без браузера.' : 'Поставь приложение на экран: оно будет открываться сразу, без браузера.')
              : installSteps()}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        {canInstall && (
          <Button
            variant="surface"
            full
            onClick={async () => {
              haptics.selection();
              if (await promptInstall()) { close(); toast(`${APP_NAME} — на экране телефона ✓`); }
            }}
          >
            Установить
          </Button>
        )}
        <Button variant="ghost" full={!canInstall} onClick={() => { haptics.selection(); close(); }} style={{ flexShrink: 0 }}>
          {canInstall ? 'Не сейчас' : 'Понятно'}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Строка профиля про сайт. В Telegram — «Setly в браузере»: открыть сайт и поставить его
 * значком (вход там через бота). На сайте — «На экран телефона», если ещё не значком.
 */
export function WebAppRows({ icon }: { icon: (name: 'home' | 'link') => React.ReactNode }) {
  const canInstall = useCanInstall();
  if (isTelegram() || !webMode()) {
    return (
      <ListRow onClick={() => openExternal(`${window.location.origin}/`)}>
        {icon('link')}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>{APP_NAME} в браузере</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>вход через Telegram, можно поставить значком на телефон</div>
        </div>
        <Icon name="chevron" size={16} color="var(--text-mute)" />
      </ListRow>
    );
  }
  return (
    <>
      {!isStandalone() && (
        <ListRow onClick={canInstall ? () => void promptInstall() : undefined}>
          {icon('home')}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>На экран телефона</div>
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.4 }}>{canInstall ? 'открывать как приложение, без браузера' : installSteps()}</div>
          </div>
          {canInstall && <Icon name="chevron" size={16} color="var(--text-mute)" />}
        </ListRow>
      )}
    </>
  );
}

/** «Выйти» — только на сайте (в Telegram вход по подписи Telegram, выходить некуда); последней строкой. */
export function LogoutRow({ icon }: { icon: React.ReactNode }) {
  const confirm = useApp((s) => s.confirm);
  if (!webMode()) return null;
  return (
    <ListRow
      onClick={async () => {
        const ok = await confirm({ title: 'Выйти на этом устройстве?', message: 'Данные останутся. Войти снова — через Telegram за минуту.', confirmLabel: 'Выйти', danger: false });
        if (!ok) return;
        await api.logout();
        window.location.replace('/');
      }}
    >
      {icon}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Выйти</div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>на этом устройстве; в Telegram всё останется</div>
      </div>
    </ListRow>
  );
}
