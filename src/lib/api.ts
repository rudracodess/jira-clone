export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
}

const inFlightGetRequests = new Map<string, Promise<unknown>>();

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  const key = `${path}\u0000${options.token ?? ''}`;
  if (method === 'GET') {
    const existing = inFlightGetRequests.get(key);
    if (existing) return existing as Promise<T>;
    const request = performRequest<T>(path, options);
    inFlightGetRequests.set(key, request);
    try {
      return await request;
    } finally {
      if (inFlightGetRequests.get(key) === request) inFlightGetRequests.delete(key);
    }
  }
  return performRequest<T>(path, options);
}

async function performRequest<T>(path: string, options: RequestOptions): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errorObj = (payload as { error?: { code?: string; message?: string } } | null)
      ?.error;
    throw new ApiError(
      response.status,
      errorObj?.code ?? 'HTTP_ERROR',
      errorObj?.message ?? `Request failed with HTTP ${response.status}`
    );
  }

  return payload as T;
}
