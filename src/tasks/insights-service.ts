import { localDay, validDate } from '../shared/calendar.ts';
import { dayReview, mondayOf, monthReview, openBook, weekReview, withoutWords } from '../shared/insights.ts';
import { analysis, stats } from '../shared/periods.ts';
import type { Scope } from '../shared/periods.ts';
import type { Book } from '../shared/insights.ts';
import type { TaskTransaction } from './service.ts';
import { TaskInputError } from './validation.ts';
import type { createInsightRepository } from './insights-repository.ts';

export function createInsights(repository: ReturnType<typeof createInsightRepository>, transaction: TaskTransaction) {
  // Records are read again only after something was saved, so moving between periods stays quick.
  let kept: { version: string; book: Book } | null = null;
  const read = <T>(work: (book: Book, today: string) => T) => transaction(now => {
    const today = localDay(now), version = today + ':' + repository.version();
    if (kept?.version !== version) kept = { version, book: openBook(repository.data(today)) };
    return work(kept.book, today);
  });
  // A period that has begun: a week by its Monday, a month or a year. All time has no value.
  const period = (scope: Scope, value: string, today: string): [Scope, string] => {
    if (scope === 'all') return [scope, ''];
    if (scope === 'month') return [scope, month(value, today)];
    if (scope === 'year' ? !/^20\d{2}$/.test(value) || value > today.slice(0, 4) : !validDate(value) || mondayOf(value) !== value || value > today) throw new TaskInputError('Choose a period that has begun.');
    return [scope, value];
  };
  const month = (value: unknown, today: string) => {
    if (typeof value !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) || value > today.slice(0, 7)) throw new TaskInputError('Choose a month that has begun.');
    return value;
  };
  return {
    day: () => read((book, today) => dayReview(book, today)),
    week: () => read((book, today) => weekReview(book, today)),
    // Without words, titles become codes and notes are left out.
    month: (value: unknown, wordless = false) => read((book, today) => monthReview(wordless ? openBook(withoutWords(book.data)) : book, month(value, today))),
    // What was counted in a period, and what it compares with.
    stats: (scope: Scope, value = '') => read((book, today) => stats(book, ...period(scope, value, today))),
    analysis: (scope: Scope, value = '') => read((book, today) => analysis(book, ...period(scope, value, today))),
    weekNote: repository.note,
    note: (input: unknown) => transaction(now => {
      const { week, note } = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      if (!validDate(week) || mondayOf(week) !== week || week > localDay(now)) throw new TaskInputError('Choose a week.');
      if (typeof note !== 'string' || note.trim().length > 500) throw new TaskInputError('Keep the note within 500 characters.');
      repository.saveNote(week, note.trim(), now.toISOString());
      return { saved: true };
    }),
    // What the AI folder is written from.
    book: () => read(book => ({ book, plans: repository.planRows(), pauses: repository.pauseRows(), goals: repository.goalRows() })),
  };
}
export type Insights = ReturnType<typeof createInsights>;
