import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { chooseAiFolder, readAiFolder } from '../../../src/client/insights.ts';
import { askInAiFolder } from '../../../src/client/notes.ts';
import type { AiFolderStatus } from '../../../src/shared/ai-folder.ts';
import { AiAppChoice } from '../../workspace/AiAppChoice.tsx';
import { updateAiFolder } from '../../workspace/ai-texts.ts';

// The one AI button of Personal: updates the files in the AI folder and opens the owner's AI app
// there. What it writes about the month comes back into Analysis as text.
export function AskAi({ today, month, about }: { today: string; month: string; about: string }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AiFolderStatus | null>(null);
  const [error, setError] = useState('');
  async function read(work: () => Promise<AiFolderStatus>) {
    setError('');
    try { setStatus(await work()); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not read the AI folder settings.'); }
  }
  const request = t('Write the analysis of {0} to ai/{0}.md.', month) + (about ? ' ' + t('Start with {0}.', about) : '');
  return <div className="ask-ai">
    <button type="button" className="secondary-button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void read(readAiFolder); }}>{t("Ask AI")}</button>
    {open && status && <div className="ask-ai-body reveal">
      {status.folder ? <AiAppChoice disabled={false} label={app => t('Open {0}', app)}
        text={t('Read ASK.md in {0} and follow it.', status.folder) + ' ' + request} onOpen={async app => {
          await updateAiFolder(today);
          return await askInAiFolder(app, t('Read ASK.md in this folder and follow it.') + ' ' + request) ? 'filled' : 'no';
        }} />
        : <><p className="review-note">{t("Choose a folder first. FocusFlow writes your records there, and the AI app you open reads them.")}</p>
          {status.canChoose && <div className="care-actions"><button type="button" className="primary" onClick={() => void read(chooseAiFolder)}>{t("Choose a folder")}</button></div>}</>}
    </div>}
    {error && <p role="alert" className="error">{t(error)}</p>}
  </div>;
}
