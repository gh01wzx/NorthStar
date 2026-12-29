import { t } from '../workspace/locale.ts';
import { Loading } from '../workspace/Loading.tsx';
import { useEffect, useRef, useState } from 'react';
import { createSelfClient } from '../../src/client/self.ts';
import type { Persona, Self, Trait } from '../../src/shared/personas.ts';
import type { Project } from '../../src/shared/projects.ts';
import { ArrowDownIcon, ChevronIcon, CloseIcon, PencilIcon, UndoIcon } from '../today/components/Icons.tsx';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { AddRow } from './components/ListEditor.tsx';
import { traitNote } from './components/HoldList.tsx';
import { ProjectNavigation } from './components/ProjectNavigation.tsx';
import { projectClient } from './useProject.ts';

const client = createSelfClient();
const SAVE_AFTER = 900;
export type SelfPage = 'personas' | 'life';

// The pages of the owner that belong to no single project.
export function SelfPages({ page, onWorkspaceChange, onHome, onPage, onProject, onNewProject }: WorkspaceProps & { page: SelfPage; onHome(): void; onPage(page: SelfPage): void; onProject(id: string): void; onNewProject(): void }) {
  const [projects, setProjects] = useState<Project[]>();
  const [self, setSelf] = useState<Self | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  async function load() {
    try {
      const [view, next] = await Promise.all([projectClient.read(), client.read()]);
      if (mounted.current) { setProjects(view.projects); setSelf(next); setError(''); }
    } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not load projects.'); }
  }
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; }; }, []);
  // What saves itself while the owner writes switches nothing off: that would make the page flash.
  async function run(work: () => Promise<Self>, quiet = false): Promise<boolean> {
    if (!quiet) setBusy(true);
    setError('');
    try { const next = await work(); if (mounted.current) setSelf(next); return true; }
    catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); return false; }
    finally { if (!quiet && mounted.current) setBusy(false); }
  }
  return <WorkspaceShell workspace="projects" busy={busy} onWorkspaceChange={onWorkspaceChange}
    navigation={<ProjectNavigation projects={projects ?? (error ? [] : undefined)} page={page} busy={false} onOverview={onHome} onPage={onPage} onProject={onProject} onNewProject={onNewProject} />}>
    <main className="project-main">
      <header className="page-header"><h1>{t(page === 'personas' ? 'Personas' : 'Ideal life')}</h1></header>
      {error && <div role="alert" className="error">{t(error)}{!self && <button onClick={() => void load()}>{t('Retry')}</button>}</div>}
      {!self ? !error && <Loading label={t('Loading projects.')} />
        : page === 'personas' ? <Personas personas={self.personas} busy={busy} run={run} /> : <Life text={self.life} run={work => run(work, true)} />}
    </main>
  </WorkspaceShell>;
}

