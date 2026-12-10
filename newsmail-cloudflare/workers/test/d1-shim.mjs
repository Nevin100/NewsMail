// D1-compatible shim over node:sqlite, for tests only.
// Implements the subset of the D1 API the Worker uses:
//   db.prepare(sql).bind(...params).all()   -> { results, success }
//   db.prepare(sql).bind(...params).first() -> row | null
//   db.prepare(sql).bind(...params).run()   -> { success, meta: { changes } }
// The Worker code never sees this — it only talks to env.DB.
import { DatabaseSync } from "node:sqlite";

export function createTestDb(schemaSql) {
  const sqlite = new DatabaseSync(":memory:");
  // Strip full-line -- comments first (they may contain semicolons),
  // then execute one statement at a time.
  const cleaned = schemaSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  for (const stmt of cleaned.split(";")) {
    const s = stmt.trim();
    if (s) sqlite.exec(s);
  }

  return {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            all: async () => ({
              results: sqlite.prepare(sql).all(...params),
              success: true,
            }),
            first: async () => sqlite.prepare(sql).get(...params) ?? null,
            run: async () => {
              const info = sqlite.prepare(sql).run(...params);
              return {
                success: true,
                meta: {
                  changes: info.changes,
                  last_row_id: info.lastInsertRowid,
                },
              };
            },
          };
        },
      };
    },
  };
}
