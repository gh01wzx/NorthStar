// A note is what FocusFlow hands to the owner's own AI app. FocusFlow never calls a model: it fills in
// the note, the owner sends it, and the answer comes back as text that only suggests.

export const AI_APPS = ['claude', 'chatgpt'] as const;
export type AiApp = typeof AI_APPS[number];
export const isAiApp = (value: unknown): value is AiApp => AI_APPS.includes(value as AiApp);

// The system refuses longer links on Windows, so a longer note is copied, or is a file the link names.
export const LINK_LIMIT = 2000;
// Opens a new session in a folder with the prompt filled in. Neither app sends it by itself, and
// neither link can choose a model, so both stay with the owner.
export function appLink(app: AiApp, prompt: string, folder: string): string {
  const text = encodeURIComponent(prompt), path = encodeURIComponent(folder);
  return app === 'claude' ? `claude://code/new?q=${text}&folder=${path}` : `codex://threads/new?prompt=${text}&path=${path}`;
}
// An ordinary conversation, without a folder or a project to clean up later. Only Claude documents such a link.
export const chatLink = (app: AiApp, text = ''): string | null => app === 'claude' ? 'claude://claude.ai/new' + (text ? '?q=' + encodeURIComponent(text) : '') : null;

// ---- Thinking a project through ----

// What an answer is about: the stages of a project, the steps of a stage, or the parts of a step.
export const NOTE_KINDS = ['project', 'stage', 'ticket'] as const;
export type NoteKind = typeof NOTE_KINDS[number];
// At most this many come back at once: a short list gets read. The rest is cut later.
export const SPLIT_LIMIT = 7;
export interface Suggestion { title: string; note: string; done: string; first: string; minutes: number | null; coding: boolean }
export interface Answer {
  items: Suggestion[];
  // Parts that could not be used, shown as they came.
  rest: string;
}
export const ANSWER_LIMIT = 200_000;

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max).trim() : '';
const oneLine = (value: unknown) => clean(value, 1000).replace(/\s+/g, ' ').slice(0, 200).trim();
function suggestion(value: unknown): Suggestion | null {
  const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : typeof value === 'string' ? { title: value } : {};
  const title = oneLine(item.title), minutes = Math.round(Number(item.minutes));
  return title ? { title, note: clean(item.note, 2000), done: clean(item.done, 2000), first: clean(item.first, 500),
    minutes: minutes >= 1 && minutes <= 600 ? minutes : null, coding: item.coding === true } : null;
}
// Every stretch of text that may be JSON: the whole, each fenced block, and the widest braces.
function candidates(text: string): string[] {
  const fenced = [...text.matchAll(/```[a-z]*\s*\n([\s\S]*?)```/gi)].map(match => match[1]!).reverse();
  const widest = ([['{', '}'], ['[', ']']] as const).map(([from, to]) => text.slice(text.indexOf(from), text.lastIndexOf(to) + 1));
  return [text, ...fenced, ...widest].filter(part => /^\s*[[{]/.test(part));
}
function listed(text: string): string[] {
  return text.split('\n').flatMap(line => /^\s*(?:[-*\u2022]|\d{1,2}[.)\u3001\uff0e])\s*(?:\[[ xX]?\]\s*)?(.+)$/.exec(line)?.[1] ?? []).map(line => line.replace(/\*\*|__|`/g, '').trim()).filter(Boolean);
}
function entries(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const object = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return (['steps', 'stages', 'tickets', 'items'].map(key => object[key]).find(Array.isArray) as unknown[] | undefined) ?? [];
}
// Reads as much of an answer as it can: JSON anywhere in the text, or else a plain list. Whatever is
// left over is returned as text and never acted on.
export function readAnswer(text: string): Answer {
  const whole = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').slice(0, ANSWER_LIMIT);
  for (const part of candidates(whole)) {
    let value: unknown;
    try { value = JSON.parse(part); } catch { continue; }
    const found = entries(value), read = found.map(suggestion), used = read.filter((item): item is Suggestion => !!item);
    if (!used.length) continue;
    return { items: used.slice(0, SPLIT_LIMIT),
      rest: [...found.filter((_, index) => !read[index]).map(item => JSON.stringify(item)), ...used.slice(SPLIT_LIMIT).map(item => item.title)].join('\n').slice(0, 4000) };
  }
  const lines = listed(whole);
  return { items: lines.slice(0, SPLIT_LIMIT).flatMap(line => suggestion(line) ?? []), rest: lines.length ? lines.slice(SPLIT_LIMIT).join('\n').slice(0, 4000) : whole.trim().slice(0, 4000) };
}

export interface NoteState {
  // The note waiting for an answer, if any, and what its folder holds so far.
  note: { id: string; createdAt: string; folder: string } | null;
  answer: Answer | null;
}
export function parseNoteState(value: unknown): NoteState {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const note = item.note as NoteState['note'], answer = item.answer as Answer | null;
  if (note !== null && (!note || typeof note.id !== 'string' || typeof note.createdAt !== 'string' || typeof note.folder !== 'string')
    || answer !== null && (!answer || !Array.isArray(answer.items) || typeof answer.rest !== 'string')) throw new Error('Could not read this note.');
  return { note, answer };
}
