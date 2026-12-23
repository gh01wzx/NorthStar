import { t } from '../../workspace/locale.ts';
import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Task } from '../../../src/shared/tasks.ts';
import type { TaskStep } from '../view-options.ts';
import { StarIcon } from './Icons.tsx';

// Today's focus: a star on every open task. A full focus takes no new stars.
export interface Star { on: boolean; full: boolean; toggle(task: Task): void }

interface DayCardProps {
  task: Task; className: string; busy: boolean;
  // How far it is today, as a ring.
  ring: ReactNode;
  star?: Star | undefined;
  // What finishing it earns, beside the ring.
  earns?: { text: string; title: string } | undefined;
  // Under the name: short marks, then a line or two.
  badges?: ReactNode; children?: ReactNode;
  // The project or step this belongs to.
  link?: TaskStep | undefined;
  // The one thing to do next, and the form it opens below.
  action: ReactNode; form?: ReactNode;
  // Shown after a click on the name, with the plan and what is used less often.
  details: ReactNode;
}

// "After I shower → open the book". Where it does not fit in one line, it breaks at the arrow.
export function WayIn({ text }: { text: string }) {
  const parts = text.split(' → ');
  return parts.map((part, index) => <Fragment key={index}><span className="way">{part}{index < parts.length - 1 && ' →'}</span>{' '}</Fragment>);
}

// One habit or task of Today, in a row of its own: how far it is on the left, the name in the middle,
// and what to do with it on the right.
export function DayCard({ task, className, busy, ring, star, earns, badges, children, link, action, form, details }: DayCardProps) {
  const [open, setOpen] = useState(false);
  const starLabel = star && (star.on ? t("Remove from today's focus") : star.full ? t('Focus already has three tasks') : t("Add to today's focus"));
  return <article className={'day-card ' + className} aria-label={task.title}>
    <div className="day-card-row">
      <div className="day-card-start">{ring}{earns && <span className="day-card-earns" title={earns.title}>{earns.text}</span>}</div>
      <div className="day-card-text">
        <button type="button" className="day-card-summary" aria-expanded={open} onClick={() => setOpen(!open)}>
          <strong className="task-title">{task.title}</strong>
          {badges}
          {children}
        </button>
        {link && <p className="day-card-link"><button type="button" className="task-project" onClick={link.open} title={t("Open in Projects")}>{link.name}</button>
          {link.amount && <span>{link.amount}</span>}</p>}
      </div>
      <div className="day-card-end">
        {star && <button type="button" className={`icon-button star ${star.on ? 'on' : ''}`} disabled={busy || !star.on && star.full} aria-pressed={star.on}
          aria-label={t("Focus on {0} today", task.title)} title={starLabel} onClick={() => star.toggle(task)}><StarIcon /></button>}
        {action}
      </div>
    </div>
    {form}
    <AnimatePresence initial={false}>
      {open && <motion.div key="details" className="day-card-details" initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1, transitionEnd: { height: 'auto' } }} exit={{ height: 0, opacity: 0 }}
        transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}>{details}</motion.div>}
    </AnimatePresence>
  </article>;
}
