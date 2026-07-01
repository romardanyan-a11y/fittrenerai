import { create } from 'zustand';
import type { Session, Role } from '@fit/shared';

type Theme = 'dark' | 'light';

interface Toast {
  id: string;
  text: string;
}

interface AppState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;

  session: Session | null;
  setSession: (s: Session) => void;
  /** active view role — derived from session, but switchable for owner demo (coach↔client preview) */
  viewRole: Role;
  setViewRole: (r: Role) => void;

  toasts: Toast[];
  toast: (text: string) => void;
  dismissToast: (id: string) => void;
}

function applyThemeAttr(t: Theme) {
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0c0d10' : '#ece9e1');
}

const storedTheme = (localStorage.getItem('fit-theme') as Theme) || 'dark';
applyThemeAttr(storedTheme);

export const useApp = create<AppState>((set, get) => ({
  theme: storedTheme,
  setTheme: (t) => {
    localStorage.setItem('fit-theme', t);
    applyThemeAttr(t);
    set({ theme: t });
  },
  toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),

  session: null,
  setSession: (s) => set({ session: s, viewRole: s.role }),
  viewRole: 'owner',
  setViewRole: (r) => set({ viewRole: r }),

  toasts: [],
  toast: (text) => {
    const id = Math.random().toString(36).slice(2, 8);
    set((st) => ({ toasts: [...st.toasts, { id, text }] }));
    setTimeout(() => get().dismissToast(id), 2400);
  },
  dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),
}));
