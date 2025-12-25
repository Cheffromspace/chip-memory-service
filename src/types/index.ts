/**
 * Memory Types and Interfaces for chip-memory-service
 */

// Memory type enumeration
export type MemoryType = 'stream_event' | 'user_relationship' | 'personality_lore' | 'episodic';

// Memory source platforms
export type MemorySource =
  | 'twitch_stream'
  | 'discord'
  | 'training_data'
  | 'manual_entry'
  | 'llm_inference'
  | 'service';

// Importance levels
export type ImportanceLevel = 'core' | 'significant' | 'moderate' | 'peripheral';

// Emotion tags matching CHIP emotion system
export type EmotionTag =
  | 'neutral'
  | 'happy'
  | 'excited'
  | 'sad'
  | 'angry'
  | 'frustrated'
  | 'surprised'
  | 'confused'
  | 'proud'
  | 'embarrassed';

// Stream event categories
export type StreamEventCategory =
  | 'game_win'
  | 'game_loss'
  | 'achievement'
  | 'funny_moment'
  | 'viewer_interaction'
  | 'raid'
  | 'milestone'
  | 'technical_issue'
  | 'collaboration'
  | 'subscriber_event'
  | 'donation'
  | 'clip_created';

// Relationship quality levels
export type RelationshipQuality =
  | 'new_acquaintance'
  | 'casual'
  | 'regular'
  | 'friend'
  | 'close_friend';

// Personality/lore categories
export type LoreCategory =
  | 'backstory'
  | 'personality_trait'
  | 'preference'
  | 'opinion'
  | 'relationship_lore'
  | 'dream'
  | 'fear'
  | 'quirk'
  | 'catchphrase';

/**
 * Core Memory Metadata
 */
export interface MemoryMetadata {
  createdAt: Date;
  updatedAt: Date;
  lastAccessedAt: Date;
  source: MemorySource;
  sourceService?: string;
  sessionId?: string;
  importance: number;
  importanceLevel: ImportanceLevel;
  decayMultiplier: number;
  isProtected: boolean;
  accessCount: number;
  emotion?: EmotionTag;
  emotionIntensity?: number;
  tags: string[];
  version: number;
  supersededBy?: string;
}

/**
 * Base Memory Interface
 */
export interface Memory {
  id: string;
  type: MemoryType;
  content: string;
  summary?: string;
  metadata: MemoryMetadata;
  embedding?: number[];
}

/**
 * Stream Event Memory
 */
export interface StreamEventMemory extends Memory {
  type: 'stream_event';
  streamMetadata: {
    streamId: string;
    streamTitle?: string;
    gamePlayed?: string;
    eventCategory: StreamEventCategory;
    viewers?: number;
    duration?: number;
  };
}

/**
 * Inside Joke structure
 */
export interface InsideJoke {
  id: string;
  content: string;
  originDate: Date;
  originMemoryId?: string;
  lastUsed: Date;
  useCount: number;
}

/**
 * User Relationship Memory
 */
export interface UserRelationshipMemory extends Memory {
  type: 'user_relationship';
  userId: string;
  platform: 'twitch' | 'discord' | 'youtube';
  displayName: string;
  previousNames?: string[];
  relationshipData: {
    firstInteraction: Date;
    lastInteraction: Date;
    totalInteractions: number;
    relationshipQuality: RelationshipQuality;
    knownPreferences: string[];
    insideJokes: InsideJoke[];
    nicknames: string[];
    averageSessionLength?: number;
    typicalTimeOfDay?: string;
    favoriteTopics: string[];
  };
  linkedMemoryIds: string[];
}

/**
 * Personality/Lore Memory
 */
export interface PersonalityLoreMemory extends Memory {
  type: 'personality_lore';
  loreData: {
    category: LoreCategory;
    subcategory?: string;
    isCanon: boolean;
    confidenceLevel: number;
    originType: 'training' | 'stream' | 'inferred';
    originReference?: string;
    hasEvolved: boolean;
    previousVersions?: {
      content: string;
      changedAt: Date;
      reason: string;
    }[];
  };
  relatedLoreIds: string[];
}

/**
 * Episode Context
 */
export interface EpisodeContext {
  platform: MemorySource;
  sessionId?: string;
  channelId?: string;
  activity?: string;
  topic?: string;
  streamPhase?: 'opening' | 'main' | 'ending';
  viewerCount?: number;
}

/**
 * Episode Participant
 */
export interface EpisodeParticipant {
  userId?: string;
  displayName: string;
  role: 'primary' | 'secondary' | 'mentioned';
}

/**
 * Episodic Memory
 */
export interface EpisodicMemory extends Memory {
  type: 'episodic';
  episodeData: {
    occurredAt: Date;
    duration?: number;
    context: EpisodeContext;
    participants: EpisodeParticipant[];
    emotionStart?: EmotionTag;
    emotionEnd?: EmotionTag;
    emotionIntensity: number;
    outcome?: string;
    lessonsLearned?: string[];
  };
  linkedStreamEventId?: string;
  linkedUserIds: string[];
}

/**
 * Union type for any memory
 */
