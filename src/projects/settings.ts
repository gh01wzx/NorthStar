import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { createProjectSettingsRepository } from './settings-repository.ts';
import { createSettingsService } from './settings-service.ts';

export function createProjectSettings(db: WorkspaceDatabase) {
  return createSettingsService(createProjectSettingsRepository(db));
}
