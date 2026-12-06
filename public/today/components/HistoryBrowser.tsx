import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { HistoryKind, HistoryRows } from '../../../src/shared/history.ts';
import { readHistory } from '../../../src/client/history.ts';
import { t } from '../../workspace/locale.ts';

export function HistoryBrowser<Kind extends HistoryKind>({ kind, today, revision, render }: {
  kind: Kind; today: string; revision: unknown; render(rows: HistoryRows[Kind][]): ReactNode;
}) {
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [range, setRange] = useState({ from, to });
  const [rows, setRows] = useState<HistoryRows[Kind][]>([]);
  const [next, setNext] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const request = useRef(0);
  async function load(after = '') {
    const id = ++request.current;
    setBusy(true); setError('');
    try {
      const page = await readHistory(kind, range.from, range.to, after);
      if (request.current !== id) return;
      setRows(current => after ? [...current, ...page.rows] : page.rows);
      setNext(page.next);
    } catch (failure) {
      if (request.current === id) setError(failure instanceof Error ? failure.message : 'Could not read older records.');
    } finally { if (request.current === id) setBusy(false); }
  }
  useEffect(() => {
    void load();
    return () => { ++request.current; };
  }, [range, revision, kind]);
  return <>
    <form className="inline-settings" onSubmit={event => { event.preventDefault(); setRange({ from, to }); }}>
      <label>{t('From')} <input type="date" value={from} max={to || today} onChange={event => setFrom(event.target.value)} /></label>
      <label>{t('Through')} <input type="date" value={to} min={from} max={today} onChange={event => setTo(event.target.value)} /></label>
      <button type="submit" className="secondary-button">{t('Find records')}</button>
    </form>
    {error && <p role="alert">{t(error)}</p>}
    {busy && !rows.length ? <p role="status">{t('Reading the review.')}</p> : render(rows)}
    {next && <button type="button" disabled={busy} className="secondary-button" onClick={() => void load(next)}>{t('Show earlier records')}</button>}
  </>;
}
