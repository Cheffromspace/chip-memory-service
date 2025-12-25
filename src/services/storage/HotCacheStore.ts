import { EventEmitter } from 'events';
import Redis from 'ioredis';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import { AnyMemory, MemoryType } from '../../types';

/**
 * Cache statistics
 */
export interface CacheStats {
  size: number;
  hits: number;
  misses: number;
  hitRate: number;
  byType: Record<MemoryType, number>;
}

/**
 * HotCacheStore - Redis-based hot memory cache
 *
 * Provides fast access to recently used and important memories.
 * Uses Redis sorted sets for access frequency tracking and
 * automatic TTL-based expiration.
 *
 * Key patterns:
 * - memory:hot:{id} - Individual memory objects
 * - memory:access:{type} - Sorted set for access tracking
 * - memory:recent:{sessionId} - Recent memories per session
 * - memory:user:{userId} - Memories related to a user
 * - memory:type:{type} - Memories by type
 */
export class HotCacheStore extends EventEmitter {
  private redis: Redis;

  // Stats
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly keyPrefix: string = config.redis.keyPrefix,
    private readonly defaultTTL: number = config.memory.hotCacheTTLSeconds,
    private readonly maxSize: number = config.memory.hotCacheMaxSize,
  ) {
    super();

    this.redis = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db,
      retryStrategy: (times) => {
        const delay = Math.min(
          times * config.redis.retryStrategy.retryDelayBase,
          config.redis.retryStrategy.maxRetryTime,
        );
        logger.warn('Redis connection retry', { attempt: times, delay });
        return delay;
      },
    });

    this.redis.on('connect', () => {
      logger.info('HotCacheStore connected to Redis');
      this.emit('connected');
    });

    this.redis.on('error', (err) => {
      logger.error('HotCacheStore Redis error', { error: err });
      this.emit('error', err);
    });

    this.redis.on('close', () => {
      logger.warn('HotCacheStore Redis connection closed');
    });
  }

  /**
   * Store a memory in the hot cache
   */
  async set(memory: AnyMemory, ttl?: number): Promise<void> {
    const key = this.getMemoryKey(memory.id);
    const effectiveTTL = ttl ?? this.getTTLForType(memory.type);

    try {
      const serialized = JSON.stringify(memory);

      if (effectiveTTL > 0) {
        await this.redis.setex(key, effectiveTTL, serialized);
      } else {
        // No TTL for permanent memories (like personality_lore)
        await this.redis.set(key, serialized);
      }

      // Add to type index
      await this.redis.sadd(this.getTypeKey(memory.type), memory.id);

      // Add to user index if applicable
      const userId = this.extractUserId(memory);
      if (userId) {
        await this.redis.sadd(this.getUserKey(userId), memory.id);
      }

      // Update access tracking
      await this.incrementAccess(memory.id, memory.type);

      logger.debug('Memory cached', {
        id: memory.id,
        type: memory.type,
        ttl: effectiveTTL,
      });
    } catch (error) {
      logger.error('Failed to cache memory', { error, memoryId: memory.id });
      throw error;
    }
  }

  /**
   * Get a memory from the hot cache
   */
  async get(id: string): Promise<AnyMemory | null> {
    try {
      const data = await this.redis.get(this.getMemoryKey(id));

      if (data) {
        this.hits++;
        const memory = JSON.parse(data) as AnyMemory;

        // Update access tracking
        await this.incrementAccess(id, memory.type);

        return memory;
      }

      this.misses++;
      return null;
    } catch (error) {
      logger.error('Failed to get memory from cache', { error, memoryId: id });
      this.misses++;
      return null;
    }
  }

  /**
   * Check if a memory exists in cache
   */
  async exists(id: string): Promise<boolean> {
    return (await this.redis.exists(this.getMemoryKey(id))) === 1;
  }

  /**
   * Get recent memories for a session
   */
  async getRecent(sessionId: string, limit: number = 10): Promise<string[]> {
    const key = this.getRecentKey(sessionId);
    return this.redis.lrange(key, 0, limit - 1);
  }

  /**
   * Add memory to recent list for a session
   */
  async addToRecent(sessionId: string, memoryId: string, maxSize: number = 100): Promise<void> {
    const key = this.getRecentKey(sessionId);

    await this.redis
      .multi()
      .lpush(key, memoryId)
      .ltrim(key, 0, maxSize - 1)
      .expire(key, 24 * 60 * 60) // 24 hour expiry
      .exec();
  }

  /**
   * Get memories by type
   */
  async getByType(type: MemoryType, limit: number = 100): Promise<string[]> {
    const accessKey = this.getAccessKey(type);

    // Get top memories by access score
    const results = await this.redis.zrevrange(accessKey, 0, limit - 1);
    return results;
  }

  /**
   * Get memories for a user
   */
  async getByUser(userId: string): Promise<string[]> {
    return this.redis.smembers(this.getUserKey(userId));
  }

  /**
   * Increment access count for a memory
   */
  async incrementAccess(id: string, type: MemoryType): Promise<number> {
    const accessKey = this.getAccessKey(type);

    // Using ZINCRBY to increment access score
    const score = await this.redis.zincrby(accessKey, 1, id);

    return parseFloat(score);
  }

  /**
   * Get access count for a memory
   */
  async getAccessCount(id: string, type: MemoryType): Promise<number> {
    const score = await this.redis.zscore(this.getAccessKey(type), id);
    return score ? parseFloat(score) : 0;
  }

  /**
   * Delete a memory from cache
   */
  async delete(id: string): Promise<boolean> {
    const memory = await this.get(id);
    if (!memory) return false;

    const pipeline = this.redis.pipeline();

    // Remove from main storage
    pipeline.del(this.getMemoryKey(id));

    // Remove from type index
    pipeline.srem(this.getTypeKey(memory.type), id);

    // Remove from access tracking
    pipeline.zrem(this.getAccessKey(memory.type), id);

    // Remove from user index if applicable
    const userId = this.extractUserId(memory);
    if (userId) {
      pipeline.srem(this.getUserKey(userId), id);
    }

    await pipeline.exec();
    return true;
  }

  /**
   * Prune oldest entries if cache exceeds max size
   */
  async pruneOldest(): Promise<number> {
    let pruned = 0;

    for (const type of ['stream_event', 'user_relationship', 'personality_lore', 'episodic'] as MemoryType[]) {
      const accessKey = this.getAccessKey(type);
      const count = await this.redis.zcard(accessKey);

      // Get type-specific max size (personality_lore has no limit)
      const typeMaxSize = type === 'personality_lore' ? Infinity : Math.floor(this.maxSize / 4);

      if (count > typeMaxSize) {
        const toRemove = count - typeMaxSize;

        // Get lowest scored (least accessed) memories
        const memoryIds = await this.redis.zrange(accessKey, 0, toRemove - 1);

        for (const id of memoryIds) {
          // Don't prune if memory is protected
          const memory = await this.get(id);
          if (memory && !memory.metadata.isProtected) {
            await this.delete(id);
            pruned++;
          }
        }
      }
    }

    if (pruned > 0) {
      logger.info('Pruned old cache entries', { count: pruned });
    }

    return pruned;
  }

  /**
   * Clear all cache entries (use with caution)
   */
  async clear(): Promise<void> {
    const pattern = `${this.keyPrefix}*`;
    const keys = await this.redis.keys(pattern);

    if (keys.length > 0) {
      await this.redis.del(...keys);
    }

    this.hits = 0;
    this.misses = 0;

    logger.info('Hot cache cleared', { keysDeleted: keys.length });
  }

  /**
   * Get cache statistics
   */
  async getStats(): Promise<CacheStats> {
    const types: MemoryType[] = ['stream_event', 'user_relationship', 'personality_lore', 'episodic'];
    const byType: Record<MemoryType, number> = {} as Record<MemoryType, number>;

    let totalSize = 0;

    for (const type of types) {
      const count = await this.redis.zcard(this.getAccessKey(type));
      byType[type] = count;
      totalSize += count;
    }

    const total = this.hits + this.misses;

    return {
      size: totalSize,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? this.hits / total : 0,
      byType,
    };
  }

  /**
   * Check connection health
   */
  async isHealthy(): Promise<boolean> {
    try {
      await this.redis.ping();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Close the Redis connection
   */
  async close(): Promise<void> {
    await this.redis.quit();
    logger.info('HotCacheStore connection closed');
  }

  // Key generation helpers

  private getMemoryKey(id: string): string {
    return `${this.keyPrefix}hot:${id}`;
  }

  private getTypeKey(type: MemoryType): string {
    return `${this.keyPrefix}type:${type}`;
  }

  private getAccessKey(type: MemoryType): string {
    return `${this.keyPrefix}access:${type}`;
  }

  private getUserKey(userId: string): string {
    return `${this.keyPrefix}user:${userId}`;
  }

  private getRecentKey(sessionId: string): string {
    return `${this.keyPrefix}recent:${sessionId}`;
  }

  /**
   * Get TTL based on memory type
   */
  private getTTLForType(type: MemoryType): number {
    switch (type) {
      case 'personality_lore':
        return 0; // No expiry
      case 'user_relationship':
        return 7 * 24 * 60 * 60; // 7 days
      case 'stream_event':
        return 24 * 60 * 60; // 24 hours
      case 'episodic':
        return 12 * 60 * 60; // 12 hours
      default:
        return this.defaultTTL;
    }
  }

  /**
   * Extract user ID from memory if applicable
   */
  private extractUserId(memory: AnyMemory): string | null {
    if (memory.type === 'user_relationship') {
      return (memory as { userId: string }).userId;
    }
    return null;
  }
}

// Export singleton
export const hotCacheStore = new HotCacheStore();
