import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import type { Kept } from '../shared/book.ts';
import type { Persona, Trait } from '../shared/personas.ts';

// SQL for personas, the lines that say what they do, and the life the owner wants.
export function createPersonaRepository(db: WorkspaceDatabase) {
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
