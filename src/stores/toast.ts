// Toast store — drives the spec's top-center Toast card and the titlebar
// bell badge (the badge mirrors `bell`, which increments on every toast).
import { create } from "zustand";
import type { ReactNode } from "react";

export interface ToastData {
  id: string;
  /** notification type — what "mute" silences */
  type: string;
  icon?: ReactNode;
  /** header label next to the icon (defaults to the app name) */
  source?: string;
  title: string;
  time: string;
  message: string;
  thumbnail?: ReactNode;
}

const MUTED_KEY = "isolate.toast.muted";

function loadMuted(): string[] {
  try {
    const raw = localStorage.getItem(MUTED_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export type NewToast = Omit<ToastData, "id" | "time"> & { time?: string };

interface ToastState {
  toasts: ToastData[];
  /** titlebar bell badge (starts at 1 like the UI preview) */
  bell: number;
  muted: string[];
  push: (t: NewToast) => void;
  dismiss: (id: string) => void;
  /** bell button — mute this notification type + clear the badge */
  mute: (type: string) => void;
  clearBell: () => void;
}

export const useToast = create<ToastState>((set, get) => ({
  toasts: [],
  bell: 1,
  muted: loadMuted(),

  push: (t) => {
    const { muted } = get();
    if (muted.includes(t.type)) return;
    const toast: ToastData = {
      ...t,
      id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      time: t.time ?? "Just now",
    };
    // keep the stack shallow — oldest drops off
    const toasts = [...get().toasts, toast].slice(-4);
    set({ toasts, bell: get().bell + 1 });
  },

  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

  mute: (type) => {
    const muted = get().muted.includes(type)
      ? get().muted
      : [...get().muted, type];
    try {
      localStorage.setItem(MUTED_KEY, JSON.stringify(muted));
    } catch {
      /* best effort */
    }
    set({
      muted,
      bell: 0,
      toasts: get().toasts.filter((t) => t.type !== type),
    });
  },

  clearBell: () => set({ bell: 0 }),
}));
