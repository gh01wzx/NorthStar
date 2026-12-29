import { flushSync } from 'react-dom';
import { still } from './motion.ts';

// How long the page before may stay for one that has nothing to show yet, in milliseconds.
const PATIENCE = 200;
let turn: ViewTransition | null = null;

// Shows another page. The one on screen stays until the next has read what it shows, then one fades
// into the other.
export function turnPage(show: () => void): void {
  if (still() || !('startViewTransition' in document)) { show(); return; }
  const current = document.startViewTransition(() => { flushSync(show); return filled(); });
  turn = current;
  // Without a transition, as in a hidden window or when the next page is already asked for, the page
  // changes all the same.
  current.ready.catch(() => {});
  void current.finished.finally(() => { if (turn === current) turn = null; });
}

function filled(): Promise<void> {
  return new Promise(resolve => {
    const look = () => { if (!document.querySelector('.loading')) done(); };
    const watch = new MutationObserver(look), timer = setTimeout(done, PATIENCE);
    function done() { watch.disconnect(); clearTimeout(timer); resolve(); }
    watch.observe(document.body, { childList: true, subtree: true });
    look();
  });
}

// While pages turn, the browser gives a click to the page as a whole and to nothing on it. So a press
// ends the turning at once, and its click goes to what is there then.
let missed: ViewTransition | null = null;
document.addEventListener('pointerdown', () => { missed = turn; turn?.skipTransition(); }, true);
document.addEventListener('click', event => {
  const ended = missed;
  missed = null;
  if (!ended || event.target !== document.documentElement) return;
  void ended.finished.then(() => {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!(target instanceof Element)) return;
    target.closest<HTMLElement>('button, a, input, select, textarea')?.focus({ preventScroll: true });
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: event.detail, clientX: event.clientX, clientY: event.clientY }));
  });
}, true);
