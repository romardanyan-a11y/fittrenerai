import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { haptics } from '../platform/telegram.js';
import { useWorkout } from '../store/workout.js';
import { Icon, type IconName } from './Icon.js';

type Tab = { path: string; icon: IconName; label: string };

/** Корневые вкладки тренера. */
export const TABS: Tab[] = [
  { path: '/clients', icon: 'users', label: 'Клиенты' },
  { path: '/schedule', icon: 'calendar', label: 'Расписание' },
  { path: '/library', icon: 'dumbbell', label: 'База' },
  { path: '/profile', icon: 'user', label: 'Я' },
];

/**
 * Вкладки клиента. Их не было вовсе: у клиента был один экран без всякой
 * навигации, и попасть в базу упражнений — посмотреть технику того, что задал
 * тренер, — было неоткуда. Своих вкладок меньше, потому что расписание и
 * список клиентов ему не нужны, а «Я» у тренера — это тариф и рассылки.
 */
export const CLIENT_TABS: Tab[] = [
  { path: '/me', icon: 'muscle', label: 'Главная' },
  { path: '/library', icon: 'dumbbell', label: 'База' },
];

export function isTabRoute(pathname: string): boolean {
  return TABS.some((t) => t.path === pathname) || CLIENT_TABS.some((t) => t.path === pathname);
}

function clock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Нижняя навигация. В центре — тренировка: пока она идёт, тренер может уйти в
 * расписание или каталог и вернуться одним тапом, не вспоминая, у какого клиента
 * она была. Кнопка показывает бегущее время, значит видно, что сессия жива.
 */
export function TabBar({ forClient = false }: { forClient?: boolean } = {}) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const workout = useWorkout((s) => s.workout);
  const elapsed = useWorkout((s) => s.elapsedSec);
  // Перезапускает CSS-анимацию нажатия через key: без активной тренировки тап по
  // «+» раньше сразу перекидывал на «Клиенты» без всякой обратной связи.
  const [pressBump, setPressBump] = useState(0);
  if (!isTabRoute(pathname)) return null;

  const active = !!workout;
  // У клиента вкладок две, поэтому делим 1+1: центральная кнопка остаётся по центру.
  const tabs = forClient ? CLIENT_TABS : TABS;
  const split = forClient ? 1 : 2;
  const left = tabs.slice(0, split);
  const right = tabs.slice(split);

  const tab = (t: typeof TABS[number]) => {
    const on = pathname === t.path;
    return (
      <button
        key={t.path}
        onClick={() => { if (!on) { haptics.selection(); nav(t.path); } }}
        style={{
          flex: 1,
          minHeight: 52,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          borderRadius: 14,
          background: on ? 'var(--volt-soft)' : 'transparent',
          color: on ? 'var(--volt-text)' : 'var(--text-mute)',
          transition: 'background .18s ease, color .18s ease',
        }}
      >
        <Icon name={t.icon} size={21} strokeWidth={on ? 2.1 : 1.75} />
        <span style={{ fontSize: 10, fontWeight: on ? 800 : 600, letterSpacing: 0.2 }}>{t.label}</span>
      </button>
    );
  };

  return (
    <nav
      className="tab-bar"
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 0,
        width: '100%',
        maxWidth: 420,
        display: 'flex',
        alignItems: 'flex-end',
        gap: 2,
        padding: '8px 10px calc(8px + env(safe-area-inset-bottom, 0px))',
        borderTop: '1px solid var(--line)',
        zIndex: 700,
      }}
    >
      {left.map(tab)}

      {/* центральная кнопка тренировки */}
      <button
        onClick={() => {
          haptics.impact('medium');
          if (workout) nav(`/clients/${workout.clientId}/workout`);
          else {
            setPressBump((b) => b + 1);
            // без активной тренировки тренеру нужен список клиентов (с кого начать),
            // а клиенту — его собственный экран: чужих тренировок он не начинает
            nav(forClient ? '/me' : '/clients');
          }
        }}
        style={{
          // 62px не хватало подписи «Тренировка» — обрезало на 3px
          width: 68,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          background: 'none',
          marginTop: -18,
        }}
      >
        <span
          key={active ? 'active' : pressBump}
          style={{
            width: 54,
            height: 54,
            borderRadius: 999,
            display: 'grid',
            placeItems: 'center',
            background: active ? 'var(--volt-grad)' : 'var(--surface-2)',
            color: active ? 'var(--volt-ink)' : 'var(--text-dim)',
            border: active ? 'none' : '1px solid var(--line)',
            boxShadow: active ? 'var(--volt-glow)' : 'var(--card-shadow)',
            animation: active ? 'pulse-volt 2.4s ease-in-out infinite' : 'plus-press .32s ease',
          }}
        >
          <Icon name={active ? 'play' : 'plus'} size={active ? 22 : 24} strokeWidth={2} />
        </span>
        <span
          className={active ? 'num' : undefined}
          style={{ fontSize: active ? 11 : 10, fontWeight: 800, whiteSpace: 'nowrap', color: active ? 'var(--volt-text)' : 'var(--text-mute)' }}
        >
          {active ? clock(elapsed) : 'Тренировка'}
        </span>
      </button>

      {right.map(tab)}
    </nav>
  );
}
