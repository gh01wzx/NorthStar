import { jsonOptions, requestJson } from './request.ts';
import { parseGitHubStatus } from '../shared/github.ts';
export function createGitHubClient(transport: typeof fetch = fetch) {
  async function request(projectId: string, action?: string, value: unknown = {}) {
    const payload = await requestJson(transport, '/api/projects/' + encodeURIComponent(projectId) + '/github' + (action ? '/' + action : ''),
      action ? jsonOptions(value) : {}, 'Could not change GitHub connection.', 'Could not read GitHub connection. Retry later.');
    return parseGitHubStatus(payload);
  }
  // The owner/name of the GitHub remote in the project's saved folder, or null when there is none.
  async function suggestRepository(projectId: string): Promise<string | null> {
    const response = await transport('/api/projects/' + encodeURIComponent(projectId) + '/repository-suggestion');
    const item = await response.json() as { name?: unknown };
    return response.ok && typeof item.name === 'string' && item.name ? item.name : null;
  }
  return { read: (projectId: string) => request(projectId),
    act: (projectId: string, action: string, value?: unknown) => request(projectId, action, value), suggestRepository };
}
