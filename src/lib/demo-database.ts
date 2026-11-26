export function isDisposableDatabase(databaseUrl: string | undefined): boolean {
  if (!databaseUrl) return false;
  try { return /_(demo|test)$/.test(new URL(databaseUrl).pathname.slice(1)); }
  catch { return false; }
}
