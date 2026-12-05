import { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { deviceSettings, macWindowsPair, makePairingCode, revokeDevice, saveDeviceCertificate } from '../../src/client/devices.ts';
import type { CertificateTarget, DeviceSettings as State, WindowsPairStatus } from '../../src/shared/devices.ts';
import { remoteWorkspace } from './device-connection.ts';
import { t } from './locale.ts';

export function useDeviceSettings() {
  const [available, setAvailable] = useState(false);
  useEffect(() => { if (!remoteWorkspace()) void deviceSettings().then(value => setAvailable(value.available), () => {}); }, []);
  return available;
}

function AddressCode({ address }: { address: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const image = canvas.current;
    const drawing = image?.getContext('2d');
    if (!image || !drawing) return;
    const qr = qrcode(0, 'M');
    qr.addData(address);
    qr.make();
    const modules = qr.getModuleCount(), scale = 5, border = 4;
    image.width = image.height = (modules + 2 * border) * scale;
    drawing.fillStyle = '#fff';
    drawing.fillRect(0, 0, image.width, image.height);
    drawing.fillStyle = '#000';
    for (let row = 0; row < modules; row++) {
      for (let column = 0; column < modules; column++) {
        if (qr.isDark(row, column)) drawing.fillRect((column + border) * scale, (row + border) * scale, scale, scale);
      }
    }
  }, [address]);
  return <canvas ref={canvas} className="device-qr" role="img" aria-label={t('Scan to open the FocusFlow address')} />;
}

export function DeviceSettings() {
  const [state, setState] = useState<State>();
  const [address, setAddress] = useState('');
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number }>();
  const [windows, setWindows] = useState<WindowsPairStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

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
    if (!pairing) return;
    const id = setTimeout(() => setPairing(undefined), Math.max(0, pairing.expiresAt - Date.now()));
    const interval = setInterval(() => { void deviceSettings().then(read, () => {}); }, 3000);
    return () => { clearTimeout(id); clearInterval(interval); };
  }, [pairing]);

  useEffect(() => {
    if (!windows?.open) return;
    const timer = setInterval(() => { void macWindowsPair('status').then(setWindows, () => {}); }, 800);
    return () => clearInterval(timer);
  }, [windows?.open]);

  useEffect(() => {
    if (windows?.paired) void deviceSettings().then(read, () => {});
  }, [windows?.paired]);

  async function run(operation: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save device sharing settings.'); }
    finally { setBusy(false); }
  }

  const save = (target: CertificateTarget) => void run(async () => {
    if ((await saveDeviceCertificate(target)).saved) setMessage('Certificate file saved.');
  });

  return <section className="settings-section">
    <h3>{t('Device sharing')}</h3>
    <p className="group-note">{t('Connect your devices to the same Wi-Fi or local network as this Mac.')}</p>
    {state && <>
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
          <p>{t('Open FocusFlow on Windows and choose Connect to Mac, then Find my Mac.')}</p>
          <p>{t('Mac local network address')} <code>{state.address}</code></p>
        </>}
      </section>}
      <form className="step-form" onSubmit={event => {
        event.preventDefault();
        void run(async () => { read(await deviceSettings({ address, enabled: true })); setPairing(undefined); });
      }}>
        {state.networks.length > 1 && <label>{t('Mac local network address')}<select required value={address} disabled={busy} onChange={event => setAddress(event.target.value)}>
          <option value="">{t('Choose an address')}</option>
          {state.networks.map(network => <option key={network.name + network.address} value={network.address}>{network.address} ({network.name})</option>)}
        </select></label>}
        {!state.networks.length && <p>{t('Connect this Mac to Wi-Fi, then check for local addresses again.')}</p>}
        <div className="actions">
          <button className="primary" disabled={busy || !address || state.enabled && state.address === address}>{t('Enable sharing')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => read(await deviceSettings()))}>{t('Check network again')}</button>
          {state.configured && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
            read(await deviceSettings({ enabled: false })); setPairing(undefined);
          })}>{t('Stop sharing and remove devices')}</button>}
        </div>
      </form>
      {state.enabled && <>
        <details>
          <summary>{t('Browser setup and address')}</summary>
          <p>{t('Install the certificate on each device the first time.')}</p>
          <div className="actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => save('apple')}>{t('Save iPhone and iPad profile')}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => save('windows')}>{t('Save Windows certificate')}</button>
          </div>
          <details><summary>{t('Certificate fingerprint')}</summary><code className="device-address">{state.fingerprint}</code></details>
          <p>{t('Open this address on your other device: {0}', state.origin)}</p>
          <AddressCode address={state.origin} />
          <div className="actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
              await navigator.clipboard.writeText(state.origin); setMessage('Address copied.');
            })}>{t('Copy address')}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() =>
              void run(async () => setPairing(await makePairingCode()))}>{t('Make a pairing code')}</button>
          </div>
          {pairing && <p role="status">{t('Pairing code: {0}. It works once and expires in five minutes.', pairing.code)}</p>}
        </details>
        <h3>{t('Paired devices')}</h3>
        {state.devices.length === 0 ? <p>{t('No devices paired.')}</p> : <ul className="device-list">
          {state.devices.map(device => <li key={device.id}><span>{device.name}</span>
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
