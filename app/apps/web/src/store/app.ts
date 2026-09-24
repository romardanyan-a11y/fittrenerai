import { create } from 'zustand';
import { SELF_TENANT, type Session, type Role } from '@fit/shared';
import { syncTelegramChrome } from '../platform/telegram.js';
import { storageGet, storageSet } from '../lib/storage.js';

type Theme = 'dark' | 'light';

interface Toast {
  id: string;
  text: string;
  leaving?: boolean;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}
interface ConfirmState extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

export interface PromptOptions {
  title: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  maxLength?: number;
  /** 'decimal'/'numeric' открывают числовую клавиатуру на мобильном (быстрый ввод веса/повторов) */
  inputMode?: 'text' | 'decimal' | 'numeric';
  /** textarea вместо однострочного input — для длинного текста (заметки) */
  multiline?: boolean;
}
interface PromptState extends PromptOptions {
  resolve: (value: string | null) => void;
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

  /** глобальный confirm-диалог: замена window.confirm, стилизован под тему приложения */
  confirmState: ConfirmState | null;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;

  /** глобальный prompt-диалог: замена window.prompt, стилизован под тему приложения */
  promptState: PromptState | null;
  prompt: (opts: PromptOptions) => Promise<string | null>;
  resolvePrompt: (value: string | null) => void;
}

function applyThemeAttr(t: Theme) {
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0c0d10' : '#ece9e1');
  syncTelegramChrome(t);
}

const storedTheme = (storageGet('fit-theme') as Theme) || 'dark';
applyThemeAttr(storedTheme);

export const useApp = create<AppState>((set, get) => ({
  theme: storedTheme,
  setTheme: (t) => {
    storageSet('fit-theme', t);
    applyThemeAttr(t);
    set({ theme: t });
  },
  toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),

  session: null,
  // занимающийся сам формально владелец (так ему доступны инструменты тренера над собой),
  // но видит приложение глазами клиента
  setSession: (s) => set({ session: s, viewRole: s.tenant.type === SELF_TENANT ? 'client' : s.role }),
  viewRole: 'owner',
  setViewRole: (r) => set({ viewRole: r }),

  toasts: [],
  toast: (text) => {
    const id = Math.random().toString(36).slice(2, 8);
    set((st) => ({ toasts: [...st.toasts, { id, text }] }));
    // сначала помечаем «уходит» (запускает fade-out), удаляем из списка после анимации
    setTimeout(() => {
      set((st) => ({ toasts: st.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
      setTimeout(() => get().dismissToast(id), 200);
    }, 2400);
  },
  dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),

  confirmState: null,
  confirm: (opts) =>
    new Promise<boolean>((resolve) => {
      set({ confirmState: { ...opts, resolve } });
    }),
  resolveConfirm: (ok) => {
    get().confirmState?.resolve(ok);
    set({ confirmState: null });
  },

  promptState: null,
  prompt: (opts) =>
    new Promise<string | null>((resolve) => {
      set({ promptState: { ...opts, resolve } });
    }),
  resolvePrompt: (value) => {
    get().promptState?.resolve(value);
    set({ promptState: null });
  },
}));

/** Человек занимается сам, без тренера: тексты «тренер увидит / составит» ему не про него. */
export function useIsSelf(): boolean {
  return useApp((s) => s.session?.tenant.type === SELF_TENANT);
}
