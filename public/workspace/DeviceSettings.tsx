import { useEffect, useState } from 'react';
import { chooseLatestCopy, deviceSettings, macWindowsPair, makeBrowserLink, refreshBrowserAddress, revokeDevice, shareBrowserProfile } from '../../src/client/devices.ts';
import type { DeviceSettings as State, WindowsPairStatus } from '../../src/shared/devices.ts';
import { copyText } from '../../src/client/notes.ts';
import { t } from './locale.ts';

export function DeviceSettings() {
  const [state, setState] = useState<State>();
  const [address, setAddress] = useState('');
  const [invitation, setInvitation] = useState<{ link: string; expiresAt: number }>();
  const [copied, setCopied] = useState<'' | 'Copied.' | 'Could not copy it.'>('');
  const [windows, setWindows] = useState<WindowsPairStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [choosing, setChoosing] = useState(false);

  function read(value: State) {
    setState(value);
    setAddress(current => value.networks.some(network => network.address === current) ? current
      : value.networks.some(network => network.address === value.address) ? value.address
        : value.networks.length === 1 ? value.networks[0]!.address : '');
  }

  useEffect(() => {
    void deviceSettings().then(read, () => setError('Could not read device sharing settings.'));
    void macWindowsPair('status').then(setWindows, () => {});
  }, []);
  useEffect(() => {
    if (!invitation) return;
    const id = setTimeout(() => setInvitation(undefined), Math.max(0, invitation.expiresAt - Date.now()));
    const interval = setInterval(() => {
      void deviceSettings().then(value => { read(value); if (!value.browserLinkPending) setInvitation(undefined); }, () => {});
    }, 3000);
    return () => { clearTimeout(id); clearInterval(interval); };
  }, [invitation]);

  useEffect(() => {
    if (!windows?.open) return;
    const timer = setInterval(() => { void macWindowsPair('status').then(setWindows, () => {}); }, 800);
    return () => clearInterval(timer);
  }, [windows?.open]);

  useEffect(() => {
    if (windows?.paired) void deviceSettings().then(read, () => {});
  }, [windows?.paired]);

  // Keep showing which Windows PCs are connected while the owner chooses.
  useEffect(() => {
    if (!choosing) return;
    void deviceSettings().then(read, () => {});
    const timer = setInterval(() => { void deviceSettings().then(read, () => {}); }, 3000);
    return () => clearInterval(timer);
  }, [choosing]);

  async function run(operation: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save device sharing settings.'); }
    finally { setBusy(false); }
  }

  const windowsPCs = state?.devices.filter(device => device.kind === 'windows') ?? [];
  // The chosen device's copy replaces the other one. Each side backs up what it replaces.
  const choose = (source: string) => void run(async () => {
    const { synced } = await chooseLatestCopy(source);
    setChoosing(false);
    read(await deviceSettings());
    setMessage(source !== 'mac' ? t('Synced. This Mac now has the data from {0}.', synced.join(', '))
      : synced.length ? t('Synced. {0} now has the Mac data.', synced.join(', ')) : 'No Windows PC is connected. The Mac data stays as it is.');
  });

  return <section className="settings-section" data-saving={busy || undefined}>
    <h3>{t('Device sharing')}</h3>
    <p className="group-note">{t('Connect your devices to the same Wi-Fi or local network as this Mac.')}</p>
    {state && <>
      <h3>{t('iPhone and iPad')}</h3>
      <div className="actions">
        <button type="button" className="primary" disabled={busy || !state.enabled && !address} onClick={() => void run(async () => {
          setCopied(''); setInvitation(await makeBrowserLink(address)); read(await deviceSettings());
        })}>{t('Connect an iPhone or iPad')}</button>
      </div>
      {invitation && <>
        <p>{t('Open this link in Safari. It works once and expires in five minutes.')}</p>
        <p><code className="device-address">{invitation.link}</code></p>
        <div className="actions">
          {/* The desktop window refuses page permissions, so the app copies it, as other copy buttons do. */}
          <button type="button" className="secondary-button" disabled={busy} onClick={() => {
            setCopied('');
            void copyText(invitation.link).catch(() => false)
              .then(done => done || navigator.clipboard.writeText(invitation.link).then(() => true, () => false))
              .then(done => setCopied(done ? 'Copied.' : 'Could not copy it.'));
          }}>{t('Copy link')}</button>
          {copied && <span role="status">{t(copied)}</span>}
        </div>
      </>}
      {invitation && state.browserNeedsTrust && <section className="settings-section">
        <p>{t('AirDrop this certificate from your own Mac. Install the profile in Settings, then turn on trust in General, About, Certificate Trust Settings. Then open the invitation in Safari.')}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
          await shareBrowserProfile();
        })}>{t('Share certificate with AirDrop')}</button>
      </section>}
      <h3>{t('Windows')}</h3>
      <div className="actions">
        <button type="button" className="primary" disabled={busy || (!state.enabled && !address)} onClick={() => void run(async () => {
          setWindows(await macWindowsPair('open', { address })); read(await deviceSettings());
        })}>{t('Connect a Windows PC')}</button>
        {windows?.open && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
          setWindows(await macWindowsPair('cancel', {}));
        })}>{t(windows.paired ? 'Done' : 'Cancel')}</button>}
      </div>
      {windows?.open && <section aria-live="polite">
        {windows.paired ? <p role="status">{t('Windows is connected.')}</p> : windows.code ? <>
          <p>{t('Pairing request from {0}', windows.name)}</p>
          <p className="device-match">{windows.code.slice(0, 4)} {windows.code.slice(4)}</p>
          {windows.approved ? <p>{t('Finish confirming on Windows.')}</p>
            : <><p>{t('Check that Windows shows this number before allowing access.')}</p>
              <button type="button" className="primary" disabled={busy} onClick={() => void run(async () =>
                setWindows(await macWindowsPair('allow', {})))}>{t('Allow')}</button></>}
        </> : <>
          <p>{t('On Windows, open Settings, Device sharing, then Connect to Mac.')}</p>
          <p>{t('Mac local network address')} <code>{state.address}</code></p>
        </>}
      </section>}
      {state.enabled && windowsPCs.length > 0 && <div className="actions">
        <button type="button" className="secondary-button" disabled={busy || choosing} onClick={() => {
          setChoosing(true); setError(''); setMessage('');
        }}>{t('Sync now')}</button>
      </div>}
      {choosing && <div role="group" aria-label={t('Which device has the latest data?')}>
        <p>{t('Which device has the latest data?')}</p>
        <p className="group-note">{t('Its data replaces the other copy. The replaced copy is backed up first.')}</p>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setChoosing(false)}>{t('Cancel')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => choose('mac')}>{t('This Mac')}</button>
          {windowsPCs.map(device => <button key={device.id} type="button" className="secondary-button" disabled={busy || !device.online}
            onClick={() => choose(device.id)}>{device.online ? device.name : t('{0} (not connected)', device.name)}</button>)}
        </div>
        {busy && <p role="status">{t('Waiting for Windows. If this Mac was idle, this can take up to 5 minutes.')}</p>}
      </div>}
      <details open={!state.enabled && state.networks.length > 1 && !address || undefined}>
        <summary>{t('Network settings')}</summary>
        {!!state.browserOrigin && <p><code className="device-address">{state.browserOrigin}</code></p>}
        <form className="step-form" onSubmit={event => {
        event.preventDefault();
        void run(async () => { read(await deviceSettings({ address, enabled: true })); setInvitation(undefined); });
      }}>
        {state.networks.length > 1 && <label>{t('Mac local network address')}<select required value={address} disabled={busy} onChange={event => setAddress(event.target.value)}>
          <option value="">{t('Choose an address')}</option>
          {state.networks.map(network => <option key={network.name + network.address} value={network.address}>{network.address} ({network.name})</option>)}
        </select></label>}
        {!state.networks.length && <p>{t('Connect this Mac to Wi-Fi, then check for local addresses again.')}</p>}
        <div className="actions">
          <button className="primary" disabled={busy || !address || state.enabled && state.address === address}>{t('Enable sharing')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => read(await refreshBrowserAddress()))}>{t('Check network again')}</button>
          {state.configured && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
            read(await deviceSettings({ enabled: false })); setInvitation(undefined);
          })}>{t('Pause sharing')}</button>}
        </div>
        </form>
        {state.browserError && <p role="alert">{t(state.browserError)}</p>}
      </details>
      {state.configured && <>
        <h3>{t('Paired devices')}</h3>
        {state.devices.length === 0 ? <p>{t('No devices paired.')}</p> : <ul className="device-list">
          {state.devices.map(device => <li key={device.id}><span>{device.name === 'Browser' ? t('Browser') : device.name}</span>
            <button type="button" className="secondary-button" disabled={busy} onClick={() =>
              void run(async () => read(await revokeDevice(device.id)))}>{t('Remove access')}</button>
          </li>)}
        </ul>}
      </>}
    </>}
    {message && <p role="status">{t(message)}</p>}
    {(error || state?.error) && <p role="alert">{t(error || state!.error)}</p>}
  </section>;
}
