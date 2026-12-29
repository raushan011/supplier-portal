import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyToken } from './auth';
import { canSee } from './scope';
import type { Actor } from './types';

/** Says that something changed, never what it changed to. Clients refetch through the scoped API. */
export interface LiveEvent { type: 'rfq' | 'quote' | 'comment' | 'clock' | 'supplier'; rfqId?: string; supplierId?: string }

export class EventHub {
  private readonly clients = new Map<WebSocket, Actor>();

  /** Events without a supplierId go to staff only, unless marked as public (the clock). */
  publish(event: LiveEvent) {
    for (const [socket, actor] of this.clients) if (EventHub.maySee(actor, event)) socket.send(JSON.stringify(event));
  }

  static maySee(actor: Actor, event: LiveEvent) {
    if (event.type === 'clock') return true;
    return event.supplierId ? canSee(actor, event.supplierId) : actor.role !== 'supplier';
  }

  attach(server: Server, jwtSecret: string) {
    const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
    wss.on('connection', (socket) => {
      // The token comes in the first message rather than the URL, which would end up in proxy logs.
      const timer = setTimeout(() => socket.close(4401, 'No token'), 5000);
      socket.once('message', (raw) => {
        clearTimeout(timer);
        try {
          this.clients.set(socket, verifyToken(raw.toString(), jwtSecret));
          socket.send(JSON.stringify({ type: 'ready' }));
        } catch { socket.close(4401, 'Invalid token'); }
      });
      socket.on('close', () => { clearTimeout(timer); this.clients.delete(socket); });
      socket.on('error', () => socket.terminate());
    });
    return wss;
  }
}
