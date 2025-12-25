import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config';
import { logger } from '../utils/logger';
import { RedisManager } from './RedisManager';
import { EmbeddingService } from './EmbeddingService';
import { StorageManager } from './storage/StorageManager';
import { HotCacheStore } from './storage/HotCacheStore';
import { VectorStore } from './storage/VectorStore';
import { memoryFactory } from '../memory/MemoryFactory';
import {
  ContextRequest,
  MemoryStoreMessage,
  MemoryQueryMessage,
  MemoryContextMessage,
  MemoryResponseMessage,
  MemoryContext,
  AnyMemory,
  MemoryServiceHealth,
  UserRelationshipMemory,
} from '../types';

/**
 * MemoryService - Main orchestrator for the memory system
 *
 * Coordinates:
 * - Redis pub/sub for message handling
 * - Storage layer for persistence
 * - Embedding generation
 * - Memory lifecycle management
 * - Health monitoring
 */
export class MemoryService extends EventEmitter {
  private redis: RedisManager;
  private embeddingService: EmbeddingService;
  private storageManager: StorageManager;
  private isRunning = false;
  private startTime: Date | null = null;
  private decayInterval: NodeJS.Timeout | null = null;
  private healthInterval: NodeJS.Timeout | null = null;

  // Stats
  private queriesProcessed = 0;
  private totalQueryTimeMs = 0;

  constructor() {
    super();

    // Initialize components
    this.redis = new RedisManager();
    this.embeddingService = new EmbeddingService();

    const hotCache = new HotCacheStore();
    const vectorStore = new VectorStore();

    this.storageManager = new StorageManager(hotCache, vectorStore, this.embeddingService);

    this.setupEventHandlers();
  }

  private setupEventHandlers(): void {
    // Redis message handlers
    this.redis.on('memory:store', this.handleStore.bind(this));
    this.redis.on('memory:query', this.handleQuery.bind(this));
    this.redis.on('memory:context', this.handleContext.bind(this));
    this.redis.on('memory:update', this.handleUpdate.bind(this));
    this.redis.on('memory:delete', this.handleDelete.bind(this));

    // Error handling
    this.redis.on('error', (err) => {
      logger.error('Redis error', { error: err });
      this.emit('error', err);
    });

    // Storage events
    this.storageManager.on('memory:stored', (memory) => {
      this.emit('memory:stored', memory);
    });

    this.storageManager.on('memory:decayed', (ids) => {
      this.emit('memory:decayed', ids);
    });
  }

  /**
   * Start the memory service
   */
  async start(): Promise<void> {
    if (this.isRunning) return;

    logger.info('Starting MemoryService...');

    try {
      // Initialize storage
      await this.storageManager.initialize();

      // Subscribe to request channels
      await this.redis.subscribe([
        `${config.channels.requestPrefix}.store.*`,
        `${config.channels.requestPrefix}.query.*`,
        `${config.channels.requestPrefix}.context.*`,
        `${config.channels.requestPrefix}.update.*`,
        `${config.channels.requestPrefix}.delete.*`,
      ]);

      // Announce service ready
      await this.redis.publishAnnouncement('ready');

      // Start decay cycle
      this.startDecayCycle();

      // Start health heartbeat
      this.startHealthHeartbeat();

      this.isRunning = true;
      this.startTime = new Date();

      logger.info('MemoryService started');
      this.emit('started');
    } catch (error) {
      logger.error('Failed to start MemoryService', { error });
      throw error;
    }
  }

  /**
   * Stop the memory service
   */
  async stop(): Promise<void> {
    if (!this.isRunning) return;

    logger.info('Stopping MemoryService...');

    // Announce stopping
    await this.redis.publishAnnouncement('stopping');

    // Stop intervals
    if (this.decayInterval) {
      clearInterval(this.decayInterval);
      this.decayInterval = null;
    }

    if (this.healthInterval) {
      clearInterval(this.healthInterval);
      this.healthInterval = null;
    }

    // Close connections
    await this.storageManager.close();
    await this.redis.close();

    this.isRunning = false;
    logger.info('MemoryService stopped');
    this.emit('stopped');
  }

  /**
   * Handle store request
   */
  private async handleStore(sessionId: string, message: MemoryStoreMessage): Promise<void> {
    const startTime = Date.now();

    try {
      logger.debug('Processing store request', {
        sessionId,
        messageId: message.messageId,
        type: message.payload.type,
      });

      // Create memory from request
      const memory = memoryFactory.createMemory(message.payload);

      // Store in both backends
      await this.storageManager.store(memory);

      // Send response
      await this.sendResponse(sessionId, message.messageId, {
        success: true,
        data: { memory },
        stats: {
          queryTimeMs: Date.now() - startTime,
          cacheHit: false,
          totalMatches: 1,
        },
      });

      logger.info('Memory stored', {
        memoryId: memory.id,
        type: memory.type,
        timeMs: Date.now() - startTime,
      });
    } catch (error) {
      logger.error('Failed to store memory', { error, sessionId });
      await this.sendError(sessionId, message.messageId, 'STORE_FAILED', String(error));
    }
  }

