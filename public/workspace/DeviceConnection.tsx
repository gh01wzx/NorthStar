import { WindowsConnection, windowsWorkspace } from './WindowsConnection.tsx';
import { reportInterfaceReady } from '../../src/client/build.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { deviceSession, pairDevice } from '../../src/client/devices.ts';
import { setWorkspaceSender } from '../../src/client/request.ts';
import { readDeviceStatus, recoverReceipts, remoteWorkspace, sendWorkspaceRequest } from './device-connection.ts';
import { t } from './locale.ts';

setWorkspaceSender(sendWorkspaceRequest);

export function DeviceConnection({ children }: { children: ReactNode }) {
  const remote = remoteWorkspace(), windows = windowsWorkspace();
  const [paired, setPaired] = useState(!remote);
  const [loading, setLoading] = useState(remote);
  const [offline, setOffline] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const [receipt, setReceipt] = useState({ received: 0, unconfirmed: 0 });
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function connect() {
    setError('');
    try {
      if (!(await deviceSession()).paired) { setPaired(false); setOffline(false); return; }
      const status = await readDeviceStatus();
      setPaired(status === 'connected' || status === 'refresh');
      setOffline(status === 'offline');
      setRefresh(status === 'refresh');
    } catch (failure) {
      if (windows && failure instanceof Error) setError(failure.message);
      setOffline(true);
    } finally { setLoading(false); }
  }
  useEffect(() => {
    if (remote) {
      if (navigator.language.toLowerCase().startsWith('zh')) document.documentElement.lang = 'zh-CN';
      if (windows) void reportInterfaceReady().catch(() => {});
      else void navigator.serviceWorker?.register('/device-worker.js').catch(() => {});
      void connect();
    }
  }, [remote, windows]);
  useEffect(() => {
    if (!windows || !remote || paired || !offline) return;
    const interval = setInterval(() => { if (!document.hidden) void connect(); }, 5000);
    return () => clearInterval(interval);
  }, [windows, remote, paired, offline]);
  useEffect(() => {
    if (!paired) return;
    let active = true, running = false, first = true, wasOffline = false;
    async function poll() {
      if (document.hidden || running) return;
      running = true;
      try {
        const status = await readDeviceStatus();
        if (!active) return;
        if (status === 'unpaired') { setPaired(false); setOffline(false); return; }
        setOffline(status === 'offline');
        setRefresh(status === 'refresh');
        if (status === 'connected' && (first || wasOffline)) {
          first = false;
          const result = await recoverReceipts();
          if (active && (result.received || result.unconfirmed)) setReceipt(result);
        }
        wasOffline = status === 'offline';
      } finally { running = false; }
    }
    const lost = () => { wasOffline = true; setOffline(true); };
    void poll();
    const interval = setInterval(() => void poll(), 5000);
    window.addEventListener('online', poll);
    window.addEventListener('focus', poll);
    window.addEventListener('focusflow-connection-lost', lost);
    document.addEventListener('visibilitychange', poll);
    return () => {
      active = false; clearInterval(interval);
      window.removeEventListener('online', poll);
      window.removeEventListener('focus', poll);
      window.removeEventListener('focusflow-connection-lost', lost);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [paired]);
  const retry = <button type="button" className="secondary-button" onClick={() => {
    if (refresh) location.reload(); else void connect();
  }}>{t('Retry')}</button>;
  if (remote && windows && !paired) return <>
    <WindowsConnection linked />
    <main className="pairing-card glass">
      <h1>FocusFlow</h1>
      <p role="status">{t(loading ? 'Connecting to the Mac.' : offline ? error || 'The Mac is unreachable. Check its connection and try again.'
        : 'The Mac connection needs pairing again.')}</p>
      {!loading && retry}
    </main>
  </>;
  if (remote && !paired) return <main className="pairing-card glass">
    <h1>FocusFlow</h1>
    {loading ? <p role="status">{t('Connecting to the Mac.')}</p> : offline ? <>
      <p role="alert">{t('The Mac is unreachable. Check its connection and try again.')}</p>{retry}
    </> : <form className="step-form" onSubmit={async event => {
      event.preventDefault();
      setBusy(true); setError('');
      try { await pairDevice(name, code); setCode(''); await connect(); }
      catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not pair this device.'); }
      finally { setBusy(false); }
    }}>
      <p>{t('Pair this browser with FocusFlow on your Mac.')}</p>
      <label>{t('Device name')}<input maxLength={60} autoComplete="off" required value={name} onChange={event => setName(event.target.value)} /></label>
      <label>{t('Pairing code')}<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8}
        required value={code} onChange={event => setCode(event.target.value)} /></label>
      <button className="primary" disabled={busy}>{t('Pair device')}</button>
      {error && <p role="alert">{t(error)}</p>}
    </form>}
  </main>;

  return <>
    {windows && <WindowsConnection linked={remote} />}
    {(offline || refresh || receipt.received > 0 || receipt.unconfirmed > 0) && <aside className="device-message" role="status">
      {refresh ? <>{t('FocusFlow changed on the Mac. Refresh this page before saving.')}{retry}</> : offline
        ? t('The Mac is unreachable. This page may show older data. Keep your draft open.')
        : <>{receipt.received > 0 && <span>{t('The Mac confirmed {0} earlier save(s).', receipt.received)}</span>}
          {receipt.unconfirmed > 0 && <span>{t('The Mac could not confirm {0} earlier save(s). Check the current data before trying again.', receipt.unconfirmed)}</span>}
          <button type="button" className="secondary-button" onClick={() => setReceipt({ received: 0, unconfirmed: 0 })}>{t('Dismiss')}</button></>}
    </aside>}
    {children}
  </>;
}
