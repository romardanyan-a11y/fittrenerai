import { create } from 'zustand';
import { SELF_TENANT, type Session, type Role } from '@fit/shared';
import { syncTelegramChrome, telegramColorScheme, onTelegramThemeChanged, isTelegram } from '../platform/telegram.js';
import { storageGet, storageSet } from '../lib/storage.js';

type Theme = 'dark' | 'light';
/** Что выбрал человек: конкретная тема или «как в Telegram» (в браузере — как в системе). */
export type ThemePref = Theme | 'auto';
/** Цвет акцента — data-accent на <html>, палитры в theme/tokens.css. */
export type Accent = 'volt' | 'sky' | 'iris' | 'graphite';
export const ACCENTS: Accent[] = ['volt', 'sky', 'iris', 'graphite'];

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
  /** готовые ответы чипами под полем (как шаблоны ответов тренера в Everfit): тап — вставить */
  suggestions?: string[];
  /** пустое поле — тоже ответ (например, «убрать комментарий») */
  allowEmpty?: boolean;
}
interface PromptState extends PromptOptions {
  resolve: (value: string | null) => void;
}

interface AppState {
  /** действующая тема (для «как в Telegram» — уже решённая) */
  theme: Theme;
  themePref: ThemePref;
  setTheme: (t: ThemePref) => void;
  accent: Accent;
  setAccent: (a: Accent) => void;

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
  if (meta) meta.setAttribute('content', t === 'dark' ? '#121518' : '#f0f1ee');
  syncTelegramChrome(t);
}

function systemTheme(): Theme {
  if (isTelegram()) return telegramColorScheme() ?? 'dark';
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}
const resolveTheme = (p: ThemePref): Theme => (p === 'auto' ? systemTheme() : p);

function applyAccentAttr(a: Accent) {
  // «Вольт» — палитра по умолчанию в :root, атрибут не нужен
  if (a === 'volt') document.documentElement.removeAttribute('data-accent');
  else document.documentElement.setAttribute('data-accent', a);
}

const rawPref = storageGet('fit-theme');
const storedPref: ThemePref = rawPref === 'light' || rawPref === 'auto' ? rawPref : 'dark';
const rawAccent = storageGet('fit-accent') as Accent | null;
// по умолчанию — «Графит»: спокойные кнопки цвета текста, как в «Роме» (выбор владельца,
// сентябрь 2026); салатовый «Вольт» — по выбору в «Оформлении»
const storedAccent: Accent = rawAccent && ACCENTS.includes(rawAccent) ? rawAccent : 'graphite';
applyThemeAttr(resolveTheme(storedPref));
applyAccentAttr(storedAccent);

/* Окна «подтвердить» и «ввести» возвращают фокус туда, откуда их открыли: иначе после
   «Отправить» клавиатура и диктор начинали с начала страницы, мимо шторки под окном. */
let confirmOpener: HTMLElement | null = null;
let promptOpener: HTMLElement | null = null;
const focused = (): HTMLElement | null =>
  typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
const refocus = (el: HTMLElement | null) => { if (el?.isConnected) el.focus({ preventScroll: true }); };

export const useApp = create<AppState>((set, get) => ({
  theme: resolveTheme(storedPref),
  themePref: storedPref,
  setTheme: (p) => {
    storageSet('fit-theme', p);
    const t = resolveTheme(p);
    applyThemeAttr(t);
    set({ theme: t, themePref: p });
  },
  accent: storedAccent,
  setAccent: (a) => {
    storageSet('fit-accent', a);
    applyAccentAttr(a);
    set({ accent: a });
  },

  session: null,
  // занимающийся сам формально владелец (так ему доступны инструменты тренера над собой),
  // но видит приложение глазами клиента
  setSession: (s) => set({ session: s, viewRole: s.tenant.type === SELF_TENANT ? 'client' : s.role }),
  viewRole: 'owner',
  setViewRole: (r) => set({ viewRole: r }),

  toasts: [],
  toast: (text) => {
    const id = Math.random().toString(36).slice(2, 8);
    // одно сообщение за раз (как снекбар Material: новый сначала убирает прежний) —
    // раньше они складывались стопкой и закрывали пол-экрана
    set((st) => ({ toasts: [...st.toasts.map((t) => ({ ...t, leaving: true })), { id, text }] }));
    setTimeout(() => set((st) => ({ toasts: st.toasts.filter((t) => t.id === id || !t.leaving) })), 200);
    // на экране — по длине текста: «Сохранено» — 2,6 с, длинная фраза — до 6 с;
    // раньше любое сообщение жило 2,4 с, и длинное не успевали дочитать
    const ms = Math.min(6000, Math.max(2600, 1200 + text.length * 45));
    // сначала помечаем «уходит» (запускает fade-out), удаляем из списка после анимации
    setTimeout(() => {
      set((st) => ({ toasts: st.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
      setTimeout(() => get().dismissToast(id), 200);
    }, ms);
  },
  dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),

  confirmState: null,
  confirm: (opts) =>
    new Promise<boolean>((resolve) => {
      confirmOpener = focused();
      set({ confirmState: { ...opts, resolve } });
    }),
  resolveConfirm: (ok) => {
    get().confirmState?.resolve(ok);
    set({ confirmState: null });
    refocus(confirmOpener);
    confirmOpener = null;
  },

  promptState: null,
  prompt: (opts) =>
    new Promise<string | null>((resolve) => {
      promptOpener = focused();
      set({ promptState: { ...opts, resolve } });
    }),
  resolvePrompt: (value) => {
    get().promptState?.resolve(value);
    set({ promptState: null });
    refocus(promptOpener);
    promptOpener = null;
  },
}));

/** Человек занимается сам, без тренера: тексты «тренер увидит / составит» ему не про него. */
export function useIsSelf(): boolean {
  return useApp((s) => s.session?.tenant.type === SELF_TENANT);
}

/* «Как в Telegram»: тема меняется вслед за Telegram (или системой в браузере) на лету */
function followSystem() {
  const st = useApp.getState();
  if (st.themePref !== 'auto') return;
  const t = systemTheme();
  if (t !== st.theme) { applyThemeAttr(t); useApp.setState({ theme: t }); }
}
onTelegramThemeChanged(followSystem);
try {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', followSystem);
} catch {
  /* старый браузер — без живого переключения */
}
