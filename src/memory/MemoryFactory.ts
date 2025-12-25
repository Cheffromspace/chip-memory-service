import { v4 as uuidv4 } from 'uuid';
import {
  MemoryMetadata,
  Memory,
  StreamEventMemory,
  UserRelationshipMemory,
  PersonalityLoreMemory,
  EpisodicMemory,
  AnyMemory,
  StoreMemoryRequest,
  ImportanceLevel,
} from '../types';
import { MEMORY_TYPE_CONFIG, IMPORTANCE_MODIFIERS } from './types';
import { logger } from '../utils/logger';

/**
 * Factory for creating memory objects with proper defaults
 */
export class MemoryFactory {
  /**
   * Create a memory from a store request
   */
  createMemory(request: StoreMemoryRequest): AnyMemory {
    const typeConfig = MEMORY_TYPE_CONFIG[request.type];
    const now = new Date();

    // Calculate initial importance
    const importance = this.calculateInitialImportance(request);
    const importanceLevel = this.getImportanceLevel(importance);

    // Create base metadata
    const metadata: MemoryMetadata = {
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
      source: request.metadata?.source || 'service',
      sourceService: request.metadata?.sourceService,
      sessionId: request.metadata?.sessionId,
      importance,
      importanceLevel,
      decayMultiplier: request.metadata?.decayMultiplier || 1.0,
      isProtected: request.metadata?.isProtected ?? typeConfig.isPermanentByDefault,
      accessCount: 0,
      emotion: request.metadata?.emotion,
      emotionIntensity: request.metadata?.emotionIntensity,
      tags: request.metadata?.tags || [],
      version: 1,
    };

    // Create base memory
    const baseMemory: Memory = {
      id: uuidv4(),
      type: request.type,
      content: request.content,
      summary: request.summary,
      metadata,
    };

    // Create type-specific memory
    switch (request.type) {
      case 'stream_event':
        return this.createStreamEventMemory(baseMemory, request);
      case 'user_relationship':
        return this.createUserRelationshipMemory(baseMemory, request);
      case 'personality_lore':
        return this.createPersonalityLoreMemory(baseMemory, request);
      case 'episodic':
        return this.createEpisodicMemory(baseMemory, request);
      default:
        logger.warn('Unknown memory type, returning base memory', { type: request.type });
        return baseMemory as AnyMemory;
    }
  }

  /**
   * Calculate initial importance based on request content
   */
  private calculateInitialImportance(request: StoreMemoryRequest): number {
    const typeConfig = MEMORY_TYPE_CONFIG[request.type];
    let score = typeConfig.defaultImportance;

    // Type-based modifier
    score += IMPORTANCE_MODIFIERS.typeModifiers[request.type];

    // Emotional intensity boost
    if (request.metadata?.emotionIntensity) {
      score += request.metadata.emotionIntensity * IMPORTANCE_MODIFIERS.emotionalIntensityBoost;
    }

    // Participant count boost (for episodic memories)
    if (request.episodeData?.participants) {
      const participantBoost = Math.min(
        request.episodeData.participants.length * IMPORTANCE_MODIFIERS.participantBoost,
        IMPORTANCE_MODIFIERS.maxParticipantBoost,
      );
      score += participantBoost;
    }

    // Canon lore boost
    if (request.loreData?.isCanon) {
      score += IMPORTANCE_MODIFIERS.canonBoost;
    }

    // First interaction boost for relationships
    if (request.relationshipData?.totalInteractions === 1) {
      score += IMPORTANCE_MODIFIERS.firstInteractionBoost;
    }

    // Override with explicit importance if provided
    if (request.metadata?.importance !== undefined) {
      score = request.metadata.importance;
    }

    // Clamp to valid range
    return Math.max(0, Math.min(1, score));
  }

  /**
   * Get importance level from numeric importance
   */
  private getImportanceLevel(importance: number): ImportanceLevel {
    if (importance >= 0.8) return 'core';
    if (importance >= 0.6) return 'significant';
    if (importance >= 0.3) return 'moderate';
    return 'peripheral';
  }

  /**
   * Create a stream event memory
   */
  private createStreamEventMemory(
    base: Memory,
    request: StoreMemoryRequest,
  ): StreamEventMemory {
    return {
      ...base,
      type: 'stream_event',
      streamMetadata: {
        streamId: request.streamMetadata?.streamId || `stream_${Date.now()}`,
        streamTitle: request.streamMetadata?.streamTitle,
        gamePlayed: request.streamMetadata?.gamePlayed,
        eventCategory: request.streamMetadata?.eventCategory || 'viewer_interaction',
        viewers: request.streamMetadata?.viewers,
        duration: request.streamMetadata?.duration,
      },
    };
  }

