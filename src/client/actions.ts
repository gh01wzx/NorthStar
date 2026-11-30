import { parseProjectView } from '../shared/project-codec.ts';
import type { ProjectView } from '../shared/projects.ts';

// Every project with its path, one view each.
export function createActionClient(transport: typeof fetch = fetch) {
  async function request(path = '/api/project-actions', post = false): Promise<ProjectView[]> {
    const response = await transport(path, post ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {});
    const payload: unknown = await response.json();
    if (!response.ok) {
      const error = typeof payload === 'object' && payload !== null && 'error' in payload ? payload.error : undefined;
      throw new Error(typeof error === 'string' ? error : 'Could not load projects.');
    }
    if (!Array.isArray(payload)) throw new Error('Could not load projects.');
    const views = payload.map(parseProjectView);
    if (views.some(v => v.projects.length !== 1 || v.selectedProjectId !== v.projects[0]?.id)
      || new Set(views.map(v => v.selectedProjectId)).size !== views.length) throw new Error('Could not load projects.');
    return views;
  }
  return { read: () => request(),
    // Looks at GitHub for pull requests of published steps, at most every few minutes.
    check: () => request('/api/project-actions/check', true) };
}
