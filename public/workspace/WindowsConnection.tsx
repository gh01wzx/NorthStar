import { useState } from 'react';
import { findMacs, windowsLink } from '../../src/client/devices.ts';
import { ProjectDialog } from '../projects/components/ProjectDialog.tsx';
import { t } from './locale.ts';

export const windowsWorkspace = () => typeof document !== 'undefined' && document.documentElement.dataset.windowsClient === 'true';

export function WindowsConnection({ linked }: { linked: boolean }) {
  const [open, setOpen] = useState(false);
  return <aside className="device-message">
    {linked && <span>{t('Mac workspace')}</span>}
    <button id="windows-connection" type="button" className="secondary-button" onClick={() => setOpen(true)}>
      {t(linked ? 'Manage Mac connection' : 'Connect to Mac')}
    </button>
    {open && <ConnectionDialog linked={linked} onClose={() => setOpen(false)} />}
  </aside>;
}

function ConnectionDialog({ linked, onClose }: { linked: boolean; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hosts, setHosts] = useState<string[]>([]);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [pairing, setPairing] = useState(!linked);

  async function work(operation: () => Promise<void>) {
    setBusy(true); setError('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not pair this device.'); }
    finally { setBusy(false); }
  }
  async function select(value: string) {
    const ip = value.trim().replace(/^https:\/\//, '').replace(/:42871\/?$/, '');
    setCode((await windowsLink('start', { address: ip })).code);
  }
  const connect = () => void work(async () => {
    const result = await findMacs();
    setHosts(result.addresses);
    if (result.addresses.length === 1) await select(result.addresses[0]!);
    if (result.addresses.length === 0) setError('No Mac found. Check Wi-Fi and open Connect a Windows PC on the Mac.');
  });
  return <ProjectDialog kind="settings" title={t(linked ? 'Manage Mac connection' : 'Connect to Mac')}
    locked={busy} returnFocusId="windows-connection" onClose={onClose}>
    <section className="settings-section">
      {!pairing ? <>
        <p>{t('This window uses the data on your Mac.')}</p>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setPairing(true)}>{t('Pair again')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(async () => {
            await windowsLink('disconnect'); location.reload();
          })}>{t('Return to this PC’s data')}</button>
        </div>
      </> : code ? <>
        <p>{t('Check that the Mac shows the same number. On the Mac, click Allow, then confirm here.')}</p>
        <p className="device-match" aria-label={t('Pairing code')}>{code.slice(0, 4)} {code.slice(4)}</p>
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void work(async () => {
            await windowsLink('confirm'); location.reload();
          })}>{t('Numbers match')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void work(async () => {
            await windowsLink('cancel'); setCode(''); setHosts([]);
          })}>{t('Cancel')}</button>
        </div>
      </> : <>
        <p>{t('On the Mac, go to Settings, Device sharing, and choose Connect a Windows PC. Connect both computers to the same Wi-Fi.')}</p>
        <button type="button" className="primary" disabled={busy} onClick={connect}>{t('Find my Mac')}</button>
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
      {error && <p role="alert">{t(error)}</p>}
    </section>
  </ProjectDialog>;
}
