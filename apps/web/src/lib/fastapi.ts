// apps/web/src/lib/fastapi.ts

export function getFastApiUrl(): string | null {
  const raw = process.env.FASTAPI_URL?.trim();
  if (!raw || raw.includes('[SENSITIVE]')) {
    return null;
  }
  return raw.replace(/\/+$/, '');
}

export async function proxyJsonToFastApi<T = any>(
  path: string,
  init?: RequestInit,
  timeoutMs = 1500
): Promise<{ status: number; data: T } | null> {
  const baseUrl = getFastApiUrl();
  if (!baseUrl) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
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
