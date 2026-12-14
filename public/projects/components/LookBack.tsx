import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { DECISIONS, effortAgainstPlan, HELPED, TRIED, verdictsOf } from '../../../src/shared/book.ts';
import type { Decision, Gate, Guess, Kept, Learned, Other, Review } from '../../../src/shared/book.ts';
import { sameText } from '../../../src/shared/personas.ts';
import type { Milestone, ProjectView } from '../../../src/shared/projects.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';
import { answerLines, decisionText, doesText, effortLine, guessText, helpedText, keptText, lifeLine, metText, otherText, resultLines, rulesOf } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { PersonaInput } from './HoldList.tsx';
import { ListEditor } from './ListEditor.tsx';
import { Pick, Questions } from './Questions.tsx';

const recall = (label: string, text: string) => text ? <p className="question-recall"><span>{label}</span>{text}</p> : null;
// Below this share the direction has not been tested, so a bad result says nothing about it yet.
const tooLittle = (view: ProjectView, today: string) => (effortAgainstPlan(view.book, view.effort, today)?.share ?? 1) < TRIED;
const drifts = (view: ProjectView, text: string) => view.log.filter(entry => entry.kind === 'signal' && entry.data.text === text).length;
const namesOf = (view: ProjectView) => [...new Set([...view.book?.answers.personas ?? [], ...(view.personas ?? []).map(persona => persona.name)])];

// The crossing at the end of a stage, or on the day of the book: what there is now, whether the owner did
// what their persona does, and a decision. What they expected is judged at the end, when there is something
// to see.
export function GateQuestions({ view, stage, today, state, onDecided, onClose }: {
  view: ProjectView; stage: Milestone | null; today: string; state: ProjectController; onDecided(decision: Decision): void; onClose(): void;
}) {
  const answers = view.book?.lockedAt ? view.book.answers : null, rules = rulesOf(view), results = stage ? resultLines(view, stage.id).join('\n') : '';
  const [gate, setGate] = useState<{ happened: string | null; held: Record<string, Kept | 'later'>; decision: Decision | null; why: string }>({ happened: null, held: {}, decision: null, why: '' });
  const set = (part: Partial<typeof gate>) => setGate(old => ({ ...old, ...part }));
  // Until the owner changes it, what there is now are the results, also one that is written down meanwhile.
  const happened = gate.happened ?? results;
  const area = (key: 'happened' | 'why', label: string, placeholder: string, rows = 2) => <textarea rows={rows} maxLength={2000} value={key === 'happened' ? happened.slice(0, 2000) : gate.why} disabled={state.busy} aria-label={label} placeholder={placeholder} onChange={event => set({ [key]: event.target.value })} />;
  async function finish() {
    const { decision, held, why } = gate;
    if (!decision) return;
    // The results stay with their steps, so only what was written besides them is kept here. A rule whose
    // time has not come is left out.
    const guards = rules.flatMap(({ rule, traitId }) => held[rule] === 'kept' || held[rule] === 'lost' ? [{ text: rule, kept: held[rule], traitId }] : []);
    const data: Gate = { happened: happened.trim() === results ? '' : happened, guards, decision, why };
    if (await state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'gate', data }, stage ? { milestoneId: stage.id } : {}))) onDecided(decision);
  }
  const titles = { happened: stage ? t('{0}: is it there? What exactly do you have now?', stage.title) : t('What exactly do you have now?'), held: t('Did you do what they do?'), decision: t('Go on, change direction, make it smaller, or stop?') };
  return <Questions label={t('Crossing')} busy={state.busy} error={state.error} finish={gate.decision ? t(decisionText[gate.decision]) : t('Decide')} onFinish={() => void finish()} onClose={onClose} {...(stage ? { closeLabel: t('Not yet, more steps') } : {})} items={[
    { key: 'happened', title: titles.happened, hint: t(results ? 'These are the results you wrote down. Add what is missing.' : stage ? 'A stage is over when you have what it is named after, not when its steps run out.' : 'Things and numbers, no judgement.'), body: <>
      {area('happened', titles.happened, t('For example: three books read, 42 notes'), Math.min(8, results.split('\n').length + 1))}
      {recall(t('Effort'), effortLine(view, today))}</> },
    ...(rules.length ? [{ key: 'held', title: titles.held, hint: t('Honestly. It is counted at the line of the persona.'), body: <>{rules.map(({ rule, persona }) => <div className="held" key={rule}><p>{doesText(persona, rule)}{drifts(view, rule) > 0 && <small>{t(drifts(view, rule) === 1 ? 'drifted once' : 'drifted {0} times', drifts(view, rule))}</small>}</p>
      <Pick label={rule} value={gate.held[rule] ?? null} onChange={kept => set({ held: { ...gate.held, [rule]: kept } })} options={[['kept', t(keptText.kept)], ['lost', t(keptText.lost)], ['later', t('Its time has not come')]]} /></div>)}</> }] : []),
    { key: 'decision', title: titles.decision, hint: t('What is spent is spent. Would you begin it today?'), ready: !!gate.decision, body: <>
      {recall(t('Goal'), answers?.want ?? '')}{recall(t('The life you want'), answers ? lifeLine(answers) : '')}
      {gate.decision && gate.decision !== 'go' && tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. The direction has hardly been tried.')}</p>}
      <Pick label={t('Decision')} value={gate.decision} onChange={decision => set({ decision })} options={DECISIONS.map(key => [key, t(decisionText[key])] as const)} />
      <label className="question-field"><span>{t('Which fact speaks for it?')}</span>{area('why', t('Which fact speaks for it?'), t('A fact, not a feeling: two of three friends listened to the end'))}</label></> },
  ]} />;
}