export type AnyMemory =
  | StreamEventMemory
  | UserRelationshipMemory
  | PersonalityLoreMemory
  | EpisodicMemory;

/**
 * Memory storage request
 */
export interface StoreMemoryRequest {
  type: MemoryType;
  content: string;
  summary?: string;
  userId?: string;
  metadata?: Partial<MemoryMetadata>;
  streamMetadata?: StreamEventMemory['streamMetadata'];
  relationshipData?: Partial<UserRelationshipMemory['relationshipData']>;
  loreData?: Partial<PersonalityLoreMemory['loreData']>;
  episodeData?: Partial<EpisodicMemory['episodeData']>;
}

/**
 * Memory query filters
 */
export interface MemoryFilter {
  type?: MemoryType | MemoryType[];
  userId?: string;
  tags?: string[];
  source?: MemorySource;
  minImportance?: number;
  maxImportance?: number;
  startDate?: Date;
  endDate?: Date;
  emotion?: EmotionTag;
  isProtected?: boolean;
}

/**
 * Memory query request
 */
export interface QueryMemoryRequest {
  query: string;
  limit?: number;
  offset?: number;
  filters?: MemoryFilter;
  recencyBias?: number;
  includeEmbedding?: boolean;
}

/**
 * Query context for relevance scoring
 */
export interface QueryContext {
  userId?: string;
  currentEmotion?: EmotionTag;
  topics?: string[];
  platform?: MemorySource;
  sessionId?: string;
}

/**
 * Context request for LLM
 */
export interface ContextRequest {
  query: string;
  userId?: string;
  username?: string;
  limit?: number;
  memoryTypes?: MemoryType[];
  minImportance?: number;
  recencyBias?: number;
  formatAsPrompt?: boolean;
}

/**
 * Relevance score breakdown
 */
export interface RelevanceScore {
  semanticSimilarity: number;
  temporalRelevance: number;
  importanceWeight: number;
  accessFrequency: number;
  userMatchBoost: number;
  topicMatchBoost: number;
  emotionalMatchBoost: number;
  finalScore: number;
}

/**
 * Memory with relevance score
 */
export interface ScoredMemory {
  memory: AnyMemory;
  relevanceScore: RelevanceScore;
}

/**
 * Memory query result
 */
export interface MemoryQueryResult {
  memories: ScoredMemory[];
  totalCount: number;
  queryTimeMs: number;
  cacheHit: boolean;
}

/**
 * Memory context for LLM
 */
export interface MemoryContext {
  userRelationship?: {
    userId: string;
    username: string;
    firstSeen: Date;
    lastSeen: Date;
    interactionCount: number;
    relationship: RelationshipQuality;
    summary: string;
  };
  relevantMemories: ScoredMemory[];
  streamContext?: {
    currentGame?: string;
    streamDuration?: number;
    recentEvents: Partial<StreamEventMemory>[];
  };
  formattedContext?: string;
}

/**
 * Update memory request
 */
export interface UpdateMemoryRequest {
  id: string;
  updates: {
    content?: string;
    summary?: string;
    metadata?: Partial<MemoryMetadata>;
  };
  regenerateEmbedding?: boolean;
}

/**
 * Delete memory request
 */
export interface DeleteMemoryRequest {
  id?: string;
  filter?: MemoryFilter;
}

/**
 * Memory service capabilities
 */
export interface MemoryServiceCapabilities {
  store: boolean;
  query: boolean;
  update: boolean;
  delete: boolean;
  bulkImport: boolean;
  embeddings: boolean;
  semanticSearch: boolean;
  hotCache: boolean;
  vectorStore: boolean;
}

/**
 * Memory service health status
 */
export interface MemoryServiceHealth {
  service: string;
  serviceId: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  uptime: number;
  memoryUsage: NodeJS.MemoryUsage;
  stats: {
    totalMemories: number;
    queriesPerMinute: number;
    averageQueryTimeMs: number;
    cacheHitRate: number;
    embeddingCacheSize: number;
  };
  connections: {
    redis: boolean;
    postgres: boolean;
  };
}

/**
 * Redis message base structure
 */
export interface MemoryMessage {
  messageId: string;
  sessionId: string;
  timestamp: string;
  source: string;
  version: string;
}

/**
 * Memory store message
 */
export interface MemoryStoreMessage extends MemoryMessage {
  action: 'store';
  payload: StoreMemoryRequest;
}

/**
 * Memory query message
 */
export interface MemoryQueryMessage extends MemoryMessage {
  action: 'query';
  payload: QueryMemoryRequest & { context?: QueryContext };
}

/**
 * Memory context message
 */
export interface MemoryContextMessage extends MemoryMessage {
  action: 'context';
  payload: ContextRequest;
}

/**
 * Memory response message
 */
export interface MemoryResponseMessage extends MemoryMessage {
  correlationId: string;
  success: boolean;
  data?: {
    memory?: AnyMemory;
    memories?: ScoredMemory[];
    context?: MemoryContext;
    deletedCount?: number;
  };
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
  stats?: {
    queryTimeMs: number;
    cacheHit: boolean;
    totalMatches: number;
  };
}
