import { t } from '../../workspace/locale.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpIcon, CloseIcon, FlagIcon, PlusIcon } from '../../today/components/Icons.tsx';

const LIMIT = 12;

// A list written row by row: Enter goes on to the next row, the last line adds one.
export function ListEditor({ rows, onChange, label, add, placeholder = '', disabled = false, limit = LIMIT, end }: {
  rows: string[]; onChange(rows: string[]): void; label: string; add: string; placeholder?: string; disabled?: boolean; limit?: number;
  // What the list leads to. It is always the last row and cannot be changed here.
  end?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focus.current === null) return;
    list.current?.querySelectorAll('input')[focus.current]?.focus();
    focus.current = null;
  });
  const insert = (index: number) => {
    if (rows.length >= limit) return;
    focus.current = index;
    onChange([...rows.slice(0, index), '', ...rows.slice(index)]);
  };
  const remove = (index: number) => { focus.current = Math.max(0, index - 1); onChange(rows.filter((_, place) => place !== index)); };
  const up = (index: number) => onChange(rows.map((row, place) => place === index - 1 ? rows[index]! : place === index ? rows[index - 1]! : row));
  return <div className="rows" role="group" aria-label={label} ref={list}>
    {rows.map((row, index) => <div className="row" key={index}>
      <span className="row-number" aria-hidden="true">{index + 1}</span>
      <input value={row} maxLength={300} disabled={disabled} aria-label={label + ' ' + (index + 1)} placeholder={index ? '' : placeholder}
        onChange={event => onChange(rows.map((item, place) => place === index ? event.target.value : item))}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') { event.preventDefault(); if (row.trim()) insert(index + 1); }
          if (event.key === 'Backspace' && !row && rows.length > 1) { event.preventDefault(); remove(index); }
        }} />
      <button type="button" className="icon-button" disabled={disabled || !index} aria-label={t('Move up {0}', row || index + 1)} title={t('Move up')} onClick={() => up(index)}><ArrowUpIcon /></button>
      <button type="button" className="icon-button" disabled={disabled} aria-label={t('Delete {0}', row || index + 1)} title={t('Delete')} onClick={() => remove(index)}><CloseIcon /></button>
    </div>)}
    {rows.length < limit && <button type="button" className="add-row" disabled={disabled} onClick={() => insert(rows.length)}><PlusIcon />{add}</button>}
    {end && <p className="row-end"><FlagIcon /><span>{end}</span></p>}
  </div>;
}
export const written = (rows: string[]) => rows.map(row => row.trim()).filter(Boolean);

// The last line of a list that is saved row by row.
export function AddRow({ label, busy, onAdd }: { label: string; busy: boolean; onAdd(text: string): Promise<boolean> }) {
  const [text, setText] = useState<string | null>(null);
  if (text === null) return <button type="button" className="add-row" disabled={busy} onClick={() => setText('')}><PlusIcon />{label}</button>;
  return <form className="row" onSubmit={event => { event.preventDefault(); if (text.trim()) void onAdd(text.trim()).then(saved => { if (saved) setText(''); }); }}>
    <input value={text} maxLength={300} autoFocus readOnly={busy} aria-label={label} placeholder={t('Press Enter to add it')} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setText(null); } }} onBlur={() => { if (!text.trim() && !busy) setText(null); }} />
    <button className="icon-button" disabled={busy || !text.trim()} aria-label={t('Add')} title={t('Add')}><PlusIcon /></button>
  </form>;
}
