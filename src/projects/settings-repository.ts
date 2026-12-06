import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { emptyProjectSettings } from '../shared/project-settings.ts';
import type { ProjectSettings } from '../shared/project-settings.ts';

export function createProjectSettingsRepository(db: WorkspaceDatabase) {
  function read(id: string): ProjectSettings {
    const row = db.prepare('SELECT settings_json FROM project_settings WHERE project_id=?').get(id);
    if (!row) return { ...emptyProjectSettings };
    // Settings of earlier versions also held models, a budget and a preview command. They are ignored.
    const { revision, requirements, decisions, references, sourcePath } = JSON.parse(String(row.settings_json)) as ProjectSettings;
    return { revision, requirements, decisions, references, sourcePath };
  }
  return { read,
    save(id: string, next: ProjectSettings) {
      db.prepare(`INSERT INTO project_settings VALUES (?,?) ON CONFLICT(project_id)
        DO UPDATE SET settings_json=excluded.settings_json`).run(id, JSON.stringify(next));
    },
  };
}
