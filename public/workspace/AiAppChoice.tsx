import { t } from './locale.ts';
import { useState } from 'react';
import { AI_APPS } from '../../src/shared/notes.ts';
import type { AiApp } from '../../src/shared/notes.ts';
import { copyText } from '../../src/client/notes.ts';
import type { Handed } from '../../src/client/notes.ts';

// Names of products stay as they are in every language.
const appName: Record<AiApp, string> = { claude: 'Claude', chatgpt: 'ChatGPT' };
const KEY = 'focusflow.aiApp';
// The paste shortcut of this computer.
const PASTE = /Macintosh/.test(navigator.userAgent) ? 'Cmd+V' : 'Ctrl+V';
function saved(): AiApp {
  try { return localStorage.getItem(KEY) === 'chatgpt' ? 'chatgpt' : 'claude'; } catch { return 'claude'; }
}

// Hands a note to one of the owner's AI apps. The app waits for the owner, who chooses the model and
// effort there. Where no app opens, the same text is copied instead.
export function AiAppChoice({ text, disabled, label, onOpen, children }: {
  // What to copy, and what the preview shows.
  text: string; disabled: boolean; label(app: string, id: AiApp): string;
  onOpen(app: AiApp): Promise<Handed>;
  // Further choices beside the app.
  children?: React.ReactNode;
}) {
  const [app, setApp] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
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
  async function open() {
    const name = appName[app], handed = await onOpen(app);
    if (handed === 'filled') return t('{0} is open with the note filled in. Choose the model and effort there, then press send.', name);
    if (handed === 'paste') return t('{0} is open and the note is copied. Paste it there ({1}), choose the model and effort, then press send.', name, PASTE);
    if (handed === 'copy') return t('The note is copied. Start a new conversation in {0} and paste it.', name);
    setPreview(true);
    return copy(t('{0} could not be opened on this computer.', name) + ' ');
  }
  return <div className="ai-app" data-saving={busy || undefined}>
    <div className="ai-app-choices">
      <div className="segments" role="group" aria-label={t("AI app")}>
        {AI_APPS.map(item => <button key={item} type="button" aria-pressed={app === item} disabled={busy} onClick={() => choose(item)}>{appName[item]}</button>)}
      </div>
      {children}
    </div>
    <div className="actions">
      <button type="button" className="secondary-button" aria-expanded={preview} onClick={() => setPreview(!preview)}>{t("What the note says")}</button>
      <button type="button" className="secondary-button" disabled={disabled || busy} onClick={() => void run(() => copy(''))}>{t("Copy the note")}</button>
      <button type="button" className="primary" disabled={disabled || busy} onClick={() => void run(open)}>{label(appName[app], app)}</button>
    </div>
    {message && <p role="status" className="review-note">{message}</p>}
    {error && <p role="alert" className="error">{t(error)}</p>}
    {preview && <pre className="note-preview">{text}</pre>}
  </div>;
}
