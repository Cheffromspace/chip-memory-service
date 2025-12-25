import { EventEmitter } from 'events';
import { config } from '../config';
import { logger } from '../utils/logger';

// Dynamic import type for @xenova/transformers
type Pipeline = (text: string, options?: { pooling: string; normalize: boolean }) => Promise<{
  data: Float32Array;
}>;

/**
 * Cache entry for embeddings
 */
interface CacheEntry {
  embedding: number[];
  timestamp: number;
}

/**
 * EmbeddingService - Local embedding generation using sentence-transformers
 *
 * Uses @xenova/transformers for ONNX-based inference without Python dependencies.
 * Includes LRU caching for improved performance on repeated queries.
 */
export class EmbeddingService extends EventEmitter {
  private embedder: Pipeline | null = null;
  private cache: Map<string, CacheEntry> = new Map();
  private isInitialized = false;
  private initPromise: Promise<void> | null = null;

  // Stats
  private cacheHits = 0;
  private cacheMisses = 0;
  private totalEmbeddings = 0;
  private totalTimeMs = 0;

  constructor(
    private readonly modelName: string = config.embedding.model,
    private readonly dimension: number = config.embedding.dimension,
    private readonly maxCacheSize: number = config.embedding.cacheSize,
  ) {
    super();
    logger.info('EmbeddingService created', { modelName, dimension, maxCacheSize });
  }

  /**
   * Initialize the embedding model
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.doInitialize();
    return this.initPromise;
  }

  private async doInitialize(): Promise<void> {
    try {
      logger.info('Loading embedding model...', { model: this.modelName });
      const startTime = Date.now();

      // Dynamic import of @xenova/transformers
      const { pipeline } = await import('@xenova/transformers');

      // Load the feature extraction pipeline
      this.embedder = (await pipeline('feature-extraction', this.modelName)) as Pipeline;

      const loadTime = Date.now() - startTime;
      logger.info('Embedding model loaded', { model: this.modelName, loadTimeMs: loadTime });

      this.isInitialized = true;
      this.emit('initialized');
    } catch (error) {
      logger.error('Failed to load embedding model', { error, model: this.modelName });
      this.emit('error', error);
      throw error;
    }
  }

  /**
   * Generate embedding for a single text
   */
  async embed(text: string): Promise<number[]> {
    if (!this.isInitialized) {
      await this.initialize();
    }

    // Check cache
    const cached = this.cache.get(text);
    if (cached) {
      this.cacheHits++;
      return cached.embedding;
    }

    this.cacheMisses++;

    if (!this.embedder) {
      throw new Error('Embedding model not initialized');
    }

    try {
      const startTime = Date.now();

      // Generate embedding
      const output = await this.embedder(text, { pooling: 'mean', normalize: true });
      const embedding = Array.from(output.data);

      const elapsed = Date.now() - startTime;
      this.totalEmbeddings++;
      this.totalTimeMs += elapsed;

      // Add to cache
      this.addToCache(text, embedding);

      logger.debug('Generated embedding', {
        textLength: text.length,
        embeddingDim: embedding.length,
        timeMs: elapsed,
      });

      return embedding;
    } catch (error) {
      logger.error('Failed to generate embedding', { error, textLength: text.length });
      throw error;
    }
  }

  /**
   * Generate embeddings for multiple texts
   */
  async embedBatch(texts: string[]): Promise<number[][]> {
    // For now, process sequentially with caching
    // Could be optimized to batch non-cached texts
    const results: number[][] = [];

    for (const text of texts) {
      const embedding = await this.embed(text);
      results.push(embedding);
    }

    return results;
  }

  /**
   * Calculate cosine similarity between two embeddings
   */
  cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) {
      throw new Error('Embeddings must have the same dimension');
    }

    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < a.length; i++) {
      const aVal = a[i];
      const bVal = b[i];
      if (aVal !== undefined && bVal !== undefined) {
        dotProduct += aVal * bVal;
        normA += aVal * aVal;
        normB += bVal * bVal;
      }
    }

    const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
    if (magnitude === 0) return 0;

    return dotProduct / magnitude;
  }

  /**
   * Add entry to cache with LRU eviction
   */
  private addToCache(text: string, embedding: number[]): void {
    // Evict oldest entries if cache is full
    while (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        this.cache.delete(oldestKey);
      }
    }

    this.cache.set(text, {
      embedding,
      timestamp: Date.now(),
    });
  }

  /**
   * Clear the embedding cache
   */
  clearCache(): void {
    this.cache.clear();
    logger.info('Embedding cache cleared');
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): {
    size: number;
    hits: number;
    misses: number;
    hitRate: number;
    averageTimeMs: number;
    totalEmbeddings: number;
  } {
    const total = this.cacheHits + this.cacheMisses;
    return {
      size: this.cache.size,
      hits: this.cacheHits,
      misses: this.cacheMisses,
      hitRate: total > 0 ? this.cacheHits / total : 0,
      averageTimeMs: this.totalEmbeddings > 0 ? this.totalTimeMs / this.totalEmbeddings : 0,
      totalEmbeddings: this.totalEmbeddings,
    };
  }

  /**
   * Check if service is ready
   */
  isReady(): boolean {
    return this.isInitialized;
  }

  /**
   * Get the embedding dimension
   */
  getDimension(): number {
    return this.dimension;
  }
}

// Export singleton instance
export const embeddingService = new EmbeddingService();
