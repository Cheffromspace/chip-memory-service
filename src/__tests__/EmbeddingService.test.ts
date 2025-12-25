import { EmbeddingService } from '../services/EmbeddingService';

// Mock @xenova/transformers
jest.mock('@xenova/transformers', () => ({
  pipeline: jest.fn().mockResolvedValue((text: string) => {
    // Generate deterministic embeddings based on text content (hash-like)
    const embedding = new Float32Array(384);
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash = hash & hash;
    }
    for (let i = 0; i < 384; i++) {
      embedding[i] = Math.sin(hash + i * 0.1) * 0.5;
    }
    return Promise.resolve({ data: embedding });
  }),
}));

describe('EmbeddingService', () => {
  let embeddingService: EmbeddingService;

  beforeEach(() => {
    embeddingService = new EmbeddingService('test-model', 384, 100);
  });

  describe('initialization', () => {
    it('should initialize the embedding model', async () => {
      await embeddingService.initialize();
      expect(embeddingService.isReady()).toBe(true);
    });

    it('should return dimension', () => {
      expect(embeddingService.getDimension()).toBe(384);
    });
  });

  describe('embedding generation', () => {
    beforeEach(async () => {
      await embeddingService.initialize();
    });

    it('should generate embedding for text', async () => {
      const embedding = await embeddingService.embed('test text');
      expect(embedding).toHaveLength(384);
      expect(typeof embedding[0]).toBe('number');
    });

    it('should cache embeddings', async () => {
      const text = 'cached text';
      await embeddingService.embed(text);
      const stats1 = embeddingService.getCacheStats();
      expect(stats1.misses).toBe(1);
      expect(stats1.hits).toBe(0);

      await embeddingService.embed(text);
      const stats2 = embeddingService.getCacheStats();
      expect(stats2.hits).toBe(1);
      expect(stats2.misses).toBe(1);
    });

    it('should generate different embeddings for different texts', async () => {
      const embedding1 = await embeddingService.embed('hello');
      const embedding2 = await embeddingService.embed('world');
      expect(embedding1).not.toEqual(embedding2);
    });
  });

  describe('cosine similarity', () => {
    it('should calculate similarity between embeddings', () => {
      const a = [1, 0, 0];
      const b = [1, 0, 0];
      expect(embeddingService.cosineSimilarity(a, b)).toBeCloseTo(1, 5);
    });

    it('should return 0 for orthogonal vectors', () => {
      const a = [1, 0, 0];
      const b = [0, 1, 0];
      expect(embeddingService.cosineSimilarity(a, b)).toBeCloseTo(0, 5);
    });

    it('should throw for mismatched dimensions', () => {
      const a = [1, 0];
      const b = [1, 0, 0];
      expect(() => embeddingService.cosineSimilarity(a, b)).toThrow(
        'Embeddings must have the same dimension',
      );
    });
  });

  describe('batch embedding', () => {
    beforeEach(async () => {
      await embeddingService.initialize();
    });

    it('should generate embeddings for multiple texts', async () => {
      const texts = ['hello', 'world', 'test'];
      const embeddings = await embeddingService.embedBatch(texts);
      expect(embeddings).toHaveLength(3);
      embeddings.forEach((embedding) => {
        expect(embedding).toHaveLength(384);
      });
    });
  });

  describe('cache management', () => {
    beforeEach(async () => {
      await embeddingService.initialize();
    });

    it('should clear cache', async () => {
      await embeddingService.embed('test');
      expect(embeddingService.getCacheStats().size).toBe(1);

      embeddingService.clearCache();
      expect(embeddingService.getCacheStats().size).toBe(0);
    });

    it('should evict oldest entries when cache is full', async () => {
      const smallCacheService = new EmbeddingService('test-model', 384, 2);
      await smallCacheService.initialize();

      await smallCacheService.embed('first');
      await smallCacheService.embed('second');
      expect(smallCacheService.getCacheStats().size).toBe(2);

      await smallCacheService.embed('third');
      expect(smallCacheService.getCacheStats().size).toBe(2);
    });
  });
});
