import type { DatabaseSync } from 'node:sqlite';
import { isAbsolute } from 'node:path';
import { emptyProjectSettings } from '../shared/project-settings.ts';
import type { ProjectSettings } from '../shared/project-settings.ts';
import { ProjectInputError } from './validation.ts';

export function createProjectSettings(db: DatabaseSync) {
  function read(id: string): ProjectSettings {
    const row = db.prepare('SELECT settings_json FROM project_settings WHERE project_id=?').get(id);
    if (!row) return { ...emptyProjectSettings };
    // Settings of earlier versions also held models, a budget and a preview command. They are ignored.
    const { revision, requirements, decisions, references, sourcePath } = JSON.parse(String(row.settings_json)) as ProjectSettings;
    return { revision, requirements, decisions, references, sourcePath };
  }
  return {
    read,
    save(id: string, input: unknown) {
      if (!input || typeof input !== 'object') throw new ProjectInputError('Enter project settings.');
      const fields = input as Record<string, unknown>;
      const current = read(id);
      if (fields.revision !== current.revision) throw new ProjectInputError('Settings changed. Reopen and try again.');
      function value(key: string, max: number) {
        const text = fields[key];
        if (typeof text !== 'string' || text.length > max) throw new ProjectInputError('Check the length of ' + key + '.');
        return text.trim();
      }
      const next: ProjectSettings = { revision: current.revision + 1, requirements: value('requirements', 12000),
        decisions: value('decisions', 6000), references: value('references', 2000), sourcePath: value('sourcePath', 2000) };
      if (next.sourcePath && !isAbsolute(next.sourcePath)) throw new ProjectInputError('Use an absolute repository folder.');
      db.prepare(`INSERT INTO project_settings VALUES (?,?) ON CONFLICT(project_id)
        DO UPDATE SET settings_json=excluded.settings_json`).run(id, JSON.stringify(next));
      return next;
    },
  };
}