interface Judged { seen: string; holds: 'yes' | 'no' | null; learn: Learned | null }
// One guess beside what came. What came true can become a line of a persona with one click.
function GuessRow({ guess, judged, names, disabled, onChange }: { guess: Guess; judged: Judged; names: string[]; disabled: boolean; onChange(part: Partial<Judged>): void }) {
  const { seen, holds, learn } = judged;
  return <section className="item" aria-label={guessText(guess)}><p>{guessText(guess)}</p>
    <label className="sentence-line"><span>{t('What came')}</span><input maxLength={500} value={seen} disabled={disabled} placeholder={guess.sign} onChange={event => onChange({ seen: event.target.value, ...(learn ? { learn: { ...learn, proof: event.target.value } } : {}) })} /></label>
    <Pick label={t('Did it come true?')} value={holds} disabled={disabled} onChange={value => onChange({ holds: value, ...(value === 'yes' ? {} : { learn: null }) })} options={[['yes', t('It came true')], ['no', t('It did not come true')]]} />
    {holds === 'yes' && <label className="learn-toggle"><input type="checkbox" checked={!!learn} disabled={disabled} onChange={event => onChange({ learn: event.target.checked ? { persona: names[0] ?? '', text: guess.act, proof: seen || guess.sign } : null })} />{t('Make it a line of a persona: seen to work')}</label>}
    {learn && <LearnedLine item={learn} names={names} disabled={disabled} onChange={item => onChange({ learn: item })} />}
  </section>;
}
// Someone the project needed, beside what they really did.
function OtherRow({ other, judged, disabled, onChange }: { other: Other; judged: Judged; disabled: boolean; onChange(part: Partial<Judged>): void }) {
  return <section className="item" aria-label={otherText(other)}><p>{otherText(other)}</p>
    <label className="sentence-line"><span>{t('What they did')}</span><input maxLength={500} value={judged.seen} disabled={disabled} onChange={event => onChange({ seen: event.target.value })} /></label>
    <Pick label={t('Did it go as you guessed?')} value={judged.holds} disabled={disabled} onChange={value => onChange({ holds: value })} options={[['yes', t('It came true')], ['no', t('It did not come true')]]} />
  </section>;
}
function LearnedLine({ item, names, disabled, onChange, onRemove }: { item: Learned; names: string[]; disabled: boolean; onChange(item: Learned): void; onRemove?: () => void }) {
  return <div className="learned-line"><PersonaInput value={item.persona} names={names} label={t('Persona')} disabled={disabled} onChange={persona => onChange({ ...item, persona })} />
    <input maxLength={250} value={item.text} disabled={disabled} aria-label={t('What they do')} placeholder={t('What they do: a verb first')} onChange={event => onChange({ ...item, text: event.target.value })} />
    {onRemove && <button type="button" className="icon-button" disabled={disabled} aria-label={t('Delete {0}', item.text || t('What they do'))} title={t('Delete')} onClick={onRemove}><CloseIcon /></button>}</div>;
}

