import { jsonOptions, requestJson } from './request.ts';
import { isInterface } from '../shared/interface.ts';
import type { InterfaceSettings } from '../shared/interface.ts';
export async function interfaceSettings(value?: InterfaceSettings) {
  const failure = 'Could not read or save settings.';
  const result = await requestJson(fetch, '/api/interface', jsonOptions(value, { cache: 'no-store' }), failure);
  if (!isInterface(result)) throw new Error(failure);
  return result;
}
