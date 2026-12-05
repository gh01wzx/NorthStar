import { useEffect, useRef, useState } from 'react';
import { changeTimer, readTimer } from '../../src/client/devices.ts';
import type { WorkspaceTimer } from '../../src/shared/devices.ts';
import { deviceRefresh, remoteWorkspace } from '../workspace/device-connection.ts';
import { readTimer as previousTimer, writeTimer as clearPreviousTimer } from './local-state.ts';

export function useWorkspaceTimer(ready: boolean, onSettled: () => Promise<void>) {
  const [timer, setTimer] = useState<WorkspaceTimer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = useRef(0), pending = useRef(false);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    let reading = false;
    const load = async () => {
      if (reading || pending.current) return;
      reading = true;
      const version = changed.current;
      try {
        let next = await readTimer();
        if (!active || version !== changed.current) return;
        const old = !remoteWorkspace() && previousTimer();
        if (old && !next) {
          try { next = await changeTimer('start', { taskId: old.taskId, previousStart: old.startedAt }); }
          catch { /* An old activity may no longer be open. */ }
        }
        if (old && next) clearPreviousTimer(null);
        if (active && version === changed.current) setTimer(next);
      } catch { /* The connection notice handles the next retry. */ }
      finally { reading = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    window.addEventListener(deviceRefresh, refresh);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener(deviceRefresh, refresh); window.removeEventListener('focus', refresh); };
  }, [ready]);

  async function run(action: 'start' | 'stop' | 'cancel', input: unknown) {
    if (pending.current) return false;
    pending.current = true;
    ++changed.current;
    setBusy(true); setError('');
    try {
      setTimer(await changeTimer(action, input));
      if (action === 'stop') await onSettled();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update the timer.');
      return false;
    } finally { pending.current = false; setBusy(false); }
  }

  return { timer, busy, error, start: (taskId: string) => run('start', { taskId }),
    stop: (minutes?: number) => timer ? run('stop', { id: timer.id, minutes }) : Promise.resolve(false),
    cancel: () => timer ? run('cancel', { id: timer.id }) : Promise.resolve(false) };
}
