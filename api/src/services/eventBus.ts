import type { Redis } from 'ioredis';
import { EVENT_CHANNEL_PREFIX } from '../types';
import type { SubmissionEvent } from '../types';

export type EventHandler = (submissionId: string, event: SubmissionEvent) => void;

/** Pub/Sub boundary between the worker (publisher) and the WebSocket hub (subscriber). */
export interface EventBus {
  publish(submissionId: string, event: SubmissionEvent): Promise<void>;
  subscribe(handler: EventHandler): Promise<() => Promise<void>>;
}

export class RedisEventBus implements EventBus {
  constructor(
    private readonly publisher: Redis,
    private readonly subscriberFactory: () => Redis,
  ) {}

  async publish(submissionId: string, event: SubmissionEvent): Promise<void> {
    await this.publisher.publish(EVENT_CHANNEL_PREFIX + submissionId, JSON.stringify(event));
  }

  async subscribe(handler: EventHandler): Promise<() => Promise<void>> {
    const sub = this.subscriberFactory();
    await sub.psubscribe(EVENT_CHANNEL_PREFIX + '*');
    sub.on('pmessage', (_pattern: string, channel: string, message: string) => {
      try {
        handler(channel.slice(EVENT_CHANNEL_PREFIX.length), JSON.parse(message) as SubmissionEvent);
      } catch (err) {
        console.error('[eventbus] bad message', err);
      }
    });
    return async () => {
      await sub.punsubscribe();
      sub.disconnect();
    };
  }
}

export class InMemoryEventBus implements EventBus {
  private handlers = new Set<EventHandler>();

  async publish(submissionId: string, event: SubmissionEvent): Promise<void> {
    for (const h of this.handlers) h(submissionId, event);
  }

  async subscribe(handler: EventHandler): Promise<() => Promise<void>> {
    this.handlers.add(handler);
    return async () => {
      this.handlers.delete(handler);
    };
  }
}
