import { create } from 'zustand';

export type Overlay =
  | 'progress' | 'measure' | 'nutrition' | 'edit' | 'invite' | 'billing' | 'db'
  | 'tech' | 'attach' | 'comments' | 'past' | 'ai'
  | 'package' | 'analytics' | 'report' | 'program' | 'notes' | 'referral' | 'photos'
  | 'schedule' | 'progressReport' | 'broadcast' | 'builder' | 'articles' | 'plates'
  | 'analysis' | 'monthWizard';

interface OverlayState {
  open: Overlay | null;
  ctx: Record<string, unknown>;
  show: (o: Overlay, ctx?: Record<string, unknown>) => void;
  close: () => void;
}

export const useOverlay = create<OverlayState>((set) => ({
  open: null,
  ctx: {},
  show: (o, ctx = {}) => set({ open: o, ctx }),
  close: () => set({ open: null, ctx: {} }),
}));
