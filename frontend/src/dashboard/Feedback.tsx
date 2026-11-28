import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";

/** How long a confirmation stays visible, unless hovered or focused. */
export const noticeDuration = 6000;
export const undoDuration = 15000;

/**
 * Live status line for confirmations and the undo offer of a change made in
 * this tab. The status element stays mounted so screen readers announce each
 * new message; the toast itself appears only while there is one.
 */
export function Feedback({
  id,
  message,
  canUndo,
  busy,
  paused,
  onUndo,
  onDismiss,
}: {
  /** Identifies the current message; a new one restarts the timer. */
  id: number;
  message: string;
  canUndo: boolean;
  busy: boolean;
  /** Stops the timer, e.g. while a dialog covers the toast. */
  paused: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  const [hovered, setHovered] = useState(false),
    [focused, setFocused] = useState(false);
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
  });
  const visible = !!message;
  useEffect(() => {
    if (visible) return;
    setHovered(false);
    setFocused(false);
  }, [visible]);
  const duration = canUndo ? undoDuration : noticeDuration;
  useEffect(() => {
    if (!visible || paused || hovered || focused) return;
    const timer = setTimeout(() => dismiss.current(), duration);
    return () => clearTimeout(timer);
  }, [id, visible, paused, hovered, focused, duration]);
  return (
    <div
      className={visible ? "feedback" : "visually-hidden"}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setFocused(false);
      }}
    >
      {visible && <Check size={15} aria-hidden="true" />}
      <span role="status">{message}</span>
      {visible && canUndo && (
        <button
          type="button"
          className="button secondary undo-button"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onUndo();
          }}
        >
          Undo
        </button>
      )}
      {visible && (
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