// The review at the end: what was written before the start, beside what came.
export function ReviewQuestions({ view, today, state, onClose }: { view: ProjectView; today: string; state: ProjectController; onClose(): void }) {
  const answers = view.book?.lockedAt ? view.book.answers : null, names = namesOf(view), before = verdictsOf(view.log);
  const [review, setReview] = useState<Pick<Review, 'happened' | 'met' | 'feeling'> & { helped: NonNullable<Review['helped']> | null; deaths: string[]; own: string[]; learned: Learned[]; guesses: Record<string, Judged> }>(
    { happened: '', met: null, feeling: '', helped: null, deaths: [], own: [''], learned: [], guesses: {} });
  const set = (part: Partial<typeof review>) => setReview(old => ({ ...old, ...part }));
  const guesses = answers?.guesses ?? [], others = answers?.others ?? [], judgedOf = (id: string): Judged => review.guesses[id] ?? { seen: before[id]?.seen ?? '', holds: before[id] ? before[id].holds ? 'yes' : 'no' : null, learn: null };
  const area = (key: 'happened' | 'feeling', label: string, rows: number, placeholder = '') => <textarea rows={rows} maxLength={4000} value={review[key]} disabled={state.busy} aria-label={label} placeholder={placeholder} onChange={event => set({ [key]: event.target.value })} />;
  const blank: Learned = { persona: names[0] ?? '', text: '', proof: '' }, lines = review.learned.length ? review.learned : [blank];
  const deaths = [...new Set([...(answers?.deaths ?? []).map(death => death.text), ...view.log.flatMap(entry => entry.kind === 'addition' && entry.data.rule !== undefined ? [entry.data.text] : [])])];
  const titles = { happened: t('Is it done? What is there now?'), guesses: t('What you expected, beside what came'), others: t('Who it needed: did they do it, for the reason you guessed?'), deaths: t('Where did it die, or nearly?'), learned: t('What did they teach you? New lines for a persona'), helped: t('Did it really help towards the life you want?'), feeling: t('How does it feel, and what does it leave you?') };
  function finish() {
    const learned = [...guesses.map(guess => judgedOf(guess.id).learn), ...review.learned].filter(item => !!item?.persona.trim() && !!item.text.trim()) as Learned[];
    const data: Review = { happened: review.happened, met: review.met, feeling: review.feeling, helped: review.helped, deaths: [...review.deaths, ...review.own.map(text => text.trim()).filter(Boolean)].slice(0, 12),
      verdicts: [...guesses, ...others].flatMap(guess => { const { seen, holds } = judgedOf(guess.id); return holds ? [{ guess: guess.id, seen: seen.trim(), holds: holds === 'yes' }] : []; }),
      learned: learned.filter((item, index) => learned.findIndex(other => sameText(other.persona, item.persona) && sameText(other.text, item.text)) === index) };
    void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'review', data }), 'The book is closed.').then(saved => { if (saved) onClose(); });
  }
  return <Questions label={t('Looking back')} busy={state.busy} error={state.error} finish={t('Close the book')} onClose={onClose} onFinish={finish} items={[
    { key: 'happened', title: titles.happened, body: <>{recall(t('Goal'), answers?.want ?? '')}
      <Pick label={titles.happened} value={review.met} onChange={met => set({ met })} options={(['done', 'part', 'not'] as const).map(key => [key, t(metText[key])] as const)} />
      {area('happened', titles.happened, 3, t('What there is now, in things and numbers'))}{recall(t('Effort'), effortLine(view, today))}</> },
    ...(guesses.length ? [{ key: 'guesses', title: titles.guesses, hint: t('One time proves nothing. Several projects together become your own experience.'), body: <>
      {tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. Do not judge the direction yet.')}</p>}
      <div className="item-list">{guesses.map(guess => <GuessRow key={guess.id} guess={guess} judged={judgedOf(guess.id)} names={names} disabled={state.busy} onChange={part => set({ guesses: { ...review.guesses, [guess.id]: { ...judgedOf(guess.id), ...part } } })} />)}</div></> }] : []),
    ...(others.length ? [{ key: 'others', title: titles.others, hint: t('What they really did and said. Before, it was only your guess.'), body:
      <div className="item-list">{others.map(other => <OtherRow key={other.id} other={other} judged={judgedOf(other.id)} disabled={state.busy} onChange={part => set({ guesses: { ...review.guesses, [other.id]: { ...judgedOf(other.id), ...part } } })} />)}</div> }] : []),
    { key: 'deaths', title: titles.deaths, hint: t('Tick what came, or came close. Add what nobody foresaw.'), body: <>
      {deaths.length > 0 && <div className="chip-row" role="group" aria-label={titles.deaths}>{deaths.map(death => <button key={death} type="button" className={'chip ' + (review.deaths.includes(death) ? 'selected' : '')} aria-pressed={review.deaths.includes(death)} disabled={state.busy}
        onClick={() => set({ deaths: review.deaths.includes(death) ? review.deaths.filter(item => item !== death) : [...review.deaths, death] })}>{death}</button>)}</div>}
      <ListEditor rows={review.own} label={t('Something nobody foresaw')} add={t('One more')} placeholder={index => index ? '' : t('Something nobody foresaw')} disabled={state.busy} onChange={own => set({ own })} /></> },
    { key: 'learned', title: titles.learned, hint: t('What did you see work that the next project should begin with?'), body: <>
      {recall(t('You held on to'), answers ? answerLines('holds', answers).join('\n') : '')}
      <div className="item-list">{lines.map((item, index) => <LearnedLine key={index} item={item} names={names} disabled={state.busy} onChange={next => set({ learned: lines.map((line, place) => place === index ? next : line) })}
        {...(lines.length > 1 ? { onRemove: () => set({ learned: lines.filter((_, place) => place !== index) }) } : {})} />)}
        {lines.length < 8 && <button type="button" className="add-row" disabled={state.busy} onClick={() => set({ learned: [...lines, { ...blank, persona: lines.at(-1)!.persona }] })}><PlusIcon />{t('Another line')}</button>}</div></> },
    ...(answers?.life === 'yes' ? [{ key: 'helped', title: titles.helped, body: <>{recall(t('You expected'), lifeLine(answers))}
      <Pick label={titles.helped} value={review.helped} onChange={helped => set({ helped })} options={HELPED.map(key => [key, t(helpedText[key])] as const)} /></> }] : []),
    { key: 'feeling', title: titles.feeling, hint: t('For you alone. A few honest lines are worth more than a report.'), body: area('feeling', titles.feeling, 5) },
  ]} />;
}
