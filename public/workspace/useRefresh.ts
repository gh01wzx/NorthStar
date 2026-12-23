import { useEffect } from 'react';
import { deviceRefresh } from './device-connection.ts';

// Reads what a page shows when it opens, and again whenever it may be out of date: every half
// minute, when the window comes back, and after another device changed something. Another subject
// starts over.
export function useRefresh(refresh: () => Promise<void>, subject = ''): void {
  useEffect(() => {
    const visible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = setInterval(visible, 30_000);
    window.addEventListener('focus', visible);
    window.addEventListener(deviceRefresh, visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', visible);
      window.removeEventListener(deviceRefresh, visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [subject]);
}
