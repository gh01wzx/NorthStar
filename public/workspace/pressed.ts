// Marks the button that was pressed last. When what it started takes a while, the style sheet lets it
// show that it works. A key pressed on a button, or Enter in a form, counts as a click on it.
let pressed: Element | null = null;
function mark(event: Event): void {
  pressed?.removeAttribute('data-pressed');
  pressed = event.type === 'click' && event.target instanceof Element ? event.target.closest('button') : null;
  pressed?.setAttribute('data-pressed', '');
}
document.addEventListener('click', mark, true);
document.addEventListener('change', mark, true);
