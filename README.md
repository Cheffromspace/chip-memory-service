# CHIP Memory Service

Persistent memory system for the CHIP AI VTuber (A.D.A.), providing semantic search, relationship tracking, and personality consistency across sessions.

## Overview

The memory service uses a hybrid storage architecture:
- **Redis**: Hot cache for fast access to recent/frequently-accessed memories
- **PostgreSQL + pgvector**: Long-term semantic storage with vector similarity search
- **Local Embeddings**: Sentence-transformers (all-MiniLM-L6-v2) for 384-dimensional vectors

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Memory Service                            │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │   Store     │  │   Query     │  │   Context               │  │
│  │   Handler   │  │   Handler   │  │   Handler               │  │
│  └──────┬──────┘  └──────┬──────┘  └───────────┬─────────────┘  │
│         │                │                     │                 │
│         └────────────────┼─────────────────────┘                 │
│                          │                                       │
│                ┌─────────▼─────────┐                            │
│                │  StorageManager   │                            │
│                │  (Hybrid Layer)   │                            │
│                └─────────┬─────────┘                            │
│         ┌────────────────┼────────────────┐                     │
│         │                │                │                     │
│  ┌──────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐             │
│  │ HotCache    │  │ VectorStore │  │  Embedding  │             │
│  │ (Redis)     │  │ (pgvector)  │  │  Service    │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
└─────────────────────────────────────────────────────────────────┘
```

## Memory Types

### 1. Stream Events (`stream_event`)
Captures notable moments during streams.

```typescript
{
  type: 'stream_event',
  content: 'Beat Malenia after 47 attempts with chat going wild',
  streamMetadata: {
    streamId: 'stream_123',
    streamTitle: 'Elden Ring - Finally defeating Malenia!',
    gamePlayed: 'Elden Ring',
    eventCategory: 'game_win', // viewer_interaction, milestone, raid, etc.
    viewers: 156
  }
}
```

**Decay**: 2%/day, milestones protected, 180-day default retention

### 2. User Relationships (`user_relationship`)
Tracks individual users across sessions.

```typescript
{
  type: 'user_relationship',
  userId: 'user_123',
  displayName: 'CoolGamer42',
  platform: 'twitch',
  content: 'Regular viewer who loves FromSoft games',
  relationshipData: {
    relationshipQuality: 'friend', // new_acquaintance, regular, friend, close_friend
    totalInteractions: 87,
    knownPreferences: ['dark souls', 'challenge runs'],
    insideJokes: ['unofficial wiki'],
    favoriteTopics: ['gaming', 'speedruns']
  }
}
```

**Decay**: 0.5%/day, friends/close_friends protected

### 3. Personality/Lore (`personality_lore`)
Core character facts that remain consistent.

```typescript
{
  type: 'personality_lore',
  content: 'Gets genuinely salty at losses but finds humor in it',
  loreData: {
    category: 'personality_trait', // backstory, preference, catchphrase, etc.
    isCanon: true,
    confidenceLevel: 0.9,
    originType: 'training'
  }
}
```

**Decay**: None (permanent)

### 4. Episodic Memories (`episodic`)
Time-stamped specific events with emotional context.

```typescript
{
  type: 'episodic',
  content: 'CoolGamer42 helped guide me through the Tree Sentinel fight',
  episodeData: {
    occurredAt: '2024-01-15T20:30:00Z',
    participants: ['CoolGamer42', 'SpeedRunner99'],
    emotionStart: 'frustrated',
    emotionEnd: 'grateful',
    emotionIntensity: 0.8,
    outcome: 'positive'
  }
}
```

**Decay**: 1.5%/day, high-emotion protected

## Installation

### Prerequisites
- Node.js 18+
- PostgreSQL 16+ with pgvector extension
- Redis 7+

### Setup

```bash
# Clone and install
cd chip-memory-service
npm install

# Start dependencies (PostgreSQL + Redis)
docker-compose -f docker/docker-compose.yml up -d

# Run migrations
psql -h localhost -U chip_memory -d chip_memory -f migrations/001_initial_schema.sql

# Configure environment
cp .env.example .env
# Edit .env with your settings

