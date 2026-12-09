import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_DB_VERSION, openWorkspaceDb, request, transact } from '../lib/workspace/db';

let counter = 0;
const freshName = () => `workspace-test-${++counter}`;

describe('workspace database', () => {
  it('creates every store and its indexes', async () => {
    const db = await openWorkspaceDb(freshName());
    expect(db.version).toBe(WORKSPACE_DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual([
      'docParagraphs', 'docs', 'favorites', 'glossaries', 'glossaryEntries', 'graphicImages', 'graphicPages', 'graphics',
      'history', 'styles',
    ]);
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

  it('upgrades a version-1 database without losing its records', async () => {
    const name = freshName();
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => {
        const history = open.result.createObjectStore('history', { keyPath: 'id' });
        history.createIndex('createdAt', 'createdAt');
        history.createIndex('type', 'type');
        open.result.createObjectStore('favorites', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        open.result.createObjectStore('styles', { keyPath: 'id' });
        open.result.createObjectStore('glossaries', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        open.result.createObjectStore('glossaryEntries', { keyPath: 'id' }).createIndex('glossaryId', 'glossaryId');
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await transact(legacy, 'history', 'readwrite', (tx) => request(tx.objectStore('history').put({ id: 'h1', type: 'text', createdAt: 1 })));
    legacy.close();

    const upgraded = await openWorkspaceDb(name);
    expect(upgraded.version).toBe(WORKSPACE_DB_VERSION);
    expect([...upgraded.objectStoreNames]).toEqual(expect.arrayContaining(['docs', 'docParagraphs', 'graphics', 'graphicPages', 'graphicImages', 'history']));
    const kept = await transact(upgraded, 'history', 'readonly', (tx) => request(tx.objectStore('history').get('h1')));
    expect(kept).toEqual({ id: 'h1', type: 'text', createdAt: 1 });
    upgraded.close();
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
