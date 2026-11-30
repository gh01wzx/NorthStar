// A note is what FocusFlow hands to the owner's own AI app. FocusFlow never calls a model: it fills in
// the note, the owner sends it, and the answer comes back as text that only suggests.

export const AI_APPS = ['claude', 'chatgpt'] as const;
export type AiApp = typeof AI_APPS[number];
export const isAiApp = (value: unknown): value is AiApp => AI_APPS.includes(value as AiApp);

// The system refuses longer links on Windows, so a longer note is a file that the link points to.
export const LINK_LIMIT = 2000;
// Opens a new session in a folder with the prompt filled in. Neither app sends it by itself, and
// neither link can choose a model, so both stay with the owner.
export function appLink(app: AiApp, prompt: string, folder: string): string {
  const text = encodeURIComponent(prompt), path = encodeURIComponent(folder);
  return app === 'claude' ? `claude://code/new?q=${text}&folder=${path}` : `codex://threads/new?prompt=${text}&path=${path}`;
}

// ---- Splitting ----

// At most this many tickets come back at once: a short list gets read. A big one is split again later.
export const SPLIT_LIMIT = 7;
export interface SuggestedTicket { title: string; note: string; done: string; coding: boolean; after: number[] }
export interface Answer {
  tickets: SuggestedTicket[];
  // Parts that could not be used, shown as they came.
  rest: string;
}
export const ANSWER_LIMIT = 200_000;

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max).trim() : '';
const oneLine = (value: unknown) => clean(value, 1000).replace(/\s+/g, ' ').slice(0, 200).trim();
function suggestion(value: unknown): SuggestedTicket | null {
  const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : typeof value === 'string' ? { title: value } : {};
  const title = oneLine(item.title);
  if (!title) return null;
  const after = Array.isArray(item.after) ? item.after : [];
  return { title, note: clean(item.note, 2000), done: clean(item.done, 2000), coding: item.coding === true,
    after: [...new Set(after.filter((number): number is number => Number.isInteger(number)))] };
}
// Every stretch of text that may be JSON: the whole, each fenced block, and the widest braces.
function candidates(text: string): string[] {
  const fenced = [...text.matchAll(/```[a-z]*\s*\n([\s\S]*?)```/gi)].map(match => match[1]!).reverse();
  const widest = ([['{', '}'], ['[', ']']] as const).map(([from, to]) => text.slice(text.indexOf(from), text.lastIndexOf(to) + 1));
  return [text, ...fenced, ...widest].filter(part => /^\s*[[{]/.test(part));
}
function listed(text: string): string[] {
  return text.split('\n').flatMap(line => /^\s*(?:[-*•]|\d{1,2}[.)、．])\s*(?:\[[ xX]?\]\s*)?(.+)$/.exec(line)?.[1] ?? []).map(line => line.replace(/\*\*|__|`/g, '').trim()).filter(Boolean);
}
// Links point at other suggestions by number. A link outside the list, to itself or around a circle is dropped.
export function withoutBadLinks<T extends { after: number[] }>(tickets: T[]): T[] {
  const links = tickets.map((ticket, index) => ticket.after.filter(number => number >= 1 && number <= tickets.length && number !== index + 1));
  const reaches = (from: number, to: number, seen = new Set<number>()): boolean => from === to
    || !seen.has(from) && !!seen.add(from) && links[from - 1]!.some(next => reaches(next, to, seen));
  tickets.forEach((_, index) => { links[index] = links[index]!.filter(number => !reaches(number, index + 1)); });
  return tickets.map((ticket, index) => ({ ...ticket, after: links[index]! }));
}
// Reads as much of an answer as it can: JSON anywhere in the text, or else a plain list. Whatever is
// left over is returned as text and never acted on.
export function readAnswer(text: string): Answer {
  const whole = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').slice(0, ANSWER_LIMIT);
  for (const part of candidates(whole)) {
    let value: unknown;
    try { value = JSON.parse(part); } catch { continue; }
    const items = Array.isArray(value) ? value : value && typeof value === 'object' && Array.isArray((value as { tickets?: unknown }).tickets) ? (value as { tickets: unknown[] }).tickets : [];
    const read = items.map(suggestion), used = read.filter((item): item is SuggestedTicket => !!item);
    if (!used.length) continue;
    // Numbers count the list as it was sent, so a skipped entry shifts the links after it.
    const place = new Map<number, number>();
    read.forEach((item, index) => { if (item) place.set(index + 1, place.size + 1); });
    const linked = used.map(item => ({ ...item, after: item.after.flatMap(number => place.get(number) ?? []) }));
    const bad = items.filter((_, index) => !read[index]), extra = linked.slice(SPLIT_LIMIT);
    return { tickets: withoutBadLinks(linked.slice(0, SPLIT_LIMIT)), rest: [...bad.map(item => JSON.stringify(item)), ...extra.map(item => item.title)].join('\n').slice(0, 4000) };
  }
  const lines = listed(whole);
  return { tickets: lines.slice(0, SPLIT_LIMIT).map(line => ({ title: oneLine(line), note: '', done: '', coding: false, after: [] })),
    rest: lines.length ? lines.slice(SPLIT_LIMIT).join('\n').slice(0, 4000) : whole.trim().slice(0, 4000) };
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
    || answer !== null && (!answer || !Array.isArray(answer.tickets) || typeof answer.rest !== 'string')) throw new Error('Could not read this note.');
  return { note, answer };
}
