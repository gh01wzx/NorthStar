import { disconnectedWindows, WindowsConnectionSettings, WindowsConnectionStatus, windowsWorkspace } from './WindowsConnection.tsx';
import { reportInterfaceReady } from '../../src/client/build.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { deviceSession, pairBrowser } from '../../src/client/devices.ts';
import { setWorkspaceSender } from '../../src/client/request.ts';
import { readDeviceStatus, recoverReceipts, remoteWorkspace, sendWorkspaceRequest } from './device-connection.ts';
import { t } from './locale.ts';

setWorkspaceSender(sendWorkspaceRequest);

export function DeviceConnection({ children }: { children: ReactNode }) {
  const remote = remoteWorkspace(), windows = windowsWorkspace();
  const disconnected = disconnectedWindows();
  const browser = document.documentElement.dataset.browserAddress === 'true';
  const [paired, setPaired] = useState(!remote);
  const [loading, setLoading] = useState(remote || disconnected);
  const [offline, setOffline] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const [receipt, setReceipt] = useState({ received: 0, unconfirmed: 0 });
  const [error, setError] = useState('');

  async function connect(force = false, invite = '') {
    if (!invite) setError('');
    try {
      let { paired } = await deviceSession();
      if (invite && !paired) {
        try {
          const agent = navigator.userAgent;
          const name = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : 'Browser';
          await pairBrowser(name, invite);
          paired = (await deviceSession()).paired;
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not pair this device.'); }
      }
      if (!paired) { setPaired(false); setOffline(false); return false; }
      const status = await readDeviceStatus(force);
      if (status !== 'offline') setPaired(status === 'connected' || status === 'refresh');
      setOffline(status === 'offline');
      setRefresh(status === 'refresh');
      return status === 'connected';
    } catch (failure) {
      if (windows && failure instanceof Error) setError(failure.message);
      setOffline(true);
      return false;
    } finally { setLoading(false); }
  }
  useEffect(() => {
    if (remote || disconnected) {
      let language = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
      try { language = localStorage.getItem('focusflow-device-language') || language; } catch { /* Use the system language. */ }
      document.documentElement.lang = language;
      if (windows) void reportInterfaceReady().catch(() => {});
      else void navigator.serviceWorker?.register('/device-worker.js').catch(() => {});
      const takeLink = () => {
        const invite = browser ? /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1] : undefined;
        if (invite) history.replaceState(null, '', location.pathname + location.search);
        return invite;
      };
      if (remote) void connect(false, takeLink());
      else setLoading(false);
      if (browser) {
        function followLink() { const invite = takeLink(); if (invite) void connect(false, invite); }
        window.addEventListener('hashchange', followLink);
        return () => window.removeEventListener('hashchange', followLink);
      }
    }
    return undefined;
  }, [remote, windows, disconnected, browser]);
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
  if (windows) return <WindowsConnectionStatus.Provider value={{
    linked: remote, offline, refresh, needsPairing: remote && !loading && !offline && !paired,
    ...receipt, sync: async () => {
      if (refresh) { location.reload(); return false; }
      return connect(true);
    },
  }}>
    {disconnected || remote && !paired ? <main className="pairing-card glass">
      <h1>FocusFlow</h1>
      <p role="status">{t(disconnected ? 'Disconnected from your Mac.' : loading ? 'Connecting to the Mac.'
        : offline ? error || 'The Mac is unreachable. Check its connection and try again.' : 'The Mac connection needs pairing again.')}</p>
      <WindowsConnectionSettings />
    </main> : children}
  </WindowsConnectionStatus.Provider>;
  if (remote && !paired) return <main className="pairing-card glass">
    <h1>FocusFlow</h1>
    {loading ? <p role="status">{t('Connecting to the Mac.')}</p> : offline ? <>
      <p role="alert">{t('The Mac is unreachable. Check its connection and try again.')}</p>{retry}
    </> : <p role={error ? 'alert' : 'status'}>{t(error || 'Open a browser link from your Mac to connect this device.')}</p>}
  </main>;

  return <>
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
