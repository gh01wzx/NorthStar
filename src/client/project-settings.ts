import { jsonOptions, requestJson } from './request.ts';
import type { ProjectSettings, RepositoryContext } from '../shared/project-settings.ts';

export async function repositoryContext(id: string): Promise<RepositoryContext> {
  const failure = 'Could not read repository references.';
  const result = await requestJson(fetch, '/api/projects/' + id + '/context/references', {}, failure) as RepositoryContext | null;
  if (!Array.isArray(result?.files)) throw new Error(failure);
  return result;
}

async function settings(path: string, input?: unknown): Promise<ProjectSettings> {
  const failure = 'Could not read project settings.';
  const result = await requestJson(fetch, '/api/projects/' + path, jsonOptions(input), failure);
  if (!result || typeof result !== 'object' || !('revision' in result) || !Number.isInteger(result.revision)) throw new Error(failure);
  return result as ProjectSettings;
}
export const projectSettings = (id: string, input?: ProjectSettings) => settings(id + '/settings', input);
// Opens the system's folder window and saves the choice. Unchanged when it was closed.
export const chooseProjectFolder = (id: string) => settings(id + '/folder', {});
