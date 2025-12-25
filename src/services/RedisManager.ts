import { EventEmitter } from 'events';
import Redis from 'ioredis';
import { config } from '../config';
import { logger } from '../utils/logger';

/**
 * RedisManager - Pub/sub communication for memory service
 *
 * Handles:
 * - Subscribing to memory request channels
 * - Publishing memory responses
 * - Health heartbeat publishing
 * - Pattern-based message routing
 */
export class RedisManager extends EventEmitter {
  private publisher: Redis;
  private subscriber: Redis;

  constructor() {
    super();

    const redisOptions = {
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db,
      retryStrategy: (times: number) => {
        const delay = Math.min(
          times * config.redis.retryStrategy.retryDelayBase,
          config.redis.retryStrategy.maxRetryTime,
        );
        logger.warn('Redis retry', { attempt: times, delay });
        return delay;
      },
    };

    this.publisher = new Redis(redisOptions);
    this.subscriber = new Redis(redisOptions);

    this.setupEventHandlers();
  }

  private setupEventHandlers(): void {
    this.publisher.on('connect', () => {
      logger.info('Redis publisher connected');
    });

    this.publisher.on('error', (err) => {
      logger.error('Redis publisher error', { error: err });
      this.emit('error', err);
    });

    this.subscriber.on('connect', () => {
      logger.info('Redis subscriber connected');
      this.emit('connected');
    });

    this.subscriber.on('error', (err) => {
      logger.error('Redis subscriber error', { error: err });
      this.emit('error', err);
    });

    this.subscriber.on('pmessage', (_pattern: string, channel: string, message: string) => {
      this.handleMessage(channel, message);
    });
  }

  /**
   * Subscribe to memory request patterns
   */
  async subscribe(patterns: string[]): Promise<void> {
    for (const pattern of patterns) {
      await this.subscriber.psubscribe(pattern);
      logger.info('Subscribed to pattern', { pattern });
    }
  }

  /**
   * Publish a message to a channel
   */
  async publish(channel: string, message: unknown): Promise<void> {
    const data = typeof message === 'string' ? message : JSON.stringify(message);
    await this.publisher.publish(channel, data);
    logger.debug('Published message', { channel, messageLength: data.length });
  }

  /**
   * Handle incoming messages
   */
  private handleMessage(channel: string, message: string): void {
    try {
      const data = JSON.parse(message);

      // Extract action from channel: chip.memory.<action>.<sessionId>
      const parts = channel.split('.');
      if (parts.length >= 3) {
        const action = parts[2];
        const sessionId = parts[3] || 'unknown';

        logger.debug('Received message', { channel, action, sessionId });

        // Emit based on action
        this.emit(`memory:${action}`, sessionId, data);
      }
    } catch (error) {
      logger.error('Failed to parse message', { error, channel });
    }
  }

  /**
   * Publish health status
   */
  async publishHealth(status: Record<string, unknown>): Promise<void> {
    await this.publish(config.channels.health, {
      service: config.service.name,
      serviceId: config.service.id,
      timestamp: new Date().toISOString(),
      ...status,
    });
  }

  /**
   * Publish service announcement
   */
  async publishAnnouncement(status: 'starting' | 'ready' | 'stopping'): Promise<void> {
    await this.publish(config.channels.announce, {
      service: config.service.name,
      serviceId: config.service.id,
      version: config.service.version,
      status,
      capabilities: {
        store: true,
        query: true,
        update: true,
        delete: true,
        bulkImport: true,
        embeddings: true,
        semanticSearch: true,
        hotCache: true,
        vectorStore: true,
      },
      channels: {
        requests: `${config.channels.requestPrefix}.*.*`,
        responses: `${config.channels.responsePrefix}.*`,
      },
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Check connection health
   */
  async isHealthy(): Promise<boolean> {
    try {
      await this.publisher.ping();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Close connections
   */
  async close(): Promise<void> {
    await this.subscriber.quit();
    await this.publisher.quit();
    logger.info('Redis connections closed');
  }
}
