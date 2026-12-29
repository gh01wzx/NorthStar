import { t } from '../../workspace/locale.ts';
import { CloseIcon } from '../../today/components/Icons.tsx';
import { useLayoutEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useDialogPlace } from '../../today/components/ModalSheet.tsx';

// A window in the middle. 'settings' has sections on its left side. It opens in a DialogPlace.
// When it closes the page gets the keyboard back at once.
export function ProjectDialog({ title, locked = false, onClose, children, returnFocusId, kind = 'window' }: {
  returnFocusId?: string;
  kind?: 'window' | 'settings';
  title: string; locked?: boolean; onClose(): void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const present = useDialogPlace(dialog);
  useLayoutEffect(() => {
    if (!present) return;
    const element = dialog.current;
    const returnFocus = document.activeElement;
    element?.showModal();
    // The browser would put the cursor on the button that closes the window.
    if (kind === 'window') element?.querySelector<HTMLElement>('.dialog-body :is(input:not([type=checkbox], [type=radio], [type=range]), textarea):not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      element?.close();
      const target = returnFocusId ? document.getElementById(returnFocusId) : returnFocus;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
  }, [present]);
  // The heading stays in place and only the body scrolls, so the scroll bar sits inside the rounded
  // corners and the heading needs no background of its own.
  return <dialog ref={dialog} className={kind === 'settings' ? 'settings-dialog' : 'project-dialog'} aria-labelledby={heading} aria-hidden={!present || undefined} inert={!present}
    onCancel={event => { event.preventDefault(); if (event.target === event.currentTarget && !locked) onClose(); }}>
    <header className="dialog-heading">
      <h2 id={heading}>{title}</h2>
      <button type="button" className="icon-button" disabled={locked} onClick={onClose} title={t("Close")} aria-label={t('Close ') + title}><CloseIcon /></button>
    </header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}
