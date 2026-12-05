/**
 * Resolves the backend API base URL cleanly.
 * Uses same-origin relative '/api/*' paths by default (served by Express server.ts),
 * or an explicit VITE_API_BASE_URL when frontend and backend are hosted separately.
 */
export function getApiBaseUrl(): string {
  const configured = (import.meta.env?.VITE_API_BASE_URL || '').trim();
  return configured.replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}
