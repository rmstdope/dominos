import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./Button";

/**
 * Asks before something is deleted. Focus starts on the safe choice, Escape cancels, and focus
 * goes back to whatever opened it. Nothing happens until the person confirms.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
      // Only two buttons: Tab moves between them and never out to the page behind.
      if (e.key === "Tab") {
        e.preventDefault();
        if (document.activeElement === cancelRef.current) confirmRef.current?.focus();
        else cancelRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-crust-950/70 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={children ? messageId : undefined}
        className="w-full max-w-md space-y-4 rounded-3xl bg-crust-900 p-6 ring-1 ring-white/10"
      >
        <h2 id={titleId} className="text-lg font-bold">
          {title}
        </h2>
        {children && (
          <div id={messageId} className="text-cream-300/80">
            {children}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button ref={cancelRef} variant="ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button ref={confirmRef} variant="danger" onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
