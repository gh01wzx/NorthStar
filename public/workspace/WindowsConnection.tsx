import { createContext, useContext, useEffect, useState } from 'react';
import { findMacs, finishWindowsLink, startWindowsLink, windowsLink } from '../../src/client/devices.ts';
import { ProjectDialog } from '../projects/components/ProjectDialog.tsx';
import { t } from './locale.ts';

export const windowsWorkspace = () => typeof document !== 'undefined' && document.documentElement.dataset.windowsClient === 'true';
export const disconnectedWindows = () => typeof document !== 'undefined' && document.documentElement.dataset.windowsDisconnected === 'true';
export const WindowsConnectionStatus = createContext({
  linked: false, offline: false, refresh: false, needsPairing: false, received: 0, unconfirmed: 0,
  sync: async () => false,
});

export function WindowsConnectionSettings() {
  const [open, setOpen] = useState(false);
  return <>
    <button id="workspace-settings" type="button" className="secondary-button" onClick={() => setOpen(true)}>{t('Settings')}</button>
    {open && <ProjectDialog kind="settings" title={t('Settings')} locked={false} returnFocusId="workspace-settings" onClose={() => setOpen(false)}>
      <div className="settings-pane"><WindowsConnection /></div>
    </ProjectDialog>}
  </>;
}

export function WindowsConnection() {
  const { linked, offline, refresh, needsPairing, received, unconfirmed, sync } = useContext(WindowsConnectionStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [host, setHost] = useState('');
  const [hosts, setHosts] = useState<string[]>([]);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(false);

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
  return <section className="settings-section">
      <h3>{t('Device sharing')}</h3>
      {!pairing ? <>
        {host && <p>{t('Mac local network address')} <code>{host}</code></p>}
        {linked && <p role="status">{t(refresh ? 'FocusFlow changed on the Mac. Refresh this page before saving.'
          : needsPairing ? 'The Mac connection needs pairing again.'
          : offline ? 'The Mac is unreachable. Check its connection and try again.' : 'Changes sync automatically with your Mac.')}</p>}
        {linked && received > 0 && <p>{t('The Mac confirmed {0} earlier save(s).', received)}</p>}
        {linked && unconfirmed > 0 && <p>{t('The Mac could not confirm {0} earlier save(s). Check the current data before trying again.', unconfirmed)}</p>}
        <div className="actions">{linked ? <>
          {needsPairing ? <button type="button" className="primary" disabled={busy} onClick={startPairing}>{t('Connect to Mac')}</button>
            : <button type="button" className="primary" disabled={busy} onClick={() => void work(async () => {
              if (await sync()) setMessage('Synced with your Mac.');
            })}>{t('Sync now')}</button>}
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(async () => {
            await finishWindowsLink('disconnect'); location.reload();
          })}>{t('Disconnect')}</button>
        </> : <button type="button" className="primary" disabled={busy} onClick={startPairing}>{t('Connect to Mac')}</button>}
        </div>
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
