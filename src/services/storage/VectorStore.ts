import { EventEmitter } from 'events';
import { Pool } from 'pg';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import {
  AnyMemory,
  MemoryType,
  MemoryFilter,
  ScoredMemory,
  RelevanceScore,
} from '../../types';

/**
 * VectorStore - PostgreSQL + pgvector storage for long-term semantic memory
 *
 * Provides:
 * - Persistent memory storage with vector embeddings
 * - Semantic search via cosine similarity
 * - Filtering by memory type, user, tags, etc.
 * - Memory lifecycle management (decay, cleanup)
 */
export class VectorStore extends EventEmitter {
  private pool: Pool;
  private isInitialized = false;

  constructor(
    private readonly embeddingDimension: number = config.embedding.dimension,
  ) {
    super();

    this.pool = new Pool({
      host: config.postgres.host,
      port: config.postgres.port,
      database: config.postgres.database,
      user: config.postgres.user,
      password: config.postgres.password,
      max: config.postgres.maxConnections,
      ssl: config.postgres.ssl ? { rejectUnauthorized: false } : undefined,
    });

    this.pool.on('error', (err) => {
      logger.error('PostgreSQL pool error', { error: err });
      this.emit('error', err);
    });

    logger.info('VectorStore created', {
      host: config.postgres.host,
      database: config.postgres.database,
      embeddingDimension,
    });
  }

