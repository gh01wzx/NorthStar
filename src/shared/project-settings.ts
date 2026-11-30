export interface ProjectSettings {
  revision: number;
  requirements: string;
  decisions: string;
  references: string;
  sourcePath: string;
}
export interface RepositoryContext {
  revision: string;
  files: { path: string; excerpt: string; truncated: boolean }[];
}

export const emptyProjectSettings: ProjectSettings = {
  revision: 0, requirements: '', decisions: '', references: '', sourcePath: '',
};
