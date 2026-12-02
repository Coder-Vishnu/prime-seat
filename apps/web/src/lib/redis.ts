// apps/web/src/lib/redis.ts
import { createClient } from 'redis';

let redisClient: ReturnType<typeof createClient> | null = null;
let redisConnectPromise: Promise<any> | null = null;

function getUpstashRestConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token || url.includes('[SENSITIVE]') || !url.startsWith('http')) {
    return null;
  }
  return { url, token };
}

async function upstashCommand<T = any>(command: (string | number)[]): Promise<T | null> {
  const cfg = getUpstashRestConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { result?: T; error?: string };
    if (payload.error) return null;
    return (payload.result ?? null) as T | null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function redisPipeline(commands: (string | number)[][]): Promise<any[] | null> {
  const cfg = getUpstashRestConfig();
  if (!cfg || commands.length === 0) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getRedisClient() {
  if (getUpstashRestConfig()) {
    return null;
  }
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.includes('[SENSITIVE]')) {
    return null;
  }
  if (!redisClient) {
    try {
      redisClient = createClient({
        url: redisUrl,
        socket: {
          connectTimeout: 3000,
        },
      });
      redisClient.on('error', (err) => {
        console.warn('[Redis] Connection warning:', err);
      });
      redisConnectPromise = redisClient.connect().catch((err) => {
        console.warn('[Redis] Initial connect failed:', err);
        redisClient = null;
        redisConnectPromise = null;
      });
      await redisConnectPromise;
    } catch (err) {
      console.warn('[Redis] Setup failed:', err);
      redisClient = null;
    }
  }
  return redisClient;
}

export async function redisGet(key: string): Promise<string | null> {
  if (getUpstashRestConfig()) {
    const res = await upstashCommand<string | null>(['GET', key]);
    return res !== null ? String(res) : null;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    return await client.get(key);
  }
  return null;
}

export async function redisSet(key: string, val: string, ttlSec?: number): Promise<boolean> {
  if (getUpstashRestConfig()) {
    const cmd: (string | number)[] = ttlSec ? ['SET', key, val, 'EX', ttlSec] : ['SET', key, val];
    const res = await upstashCommand<string>(cmd);
    return res === 'OK';
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    if (ttlSec) {
      await client.set(key, val, { EX: ttlSec });
    } else {
      await client.set(key, val);
    }
    return true;
  }
  return false;
}

export async function redisDel(key: string): Promise<boolean> {
  if (getUpstashRestConfig()) {
    await upstashCommand<number>(['DEL', key]);
    return true;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.del(key);
    return true;
  }
  return false;
}

export async function redisSMembers(key: string): Promise<string[]> {
  if (getUpstashRestConfig()) {
    const res = await upstashCommand<string[]>(['SMEMBERS', key]);
    return Array.isArray(res) ? res : [];
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    return await client.sMembers(key);
  }
  return [];
}

export async function redisSAdd(key: string, member: string): Promise<boolean> {
  if (getUpstashRestConfig()) {
    const res = await upstashCommand<number>(['SADD', key, member]);
    return res !== null;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.sAdd(key, member);
    return true;
  }
  return false;
}

export async function redisSRem(key: string, member: string): Promise<boolean> {
  if (getUpstashRestConfig()) {
    const res = await upstashCommand<number>(['SREM', key, member]);
    return res !== null;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.sRem(key, member);
    return true;
  }
  return false;
}

export async function redisHGetAll(key: string): Promise<Record<string, string>> {
  if (getUpstashRestConfig()) {
    const raw = await upstashCommand<string[] | Record<string, string>>(['HGETALL', key]);
    if (!raw) return {};
    if (Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (let i = 0; i < raw.length - 1; i += 2) {
        out[String(raw[i])] = String(raw[i + 1]);
      }
      return out;
    }
    return raw;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    return await client.hGetAll(key);
  }
  return {};
}

export async function redisHSet(key: string, field: string, val: string): Promise<boolean> {
  if (getUpstashRestConfig()) {
    const res = await upstashCommand<number>(['HSET', key, field, val]);
    return res !== null;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.hSet(key, field, val);
    return true;
  }
  return false;
}

export async function redisHDel(key: string, field: string): Promise<boolean> {
  if (getUpstashRestConfig()) {
    const res = await upstashCommand<number>(['HDEL', key, field]);
    return res !== null;
  }
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.hDel(key, field);
    return true;
  }
  return false;
}