# Start service
npm run dev
```

### Docker Deployment

```bash
# Build and run everything
docker-compose -f docker/docker-compose.yml up -d --build
```

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `MEMORY_SERVICE_ID` | `memory-1` | Unique service instance ID |
| `MEMORY_LOG_LEVEL` | `info` | Log level (debug, info, warn, error) |
| `MEMORY_REDIS_HOST` | `localhost` | Redis host |
| `MEMORY_REDIS_PORT` | `6379` | Redis port |
| `MEMORY_POSTGRES_HOST` | `localhost` | PostgreSQL host |
| `MEMORY_POSTGRES_PORT` | `5432` | PostgreSQL port |
| `MEMORY_POSTGRES_DB` | `chip_memory` | Database name |
| `MEMORY_POSTGRES_USER` | `chip_memory` | Database user |
| `MEMORY_POSTGRES_PASSWORD` | - | Database password |
| `MEMORY_EMBEDDING_MODEL` | `Xenova/all-MiniLM-L6-v2` | Embedding model |
| `MEMORY_HOT_CACHE_TTL` | `3600` | Hot cache TTL in seconds |
| `MEMORY_HOT_CACHE_MAX_SIZE` | `10000` | Max hot cache entries |
| `MEMORY_DECAY_INTERVAL_MS` | `3600000` | Decay cycle interval (1 hour) |

## Redis Channels

### Request Channels (Orchestrator → Memory Service)

```
chip.memory.store.{sessionId}    # Store a new memory
chip.memory.query.{sessionId}    # Semantic search
chip.memory.context.{sessionId}  # Get LLM context for user
chip.memory.update.{sessionId}   # Update existing memory
chip.memory.delete.{sessionId}   # Delete memory
```

### Response Channels (Memory Service → Orchestrator)

```
chip.memory.response.{sessionId}  # Query/context results
chip.memory.stored.{sessionId}    # Storage confirmation
```

### System Channels

```
chip.health.memory.heartbeat  # Health heartbeat
chip.service.announce         # Service announcements
```

## API Messages

### Store Memory

```typescript
// Request to chip.memory.store.{sessionId}
{
  type: 'stream_event',
  content: 'Won a 1v4 clutch in Valorant',
  summary: 'Epic clutch play',
  metadata: {
    importance: 0.8,
    emotion: 'excited',
    emotionIntensity: 0.9,
    tags: ['valorant', 'clutch', 'highlight']
  },
  streamMetadata: {
    streamId: 'stream_abc',
    gamePlayed: 'Valorant',
    eventCategory: 'game_win',
    viewers: 234
  }
}
```

### Query Memories

```typescript
// Request to chip.memory.query.{sessionId}
{
  query: 'valorant clutch moments',
  limit: 5,
  filters: {
    types: ['stream_event', 'episodic'],
    minImportance: 0.5
  },
  context: {
    userId: 'user_123',
    topics: ['valorant', 'fps'],
    currentEmotion: 'excited'
  }
}

// Response on chip.memory.response.{sessionId}
{
  type: 'query_result',
  memories: [
    {
      memory: { id: '...', type: 'stream_event', content: '...' },
      relevanceScore: {
        semanticSimilarity: 0.85,
        temporalRelevance: 0.9,
        importanceWeight: 0.8,
        finalScore: 0.87
      }
    }
  ]
}
```

### Get Context for LLM

```typescript
// Request to chip.memory.context.{sessionId}
{
  userId: 'user_123',
  currentMessage: 'Remember when I helped you with that boss?',
  limit: 10
}

// Response on chip.memory.response.{sessionId}
{
  type: 'context_result',
  context: {
    userMemories: [...],
    recentEvents: [...],
    relevantLore: [...],
    formattedContext: '[Memory Context]\nUser: CoolGamer42...'
  }
}
```

## Relevance Scoring

Memories are ranked using a weighted combination of factors:

| Factor | Weight | Description |
|--------|--------|-------------|
| Semantic Similarity | 0.4 | Vector cosine similarity |
| Temporal Relevance | 0.2 | Recency decay |
| Importance | 0.2 | Memory importance score |
| Access Frequency | 0.1 | How often accessed |
| User Match | +0.1 | Boost for matching user |
| Topic Match | +0.05/tag | Boost for matching topics |
| Emotion Match | +0.05 | Boost for matching emotion |

## Memory Lifecycle

### Importance Scoring
- Base importance set by memory type
- Boosted by emotional intensity, participant count, canon status
- Reinforced when accessed (+0.05 per reference)
- Decays over time based on type-specific rate

### Protection Rules
Memories are protected from decay if:
- `isProtected` flag is set
- Type is `personality_lore`
- Importance >= 0.9
- Emotion intensity >= 0.8
- Relationship quality is friend/close_friend
- Event category is milestone/raid/achievement

### Decay Cycle
Runs every hour (configurable):
1. Calculates age-based decay for each memory
2. Applies type-specific decay rate
3. Removes memories below threshold (0.1)
4. Deletes expired memories
5. Prunes hot cache

## Development

```bash
# Run in development mode
npm run dev

