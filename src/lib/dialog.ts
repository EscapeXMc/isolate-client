// Accessible dialog behaviour shared by every modal: focus enters the
// dialog on open and returns to the opener on close, Tab cycles inside,
// and Escape closes only the topmost dialog (WCAG 2.1.1 / 2.4.3).
import { useEffect, useRef, useState } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Stack of open dialogs — the topmost one owns Escape. */
const stack: number[] = [];
let seq = 0;

/**
 * Attach the returned ref to the dialog element (`.modal`), which must
 * carry `role="dialog"`, `aria-modal="true"` and `tabIndex={-1}`.
 * `disabled` blocks closing (busy update, forced update) without
 * disabling the rest of the behaviour.
 */
export function useDialog(isOpen: boolean, onClose: () => void, disabled = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [id] = useState(() => ++seq);

  // Latest closure/flag without re-running the effect on every render.
  const cb = useRef({ onClose, disabled });
  cb.current = { onClose, disabled };

  useEffect(() => {
    if (!isOpen) return;
    const el = ref.current;
    if (!el) return;
    stack.push(id);
    const opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Enter the dialog itself (announced via role + label); skip when a
    // field inside already took focus through autoFocus.
    if (!el.contains(document.activeElement)) el.focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return; // a newer dialog is on top
      if (e.key === "Escape") {
        if (cb.current.disabled) return;
        e.preventDefault();
        cb.current.onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (n) => n.getClientRects().length > 0,
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active !== null && el.contains(active);
      if (e.shiftKey) {
        if (!inside || active === first || active === el) {
          e.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = stack.indexOf(id);
      if (i !== -1) stack.splice(i, 1);
      if (opener && opener.isConnected) opener.focus();
    };
  }, [isOpen, id]);

  return ref;
}
