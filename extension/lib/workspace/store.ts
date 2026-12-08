// The workspace data layer as pages use it: one set of repositories over the shared database.

import { workspaceDb } from './db';
import { createDocsRepo } from './docs';
import { createGlossariesRepo } from './glossaries';
import { createFavoritesRepo, createHistoryRepo } from './history';
import { createStylesRepo } from './styles';

export function createWorkspaceStore(getDb: () => Promise<IDBDatabase> = workspaceDb) {
  return {
    history: createHistoryRepo(getDb),
    favorites: createFavoritesRepo(getDb),
    styles: createStylesRepo(getDb),
    glossaries: createGlossariesRepo(getDb),
    docs: createDocsRepo(getDb),
  };
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>;

export const workspaceStore: WorkspaceStore = createWorkspaceStore();
