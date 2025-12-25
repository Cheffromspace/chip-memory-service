import dotenv from 'dotenv';

dotenv.config();

export interface MemoryServiceConfig {
  service: {
    id: string;
    name: string;
    version: string;
  };

  redis: {
    host: string;
    port: number;
    password?: string;
    db: number;
    keyPrefix: string;
    retryStrategy: {
      maxRetryTime: number;
      retryDelayBase: number;
    };
  };

  postgres: {
    host: string;
    port: number;
    database: string;
    user: string;
    password?: string;
    maxConnections: number;
    ssl: boolean;
  };

  embedding: {
    model: string;
    dimension: number;
    cacheSize: number;
    batchSize: number;
  };

  memory: {
    maxRetrievalCount: number;
    defaultImportance: number;
    decayIntervalMs: number;
    hotCacheMaxSize: number;
    hotCacheTTLSeconds: number;
    contextWindowTokens: number;
  };

  health: {
    intervalMs: number;
  };

  channels: {
    requestPrefix: string;
    responsePrefix: string;
    health: string;
    announce: string;
  };

  logLevel: 'debug' | 'info' | 'warn' | 'error';
  environment: 'development' | 'staging' | 'production';
}

export const config: MemoryServiceConfig = {
  service: {
    id: process.env.MEMORY_SERVICE_ID || `memory-${Date.now()}`,
    name: 'chip-memory-service',
    version: '1.0.0',
  },

  redis: {
    host: process.env.MEMORY_REDIS_HOST || 'localhost',
    port: parseInt(process.env.MEMORY_REDIS_PORT || '6379', 10),
    password: process.env.MEMORY_REDIS_PASSWORD,
    db: parseInt(process.env.MEMORY_REDIS_DB || '0', 10),
    keyPrefix: 'chip:memory:',
    retryStrategy: {
      maxRetryTime: 60000,
      retryDelayBase: 100,
    },
  },

  postgres: {
    host: process.env.MEMORY_POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.MEMORY_POSTGRES_PORT || '5432', 10),
    database: process.env.MEMORY_POSTGRES_DB || 'chip_memory',
    user: process.env.MEMORY_POSTGRES_USER || 'chip',
    password: process.env.MEMORY_POSTGRES_PASSWORD,
    maxConnections: parseInt(process.env.MEMORY_POSTGRES_MAX_CONNECTIONS || '10', 10),
    ssl: process.env.MEMORY_POSTGRES_SSL === 'true',
  },

  embedding: {
    model: process.env.MEMORY_EMBEDDING_MODEL || 'Xenova/all-MiniLM-L6-v2',
    dimension: 384,
    cacheSize: parseInt(process.env.MEMORY_EMBEDDING_CACHE_SIZE || '1000', 10),
    batchSize: parseInt(process.env.MEMORY_EMBEDDING_BATCH_SIZE || '32', 10),
  },

  memory: {
    maxRetrievalCount: parseInt(process.env.MEMORY_MAX_RETRIEVAL_COUNT || '10', 10),
    defaultImportance: parseFloat(process.env.MEMORY_DEFAULT_IMPORTANCE || '0.5'),
    decayIntervalMs: parseInt(process.env.MEMORY_DECAY_INTERVAL_MS || '3600000', 10),
    hotCacheMaxSize: parseInt(process.env.MEMORY_HOT_CACHE_MAX_SIZE || '10000', 10),
    hotCacheTTLSeconds: parseInt(process.env.MEMORY_HOT_CACHE_TTL_SECONDS || '86400', 10),
    contextWindowTokens: parseInt(process.env.MEMORY_CONTEXT_WINDOW_TOKENS || '2000', 10),
  },

  health: {
    intervalMs: parseInt(process.env.MEMORY_HEALTH_INTERVAL_MS || '5000', 10),
  },

  channels: {
    requestPrefix: 'chip.memory',
    responsePrefix: 'chip.memory.response',
    health: 'chip.services.health',
    announce: 'chip.services.announce',
  },

  logLevel: (process.env.MEMORY_LOG_LEVEL || 'info') as 'debug' | 'info' | 'warn' | 'error',
  environment: (process.env.NODE_ENV || 'development') as
    | 'development'
    | 'staging'
    | 'production',
};
