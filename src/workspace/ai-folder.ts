import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { toCsv } from '../database/export.ts';
import { codesOf, sessions, unitOf } from '../shared/insights.ts';
import type { AiFolderStatus, AiTexts } from '../shared/ai-folder.ts';
import type { Insights } from '../tasks/insights-service.ts';
import { CareInputError } from './care.ts';

const NAME = 'FocusFlow-AI', MARK = '.focusflow-ai';
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const TEXT_LIMIT = 200_000;
interface Settings { aiFolder: string; aiHideTitles: boolean; aiWritten: string }

// Files an AI tool of the owner's choice can read. FocusFlow only writes them, and only after a
// folder was chosen. It never sends them anywhere or starts an AI, and reads back only the written
// analysis, as plain text.
export function createAiFolder(insights: Insights, settings: { read(): unknown; save(change: Partial<Settings>): void }, chooseFolder?: () => Promise<string | null>,
  reveal?: (path: string) => void, clock: () => Date = () => new Date(), projects: (hide: boolean) => Record<string, [Record<string, unknown>[], string[]]> = () => ({})) {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work, work);
    queue = result.catch(() => {});
    return result;
  };
  function saved(): Settings {
    const value = settings.read(), record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return { aiFolder: typeof record.aiFolder === 'string' ? record.aiFolder : '', aiHideTitles: record.aiHideTitles === true,
      aiWritten: typeof record.aiWritten === 'string' ? record.aiWritten : '' };
  }
  function status(): AiFolderStatus {
    const { aiFolder, aiHideTitles, aiWritten } = saved();
    return { folder: aiFolder, hideTitles: aiHideTitles, written: aiWritten || null, canChoose: !!chooseFolder, canReveal: !!reveal };
  }
  // Only a folder FocusFlow made, or an empty one, is written to. A link could lead elsewhere.
  async function own(folder: string): Promise<void> {
    const info = await lstat(folder).catch(() => null);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new CareInputError('Choose a folder that FocusFlow can write to.');
    const names = info ? await readdir(folder) : [];
    if (names.length && !names.includes(MARK)) throw new CareInputError('That folder already has a FocusFlow-AI folder with other files. Choose another folder.');
    for (const part of ['', 'data', 'reports', 'ai']) {
      const path = join(folder, part), found = await lstat(path).catch(() => null);
      if (found?.isSymbolicLink()) throw new CareInputError('Choose a folder that FocusFlow can write to.');
      await mkdir(path, { recursive: true });
    }
  }
  async function put(path: string, text: string): Promise<void> {
    const temporary = path + '.' + randomUUID() + '.tmp';
    try { await writeFile(temporary, text, { flag: 'wx' }); await rename(temporary, path); } finally { await rm(temporary, { force: true }); }
  }
  async function write(texts: AiTexts): Promise<void> {
    const { aiFolder: folder, aiHideTitles: hide } = saved();
    if (!folder) throw new CareInputError('Choose a folder for AI files first.');
    await own(folder);
    const { book, plans, pauses, goals } = insights.book();
    const code = codesOf(book.data);
    const name = (id: string) => hide ? code.get(id)! : book.byId.get(id)!.title;
    const known = sessions(book.data);
    const tables: Record<string, [Record<string, unknown>[], string[]]> = {
      'activities.csv': [book.data.activities.map(item => ({ id: code.get(item.id), title: name(item.id), type: item.habit ? 'habit' : 'repeating task', measure: unitOf(item), target: item.target,
        frequency: item.frequency, startDate: item.startDate, stopped: item.stopped ? 'yes' : 'no', planTime: item.time })), ['id', 'title', 'type', 'measure', 'target', 'frequency', 'startDate', 'stopped', 'planTime']],
      'days.csv': [book.data.occurrences.filter(item => book.byId.has(item.activity)).map(item => ({ day: item.day, id: code.get(item.activity),
        status: item.status === 'cancelled' ? 'rest' : item.status === 'missed' ? 'below goal' : item.status, amount: book.amounts.get(item.activity)?.get(item.day) ?? 0 })), ['day', 'id', 'status', 'amount']],
      'sessions.csv': [known.map(item => ({ day: item.day, id: code.get(item.activity), start: `${String(Math.floor(item.clock / 60)).padStart(2, '0')}:${String(item.clock % 60).padStart(2, '0')}`,
        minutes: item.minutes, source: item.timed ? 'timer' : 'worked out', trusted: item.trusted ? 'yes' : 'no' })), ['day', 'id', 'start', 'minutes', 'source', 'trusted']],
      'plans.csv': [plans.map(item => ({ ...item, id: code.get(String(item.activity)) })), ['id', 'day', 'mode', 'unit', 'target', 'checkIn', 'maintain', 'timesPerWeek', 'planTime', 'source']],
      'pauses.csv': [pauses, ['fromDay', 'toDay']],
      'notes.csv': [hide ? [] : Object.entries(book.data.notes).sort().map(([week, note]) => ({ week, note })), ['week', 'note']],
      'goals.csv': [hide ? [] : goals, ['title', 'quarter', 'status']],
      ...projects(hide),
    };
    await put(join(folder, MARK), 'FocusFlow writes this folder. Only the ai folder is yours and your AI tool\'s.\n');
    const csv = Object.entries(tables).map(([file, [rows, columns]]) => [file, toCsv(rows, columns)] as const);
    for (const [file, text] of csv) await put(join(folder, 'data', file), text);
    // An earlier build wrote this table; its notes should not stay behind.
    await rm(join(folder, 'data', 'experiments.csv'), { force: true });
    for (const [file, text] of [['ASK.md', texts.ask], ['SCHEMA.md', texts.schema], ['CLAUDE.md', texts.pointer], ['AGENTS.md', texts.pointer]] as const) await put(join(folder, file), text);
    for (const report of texts.reports) await put(join(folder, 'reports', report.month + '.md'), report.text);
    // A report written before titles were hidden, and too old to be written again, still names them.
    if (hide) for (const file of await readdir(join(folder, 'reports'))) {
      if (MONTH.test(file.replace(/.md$/, '')) && !texts.reports.some(report => report.month + '.md' === file)) await rm(join(folder, 'reports', file), { force: true });
    }
    // One file with everything, for an app that takes a file but does not open a folder.
    const plain = (text: string) => text.replace(/^﻿/, '').trimEnd();
    await put(join(folder, 'ONE-FILE.md'), [texts.ask, texts.schema, ...texts.reports.map(report => report.text),
      ...csv.map(([file, text]) => '## data/' + file + '\n\n```csv\n' + plain(text).replaceAll('```', "'''") + '\n```')].map(text => text.trimEnd()).join('\n\n---\n\n') + '\n');
    settings.save({ aiWritten: clock().toISOString() });
  }
  function texts(value: unknown): AiTexts {
    const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const text = (item: unknown): item is string => typeof item === 'string' && item.length > 0 && item.length <= TEXT_LIMIT;
    const reports = Array.isArray(input.reports) ? input.reports as Record<string, unknown>[] : [];
    if (!text(input.ask) || !text(input.schema) || !text(input.pointer) || reports.length > 24
      || !reports.every(item => item && typeof item === 'object' && typeof item.month === 'string' && MONTH.test(item.month) && text(item.text))) throw new CareInputError('The AI files could not be prepared.');
    return input as unknown as AiTexts;
  }
  return {
    status,
    async choose() {
      const chosen = await chooseFolder?.();
      if (!chosen) return status();
      const folder = basename(resolve(chosen)) === NAME ? resolve(chosen) : join(resolve(chosen), NAME);
      await serial(() => own(folder).then(() => put(join(folder, MARK), 'FocusFlow writes this folder. Only the ai folder is yours and your AI tool\'s.\n')));
      settings.save({ aiFolder: folder, aiWritten: '' });
      return status();
    },
    // Stops writing. The files stay where they are; deleting them is the owner's choice.
    clear() { settings.save({ aiFolder: '', aiWritten: '' }); return status(); },
    hideTitles(value: unknown) {
      if (typeof value !== 'boolean') throw new CareInputError('Choose whether to hide titles.');
      settings.save({ aiHideTitles: value });
      return status();
    },
    write: (input: unknown) => { const value = texts(input); return serial(() => write(value)).then(status); },
    open() { const { aiFolder } = saved(); if (aiFolder) reveal?.(join(aiFolder, 'ASK.md')); return status(); },
    // A month for the report, with codes instead of words when they are hidden.
    report: (month: unknown) => insights.month(month, saved().aiHideTitles),
    // The analysis an AI tool wrote back for a month, shown as plain text. It is never acted on.
    async analysis(month: unknown): Promise<{ text: string | null }> {
      const { aiFolder } = saved();
      if (typeof month !== 'string' || !MONTH.test(month)) throw new CareInputError('Choose a month that has begun.');
      if (!aiFolder) return { text: null };
      const path = join(aiFolder, 'ai', month + '.md'), info = await lstat(path).catch(() => null);
      if (!info?.isFile() || info.size > TEXT_LIMIT) return { text: null };
      return { text: await readFile(path, 'utf8').catch(() => null) };
    },
    close: () => queue.then(() => {}),
  };
}