  /**
   * Handle query request
   */
  private async handleQuery(sessionId: string, message: MemoryQueryMessage): Promise<void> {
    const startTime = Date.now();

    try {
      logger.debug('Processing query request', {
        sessionId,
        messageId: message.messageId,
        query: message.payload.query,
      });

      // Perform semantic search
      const results = await this.storageManager.semanticSearch(
        message.payload.query,
        message.payload.limit || 10,
        message.payload.filters,
        message.payload.context,
      );

      const queryTime = Date.now() - startTime;
      this.queriesProcessed++;
      this.totalQueryTimeMs += queryTime;

      // Send response
      await this.sendResponse(sessionId, message.messageId, {
        success: true,
        data: { memories: results },
        stats: {
          queryTimeMs: queryTime,
          cacheHit: false,
          totalMatches: results.length,
        },
      });

      logger.debug('Query completed', {
        resultCount: results.length,
        timeMs: queryTime,
      });
    } catch (error) {
      logger.error('Failed to query memories', { error, sessionId });
      await this.sendError(sessionId, message.messageId, 'QUERY_FAILED', String(error));
    }
  }

  /**
   * Handle context request (for LLM)
   */
  private async handleContext(sessionId: string, message: MemoryContextMessage): Promise<void> {
    const startTime = Date.now();

    try {
      logger.debug('Processing context request', {
        sessionId,
        messageId: message.messageId,
        userId: message.payload.userId,
      });

      const context = await this.buildContext(message.payload);

      const queryTime = Date.now() - startTime;

      // Send response
      await this.sendResponse(sessionId, message.messageId, {
        success: true,
        data: { context },
        stats: {
          queryTimeMs: queryTime,
          cacheHit: false,
          totalMatches: context.relevantMemories.length,
        },
      });

      logger.debug('Context built', {
        memoryCount: context.relevantMemories.length,
        hasUserRelationship: !!context.userRelationship,
        timeMs: queryTime,
      });
    } catch (error) {
      logger.error('Failed to build context', { error, sessionId });
      await this.sendError(sessionId, message.messageId, 'CONTEXT_FAILED', String(error));
    }
  }

  /**
   * Handle update request
   */
  private async handleUpdate(
    sessionId: string,
    message: { messageId: string; payload: { id: string; updates: Partial<AnyMemory> } },
  ): Promise<void> {
    try {
      const memory = await this.storageManager.getById(message.payload.id);
      if (!memory) {
        await this.sendError(sessionId, message.messageId, 'NOT_FOUND', 'Memory not found');
        return;
      }

      // Apply updates and re-store
      Object.assign(memory, message.payload.updates);
      memory.metadata.updatedAt = new Date();
      memory.metadata.version++;

      await this.storageManager.store(memory);

      await this.sendResponse(sessionId, message.messageId, {
        success: true,
        data: { memory },
      });
    } catch (error) {
      logger.error('Failed to update memory', { error, sessionId });
      await this.sendError(sessionId, message.messageId, 'UPDATE_FAILED', String(error));
    }
  }

  /**
   * Handle delete request
   */
  private async handleDelete(
    sessionId: string,
    message: { messageId: string; payload: { id?: string } },
  ): Promise<void> {
    try {
      if (message.payload.id) {
        const deleted = await this.storageManager.delete(message.payload.id);
        await this.sendResponse(sessionId, message.messageId, {
          success: true,
          data: { deletedCount: deleted ? 1 : 0 },
        });
      } else {
        await this.sendError(sessionId, message.messageId, 'INVALID_REQUEST', 'ID required');
      }
    } catch (error) {
      logger.error('Failed to delete memory', { error, sessionId });
      await this.sendError(sessionId, message.messageId, 'DELETE_FAILED', String(error));
    }
  }

