import { t } from '../../workspace/locale.ts';
import { GUARD_LIMIT } from '../../../src/shared/book.ts';
import type { Guard } from '../../../src/shared/book.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

// Reasons it fails, each with the rule against it. The first one is there to be filled in.
export function GuardList({ guards, causeLabel, causeExample, ruleLabel, ruleExample, onChange }: {
  guards: Guard[]; causeLabel: string; causeExample: string; ruleLabel: string; ruleExample: string; onChange(guards: Guard[]): void;
}) {
  const list = guards.length ? guards : [{ cause: '', rule: '' }];
  const set = (index: number, part: Partial<Guard>) => onChange(list.map((guard, place) => place === index ? { ...guard, ...part } : guard));
  return <div className="guard-list">{list.map((guard, index) => <section key={index} className="guard-item" aria-label={causeLabel + ' ' + (index + 1)}>
    <label className="question-field"><span>{causeLabel}</span><input maxLength={500} value={guard.cause} placeholder={index ? '' : causeExample} onChange={event => set(index, { cause: event.target.value })} /></label>
    <label className="question-field"><span>{ruleLabel}</span><input maxLength={250} value={guard.rule} placeholder={index ? '' : ruleExample} onChange={event => set(index, { rule: event.target.value })} /></label>
    {list.length > 1 && <button type="button" className="icon-button" aria-label={t('Delete {0}', guard.cause || index + 1)} title={t('Delete')} onClick={() => onChange(list.filter((_, place) => place !== index))}><CloseIcon /></button>}
  </section>)}
    {list.length < GUARD_LIMIT && <button type="button" className="add-row" onClick={() => onChange([...list, { cause: '', rule: '' }])}><PlusIcon />{t('Add another reason')}</button>}
  </div>;
}
