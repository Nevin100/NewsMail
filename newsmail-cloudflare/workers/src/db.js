// Minimal D1 data layer. All SQL is parameterised; ids are UUID strings.
// Rows are returned in the same shape the old Mongoose API returned
// (_id, createdAt, updatedAt as ISO strings) so the frontend needs no changes.

export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

// D1 returns rows with `id`; the frontend expects Mongoose-style `_id`.
export function toApi(row) {
  if (!row) return null;
  const { id, ...rest } = row;
  return { _id: id, ...rest };
}

export function toApiList(rows) {
  return (rows || []).map(toApi);
}

export async function dbAll(db, sql, ...params) {
  const { results } = await db.prepare(sql).bind(...params).all();
  return results || [];
}

export async function dbFirst(db, sql, ...params) {
  const row = await db.prepare(sql).bind(...params).first();
  return row ?? null;
}

// Returns { changes } — D1's .run() meta. lastRowId is not meaningful
// here because ids are client-generated UUIDs.
export async function dbRun(db, sql, ...params) {
  const res = await db.prepare(sql).bind(...params).run();
  return { changes: res.meta?.changes ?? 0, success: res.success };
}