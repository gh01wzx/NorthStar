import { t } from '../../workspace/locale.ts';
import { useId, useState } from 'react';
import { HOLD_LIMIT } from '../../../src/shared/book.ts';
import type { Answers, Hold } from '../../../src/shared/book.ts';
import { activeTraits, sameText } from '../../../src/shared/personas.ts';
import type { Persona, Trait } from '../../../src/shared/personas.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';
import { doesText } from '../book-text.ts';

// What is known of a line: whether it was seen to work, and how often it was held.
export const traitNote = ({ proof, kept, lost }: Trait) => [t(proof ? 'Seen to work' : 'Only thought'), proof.split('\n').join(' · '), kept ? t('held: {0}', kept) : '', lost ? t('not held: {0}', lost) : ''].filter(Boolean).join(' · ');

// A name, with those that are known already to choose from.
export function PersonaInput({ value, names, label, disabled = false, onChange }: { value: string; names: string[]; label: string; disabled?: boolean; onChange(name: string): void }) {
  const list = useId();
  return <><input className="persona-input" list={list} maxLength={60} value={value} disabled={disabled} aria-label={label} placeholder={t('For example: a professional writer')} onChange={event => onChange(event.target.value)} />
    <datalist id={list}>{names.map(name => <option key={name} value={name} />)}</datalist></>;
}

// Who would do this with ease, and what they do: against each way of failing, from what is known of them,
// and anything else. At most five lines, because more cannot be held on to.
export function HoldList({ answers, personas, onChange }: { answers: Answers; personas: Persona[]; onChange(part: Pick<Answers, 'personas' | 'holds'>): void }) {
  const [name, setName] = useState('');
  const { personas: chosen, holds } = answers, deaths = answers.deaths.filter(death => death.text.trim());
  const full = holds.filter(hold => hold.text.trim()).length >= HOLD_LIMIT, main = chosen[0] ?? '';
  const set = (next: Hold[]) => onChange({ personas: chosen, holds: next });
  function take(value: string) {
    const known = chosen.find(item => sameText(item, value));
    if (value.trim() && !known && chosen.length < HOLD_LIMIT) {
      const next = personas.find(item => sameText(item.name, value))?.name ?? value.trim();
      // Lines that were written before anybody was named belong to the first one.
      onChange({ personas: [...chosen, next], holds: holds.map(hold => hold.persona ? hold : { ...hold, persona: main || next }) });
    }
    setName('');
  }
  // Without a persona its lines go too, apart from those that were written here: they stay as rules.
  const drop = (value: string) => onChange({ personas: chosen.filter(item => item !== value), holds: holds.filter(hold => hold.persona !== value || !hold.traitId).map(hold => hold.persona === value ? { ...hold, persona: chosen.find(item => item !== value) ?? '' } : hold) });
  const whose = (hold: Hold) => chosen.length > 1 && <select className="persona-select" value={hold.persona} aria-label={t('Whose line')} onChange={event => set(holds.map(item => item === hold ? { ...item, persona: event.target.value } : item))}>{chosen.map(item => <option key={item} value={item}>{item}</option>)}</select>;
  const against = (id: string, text: string) => {
    const hold = holds.find(item => item.death === id);
    set(hold ? text ? holds.map(item => item === hold ? { ...item, text } : item) : holds.filter(item => item !== hold) : [...holds, { persona: main, traitId: null, text, death: id }]);
  };
  const known = chosen.flatMap(item => personas.filter(persona => sameText(persona.name, item)).map(persona => ({ name: item, traits: activeTraits(persona) }))).filter(item => item.traits.length);
  // Lines of their own: neither against a way of failing that is still there nor known before.
  const own = holds.filter(hold => !hold.traitId && !deaths.some(death => death.id === hold.death));
  return <>
    <div className="question-field"><span>{t('I think these can do it with ease, so I hold myself to their standard')}</span>
      <div className="chip-row" role="group" aria-label={t('Personas')}>
        {[...new Set([...personas.map(item => item.name), ...chosen])].map(item => <button key={item} type="button" className={'chip ' + (chosen.includes(item) ? 'selected' : '')} aria-pressed={chosen.includes(item)} onClick={() => chosen.includes(item) ? drop(item) : take(item)}>{item}</button>)}
        {chosen.length < HOLD_LIMIT && <span className="persona-new"><input maxLength={60} value={name} aria-label={t('A new persona')} placeholder={t(personas.length || chosen.length ? 'Somebody else' : 'For example: a professional writer')} onChange={event => setName(event.target.value)}
          onBlur={() => take(name)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && name.trim()) { event.preventDefault(); take(name); } }} />
          <button type="button" className="icon-button" disabled={!name.trim()} aria-label={t('Add this persona')} title={t('Add')} onClick={() => take(name)}><PlusIcon /></button></span>}
      </div></div>
    <div className="question-field"><span>{t('What would they do? ({0} of {1})', holds.filter(hold => hold.text.trim()).length, HOLD_LIMIT)}</span>
      {known.map(({ name: persona, traits }) => <ul key={persona} className="trait-picks" aria-label={t('What {0} does', persona)}>{traits.map(trait => {
        const hold = holds.find(item => item.traitId === trait.id);
        return <li key={trait.id}><label><input type="checkbox" checked={!!hold} disabled={!hold && full} onChange={() => set(hold ? holds.filter(item => item !== hold) : [...holds, { persona, traitId: trait.id, text: trait.text, death: null }])} />
          <span>{chosen.length > 1 ? doesText(persona, trait.text) : trait.text}<small>{traitNote(trait)}</small></span></label></li>;
      })}</ul>)}
      <div className="item-list">
        {deaths.map(death => {
          const hold = holds.find(item => item.death === death.id);
          return <section key={death.id} className="item against" aria-label={death.text}><p>{t('It may die here: {0}', death.text)}</p>
            <div className="sentence-line"><input maxLength={250} value={hold?.text ?? ''} disabled={!hold?.text && full} aria-label={t('What would they do, so that it does not die here?')} placeholder={t('What would they do, so that it does not die here?')} onChange={event => against(death.id, event.target.value)} />{hold && whose(hold)}</div></section>;
        })}
        {own.map((hold, index) => <section key={index} className="item against" aria-label={t('Another line {0}', index + 1)}><div className="sentence-line">
          <input maxLength={250} value={hold.text} aria-label={t('They also do this')} placeholder={t('They also do this')} onChange={event => set(holds.map(item => item === hold ? { ...item, text: event.target.value } : item))} />{whose(hold)}
          <button type="button" className="icon-button" aria-label={t('Delete {0}', hold.text || index + 1)} title={t('Delete')} onClick={() => set(holds.filter(item => item !== hold))}><CloseIcon /></button></div></section>)}
        {!full && !own.some(hold => !hold.text.trim()) && <button type="button" className="add-row" onClick={() => set([...holds, { persona: main, traitId: null, text: '', death: null }])}><PlusIcon />{t('Something else they do')}</button>}
      </div></div>
  </>;
}
