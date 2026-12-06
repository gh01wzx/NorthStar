import { chinese } from './zh-CN.ts';
import { reliabilityChinese } from './reliability-zh-CN.ts';

export function translate(language: string, source: string, ...values: (string | number)[]): string {
  const format = language !== 'zh-CN' ? source : Object.hasOwn(reliabilityChinese, source) ? reliabilityChinese[source]!
    : Object.hasOwn(chinese, source) ? chinese[source]! : source;
  return values.length ? format.replace(/\{(\d+)\}/g, (token, index: string) => String(values[Number(index)] ?? token)) : format;
}
