import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_DB_VERSION, openWorkspaceDb, request, transact } from '../lib/workspace/db';

let counter = 0;
const freshName = () => `workspace-test-${++counter}`;

describe('workspace database', () => {
  it('creates the first-version stores and their indexes', async () => {
    const db = await openWorkspaceDb(freshName());
    expect(db.version).toBe(WORKSPACE_DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual(['favorites', 'glossaries', 'glossaryEntries', 'history', 'styles']);
    const tx = db.transaction(['history', 'glossaryEntries'], 'readonly');
    expect([...tx.objectStore('history').indexNames].sort()).toEqual(['createdAt', 'type']);
    expect([...tx.objectStore('glossaryEntries').indexNames]).toEqual(['glossaryId']);
    db.close();
  });

  it('keeps committed records when the database is reopened', async () => {
    const name = freshName();
    const first = await openWorkspaceDb(name);
    await transact(first, 'favorites', 'readwrite', (tx) =>
      request(tx.objectStore('favorites').put({ id: 'f1', src: 'hello', createdAt: 1 })),
    );
    first.close();
    const second = await openWorkspaceDb(name);
    const stored = await transact(second, 'favorites', 'readonly', (tx) => request(tx.objectStore('favorites').get('f1')));
    expect(stored).toEqual({ id: 'f1', src: 'hello', createdAt: 1 });
    second.close();
  });

  it('rolls back every write of a transaction whose work fails', async () => {
    const db = await openWorkspaceDb(freshName());
    await expect(
      transact(db, 'styles', 'readwrite', async (tx) => {
        await request(tx.objectStore('styles').put({ id: 's1' }));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const count = await transact(db, 'styles', 'readonly', (tx) => request(tx.objectStore('styles').count()));
    expect(count).toBe(0);
    db.close();
  });

  it('rejects a duplicate key written with add', async () => {
    const db = await openWorkspaceDb(freshName());
    await transact(db, 'styles', 'readwrite', (tx) => request(tx.objectStore('styles').add({ id: 's1' })));
    await expect(
      transact(db, 'styles', 'readwrite', (tx) => request(tx.objectStore('styles').add({ id: 's1' }))),
    ).rejects.toBeTruthy();
    db.close();
  });
});
