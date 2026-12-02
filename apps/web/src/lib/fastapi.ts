// apps/web/src/lib/fastapi.ts

export function getFastApiUrl(): string | null {
  const raw = process.env.FASTAPI_URL?.trim();
  if (!raw || raw.includes('[SENSITIVE]')) {
    return null;
  }
  return raw.replace(/\/+$/, '');
}

export function getFastApiApiKey(): string | null {
  const raw = process.env.FASTAPI_API_KEY?.trim();
  if (!raw || raw.includes('[SENSITIVE]')) {
    return null;
  }
  return raw;
}

export async function proxyJsonToFastApi<T = any>(
  path: string,
  init?: RequestInit,
  timeoutMs = Number(process.env.FASTAPI_TIMEOUT_MS) || 3000
): Promise<{ status: number; data: T } | null> {
  const baseUrl = getFastApiUrl();
  if (!baseUrl) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const apiKey = getFastApiApiKey();

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'X-PrimeSeat-Key': apiKey } : {}),
        ...(init?.headers || {}),
      },
      signal: controller.signal,
      cache: 'no-store',
    });

    const data = (await res.json()) as T;
    if (res.status >= 500) {
      return null;
    }

    return { status: res.status, data };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
