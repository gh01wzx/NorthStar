import { t } from '../../workspace/locale.ts';
import { WAY_LIMIT } from '../../../src/shared/book.ts';
import type { Way } from '../../../src/shared/book.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';
import { useNewItem } from './GuardList.tsx';

const blank: Way = { text: '', chosen: false, why: '' };

// The ways that lead there, side by side. Several may be taken; each says why, or why not.
export function WayList({ ways, onChange }: { ways: Way[]; onChange(ways: Way[]): void }) {
  const list = [...ways, ...(ways.length < 2 ? [blank, blank].slice(ways.length) : [])];
  const set = (index: number, part: Partial<Way>) => onChange(list.map((way, place) => place === index ? { ...way, ...part } : way));
  const items = useNewItem(list.length);
  return <div className="guard-list" ref={items}>{list.map((way, index) => <section key={index} className="guard-item way" data-on={way.chosen} aria-label={t('Way {0}', index + 1)}>
    <input type="checkbox" checked={way.chosen} aria-label={t('I take it: {0}', way.text || index + 1)} title={t('I take it')} onChange={event => set(index, { chosen: event.target.checked })} />
    <input className="way-text" maxLength={500} value={way.text} aria-label={t('Way {0}', index + 1)} placeholder={t(index ? index === 1 ? 'A way that is really different' : '' : 'For example: an evening course, two hours a week')} onChange={event => set(index, { text: event.target.value })} />
    <label className="way-why"><span>{t(way.chosen ? 'I take it because' : 'Not this one, because')}</span><input maxLength={500} value={way.why} onChange={event => set(index, { why: event.target.value })} /></label>
    {list.length > 2 && <button type="button" className="icon-button" aria-label={t('Delete {0}', way.text || index + 1)} title={t('Delete')} onClick={() => onChange(list.filter((_, place) => place !== index))}><CloseIcon /></button>}
  </section>)}
    {list.length < WAY_LIMIT && <button type="button" className="add-row" onClick={() => onChange([...list, blank])}><PlusIcon />{t('Add a way')}</button>}
  </div>;
}
