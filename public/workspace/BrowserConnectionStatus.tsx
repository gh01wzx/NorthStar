import { createContext, useContext, useState } from 'react';
import { momentText, t } from './locale.ts';
import { browserNotePath, type BrowserSyncState } from '../../src/shared/browser-workspace.ts';
import { exportBrowserWorkspace, restoreBrowserWorkspace, settleBrowserChange } from './browser-workspace.ts';

type BrowserStatus = {
  offline: boolean;
  received: number;
  unconfirmed: number;
  refresh: boolean;
  check: () => void;
  replace?: () => void;
  opening?: boolean;
  replica?: BrowserSyncState;
  prepared?: boolean;
  pair?: boolean;
  error?: string;
  changed?: (state: BrowserSyncState) => void;
};

export const BrowserConnectionStatus = createContext<BrowserStatus | undefined>(undefined);

export function BrowserDevices() {
  const status = useContext(BrowserConnectionStatus);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState('');
  const [switching, setSwitching] = useState(false);
  if (!status) return null;
  const run = (work: () => Promise<unknown>) => { setError(''); void work().catch(error => setError(error.message)); };
  return <section className="settings-section">
    <h3>{t('Device sharing')}</h3>
    <p>{t(status.refresh ? 'NorthStar changed on the Mac. Refresh this page before saving.' : status.pair ? 'Open a browser link from your Mac to reconnect this device.'
      : status.offline ? 'The Mac is unreachable.' : status.error ? status.error : status.opening ? 'Connecting to the Mac.' : 'Connected to your Mac.')}</p>
    {status.replica && <>
      {status.replica.ready && <p>{t(status.prepared ? 'A working copy is saved on this device.' : 'Preparing this browser for offline use.')}</p>}
      {status.replica.pending > 0 && <p>{t(status.replica.pending === 1 ? '{0} change is saved on this device and awaiting the Mac.' : '{0} changes are saved on this device and awaiting the Mac.', status.replica.pending)}</p>}
      {status.replica.lastSync > 0 && <p>{t('Last confirmed sync {0}', momentText(status.replica.lastSync))}</p>}
      <div className="actions">
        {!!status.replica.authority && <button type="button" className="secondary-button" onClick={() => run(exportBrowserWorkspace)}>{t('Save a recovery copy')}</button>}
        {status.replica.ready && <button type="button" className="secondary-button" onClick={() => run(() => exportBrowserWorkspace(true))}>{t('Export this working copy')}</button>}
      </div>
      {status.replica.archives?.map(archive => <details key={archive.id}>
        <summary>{t('Previous workspace from {0}', momentText(archive.savedAt))}</summary>
        <p>{t(archive.pending === 1 ? '{0} change is saved on this device and awaiting the Mac.' : '{0} changes are saved on this device and awaiting the Mac.', archive.pending)}</p>
        <div className="actions">
          <button type="button" className="secondary-button" onClick={() => run(() => exportBrowserWorkspace(false, archive.id))}>{t('Save a recovery copy')}</button>
          <button type="button" className="secondary-button" onClick={() => run(() => exportBrowserWorkspace(true, archive.id))}>{t('Export this working copy')}</button>
        </div>
      </details>)}
      <details>
        <summary>{t('Restore saved browser changes')}</summary>
        <input type="file" accept=".json,application/json" aria-label={t('Choose a browser recovery file')} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) run(async () => { status.changed?.(await restoreBrowserWorkspace(file)); status.check(); });
        }} />
      </details>
      {status.replace && (switching ? <>
        <p>{t('This browser will save the old workspace and its pending changes before using the new Mac data.')}</p>
        <div className="actions">
          <button type="button" className="secondary-button" onClick={() => setSwitching(false)}>{t('Cancel')}</button>
          <button type="button" className="primary" onClick={() => { status.replace?.(); setSwitching(false); }}>{t('Save a copy and use the new workspace')}</button>
        </div>
      </> : <button type="button" className="secondary-button" onClick={() => setSwitching(true)}>{t('Use the new Mac workspace')}</button>)}
      {status.replica.held.map(item => <details key={item.id}>
        <summary>{t(item.reason)}</summary>
        <p>{t('Your change')}</p><pre className="analysis">{browserNotePath(item.path) ? String((item.input as { text?: unknown })?.text ?? '') : JSON.stringify(item.input, null, 2)}</pre>
        {item.current !== undefined && <><p>{t('Saved on the Mac')}</p><pre className="analysis">{typeof item.current === 'string' ? item.current : JSON.stringify(item.current, null, 2)}</pre></>}
        <div className="actions">
          {browserNotePath(item.path) && typeof item.current === 'string'
            ? <button type="button" className="secondary-button" onClick={() => run(async () => {
              status.changed?.(await settleBrowserChange(item.id, 'local', String(item.current))); status.check();
            })}>{t("Use this device's note")}</button>
            : <button type="button" className="secondary-button" onClick={() => run(async () => { status.changed?.(await settleBrowserChange(item.id, 'retry')); status.check(); })}>{t('Retry')}</button>}
          <button type="button" className="secondary-button" onClick={() => setConfirm(item.id)}>{t('Use the Mac change')}</button>
          {confirm === item.id && <button type="button" className="danger-button" onClick={() => run(async () => {
            status.changed?.(await settleBrowserChange(item.id, 'mac')); setConfirm(''); status.check();
          })}>{t('Confirm discarding this pending change')}</button>}
        </div>
      </details>)}
    </>}
    {error && <p role="alert">{t(error)}</p>}
    {status.received > 0 && <p>{t('The Mac confirmed {0} earlier save(s).', status.received)}</p>}
    {status.unconfirmed > 0 && <p role="alert">{t('The Mac could not confirm {0} earlier save(s). Check the current data before trying again.', status.unconfirmed)}</p>}
    <button type="button" className="secondary-button" onClick={status.check}>{t('Retry')}</button>
  </section>;
}
