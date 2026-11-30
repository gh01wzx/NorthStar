import { parseNoteState } from '../shared/notes.ts';
import type { AiApp, NoteKind, NoteState, Suggestion } from '../shared/notes.ts';
import { parseProjectView } from '../shared/project-codec.ts';
import type { ProjectView } from '../shared/projects.ts';

async function request(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch('/api/' + path, body === undefined ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const payload: unknown = await response.json().catch(() => null);
  const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  if (!response.ok) throw new Error(typeof record.error === 'string' ? record.error : 'Could not reach the local service.');
  return record;
}
// What the owner wrote or chose: stages of a project, steps of a stage, or parts of a step.
export type NewItem = Partial<Suggestion> & { title: string };
export const readNote = async (kind: NoteKind, id: string): Promise<NoteState> => parseNoteState(await request(`notes/${kind}/${id}`));
export const prepareNote = async (kind: NoteKind, id: string, text: string): Promise<NoteState> => parseNoteState(await request(`notes/${kind}/${id}/prepare`, { text }));
export const openNote = async (kind: NoteKind, id: string, app: AiApp, prompt: string) => (await request(`notes/${kind}/${id}/open`, { app, prompt })).opened === true;
export const applyNote = async (kind: NoteKind, id: string, items: NewItem[]): Promise<ProjectView> => parseProjectView((await request(`notes/${kind}/${id}/apply`, { items })).view);
export const closeNote = async (kind: NoteKind, id: string): Promise<NoteState> => parseNoteState(await request(`notes/${kind}/${id}/close`, {}));
export const workOnTicket = async (id: string, app: AiApp, text: string, prompt: string) => {
  const { opened, view } = await request(`project-tickets/${id}/work`, { app, text, prompt });
  return { opened: opened === true, view: parseProjectView(view) };
};
export const putIntoToday = async (id: string): Promise<ProjectView> => parseProjectView((await request(`project-tickets/${id}/today`, {})).view);
export const askInAiFolder = async (app: AiApp, prompt: string) => (await request('ai-folder/ask', { app, prompt })).opened === true;
// Whether the desktop app filled the clipboard. In a browser the page does it itself.
export const copyText = async (text: string) => (await request('notes/copy', { text })).copied === true;
// How a note was handed over: filled in, copied with the app open, or copied only.
export type Handed = 'filled' | 'paste' | 'copy' | 'no';
export async function openChat(app: AiApp, text: string): Promise<Handed> {
  const { opened, filled, copied } = await request('notes/chat', { app, text });
  return filled ? 'filled' : copied ? opened ? 'paste' : 'copy' : 'no';
}
// Only after a click: what the clipboard holds. Empty outside the desktop app.
export async function readClipboard(): Promise<string> {
  const { text } = await request('notes/paste', {});
  return typeof text === 'string' ? text : '';
}
