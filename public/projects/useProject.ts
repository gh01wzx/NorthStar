import { useEffect, useRef, useState } from 'react';
import { createProjectClient } from '../../src/client/projects.ts';
import type { ProjectView } from '../../src/shared/projects.ts';

export const projectClient = createProjectClient();

// One project: its saved state, and what a change made of it.
export function useProject(id: string) {
  const [view, setView] = useState<ProjectView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const busyRef = useRef(false), generation = useRef(0), mounted = useRef(true), shown = useRef('');
  // An unchanged background refresh keeps the current object, so nothing is drawn again.
  function apply(next: ProjectView) {
    const serialized = JSON.stringify(next);
    if (serialized === shown.current) return;
    shown.current = serialized;
    setView(next);
  }
  async function refresh() {
    if (busyRef.current) return;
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
    document.addEventListener('visibilitychange', visible);
    return () => {
      mounted.current = false; ++generation.current;
      clearInterval(timer);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [id]);
  // Saves something and shows the project as it is now. Returns whether it was saved.
  async function run(operation: () => Promise<ProjectView>, success = ''): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true; ++generation.current;
    setBusy(true); setError(''); setMessage('');
    try {
      const next = await operation();
      if (!mounted.current) return false;
      apply(next); setMessage(success);
      return true;
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.');
      return false;
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }
  // Saves a draft in the background, one after the other, without stopping the owner's hands.
  const queue = useRef<Promise<void>>(Promise.resolve());
  function keep(operation: () => Promise<ProjectView>): Promise<void> {
    queue.current = queue.current.then(async () => {
      const token = ++generation.current;
      try {
        const next = await operation();
        if (mounted.current && token === generation.current) { apply(next); setError(''); }
      } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); }
    });
    return queue.current;
  }
  return { view, busy, error, message, refresh, keep, run: async (operation: () => Promise<ProjectView>, success = '') => { await queue.current; return run(operation, success); },
    clearError: () => setError(''), clear: () => { setError(''); setMessage(''); } };
}
export type ProjectController = ReturnType<typeof useProject>;
