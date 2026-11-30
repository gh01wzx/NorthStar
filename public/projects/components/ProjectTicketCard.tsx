import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { TICKET_STATUSES, TICKET_STATUS_LABELS, ticketLabel } from '../../../src/shared/projects.ts';
import type { GitHubRepository } from '../../../src/shared/github.ts';
import type { ProjectTicket, ProjectView, TicketStatus } from '../../../src/shared/projects.ts';
import { isTicketBlocked, unfinishedPrerequisites } from '../../../src/shared/dependencies.ts';
import { CodingNotice } from './CodingNotice.tsx';
import { Prerequisites } from './Prerequisites.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { TicketBlockerNotice, TicketBlockerEditor } from './TicketBlockers.tsx';
import { LinkedWorkPanel } from './LinkedWorkPanel.tsx';
import { PublicationPanel } from './PublicationPanel.tsx';
import { SplitPanel } from './SplitPanel.tsx';
import { TicketTodayButton } from './TicketTodayButton.tsx';
import { WorkPanel } from './WorkPanel.tsx';

export function ProjectTicketCard({ ticket, repository, context, view, editingPrerequisites, onEditingChange, onPrerequisites, onBlocker, onVisit, open, busy, error, message, onStatus, onEdit, onOpen, onClose, onChanged, onToday, onSplit, editor }: {
  repository: GitHubRepository | null;
  context?: string | undefined;
  view: ProjectView; editingPrerequisites: boolean; onEditingChange(editing: boolean): void;
  onPrerequisites(id: string, ids: string[]): Promise<boolean>; onVisit(ticket: ProjectTicket): void;
  onBlocker(id: string, reason: string): Promise<boolean>;
  ticket: ProjectTicket; open: boolean; busy: boolean; error: string; message: string;
  onStatus(id: string, status: TicketStatus): Promise<boolean>;
  onEdit(): void; onOpen(): void; onClose(): void; editor?: ReactNode;
  onChanged(): void; onToday(view: ProjectView): void; onSplit(view: ProjectView): void;
}) {
  const blockers = unfinishedPrerequisites(ticket.id, view.tickets, view.dependencies);
  const [blockEditing, setBlockEditing] = useState(false);
  const [syncLocked, setSyncLocked] = useState(false);
  // A window opened from this one: splitting, or sending to GitHub.
  const [inner, setInner] = useState<'split' | 'send' | null>(null);
  const coding = ticket.executionMode === 'codex', published = !!ticket.coding?.issueNumber;
  const open_ = ticket.status === 'backlog' || ticket.status === 'in_progress';
  const locked = busy || editingPrerequisites || syncLocked;
  return <li className="manual-ticket">
    <button type="button" id={'ticket-' + ticket.id} className="ticket-card" disabled={busy} aria-haspopup="dialog"
      aria-label={t('Open ticket ') + ticket.title} onClick={onOpen}>
      <span className="ticket-card-heading">
        <span className="ticket-title">{ticketLabel(ticket)}</span>
        <span className="status-pill" data-status={ticket.status}>{t(TICKET_STATUS_LABELS[ticket.status])}</span>
      </span>
      {context && <span className="ticket-milestone">{context}</span>}
      {ticket.description && <span className="ticket-excerpt">{ticket.description}</span>}
      {coding && <span className="ticket-card-hint">{published ? t('Code, on GitHub') : t('Code')}</span>}
    </button>
    <TicketTodayButton ticket={ticket} view={view} disabled={busy} className="text-button ticket-today" onApplied={onToday} />
    <TicketBlockerNotice ticket={ticket} view={view} busy={busy} onVisit={onVisit} />
    {open && <ProjectDialog title={ticket.title} returnFocusId={'ticket-' + ticket.id} locked={locked || !!editor || inner !== null} onClose={onClose}>
      <p className="feedback" role="status" aria-live="polite">{t(message)}</p>
      {editor || <>
        <div className="ticket-detail-heading">
          <span className="status-pill" data-status={ticket.status}>{t(TICKET_STATUS_LABELS[ticket.status])}</span>
          <button className="secondary-button" disabled={locked || published} onClick={onEdit}
            aria-label={t('Edit ticket ') + ticket.title}>{t("Edit ticket")}</button>
        </div>
        {error && <p className="error" role="alert">{t(error)}</p>}
        {ticket.description && <p className="project-description">{ticket.description}</p>}
        {ticket.acceptanceCriteria && <><h3>{t("Acceptance criteria")}</h3><p className="project-description">{ticket.acceptanceCriteria}</p></>}
        <CodingNotice ticket={ticket} />
        {open_ && <div className="ticket-actions">
          <TicketTodayButton ticket={ticket} view={view} disabled={locked} onApplied={onToday} />
          {!published && <SplitPanel view={view} ticket={ticket} milestoneId="" disabled={locked} onOpenChange={value => setInner(value ? 'split' : null)} onApplied={onSplit} />}
          {coding && (!published && repository || inner === 'send') && <PublicationPanel projectId={ticket.projectId} ticketId={ticket.id} disabled={locked}
            onOpenChange={value => setInner(value ? 'send' : null)} onChanged={onChanged} />}
        </div>}
        {coding && open_ && !isTicketBlocked(ticket, view.tickets, view.dependencies)
          && <WorkPanel view={view} ticket={ticket} repository={repository} disabled={locked} onChanged={onChanged} />}
        <h3>{t("Change status")}</h3>
        <div className="ticket-status-buttons" role="group" aria-label={t('Change status for ') + ticket.title}>
          {TICKET_STATUSES.map(status => <button type="button" key={status} data-status={status}
            aria-pressed={ticket.status === status} disabled={locked || ticket.status === status || (status === 'in_progress' && (blockers.length > 0 || !!ticket.blockReason))}
            onClick={() => void onStatus(ticket.id, status)}>{t(TICKET_STATUS_LABELS[status])}</button>)}
        </div>
        {published && <LinkedWorkPanel ticketId={ticket.id} disabled={busy || editingPrerequisites} onLock={setSyncLocked} onChanged={onChanged} />}
        <TicketBlockerEditor ticket={ticket} busy={busy || syncLocked} locked={editingPrerequisites && !blockEditing} editing={blockEditing}
          onEditingChange={editing => { setBlockEditing(editing); onEditingChange(editing); }} onSave={onBlocker} />
        <Prerequisites ticket={ticket} view={view} busy={busy || blockEditing || syncLocked || published}
          onEditingChange={onEditingChange} onSave={onPrerequisites} onVisit={onVisit} />
      </>}
    </ProjectDialog>}
  </li>;
}
