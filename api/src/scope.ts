import type { ClientSession, Filter, OptionalUnlessRequiredId, Sort, UpdateFilter } from 'mongodb';
import type { Database } from './db';
import { notFound } from './errors';
import type { Actor, OwnedCollections } from './types';

/** The one rule for "may this actor see data belonging to this supplier?". Queries, files and WebSocket use it. */
export const canSee = (actor: Actor, supplierId: string) =>
  actor.role !== 'supplier' || actor.supplierId === supplierId;

/**
 * The only path to supplier-owned collections. For a supplier, the supplierId from the signed token is
 * AND-ed into every filter and forced onto every insert, so a tampered id in a URL or body matches nothing.
 * Foreign records come back as 404, never 403, so their existence is not revealed.
 */
export class Scope {
  constructor(private readonly db: Database, readonly actor: Actor, private readonly session?: ClientSession) {}

  in(session: ClientSession) { return new Scope(this.db, this.actor, session); }

  /** Resolves which supplier a request is about. Suppliers may only ever mean themselves. */
  supplierId(requested?: string): string {
    if (this.actor.role === 'supplier') {
      if (requested && requested !== this.actor.supplierId) throw notFound();
      return this.actor.supplierId;
    }
    if (!requested) throw notFound('Supplier');
    return requested;
  }

  find<K extends keyof OwnedCollections>(name: K, filter: Filter<OwnedCollections[K]>, sort: Sort = { _id: 1 }) {
    return this.db.ownedUnscoped(name).find(this.restrict(filter), { session: this.session }).sort(sort)
      .toArray() as Promise<OwnedCollections[K][]>;
  }

  async get<K extends keyof OwnedCollections>(name: K, filter: Filter<OwnedCollections[K]>, sort?: Sort) {
    const doc = await this.db.ownedUnscoped(name).findOne(this.restrict(filter), { session: this.session, sort });
    if (!doc) throw notFound();
    return doc as OwnedCollections[K];
  }

  async insert<K extends keyof OwnedCollections>(name: K, doc: OwnedCollections[K]) {
    const owned = { ...doc, supplierId: this.supplierId(doc.supplierId) };
    await this.db.ownedUnscoped(name)
      .insertOne(owned as OptionalUnlessRequiredId<OwnedCollections[K]>, { session: this.session });
    return owned;
  }

  async update<K extends keyof OwnedCollections>(
    name: K, filter: Filter<OwnedCollections[K]>, update: UpdateFilter<OwnedCollections[K]>,
  ) {
    const doc = await this.db.ownedUnscoped(name)
      .findOneAndUpdate(this.restrict(filter), update, { session: this.session, returnDocument: 'after' });
    if (!doc) throw notFound();
    return doc as OwnedCollections[K];
  }

  private restrict<K extends keyof OwnedCollections>(filter: Filter<OwnedCollections[K]>): Filter<OwnedCollections[K]> {
    if (this.actor.role !== 'supplier') return filter;
    return { $and: [filter, { supplierId: this.actor.supplierId }] } as Filter<OwnedCollections[K]>;
  }
}
