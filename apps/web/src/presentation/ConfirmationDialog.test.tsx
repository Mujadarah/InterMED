// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmationDialog } from './ConfirmationDialog';

const originalShowModal = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;
const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
});
const closeSpy = vi.fn(function (this: HTMLDialogElement) {
  this.removeAttribute('open');
});

beforeEach(() => {
  showModalSpy.mockClear();
  closeSpy.mockClear();
  HTMLDialogElement.prototype.showModal = showModalSpy;
  HTMLDialogElement.prototype.close = closeSpy;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  HTMLDialogElement.prototype.showModal = originalShowModal;
  HTMLDialogElement.prototype.close = originalClose;
});

it('opens as a native modal dialog on mount and closes cleanly on unmount', () => {
  const { unmount } = render(
    <ConfirmationDialog
      title="Clear recent searches?"
      message="This removes recent searches from this browser."
      confirmLabel="Clear searches"
      fallbackFocusRef={{ current: null }}
      onCancel={() => undefined}
      onConfirm={() => undefined}
    />,
  );

  const dialog = screen.getByRole('alertdialog', {
    name: 'Clear recent searches?',
  });
  expect(dialog.tagName).toBe('DIALOG');
  expect(showModalSpy).toHaveBeenCalledTimes(1);
  expect(dialog).toHaveAttribute('open');
  expect(dialog).toHaveAttribute('aria-labelledby');
  expect(dialog).toHaveAttribute('aria-describedby');
  expect(dialog).toHaveAttribute('aria-busy', 'false');
  expect(dialog).toHaveAttribute('tabindex', '-1');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

  unmount();
  expect(closeSpy).toHaveBeenCalledTimes(1);
});

it('calls onCancel on Escape and native cancel when idle, and blocks both while pending', async () => {
  const user = userEvent.setup();
  const onCancelIdle = vi.fn();
  const { unmount } = render(
    <ConfirmationDialog
      title="Clear recent searches?"
      message="This removes recent searches from this browser."
      confirmLabel="Clear searches"
      fallbackFocusRef={{ current: null }}
      onCancel={onCancelIdle}
      onConfirm={() => undefined}
    />,
  );

  const idleDialog = screen.getByRole('alertdialog', {
    name: 'Clear recent searches?',
  });
  const idleCancelEvent = new Event('cancel', { cancelable: true });
  idleDialog.dispatchEvent(idleCancelEvent);
  expect(idleCancelEvent.defaultPrevented).toBe(true);
  expect(onCancelIdle).toHaveBeenCalledTimes(1);

  fireEvent.keyDown(idleDialog, { key: 'Escape' });
  expect(onCancelIdle).toHaveBeenCalledTimes(2);
  unmount();

  let resolveConfirm!: () => void;
  const pending = new Promise<void>((resolve) => {
    resolveConfirm = resolve;
  });
  const onCancelPending = vi.fn();
  render(
    <ConfirmationDialog
      title="Clear recent searches?"
      message="This removes recent searches from this browser."
      confirmLabel="Clear searches"
      fallbackFocusRef={{ current: null }}
      onCancel={onCancelPending}
      onConfirm={() => pending}
    />,
  );

  await user.click(screen.getByRole('button', { name: 'Clear searches' }));
  const pendingDialog = screen.getByRole('alertdialog', {
    name: 'Clear recent searches?',
  });

  const pendingCancelEvent = new Event('cancel', { cancelable: true });
  pendingDialog.dispatchEvent(pendingCancelEvent);
  expect(pendingCancelEvent.defaultPrevented).toBe(true);
  expect(onCancelPending).not.toHaveBeenCalled();

  fireEvent.keyDown(pendingDialog, { key: 'Escape' });
  expect(onCancelPending).not.toHaveBeenCalled();

  resolveConfirm();
});

it('wraps Tab and Shift+Tab between buttons and the dialog when idle', () => {
  render(
    <ConfirmationDialog
      title="Clear recent searches?"
      message="This removes recent searches from this browser."
      confirmLabel="Clear searches"
      fallbackFocusRef={{ current: null }}
      onCancel={() => undefined}
      onConfirm={() => undefined}
    />,
  );

  const dialog = screen.getByRole('alertdialog', {
    name: 'Clear recent searches?',
  });
  const cancelButton = screen.getByRole('button', { name: 'Cancel' });
  const confirmButton = screen.getByRole('button', { name: 'Clear searches' });

  expect(cancelButton).toHaveFocus();

  fireEvent.keyDown(cancelButton, { key: 'Tab', shiftKey: true });
  expect(confirmButton).toHaveFocus();

  fireEvent.keyDown(confirmButton, { key: 'Tab' });
  expect(cancelButton).toHaveFocus();

  dialog.focus();
  expect(dialog).toHaveFocus();

  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(cancelButton).toHaveFocus();

  dialog.focus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(confirmButton).toHaveFocus();
});

