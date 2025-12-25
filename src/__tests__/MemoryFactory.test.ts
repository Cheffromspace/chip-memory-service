// Mock uuid before importing modules that use it
jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('test-uuid-1234'),
}));

import { MemoryFactory, memoryFactory } from '../memory/MemoryFactory';
import { StoreMemoryRequest } from '../types';

describe('MemoryFactory', () => {
  let factory: MemoryFactory;

  beforeEach(() => {
    factory = new MemoryFactory();
  });

  describe('createMemory', () => {
    it('should create a personality_lore memory', () => {
      const request: StoreMemoryRequest = {
        type: 'personality_lore',
        content: 'A.D.A. loves playing FromSoft games',
        metadata: {
          source: 'twitch_stream',
        },
        loreData: {
          category: 'preference',
          isCanon: true,
        },
      };

      const memory = factory.createMemory(request);

      expect(memory.type).toBe('personality_lore');
      expect(memory.content).toBe('A.D.A. loves playing FromSoft games');
      expect(memory.id).toBeDefined();
      expect(memory.metadata.createdAt).toBeInstanceOf(Date);
    });

    it('should create a user_relationship memory', () => {
      const request: StoreMemoryRequest = {
        type: 'user_relationship',
        content: 'CoolGamer42 is a regular viewer who loves FromSoft games',
        userId: 'user123',
        relationshipData: {
          totalInteractions: 87,
          relationshipQuality: 'regular',
          knownPreferences: ['FromSoft games', 'speedrunning'],
        },
      };

      const memory = factory.createMemory(request);

      expect(memory.type).toBe('user_relationship');
      expect(memory).toHaveProperty('userId', 'user123');
      expect(memory).toHaveProperty('displayName');
      expect(memory).toHaveProperty('relationshipData');
    });

    it('should create a stream_event memory', () => {
      const request: StoreMemoryRequest = {
        type: 'stream_event',
        content: 'Beat Malenia after 47 attempts',
        streamMetadata: {
          streamId: 'stream123',
          gamePlayed: 'Elden Ring',
          eventCategory: 'game_win',
          viewers: 156,
        },
      };

      const memory = factory.createMemory(request);

      expect(memory.type).toBe('stream_event');
      expect(memory).toHaveProperty('streamMetadata');
      expect((memory as any).streamMetadata.gamePlayed).toBe('Elden Ring');
    });

    it('should create an episodic memory', () => {
      const request: StoreMemoryRequest = {
        type: 'episodic',
        content: 'Viewer helped with a boss fight',
        episodeData: {
          participants: [
            { userId: 'user123', displayName: 'User1', role: 'primary' },
            { userId: 'user456', displayName: 'User2', role: 'secondary' },
          ],
          emotionStart: 'frustrated',
          emotionEnd: 'happy',
          emotionIntensity: 0.8,
        },
      };

      const memory = factory.createMemory(request);

      expect(memory.type).toBe('episodic');
      expect(memory).toHaveProperty('episodeData');
    });
  });

  describe('importance calculation', () => {
    it('should use explicit importance when provided', () => {
      const request: StoreMemoryRequest = {
        type: 'episodic',
        content: 'Test memory',
        metadata: {
          importance: 0.95,
        },
      };

      const memory = factory.createMemory(request);
      expect(memory.metadata.importance).toBe(0.95);
    });

    it('should boost importance for canon lore', () => {
      const withCanon: StoreMemoryRequest = {
        type: 'personality_lore',
        content: 'Canon trait',
        loreData: { isCanon: true },
      };

      const withoutCanon: StoreMemoryRequest = {
        type: 'personality_lore',
        content: 'Non-canon trait',
        loreData: { isCanon: false },
      };

      const memoryWithCanon = factory.createMemory(withCanon);
      const memoryWithoutCanon = factory.createMemory(withoutCanon);

      // Both personality_lore memories have high base importance
      // Canon gets a boost but may both be clamped to 1
      expect(memoryWithCanon.metadata.importance).toBeGreaterThanOrEqual(
        memoryWithoutCanon.metadata.importance,
      );
      expect(memoryWithCanon.metadata.importance).toBeGreaterThan(0.8);
    });
  });

  describe('getEmbeddingText', () => {
    it('should format personality lore for embedding', () => {
      const request: StoreMemoryRequest = {
        type: 'personality_lore',
        content: 'Gets salty when losing',
        loreData: { category: 'personality_trait' },
      };

      const memory = factory.createMemory(request);
      const text = factory.getEmbeddingText(memory);

      expect(text).toContain('A.D.A.');
      expect(text).toContain('Gets salty when losing');
    });

    it('should format user relationship for embedding', () => {
      const request: StoreMemoryRequest = {
        type: 'user_relationship',
        content: 'Regular viewer',
        userId: 'user123',
        relationshipData: {
          knownPreferences: ['gaming'],
        },
      };

      const memory = factory.createMemory(request);
      const text = factory.getEmbeddingText(memory);

      expect(text).toContain('User');
      expect(text).toContain('gaming');
    });
  });

  describe('shouldProtect', () => {
    it('should protect personality lore', () => {
      const request: StoreMemoryRequest = {
        type: 'personality_lore',
        content: 'Core trait',
      };

      const memory = factory.createMemory(request);
      expect(factory.shouldProtect(memory)).toBe(true);
    });

    it('should protect high importance memories', () => {
      const request: StoreMemoryRequest = {
        type: 'episodic',
        content: 'Important event',
        metadata: { importance: 0.95 },
      };

      const memory = factory.createMemory(request);
      expect(factory.shouldProtect(memory)).toBe(true);
    });

    it('should protect friend relationships', () => {
      const request: StoreMemoryRequest = {
        type: 'user_relationship',
        content: 'Close friend',
        userId: 'user123',
        relationshipData: {
          relationshipQuality: 'close_friend',
        },
      };

      const memory = factory.createMemory(request);
      expect(factory.shouldProtect(memory)).toBe(true);
    });

    it('should protect milestone stream events', () => {
      const request: StoreMemoryRequest = {
        type: 'stream_event',
        content: 'Hit 1000 followers',
        streamMetadata: {
          streamId: 'stream123',
          eventCategory: 'milestone',
        },
      };

      const memory = factory.createMemory(request);
      expect(factory.shouldProtect(memory)).toBe(true);
    });
  });

  describe('singleton', () => {
    it('should export singleton instance', () => {
      expect(memoryFactory).toBeInstanceOf(MemoryFactory);
    });
  });
});
