// apps/web/src/lib/siteAuth.ts

export const SITE_SESSION_COOKIE = 'prime_seat_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const encoder = new TextEncoder();

export function getSiteAccessPassword(): string | null {
  const raw = process.env.SITE_ACCESS_PASSWORD?.trim();
  if (!raw || raw.includes('[SENSITIVE]')) {
    return null;
  }
  return raw;
}

export function isSiteLockEnabled(): boolean {
  return Boolean(getSiteAccessPassword());
}

function getSigningSecretMaterial(password: string): string {
  const customSecret = process.env.SITE_AUTH_SECRET?.trim();
  if (customSecret && !customSecret.includes('[SENSITIVE]')) {
    return customSecret;
  }
  return `prime-seat-gate-v1:${password}`;
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ba = i < a.length ? a[i] : 0;
    const bb = i < b.length ? b[i] : 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  return constantTimeEqualBytes(encoder.encode(a), encoder.encode(b));
}

async function importHmacKey(secretMaterial: string): Promise<CryptoKey> {
  const secretDigest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    encoder.encode(secretMaterial)
  );
  return globalThis.crypto.subtle.importKey(
    'raw',
    secretDigest,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signExpiry(expiresAtMs: number, password: string): Promise<string> {
  const key = await importHmacKey(getSigningSecretMaterial(password));
  const sig = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`prime-seat-v1:${expiresAtMs}`)
  );
  return toHex(sig);
}

export async function createSessionToken(
  password: string,
  nowMs = Date.now(),
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<string> {
  const expiresAtMs = nowMs + ttlSeconds * 1000;
  const sigHex = await signExpiry(expiresAtMs, password);
  return `${expiresAtMs}.${sigHex}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  password: string,
  nowMs = Date.now()
): Promise<boolean> {
  if (!token || !password) return false;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;

  const expStr = token.slice(0, dotIdx);
  const sigHex = token.slice(dotIdx + 1).trim().toLowerCase();
  if (!/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/.test(sigHex)) {
    return false;
  }

  const expiresAtMs = Number(expStr);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    return false;
  }

  const expectedHex = await signExpiry(expiresAtMs, password);
  return constantTimeEqualStrings(sigHex, expectedHex);
}

export function sanitizeRedirectPath(rawNext: string | null | undefined): string {
  if (!rawNext) return '/';
  const trimmed = rawNext.trim();
  // Prevent open redirects (e.g. //evil.com or https://evil.com)
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  return trimmed;
}
