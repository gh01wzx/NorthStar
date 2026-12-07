import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { toCsv } from '../database/export.ts';
import { codesOf, firstDay, monthReview, openBook, sessions, shiftMonth, unitOf, withoutWords } from '../shared/insights.ts';
import { aiReportText } from '../shared/ai-report.ts';
import type { AiFolderStatus } from '../shared/ai-folder.ts';
import type { Insights } from '../tasks/insights-service.ts';
import { CareInputError } from './care.ts';

const NAME = 'FocusFlow-AI', MARK = '.focusflow-ai';
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const TEXT_LIMIT = 200_000;
interface Settings { aiFolder: string; aiHideTitles: boolean; aiWritten: string; aiFormat: number; aiError: string }

// Files an AI tool of the owner's choice can read. NorthStar only writes them, and only after a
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
      aiWritten: record.aiFormat === 2 && typeof record.aiWritten === 'string' ? record.aiWritten : '', aiFormat: 2,
      aiError: typeof record.aiError === 'string' ? record.aiError : '' };
  }
  function status(): AiFolderStatus {
    const { aiFolder, aiHideTitles, aiWritten, aiError } = saved();
    return { folder: aiFolder, hideTitles: aiHideTitles, written: aiWritten || null, canChoose: !!chooseFolder, canReveal: !!reveal, ...(aiError ? { error: aiError } : {}) };
  }
  // Only a folder NorthStar made, or an empty one, is written to. A link could lead elsewhere.
  async function own(folder: string): Promise<void> {
    const info = await lstat(folder).catch(() => null);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new CareInputError('Choose a folder that NorthStar can write to.');
    const names = info ? await readdir(folder) : [];
    if (names.length && !names.includes(MARK)) throw new CareInputError('That folder already has a FocusFlow-AI folder with other files. Choose another folder.');
    for (const part of ['', 'data', 'reports', 'ai']) {
      const path = join(folder, part), found = await lstat(path).catch(() => null);
      if (found?.isSymbolicLink()) throw new CareInputError('Choose a folder that NorthStar can write to.');
      await mkdir(path, { recursive: true });
    }
  }
  async function put(path: string, text: string): Promise<void> {
    const temporary = path + '.' + randomUUID() + '.tmp';
    try { await writeFile(temporary, text, { flag: 'wx' }); await rename(temporary, path); } finally { await rm(temporary, { force: true }); }
  }
  async function write(language: string, hide: boolean, withdraw: boolean): Promise<void> {
    const { aiFolder: folder } = saved();
    if (!folder) throw new CareInputError('Choose a folder for AI files first.');
    await own(folder);
    const { book, plans, pauses, goals } = insights.book();
    const render = aiReportText(language), monthBook = hide ? openBook(withoutWords(book.data)) : book;
    const reports: { month: string; text: string }[] = [];
    const first = firstDay(book).slice(0, 7);
    for (let month = book.data.today.slice(0, 7); reports.length < 12 && month >= first; month = shiftMonth(month, -1)) {
      reports.push({ month, text: render.monthReport(monthReview(monthBook, month)) });
    }
    const code = codesOf(book.data);
    const name = (id: string) => hide ? code.get(id)! : book.byId.get(id)!.title;
    const known = sessions(book.data);
    const dates = new Map(book.data.occurrences.filter(item => book.byId.has(item.activity)).map(item =>
      [item.activity + ':' + item.day, { day: item.day, id: code.get(item.activity),
        status: item.status === 'cancelled' ? 'rest' : item.status === 'missed' ? 'below goal' : item.status,
        amount: book.amounts.get(item.activity)?.get(item.day) ?? 0 }]));
    for (const [activity, amounts] of book.amounts) for (const [day, amount] of amounts) {
      const key = activity + ':' + day;
      if (!dates.has(key)) dates.set(key, { day, id: code.get(activity), status: 'recorded', amount });
    }
    const tables: Record<string, [Record<string, unknown>[], string[]]> = {
      'activities.csv': [book.data.activities.map(item => ({ id: code.get(item.id), title: name(item.id), type: item.habit ? 'habit' : 'repeating task', measure: unitOf(item), target: item.target,
        frequency: item.frequency, startDate: item.startDate, stopped: item.stopped ? 'yes' : 'no', planTime: item.time })), ['id', 'title', 'type', 'measure', 'target', 'frequency', 'startDate', 'stopped', 'planTime']],
      'days.csv': [[...dates.values()].sort((a, b) => a.day.localeCompare(b.day) || String(a.id).localeCompare(String(b.id))), ['day', 'id', 'status', 'amount']],
      'sessions.csv': [known.map(item => ({ day: item.day, id: code.get(item.activity), start: `${String(Math.floor(item.clock / 60)).padStart(2, '0')}:${String(item.clock % 60).padStart(2, '0')}`,
        minutes: item.minutes, source: item.timed ? 'timer' : 'worked out', trusted: item.trusted ? 'yes' : 'no' })), ['day', 'id', 'start', 'minutes', 'source', 'trusted']],
      'plans.csv': [plans.map(item => ({ ...item, id: code.get(String(item.activity)) })), ['id', 'day', 'mode', 'unit', 'target', 'checkIn', 'maintain', 'timesPerWeek', 'planTime', 'source']],
      'pauses.csv': [pauses, ['fromDay', 'toDay']],
      'notes.csv': [hide ? [] : Object.entries(book.data.notes).sort().map(([week, note]) => ({ week, note })), ['week', 'note']],
      'goals.csv': [hide ? [] : goals, ['title', 'quarter', 'status']],
      ...projects(hide),
    };
    await put(join(folder, MARK), 'NorthStar writes this folder. Only the ai folder is yours and your AI tool\'s.\n');
    const csv = Object.entries(tables).map(([file, [rows, columns]]) => [file, toCsv(rows, columns)] as const);
    const reportFolder = join(folder, 'reports');
    const oldReports = (await readdir(reportFolder)).filter(file => file.endsWith('.md') && MONTH.test(file.slice(0, -3)));
    // Withdraw the preceding private generation before publishing under a stronger privacy choice.
    if (withdraw) {
      await rm(join(folder, 'ONE-FILE.md'), { force: true });
      for (const file of oldReports) await rm(join(reportFolder, file), { force: true });
      for (const [file] of csv) await rm(join(folder, 'data', file), { force: true });
    }
    for (const [file, text] of csv) await put(join(folder, 'data', file), text);
    // An earlier build wrote this table; its notes should not stay behind.
    await rm(join(folder, 'data', 'experiments.csv'), { force: true });
    for (const [file, text] of [['ASK.md', render.ask], ['SCHEMA.md', render.schema], ['CLAUDE.md', render.pointer], ['AGENTS.md', render.pointer]] as const) await put(join(folder, file), text);
    for (const report of reports) await put(join(reportFolder, report.month + '.md'), report.text);
    // A report written before titles were hidden, and too old to be written again, still names them.
    if (hide) for (const file of oldReports) {
      if (!reports.some(report => report.month + '.md' === file)) await rm(join(reportFolder, file), { force: true });
    }
    // One file with everything, for an app that takes a file but does not open a folder.
    const plain = (text: string) => text.replace(/^﻿/, '').trimEnd();
    await put(join(folder, 'ONE-FILE.md'), [render.ask, render.schema, ...reports.map(report => report.text),
      ...csv.map(([file, text]) => '## data/' + file + '\n\n```csv\n' + plain(text).replaceAll('```', "'''") + '\n```')].map(text => text.trimEnd()).join('\n\n---\n\n') + '\n');
    settings.save({ aiHideTitles: hide, aiFormat: 2, aiWritten: clock().toISOString(), aiError: '' });
  }
  return {
    status,
    async choose() {
      const chosen = await chooseFolder?.();
      if (!chosen) return status();
      const folder = basename(resolve(chosen)) === NAME ? resolve(chosen) : join(resolve(chosen), NAME);
      return serial(async () => {
        await own(folder);
        await put(join(folder, MARK), 'NorthStar writes this folder. Only the ai folder is yours and your AI tool\'s.\n');
        settings.save({ aiFolder: folder, aiWritten: '', aiError: '' });
        return status();
      });
    },
    // Stops writing. The files stay where they are; deleting them is the owner's choice.
    clear() { return serial(async () => { settings.save({ aiFolder: '', aiWritten: '', aiError: '' }); return status(); }); },
    hideTitles(value: unknown, language: string) {
      if (typeof value !== 'boolean') throw new CareInputError('Choose whether to hide titles.');
      return serial(async () => {
        const current = saved();
        if (current.aiFolder) await write(language, value, value && (!current.aiHideTitles || !current.aiWritten));
        else settings.save({ aiHideTitles: value });
        return status();
      });
    },
    write(input: unknown) {
      const language = input && typeof input === 'object' && 'language' in input ? input.language : undefined;
      if (language !== 'en' && language !== 'zh-CN') throw new CareInputError('The AI files could not be prepared.');
      return serial(async () => {
        const current = saved();
        try { await write(language, current.aiHideTitles, current.aiHideTitles && !current.aiWritten); }
        catch (error) {
          settings.save({ aiError: 'The AI files could not be updated. Check the folder and try again.' });
          throw error;
        }
        return status();
      });
    },
    open() {
      const { aiFolder, aiHideTitles, aiWritten } = saved();
      if (aiHideTitles && !aiWritten) throw new CareInputError('Update the AI files before opening this folder.');
      if (aiFolder) reveal?.(join(aiFolder, 'ASK.md'));
      return status();
    },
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
