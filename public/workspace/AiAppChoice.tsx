import { t } from './locale.ts';
import { useState } from 'react';
import { AI_APPS } from '../../src/shared/notes.ts';
import type { AiApp } from '../../src/shared/notes.ts';
import { copyText } from '../../src/client/notes.ts';

// Names of products stay as they are in every language.
const appName: Record<AiApp, string> = { claude: 'Claude', chatgpt: 'ChatGPT' };
const KEY = 'focusflow.aiApp';
function saved(): AiApp {
  try { return localStorage.getItem(KEY) === 'chatgpt' ? 'chatgpt' : 'claude'; } catch { return 'claude'; }
}

// Hands a note to one of the owner's AI apps. The app opens with the note filled in and waits for the
// owner, who chooses the model and effort there. Where no app opens, the same text is copied instead.
export function AiAppChoice({ text, disabled, label, onOpen, children }: {
  // What to copy, and what the preview shows.
  text: string; disabled: boolean; label(app: string): string;
  // Returns whether the app opened, or throws an error to show.
  onOpen(app: AiApp): Promise<boolean>;
  children?: React.ReactNode;
}) {
  const [app, setApp] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  function choose(next: AiApp) {
    setApp(next); setMessage(''); setError('');
    try { localStorage.setItem(KEY, next); } catch { /* It still works for now. */ }
  }
  async function run(work: () => Promise<string>) {
    setBusy(true); setMessage(''); setError('');
    try { setMessage(await work()); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not finish this action.'); } finally { setBusy(false); }
  }
  const copied = async () => await copyText(text).catch(() => false) || navigator.clipboard.writeText(text).then(() => true, () => false);
  const copy = async (before: string) => before + (await copied() ? t('The note is copied. Paste it into any AI app.') : t('Select the note below and copy it.'));
  return <div className="ai-app">
    <div className="segments" role="group" aria-label={t("AI app")}>
      {AI_APPS.map(item => <button key={item} type="button" aria-pressed={app === item} disabled={busy} onClick={() => choose(item)}>{appName[item]}</button>)}
    </div>
    <div className="care-actions">
      <button type="button" className="primary" disabled={disabled || busy} onClick={() => void run(async () => await onOpen(app)
        ? t('{0} is open with the note filled in. Choose the model and effort there, then press send.', appName[app])
        : copy(t('{0} could not be opened on this computer.', appName[app]) + ' '))}>{label(appName[app])}</button>
      <button type="button" className="secondary-button" disabled={disabled || busy} onClick={() => void run(() => copy(''))}>{t("Copy the note")}</button>
      {children}
    </div>
    {message && <p role="status" className="review-note">{message}</p>}
    {error && <p role="alert" className="error">{t(error)}</p>}
    <details className="note-preview"><summary>{t("What the note says")}</summary><pre>{text}</pre></details>
  </div>;
}
