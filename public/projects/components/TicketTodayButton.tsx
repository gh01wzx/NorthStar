import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { putIntoToday } from '../../../src/client/notes.ts';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { isTicketBlocked } from '../../../src/shared/dependencies.ts';

const dayText = (day: string) => new Intl.DateTimeFormat(document.documentElement.lang, { month: 'short', day: 'numeric' }).format(new Date(day + 'T12:00:00'));

// Puts one ticket into Today, by hand. A ticket that is planned says when instead.
export function TicketTodayButton({ ticket, view, disabled, className = 'secondary-button', onApplied }: {
  ticket: ProjectTicket; view: ProjectView; disabled: boolean; className?: string; onApplied(view: ProjectView): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const planned = view.planned?.[ticket.id];
  if (planned) return <span className="ticket-planned">{t("In Personal for {0}", dayText(planned))}</span>;
  if (ticket.status === 'done' || ticket.status === 'review' || isTicketBlocked(ticket, view.tickets, view.dependencies)) return null;
  return <>
    <button type="button" className={className} disabled={disabled || busy} aria-label={t("Put {0} into Today", ticket.title)} onClick={async event => {
      event.stopPropagation();
      setBusy(true); setError('');
      try { onApplied(await putIntoToday(ticket.id)); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); } finally { setBusy(false); }
    }}>{t("Put into Today")}</button>
    {error && <p role="alert" className="error">{t(error)}</p>}
  </>;
}
