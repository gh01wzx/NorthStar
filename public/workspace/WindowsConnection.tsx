import { createContext, useContext, useEffect, useState } from 'react';
import { findMacs, finishWindowsLink, settleWindowsChange, showWindowsBackups, startWindowsLink, windowsLink } from '../../src/client/devices.ts';
import { browserNotePath } from '../../src/shared/browser-workspace.ts';
import type { WindowsReplicationStatus } from '../../src/shared/devices.ts';
import { ProjectDialog } from '../projects/components/ProjectDialog.tsx';
import { DialogPlace } from '../today/components/ModalSheet.tsx';
import { t } from './locale.ts';

export const windowsWorkspace = () => typeof document !== 'undefined' && document.documentElement.dataset.windowsClient === 'true';
export const disconnectedWindows = () => typeof document !== 'undefined' && document.documentElement.dataset.windowsDisconnected === 'true';
export const WindowsConnectionStatus = createContext<{
  linked: boolean;
  status: WindowsReplicationStatus | undefined;
  sync(action: 'sync' | 'use-mac' | 'use-windows'): Promise<WindowsReplicationStatus>;
}>({ linked: false, status: undefined, sync: async () => { throw new Error('Connect to Mac'); } });

export function windowsStatusMessage(status?: WindowsReplicationStatus): string {
  switch (status?.phase) {
    case 'connected': return 'Connected to your Mac.';
    case 'offline': return status.ready ? 'Mac offline. You can keep working on Windows.' : 'Waiting for the first copy from the Mac.';
    case 'pair': return 'The Mac connection needs pairing again.';
    case 'conflict': return 'Both versions are safe. Some changes need review.';
    case 'different': return 'The Mac workspace changed. Your Windows copy is still here.';
    case 'choose': return 'Windows has changes from an older NorthStar. Use Sync now to choose which copy to keep.';
    case 'update': return 'Update NorthStar on both computers.';
    case 'credentials': return 'Windows could not read the saved Mac connection.';
    case 'identity': return 'The Mac could not prove its saved identity. Verify the Mac before pairing again.';
    case 'error': return 'Sync paused. Your local copy was kept.';
    default: return status?.ready ? 'Connecting to the Mac.' : 'Waiting for the first copy from the Mac.';
  }
}

export function WindowsConnectionSettings() {
  const [open, setOpen] = useState(false);
  return <>
    <button id="workspace-settings" type="button" className="secondary-button" onClick={() => setOpen(true)}>{t('Settings')}</button>
    <DialogPlace>{open && <ProjectDialog kind="settings" title={t('Settings')} locked={false} returnFocusId="workspace-settings" onClose={() => setOpen(false)}>
      <div className="settings-pane"><WindowsConnection /></div>
    </ProjectDialog>}</DialogPlace>
  </>;
}