# Run tests
npm test
npm run test:watch
npm run test:coverage

# Linting and formatting
npm run lint
npm run lint:fix
npm run format

# Type checking
npm run typecheck

# Build for production
npm run build
npm start
```

## Performance Optimizations

The system is designed to minimize latency impact on the chat loop:

### Query Decision Flow

```
Message arrives
     │
     ▼
┌─────────────────────┐
│ shouldQueryMemory() │──── Check cache validity
└──────────┬──────────┘     Check rate limits
           │                Analyze message content
           ▼
    ┌──────────────┐
    │ Should Query?│
    └──────┬───────┘
           │
     ┌─────┴─────┐
     │           │
     ▼           ▼
  Query       Use Cache
  Memory      or Skip
  Service
```

### Optimization Strategies

| Strategy | Default | Description |
|----------|---------|-------------|
| **Context Caching** | 30s TTL | Cached per session/user, reused for subsequent messages |
| **Rate Limiting** | 5s minimum | Prevents rapid-fire queries to same user |
| **Selective Querying** | Enabled | Only queries when message content warrants it |
| **Background Prefetch** | On-demand | Prefetch user context when they join |
| **Timeout Fallback** | 500ms | Falls back to cache on timeout |

### When Memory IS Queried

- Explicit memory references ("remember when...", "last time...")
- User sharing personal info ("I'm a...", "I like...")
- Questions that might need context
- Messages containing memory keywords (again, before, favorite, etc.)
- Longer messages (>50 chars) that might contain relevant context

### When Memory is NOT Queried

- Cache is valid and message doesn't require fresh context
- Rate limited (query within last 5 seconds)
- Short messages (<20 chars) like "hi", "lol", "gg"
- Simple messages without memory indicators

### Configuration Options (MemoryHandler)

```typescript
new MemoryHandler(redis, 500, {
  cacheTTLMs: 30000,        // How long cache is valid
  minQueryIntervalMs: 5000, // Minimum time between queries
  maxCacheSize: 100,        // Max cached contexts
});
```

### Typical Latency Impact

| Scenario | Added Latency |
|----------|---------------|
| Cache hit | ~0ms |
| Cache miss, quick response | 50-200ms |
| Cache miss, full search | 200-400ms |
| Timeout (falls back to cache) | 500ms max |
| Skipped (simple message) | ~0ms |

## Integration with Orchestrator

The orchestrator integrates via `MemoryHandler`:

```typescript
// In ConversationManager
const memoryContext = await memoryHandler.queryContext(
  sessionId,
  userMessage,
  { userId, platform }
);

const messages = llmHandler.prepareMessages(
  conversation,
  contextWindowSize,
  memoryHandler.formatContextForPrompt(memoryContext)
);

// Prefetch when user joins (non-blocking)
memoryHandler.prefetchUserContext(sessionId, userId, username);
```

Memory context is injected as a system message before conversation history:

```
[Memory Context]
User: CoolGamer42 (returning viewer, 87 interactions)
Relationship: Regular chatter, FromSoft fan

Relevant memories:
- Yesterday: User mentioned getting a new cat named "Pixel"
- Last week: Helped troubleshoot streaming issue

Personality notes:
- Gets salty at losses but finds humor in it
- Loves FromSoft games
[/Memory Context]
```

## Health Monitoring

```bash
# Check health via Redis
redis-cli SUBSCRIBE chip.health.memory.heartbeat
```

Health response includes:
- Service status (starting, ready, stopping)
- Redis connection status
- PostgreSQL connection status
- Embedding service status
- Memory counts by type
- Cache statistics

## License

MIT
