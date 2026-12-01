import { t } from './locale.ts';
import { useEffect, useState } from 'react';
import type { AiFolderStatus } from '../../src/shared/ai-folder.ts';
import { chooseAiFolder, clearAiFolder, hideAiTitles, openAiFolder, readAiFolder } from '../../src/client/insights.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { updateAiFolder } from './ai-texts.ts';

// Off until a folder is chosen. FocusFlow writes the files and never sends them.
export function AiFolderSettings() {
  const [status, setStatus] = useState<AiFolderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { void readAiFolder().then(setStatus, () => setError('Could not read the AI folder settings.')); }, []);
  async function run(work: () => Promise<AiFolderStatus>, done = '') {
    setBusy(true); setError(''); setMessage('');
    try { const value = await work(); setStatus(value); setMessage(done); return value; }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not finish this action.'); return null; }
    finally { setBusy(false); }
  }
  const update = () => run(() => updateAiFolder(localDay(new Date())), t('AI files updated.'));
  return <section className="settings-section" aria-labelledby="settings-ai-folder">
    <h3 id="settings-ai-folder">{t("Files for AI analysis")}</h3>
    <p className="group-note">{t("Writes your records, the monthly reports and fixed instructions to a folder that Claude Code, Codex, the ChatGPT app or DeepSeek Harness can read. FocusFlow itself sends nothing; the AI you open there sends what it reads to its own provider.")}</p>
    {status?.folder && <p className="care-path">{status.folder}</p>}
    {status && <label className="toggle-row"><input type="checkbox" checked={status.hideTitles} disabled={busy}
      onChange={event => { const hide = event.target.checked; void run(() => hideAiTitles(hide)).then(value => { if (value?.folder) void update(); }); }} />{t("Hide titles, notes and goals; use codes such as A01")}</label>}
    <div className="actions">
      {status?.folder && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(clearAiFolder, t('Stopped. The files stay where they are.'))}>{t("Stop writing")}</button>}
      {status?.folder && status.canReveal && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(openAiFolder)}>{t("Open the folder")}</button>}
      {status?.canChoose && <button type="button" className="secondary-button" disabled={busy}
        onClick={() => void run(chooseAiFolder).then(value => { if (value?.folder && !value.written) void update(); })}>{t(status.folder ? "Change folder" : "Choose a folder")}</button>}
      {status?.folder && <button type="button" className="primary" disabled={busy} onClick={() => void update()}>{t("Update now")}</button>}
    </div>
    {status?.folder && <p className="group-note">{t("Updated once a day while FocusFlow is open. In a cloud folder, the files sync too.")}</p>}
    {message && <p role="status" className="care-message">{message}</p>}
    {error && <p role="alert">{t(error)}</p>}
  </section>;
}
