import { t } from '../../workspace/locale.ts';
import { putIntoToday } from '../../../src/client/notes.ts';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import type { ProjectController } from '../useProject.ts';
import { dayText } from '../../today/review-text.ts';

// Puts one step into Today, by hand. A step that is planned says when instead; one that waits in Later can
// still be taken from there.
export function TicketTodayButton({ step, view, state }: { step: ProjectTicket; view: ProjectView; state: ProjectController }) {
  const planned = view.planned?.[step.id];
  return planned ? <span className="step-planned">{t("In Personal for {0}", dayText(planned))}</span>
    : <button type="button" className="secondary-button" disabled={state.busy} aria-label={t("Put {0} into Today", step.title)}
      title={view.later?.includes(step.id) ? t("It waits in Later") : undefined} onClick={() => void state.run(() => putIntoToday(step.id), 'In Today. Finishing it there finishes the step.')}>{t("Put into Today")}</button>;
}
