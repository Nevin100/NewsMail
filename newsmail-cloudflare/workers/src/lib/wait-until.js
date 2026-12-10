// Register a promise with the Worker's ExecutionContext when one exists.
//
// IMPORTANT: reading c.executionCtx THROWS ("This context has no
// ExecutionContext") when the request wasn't dispatched by the Workers
// runtime — e.g. app.request() in tests. Optional chaining does NOT
// help because the getter itself throws. So the access is try/catch
// guarded. The caller still owns error handling on the promise.

export function waitUntilSafe(c, promise) {
  try {
    c.executionCtx?.waitUntil?.(promise);
  } catch {
    // No ExecutionContext — the promise still runs fire-and-forget.
  }
}