import { Children, Fragment, isValidElement, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { AnimatePresence, usePresence } from 'motion/react';

// Runs when a window that was just closed has finished fading out.
export function whenClosed(dialog: HTMLDialogElement, done: () => void): void {
  void Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)).then(done);
}

// Where a window opens. After it was closed it fades out here. One that opens meanwhile starts anew,
// also when it is the same one.
export function DialogPlace({ children }: { children: ReactNode }) {
  const child = Children.toArray(children)[0], key = isValidElement(child) ? child.key : null;
  const [opened, setOpened] = useState({ key, count: 0 });
  if (opened.key !== key) setOpened({ key, count: opened.count + 1 });
  return <AnimatePresence>{child && <Fragment key={opened.count}>{child}</Fragment>}</AnimatePresence>;
}
// Whether the window is open. A closed one leaves its place once it has faded out.
export function useDialogPlace(dialog: RefObject<HTMLDialogElement | null>): boolean {
  const [present, gone] = usePresence();
  useEffect(() => {
    if (present) return;
    // The same window may open again meanwhile, and names in a page are used once.
    for (const element of dialog.current!.querySelectorAll('[id]')) element.removeAttribute('id');
    whenClosed(dialog.current!, gone);
  }, [present]);
  return present;
}

// A window over Today. It stays while something is being saved. Its content stays until the window
// has faded out, and is gone after that.
export function ModalSheet({ open, busy, labelledBy, onClose, children }: {
  open: boolean; busy: boolean; labelledBy: string; onClose(): void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [filled, setFilled] = useState(open);
  // Its content starts anew each time.
  const [opened, setOpened] = useState({ open, count: 0 });
  if (opened.open !== open) setOpened({ open, count: opened.count + Number(open) });
  useEffect(() => {
    const element = dialog.current!;
    if (open) { setFilled(true); element.showModal(); return; }
    if (!element.open) return;
    element.close();
    let current = true;
    whenClosed(element, () => { if (current) setFilled(false); });
    return () => { current = false; };
  }, [open]);
  return <dialog ref={dialog} className="sheet" aria-labelledby={labelledBy} aria-hidden={!open || undefined} inert={!open}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>{(open || filled) && <Fragment key={opened.count}>{children}</Fragment>}</dialog>;
}
