import { createPgSupabaseCompat } from '../../services/aws/pgSupabaseCompat.js';

let injectedPgPool = null;
let injectedRedis = null;
let injectedCompat = null;
let fallbackRedis = undefined;
let fallbackSupabase = undefined;

function createIoredisAdapter(redisClient) {
  return {
    async get(key) {
      return redisClient.get(key);
    },
    async set(key, val, opts = {}) {
      if (opts?.ex) {
        return redisClient.set(key, val, 'EX', opts.ex);
      }
      return redisClient.set(key, val);
    },
    async del(...keys) {
      if (!keys.length) return 0;
      return redisClient.del(...keys);
    },
  };
}

// Initialize direct Postgres / Redis / fallback clients at module load so getServerSupabase() stays synchronous
async function initDefaultInfra() {
  if (!injectedRedis) {
    if (process.env.REDIS_URL) {
      try {
        const { default: Redis } = await import('ioredis');
        injectedRedis = new Redis(process.env.REDIS_URL);
        fallbackRedis = createIoredisAdapter(injectedRedis);
      } catch {
        fallbackRedis = null;
      }
    } else {
      const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
      const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
      if (url && token) {
        try {
          const { Redis } = await import('@upstash/redis');
          fallbackRedis = new Redis({ url, token });
        } catch {
          fallbackRedis = null;
        }
      } else {
        fallbackRedis = null;
      }
    }
  }

  if (!injectedCompat) {
    if (process.env.DATABASE_URL) {
      try {
        const { Pool } = await import('pg');
        const isRemote =
          !process.env.DATABASE_URL.includes('localhost') &&
          !process.env.DATABASE_URL.includes('127.0.0.1') &&
          !process.env.DATABASE_URL.includes('@postgres:');
        injectedPgPool = new Pool({
          connectionString: process.env.DATABASE_URL,
          max: 12,
          ...(isRemote ? { ssl: { rejectUnauthorized: false } } : {}),
        });
        injectedCompat = createPgSupabaseCompat(injectedPgPool);
        fallbackSupabase = injectedCompat;
        return;
      } catch {
        // Fall through
      }
    }

    const sbUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
    const sbKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      '';
    if (sbUrl && sbKey) {
      try {
        const { createClient } = await import('@supabase/supabase-js');
        fallbackSupabase = createClient(sbUrl, sbKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
      } catch {
        fallbackSupabase = null;
      }
    } else {
      fallbackSupabase = null;
    }
  }
}

await initDefaultInfra();

export function setLocalInfra({ pgPool = null, redis = null } = {}) {
  if (pgPool) {
    injectedPgPool = pgPool;
    injectedCompat = createPgSupabaseCompat(pgPool);
    fallbackSupabase = injectedCompat;
  }
  if (redis) {
    injectedRedis = redis;
    fallbackRedis = createIoredisAdapter(redis);
  }
}

export function getRawPgPool() {
  return injectedPgPool;
}

export function getRedisClient() {
  return fallbackRedis || null;
}

export function getServerSupabase() {
  return injectedCompat || fallbackSupabase || null;
}

export async function redisGetJson(key) {
  const redis = getRedisClient();
  if (!redis || !key) return null;
  try {
    const val = await redis.get(key);
    if (val === null || val === undefined) return null;
    return typeof val === 'string' ? JSON.parse(val) : val;
  } catch {
    return null;
  }
}

export async function redisSetJson(key, value, ttlSeconds = 60) {
  const redis = getRedisClient();
  if (!redis || !key) return false;
  try {
    await redis.set(key, JSON.stringify(value), { ex: ttlSeconds });
    return true;
  } catch {
    return false;
  }
}

export async function redisDeleteKeys(...keys) {
  const redis = getRedisClient();
  const cleanKeys = keys.flat().filter(Boolean);
  if (!redis || cleanKeys.length === 0) return 0;
  try {
    return await redis.del(...cleanKeys);
  } catch {
    return 0;
  }
}

export async function respondWithRedisCache(
  req,
  res,
  { key, ttlSeconds = 60, loader, cacheControl = '' }
) {
  const forceRefresh = req.query?.refresh === '1' || req.query?.refresh === 'true';
  const hasRedis = Boolean(getRedisClient());
  const defaultHeader =
    cacheControl ||
    (forceRefresh
      ? 'no-cache, no-store, must-revalidate'
      : 'public, max-age=10, s-maxage=20, stale-while-revalidate=60');

  if (!forceRefresh && hasRedis) {
    const cached = await redisGetJson(key);
    if (cached !== null) {
      res.setHeader('X-Cache', 'HIT');
      res.setHeader('Cache-Control', cacheControl || defaultHeader);
      return res.status(200).json({ ok: true, cache: 'HIT', data: cached });
    }
  }

  const data = await loader();
  if (data !== null && data !== undefined && hasRedis) {
    await redisSetJson(key, data, ttlSeconds);
  }

  res.setHeader('X-Cache', hasRedis ? 'MISS' : 'BYPASS');
  res.setHeader('Cache-Control', defaultHeader);
  return res
    .status(200)
    .json({ ok: true, cache: hasRedis ? 'MISS' : 'BYPASS', data });
}
