// Keeps the keyboard in its place. What was pressed is switched off while something is saved, or goes
// away with its card, its form or its page, and the browser then forgets where the keyboard was. It goes
// back to the same control, to what opened the form, to the next thing on the page, or to the title of a
// new page. After a press with a mouse or a finger nothing moves.
const CONTROLS = 'button, input, select, textarea, a[href], summary, [tabindex="0"]';
// How long a second press still means what is gone, in milliseconds.
const SECOND_PRESS = 400;

interface Place {
  element: HTMLElement;
  // What had the keyboard before a form or a window took it.
  opener: Place | null;
  // When it was pressed: the controls before it, the nearest first, and the title of the page.
  before: HTMLElement[]; title: string;
}
let place: Place | null = null;
let keyboard = false;
// How the keyboard gets to the next control. Without one, the page moved it.
let by: 'tab' | 'pointer' | 'here' | null = null;
// A field that let go of the keyboard on its own, as after Enter in its last line. It stays so.
let released: EventTarget | null = null;
// Since the key went down, the keyboard was moved; and when it was moved to something else.
let moved = false, elsewhere = -SECOND_PRESS;

const heading = () => document.querySelector<HTMLElement>('main h1');
const pageTitle = () => heading()?.textContent ?? '';
const formOf = (element: Element) => element.closest('form, dialog');
const nameOf = (element: Element) => element.getAttribute('aria-label') ?? element.textContent;
const usable = (element: HTMLElement) => element.isConnected && !element.matches(':disabled') && !element.closest('[inert]') && element.checkVisibility();

function controls(within: Element): HTMLElement[] {
  return [...within.querySelectorAll<HTMLElement>(CONTROLS)].filter(control => control.tabIndex >= 0);
}
function pressed(): void {
  if (!place?.element.isConnected) return;
  const all = controls(place.element.closest('dialog, main') ?? document.body);
  place.before = all.slice(0, Math.max(0, all.indexOf(place.element))).reverse();
  place.title = pageTitle();
}

// The first thing after what is left before the lost place. A row with several controls is taken as a
// whole, so that a further press does nothing to it.
function nextTo({ before }: Place): HTMLElement | null {
  const near = before.find(usable), within = near?.closest('dialog, main');
  if (!near || !within) return null;
  const after = controls(within).filter(usable), next = after[after.indexOf(near) + 1];
  if (!next) return near;
  const row = next.closest<HTMLElement>('li');
  return row && !row.contains(near) && controls(row).length > 1 ? row : next;
}
// The control itself, or the one that is drawn in its place.
function again({ element }: Place, within: string): HTMLElement | undefined {
  return usable(element) ? element : [...document.querySelectorAll<HTMLElement>(within + ' button')].find(button => usable(button) && nameOf(button) === nameOf(element));
}
function find(lost: Place): HTMLElement | null {
  const { element, opener, title } = lost;
  if (usable(element)) return element;
  // Another page draws its side bar anew, and a star moves its card to another list.
  const within = element.closest('.sidebar') ? '.sidebar' : element.hasAttribute('aria-pressed') ? 'main' : '';
  const same = within && again(lost, within);
  if (same) return same;
  if (title !== pageTitle()) return heading();
  const form = formOf(element);
  if (form instanceof HTMLElement && usable(form)) return nextTo(lost) ?? controls(form).find(usable) ?? null;
  return (opener ? again(opener, 'main') ?? nextTo(opener) : nextTo(lost)) ?? heading();
}

function settle(): void {
  const now = document.activeElement;
  if (!keyboard || !place || now instanceof HTMLElement && now !== document.body && usable(now)) return;
  // What is being saved or read decides what is there afterwards.
  if (document.querySelector('[data-saving], main .loading')) return;
  if (released === place.element && usable(place.element)) { place = null; return; }
  const target = find(place);
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
    target.tabIndex = -1;
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
  }
  moved = true;
  const other = target !== place.element;
  by = 'here';
  target.focus();
  by = null;
  if (other) elsewhere = performance.now();
}

document.addEventListener('focusin', event => {
  const element = event.target;
  released = null;
  if (by !== 'here') elsewhere = -SECOND_PRESS;
  if (!(element instanceof HTMLElement) || element === place?.element) return;
  const inside = !!place && !!formOf(element) && formOf(element) === formOf(place.element);
  place = { element, before: [], title: pageTitle(), opener: !place ? null : inside ? place.opener : by ? null : { ...place, opener: null } };
});
document.addEventListener('focusout', event => { released = event.target instanceof HTMLElement && usable(event.target) ? event.target : null; });
document.addEventListener('pointerdown', () => { keyboard = false; by = 'pointer'; }, true);
document.addEventListener('keydown', event => {
  const press = event.key === 'Enter' || event.key === ' ';
  if (press && (event.repeat ? moved : performance.now() - elsewhere < SECOND_PRESS)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  keyboard = true;
  if (!event.repeat) { moved = false; elsewhere = -SECOND_PRESS; }
  by = event.key === 'Tab' ? 'tab' : null;
  if (press || event.key === 'Escape') pressed();
}, true);
document.addEventListener('click', () => { by = null; pressed(); }, true);

let timer: ReturnType<typeof setTimeout> | undefined;
new MutationObserver(() => { timer ??= setTimeout(() => { timer = undefined; settle(); }, 50); })
  .observe(document.documentElement, { subtree: true, childList: true, attributeFilter: ['disabled', 'inert', 'open', 'data-saving'] });
