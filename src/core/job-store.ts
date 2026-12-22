import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { JobPlaylistRecord, JobRecord } from './job';
import type { CachedMatch } from './matching';

interface SypDB extends DBSchema {
  jobs: {
    key: string;
    value: JobRecord;
    indexes: { byUpdated: string };
  };
  jobPlaylists: {
    key: [string, number];
    value: JobPlaylistRecord;
    indexes: { byJob: string };
  };
  matchCache: {
    key: string;
    value: CachedMatch & { key: string };
  };
  budgets: {
    key: string;
    value: { key: string; stamps: number[] };
  };
}

const DB_NAME = 'syp';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<SypDB>> | undefined;

export function getDb(): Promise<IDBPDatabase<SypDB>> {
  dbPromise ??= openDB<SypDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
      jobs.createIndex('byUpdated', 'updatedAt');
      const pls = db.createObjectStore('jobPlaylists', { keyPath: ['jobId', 'index'] });
      pls.createIndex('byJob', 'jobId');
      db.createObjectStore('matchCache', { keyPath: 'key' });
      db.createObjectStore('budgets', { keyPath: 'key' });
    },
  });
  return dbPromise;
}

/** For tests: close and delete the database so each test starts clean. */
export async function resetDbForTests(): Promise<void> {
  if (dbPromise) {
    try {
      (await dbPromise).close();
    } catch {
      // ignore
    }
    dbPromise = undefined;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

export const jobStore = {
  async list(): Promise<JobRecord[]> {
    const db = await getDb();
    const all = await db.getAllFromIndex('jobs', 'byUpdated');
    return all.reverse();
  },
  async get(id: string): Promise<JobRecord | undefined> {
    return (await getDb()).get('jobs', id);
  },
  async put(job: JobRecord): Promise<void> {
    await (await getDb()).put('jobs', job);
  },
  async delete(id: string): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(['jobs', 'jobPlaylists'], 'readwrite');
    await tx.objectStore('jobs').delete(id);
    const idx = tx.objectStore('jobPlaylists').index('byJob');
    let cursor = await idx.openCursor(id);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  },
  async getPlaylists(jobId: string): Promise<JobPlaylistRecord[]> {
    const db = await getDb();
    const items = await db.getAllFromIndex('jobPlaylists', 'byJob', jobId);
    return items.sort((a, b) => a.index - b.index);
  },
  async getPlaylist(jobId: string, index: number): Promise<JobPlaylistRecord | undefined> {
    return (await getDb()).get('jobPlaylists', [jobId, index]);
  },
  async putPlaylist(rec: JobPlaylistRecord): Promise<void> {
    await (await getDb()).put('jobPlaylists', rec);
  },
};

export const matchCacheStore = {
  async get(key: string): Promise<CachedMatch | undefined> {
    const v = await (await getDb()).get('matchCache', key);
    if (!v) return undefined;
    const { key: _k, ...rest } = v;
    return rest;
  },
  async put(key: string, value: CachedMatch): Promise<void> {
    await (await getDb()).put('matchCache', { key, ...value });
  },
  async clear(): Promise<void> {
    await (await getDb()).clear('matchCache');
  },
  async count(): Promise<number> {
    return (await getDb()).count('matchCache');
  },
};

export const budgetStore = {
  async load(key: string): Promise<number[]> {
    const v = await (await getDb()).get('budgets', key);
    return v?.stamps ?? [];
  },
  async save(key: string, stamps: number[]): Promise<void> {
    await (await getDb()).put('budgets', { key, stamps });
  },
};
