import { translate } from '../../src/shared/translate.ts';

// A moment with its time, the same wherever one is shown.
export const momentText = (at: string | number) => new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));

export function t(source: string, ...values: (string | number)[]): string {
  return translate(document.documentElement.lang, source, ...values);
}
