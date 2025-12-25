import { EventEmitter } from 'events';
import { logger } from '../../utils/logger';
import { EmbeddingService } from '../EmbeddingService';
import { HotCacheStore, CacheStats } from './HotCacheStore';
import { VectorStore } from './VectorStore';
import { memoryFactory } from '../../memory/MemoryFactory';
import {
  AnyMemory,
  MemoryFilter,
  ScoredMemory,
  QueryContext,
  RelevanceScore,
  MemoryType,
} from '../../types';
import { RELEVANCE_WEIGHTS, TEMPORAL_DECAY_RATES, DECAY_CONFIG } from '../../memory/types';

/**
 * Storage statistics
 */
export interface StorageStats {
  hotCache: CacheStats;
  vectorStore: {
    totalMemories: number;
    byType: Record<MemoryType, number>;
  };
  embedding: {
    cacheSize: number;
    hitRate: number;
  };
}

/**
 * StorageManager - Unified hybrid storage layer
 *
 * Coordinates between:
 * - HotCacheStore (Redis): Fast access for recent/important memories
 * - VectorStore (PostgreSQL+pgvector): Long-term semantic storage
 * - EmbeddingService: Vector generation for semantic search
 *
 * Write path: Generate embedding → Store in both hot cache and vector store
 * Read path: Check hot cache first → Fall back to vector store
 * Query path: Generate query embedding → Search vector store → Rank results
 */
export class StorageManager extends EventEmitter {
  private isInitialized = false;

  constructor(
    private readonly hotCache: HotCacheStore,
    private readonly vectorStore: VectorStore,
    private readonly embeddingService: EmbeddingService,
  ) {
    super();
  }

  /**
   * Initialize all storage backends
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    logger.info('Initializing StorageManager...');

    try {
      // Initialize embedding service
      await this.embeddingService.initialize();

      // Initialize vector store (creates tables if needed)
      await this.vectorStore.initialize();

      this.isInitialized = true;
      logger.info('StorageManager initialized');
      this.emit('initialized');
    } catch (error) {
      logger.error('Failed to initialize StorageManager', { error });
      throw error;
    }
  }

  /**
   * Store a memory in both hot cache and vector store
   */
  async store(memory: AnyMemory): Promise<void> {
    // Generate embedding
    const embeddingText = memoryFactory.getEmbeddingText(memory);
    const embedding = await this.embeddingService.embed(embeddingText);

    // Store embedding with memory
    memory.embedding = embedding;

    // Store in both backends in parallel
    await Promise.all([
      this.vectorStore.store(memory, embedding),
      this.hotCache.set(memory),
    ]);

    logger.debug('Memory stored', {
      id: memory.id,
      type: memory.type,
      importance: memory.metadata.importance,
    });

    this.emit('memory:stored', memory);
  }

  /**
   * Get a memory by ID
   */
  async getById(id: string): Promise<AnyMemory | null> {
    // Check hot cache first
    const cached = await this.hotCache.get(id);
    if (cached) {
      return cached;
    }

    // Fall back to vector store
    const memory = await this.vectorStore.getById(id);
    if (memory) {
      // Promote to hot cache
      await this.hotCache.set(memory);
    }

    return memory;
  }

  /**
   * Semantic search for relevant memories
   */
  async semanticSearch(
    query: string,
    limit: number = 10,
    filters?: MemoryFilter,
    context?: QueryContext,
  ): Promise<ScoredMemory[]> {
    // Generate query embedding
    const queryEmbedding = await this.embeddingService.embed(query);

    // Search vector store
    const results = await this.vectorStore.semanticSearch(queryEmbedding, limit * 2, filters);

    // Enhance relevance scores with context
    const scoredResults = results.map((result) =>
      this.enhanceRelevanceScore(result, context),
    );

    // Sort by final score and limit
    scoredResults.sort((a, b) => b.relevanceScore.finalScore - a.relevanceScore.finalScore);
    const topResults = scoredResults.slice(0, limit);

    // Update access counts
    for (const result of topResults) {
      await this.vectorStore.updateAccess(result.memory.id);
      await this.hotCache.incrementAccess(result.memory.id, result.memory.type);
    }

    return topResults;
  }

