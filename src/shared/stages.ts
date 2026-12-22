// How stages belong to each other. What a stage is made of comes before it; a stage that belongs to no other
// is a part of the project itself. Together they are all of it.
export interface Nested { id: string; parent?: string | null }

// The stage another one belongs to. One that is gone, or a circle, counts as none.
export function parentOf<Stage extends Nested>(stages: readonly Stage[], stage: Stage): Stage | null {
  const find = (id: string | null | undefined) => id ? stages.find(item => item.id === id) ?? null : null;
  const first = find(stage.parent), seen = new Set<string>();
  for (let at = first; at && !seen.has(at.id); at = find(at.parent)) {
    if (at.id === stage.id) return null;
    seen.add(at.id);
  }
  return first;
}
// What a stage is made of, in order. With null, what the project itself is made of.
export const partsOf = <Stage extends Nested>(stages: readonly Stage[], id: string | null): Stage[] =>
  stages.filter(stage => (parentOf(stages, stage)?.id ?? null) === id);
// The order the stages are done in: first what a stage is made of, then the stage itself.
export function inOrder<Stage extends Nested>(stages: readonly Stage[]): Stage[] {
  const walk = (id: string | null): Stage[] => partsOf(stages, id).flatMap(stage => [...walk(stage.id), stage]);
  return walk(null);
}
// The stages a stage may belong to: any but itself and what it is made of.
export function ownersFor<Stage extends Nested>(stages: readonly Stage[], id: string): Stage[] {
  const inside = (stage: Stage): boolean => { const up = parentOf(stages, stage); return stage.id === id || !!up && inside(up); };
  return stages.filter(stage => !inside(stage));
}
// Takes one stage out. What it was made of belongs to the next one up.
export function without<Stage extends Nested>(stages: readonly Stage[], id: string): Stage[] {
  const gone = stages.find(stage => stage.id === id), up = gone ? parentOf(stages, gone)?.id ?? null : null;
  return inOrder(stages.filter(stage => stage.id !== id).map(stage => stage.parent === id ? { ...stage, parent: up } : stage));
}
// One place earlier or later among the stages that belong to the same one, together with what it is made of.
export function moved<Stage extends Nested>(stages: readonly Stage[], id: string, by: number): Stage[] {
  const stage = stages.find(item => item.id === id);
  if (!stage) return [...stages];
  const beside = partsOf(stages, parentOf(stages, stage)?.id ?? null), other = beside[beside.indexOf(stage) + by];
  return inOrder(other ? stages.map(item => item === stage ? other : item === other ? stage : item) : stages);
}
