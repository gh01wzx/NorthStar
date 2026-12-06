import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BrowserSyncState } from '../../src/shared/browser-workspace.ts';
import { deviceSession } from '../../src/client/devices.ts';
import { BrowserConnectionStatus } from './BrowserConnectionStatus.tsx';
import { browserSaved, BrowserLocalFailure, BrowserSyncFailure, readBrowserWorkspace, syncBrowserWorkspace } from './browser-workspace.ts';
import { updateReplicaCalendar } from './device-connection.ts';
import { enrolBrowser, renewBrowserSession } from './browser-enrolment.ts';
import { translate } from '../../src/shared/translate.ts';
import { t } from './locale.ts';

export function OfflineBrowserConnection({ children }: { children: ReactNode }) {
  const [state, setState] = useState<BrowserSyncState>();
  const [status, setStatus] = useState<'opening' | 'wireless' | 'online' | 'pair' | 'blocked'>('opening');
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState(!!navigator.serviceWorker?.controller);
  const active = useRef(false), polling = useRef(false);
  function display(next: BrowserSyncState) {
    if (!active.current) return;
    updateReplicaCalendar({ timeZone: next.timeZone, ready: next.ready, revision: next.lastSync });
    setState(next);
  }
  async function poll() {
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
      const updated = await syncBrowserWorkspace();
      display(updated);
      if (active.current) { setStatus('online'); setError(''); }
    } catch (failure) {
      if (!active.current) return;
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
  if (!state?.ready) {
    const message = error || (status === 'opening' ? 'Opening your workspace.' : status === 'pair'
      ? 'Open a browser link from your Mac to connect this device.' : status === 'online'
        ? 'Waiting for the first copy from the Mac.' : 'The Mac is unreachable. Check its connection and try again.');
    return <main className="pairing-card glass"><h1>FocusFlow</h1>
      <p role={error ? 'alert' : 'status'}>{translate(document.documentElement.lang, message)}</p>
      {status !== 'opening' && <button type="button" className="secondary-button" onClick={() => void poll()}>{t('Retry')}</button>}
    </main>;
  }
  return <BrowserConnectionStatus.Provider value={{ offline: status === 'wireless', refresh: false, check: () => void poll(),
    received: 0, unconfirmed: 0, replica: state, prepared, pair: status === 'pair', error: status === 'blocked' ? error : '', changed: display }}>
    {children}
  </BrowserConnectionStatus.Provider>;
}
