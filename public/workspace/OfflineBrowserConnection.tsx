import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BrowserSyncState } from '../../src/shared/browser-workspace.ts';
import { deviceSession } from '../../src/client/devices.ts';
import { BrowserConnectionStatus, BrowserDevices } from './BrowserConnectionStatus.tsx';
import { browserSaved, BrowserLocalFailure, BrowserSyncFailure, readBrowserWorkspace, syncBrowserWorkspace } from './browser-workspace.ts';
import { updateReplicaCalendar } from './device-connection.ts';
import { enrolBrowser, renewBrowserSession } from './browser-enrolment.ts';
import { translate } from '../../src/shared/translate.ts';

export function OfflineBrowserConnection({ children }: { children: ReactNode }) {
  const [state, setState] = useState<BrowserSyncState>();
  const [status, setStatus] = useState<'opening' | 'wireless' | 'online' | 'pair' | 'blocked'>('opening');
  const [error, setError] = useState('');
  const [different, setDifferent] = useState(false);
  const [prepared, setPrepared] = useState(!!navigator.serviceWorker?.controller);
  const active = useRef(false), polling = useRef(false);
  function display(next: BrowserSyncState) {
    if (!active.current) return;
    updateReplicaCalendar({ timeZone: next.timeZone, ready: next.ready, revision: next.revision ?? 0 });
    setState(previous => previous?.authority === next.authority && previous.lastSync > next.lastSync ? { ...next, lastSync: previous.lastSync } : next);
  }
  async function poll(replace = false) {
    if (polling.current) return;
    polling.current = true;
    try {
      const invite = /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
      let { paired } = await deviceSession();
      if (!paired) paired = await renewBrowserSession();
      if (invite && !paired) {
        const agent = navigator.userAgent;
        const name = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 ? 'iPad' : 'Browser';
        await enrolBrowser(name, invite);
        paired = (await deviceSession()).paired;
      }
      if (invite && paired) history.replaceState(null, '', location.pathname + location.search);
      if (!active.current) return;
      if (!paired) { setStatus('pair'); return; }
      const updated = await syncBrowserWorkspace(replace);
      display(updated);
      if (active.current) { setStatus('online'); setDifferent(false); setError(''); }
    } catch (failure) {
      if (!active.current) return;
      setDifferent(failure instanceof BrowserSyncFailure && failure.status === 412);
      const blocked = failure instanceof BrowserLocalFailure || failure instanceof BrowserSyncFailure && failure.status !== 401;
      setStatus(blocked ? 'blocked' : failure instanceof BrowserSyncFailure ? 'pair' : 'wireless');
      if (blocked || location.hash.startsWith('#pair=')) setError(failure instanceof Error ? failure.message : 'Could not pair this device.');
    } finally { polling.current = false; }
  }
  useEffect(() => {
    active.current = true;
    let language = navigator.language.startsWith('zh') ? 'zh-CN' : 'en';
    try { language = localStorage.getItem('focusflow-device-language') || language; } catch { /* Use the system language. */ }
    document.documentElement.lang = language;
    const ready = () => setPrepared(!!navigator.serviceWorker?.controller);
    void navigator.serviceWorker?.register('/device-worker.js').catch(() => {});
    navigator.serviceWorker?.addEventListener('controllerchange', ready);
    const refresh = () => { void readBrowserWorkspace().then(display, () => {}); };
    void readBrowserWorkspace().then(display, failure => {
      if (active.current && navigator.onLine === false) setError(failure.message);
    });
    const check = () => { if (!document.hidden) void poll(); };
    const saved = () => { refresh(); check(); };
    const timer = setInterval(check, 6000);
    check();
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('hashchange', check);
    window.addEventListener(browserSaved, saved);
    document.addEventListener('visibilitychange', check);
    return () => {
      active.current = false;
      clearInterval(timer);
      navigator.serviceWorker?.removeEventListener('controllerchange', ready);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('hashchange', check);
      window.removeEventListener(browserSaved, saved);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  const connection = { offline: status === 'wireless', refresh: false, check: () => void poll(),
    received: 0, unconfirmed: 0, ...(state ? { replica: state } : {}), prepared, pair: status === 'pair', opening: status === 'opening',
    error: status === 'blocked' ? error : '', changed: display, ...(different ? { replace: () => void poll(true) } : {}) };
  if (!state?.ready) {
    const message = error || (status === 'opening' ? 'Opening your workspace.' : status === 'pair'
      ? 'Open a browser link from your Mac to connect this device.' : status === 'online'
        ? 'Waiting for the first copy from the Mac.' : 'The Mac is unreachable. Check its connection and try again.');
    return <BrowserConnectionStatus.Provider value={connection}><main className="pairing-card glass"><h1>NorthStar</h1>
      <p role={error ? 'alert' : 'status'}>{translate(document.documentElement.lang, message)}</p>
      <BrowserDevices />
    </main></BrowserConnectionStatus.Provider>;
  }
  return <BrowserConnectionStatus.Provider value={connection}>
    {children}
  </BrowserConnectionStatus.Provider>;
}
