import { lstat, mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ANSWER_LIMIT, appLink, chatLink, isAiApp, LINK_LIMIT, readAnswer } from '../shared/notes.ts';
import type { NoteKind, NoteState } from '../shared/notes.ts';
import type { Split } from '../projects/split-service.ts';
import { ProjectInputError } from '../projects/validation.ts';

const NOTE = 'NOTE.md', ANSWERS = ['answer.json', 'answer.md'];
const ID = /^[a-f0-9-]{36}$/;
const KEPT_DAYS = 30;

// What only the desktop app can do: open another app by its link, and fill the clipboard.
export interface NoteHooks {
  // False when no app on this computer opens such links.
  openLink?(url: string): Promise<boolean>;
  copy?(text: string): void;
  // What the clipboard holds. Read only when the owner asks for it.
  paste?(): string | Promise<string>;
  // The folder of a project's code. Null when the window was closed without a choice.
  chooseProjectFolder?(): Promise<string | null>;
}

// The folder a note and its answer live in, apart from the data: an AI app that opens it sees only that note.
export function createNotes(directory: string, split: Split, hooks: NoteHooks = {}, clock: () => Date = () => new Date()) {
  const folderOf = (id: string) => join(directory, id);
  const fields = (input: unknown) => input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const text = (value: unknown, max: number, what: string) => {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ProjectInputError(what);
    return value;
  };
  async function plain(path: string) {
    const info = await lstat(path).catch(() => null);
    return info?.isFile() && info.size <= ANSWER_LIMIT ? readFile(path, 'utf8').catch(() => null) : null;
  }
  async function write(id: string, value: string) {
    await mkdir(folderOf(id), { recursive: true });
    const temporary = join(folderOf(id), randomUUID() + '.tmp');
    try { await writeFile(temporary, value, { flag: 'wx' }); await rename(temporary, join(folderOf(id), NOTE)); } finally { await rm(temporary, { force: true }); }
  }
  // Removes only what FocusFlow and the answer put there. Anything else keeps the folder.
  async function discard(id: string) {
    if (!ID.test(id)) return;
    for (const name of [NOTE, ...ANSWERS]) await rm(join(folderOf(id), name), { force: true }).catch(() => {});
    await rmdir(folderOf(id)).catch(() => {});
  }
  async function state(kind: NoteKind, subject: string): Promise<NoteState> {
    split.projectOf(kind, subject);
    const note = split.note(subject);
    if (!note) return { note: null, answer: null };
    for (const name of ANSWERS) {
      const found = await plain(join(folderOf(note.id), name));
      if (found?.trim()) return { note: { ...note, folder: folderOf(note.id) }, answer: readAnswer(found) };
    }
    return { note: { ...note, folder: folderOf(note.id) }, answer: null };
  }
  async function open(app: unknown, prompt: string, folder: string): Promise<boolean> {
    if (!isAiApp(app)) throw new ProjectInputError('Choose an AI app.');
    const link = appLink(app, prompt, folder);
    return link.length <= LINK_LIMIT && !!await hooks.openLink?.(link);
  }
  return {
    state,
    // Writes the note. A note already waiting for an answer is replaced.
    async prepare(kind: NoteKind, subject: string, input: unknown) {
      split.projectOf(kind, subject);
      const note = text(fields(input).text, 60_000, 'The note could not be prepared.');
      const before = split.note(subject), id = randomUUID();
      await write(id, note);
      split.start(subject, id);
      if (before) await discard(before.id);
      return state(kind, subject);
    },
    async open(kind: NoteKind, subject: string, input: unknown) {
      split.projectOf(kind, subject);
      const note = split.note(subject), value = fields(input);
      if (!note) throw new ProjectInputError('Prepare the note first.');
      return { opened: await open(value.app, text(value.prompt, 1000, 'The note could not be prepared.'), folderOf(note.id)) };
    },
    async apply(kind: NoteKind, subject: string, input: unknown) {
      const note = split.note(subject), projectId = split.apply(kind, subject, input);
      if (note) await discard(note.id);
      return projectId;
    },
    async close(kind: NoteKind, subject: string) {
      split.projectOf(kind, subject);
      const note = split.note(subject);
      split.forget(subject);
      if (note) await discard(note.id);
      return state(kind, subject);
    },
    // Hands work to the app in a folder of the owner's. A note too long for a link becomes a file, and
    // the short prompt names it.
    async hand(app: unknown, folder: string, full: unknown, short: unknown) {
      const note = text(full, 60_000, 'The note could not be prepared.'), line = text(short, 1000, 'The note could not be prepared.');
      if (!isAbsolute(folder)) throw new ProjectInputError('Choose the project folder in Context and settings first.');
      if (isAiApp(app) && appLink(app, note, folder).length <= LINK_LIMIT) return { opened: await open(app, note, folder) };
      const id = randomUUID();
      await write(id, note);
      return { opened: await open(app, line.replace('{path}', join(folderOf(id), NOTE)), folder) };
    },
    async ask(app: unknown, folder: string, prompt: unknown) {
      if (!folder) throw new ProjectInputError('Choose a folder for the AI files first.');
      return { opened: await open(app, text(prompt, 1000, 'The note could not be prepared.'), folder) };
    },
    async chooseFolder() {
      if (!hooks.chooseProjectFolder) throw new ProjectInputError('Type the folder in Context and settings.');
      return hooks.chooseProjectFolder();
    },
    // An ordinary conversation. A short note is filled in; a longer one is copied, for the owner to paste.
    async chat(input: unknown) {
      const { app, text: given } = fields(input), note = text(given, 60_000, 'The note could not be prepared.');
      if (!isAiApp(app)) throw new ProjectInputError('Choose an AI app.');
      const filled = chatLink(app, note);
      if (filled && filled.length <= LINK_LIMIT && await hooks.openLink?.(filled)) return { opened: true, filled: true, copied: false };
      hooks.copy?.(note);
      const empty = chatLink(app);
      return { opened: !!empty && !!await hooks.openLink?.(empty), filled: false, copied: !!hooks.copy };
    },
    paste: async () => ({ text: (await hooks.paste?.() ?? '').slice(0, ANSWER_LIMIT) }),
    copy(input: unknown) {
      const value = text(fields(input).text, 60_000, 'There is nothing to copy.');
      hooks.copy?.(value);
      return { copied: !!hooks.copy };
    },
    // Notes nobody came back to. Called once after a start.
    async tidy() {
      for (const name of await readdir(directory).catch(() => [])) {
        const info = ID.test(name) ? await lstat(folderOf(name)).catch(() => null) : null;
        if (info?.isDirectory() && clock().getTime() - info.mtimeMs > KEPT_DAYS * 86_400_000) await discard(name);
      }
    },
  };
}
export type Notes = ReturnType<typeof createNotes>;
