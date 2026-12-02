import { jsonOptions, requestJson } from './request.ts';
import { parsePublicationState } from '../shared/publication.ts';

export function createPublicationClient(transport: typeof fetch = fetch) {
  async function request(projectId: string, action = '', input?: unknown) {
    const body = await requestJson(transport, '/api/projects/' + projectId + '/publication' + action, jsonOptions(input), 'Could not read publication results.');
    const state = parsePublicationState(body);
    if (state.batch && state.batch.projectId !== projectId) throw new Error('Publication belongs to another project.');
    return state;
  }
  return { read: (projectId: string) => request(projectId), preview: (projectId: string, ticketId?: string) => request(projectId, '/preview', ticketId ? { ticketId } : {}),
    publish: (projectId: string, batchId: string, confirm: boolean) => request(projectId, '/publish', { batchId, confirm }),
    abandon: (projectId: string, batchId: string) => request(projectId, '/abandon', { batchId, confirm: true }) };
}
