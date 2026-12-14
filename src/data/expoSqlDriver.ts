import { LocalDatabase, type SqlDriver, type SqlParam } from '@/data/localDb';

let singletonDbPromise: Promise<LocalDatabase> | null = null;

/**
 * Abre o singleton do `expo-sqlite` no dispositivo móvel (lazy import para manter
 * `LocalDatabase` 100% testável no `bun test` via `bun:sqlite`).
 */
export async function getExpoLocalDatabase(): Promise<LocalDatabase> {
  if (!singletonDbPromise) {
    singletonDbPromise = (async () => {
      const SQLite = await import('expo-sqlite');
      const nativeDb = await SQLite.openDatabaseAsync('posta_ai_v2.db');
      const driver: SqlDriver = {
        exec: async (sql: string) => {
          await nativeDb.execAsync(sql);
        },
        run: async (sql: string, params: SqlParam[] = []) => {
          const result = await nativeDb.runAsync(sql, params);
          return { changes: result.changes };
        },
        getFirst: async <T>(sql: string, params: SqlParam[] = []) => {
          return nativeDb.getFirstAsync<T>(sql, params);
        },
        getAll: async <T>(sql: string, params: SqlParam[] = []) => {
          return nativeDb.getAllAsync<T>(sql, params);
        },
      };
      const db = new LocalDatabase(driver);
      await db.init();
      return db;
    })().catch((err) => {
      singletonDbPromise = null;
      throw err;
    });
  }
  return singletonDbPromise;
}
