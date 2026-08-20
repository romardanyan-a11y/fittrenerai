import { useLocation, useNavigate } from 'react-router-dom';
import { haptics } from '../platform/telegram.js';
import { Icon, type IconName } from './Icon.js';

/** Корневые вкладки тренера. Показываются только на этих маршрутах. */
export const TABS: Array<{ path: string; icon: IconName; label: string }> = [
  { path: '/clients', icon: 'users', label: 'Клиенты' },
  { path: '/schedule', icon: 'calendar', label: 'Расписание' },
  { path: '/library', icon: 'dumbbell', label: 'База' },
  { path: '/profile', icon: 'user', label: 'Я' },
];

export function isTabRoute(pathname: string): boolean {
  return TABS.some((t) => t.path === pathname);
}

/**
 * Нижняя навигация: стеклянная подложка (контент просвечивает и размывается под
 * ней) и «таблетка» под активной вкладкой вместо просто цветной иконки.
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
        gap: 4,
        padding: '8px 10px calc(8px + env(safe-area-inset-bottom, 0px))',
        background: 'var(--glass)',
        backdropFilter: 'blur(18px) saturate(160%)',
        WebkitBackdropFilter: 'blur(18px) saturate(160%)',
        borderTop: '1px solid var(--line)',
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
              minHeight: 52,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              borderRadius: 14,
              background: active ? 'var(--volt-soft)' : 'transparent',
              color: active ? 'var(--volt)' : 'var(--text-mute)',
              transition: 'background .18s ease, color .18s ease',
            }}
          >
            <Icon name={t.icon} size={21} strokeWidth={active ? 2.1 : 1.75} />
            <span style={{ fontSize: 10, fontWeight: active ? 800 : 600, letterSpacing: 0.2 }}>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
