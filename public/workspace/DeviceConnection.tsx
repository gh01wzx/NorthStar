import { disconnectedWindows, WindowsConnectionSettings, WindowsConnectionStatus, windowsStatusMessage, windowsWorkspace } from './WindowsConnection.tsx';
import { reportInterfaceReady } from '../../src/client/build.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { deviceSession, readDataRevision, windowsReplication } from '../../src/client/devices.ts';
import type { WindowsReplicationStatus } from '../../src/shared/devices.ts';
import { setWorkspaceSender } from '../../src/client/request.ts';
import { deviceRefresh, readDeviceStatus, recoverReceipts, remoteWorkspace, sendWorkspaceRequest, updateReplicaCalendar } from './device-connection.ts';
import { t } from './locale.ts';
import { enrolBrowser, renewBrowserSession } from './browser-enrolment.ts';
import { BrowserConnectionStatus } from './BrowserConnectionStatus.tsx';
import { OfflineBrowserConnection } from './OfflineBrowserConnection.tsx';
import { browserWorkspace } from './browser-workspace.ts';

setWorkspaceSender(sendWorkspaceRequest);

export function DeviceConnection({ children }: { children: ReactNode }) {
  return windowsWorkspace() ? <WindowsDeviceConnection>{children}</WindowsDeviceConnection>
    : browserWorkspace() ? <OfflineBrowserConnection>{children}</OfflineBrowserConnection>
      : <BrowserConnection>{children}</BrowserConnection>;
}

function WindowsDeviceConnection({ children }: { children: ReactNode }) {
  const linked = remoteWorkspace();
  const disconnected = disconnectedWindows();
  const savedCopy = document.documentElement.dataset.windowsCopy === 'true';
  const [status, setStatus] = useState<WindowsReplicationStatus>();
  useEffect(() => {
    if (!linked && !disconnected) return;
    if (disconnected) void reportInterfaceReady().catch(() => {});
    let active = true, polling = false;
    async function poll() {
      if (polling) return;
      polling = true;
      try {
        const next = await windowsReplication();
        if (active) {
          apply(next);
          // A usable workspace reports readiness after its initial data read.
          if (!next.ready) void reportInterfaceReady().catch(() => {});
        }
      } catch { /* Keep the last usable local state. */ }
      finally { polling = false; }
    }
    void poll();
    const visible = () => { if (!document.hidden) void poll(); };
    // While nobody uses the Mac, this PC asks it rarely. Coming back to the window asks at once.
    const focused = () => { void poll(); if (linked) void windowsReplication('sync').catch(() => {}); };
    const interval = setInterval(visible, 2000);
    window.addEventListener('focus', focused);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', focused);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [linked, disconnected]);
  function apply(next: WindowsReplicationStatus) {
    updateReplicaCalendar(next);
    setStatus(next);
  }
  const starting = linked && !status;
  const blocked = disconnected || linked && status && !status.ready;
  return <WindowsConnectionStatus.Provider value={{ linked: linked && !savedCopy, status, sync: async action => {
    const next = await windowsReplication(action);
    apply(next);
    return next;
  } }}>
    {starting ? null : blocked ? <main className="pairing-card glass">
      <h1>NorthStar</h1>
      <p role="status">{t(disconnected ? 'Disconnected from your Mac.' : windowsStatusMessage(status))}</p>
      <WindowsConnectionSettings />
    </main> : children}
  </WindowsConnectionStatus.Provider>;
}

function BrowserConnection({ children }: { children: ReactNode }) {
  const remote = remoteWorkspace();
  const browser = document.documentElement.dataset.browserAddress === 'true';
  const [paired, setPaired] = useState(!remote);
  const [loading, setLoading] = useState(remote);
  const [offline, setOffline] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const [receipt, setReceipt] = useState({ received: 0, unconfirmed: 0 });
  const [error, setError] = useState('');

  async function connect(force = false, invite = '') {
    if (!invite) setError('');
    try {
      let { paired } = await deviceSession();
      if (!paired && browser) paired = await renewBrowserSession();
      if (invite && !paired) {
        try {
          const agent = navigator.userAgent;
          const name = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : 'Browser';
          await enrolBrowser(name, invite);
          paired = (await deviceSession()).paired;
        } catch (failure) {
          paired = await renewBrowserSession();
          if (!paired) setError(failure instanceof Error ? failure.message : 'Could not pair this device.');
        }
      }
      if (!paired) { setPaired(false); setOffline(false); return false; }
      const status = await readDeviceStatus(force);
      if (status !== 'offline') setPaired(status === 'connected' || status === 'refresh');
      setOffline(status === 'offline');
      setRefresh(status === 'refresh');
      return status === 'connected';
    } catch {
      setOffline(true);
      return false;
    } finally { setLoading(false); }
  }
  useEffect(() => {
    if (remote) {
      let language = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
      try { language = localStorage.getItem('focusflow-device-language') || language; } catch { /* Use the system language. */ }
      document.documentElement.lang = language;
      void navigator.serviceWorker?.register('/device-worker.js').catch(() => {});
      const takeLink = () => {
        const invite = browser ? /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1] : undefined;
        if (invite) history.replaceState(null, '', location.pathname + location.search);
        return invite;
      };
      void connect(false, takeLink());
      if (browser) {
        function followLink() { const invite = takeLink(); if (invite) void connect(false, invite); }
        window.addEventListener('hashchange', followLink);
        return () => window.removeEventListener('hashchange', followLink);
      }
    }
    return undefined;
  }, [remote, browser]);
  useEffect(() => {
    if (remote) return;
    // A paired Windows PC or browser can save into this computer's data. Pages that show
    // points and habit amounts refresh only when told, so tell them when the data changes.
    let active = true, last: number | undefined;
    async function look() {
      if (document.hidden) return;
      try {
        const revision = await readDataRevision();
        if (!active || revision === null) return;
        if (last !== undefined && revision !== last) window.dispatchEvent(new Event(deviceRefresh));
        last = revision;
      } catch { /* The next look tries again. */ }
    }
    void look();
    const interval = setInterval(() => void look(), 3000);
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      active = false; clearInterval(interval);
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [remote]);
  useEffect(() => {
    if (!remote || !paired) return;
    let active = true, running = false, first = true, wasOffline = false;
    async function poll() {
      if (document.hidden || running) return;
      running = true;
      try {
        let status = await readDeviceStatus();
        if (status === 'unpaired' && browser && await renewBrowserSession()) status = await readDeviceStatus(true);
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
  }, [paired, remote, browser]);
  const check = () => {
    if (refresh) location.reload(); else void connect();
  };
  const retry = <button type="button" className="secondary-button" onClick={check}>{t('Retry')}</button>;
  if (remote && !paired) return <main className="pairing-card glass">
    <h1>NorthStar</h1>
    {loading ? <p role="status">{t('Connecting to the Mac.')}</p> : offline ? <>
      <p role="alert">{t('The Mac is unreachable. Check its connection and try again.')}</p>{retry}
    </> : <p role={error ? 'alert' : 'status'}>{t(error || 'Open a browser link from your Mac to connect this device.')}</p>}
  </main>;

  return <BrowserConnectionStatus.Provider value={remote ? { ...receipt, offline, refresh, check } : undefined}>
    {children}
  </BrowserConnectionStatus.Provider>;
}
