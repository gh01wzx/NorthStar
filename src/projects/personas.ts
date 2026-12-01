import type { DatabaseSync } from 'node:sqlite';
import type { Kept, Learned } from '../shared/book.ts';
import { sameText } from '../shared/personas.ts';
import type { Persona, Self, Trait } from '../shared/personas.ts';
import type { ProjectTransaction } from './service.ts';
import { ProjectInputError, ProjectNotFoundError } from './validation.ts';

// SQL for personas, the lines that say what they do, and the life the owner wants.
export function createPersonaRepository(db: DatabaseSync) {
  const personas = db.prepare('SELECT id,name,created_at AS createdAt FROM personas ORDER BY created_at,rowid');
  const traits = db.prepare('SELECT id,persona_id AS personaId,text,proof,source,kept,lost,retired_at AS retiredAt,created_at AS createdAt FROM persona_traits ORDER BY created_at,rowid');
  return {
    list(): Persona[] {
      const all = traits.all() as unknown as (Trait & { personaId: string })[];
      return (personas.all() as unknown as Omit<Persona, 'traits'>[]).map(persona => ({ ...persona, traits: all.filter(trait => trait.personaId === persona.id).map(({ personaId: _of, ...trait }) => trait) }));
    },
    life: () => String(db.prepare('SELECT text FROM ideal_life WHERE id=1').get()?.text ?? ''),
    saveLife(text: string, at: string) { db.prepare('INSERT INTO ideal_life(id,text,saved_at) VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET text=?1,saved_at=?2').run(text, at); },
    insert(id: string, name: string, at: string) { db.prepare('INSERT INTO personas(id,name,created_at) VALUES(?,?,?)').run(id, name, at); },
    rename(id: string, name: string) { db.prepare('UPDATE personas SET name=? WHERE id=?').run(name, id); },
    remove(id: string) { db.prepare('DELETE FROM personas WHERE id=?').run(id); },
    insertTrait(personaId: string, id: string, text: string, proof: string, source: string, at: string) {
      db.prepare('INSERT INTO persona_traits(id,persona_id,text,proof,source,created_at) VALUES(?,?,?,?,?,?)').run(id, personaId, text, proof, source, at);
    },
    editTrait(id: string, value: Pick<Trait, 'text' | 'proof' | 'retiredAt'>) { db.prepare('UPDATE persona_traits SET text=?,proof=?,retired_at=? WHERE id=?').run(value.text, value.proof, value.retiredAt, id); },
    count(id: string, kept: Kept) { db.prepare(`UPDATE persona_traits SET ${kept === 'kept' ? 'kept=kept' : 'lost=lost'}+1 WHERE id=?`).run(id); },
  };
}

export function createPersonas(repository: ReturnType<typeof createPersonaRepository>, transaction: ProjectTransaction, nextId: () => string) {
  const view = (): Self => ({ personas: repository.list(), life: repository.life() });
  function line(input: unknown, key: string, max: number, problem: string): string {
    const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined;
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new ProjectInputError(problem);
    return value.trim();
  }
  const nameOf = (input: unknown) => line(input, 'name', 60, 'Give the persona a name of 1 to 60 characters.');
  const textOf = (input: unknown) => line(input, 'text', 250, 'Write what they do in 1 to 250 characters.');
  const byName = (name: string) => repository.list().find(persona => sameText(persona.name, name));
  function find(id: string): Persona {
    const persona = repository.list().find(item => item.id === id);
    if (!persona) throw new ProjectNotFoundError('This persona is gone.');
    return persona;
  }
  function findTrait(id: string): { persona: Persona; trait: Trait } {
    for (const persona of repository.list()) {
      const trait = persona.traits.find(item => item.id === id);
      if (trait) return { persona, trait };
    }
    throw new ProjectNotFoundError('This line is gone.');
  }
  // These two run inside the transaction of a project that uses them.
  function ensure(name: string, at: string): string {
    const known = byName(name);
    if (known) return known.id;
    const id = nextId();
    repository.insert(id, name.trim(), at);
    return id;
  }
  // A line that is known already is used again; what was seen of it is added.
  function learn({ persona, text, proof }: Learned, source: string, at: string): string {
    const personaId = ensure(persona, at), known = find(personaId).traits.find(trait => sameText(trait.text, text));
    if (!known) {
      const id = nextId();
      repository.insertTrait(personaId, id, text.trim(), proof.trim(), source, at);
      return id;
    }
    const proofs = [...new Set([...known.proof.split('\n'), proof.trim()].filter(Boolean))].join('\n');
    if (proofs !== known.proof || known.retiredAt) repository.editTrait(known.id, { text: known.text, proof: proofs.slice(0, 2000), retiredAt: null });
    return known.id;
  }
  return {
    view, ensure, learn,
    count: repository.count,
    addPersona: (input: unknown): Self => transaction(now => {
      const name = nameOf(input);
      if (byName(name)) throw new ProjectInputError('There is a persona with this name already.');
      ensure(name, now.toISOString());
      return view();
    }),
    renamePersona: (id: string, input: unknown): Self => transaction(() => {
      const name = nameOf(input), other = byName(name);
      find(id);
      if (other && other.id !== id) throw new ProjectInputError('There is a persona with this name already.');
      repository.rename(id, name);
      return view();
    }),
    // Lines are what this is for, so a persona goes only while it has none.
    removePersona: (id: string): Self => transaction(() => {
      if (find(id).traits.length) throw new ProjectInputError('This persona has lines, so it stays. You can set lines aside.');
      repository.remove(id);
      return view();
    }),
    addTrait: (id: string, input: unknown): Self => transaction(now => {
      const { name } = find(id);
      learn({ persona: name, text: textOf(input), proof: '' }, '', now.toISOString());
      return view();
    }),
    editTrait: (id: string, input: unknown): Self => transaction(() => {
      const { persona, trait } = findTrait(id), text = textOf(input);
      if (persona.traits.some(item => item.id !== id && sameText(item.text, text))) throw new ProjectInputError('This line is there already.');
      repository.editTrait(id, { ...trait, text });
      return view();
    }),
    retireTrait: (id: string, input: unknown): Self => transaction(now => {
      const { trait } = findTrait(id), away = !!input && typeof input === 'object' && 'away' in input && input.away === true;
      repository.editTrait(id, { ...trait, retiredAt: away ? now.toISOString() : null });
      return view();
    }),
    saveLife: (input: unknown): Self => transaction(now => {
      const text = input && typeof input === 'object' ? (input as Record<string, unknown>).text : undefined;
      if (typeof text !== 'string' || text.length > 20_000) throw new ProjectInputError('Keep it within 20000 characters.');
      repository.saveLife(text, now.toISOString());
      return view();
    }),
  };
}
export type Personas = ReturnType<typeof createPersonas>;