  /**
   * Initialize the database schema
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    const client = await this.pool.connect();
    try {
      // Enable pgvector extension
      await client.query('CREATE EXTENSION IF NOT EXISTS vector');

      // Create memories table
      await client.query(`
        CREATE TABLE IF NOT EXISTS memories (
          id UUID PRIMARY KEY,
          type VARCHAR(20) NOT NULL,
          content TEXT NOT NULL,
          summary TEXT,
          embedding vector(${this.embeddingDimension}),

          -- Metadata
          source VARCHAR(50) NOT NULL DEFAULT 'service',
          source_service TEXT,
          session_id TEXT,
          user_id TEXT,
          platform VARCHAR(20),
          display_name TEXT,
          tags TEXT[] NOT NULL DEFAULT '{}',
          emotion VARCHAR(20),
          emotion_intensity FLOAT,

          -- Type-specific data (stored as JSONB)
          stream_metadata JSONB,
          relationship_data JSONB,
          lore_data JSONB,
          episode_data JSONB,
          linked_memory_ids TEXT[] DEFAULT '{}',

          -- Importance and lifecycle
          importance FLOAT NOT NULL DEFAULT 0.5,
          importance_level VARCHAR(20) DEFAULT 'moderate',
          decay_multiplier FLOAT DEFAULT 1.0,
          is_protected BOOLEAN DEFAULT FALSE,
          access_count INTEGER NOT NULL DEFAULT 0,
          last_accessed TIMESTAMPTZ DEFAULT NOW(),

          -- Timestamps
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ,

          -- Versioning
          version INTEGER DEFAULT 1,
          superseded_by UUID
        )
      `);

      // Create indexes
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(type);
        CREATE INDEX IF NOT EXISTS idx_memories_user_id ON memories(user_id);
        CREATE INDEX IF NOT EXISTS idx_memories_session_id ON memories(session_id);
        CREATE INDEX IF NOT EXISTS idx_memories_importance ON memories(importance DESC);
        CREATE INDEX IF NOT EXISTS idx_memories_created_at ON memories(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_memories_tags ON memories USING GIN(tags);
        CREATE INDEX IF NOT EXISTS idx_memories_is_protected ON memories(is_protected);
      `);

      // Create vector index for semantic search (IVFFlat)
      // Note: This requires data in the table to create effectively
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_memories_embedding
        ON memories USING ivfflat (embedding vector_cosine_ops)
        WITH (lists = 100)
      `).catch((err) => {
        // Index creation might fail if no data exists yet, that's OK
        if (!err.message.includes('has no valid data')) {
          logger.warn('Could not create vector index (may need data first)', { error: err.message });
        }
      });

      this.isInitialized = true;
      logger.info('VectorStore initialized');
      this.emit('initialized');
    } catch (error) {
      logger.error('Failed to initialize VectorStore', { error });
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Store a memory with its embedding
   */
  async store(memory: AnyMemory, embedding: number[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      const embeddingStr = `[${embedding.join(',')}]`;

      await client.query(
        `INSERT INTO memories (
          id, type, content, summary, embedding,
          source, source_service, session_id, user_id, platform, display_name,
          tags, emotion, emotion_intensity,
          stream_metadata, relationship_data, lore_data, episode_data, linked_memory_ids,
          importance, importance_level, decay_multiplier, is_protected,
          access_count, last_accessed, created_at, updated_at, expires_at, version
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10, $11,
          $12, $13, $14,
          $15, $16, $17, $18, $19,
          $20, $21, $22, $23,
          $24, $25, $26, $27, $28, $29
        )`,
        [
          memory.id,
          memory.type,
          memory.content,
          memory.summary || null,
          embeddingStr,
          memory.metadata.source,
          memory.metadata.sourceService || null,
          memory.metadata.sessionId || null,
          this.getUserId(memory),
          this.getPlatform(memory),
          this.getDisplayName(memory),
          memory.metadata.tags,
          memory.metadata.emotion || null,
          memory.metadata.emotionIntensity || null,
          this.getStreamMetadata(memory),
          this.getRelationshipData(memory),
          this.getLoreData(memory),
          this.getEpisodeData(memory),
          this.getLinkedMemoryIds(memory),
          memory.metadata.importance,
          memory.metadata.importanceLevel,
          memory.metadata.decayMultiplier,
          memory.metadata.isProtected,
          memory.metadata.accessCount,
          memory.metadata.lastAccessedAt,
          memory.metadata.createdAt,
          memory.metadata.updatedAt,
          null, // expires_at - calculated based on type
          memory.metadata.version,
        ],
      );

      logger.debug('Memory stored in VectorStore', {
        id: memory.id,
        type: memory.type,
        importance: memory.metadata.importance,
      });
    } catch (error) {
      logger.error('Failed to store memory in VectorStore', { error, memoryId: memory.id });
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Semantic search for similar memories
   */
  async semanticSearch(
    queryEmbedding: number[],
    limit: number = 10,
    filters?: MemoryFilter,
  ): Promise<ScoredMemory[]> {
    const client = await this.pool.connect();
    try {
      const embeddingStr = `[${queryEmbedding.join(',')}]`;
      const params: unknown[] = [embeddingStr, limit];
      let paramIndex = 3;

      // Build WHERE clause
      const conditions: string[] = ['superseded_by IS NULL'];

      if (filters?.type) {
        if (Array.isArray(filters.type)) {
          conditions.push(`type = ANY($${paramIndex})`);
          params.push(filters.type);
        } else {
          conditions.push(`type = $${paramIndex}`);
          params.push(filters.type);
        }
        paramIndex++;
      }

      if (filters?.userId) {
        conditions.push(`user_id = $${paramIndex}`);
        params.push(filters.userId);
        paramIndex++;
      }

      if (filters?.tags && filters.tags.length > 0) {
        conditions.push(`tags && $${paramIndex}`);
        params.push(filters.tags);
        paramIndex++;
      }

      if (filters?.minImportance !== undefined) {
        conditions.push(`importance >= $${paramIndex}`);
        params.push(filters.minImportance);
        paramIndex++;
      }

      if (filters?.source) {
        conditions.push(`source = $${paramIndex}`);
        params.push(filters.source);
        paramIndex++;
      }

      if (filters?.startDate) {
        conditions.push(`created_at >= $${paramIndex}`);
        params.push(filters.startDate);
        paramIndex++;
      }

      if (filters?.endDate) {
        conditions.push(`created_at <= $${paramIndex}`);
        params.push(filters.endDate);
        paramIndex++;
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const query = `
        SELECT
          *,
          1 - (embedding <=> $1) as similarity
        FROM memories
        ${whereClause}
        ORDER BY embedding <=> $1
        LIMIT $2
      `;

      const result = await client.query(query, params);

      return result.rows.map((row) => ({
        memory: this.rowToMemory(row),
        relevanceScore: this.createRelevanceScore(row.similarity),
      }));
    } catch (error) {
      logger.error('Failed to perform semantic search', { error });
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Get a memory by ID
   */
  async getById(id: string): Promise<AnyMemory | null> {
    const client = await this.pool.connect();
    try {
      const result = await client.query('SELECT * FROM memories WHERE id = $1', [id]);

      if (result.rows.length === 0) {
        return null;
      }

      return this.rowToMemory(result.rows[0]);
    } finally {
      client.release();
    }
  }

  /**
   * Update memory importance and access count
   */
  async updateAccess(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE memories
       SET access_count = access_count + 1,
           last_accessed = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [id],
    );
  }

  /**
   * Update memory importance
   */
  async updateImportance(id: string, importance: number): Promise<void> {
    await this.pool.query(
      `UPDATE memories
       SET importance = $1,
           updated_at = NOW()
       WHERE id = $1`,
      [importance, id],
    );
  }

  /**
   * Delete a memory
   */
  async delete(id: string): Promise<boolean> {
    const result = await this.pool.query('DELETE FROM memories WHERE id = $1', [id]);
    return (result.rowCount ?? 0) > 0;
  }

  /**
   * Delete memories by filter
   */
  async deleteByFilter(filter: MemoryFilter): Promise<number> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filter.type) {
      if (Array.isArray(filter.type)) {
        conditions.push(`type = ANY($${paramIndex})`);
        params.push(filter.type);
      } else {
        conditions.push(`type = $${paramIndex}`);
        params.push(filter.type);
      }
      paramIndex++;
    }

    if (filter.startDate) {
      conditions.push(`created_at < $${paramIndex}`);
      params.push(filter.startDate);
      paramIndex++;
    }

    if (conditions.length === 0) {
      throw new Error('Filter required for bulk delete');
    }

    // Never delete protected memories
    conditions.push('is_protected = FALSE');

    const result = await this.pool.query(
      `DELETE FROM memories WHERE ${conditions.join(' AND ')}`,
      params,
    );

    return result.rowCount ?? 0;
  }

  /**
   * Get memories that can decay
   */
  async getDecayable(): Promise<AnyMemory[]> {
    const result = await this.pool.query(
      `SELECT * FROM memories
       WHERE is_protected = FALSE
         AND decay_multiplier > 0
         AND importance > 0.05
       ORDER BY importance ASC
       LIMIT 1000`,
    );

    return result.rows.map((row) => this.rowToMemory(row));
  }

  /**
   * Get expired memories
   */
  async getExpired(): Promise<AnyMemory[]> {
    const result = await this.pool.query(
      `SELECT * FROM memories
       WHERE expires_at IS NOT NULL
         AND expires_at < NOW()
         AND is_protected = FALSE`,
    );

    return result.rows.map((row) => this.rowToMemory(row));
  }

  /**
   * Get memory count
   */
  async getCount(type?: MemoryType): Promise<number> {
    const query = type
      ? 'SELECT COUNT(*) FROM memories WHERE type = $1'
      : 'SELECT COUNT(*) FROM memories';
    const params = type ? [type] : [];

    const result = await this.pool.query(query, params);
    return parseInt(result.rows[0]?.count || '0', 10);
  }

  /**
   * Check connection health
   */
  async isHealthy(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Close the connection pool
   */
  async close(): Promise<void> {
    await this.pool.end();
    logger.info('VectorStore connection pool closed');
  }

  // Helper methods

  private getUserId(memory: AnyMemory): string | null {
    if (memory.type === 'user_relationship') {
      return (memory as { userId: string }).userId;
    }
    return null;
  }

  private getPlatform(memory: AnyMemory): string | null {
    if (memory.type === 'user_relationship') {
      return (memory as { platform: string }).platform;
    }
    return null;
  }

  private getDisplayName(memory: AnyMemory): string | null {
    if (memory.type === 'user_relationship') {
      return (memory as { displayName: string }).displayName;
    }
    return null;
  }

  private getStreamMetadata(memory: AnyMemory): string | null {
    if (memory.type === 'stream_event') {
      return JSON.stringify((memory as { streamMetadata: unknown }).streamMetadata);
    }
    return null;
  }

  private getRelationshipData(memory: AnyMemory): string | null {
    if (memory.type === 'user_relationship') {
      return JSON.stringify((memory as { relationshipData: unknown }).relationshipData);
    }
    return null;
  }

  private getLoreData(memory: AnyMemory): string | null {
    if (memory.type === 'personality_lore') {
      return JSON.stringify((memory as { loreData: unknown }).loreData);
    }
    return null;
  }

  private getEpisodeData(memory: AnyMemory): string | null {
    if (memory.type === 'episodic') {
      return JSON.stringify((memory as { episodeData: unknown }).episodeData);
    }
    return null;
  }

  private getLinkedMemoryIds(memory: AnyMemory): string[] {
    if (memory.type === 'user_relationship') {
      return (memory as { linkedMemoryIds: string[] }).linkedMemoryIds || [];
    }
    if (memory.type === 'personality_lore') {
      return (memory as { relatedLoreIds: string[] }).relatedLoreIds || [];
    }
    if (memory.type === 'episodic') {
      return (memory as { linkedUserIds: string[] }).linkedUserIds || [];
    }
    return [];
  }

  private rowToMemory(row: Record<string, unknown>): AnyMemory {
    const baseMemory = {
      id: row.id as string,
      type: row.type as MemoryType,
      content: row.content as string,
      summary: row.summary as string | undefined,
      metadata: {
        createdAt: new Date(row.created_at as string),
        updatedAt: new Date(row.updated_at as string),
        lastAccessedAt: new Date(row.last_accessed as string),
        source: row.source as AnyMemory['metadata']['source'],
        sourceService: row.source_service as string | undefined,
        sessionId: row.session_id as string | undefined,
        importance: row.importance as number,
        importanceLevel: row.importance_level as AnyMemory['metadata']['importanceLevel'],
        decayMultiplier: row.decay_multiplier as number,
        isProtected: row.is_protected as boolean,
        accessCount: row.access_count as number,
        emotion: row.emotion as AnyMemory['metadata']['emotion'],
        emotionIntensity: row.emotion_intensity as number | undefined,
        tags: (row.tags as string[]) || [],
        version: row.version as number,
        supersededBy: row.superseded_by as string | undefined,
      },
    };

    switch (row.type) {
      case 'stream_event':
        return {
          ...baseMemory,
          type: 'stream_event',
          streamMetadata: row.stream_metadata as AnyMemory extends { streamMetadata: infer T }
            ? T
            : never,
        } as AnyMemory;

      case 'user_relationship':
        return {
          ...baseMemory,
          type: 'user_relationship',
          userId: row.user_id as string,
          platform: row.platform as 'twitch' | 'discord' | 'youtube',
          displayName: row.display_name as string,
          previousNames: [],
          relationshipData: row.relationship_data,
          linkedMemoryIds: (row.linked_memory_ids as string[]) || [],
        } as unknown as AnyMemory;

      case 'personality_lore':
        return {
          ...baseMemory,
          type: 'personality_lore',
          loreData: row.lore_data as Record<string, unknown>,
          relatedLoreIds: (row.linked_memory_ids as string[]) || [],
        } as AnyMemory;

      case 'episodic':
        return {
          ...baseMemory,
          type: 'episodic',
          episodeData: row.episode_data as Record<string, unknown>,
          linkedStreamEventId: undefined,
          linkedUserIds: (row.linked_memory_ids as string[]) || [],
        } as AnyMemory;

      default:
        return baseMemory as AnyMemory;
    }
  }

  private createRelevanceScore(similarity: number): RelevanceScore {
    return {
      semanticSimilarity: similarity,
      temporalRelevance: 0,
      importanceWeight: 0,
      accessFrequency: 0,
      userMatchBoost: 0,
      topicMatchBoost: 0,
      emotionalMatchBoost: 0,
      finalScore: similarity,
    };
  }
}

// Export singleton
export const vectorStore = new VectorStore();
