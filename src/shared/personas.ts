// Who the owner works like, and what such a person does. Projects end; these lines stay and grow.

export interface Trait {
  id: string;
  text: string;
  // What was seen when it was tried. Empty while it is only thought.
  proof: string;
  // The project it came from, by the name it had then. Empty when it was written here.
  source: string;
  // How often it was held at a crossing, and how often not.
  kept: number; lost: number;
  // Set aside: it is offered to no new project, and stays where it was used.
  retiredAt: string | null;
  createdAt: string;
}
export interface Persona { id: string; name: string; traits: Trait[]; createdAt: string }
// What belongs to the owner and to no single project.
export interface Self { personas: Persona[]; life: string }

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
function isTrait(value: unknown): value is Trait {
  const item = record(value);
  return ['id', 'text', 'proof', 'source', 'createdAt'].every(key => typeof item[key] === 'string') && Number.isInteger(item.kept) && Number.isInteger(item.lost)
    && (item.retiredAt === null || typeof item.retiredAt === 'string');
}
export function isPersonas(value: unknown): value is Persona[] {
  return Array.isArray(value) && value.map(record).every(item => ['id', 'name', 'createdAt'].every(key => typeof item[key] === 'string') && Array.isArray(item.traits) && item.traits.every(isTrait));
}
export function parseSelf(value: unknown): Self {
  const { personas, life } = record(value);
  if (!isPersonas(personas) || typeof life !== 'string') throw new Error('Could not read your personas.');
  return { personas, life };
}
// The lines a new project can choose from: what was seen to work comes first.
export const activeTraits = (persona: Persona): Trait[] => persona.traits.filter(trait => !trait.retiredAt).sort((a, b) => Number(!!b.proof) - Number(!!a.proof));
export const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
