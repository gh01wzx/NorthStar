import { useEffect, useRef, useState } from 'react';
import { createPublicationClient } from '../../src/client/publication.ts';
import type { PublicationState } from '../../src/shared/publication.ts';

const client = createPublicationClient();
export function usePublicationController(projectId: string, ticketId: string, open: boolean, onChange: () => void) {
  const [state, setState] = useState<PublicationState | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const owned = useRef(false), generation = useRef(0), mounted = useRef(true);
  const changed = useRef(onChange); changed.current = onChange;
  async function run(operation: () => Promise<PublicationState>) {
    if (owned.current) return;
    owned.current = true; setBusy(true); setError(''); const token = ++generation.current;
    try { const value = await operation(); if (mounted.current && generation.current === token) { setState(value); changed.current(); } }
    catch (failure) { if (mounted.current && generation.current === token) setError(failure instanceof Error ? failure.message : 'Could not read publication results.'); }
    finally { owned.current = false; if (mounted.current) setBusy(false); }
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++generation.current; }; }, []);
  // Opening prepares the text of this ticket, unless an approved batch still has to finish.
  const prepare = async () => {
    const now = await client.read(projectId);
    const unfinished = now.batch?.approvedAt && now.batch.items.some(item => item.stage !== 'published');
    return now.busy || unfinished ? now : client.preview(projectId, ticketId);
  };
  useEffect(() => {
    if (open) void run(prepare); else ++generation.current;
  }, [open, projectId, ticketId]);
  useEffect(() => {
    if (!open || !state?.busy) return;
    const timer = setInterval(() => { void run(() => client.read(projectId)); }, 1000);
    return () => clearInterval(timer);
  }, [open, projectId, state?.busy]);
  return { state, busy, error, preview: () => run(prepare),
    abandon: () => state?.batch && run(() => client.abandon(projectId, state.batch!.id)),
    publish: (confirmed: boolean) => state?.batch && run(() => client.publish(projectId, state.batch!.id, confirmed)) };
}
