import { MemoryService } from './services/MemoryService';
import { logger } from './utils/logger';
import { config } from './config';

/**
 * chip-memory-service - Semantic memory service for CHIP AI VTuber
 *
 * Provides persistent memory storage with:
 * - Hybrid storage (Redis hot cache + PostgreSQL/pgvector)
 * - Local embedding generation (sentence-transformers)
 * - Semantic search for relevant memories
 * - Memory types: stream_event, user_relationship, personality_lore, episodic
 * - Memory lifecycle management with decay and protection
 */

const service = new MemoryService();

// Graceful shutdown handling
async function shutdown(signal: string): Promise<void> {
  logger.info(`Received ${signal}, shutting down...`);

  try {
    await service.stop();
    logger.info('Shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown', { error });
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Unhandled rejection handling
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { reason, promise });
});

// Start the service
async function main(): Promise<void> {
  logger.info('Starting chip-memory-service', {
    version: config.service.version,
    environment: config.environment,
    logLevel: config.logLevel,
  });

  try {
    await service.start();

    logger.info('chip-memory-service is running', {
      serviceId: config.service.id,
      redis: `${config.redis.host}:${config.redis.port}`,
      postgres: `${config.postgres.host}:${config.postgres.port}/${config.postgres.database}`,
      embeddingModel: config.embedding.model,
    });
  } catch (error) {
    logger.error('Failed to start service', { error });
    process.exit(1);
  }
}

main();
