import type { ProjectSettings, RepositoryContext } from '../shared/project-settings.ts';

export async function repositoryContext(id: string): Promise<RepositoryContext> {
  const response = await fetch('/api/projects/' + id + '/context/references');
  const result = await response.json() as RepositoryContext & { error?: string };
  if (!response.ok || !Array.isArray(result.files)) throw new Error(result.error ?? 'Could not read repository references.');
  return result;
}

async function settings(path: string, input?: unknown): Promise<ProjectSettings> {
  const response = await fetch('/api/projects/' + path, input ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  } : {});
  const result = await response.json() as ProjectSettings & { error?: string };
  if (!response.ok || !Number.isInteger(result.revision)) throw new Error(result.error ?? 'Could not read project settings.');
  return result;
}
export const projectSettings = (id: string, input?: ProjectSettings) => settings(id + '/settings', input);
// Opens the system's folder window and saves the choice. Unchanged when it was closed.
export const chooseProjectFolder = (id: string) => settings(id + '/folder', {});
