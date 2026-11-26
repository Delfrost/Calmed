export async function apiRequest<T = Record<string, unknown>>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options, headers: { ...(options?.body ? { 'Content-Type': 'application/json' } : {}), ...options?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Unable to complete the request. Please retry.');
  return data as T;
}