  /**
   * Build context for LLM
   */
  private async buildContext(request: ContextRequest): Promise<MemoryContext> {
    const context: MemoryContext = {
      relevantMemories: [],
    };

    // Get user relationship if userId provided
    if (request.userId) {
      const userMemories = await this.storageManager.getByUser(request.userId, 1);
      const relationshipMemory = userMemories.find(
        (m) => m.type === 'user_relationship',
      ) as UserRelationshipMemory | undefined;

      if (relationshipMemory) {
        context.userRelationship = {
          userId: relationshipMemory.userId,
          username: relationshipMemory.displayName,
          firstSeen: relationshipMemory.relationshipData.firstInteraction,
          lastSeen: relationshipMemory.relationshipData.lastInteraction,
          interactionCount: relationshipMemory.relationshipData.totalInteractions,
          relationship: relationshipMemory.relationshipData.relationshipQuality,
          summary: relationshipMemory.content,
        };
      }
    }

    // Get relevant memories via semantic search
    // Note: userId is passed in context for boosting, not filtering
    // This allows personality_lore and other shared memories to be included
    const memories = await this.storageManager.semanticSearch(
      request.query,
      request.limit || 5,
      {
        type: request.memoryTypes,
        minImportance: request.minImportance,
        // Don't filter by userId - let personality_lore and shared memories through
      },
      {
        userId: request.userId,
      },
    );

    context.relevantMemories = memories;

    // Format as prompt if requested
    if (request.formatAsPrompt) {
      context.formattedContext = this.formatContextAsPrompt(context);
    }

    return context;
  }

  /**
   * Format memory context as a prompt string
   */
  private formatContextAsPrompt(context: MemoryContext): string {
    const parts: string[] = [];

    if (context.userRelationship) {
      const rel = context.userRelationship;
      parts.push(
        `[User Context]`,
        `User: ${rel.username} (${rel.relationship}, ${rel.interactionCount} interactions)`,
        `First seen: ${rel.firstSeen.toDateString()}`,
        `Summary: ${rel.summary}`,
        `[/User Context]`,
      );
    }

    if (context.relevantMemories.length > 0) {
      parts.push(`[Relevant Memories]`);
      for (const { memory, relevanceScore } of context.relevantMemories) {
        const score = (relevanceScore.finalScore * 100).toFixed(0);
        parts.push(`- [${memory.type}] (${score}% relevant) ${memory.content}`);
      }
      parts.push(`[/Relevant Memories]`);
    }

    if (parts.length === 0) {
      return '';
    }

    parts.push('');
    parts.push('Use these memories naturally when relevant. Do not force them into every response.');

    return parts.join('\n');
  }

  /**
   * Send response to Redis
   */
  private async sendResponse(
    sessionId: string,
    correlationId: string,
    response: Partial<MemoryResponseMessage>,
  ): Promise<void> {
    const channel = `${config.channels.responsePrefix}.${sessionId}`;
    await this.redis.publish(channel, {
      messageId: uuidv4(),
      sessionId,
      timestamp: new Date().toISOString(),
      source: config.service.name,
      version: '1.0',
      correlationId,
      ...response,
    });
  }

  /**
   * Send error response
   */
  private async sendError(
    sessionId: string,
    correlationId: string,
    code: string,
    message: string,
  ): Promise<void> {
    await this.sendResponse(sessionId, correlationId, {
      success: false,
      error: { code, message },
    });
  }

  /**
   * Start periodic decay cycle
   */
  private startDecayCycle(): void {
    this.decayInterval = setInterval(async () => {
      try {
        const decayed = await this.storageManager.runDecayCycle();
        if (decayed.length > 0) {
          logger.info('Decay cycle completed', { decayedCount: decayed.length });
        }
      } catch (error) {
        logger.error('Decay cycle failed', { error });
      }
    }, config.memory.decayIntervalMs);
  }

  /**
   * Start health heartbeat
   */
  private startHealthHeartbeat(): void {
    this.healthInterval = setInterval(async () => {
      try {
        const health = await this.getHealth();
        await this.redis.publishHealth(health as unknown as Record<string, unknown>);
      } catch (error) {
        logger.error('Health heartbeat failed', { error });
      }
    }, config.health.intervalMs);
  }

  /**
   * Get service health status
   */
  async getHealth(): Promise<MemoryServiceHealth> {
    const storageHealth = await this.storageManager.isHealthy();
    const stats = await this.storageManager.getStats();

    const isHealthy = storageHealth.redis && storageHealth.postgres && storageHealth.embedding;

    return {
      service: config.service.name,
      serviceId: config.service.id,
      status: isHealthy ? 'healthy' : 'degraded',
      uptime: this.startTime ? Date.now() - this.startTime.getTime() : 0,
      memoryUsage: process.memoryUsage(),
      stats: {
        totalMemories: stats.vectorStore.totalMemories,
        queriesPerMinute:
          this.queriesProcessed > 0
            ? (this.queriesProcessed / ((Date.now() - (this.startTime?.getTime() || Date.now())) / 60000))
            : 0,
        averageQueryTimeMs:
          this.queriesProcessed > 0 ? this.totalQueryTimeMs / this.queriesProcessed : 0,
        cacheHitRate: stats.hotCache.hitRate,
        embeddingCacheSize: stats.embedding.cacheSize,
      },
      connections: {
        redis: storageHealth.redis,
        postgres: storageHealth.postgres,
      },
    };
  }
}
