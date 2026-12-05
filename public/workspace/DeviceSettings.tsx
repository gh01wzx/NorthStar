import { useEffect, useState } from 'react';
import { deviceSettings, makePairingCode, revokeDevice } from '../../src/client/devices.ts';
import type { DeviceSettings as State } from '../../src/shared/devices.ts';
import { remoteWorkspace } from './device-connection.ts';
import { t } from './locale.ts';

export function useDeviceSettings() {
  const [available, setAvailable] = useState(false);
  useEffect(() => { if (!remoteWorkspace()) void deviceSettings().then(value => setAvailable(value.available), () => {}); }, []);
  return available;
}

export function DeviceSettings() {
  const [state, setState] = useState<State>();
  const [origin, setOrigin] = useState('');
  const [login, setLogin] = useState('');
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void deviceSettings().then(value => { setState(value); setOrigin(value.origin); setLogin(value.login); },
      () => setError('Could not read device sharing settings.'));
  }, []);
  useEffect(() => {
    if (!pairing) return;
    const id = setTimeout(() => setPairing(undefined), Math.max(0, pairing.expiresAt - Date.now()));
    const refresh = () => { void deviceSettings().then(setState, () => {}); };
    const interval = setInterval(refresh, 3000);
    return () => { clearTimeout(id); clearInterval(interval); };
  }, [pairing]);
  async function run(operation: () => Promise<void>) {
    setBusy(true); setError('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save device sharing settings.'); }
    finally { setBusy(false); }
  }
  return <section className="settings-section">
    <h3>{t('Device sharing')}</h3>
    <p className="group-note">{t('Use Tailscale Serve on this Mac, then pair your iPhone, iPad or Windows browser.')}</p>
    {state && <>
      <p>{t('Forward private HTTPS to this port: {0}', state.port)}</p>
      <code>tailscale serve --bg {state.port}</code>
      <form className="step-form" onSubmit={event => {
        event.preventDefault();
        void run(async () => { setState(await deviceSettings({ origin, login, enabled: true })); setPairing(undefined); });
      }}>
        <label>{t('Private HTTPS address')}<input type="url" required value={origin} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          disabled={busy} onChange={event => setOrigin(event.target.value)} /></label>
        <label>{t('Tailscale account login')}<input required value={login} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          disabled={busy} onChange={event => setLogin(event.target.value)} /></label>
        <div className="actions">
          <button className="primary" disabled={busy}>{t(state.enabled ? 'Save settings' : 'Enable sharing')}</button>
          {state.enabled && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
            setState(await deviceSettings({ enabled: false })); setPairing(undefined);
          })}>{t('Stop sharing and remove devices')}</button>}
        </div>
      </form>
      {state.enabled && <>
        <p>{t('Open this address on your other device: {0}', state.origin)}</p>
        <div className="actions"><button type="button" className="secondary-button" disabled={busy} onClick={() =>
          void run(async () => setPairing(await makePairingCode()))}>{t('Make a pairing code')}</button></div>
        {pairing && <p role="status">{t('Pairing code: {0}. It works once and expires in five minutes.', pairing.code)}</p>}
        <h3>{t('Paired devices')}</h3>
        {state.devices.length === 0 ? <p>{t('No devices paired.')}</p> : <ul className="device-list">
          {state.devices.map(device => <li key={device.id}><span>{device.name}</span>
            <button type="button" className="secondary-button" disabled={busy} onClick={() =>
              void run(async () => setState(await revokeDevice(device.id)))}>{t('Remove access')}</button>
          </li>)}
        </ul>}
      </>}
    </>}
    {(error || state?.error) && <p role="alert">{t(error || state!.error)}</p>}
  </section>;
}
