import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

// A window over Today. It stays while something is being saved, and holds nothing while closed.
export function ModalSheet({ open, busy, labelledBy, onClose, children }: {
  open: boolean; busy: boolean; labelledBy: string; onClose(): void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  return <dialog ref={dialog} className="sheet" aria-labelledby={labelledBy}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>{open && children}</dialog>;
}
