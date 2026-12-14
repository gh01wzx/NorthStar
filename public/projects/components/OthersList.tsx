import { t } from '../../workspace/locale.ts';
import { useEffect, useRef } from 'react';
import { LIST_LIMIT } from '../../../src/shared/book.ts';
import type { Other } from '../../../src/shared/book.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

const blank = (): Other => ({ id: crypto.randomUUID(), who: '', act: '', why: '' });

// Who the project needs, what they have to do, and why the owner guesses they would want to.
// The first one is there to be filled in.
export function OthersList({ others, onChange }: { others: Other[]; onChange(others: Other[]): void }) {
  const first = useRef(blank()), box = useRef<HTMLDivElement>(null);
  const list = others.length ? others : [first.current], count = useRef(list.length);
  // One that was just added takes the cursor.
  useEffect(() => {
    if (list.length > count.current) box.current?.querySelector<HTMLElement>(':scope > section:last-of-type input')?.focus();
    count.current = list.length;
  }, [list.length]);
  const set = (id: string, part: Partial<Other>) => onChange(list.map(other => other.id === id ? { ...other, ...part } : other));
  const line = (other: Other, key: 'who' | 'act' | 'why', label: string, placeholder: string) => <label className="sentence-line"><span>{label}</span>
    <input maxLength={500} value={other[key]} placeholder={placeholder} onChange={event => set(other.id, { [key]: event.target.value })} /></label>;
  return <div className="item-list" ref={box}>{list.map((other, index) => <section key={other.id} className="item" aria-label={t('Person {0}', index + 1)}>
    {line(other, 'who', t('Who'), index ? '' : t('For example: my partner'))}
    {line(other, 'act', t('needs to'), index ? '' : t('For example: take the children two evenings a week'))}
    {line(other, 'why', t('and would want to, because'), index ? '' : t('My guess: they want me less tired at weekends'))}
    {list.length > 1 && <button type="button" className="icon-button" aria-label={t('Delete {0}', other.who || index + 1)} title={t('Delete')} onClick={() => onChange(list.filter(item => item.id !== other.id))}><CloseIcon /></button>}
  </section>)}
    {list.length < LIST_LIMIT && <button type="button" className="add-row" onClick={() => onChange([...list, blank()])}><PlusIcon />{t('Another person')}</button>}
  </div>;
}
