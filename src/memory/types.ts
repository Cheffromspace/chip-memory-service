import { MemoryType, ImportanceLevel } from '../types';

/**
 * Configuration for each memory type
 */
export interface MemoryTypeConfig {
  defaultImportance: number;
  defaultImportanceLevel: ImportanceLevel;
  defaultDecayRate: number;
  hotCacheTTLSeconds: number | null; // null = always in hot cache
  maxRetentionDays: number | null; // null = permanent
  isPermanentByDefault: boolean;
  requiredMetadata: string[];
  optionalMetadata: string[];
}

/**
 * Memory type configurations
 */
export const MEMORY_TYPE_CONFIG: Record<MemoryType, MemoryTypeConfig> = {
  stream_event: {
    defaultImportance: 0.5,
    defaultImportanceLevel: 'moderate',
    defaultDecayRate: 0.02, // 2% per day
    hotCacheTTLSeconds: 24 * 60 * 60, // 24 hours
    maxRetentionDays: 180, // 6 months
    isPermanentByDefault: false,
    requiredMetadata: ['source'],
    optionalMetadata: ['tags', 'emotion', 'streamMetadata'],
  },

  user_relationship: {
    defaultImportance: 0.6,
    defaultImportanceLevel: 'significant',
    defaultDecayRate: 0.005, // 0.5% per day - very slow
    hotCacheTTLSeconds: 7 * 24 * 60 * 60, // 7 days
    maxRetentionDays: 365, // 1 year
    isPermanentByDefault: false,
    requiredMetadata: ['source', 'userId'],
    optionalMetadata: ['tags', 'emotion', 'relationshipData'],
  },

  personality_lore: {
    defaultImportance: 0.9,
    defaultImportanceLevel: 'core',
    defaultDecayRate: 0, // No decay
    hotCacheTTLSeconds: null, // Always in hot cache
    maxRetentionDays: null, // Permanent
    isPermanentByDefault: true,
    requiredMetadata: ['source'],
    optionalMetadata: ['tags', 'loreData'],
  },

  episodic: {
    defaultImportance: 0.4,
    defaultImportanceLevel: 'moderate',
    defaultDecayRate: 0.015, // 1.5% per day
    hotCacheTTLSeconds: 12 * 60 * 60, // 12 hours
    maxRetentionDays: 90, // 3 months
    isPermanentByDefault: false,
    requiredMetadata: ['source'],
    optionalMetadata: ['tags', 'emotion', 'episodeData', 'participants'],
  },
};

/**
 * Decay configuration
 */
export const DECAY_CONFIG = {
  // Each access reduces decay by this factor for that day
  accessDecayReduction: 0.5,

  // Minimum importance before removal
  removalThreshold: 0.05,

  // Archive memories below this threshold
  archiveThreshold: 0.15,

  // Protected categories that never decay
  protectedCategories: ['backstory', 'personality_trait', 'dream'] as const,

  // Protected relationship qualities
  protectedRelationships: ['friend', 'close_friend'] as const,

  // High emotion threshold for protection
  highEmotionThreshold: 0.8,
};

/**
 * Importance modifiers based on context
 */
export const IMPORTANCE_MODIFIERS = {
  // Type-based base modifiers
  typeModifiers: {
    personality_lore: 0.3,
    user_relationship: 0.2,
    stream_event: 0.0,
    episodic: -0.1,
  } as Record<MemoryType, number>,

  // Emotional intensity boost (multiplied by intensity 0-1)
  emotionalIntensityBoost: 0.15,

  // Participant count boost (capped)
  participantBoost: 0.05,
  maxParticipantBoost: 0.2,

  // Canon lore boost
  canonBoost: 0.2,

  // First interaction boost
  firstInteractionBoost: 0.15,
};

/**
 * Relevance scoring weights
 */
export const RELEVANCE_WEIGHTS = {
  semanticSimilarity: 0.4,
  temporalRelevance: 0.2,
  importanceWeight: 0.25,
  accessFrequency: 0.05,

  // Contextual boost caps
  userMatchBoost: 0.3,
  topicMatchBoostPerTag: 0.05,
  maxTopicBoost: 0.2,
  emotionalMatchBoost: 0.1,
};

/**
 * Temporal decay rates for relevance scoring (per hour)
 */
export const TEMPORAL_DECAY_RATES: Record<MemoryType, number> = {
  stream_event: 0.01, // Decays faster
  user_relationship: 0.001, // Decays very slowly
  personality_lore: 0, // No temporal decay
  episodic: 0.005, // Moderate decay
};