it('keeps Tab and Shift+Tab on the panel while pending', async () => {
  const user = userEvent.setup();
  let resolveConfirm!: () => void;
  const pending = new Promise<void>((resolve) => {
    resolveConfirm = resolve;
  });
  const onConfirm = vi.fn(() => pending);
  render(
    <ConfirmationDialog
      title="Clear recent searches?"
      message="This removes recent searches from this browser."
      confirmLabel="Clear searches"
      fallbackFocusRef={{ current: null }}
      onCancel={() => undefined}
      onConfirm={onConfirm}
    />,
  );

  await user.click(screen.getByRole('button', { name: 'Clear searches' }));
  expect(onConfirm).toHaveBeenCalledTimes(1);

  const dialog = screen.getByRole('alertdialog', {
    name: 'Clear recent searches?',
  });
  expect(dialog).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Clear searches' })).toBeDisabled();

  expect(dialog).toHaveAttribute('tabindex', '-1');
  expect(document.activeElement).toBe(dialog);

  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(document.activeElement).toBe(dialog);

  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(dialog);

  resolveConfirm();
});

function OpenOnTriggerWrapper({
  onConfirmAction,
  removeTriggerOnConfirm = false,
}: {
  readonly onConfirmAction: () => Promise<void>;
  readonly removeTriggerOnConfirm?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [showTrigger, setShowTrigger] = useState(true);
  const fallbackRef = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <h2 ref={fallbackRef} tabIndex={-1}>
        Fallback heading
      </h2>
      {showTrigger && (
        <button type="button" onClick={() => setOpen(true)}>
          Open dialog
        </button>
      )}
      {open && (
        <ConfirmationDialog
          title="Clear recent searches?"
          message="This removes recent searches from this browser."
          confirmLabel="Clear searches"
          fallbackFocusRef={fallbackRef}
          onCancel={() => setOpen(false)}
          onConfirm={async () => {
            await onConfirmAction();
            if (removeTriggerOnConfirm) setShowTrigger(false);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

it('returns focus to the invoking element after the pending operation settles', async () => {
  const user = userEvent.setup();
  const onConfirmAction = vi.fn(async () => undefined);
  render(<OpenOnTriggerWrapper onConfirmAction={onConfirmAction} />);

  const trigger = screen.getByRole('button', { name: 'Open dialog' });
  await user.click(trigger);
  expect(
    screen.getByRole('alertdialog', { name: 'Clear recent searches?' }),
  ).toBeVisible();
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

  await user.click(screen.getByRole('button', { name: 'Clear searches' }));
  expect(onConfirmAction).toHaveBeenCalledTimes(1);
  expect(
    await screen.findByRole('button', { name: 'Open dialog' }),
  ).toBeVisible();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open dialog' })).toHaveFocus();
});

it('falls back to fallbackFocusRef when the triggering element is removed from the DOM', async () => {
  const user = userEvent.setup();
  const onConfirmAction = vi.fn(async () => undefined);
  render(
    <OpenOnTriggerWrapper
      onConfirmAction={onConfirmAction}
      removeTriggerOnConfirm
    />,
  );

  await user.click(screen.getByRole('button', { name: 'Open dialog' }));
  await user.click(screen.getByRole('button', { name: 'Clear searches' }));
  expect(onConfirmAction).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(
    screen.getByRole('heading', { name: 'Fallback heading' }),
  ).toHaveFocus();
});

it('renders optional details inside the aria-describedby container', () => {
  render(
    <ConfirmationDialog
      title="Restore medication favorites?"
      details={
        <div className="restore-meta">
          <div>
            <strong>File:</strong> intermed-preferences-2026-12-01.json
          </div>
        </div>
      }
      message="This backup contains 1 medication favorite."
      confirmLabel="Restore favorites"
      fallbackFocusRef={{ current: null }}
      onCancel={() => undefined}
      onConfirm={() => undefined}
    />,
  );

  const dialog = screen.getByRole('alertdialog', {
    name: 'Restore medication favorites?',
  });
  const describedById = dialog.getAttribute('aria-describedby');
  expect(describedById).toBeTruthy();
  const description = document.getElementById(describedById!);
  expect(description).toHaveTextContent(
    'File: intermed-preferences-2026-12-01.json',
  );
  expect(description).toHaveTextContent(
    'This backup contains 1 medication favorite.',
  );
});
