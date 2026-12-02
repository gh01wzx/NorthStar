import { jsonOptions, requestJson } from './request.ts';
import { parseLinkedWorkState } from '../shared/linked-work.ts';

export function createLinkedWorkClient(transport: typeof fetch = fetch) {
  async function request(ticketId: string, action = '', input?: unknown) {
    const body = await requestJson(transport, '/api/project-tickets/' + ticketId + '/linked-work' + action, jsonOptions(input), 'Could not read linked work.');
    const state = parseLinkedWorkState(body);
    if (state.ticketId !== ticketId) throw new Error('Linked work belongs to another ticket.');
    return state;
  }
  return { read: (id: string) => request(id), act: (id: string, action: string, input: unknown = {}) => request(id, '/' + action, input) };
}
