import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Store } from '../db/store';
import type { SubmissionEvent } from '../types';
import type { EventBus } from './eventBus';

const WS_PATH = /^\/ws\/submissions\/([0-9a-fA-F-]{36})$/;

/**
 * Attaches `/ws/submissions/:id` to the HTTP server. Clients receive a snapshot of the
 * current state on connect, then every live transition published on Redis Pub/Sub.
 */
export class WsHub {
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly sockets = new Map<string, Set<WebSocket>>();
  private unsubscribe: (() => Promise<void>) | null = null;
  onConnectionsChanged?: (count: number) => void;

  constructor(
    private readonly server: Server,
    private readonly bus: EventBus,
    private readonly store: Store,
  ) {}

  async start(): Promise<void> {
    this.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const match = WS_PATH.exec(url.pathname);
      if (!match) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        void this.onConnection(ws, match[1]);
      });
    });
    this.unsubscribe = await this.bus.subscribe((id, event) => this.dispatch(id, event));
  }

  connectionCount(): number {
    let n = 0;
    for (const set of this.sockets.values()) n += set.size;
    return n;
  }

  private async onConnection(ws: WebSocket, id: string): Promise<void> {
    let set = this.sockets.get(id);
    if (!set) {
      set = new Set();
      this.sockets.set(id, set);
    }
    set.add(ws);
    this.onConnectionsChanged?.(this.connectionCount());
    ws.on('close', () => {
      const s = this.sockets.get(id);
      s?.delete(ws);
      if (s && s.size === 0) this.sockets.delete(id);
      this.onConnectionsChanged?.(this.connectionCount());
    });
    ws.on('error', () => ws.terminate());

    try {
      const sub = await this.store.getSubmission(id);
      if (!sub) {
        ws.close(4404, 'submission not found');
        return;
      }
      const snapshot: SubmissionEvent = {
        submissionId: id,
        status: sub.status,
        verdict: sub.verdict,
        passedTests: sub.passedTests,
        totalTests: sub.totalTests,
        runtimeMs: sub.runtimeMs,
        timestamp: new Date().toISOString(),
      };
      this.send(ws, snapshot);
      if (snapshot.status === 'COMPLETED') ws.close(1000, 'completed');
    } catch {
      ws.close(1011, 'internal error');
    }
  }

  private send(ws: WebSocket, event: SubmissionEvent): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
  }

  private dispatch(id: string, event: SubmissionEvent): void {
    const set = this.sockets.get(id);
    if (!set) return;
    for (const ws of set) {
      this.send(ws, event);
      if (event.status === 'COMPLETED') ws.close(1000, 'completed');
    }
  }

  async close(): Promise<void> {
    await this.unsubscribe?.();
    for (const set of this.sockets.values()) for (const ws of set) ws.terminate();
    this.sockets.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }
}
