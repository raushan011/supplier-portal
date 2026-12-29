import { createHash } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import type { Clock } from './clock';
import type { Database } from './db';
import type { Actor, AuditEntry } from './types';

const GENESIS = '0'.repeat(64);

/** Stable JSON: sorted keys, dates as ISO strings, undefined dropped. */
function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}
const hashOf = ({ hash: _ignored, ...entry }: AuditEntry | (Omit<AuditEntry, 'hash'> & { hash?: string })) =>
  createHash('sha256').update(canonical(entry)).digest('hex');

type Event = Pick<AuditEntry, 'action' | 'entity' | 'entityId' | 'from' | 'to' | 'data'>;

/**
 * Append-only: this class has no update or delete. Each entry holds the hash of the one before it, and the
 * head document is locked by the transaction, so entries are strictly ordered and commit with the change they describe.
 */
export class Audit {
  constructor(private readonly db: Database, private readonly clock: Clock) {}

  async append(session: ClientSession, actor: Actor, event: Event) {
    const meta = this.db.collection('meta');
    const head = await meta.findOneAndUpdate(
      { _id: 'auditHead' }, { $inc: { seq: 1 } }, { session, upsert: true, returnDocument: 'after' },
    );
    const entry: Omit<AuditEntry, 'hash'> = {
      _id: Number(head!.seq), at: this.clock.now(), recordedAt: new Date(),
      actorId: actor.id, actorName: actor.name, actorRole: actor.role, ...event,
      prevHash: String(head!.hash ?? GENESIS),
    };
    const hash = hashOf(entry);
    await this.db.collection('audit').insertOne({ ...entry, hash }, { session });
    await meta.updateOne({ _id: 'auditHead' }, { $set: { hash } }, { session });
  }

  list(filter: { entityId?: string }, before = Number.MAX_SAFE_INTEGER, limit = 100) {
    return this.db.collection('audit')
      .find({ ...(filter.entityId && { entityId: filter.entityId }), _id: { $lt: before } })
      .sort({ _id: -1 }).limit(limit).toArray();
  }

  /** Walks the chain. Finds edited, removed, re-ordered and truncated entries. */
  async verify(): Promise<{ ok: boolean; entries: number; brokenAt?: number }> {
    let prevHash = GENESIS;
    let seq = 0;
    for await (const entry of this.db.collection('audit').find().sort({ _id: 1 })) {
      seq += 1;
      if (entry._id !== seq || entry.prevHash !== prevHash || hashOf(entry) !== entry.hash)
        return { ok: false, entries: seq, brokenAt: seq };
      prevHash = entry.hash;
    }
    const head = await this.db.collection('meta').findOne({ _id: 'auditHead' });
    const complete = Number(head?.seq ?? 0) === seq && String(head?.hash ?? GENESIS) === prevHash;
    return complete ? { ok: true, entries: seq } : { ok: false, entries: seq, brokenAt: seq + 1 };
  }
}
