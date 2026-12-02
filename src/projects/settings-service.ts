import { isAbsolute } from 'node:path';
import type { ProjectSettings } from '../shared/project-settings.ts';
import { ProjectInputError } from './validation.ts';
import type { createProjectSettingsRepository } from './settings-repository.ts';

export function createSettingsService(repository: ReturnType<typeof createProjectSettingsRepository>) {
  return {
    read: repository.read,
    save(id: string, input: unknown) {
      if (!input || typeof input !== 'object') throw new ProjectInputError('Enter project settings.');
      const fields = input as Record<string, unknown>;
      const current = repository.read(id);
      if (fields.revision !== current.revision) throw new ProjectInputError('Settings changed. Reopen and try again.');
      function value(key: string, max: number) {
        const text = fields[key];
        if (typeof text !== 'string' || text.length > max) throw new ProjectInputError('Check the length of ' + key + '.');
        return text.trim();
      }
      const next: ProjectSettings = { revision: current.revision + 1, requirements: value('requirements', 12000),
        decisions: value('decisions', 6000), references: value('references', 2000), sourcePath: value('sourcePath', 2000) };
      if (next.sourcePath && !isAbsolute(next.sourcePath)) throw new ProjectInputError('Use an absolute repository folder.');
      repository.save(id, next);
      return next;
    },
  };
}
