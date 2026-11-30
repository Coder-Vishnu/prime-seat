// apps/web/src/lib/redis.ts
import { createClient } from 'redis';

let redisClient: ReturnType<typeof createClient> | null = null;
let redisConnectPromise: Promise<any> | null = null;

export async function getRedisClient() {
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
  const client = await getRedisClient();
  if (client && client.isOpen) {
    return await client.get(key);
  }
  return null;
}

export async function redisSet(key: string, val: string, ttlSec?: number): Promise<boolean> {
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
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.del(key);
    return true;
  }
  return false;
}

export async function redisSMembers(key: string): Promise<string[]> {
  const client = await getRedisClient();
  if (client && client.isOpen) {
    return await client.sMembers(key);
  }
  return [];
}

export async function redisSAdd(key: string, member: string): Promise<boolean> {
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.sAdd(key, member);
    return true;
  }
  return false;
}

export async function redisSRem(key: string, member: string): Promise<boolean> {
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.sRem(key, member);
    return true;
  }
  return false;
}

export async function redisHGetAll(key: string): Promise<Record<string, string>> {
  const client = await getRedisClient();
  if (client && client.isOpen) {
    return await client.hGetAll(key);
  }
  return {};
}

export async function redisHSet(key: string, field: string, val: string): Promise<boolean> {
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.hSet(key, field, val);
    return true;
  }
  return false;
}

export async function redisHDel(key: string, field: string): Promise<boolean> {
  const client = await getRedisClient();
  if (client && client.isOpen) {
    await client.hDel(key, field);
    return true;
  }
  return false;
}
