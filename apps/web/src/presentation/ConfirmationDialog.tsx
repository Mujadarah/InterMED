import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

/** A small focus-managed confirmation dialog for destructive local actions. */
export function ConfirmationDialog({
  title,
  details,
  message,
  confirmLabel,
  fallbackFocusRef,
  onConfirm,
  onCancel,
}: {
  readonly title: string;
  readonly details?: ReactNode;
  readonly message: string;
  readonly confirmLabel: string;
  readonly fallbackFocusRef: RefObject<HTMLElement | null>;
  readonly onConfirm: () => Promise<void> | void;
  readonly onCancel: () => void;
}) {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const fallbackTarget = fallbackFocusRef.current;
    const previousFocus =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement
        ? document.activeElement
        : null;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    cancelRef.current?.focus();
    return () => {
      if (typeof dialog.close === 'function') {
        if (dialog.open) dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
      if (previousFocus?.isConnected) previousFocus.focus();
      else fallbackTarget?.focus();
    };
  }, [fallbackFocusRef]);

  useEffect(() => {
    if (pending) {
      dialogRef.current?.focus();
    }
  }, [pending]);

  async function confirm() {
    if (pending) return;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (!pending) {
        onCancel();
      }
    };
    const manageKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!pending) {
          onCancel();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const buttons = Array.from(
        dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      );
      const first = buttons[0];
      const last = buttons.at(-1);
      if (!first || !last) {
        // While pending, no enabled button exists: keep focus on the dialog
        // instead of letting it escape the modal.
        event.preventDefault();
        dialog.focus();
        return;
      }
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          document.activeElement === dialog
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        document.activeElement === dialog
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('keydown', manageKeyboard);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('keydown', manageKeyboard);
    };
  }, [onCancel, pending]);

  return (
    <dialog
      ref={dialogRef}
      className="confirmation-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      aria-busy={pending}
      tabIndex={-1}
    >
      <h2 id={titleId}>{title}</h2>
      {details ? (
        <div id={messageId}>
          {details}
          <p>{message}</p>
        </div>
      ) : (
        <p id={messageId}>{message}</p>
      )}
      <div className="confirmation-actions">
        <button
          ref={cancelRef}
          type="button"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button type="button" disabled={pending} onClick={() => void confirm()}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
