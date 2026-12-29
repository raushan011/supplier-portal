import type { Database } from './db';

/** All business time comes from here. The offset lives in Mongo, so it survives a restart. */
export class Clock {
  private offsetMs = 0;
  constructor(private readonly db: Database) {}

  now() { return new Date(Date.now() + this.offsetMs); }

  async load() {
    this.offsetMs = Number((await this.db.collection('meta').findOne({ _id: 'clock' }))?.offsetMs ?? 0);
  }

  /** Forward only: moving back could reopen a deadline that has already closed. */
  async advance(ms: number) {
    if (!(ms > 0)) throw new Error('The clock can only move forward');
    const doc = await this.db.collection('meta')
      .findOneAndUpdate({ _id: 'clock' }, { $inc: { offsetMs: ms } }, { upsert: true, returnDocument: 'after' });
    this.offsetMs = Number(doc!.offsetMs);
    return this.now();
  }
}
