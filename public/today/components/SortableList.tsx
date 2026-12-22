import { t } from '../../workspace/locale.ts';
import { useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent, ReactNode, Ref } from 'react';
import { AnimatePresence, Reorder, useDragControls, useIsPresent } from 'motion/react';
import { spring } from './Animated.tsx';

// A finger rests this long on a card before it lifts, so that swiping still scrolls the page.
const HOLD_MS = 320;
const HOLD_SLIP = 8;
// Moves with the keyboard are saved together, once they pause.
const PAUSE_MS = 600;
const OWN_PRESS = 'input, select, textarea, label';

interface Entry { id: string; className: string; content: ReactNode }

// Cards that are put in order by dragging them. A new order shows at once and is saved in the
// background; if saving fails, the cards go back to the order that is stored.
export function SortableList({ entries, onOrder }: { entries: Entry[]; onOrder(ids: string[]): Promise<boolean> }) {
  // The order on screen until the stored one follows, and the order that still has to be saved.
  const [order, setOrder] = useState<string[] | null>(null);
  const waiting = useRef<string[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lifted = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const send = useRef(onOrder);
  send.current = onOrder;
  const hint = useId();
  const places = new Map(order?.map((id, index) => [id, index]));
  const place = (entry: Entry) => places.get(entry.id) ?? places.size;
  const shown = order ? [...entries].sort((a, b) => place(a) - place(b)) : entries;

  async function save() {
    clearTimeout(timer.current);
    const wanted = waiting.current;
    if (!wanted) return;
    const saved = await send.current(wanted);
    if (waiting.current !== wanted) return;
    waiting.current = null;
    if (!saved) setOrder(null);
  }
  function reorder(ids: string[]) {
    setOrder(ids);
    waiting.current = ids;
    clearTimeout(timer.current);
    if (!lifted.current) timer.current = setTimeout(() => void save(), PAUSE_MS);
  }
  function lift(on: boolean) {
    lifted.current = on;
    if (!on) void save();
  }
  // What is stored counts again once it changed and nothing here waits to be saved.
  const stored = entries.map(entry => entry.id).join();
  useEffect(() => { if (!waiting.current) setOrder(null); }, [stored]);
  // Leaving the page does not lose an order that was about to be saved.
  useEffect(() => () => void save(), []);
  // A lifted card moves instead of the page. The browser asks for this listener when the touch begins.
  useEffect(() => {
    const element = list.current, hold = (event: TouchEvent) => { if (lifted.current && event.cancelable) event.preventDefault(); };
    element?.addEventListener('touchmove', hold, { passive: false });
    return () => element?.removeEventListener('touchmove', hold);
  }, []);

  return <>
    <p id={hint} className="sr-only">{t('Drag a card to change the order. With the keyboard, Space lifts a card, the arrow keys move it and Space puts it down.')}</p>
    <Reorder.Group ref={list} axis="y" values={shown.map(entry => entry.id)} onReorder={reorder} className="task-list sortable" aria-describedby={hint}>
      <AnimatePresence initial={false} mode="popLayout">
        {shown.map(entry => <SortableCard key={entry.id} id={entry.id} className={entry.className} onLift={lift}>{entry.content}</SortableCard>)}
      </AnimatePresence>
    </Reorder.Group>
  </>;
}

function SortableCard({ id, className, onLift, children, ref }: {
  id: string; className: string; onLift(on: boolean): void; children: ReactNode; ref?: Ref<HTMLLIElement>;
}) {
  const present = useIsPresent(), controls = useDragControls();
  const [up, setUp] = useState(false);
  function lift(on: boolean) { setUp(on); onLift(on); }
  function press(event: PointerEvent<HTMLLIElement>) {
    if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest(OWN_PRESS)) return;
    if (event.pointerType === 'mouse') { controls.start(event); return; }
    const start = event.nativeEvent;
    let held = false;
    const timer = setTimeout(() => { held = true; lift(true); controls.start(start); }, HOLD_MS);
    const slip = (move: globalThis.PointerEvent) => {
      if (!held && Math.hypot(move.clientX - start.clientX, move.clientY - start.clientY) > HOLD_SLIP) end();
    };
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', slip); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (held) lift(false);
    };
    window.addEventListener('pointermove', slip); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }
  return <Reorder.Item {...(ref ? { ref } : {})} value={id} className={className + (up ? ' lifted' : '')} layout="position"
    dragListener={false} dragControls={controls} onPointerDown={press} onContextMenu={event => { if (up) event.preventDefault(); }}
    onDragStart={() => lift(true)} onDragEnd={() => lift(false)}
    aria-hidden={present ? undefined : true} inert={!present}
    initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.18 } }}
    whileDrag={{ scale: 1.015 }} transition={spring}>{children}</Reorder.Item>;
}
