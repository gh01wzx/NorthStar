import { translate } from '../../src/shared/translate.ts';

export function t(source: string, ...values: (string | number)[]): string {
  return translate(document.documentElement.lang, source, ...values);
}
