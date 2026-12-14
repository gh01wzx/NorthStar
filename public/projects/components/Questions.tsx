import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';

interface Question {
  key: string; title: string; hint?: string;
  // A body may lead back to another question by its key, as a summary at the end does.
  body: React.ReactNode | ((go: (key: string) => void) => React.ReactNode);
  // Without it the owner cannot go on.
  ready?: boolean;
  // Nothing was written: the button says that it may stay so.
  blank?: boolean;
  // Buttons at the top right of the card.
  tools?: React.ReactNode;
}
// Lines to write in, without boxes to tick and the scale.
const LINES = 'input:not([type=checkbox], [type=radio], [type=range]), textarea';

// One question on the screen at a time. Forward and back sit at the bottom right, always.
export function Questions({ label, items, finish, busy, error, closeLabel, onFinish, onMove, onClose }: {
  label: string; items: Question[]; finish: string; busy: boolean; error?: string; closeLabel?: string;
  onFinish(): void; onMove?(): void; onClose?(): void;
}) {
  const [at, setAt] = useState(0);
  const index = Math.min(at, items.length - 1), item = items[index]!, last = index === items.length - 1;
  const moved = useRef(false);
  const go = (next: number) => { onMove?.(); moved.current = true; setAt(next); };
  return <section className="questions glass" aria-label={label}>
    <header className="card-top">
      <p className="now-heading">{label}{items.length > 1 && <span>{t('{0} of {1}', index + 1, items.length)}</span>}</p>
      <div className="card-tools">{item.tools}</div>
    </header>
    {items.length > 1 && <div className="stage-dots" aria-hidden="true">{items.map((other, place) => <i key={other.key} data-done={place <= index} />)}</div>}
    <form onKeyDown={event => {
      // Enter in a line goes to the next line, and only from the last one to the button.
      if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
      event.preventDefault();
      const fields = [...event.currentTarget.querySelectorAll<HTMLElement>('.question-body :is(' + LINES + '), .actions .primary')];
      fields[fields.indexOf(event.target) + 1]?.focus();
    }} onSubmit={event => {
      event.preventDefault();
      if (busy || item.ready === false) return;
      if (last) onFinish(); else go(index + 1);
    }}>
      {/* The next question is there at once: nobody waits for the last one to leave. */}
      <motion.div key={item.key} initial={moved.current ? { opacity: 0, x: 10 } : false} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.14 }}>
        <Body><h2>{item.title}</h2>{item.hint && <p className="review-note">{item.hint}</p>}
          {typeof item.body === 'function' ? item.body(key => { const place = items.findIndex(other => other.key === key); if (place >= 0) go(place); }) : item.body}</Body>
      </motion.div>
      {error && <p role="alert" className="error">{t(error)}</p>}
      <div className="actions">
        {onClose && (!closeLabel || !index) && <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{closeLabel ?? t('Not now')}</button>}
        {index > 0 && <button type="button" className="secondary-button" disabled={busy} onClick={() => go(index - 1)}>{t('Previous')}</button>}
        <button className="primary" disabled={busy || item.ready === false}>{last ? finish : t(item.blank && item.ready !== false ? 'Skip' : 'Next')}</button>
      </div>
    </form>
  </section>;
}
// The first empty line of a new question takes the cursor, so the hands can stay on the keyboard.
function Body({ children }: { children: React.ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const lines = [...body.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(':is(' + LINES + ')') ?? []];
    (lines.find(line => !line.value) ?? lines[0])?.focus({ preventScroll: true });
  }, []);
  return <div className="question-body" ref={body}>{children}</div>;
}

// One of a few answers.
export function Pick<Value extends string>({ label, value, options, disabled = false, onChange }: {
  label: string; value: Value | null; options: readonly (readonly [Value, string])[]; disabled?: boolean; onChange(value: Value): void;
}) {
  return <div className="chip-row" role="group" aria-label={label}>{options.map(([key, text]) =>
    <button key={key} type="button" className={'chip ' + (value === key ? 'selected' : '')} aria-pressed={value === key} disabled={disabled} onClick={() => onChange(key)}>{text}</button>)}</div>;
}
