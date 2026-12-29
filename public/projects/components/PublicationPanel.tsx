import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { ProjectDialog } from './ProjectDialog.tsx';
import { DialogPlace } from '../../today/components/ModalSheet.tsx';
import { usePublicationController } from '../usePublicationController.ts';
import { issueBody, issueTitle } from '../../../src/shared/publication.ts';

// Sends one ticket to GitHub as an Issue. Its full text is shown first, and nothing leaves before a yes.
export function PublicationPanel({ projectId, ticketId, disabled, onOpenChange, onChanged }: {
  projectId: string; ticketId: string; disabled: boolean; onOpenChange(open: boolean): void; onChanged(): void;
}) {
  const [open, setOpen] = useState(false), [confirmed, setConfirmed] = useState(false);
  const state = usePublicationController(projectId, ticketId, open, onChanged);
  const batch = state.state?.batch, buttonId = 'publication-' + ticketId;
  // A batch approved earlier that did not finish comes first, because its Issues may already exist.
  const shown = batch && (batch.items.some(item => item.content.ticketId === ticketId) || batch.approvedAt && batch.items.some(item => item.stage !== 'published')) ? batch : null;
  const open_ = shown?.items.some(item => item.stage !== 'published') ?? false;
  const numbers = new Map(shown?.items.filter(item => item.issueNumber !== null).map(item => [item.content.ticketId, item.issueNumber!]));
  const working = state.busy || !!state.state?.busy;
  const close = () => { setOpen(false); setConfirmed(false); onOpenChange(false); };
  return <>
    <button id={buttonId} type="button" className="secondary-button" disabled={disabled} onClick={() => { setOpen(true); onOpenChange(true); }}>{t("Send to GitHub")}</button>
    <DialogPlace>{open && <ProjectDialog title={t("Send to GitHub")} locked={state.busy} onClose={close} returnFocusId={buttonId}>
      {state.error ? <div role="alert" className="error">{t(state.error)}
        <button type="button" disabled={working} onClick={() => void state.preview()}>{t("Retry")}</button></div>
        : <p role="status" className="feedback">{t(state.state?.message ?? 'Preparing the text.')}</p>}
      {shown && <section aria-label={t("Publication preview")}>
        <h3>{shown.repository.fullName}</h3><p>{shown.repository.private ? t('Private repository') : t('Public repository - anyone can read these Issues')}</p>
        {shown.items.map(item => <section className="plan-milestone" key={item.content.ticketId}>
          <h4>{issueTitle(item.content, item.issueNumber)}</h4>
          {item.message && <p role="note">{t(item.message)}</p>}
          {item.issueNumber && <a href={'https://github.com/' + shown.repository.fullName + '/issues/' + item.issueNumber} target="_blank" rel="noreferrer">{t("Open Issue #")}{item.issueNumber}</a>}
          <pre className="publication-content">{issueBody(item.content, numbers)}</pre>
        </section>)}
        {open_ && <>
          <label className="plan-consent"><input type="checkbox" checked={confirmed} disabled={working}
            onChange={event => setConfirmed(event.target.checked)} />{t("Send this text to the repository shown.")}</label>
          <div className="actions">
            {shown.items.every(item => item.stage === 'pending' && item.issueNumber === null) && <button type="button" className="secondary-button" disabled={working}
              onClick={() => { void state.abandon()?.then(close); }}>{t("Do not send")}</button>}
            <button type="button" className="primary" disabled={!confirmed || working} onClick={() => { setConfirmed(false); void state.publish(confirmed); }}>{t(shown.approvedAt ? "Continue sending" : "Send to GitHub")}</button>
          </div>
        </>}
      </section>}
    </ProjectDialog>}</DialogPlace>
  </>;
}
