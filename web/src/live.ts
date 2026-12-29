import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { session } from './api';

/** Events carry no data, only "this changed". The fresh data comes through the normal, supplier-scoped API. */
const AFFECTED: Record<string, string[]> = {
  rfq: ['rfqs', 'rfq', 'notifications', 'suppliers', 'audit'], quote: ['quotes', 'rfqs', 'rfq', 'audit'],
  comment: ['comments'], supplier: ['suppliers', 'audit'],
};

export function useLiveUpdates(token: string | undefined) {
  const client = useQueryClient();
  useEffect(() => {
    if (!token) return;
    let socket: WebSocket;
    let timer: number;
    let attempts = 0;
    let stopped = false;
    const connect = () => {
      socket = new WebSocket(`${location.origin.replace('http', 'ws')}/ws`);
      socket.onopen = () => socket.send(token);
      socket.onmessage = ({ data }) => {
        const { type } = JSON.parse(String(data)) as { type: string };
        if (type === 'ready') attempts = 0;
        // After a (re)connect, or when the clock moves, anything may have changed.
        if (type === 'ready' || type === 'clock') void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'part' });
        else for (const key of AFFECTED[type] ?? []) void client.invalidateQueries({ queryKey: [key] });
      };
      socket.onclose = () => {
        if (stopped || session.get()?.token !== token) return;
        attempts += 1;
        timer = window.setTimeout(connect, Math.min(1000 * 2 ** attempts, 15_000));
      };
    };
    connect();
    return () => { stopped = true; clearTimeout(timer); socket.close(); };
  }, [token, client]);
}
