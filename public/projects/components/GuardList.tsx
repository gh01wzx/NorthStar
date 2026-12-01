import { t } from '../../workspace/locale.ts';
import { GUARD_LIMIT } from '../../../src/shared/book.ts';
import type { Guard } from '../../../src/shared/book.ts';
import { useEffect, useRef } from 'react';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

// An item that was just added takes the cursor.
export function useNewItem(count: number) {
  const list = useRef<HTMLDivElement>(null), before = useRef(count);
  useEffect(() => {
    if (count > before.current) list.current?.querySelector<HTMLElement>(':scope > section:last-of-type input:not([type=checkbox])')?.focus();
    before.current = count;
  }, [count]);
  return list;
}

const short = (text: string) => text.trim().length > 30 ? text.trim().slice(0, 29) + '\u2026' : text.trim();

// Reasons it fails, each with the rule against it. The first one is there to be filled in.
export function GuardList({ guards, causeLabel, causeExample, ruleLabel, ruleExample, testLabel, testExample = '', onChange }: {
  guards: Guard[]; causeLabel: string; causeExample: string; ruleLabel: string; ruleExample: string; onChange(guards: Guard[]): void;
  // How to test, before it is finished, whether it fails for this very reason. The label names the reason.
  testLabel?(cause: string): string; testExample?: string;
}) {
  const blank: Guard = { cause: '', rule: '', test: '' }, list = guards.length ? guards : [blank];
  const set = (index: number, part: Partial<Guard>) => onChange(list.map((guard, place) => place === index ? { ...guard, ...part } : guard));
  const items = useNewItem(list.length);
  return <div className="guard-list" ref={items}>{list.map((guard, index) => <section key={index} className="guard-item" aria-label={causeLabel + ' ' + (index + 1)}>
    <label className="question-field"><span>{causeLabel}</span><input maxLength={500} value={guard.cause} placeholder={index ? '' : causeExample} onChange={event => set(index, { cause: event.target.value })} /></label>
    <label className="question-field"><span>{ruleLabel}</span><input maxLength={250} value={guard.rule} placeholder={index ? '' : ruleExample} onChange={event => set(index, { rule: event.target.value })} /></label>
    {testLabel && <label className="question-field"><span>{testLabel(short(guard.cause))}</span><input maxLength={500} value={guard.test} placeholder={index ? '' : testExample} onChange={event => set(index, { test: event.target.value })} /></label>}
    {list.length > 1 && <button type="button" className="icon-button" aria-label={t('Delete {0}', guard.cause || index + 1)} title={t('Delete')} onClick={() => onChange(list.filter((_, place) => place !== index))}><CloseIcon /></button>}
  </section>)}
    {list.length < GUARD_LIMIT && <button type="button" className="add-row" onClick={() => onChange([...list, blank])}><PlusIcon />{t('Add another reason')}</button>}
  </div>;
}