  /**
   * Get memories for a specific user
   */
  async getByUser(userId: string, limit: number = 10): Promise<AnyMemory[]> {
    // Check hot cache first
    const cachedIds = await this.hotCache.getByUser(userId);
    const memories: AnyMemory[] = [];

    for (const id of cachedIds.slice(0, limit)) {
      const memory = await this.getById(id);
      if (memory) {
        memories.push(memory);
      }
    }

    // If we don't have enough, search vector store
    if (memories.length < limit) {
      const queryText = `user ${userId}`;
      const queryEmbedding = await this.embeddingService.embed(queryText);
      const vectorResults = await this.vectorStore.semanticSearch(
        queryEmbedding,
        limit - memories.length,
        { userId },
      );

      for (const result of vectorResults) {
        if (!memories.find((m) => m.id === result.memory.id)) {
          memories.push(result.memory);
        }
      }
    }

    return memories;
  }

  /**
   * Update a memory's importance
   */
  async updateImportance(id: string, importance: number): Promise<void> {
    await this.vectorStore.updateImportance(id, importance);

    // Update cache if present
    const cached = await this.hotCache.get(id);
    if (cached) {
      cached.metadata.importance = importance;
      await this.hotCache.set(cached);
    }
  }

  /**
   * Delete a memory
   */
  async delete(id: string): Promise<boolean> {
    const [vectorDeleted, cacheDeleted] = await Promise.all([
      this.vectorStore.delete(id),
      this.hotCache.delete(id),
    ]);

    return vectorDeleted || cacheDeleted;
  }

  /**
   * Run decay cycle on all decayable memories
   */
  async runDecayCycle(): Promise<string[]> {
    const decayedIds: string[] = [];

    // Get memories that can decay
    const decayableMemories = await this.vectorStore.getDecayable();

    for (const memory of decayableMemories) {
      // Calculate age in days
      const ageMs = Date.now() - memory.metadata.createdAt.getTime();
      const ageInDays = ageMs / (1000 * 60 * 60 * 24);

      // Get base decay rate for type
      const baseDecayRate = this.getDecayRateForType(memory.type);
      const effectiveRate = baseDecayRate * memory.metadata.decayMultiplier;

      // Calculate decay factor (exponential decay)
      const decayFactor = Math.exp(-effectiveRate * ageInDays);
      const newImportance = memory.metadata.importance * decayFactor;

      // Check if memory should be protected
      if (memoryFactory.shouldProtect(memory)) {
        continue;
      }

      // Remove if below threshold
      if (newImportance < DECAY_CONFIG.removalThreshold) {
        await this.delete(memory.id);
        decayedIds.push(memory.id);
        logger.debug('Memory removed due to decay', {
          id: memory.id,
          type: memory.type,
          importance: newImportance,
        });
      } else if (newImportance !== memory.metadata.importance) {
        // Update importance
        await this.updateImportance(memory.id, newImportance);
      }
    }

    // Also check for expired memories
    const expiredMemories = await this.vectorStore.getExpired();
    for (const memory of expiredMemories) {
      if (!memoryFactory.shouldProtect(memory)) {
        await this.delete(memory.id);
        decayedIds.push(memory.id);
      }
    }

    // Prune hot cache
    await this.hotCache.pruneOldest();

    if (decayedIds.length > 0) {
      logger.info('Decay cycle completed', { decayedCount: decayedIds.length });
      this.emit('memory:decayed', decayedIds);
    }

    return decayedIds;
  }

  /**
   * Boost importance when a memory is referenced
   */
  async boostOnReference(memoryIds: string[]): Promise<void> {
    const boost = 0.05;

    for (const id of memoryIds) {
      const memory = await this.getById(id);
      if (memory && !memory.metadata.isProtected) {
        const newImportance = Math.min(memory.metadata.importance + boost, 0.95);
        await this.updateImportance(id, newImportance);
      }
    }
  }

