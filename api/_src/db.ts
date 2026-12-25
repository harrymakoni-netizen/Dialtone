// The database, behind two functions, so that tests can use a throwaway one.

import pg from "pg";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export type Query = (sql: string, values?: unknown[]) => Promise<Row[]>;
export type Db = {
  query: Query;
  /** Runs the work as one unit: all of it is saved, or none of it. */
  tx: <T>(work: (query: Query) => Promise<T>) => Promise<T>;
};

export function connect(url: string): Db & { end: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  return {
    query: async (sql, values) => (await pool.query(sql, values)).rows,
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await work(async (sql, values) => (await client.query(sql, values)).rows);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
    end: () => pool.end(),
  };
}
