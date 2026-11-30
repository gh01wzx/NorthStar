import { parseNoteState } from '../shared/notes.ts';
import type { AiApp, NoteState, SuggestedTicket } from '../shared/notes.ts';
import { parseProjectView } from '../shared/project-codec.ts';
import type { ProjectView } from '../shared/projects.ts';

export type NoteKind = 'project' | 'ticket';
async function request(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch('/api/' + path, body === undefined ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const payload: unknown = await response.json().catch(() => null);
  const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  if (!response.ok) throw new Error(typeof record.error === 'string' ? record.error : 'Could not reach the local service.');
  return record;
}
interface SplitChoice { tickets: SuggestedTicket[]; milestoneId?: string; milestone?: string }
export const readNote = async (kind: NoteKind, id: string): Promise<NoteState> => parseNoteState(await request(`notes/${kind}/${id}`));
export const prepareNote = async (kind: NoteKind, id: string, text: string): Promise<NoteState> => parseNoteState(await request(`notes/${kind}/${id}/prepare`, { text }));
export const openNote = async (kind: NoteKind, id: string, app: AiApp, prompt: string) => (await request(`notes/${kind}/${id}/open`, { app, prompt })).opened === true;
export const applyNote = async (kind: NoteKind, id: string, choice: SplitChoice): Promise<ProjectView> => parseProjectView((await request(`notes/${kind}/${id}/apply`, choice)).view);
export const closeNote = async (kind: NoteKind, id: string): Promise<NoteState> => parseNoteState(await request(`notes/${kind}/${id}/close`, {}));
export const workOnTicket = async (id: string, app: AiApp, text: string, prompt: string) => {
  const { opened, view } = await request(`project-tickets/${id}/work`, { app, text, prompt });
  return { opened: opened === true, view: parseProjectView(view) };
};
export const putIntoToday = async (id: string): Promise<ProjectView> => parseProjectView((await request(`project-tickets/${id}/today`, {})).view);
export const askInAiFolder = async (app: AiApp, prompt: string) => (await request('ai-folder/ask', { app, prompt })).opened === true;
// Whether the desktop app filled the clipboard. In a browser the page does it itself.
export const copyText = async (text: string) => (await request('notes/copy', { text })).copied === true;