  /**
   * Get storage statistics
   */
  async getStats(): Promise<StorageStats> {
    const cacheStats = await this.hotCache.getStats();
    const embeddingStats = this.embeddingService.getCacheStats();

    const types: MemoryType[] = ['stream_event', 'user_relationship', 'personality_lore', 'episodic'];
    const byType: Record<MemoryType, number> = {} as Record<MemoryType, number>;
    let totalMemories = 0;

    for (const type of types) {
      const count = await this.vectorStore.getCount(type);
      byType[type] = count;
      totalMemories += count;
    }

    return {
      hotCache: cacheStats,
      vectorStore: {
        totalMemories,
        byType,
      },
      embedding: {
        cacheSize: embeddingStats.size,
        hitRate: embeddingStats.hitRate,
      },
    };
  }

  /**
   * Check health of all backends
   */
  async isHealthy(): Promise<{ redis: boolean; postgres: boolean; embedding: boolean }> {
    const [redis, postgres] = await Promise.all([
      this.hotCache.isHealthy(),
      this.vectorStore.isHealthy(),
    ]);

    return {
      redis,
      postgres,
      embedding: this.embeddingService.isReady(),
    };
  }

  /**
   * Close all connections
   */
  async close(): Promise<void> {
    await Promise.all([this.hotCache.close(), this.vectorStore.close()]);
    logger.info('StorageManager closed');
  }

  // Private helpers

  /**
   * Enhance relevance score with contextual factors
   */
  private enhanceRelevanceScore(result: ScoredMemory, context?: QueryContext): ScoredMemory {
    const memory = result.memory;
    const baseScore = result.relevanceScore.semanticSimilarity;

    // Calculate temporal relevance
    const ageHours =
      (Date.now() - memory.metadata.lastAccessedAt.getTime()) / (1000 * 60 * 60);
    const temporalDecay = TEMPORAL_DECAY_RATES[memory.type] * ageHours;
    const temporalRelevance = Math.max(0, 1 - temporalDecay);

    // Access frequency score
    const accessRate = memory.metadata.accessCount / Math.max(1, ageHours / 24);
    const accessFrequency = Math.min(1, accessRate / 10);

    // Context-based boosts
    let userMatchBoost = 0;
    let topicMatchBoost = 0;
    let emotionalMatchBoost = 0;

    if (context) {
      // User match boost
      if (
        context.userId &&
        memory.type === 'user_relationship' &&
        (memory as { userId: string }).userId === context.userId
      ) {
        userMatchBoost = RELEVANCE_WEIGHTS.userMatchBoost;
      }

      // Topic match boost
      if (context.topics && memory.metadata.tags.length > 0) {
        const tagOverlap = memory.metadata.tags.filter((t) =>
          context.topics!.some((ct) => t.toLowerCase().includes(ct.toLowerCase())),
        ).length;
        topicMatchBoost = Math.min(
          tagOverlap * RELEVANCE_WEIGHTS.topicMatchBoostPerTag,
          RELEVANCE_WEIGHTS.maxTopicBoost,
        );
      }

      // Emotional match boost
      if (context.currentEmotion && memory.metadata.emotion === context.currentEmotion) {
        emotionalMatchBoost = RELEVANCE_WEIGHTS.emotionalMatchBoost;
      }
    }

    // Calculate final weighted score
    const finalScore =
      baseScore * RELEVANCE_WEIGHTS.semanticSimilarity +
      temporalRelevance * RELEVANCE_WEIGHTS.temporalRelevance +
      memory.metadata.importance * RELEVANCE_WEIGHTS.importanceWeight +
      accessFrequency * RELEVANCE_WEIGHTS.accessFrequency +
      userMatchBoost +
      topicMatchBoost +
      emotionalMatchBoost;

    const enhancedScore: RelevanceScore = {
      semanticSimilarity: baseScore,
      temporalRelevance,
      importanceWeight: memory.metadata.importance,
      accessFrequency,
      userMatchBoost,
      topicMatchBoost,
      emotionalMatchBoost,
      finalScore: Math.min(1, finalScore),
    };

    return {
      memory,
      relevanceScore: enhancedScore,
    };
  }

  /**
   * Get decay rate for memory type
   */
  private getDecayRateForType(type: MemoryType): number {
    switch (type) {
      case 'personality_lore':
        return 0;
      case 'user_relationship':
        return 0.005;
      case 'stream_event':
        return 0.02;
      case 'episodic':
        return 0.015;
      default:
        return 0.01;
    }
  }
}
