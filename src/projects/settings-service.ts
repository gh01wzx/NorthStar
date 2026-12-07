import type { ProjectSettings } from '../shared/project-settings.ts';
import { ProjectInputError } from './validation.ts';
import type { createProjectSettingsRepository } from './settings-repository.ts';

export function createSettingsService(repository: ReturnType<typeof createProjectSettingsRepository>, validPath: (path: string) => boolean) {
  return {
    read: repository.read,
    save(id: string, input: unknown) {
      if (!input || typeof input !== 'object') throw new ProjectInputError('Enter project settings.');
      const fields = input as Record<string, unknown>;
      const current = repository.read(id);
      if (fields.revision !== current.revision) throw new ProjectInputError('Settings changed. Reopen and try again.');
      // Each field has its own whole sentence, so it can be translated.
      function value(key: string, max: number, tooLong: string) {
        const text = fields[key];
        if (typeof text !== 'string' || text.length > max) throw new ProjectInputError(tooLong);
        return text.trim();
      }
      const next: ProjectSettings = { revision: current.revision + 1,
        requirements: value('requirements', 12000, 'Shorten what matters in this project to 12000 characters.'),
        decisions: value('decisions', 6000, 'Shorten what is already decided to 6000 characters.'),
        references: value('references', 2000, 'Shorten the references to 2000 characters.'),
        sourcePath: value('sourcePath', 2000, 'Shorten the project folder path to 2000 characters.') };
      if (next.sourcePath && !validPath(next.sourcePath)) throw new ProjectInputError('Use an absolute repository folder.');
      repository.save(id, next);
      return next;
    },
  };
}
