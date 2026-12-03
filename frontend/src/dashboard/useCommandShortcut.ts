import { useEffect, useLayoutEffect, useRef } from "react";

function editable(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="dialog"]',
    )
  );
}

/**
 * Opens quick search from anywhere on the dashboard: Ctrl+K or Cmd+K toggle
 * it, "/" opens it, and typing a character while no field has focus opens it
 * with that character. `blocked` is set while another dialog is open, so the
 * search never stacks on top of a form.
 */
export function useCommandShortcut({
  open,
  blocked,
  onToggle,
  onType,
}: {
  open: boolean;
  blocked: boolean;
  onToggle: () => void;
  onType: (text: string) => void;
}) {
  const latest = useRef({ open, blocked, onToggle, onType });
  useLayoutEffect(() => {
    latest.current = { open, blocked, onToggle, onType };
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const { open, blocked, onToggle, onType } = latest.current;
      if (blocked || e.defaultPrevented || e.isComposing) return;
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        onToggle();
        return;
      }
      if (open || e.metaKey || e.ctrlKey || e.altKey || editable(e.target))
        return;
      // Single printable characters only; Space and Enter keep activating
      // the focused button or link.
      if (e.key.length !== 1 || !/\S/.test(e.key)) return;
      e.preventDefault();
      onType(e.key === "/" ? "" : e.key);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
