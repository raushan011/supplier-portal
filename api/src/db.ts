import { ClientSession, Collection, Db, MongoClient, ObjectId } from 'mongodb';
import type { Award, AuditEntry, ExtractionJob, OwnedCollections, Part, Rfq, Supplier, User } from './types';

export const newId = () => new ObjectId().toHexString();

interface Collections {
  users: User; suppliers: Supplier; parts: Part; rfqs: Rfq; awards: Award; jobs: ExtractionJob; audit: AuditEntry;
  /** Small singletons: clock offset, audit chain head, RFQ counter. */
  meta: { _id: string; offsetMs?: number; seq?: number; hash?: string; n?: number };
}

export class Database {
  private constructor(readonly client: MongoClient, private readonly db: Db) {}

  static async connect(url: string, name: string) {
    const client = await MongoClient.connect(url, { ignoreUndefined: true });
    const database = new Database(client, client.db(name));
    await database.createIndexes();
    return database;
  }

  collection<K extends keyof Collections>(name: K): Collection<Collections[K]> {
    return this.db.collection<Collections[K]>(name);
  }

  /** Raw access to supplier-owned data. Only scope.ts may call this; a test enforces it. */
  ownedUnscoped<K extends keyof OwnedCollections>(name: K): Collection<OwnedCollections[K]> {
    return this.db.collection<OwnedCollections[K]>(name);
  }

  /** Runs `work` in one transaction. The driver re-runs it on a write conflict, so keep it free of side effects. */
  async tx<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) =>
      session.withTransaction(() => work(session), { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }),
    );
  }

  async ping() { await this.db.command({ ping: 1 }); }
  async drop() { await this.db.dropDatabase(); await this.createIndexes(); }
  close() { return this.client.close(); }

  private async createIndexes() {
    // Creating them up front also means no collection is first created inside a transaction.
    await this.db.createCollection('meta').catch(() => undefined); // already there
    await Promise.all([
      this.collection('users').createIndex({ email: 1 }, { unique: true }),
      this.collection('suppliers').createIndex({ state: 1, name: 1 }),
      this.collection('parts').createIndex({ partNumber: 1 }, { unique: true }),
      this.collection('rfqs').createIndex({ createdAt: -1 }),
      this.collection('rfqs').createIndex({ status: 1, deadline: 1 }),
      this.collection('awards').createIndex({ rfqId: 1, recommendedAt: -1 }),
      this.collection('jobs').createIndex({ status: 1, runAfter: 1 }),
      this.collection('audit').createIndex({ entity: 1, entityId: 1, _id: 1 }),
      this.ownedUnscoped('invitations').createIndex({ rfqId: 1, supplierId: 1 }, { unique: true }),
      this.ownedUnscoped('invitations').createIndex({ supplierId: 1, invitedAt: -1 }),
      this.ownedUnscoped('quotes').createIndex({ rfqId: 1, supplierId: 1, version: -1 }, { unique: true }),
      this.ownedUnscoped('files').createIndex({ supplierId: 1, rfqId: 1 }),
      this.ownedUnscoped('comments').createIndex({ rfqId: 1, supplierId: 1, createdAt: 1 }),
      this.ownedUnscoped('notifications').createIndex({ supplierId: 1, createdAt: -1 }),
    ]);
  }
}