  /**
   * Create a user relationship memory
   */
  private createUserRelationshipMemory(
    base: Memory,
    request: StoreMemoryRequest,
  ): UserRelationshipMemory {
    const now = new Date();
    return {
      ...base,
      type: 'user_relationship',
      userId: request.userId || 'unknown',
      platform: (request.relationshipData as { platform?: 'twitch' | 'discord' | 'youtube' })
        ?.platform || 'discord',
      displayName:
        (request.relationshipData as { displayName?: string })?.displayName || 'Unknown User',
      previousNames: [],
      relationshipData: {
        firstInteraction: request.relationshipData?.firstInteraction || now,
        lastInteraction: request.relationshipData?.lastInteraction || now,
        totalInteractions: request.relationshipData?.totalInteractions || 1,
        relationshipQuality: request.relationshipData?.relationshipQuality || 'new_acquaintance',
        knownPreferences: request.relationshipData?.knownPreferences || [],
        insideJokes: request.relationshipData?.insideJokes || [],
        nicknames: request.relationshipData?.nicknames || [],
        averageSessionLength: request.relationshipData?.averageSessionLength,
        typicalTimeOfDay: request.relationshipData?.typicalTimeOfDay,
        favoriteTopics: request.relationshipData?.favoriteTopics || [],
      },
      linkedMemoryIds: [],
    };
  }

  /**
   * Create a personality/lore memory
   */
  private createPersonalityLoreMemory(
    base: Memory,
    request: StoreMemoryRequest,
  ): PersonalityLoreMemory {
    return {
      ...base,
      type: 'personality_lore',
      loreData: {
        category: request.loreData?.category || 'personality_trait',
        subcategory: request.loreData?.subcategory,
        isCanon: request.loreData?.isCanon ?? true,
        confidenceLevel: request.loreData?.confidenceLevel ?? 0.8,
        originType: request.loreData?.originType || 'training',
        originReference: request.loreData?.originReference,
        hasEvolved: false,
        previousVersions: [],
      },
      relatedLoreIds: [],
    };
  }

  /**
   * Create an episodic memory
   */
  private createEpisodicMemory(base: Memory, request: StoreMemoryRequest): EpisodicMemory {
    const now = new Date();
    return {
      ...base,
      type: 'episodic',
      episodeData: {
        occurredAt: request.episodeData?.occurredAt || now,
        duration: request.episodeData?.duration,
        context: request.episodeData?.context || {
          platform: base.metadata.source,
          sessionId: base.metadata.sessionId,
        },
        participants: request.episodeData?.participants || [],
        emotionStart: request.episodeData?.emotionStart,
        emotionEnd: request.episodeData?.emotionEnd,
        emotionIntensity: request.episodeData?.emotionIntensity ?? 0.5,
        outcome: request.episodeData?.outcome,
        lessonsLearned: request.episodeData?.lessonsLearned,
      },
      linkedStreamEventId: undefined,
      linkedUserIds: [],
    };
  }

  /**
   * Generate embedding text for a memory
   */
  getEmbeddingText(memory: AnyMemory): string {
    switch (memory.type) {
      case 'stream_event': {
        const m = memory as StreamEventMemory;
        return `[Stream Event - ${m.streamMetadata.eventCategory}] ${m.content}`;
      }

      case 'user_relationship': {
        const m = memory as UserRelationshipMemory;
        const parts = [`[User: ${m.displayName}] ${m.content}`];
        if (m.relationshipData.knownPreferences.length > 0) {
          parts.push(`Known for: ${m.relationshipData.knownPreferences.join(', ')}`);
        }
        if (m.relationshipData.favoriteTopics.length > 0) {
          parts.push(`Topics: ${m.relationshipData.favoriteTopics.join(', ')}`);
        }
        return parts.join(' ');
      }

      case 'personality_lore': {
        const m = memory as PersonalityLoreMemory;
        return `[A.D.A. ${m.loreData.category}] ${m.content}`;
      }

      case 'episodic': {
        const m = memory as EpisodicMemory;
        const summary = m.summary || m.content.slice(0, 100);
        return `[Episode] ${summary} - ${m.content}`;
      }

      default:
        return (memory as Memory).content;
    }
  }

  /**
   * Check if a memory should be protected from decay
   */
  shouldProtect(memory: AnyMemory): boolean {
    // Already protected
    if (memory.metadata.isProtected) return true;

    // Personality lore is always protected
    if (memory.type === 'personality_lore') return true;

    // High importance memories
    if (memory.metadata.importance >= 0.9) return true;

    // High emotion memories
    if (memory.metadata.emotionIntensity && memory.metadata.emotionIntensity >= 0.8) return true;

    // Friend/close friend relationships
    if (memory.type === 'user_relationship') {
      const m = memory as UserRelationshipMemory;
      if (['friend', 'close_friend'].includes(m.relationshipData.relationshipQuality)) {
        return true;
      }
    }

    // Protected stream event categories
    if (memory.type === 'stream_event') {
      const m = memory as StreamEventMemory;
      if (['milestone', 'raid', 'achievement'].includes(m.streamMetadata.eventCategory)) {
        return true;
      }
    }

    return false;
  }
}

// Export singleton instance
export const memoryFactory = new MemoryFactory();
