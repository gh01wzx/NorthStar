import { t } from '../../workspace/locale.ts';
import type { ProjectTicket } from '../../../src/shared/projects.ts';

// Where a ticket lives on GitHub, and how it gets done.
export function CodingNotice({ ticket }: { ticket: ProjectTicket }) {
  const linked = ticket.coding?.repository, issue = ticket.coding?.issueNumber;
  if (!linked || !issue) return null;
  return <div className="coding-notice">
    <a href={'https://github.com/' + linked.fullName + '/issues/' + issue} target="_blank" rel="noreferrer">{linked.fullName} #{issue}</a>
    <p>{t("A pull request that closes this Issue moves the ticket to Review. It is done when that pull request merges.")}</p>
  </div>;
}
