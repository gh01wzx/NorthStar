import { chinese } from './zh-CN.ts';
import { reliabilityChinese } from './reliability-zh-CN.ts';

// English says one of anything in the singular: 1 point, 0 of 1 time, 1 more week. Texts have the plural,
// and a text whose verb changes too has a version of its own.
export const ONE: Record<string, string> = { changes: 'change', counts: 'count', days: 'day', goals: 'goal', habits: 'habit', ideas: 'idea', lines: 'line',
  minutes: 'minute', misses: 'miss', months: 'month', patterns: 'pattern', points: 'point', rounds: 'round', stages: 'stage', steps: 'step', tasks: 'task',
  times: 'time', votes: 'vote', weeks: 'week' };
const plural = new RegExp('\\{(\\d+)\\}((?: [a-z]+)? )(' + Object.keys(ONE).join('|') + ')\\b', 'g');

export function translate(language: string, source: string, ...values: (string | number)[]): string {
  const format = language !== 'zh-CN' ? !values.length ? source : source.replace(plural, (text, index: string, between: string, word: string) =>
      String(values[Number(index)]) === '1' ? `{${index}}${between}${ONE[word]!}` : text)
    : Object.hasOwn(reliabilityChinese, source) ? reliabilityChinese[source]!
    : Object.hasOwn(chinese, source) ? chinese[source]! : source;
  return values.length ? format.replace(/\{(\d+)\}/g, (token, index: string) => String(values[Number(index)] ?? token)) : format;
}
