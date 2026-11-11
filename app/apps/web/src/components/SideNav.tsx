import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { haptics } from '../platform/telegram.js';
import { useWorkout } from '../store/workout.js';
import { useOverlay } from '../store/ui.js';
import { useApp } from '../store/app.js';
import { useTransitionNav } from '../lib/transitions.js';
import { photoUrl } from '../lib/media.js';
import { typingTarget } from '../lib/desktop.js';
import { Icon, type IconName } from './Icon.js';
import { Avatar, useEscLayer } from './ui.js';
import { TABS, CLIENT_TABS, useAddItems, useAddClientId } from './TabBar.js';

type Item = { path: string; icon: IconName; label: string };

/** «Я» у клиента на телефоне — аватар в шапке; на компьютере у меню есть место, и он — пункт. */
const CLIENT_ITEMS: Item[] = [...CLIENT_TABS, { path: '/me/profile', icon: 'user', label: 'Я' }];

function clock(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Раздел открыт, если адрес — он сам или внутри него (/clients/cl_anna — «Клиенты»). */
function isOn(pathname: string, path: string, all: Item[]): boolean {
  if (pathname === path) return true;
  if (all.some((t) => t.path === pathname)) return false;
  // «/me» — префикс всех разделов клиента: внутренний адрес засчитываем самому длинному совпадению
  const best = all.filter((t) => pathname.startsWith(`${t.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
  return best?.path === path;
}

/**
 * Боковое меню на компьютере (макет А, владелец 11.11.2026) — вместо нижнего дока. Разделы
 * подписаны, у каждого — цифра на клавиатуре (1–5). Внизу — «Добавить» с тем же списком, что у
 * красной кнопки дока, а пока идёт тренировка — возврат в неё с бегущим временем.
 */
export function SideNav({ forClient }: { forClient: boolean }) {
  const go = useTransitionNav();
  const { pathname } = useLocation();
  const workout = useWorkout((s) => s.workout);
  const elapsed = useWorkout((s) => s.elapsedSec);
  const session = useApp((s) => s.session);
  const overlayOpen = useOverlay((s) => s.open);
  const clientId = useAddClientId(forClient);
  const items = useAddItems(forClient, clientId);
  const [menu, setMenu] = useState(false);
  const firstRef = useRef<HTMLButtonElement | null>(null);
  const nav: Item[] = forClient ? CLIENT_ITEMS : TABS;

  useEscLayer(menu, () => setMenu(false));
  useEffect(() => { setMenu(false); }, [pathname, workout?.id]);
  useEffect(() => { if (menu) firstRef.current?.focus({ preventScroll: true }); }, [menu]);

  // цифры 1–5 — разделы. Не тогда, когда человек печатает, держит модификатор или открыта панель
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typingTarget(e.target)) return;
      if (overlayOpen || document.querySelector('.sheet-scrim, [role="dialog"]')) return;
      const n = Number(e.key);
      const to = Number.isInteger(n) && n >= 1 ? nav[n - 1] : undefined;
      if (!to) return;
      e.preventDefault();
      if (!isOn(pathname, to.path, nav) || pathname !== to.path) go(to.path, 'tab');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, pathname, go, overlayOpen]);

  const name = session?.user.displayName ?? (forClient ? 'Я' : 'Тренер');
  const avatar = session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null;
  const sets = workout ? workout.exercises.flatMap((e) => e.sets) : [];
  const done = sets.filter((s) => s.done).length;

  return (
    <aside className="side-nav" aria-label="Разделы">
      <div className="side-brand">
        <span className="side-logo" aria-hidden>S</span>
        <span className="side-name">Setly</span>
      </div>
      <nav className="side-list">
        {nav.map((t, i) => {
          const on = isOn(pathname, t.path, nav);
          return (
            <button
              key={t.path}
              type="button"
              data-tour={`tab-${t.path}`}
              className={on ? 'side-item on' : 'side-item'}
              aria-current={on ? 'page' : undefined}
              aria-keyshortcuts={String(i + 1)}
              onClick={() => {
                // поверх экрана открыта панель — меню её закрывает, иначе она осталась бы висеть
                if (useOverlay.getState().open) useOverlay.getState().closeNow();
                if (pathname !== t.path) { haptics.selection(); go(t.path, 'tab'); }
              }}
            >
              <Icon name={t.icon} size={20} strokeWidth={2} />
              <span className="side-label">{t.label}</span>
              <kbd className="side-kbd" aria-hidden>{i + 1}</kbd>
            </button>
          );
        })}
      </nav>

      <div className="side-foot">
        {workout ? (
          <button type="button" className="side-main live" onClick={() => go(`/clients/${workout.clientId}/workout`)}>
            <Icon name="play" size={16} strokeWidth={2.4} />
            <span>К тренировке</span>
            <span className="side-main-meta num">{clock(elapsed)}{sets.length ? ` · ${done}/${sets.length}` : ''}</span>
          </button>
        ) : (
          <div className="side-add">
            {menu && (
              <div className="side-menu" role="menu" aria-label={forClient ? 'Что добавить' : 'Быстрые действия'}>
                {items.map((it, i) => (
                  <button
                    key={it.key}
                    ref={i === 0 ? firstRef : undefined}
                    type="button"
                    role="menuitem"
                    className="side-menu-item"
                    onClick={() => { setMenu(false); it.run(); }}
                  >
                    <span className="side-menu-icon" aria-hidden><Icon name={it.icon} size={18} strokeWidth={2.1} /></span>
                    <span className="side-menu-text">
                      <span className="side-menu-label">{it.label}</span>
                      <span className="side-menu-hint">{it.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className={menu ? 'side-main open' : 'side-main'}
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => {
                if (forClient && !clientId) { useApp.getState().toast('Нет связи — попробуй ещё раз через несколько секунд'); return; }
                setMenu((m) => !m);
              }}
            >
              <Icon name={menu ? 'close' : 'plus'} size={18} strokeWidth={2.4} />
              <span>{menu ? 'Закрыть' : forClient ? 'Записать' : 'Быстрые действия'}</span>
            </button>
          </div>
        )}
        <button type="button" className="side-me" onClick={() => go(forClient ? '/me/profile' : '/profile', 'tab')}>
          <Avatar name={name} size={40} src={avatar} />
          <span className="side-me-name">{name}</span>
        </button>
      </div>
      {menu && <div className="side-scrim" onClick={() => setMenu(false)} aria-hidden />}
    </aside>
  );
}
