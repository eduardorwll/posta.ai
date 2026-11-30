import { Database } from 'bun:sqlite';

import { LocalDatabase, type SqlDriver, type SqlParam } from '@/data/localDb';

export function createInMemoryLocalDb(): { db: LocalDatabase; raw: Database } {
  const raw = new Database(':memory:');
  const driver: SqlDriver = {
    exec: async (sql: string) => {
      raw.exec(sql);
    },
    run: async (sql: string, params: SqlParam[] = []) => {
      const res = raw.query(sql).run(...params);
      return { changes: res.changes };
    },
    getFirst: async <T>(sql: string, params: SqlParam[] = []) => {
      const row = raw.query<T>(sql).get(...params);
      return row ?? null;
    },
    getAll: async <T>(sql: string, params: SqlParam[] = []) => {
      return raw.query<T>(sql).all(...params);
    },
  };
  return { db: new LocalDatabase(driver), raw };
}
