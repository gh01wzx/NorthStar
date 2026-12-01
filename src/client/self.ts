import { parseSelf } from '../shared/personas.ts';
import type { Self } from '../shared/personas.ts';

export function createSelfClient(transport: typeof fetch = fetch) {
  async function request(path = '', value?: unknown): Promise<Self> {
    const response = await transport('/api/self' + path, value === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : undefined;
      throw new Error(typeof error === 'string' ? error : 'Could not save. Please try again.');
    }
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
