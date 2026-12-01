import { t } from '../../workspace/locale.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LIST_LIMIT } from '../../../src/shared/book.ts';
import { ArrowUpIcon, CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

interface Row { id: string; text: string }
interface RowProps { label: string; add: string; placeholder?(index: number): string; disabled?: boolean; ordered?: boolean }
// A list written row by row: Enter goes on to the next row, the last line adds one. Rows keep their ids, so
// something else can point at them.
export function RowList<Item extends Row>({ items, make, onChange, label, add, placeholder, disabled = false, ordered = false, beside }: RowProps & {
  items: Item[]; make(): Item; onChange(items: Item[]): void; beside?(item: Item, index: number): ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focus.current === null) return;
    list.current?.querySelectorAll<HTMLInputElement>('.row > input')[focus.current]?.focus();
    focus.current = null;
  });
  const insert = (index: number) => {
    if (items.length >= LIST_LIMIT) return;
    focus.current = index;
    onChange([...items.slice(0, index), make(), ...items.slice(index)]);
  };
  const remove = (index: number) => { focus.current = Math.max(0, index - 1); onChange(items.filter((_, place) => place !== index)); };
  const up = (index: number) => onChange(items.map((row, place) => place === index - 1 ? items[index]! : place === index ? items[index - 1]! : row));
  return <div className="rows" role="group" aria-label={label} ref={list}>
    {items.map((row, index) => <div className="row-block" key={row.id}><div className="row">
      {ordered && <span className="row-number" aria-hidden="true">{index + 1}</span>}
      <input value={row.text} maxLength={300} disabled={disabled} aria-label={label + ' ' + (index + 1)} placeholder={placeholder?.(index) ?? ''}
        onChange={event => onChange(items.map((item, place) => place === index ? { ...item, text: event.target.value } : item))}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            // An empty row below is used first. Enter in an empty row leaves the list.
            if (!row.text.trim()) event.currentTarget.form?.querySelector<HTMLElement>('.actions .primary')?.focus();
            else if (items[index + 1]?.text === '') list.current?.querySelectorAll<HTMLInputElement>('.row > input')[index + 1]?.focus();
            else insert(index + 1);
          }
          if (event.key === 'Backspace' && !row.text && items.length > 1) { event.preventDefault(); remove(index); }
        }} />
      {ordered && <button type="button" className="icon-button" disabled={disabled || !index} aria-label={t('Move up {0}', row.text || index + 1)} title={t('Move up')} onClick={() => up(index)}><ArrowUpIcon /></button>}
      <button type="button" className="icon-button" disabled={disabled} aria-label={t('Delete {0}', row.text || index + 1)} title={t('Delete')} onClick={() => remove(index)}><CloseIcon /></button>
    </div>{beside?.(row, index)}</div>)}
    {items.length < LIST_LIMIT && <button type="button" className="add-row" disabled={disabled} onClick={() => insert(items.length)}><PlusIcon />{add}</button>}
  </div>;
}
// The same list without ids.
export function ListEditor({ rows, onChange, ...props }: RowProps & { rows: string[]; onChange(rows: string[]): void }) {
  return <RowList {...props} items={rows.map((text, index) => ({ id: String(index), text }))} make={() => ({ id: '', text: '' })} onChange={items => onChange(items.map(item => item.text))} />;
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
