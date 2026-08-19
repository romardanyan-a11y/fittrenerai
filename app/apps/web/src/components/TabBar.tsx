import { useLocation, useNavigate } from 'react-router-dom';
import { haptics } from '../platform/telegram.js';

/** Корневые вкладки тренера. Показываются только на этих маршрутах. */
export const TABS = [
  { path: '/clients', icon: '👥', label: 'Клиенты' },
  { path: '/schedule', icon: '🗓', label: 'Расписание' },
  { path: '/library', icon: '🏋', label: 'База' },
  { path: '/profile', icon: '👤', label: 'Я' },
] as const;

export function isTabRoute(pathname: string): boolean {
  return TABS.some((t) => t.path === pathname);
}

/**
 * Нижняя навигация: до неё все разделы жили внутри карточки клиента, и попасть
 * в расписание или каталог можно было только через клиента.
 */
export function TabBar() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  if (!isTabRoute(pathname)) return null;

  return (
    <nav
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 0,
        width: '100%',
        maxWidth: 420,
        display: 'flex',
        background: 'var(--surface)',
        borderTop: '1px solid var(--line)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        zIndex: 700,
      }}
    >
      {TABS.map((t) => {
        const active = pathname === t.path;
        return (
          <button
            key={t.path}
            onClick={() => { if (!active) { haptics.selection(); nav(t.path); } }}
            style={{
              flex: 1,
              minHeight: 56,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
              background: 'none',
              color: active ? 'var(--volt)' : 'var(--text-mute)',
            }}
          >
            <span style={{ fontSize: 19, lineHeight: 1 }}>{t.icon}</span>
            <span style={{ fontSize: 10, fontWeight: active ? 800 : 600 }}>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