export function WindowsConnection() {
  const { linked, status, sync } = useContext(WindowsConnectionStatus);
  const savedCopy = document.documentElement.dataset.windowsCopy === 'true';
  const needsPairing = status?.phase === 'pair' || status?.phase === 'identity';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [host, setHost] = useState('');
  const [hosts, setHosts] = useState<string[]>([]);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [discarding, setDiscarding] = useState('');

  useEffect(() => { if (linked) void windowsLink().then(value => setHost(value.address), () => {}); }, [linked]);

  async function work(operation: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not pair this device.'); }
    finally { setBusy(false); }
  }
  async function select(value: string) {
    const ip = value.trim().replace(/^https:\/\//, '').replace(/:42871\/?$/, '');
    setCode((await startWindowsLink(ip)).code);
  }
  const connect = () => void work(async () => {
    const result = await findMacs();
    setHosts(result.addresses);
    if (result.addresses.length === 1) await select(result.addresses[0]!);
    if (result.addresses.length === 0) setError('No Mac found. Check Wi-Fi and open Connect a Windows PC on the Mac.');
  });
  function startPairing() { setPairing(true); connect(); }
  // The chosen device's copy replaces the other one. Each side backs up what it replaces.
  const choose = (action: 'use-mac' | 'use-windows') => void work(async () => {
    const next = await sync(action);
    if (next.phase !== 'connected' || next.pending) throw new Error(windowsStatusMessage(next));
    setChoosing(false);
    setMessage(action === 'use-mac' ? 'Synced. Windows now has the Mac data.' : 'Synced. The Mac now has the Windows data.');
  });
  return <section className="settings-section" data-saving={busy || undefined}>
      <h3>{t('Device sharing')}</h3>
      {!pairing ? <>
        <p>{t(linked ? windowsStatusMessage(status) : savedCopy ? 'Using the saved Windows copy.' : 'No Mac connected.')}</p>
        {host && <details>
          <summary>{t('Mac local network address')}</summary>
          <p><code>{host}</code></p>
        </details>}
        {linked && !!status?.lastSync && <p>{t('Last confirmed sync {0}', new Date(status.lastSync).toLocaleString(document.documentElement.lang))}</p>}
        {linked && status?.pending && <p>{t('Windows has changes waiting to sync.')}</p>}
        {linked && status?.held?.map(item => {
          const note = browserNotePath(item.path) && typeof item.current === 'string';
          const settle = (take: 'retry' | 'mac' | 'local') => void work(async () => {
            await settleWindowsChange({ id: item.id, take, ...(take === 'local' ? { previous: String(item.current) } : {}) });
            setDiscarding('');
            await sync('sync');
          });
          return <details key={item.id}>
            <summary>{t(item.reason)}</summary>
            <p>{t('Your change')}</p><pre className="analysis">{note ? String((item.input as { text?: unknown })?.text ?? '') : JSON.stringify(item.input, null, 2)}</pre>
            {item.current !== undefined && <><p>{t('Saved on the Mac')}</p><pre className="analysis">{typeof item.current === 'string' ? item.current : JSON.stringify(item.current, null, 2)}</pre></>}
            <div className="actions">
              {note ? <button type="button" disabled={busy} className="secondary-button" onClick={() => settle('local')}>{t('Use the Windows note')}</button>
                : <button type="button" disabled={busy} className="secondary-button" onClick={() => settle('retry')}>{t('Retry')}</button>}
              <button type="button" disabled={busy} className="secondary-button" onClick={() => setDiscarding(item.id)}>{t('Use the Mac change')}</button>
              {discarding === item.id && <button type="button" disabled={busy} className="danger-button" onClick={() => settle('mac')}>{t('Confirm discarding this pending change')}</button>}
            </div>
          </details>;
        })}
        <div className="actions">{linked ? <>
          {needsPairing && <button type="button" className="secondary-button" disabled={busy} onClick={startPairing}>{t('Connect to Mac')}</button>}
          {!needsPairing && <button type="button" className="primary" disabled={busy || choosing} onClick={() => {
            setChoosing(true); setError(''); setMessage('');
          }}>{t('Sync now')}</button>}
          {(status?.ready || status?.pending) && <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(async () => {
            await showWindowsBackups();
          })}>{t('Save a copy and show backups')}</button>}
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(async () => {
            await finishWindowsLink('disconnect'); location.reload();
          })}>{t('Disconnect')}</button>
        </> : <>
          <button type="button" className="primary" disabled={busy} onClick={startPairing}>{t('Connect to Mac')}</button>
          {(disconnectedWindows() || savedCopy) && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => void work(async () => { await finishWindowsLink('standalone'); })}>{t('Open the original Windows workspace')}</button>}
          {disconnectedWindows() && status?.ready && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => void work(async () => { await finishWindowsLink('open-copy'); location.reload(); })}>{t('Open saved copy')}</button>}
          {(disconnectedWindows() || savedCopy) && (status?.ready || status?.pending) && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => void work(async () => { await showWindowsBackups(); })}>{t('Save a copy and show backups')}</button>}
        </>}
        </div>
        {linked && choosing && <div role="group" aria-label={t('Which device has the latest data?')}>
          <p>{t('Which device has the latest data?')}</p>
          <p className="group-note">{t('Its data replaces the other copy. The replaced copy is backed up first.')}</p>
          <div className="actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setChoosing(false)}>{t('Cancel')}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => choose('use-mac')}>{t('The Mac')}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => choose('use-windows')}>{t('This Windows PC')}</button>
          </div>
        </div>}
      </> : code ? <>
        <p>{t('Check that the Mac shows the same number. On the Mac, click Allow, then confirm here.')}</p>
        <p className="device-match" aria-label={t('Pairing code')}>{code.slice(0, 4)} {code.slice(4)}</p>
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void work(async () => {
            await finishWindowsLink('confirm'); location.reload();
          })}>{t('Numbers match')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(async () => {
            await finishWindowsLink('cancel'); setCode(''); setHosts([]); setPairing(false);
          })}>{t('Cancel')}</button>
        </div>
      </> : <>
        <p>{t('On the Mac, go to Settings, Device sharing, and choose Connect a Windows PC. Connect both computers to the same Wi-Fi.')}</p>
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={connect}>{t('Find my Mac')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => { setPairing(false); setError(''); }}>{t('Cancel')}</button>
        </div>
        {hosts.length > 1 && <ul className="device-list">{hosts.map(host => <li key={host}>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(() => select(host))}>{host}</button>
        </li>)}</ul>}
        <details>
          <summary>{t('Enter the Mac address')}</summary>
          <form className="step-form" onSubmit={event => { event.preventDefault(); void work(() => select(address)); }}>
            <label>{t('Mac local network address')}<input autoComplete="off" value={address} disabled={busy} onChange={event => setAddress(event.target.value)} required /></label>
            <button type="submit" className="secondary-button" disabled={busy}>{t('Connect to Mac')}</button>
          </form>
        </details>
      </>}
      {busy && <p role="status">{t('Working on the connection.')}</p>}
      {message && <p role="status">{t(message)}</p>}
      {error && <p role="alert">{t(error)}</p>}
    </section>;
}
