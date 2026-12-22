import { deviceRefresh } from '../workspace/device-connection.ts';
import { useEffect, useRef, useState } from 'react';
import { createProjectClient } from '../../src/client/projects.ts';
import type { ProjectView } from '../../src/shared/projects.ts';
import { createDraftQueue } from './draft-queue.ts';

export const projectClient = createProjectClient();

// One project: its saved state, and what a change made of it.
export function useProject(id: string) {
  const [view, setView] = useState<ProjectView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const busyRef = useRef(false), generation = useRef(0), mounted = useRef(true), shown = useRef('');
  const running = useRef<Promise<unknown>>(Promise.resolve()), quiet = useRef<Promise<boolean> | null>(null);
  const drafts = useRef<ReturnType<typeof createDraftQueue<ProjectView>> | null>(null);
  drafts.current ??= createDraftQueue(async operation => {
    const token = ++generation.current;
    try {
      const next = await operation();
      if (mounted.current && token === generation.current) { apply(next); setError(''); }
      return true;
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.');
      return false;
    }
  }, () => !busyRef.current);
  // An unchanged background refresh keeps the current object, so nothing is drawn again.
  function apply(next: ProjectView) {
    const serialized = JSON.stringify(next);
    if (serialized === shown.current) return;
    shown.current = serialized;
    setView(next);
  }
  async function refresh() {
    if (busyRef.current || quiet.current) return;
    await flush();
    if (busyRef.current || quiet.current || drafts.current!.hasPending()) return;
    const token = ++generation.current;
    try {
      const next = await projectClient.read(id);
      if (mounted.current && token === generation.current) { apply(next); setError(''); }
    } catch (failure) {
      if (mounted.current && token === generation.current) setError(failure instanceof Error ? failure.message : 'Could not load projects.');
    }
  }
  useEffect(() => {
    mounted.current = true;
    const visible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = setInterval(visible, 30_000);
    window.addEventListener('focus', visible);
    window.addEventListener(deviceRefresh, visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      mounted.current = false; ++generation.current;
      clearInterval(timer);
      window.removeEventListener('focus', visible); window.removeEventListener(deviceRefresh, visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [id]);
  // Saves something and shows the project as it is now. Returns whether it was saved.
  async function run(operation: () => Promise<ProjectView>, success = ''): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    let finished = () => {};
    running.current = new Promise<void>(resolve => { finished = resolve; });
    setBusy(true); setError(''); setMessage('');
    try {
      // What was being saved did not get through: its message stays, and this waits for another try.
      if (quiet.current && !await quiet.current) return false;
      ++generation.current;
      const next = await operation();
      if (!mounted.current) return false;
      apply(next); setMessage(success);
      return true;
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.');
      return false;
    } finally { busyRef.current = false; finished(); if (mounted.current) setBusy(false); void flush(); }
  }
  // Saves while the owner goes on writing. Nothing is switched off meanwhile: a field that is switched off
  // loses its cursor, and the page flashes. An action that is started now waits for it.
  function background(operation: () => Promise<ProjectView>): Promise<boolean> {
    const work: Promise<boolean> = Promise.all([running.current, quiet.current]).then(async () => {
      ++generation.current;
      try {
        const next = await operation();
        if (!mounted.current) return false;
        apply(next); setError('');
        return true;
      } catch (failure) {
        if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.');
        return false;
      } finally { if (quiet.current === work) quiet.current = null; }
    });
    quiet.current = work;
    return work;
  }
  // Failed drafts stay at the front. Retry, the next edit or a background refresh tries them again
  // before reading older server data or running an action that depends on the draft.
  function flush(): Promise<void> {
    return drafts.current!.flush();
  }
  function keep(operation: () => Promise<ProjectView>): Promise<void> {
    return drafts.current!.keep(operation);
  }
  return { view, busy, error, message, refresh, keep, background, run: async (operation: () => Promise<ProjectView>, success = '') => { await flush(); return drafts.current!.hasPending() ? false : run(operation, success); },
    clearError: () => setError(''), clear: () => { setError(''); setMessage(''); } };
}
export type ProjectController = ReturnType<typeof useProject>;
