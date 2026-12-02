import type { DatabaseSync } from 'node:sqlite';
import { createProjectSettingsRepository } from './settings-repository.ts';
import { createSettingsService } from './settings-service.ts';

export function createProjectSettings(db: DatabaseSync) {
  return createSettingsService(createProjectSettingsRepository(db));
}
