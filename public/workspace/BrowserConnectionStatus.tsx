import { createContext, useContext, useState } from 'react';
import { t } from './locale.ts';
import type { BrowserSyncState } from '../../src/shared/browser-workspace.ts';
import { exportBrowserWorkspace, settleBrowserChange } from './browser-workspace.ts';

type BrowserStatus = {
  offline: boolean;
  received: number;
  unconfirmed: number;
  refresh: boolean;
  check: () => void;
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
  if (!status) return null;
  const run = (work: () => Promise<unknown>) => { setError(''); void work().catch(error => setError(error.message)); };
  return <section className="settings-section">
    <h3>{t('Device sharing')}</h3>
    <p>{t(status.refresh ? 'FocusFlow changed on the Mac. Refresh this page before saving.' : status.pair ? 'Open a browser link from your Mac to reconnect this device.'
      : status.offline ? 'The Mac is unreachable.' : status.error ? status.error : 'Connected to your Mac.')}</p>
    {status.replica && <>
      <p>{t(status.prepared ? 'A working copy is saved on this device.' : 'Preparing this browser for offline use.')}</p>
      {status.replica.pending > 0 && <p>{t('{0} changes are saved on this device and awaiting the Mac.', status.replica.pending)}</p>}
      {status.replica.lastSync > 0 && <p>{t('Last confirmed sync {0}', new Date(status.replica.lastSync).toLocaleString(document.documentElement.lang))}</p>}
      <button type="button" className="secondary-button" onClick={() => run(exportBrowserWorkspace)}>{t('Save a recovery copy')}</button>
      <button type="button" className="secondary-button" onClick={() => run(() => exportBrowserWorkspace(true))}>{t('Export this working copy')}</button>
      {status.replica.held.map(item => <details key={item.id}>
        <summary>{t(item.reason)}</summary>
        <p>{t('Your change')}</p><pre className="analysis">{JSON.stringify(item.input, null, 2)}</pre>
        {item.current !== undefined && <><p>{t('Saved on the Mac')}</p><pre className="analysis">{JSON.stringify(item.current, null, 2)}</pre></>}
        <div className="actions">
          <button type="button" className="secondary-button" onClick={() => run(async () => { status.changed?.(await settleBrowserChange(item.id, false)); status.check(); })}>{t('Retry')}</button>
          <button type="button" className="secondary-button" onClick={() => setConfirm(item.id)}>{t('Use the Mac change')}</button>
          {confirm === item.id && <button type="button" className="danger-button" onClick={() => run(async () => {
            status.changed?.(await settleBrowserChange(item.id, true)); setConfirm(''); status.check();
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