function Personas({ personas, busy, run }: { personas: Persona[]; busy: boolean; run(work: () => Promise<Self>): Promise<boolean> }) {
  return <>
    <p className="page-note">{t('Who you work like, and what they do. Projects end; these lines stay, and each project adds some.')}</p>
    {personas.map(persona => <PersonaCard key={persona.id} persona={persona} busy={busy} run={run} />)}
    <section className="persona-card glass"><AddRow label={t('A new persona')} busy={busy} onAdd={name => run(() => client.addPersona(name))} /></section>
  </>;
}
function PersonaCard({ persona, busy, run }: { persona: Persona; busy: boolean; run(work: () => Promise<Self>): Promise<boolean> }) {
  const [name, setName] = useState<string | null>(null);
  const [away, setAway] = useState(false);
  const active = persona.traits.filter(trait => !trait.retiredAt), retired = persona.traits.filter(trait => trait.retiredAt);
  return <section className="persona-card glass" aria-label={persona.name}>
    {name === null ? <header className="card-top"><h2>{persona.name}<span>{t(active.length === 1 ? '{0} line' : '{0} lines', active.length)}</span></h2>
      <div className="card-tools"><button type="button" className="icon-button" disabled={busy} aria-label={t('Edit {0}', persona.name)} title={t('Edit')} onClick={() => setName(persona.name)}><PencilIcon /></button>
        {!persona.traits.length && <button type="button" className="icon-button" disabled={busy} aria-label={t('Delete {0}', persona.name)} title={t('Delete')} onClick={() => void run(() => client.removePersona(persona.id))}><CloseIcon /></button>}</div></header>
      : <LineForm value={name} max={60} label={t('Name of the persona')} busy={busy} onCancel={() => setName(null)} onSave={text => run(() => client.renamePersona(persona.id, text)).then(saved => { if (saved) setName(null); })} />}
    {active.length > 0 && <ul className="trait-list">{active.map(trait => <TraitRow key={trait.id} trait={trait} busy={busy} run={run} />)}</ul>}
    <AddRow label={t('Something else they do')} busy={busy} onAdd={text => run(() => client.addTrait(persona.id, text.slice(0, 250)))} />
    {retired.length > 0 && <><button type="button" className="more-toggle" aria-expanded={away} onClick={() => setAway(!away)}><span>{t('Set aside ({0})', retired.length)}</span><ChevronIcon /></button>
      {away && <ul className="trait-list">{retired.map(trait => <TraitRow key={trait.id} trait={trait} busy={busy} run={run} />)}</ul>}</>}
  </section>;
}
function TraitRow({ trait, busy, run }: { trait: Trait; busy: boolean; run(work: () => Promise<Self>): Promise<boolean> }) {
  const [editing, setEditing] = useState(false), away = !!trait.retiredAt;
  if (editing) return <li><LineForm value={trait.text} max={250} label={t('What they do')} busy={busy} onCancel={() => setEditing(false)} onSave={text => run(() => client.editTrait(trait.id, text)).then(saved => { if (saved) setEditing(false); })} /></li>;
  return <li data-proven={!!trait.proof}><p>{trait.text}<small>{traitNote(trait)}{trait.source && ' · ' + t('from {0}', trait.source)}</small></p>
    <button type="button" className="icon-button" disabled={busy} aria-label={t('Edit {0}', trait.text)} title={t('Edit')} onClick={() => setEditing(true)}><PencilIcon /></button>
    <button type="button" className="icon-button" disabled={busy} aria-label={t(away ? 'Bring back {0}' : 'Set aside {0}', trait.text)} title={t(away ? 'Bring back' : 'Set aside')} onClick={() => void run(() => client.retireTrait(trait.id, !away))}>{away ? <UndoIcon /> : <ArrowDownIcon />}</button></li>;
}
function LineForm({ value, max, label, busy, onSave, onCancel }: { value: string; max: number; label: string; busy: boolean; onSave(text: string): Promise<void>; onCancel(): void }) {
  const [text, setText] = useState(value);
  return <form className="row" onSubmit={event => { event.preventDefault(); if (text.trim()) void onSave(text.trim()); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } }}>
    <input value={text} maxLength={max} autoFocus disabled={busy} aria-label={label} onChange={event => setText(event.target.value)} />
    <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>{t('Cancel')}</button><button className="secondary-button" disabled={busy || !text.trim()}>{t('Save')}</button>
  </form>;
}

// A blank page for now. What is written shows beside the question whether a project helps towards it.
function Life({ text, run }: { text: string; run(work: () => Promise<Self>): Promise<boolean> }) {
  const [value, setValue] = useState(text);
  const [saved, setSaved] = useState(false);
  const draft = useRef(value), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = () => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current); timer.current = undefined;
    void run(() => client.saveLife(draft.current)).then(done => setSaved(done));
  };
  useEffect(() => save, []);
  return <section className="life-page glass" aria-label={t('Ideal life')}>
    <textarea rows={14} maxLength={20_000} value={value} aria-label={t('The life you want')} placeholder={[t('An ordinary day in it, from morning to evening.'), t('Who is around you?'), t('What do you never have to do again?')].join('\n')}
      onChange={event => { draft.current = event.target.value; setValue(event.target.value); setSaved(false); clearTimeout(timer.current); timer.current = setTimeout(save, SAVE_AFTER); }} onBlur={save} />
    <p className="review-note" role="status">{t(saved ? 'Saved.' : 'In your own words, changed whenever you like. It shows beside the question about it in every new project.')}</p>
  </section>;
}
