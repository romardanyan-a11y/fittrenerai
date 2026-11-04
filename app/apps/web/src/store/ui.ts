import { create } from 'zustand';
import { prefersReducedMotion } from '../lib/motion.js';

export type Overlay =
  | 'progress' | 'measure' | 'nutrition' | 'edit' | 'invite' | 'billing' | 'db'
  | 'tech' | 'attach' | 'past' | 'ai'
  | 'package' | 'analytics' | 'report' | 'program' | 'notes' | 'referral' | 'photos'
  | 'schedule' | 'progressReport' | 'broadcast' | 'builder' | 'articles' | 'plates'
  | 'analysis' | 'quickStart' | 'calendar' | 'availability' | 'booking'
  /** короткое составление программы у занимающегося сам (FirstProgramScreen по кнопке) */
  | 'newProgram'
  | 'body'
  /** переписка клиента с живым тренером (ChatMessage) */
  | 'chat'
  /** рецепты тренера: список и «Свой рецепт» (из «Я» у тренера) */
  | 'recipes'
  /** «+» у клиента: собрать самому / ИИ / повторить / пустая */
  | 'newWorkout'
  /** тема и звуки */
  | 'appearance'
  /** ИИ-тренер в чате (только занимающимся сами) */
  | 'coach'
  /** перенос тренировок из заметок, дневника, Excel, другого приложения или фото */
  | 'import'
  /** отчёт за неделю: клиенту — заполнить, тренеру — прочитать и ответить */
  | 'weekly-report'
  | 'weekly-review'
  /** итоги недели у занимающегося сам: цифры, советы, разбор ИИ-тренера (WeekReview.tsx) */
  | 'week-recap'
  /** подстроить идущую программу: дни, «по желанию», веса */
  | 'adapt-program'
  /** страница упражнения: график, рекорды на 1/3/5/8/10 повторов, лучший день, история, техника; ctx {clientId, exerciseId, name} */
  | 'exercise-stats'
  /** словарик терминов тренировки; ctx {term?} — id или название, чтобы раскрыть нужный */
  | 'glossary';

interface OverlayState {
  open: Overlay | null;
  ctx: Record<string, unknown>;
  /**
   * Панель уже закрыта, но ещё на экране — играет анимация ухода. Раньше панели и
   * шторки пропадали мгновенно: открывались плавно, а закрывались рывком, и
   * интерфейс ощущался «недоделанным» именно на выходе.
   */
  closing: boolean;
  show: (o: Overlay, ctx?: Record<string, unknown>) => void;
  close: () => void;
  /** Закрыть без анимации ухода — когда сама навигация анимирует смену экрана
   *  (lib/transitions.ts) и уезжающая шторка поверх перехода была бы лишней. */
  closeNow: () => void;
}

/** Длительность анимации ухода — синхронно с sheet-out/panel-out в global.css. */
export const OVERLAY_EXIT_MS = 200;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

export const useOverlay = create<OverlayState>((set, get) => ({
  open: null,
  ctx: {},
  closing: false,
  show: (o, ctx = {}) => {
    // «закрыть и сразу открыть другое» (например, из каталога в технику) —
    // отложенное закрытие не должно захлопнуть новую панель
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    set({ open: o, ctx, closing: false });
  },
  close: () => {
    const st = get();
    if (!st.open || st.closing) return;
    if (prefersReducedMotion()) { set({ open: null, ctx: {}, closing: false }); return; }
    // Видимость держит таймер, а не конец анимации: если webview подморозит
    // анимацию, панель всё равно уйдёт и не останется ловить нажатия (HANDOFF).
    set({ closing: true });
    closeTimer = setTimeout(() => {
      closeTimer = null;
      set({ open: null, ctx: {}, closing: false });
    }, OVERLAY_EXIT_MS);
  },
  closeNow: () => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    set({ open: null, ctx: {}, closing: false });
  },
}));
