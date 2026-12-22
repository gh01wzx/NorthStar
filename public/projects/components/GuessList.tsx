import { t } from '../../workspace/locale.ts';
import { useEffect, useRef } from 'react';
import { LIST_LIMIT, needsNumber } from '../../../src/shared/book.ts';
import type { Guess } from '../../../src/shared/book.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

const blank = (): Guess => ({ id: crypto.randomUUID(), act: '', effect: '', sign: '' });

// Because I did this, that happens, and so I see a number. The first one is there to be filled in.
export function GuessList({ guesses, onChange }: { guesses: Guess[]; onChange(guesses: Guess[]): void }) {
  const first = useRef(blank()), box = useRef<HTMLDivElement>(null);
  const list = guesses.length ? guesses : [first.current], count = useRef(list.length);
  // One that was just added takes the cursor.
  useEffect(() => {
    if (list.length > count.current) box.current?.querySelector<HTMLElement>(':scope > section:last-of-type input')?.focus();
    count.current = list.length;
  }, [list.length]);
  const set = (id: string, part: Partial<Guess>) => onChange(list.map(guess => guess.id === id ? { ...guess, ...part } : guess));
  const line = (guess: Guess, key: 'act' | 'effect' | 'sign', label: string, placeholder: string) => <label className="sentence-line"><span>{label}</span>
    <input maxLength={500} value={guess[key]} placeholder={placeholder} onChange={event => set(guess.id, { [key]: event.target.value })} /></label>;
  return <div className="item-list" ref={box}>{list.map((guess, index) => <section key={guess.id} className="item" aria-label={t('Guess {0}', index + 1)}>
    {line(guess, 'act', t('Because I do this'), index ? '' : t('For example: a first line that asks something'))}
    {line(guess, 'effect', t('this happens'), index ? '' : t('For example: people want to know the end'))}
    {line(guess, 'sign', t('and so I see'), index ? '' : t('A number: 30% stay until the end'))}
    {needsNumber(guess.sign) && <p className="item-hint">{t('Without a number nobody can tell later whether you were right. What is it now, and what will you see?')}</p>}
    {list.length > 1 && <button type="button" className="icon-button" aria-label={t('Delete {0}', guess.act || index + 1)} title={t('Delete')} onClick={() => onChange(list.filter(item => item.id !== guess.id))}><CloseIcon /></button>}
  </section>)}
    {list.length < LIST_LIMIT && <button type="button" className="add-row" onClick={() => onChange([...list, blank()])}><PlusIcon />{t('Another guess')}</button>}
  </div>;
}
