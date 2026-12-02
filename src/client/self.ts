import { jsonOptions, requestJson } from './request.ts';
import { parseSelf } from '../shared/personas.ts';
import type { Self } from '../shared/personas.ts';

export function createSelfClient(transport: typeof fetch = fetch) {
  async function request(path = '', value?: unknown): Promise<Self> {
    const payload = await requestJson(transport, '/api/self' + path, jsonOptions(value, { cache: 'no-store' }), 'Could not save. Please try again.', null);
    return parseSelf(payload);
  }
  return {
    read: () => request(),
    addPersona: (name: string) => request('/personas', { name }),
    renamePersona: (id: string, name: string) => request(`/persona/${id}/name`, { name }),
    removePersona: (id: string) => request(`/persona/${id}/remove`, {}),
    addTrait: (id: string, text: string) => request(`/persona/${id}/traits`, { text }),
    editTrait: (id: string, text: string) => request(`/trait/${id}/text`, { text }),
    retireTrait: (id: string, away: boolean) => request(`/trait/${id}/away`, { away }),
    saveLife: (text: string) => request('/life', { text }),
  };
}
