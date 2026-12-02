import { jsonOptions, requestJson } from './request.ts';
import { parseGitHubStatus } from '../shared/github.ts';
export function createGitHubClient(transport: typeof fetch = fetch) {
  async function request(projectId: string, action?: string, value: unknown = {}) {
    const payload = await requestJson(transport, '/api/projects/' + encodeURIComponent(projectId) + '/github' + (action ? '/' + action : ''),
      action ? jsonOptions(value) : {}, 'Could not change GitHub connection.', 'Could not read GitHub connection. Retry later.');
    return parseGitHubStatus(payload);
  }
  return { read: (projectId: string) => request(projectId),
    act: (projectId: string, action: string, value?: unknown) => request(projectId, action, value) };
}
