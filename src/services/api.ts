import { withProcessing } from './processing';

function resolveApiBaseUrl() {
  const rawValue = import.meta.env.VITE_API_URL?.trim();
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalhost = ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname);

  if (rawValue) {
    const candidate = rawValue.replace(/\/+$/, '');

    if (/^https?:\/\//i.test(candidate)) {
      try {
        const parsed = new URL(candidate);
        const pathname = parsed.pathname.replace(/\/+$/, '');

        if (pathname && pathname !== '/' && !pathname.startsWith('/api')) {
          return `${parsed.origin}${pathname}`;
        }

        return parsed.origin;
      } catch {
        return candidate;
      }
    }

    if (/^[a-z0-9.-]+(\.[a-z0-9.-]+)+(:\d+)?$/i.test(candidate)) {
      return `https://${candidate}`;
    }

    return candidate;
  }

  if (isLocalhost) {
    return 'http://localhost:3334';
  }

  if (typeof window !== 'undefined' && window.location.origin) {
    return window.location.origin;
  }

  return 'https://manager.nexvg.com.br';
}

const API_BASE_URL = resolveApiBaseUrl();

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const baseUrl = API_BASE_URL ? `${API_BASE_URL}/` : `${window.location.origin}/`;
  const normalizedPath = path.startsWith('/') ? path.slice(1) : path;
  const response = await fetch(new URL(normalizedPath, baseUrl), {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!response.ok) {
    let errorMessage = 'Erro na requisição';

    try {
      const errorData = await response.json();
      errorMessage = errorData.message || errorData.error || errorMessage;
    } catch {
      try {
        const text = await response.text();
        if (text) {
          errorMessage = text;
        }
      } catch {
        // noop
      }
    }

    throw new Error(errorMessage);
  }

  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    return response.json() as Promise<T>;
  }

  return undefined as T;
}

// Mutations show the global processing overlay; reads (GET) do not.
const mutate = <T>(path: string, options: RequestInit, message: string) =>
  withProcessing(() => request<T>(path, options), message);

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    mutate<T>(path, { method: 'POST', body: JSON.stringify(body) }, 'Salvando informações…'),
  put: <T>(path: string, body?: unknown) =>
    mutate<T>(path, { method: 'PUT', body: JSON.stringify(body) }, 'Atualizando informações…'),
  patch: <T>(path: string, body?: unknown) =>
    mutate<T>(path, { method: 'PATCH', body: JSON.stringify(body) }, 'Atualizando informações…'),
  delete: <T>(path: string) => mutate<T>(path, { method: 'DELETE' }, 'Excluindo registro…'),
};
