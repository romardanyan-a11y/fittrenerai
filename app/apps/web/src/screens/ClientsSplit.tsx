import { lazy, Suspense, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { typingTarget } from '../lib/desktop.js';
import { useOverlay } from '../store/ui.js';
import { ClientsScreen } from './ClientsScreen.js';

const ClientProfileScreen = lazy(() => import('./ClientProfileScreen.js').then((m) => ({ default: m.ClientProfileScreen })));

/**
 * «Клиенты» на компьютере (макет А, 11.11.2026): список слева, карточка выбранного — справа,
 * без ухода со страницы. Стрелки ↑ ↓ — соседний клиент в том порядке, что в списке.
 * Без выбранного открываем первого: пустая половина экрана ничего не говорит.
 */
export function ClientsSplit() {
  const { id } = useParams();
  const nav = useNavigate();
  const overlayOpen = useOverlay((s) => s.open);
  const { data: clients } = useQuery({ queryKey: ['clients'], queryFn: () => api.listClients() });
  const open = (to: string) => {
    nav(`/clients/${to}`, { replace: !!id });
    // новая карточка — с начала, а не с той высоты, где читали прошлую
    window.scrollTo(0, 0);
    document.getElementById('root')?.scrollTo(0, 0);
  };

  // список пришёл, а клиент не выбран — первый по порядку в списке (как его видит тренер)
  useEffect(() => {
    if (id || !clients?.length) return;
    const t = window.setTimeout(() => {
      const first = document.querySelector<HTMLElement>('[data-client-row]')?.dataset.clientRow ?? clients[0]!.id;
      nav(`/clients/${first}`, { replace: true });
    }, 0);
    return () => window.clearTimeout(t);
  }, [id, clients, nav]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typingTarget(e.target)) return;
      if (overlayOpen || document.querySelector('.sheet-scrim, [role="dialog"]')) return;
      const ids = [...document.querySelectorAll<HTMLElement>('[data-client-row]')].map((el) => el.dataset.clientRow!);
      if (!ids.length) return;
      const i = id ? ids.indexOf(id) : -1;
      const next = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (!next || next === id) return;
      e.preventDefault();
      open(next);
      // строку — в видимую часть списка; сам список листается отдельно от карточки
      const row = document.querySelector<HTMLElement>(`[data-client-row="${next}"]`)?.parentElement;
      const list = document.querySelector<HTMLElement>('.desk-split-list');
      if (row && list) {
        const r = row.getBoundingClientRect();
        const l = list.getBoundingClientRect();
        if (r.top < l.top) list.scrollTop -= l.top - r.top + 8;
        else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom + 8;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="desk-split">
      <div className="desk-split-list">
        <ClientsScreen selectedId={id} onOpen={open} />
        <p className="desk-hint">Стрелки ↑ ↓ — следующий клиент</p>
      </div>
      <div className="desk-split-main">
        {id ? (
          <Suspense fallback={null}>
            {/* key: другой клиент — свежая карточка, а не остатки прошлой (вкладка, прокрутка) */}
            <ClientProfileScreen key={id} />
          </Suspense>
        ) : (
          <div className="desk-split-empty">{clients && clients.length === 0 ? 'Здесь откроется карточка клиента' : ''}</div>
        )}
      </div>
    </div>
  );
}
