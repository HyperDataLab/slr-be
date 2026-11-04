import { createClient, type RedisClientType } from 'redis';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';

const logger = createLogger('CACHE');
const MAX_LOCAL_ENTRIES = 5_000;
const MAX_CACHE_VALUE_BYTES = 2 * 1024 * 1024;
const REDIS_COMMAND_TIMEOUT_MS = 200;
const REDIS_INVALIDATION_TIMEOUT_MS = 5_000;
type LocalEntry = { value: string; expiresAt: number; localOnly: boolean };

class CacheService {
  private readonly local = new Map<string, LocalEntry>();
  private readonly redis?: RedisClientType;
  private connectStarted = false;

  constructor() {
    if (!env.REDIS_URL) return;
    this.redis = createClient({ url: env.REDIS_URL });
    this.redis.on('error', (err) => logger.warn({ err }, 'Redis cache connection error; using process-local cache when unavailable'));
    this.redis.on('ready', () => logger.info('Redis cache connected'));
  }

  start(): void {
    if (!this.redis) {
      logger.warn('REDIS_URL is not configured; using process-local cache');
      return;
    }
    void this.connectRedis();
  }

  private async connectRedis(): Promise<boolean> {
    if (!this.redis) return false;
    if (this.redis.isReady) return true;
    if (!this.connectStarted && !this.redis.isOpen) {
      this.connectStarted = true;
      void this.redis.connect().catch((err) => {
        this.connectStarted = false;
        logger.warn({ err }, 'Redis cache unavailable; using process-local cache');
      });
    }
    return this.redis.isReady;
  }

  private readLocal<T>(key: string, localOnlyOnly = false): T | null {
    const entry = this.local.get(key);
    if (!entry) return null;
    if (localOnlyOnly && !entry.localOnly) return null;
    if (entry.expiresAt <= Date.now()) {
      this.local.delete(key);
      return null;
    }
    this.local.delete(key);
    this.local.set(key, entry);
    return JSON.parse(entry.value) as T;
  }

  private writeLocal(key: string, value: string, ttlMs: number, localOnly: boolean): void {
    const now = Date.now();
    for (const [entryKey, entry] of this.local) {
      if (entry.expiresAt <= now) this.local.delete(entryKey);
    }
    this.local.delete(key);
    this.local.set(key, { value, expiresAt: now + ttlMs, localOnly });
    while (this.local.size > MAX_LOCAL_ENTRIES) {
      const oldest = this.local.keys().next().value;
      if (oldest === undefined) break;
      this.local.delete(oldest);
    }
  }

  private async boundedRedis<T>(operation: Promise<T>, timeoutMs = REDIS_COMMAND_TIMEOUT_MS): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Redis command timed out after ${timeoutMs}ms`)), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const localOnly = this.readLocal<T>(key, true);
    if (localOnly !== null) return localOnly;
    if (await this.connectRedis()) {
      try {
        const raw = await this.boundedRedis(this.redis!.get(key));
        return raw === null ? null : JSON.parse(raw) as T;
      } catch (err) {
        logger.warn({ err }, 'Redis cache read failed; checking process-local cache');
      }
    }
    return this.readLocal<T>(key);
  }

  async set(key: string, value: unknown, ttlMs: number, options: { shared?: boolean } = {}): Promise<void> {
    if (ttlMs <= 0) return;
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_CACHE_VALUE_BYTES) return;
    this.writeLocal(key, serialized, ttlMs, options.shared === false);
    if (options.shared === false) return;
    if (await this.connectRedis()) {
      try {
        await this.boundedRedis(this.redis!.set(key, serialized, { PX: ttlMs }));
      } catch (err) {
        logger.warn({ err }, 'Redis cache write failed; keeping process-local entry');
      }
    }
  }

  async delete(key: string): Promise<void> {
    this.local.delete(key);
    if (await this.connectRedis()) {
      try {
        await this.boundedRedis(this.redis!.del(key));
      } catch (err) {
        logger.warn({ err }, 'Redis cache invalidation failed');
      }
    }
  }

  async deleteByPrefix(prefix: string): Promise<void> {
    for (const key of this.local.keys()) {
      if (key.startsWith(prefix)) this.local.delete(key);
    }
    if (await this.connectRedis()) {
      try {
        const keys: string[] = [];
        await this.boundedRedis((async () => {
          for await (const batch of this.redis!.scanIterator({ MATCH: `${prefix}*`, COUNT: 250 })) keys.push(...batch);
          if (keys.length) await Promise.all(keys.map((key) => this.redis!.del(key)));
        })(), REDIS_INVALIDATION_TIMEOUT_MS);
      } catch (err) {
        logger.warn({ err }, 'Redis cache prefix invalidation failed');
      }
    }
  }

  async close(): Promise<void> {
    if (this.redis?.isOpen) {
      try {
        await this.redis.quit();
      } catch (err) {
        logger.warn({ err }, 'Failed to close Redis cache connection cleanly');
      }
    }
  }
}

export const cacheService = new CacheService();
