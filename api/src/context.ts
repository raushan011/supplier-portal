import type { ClientSession } from 'mongodb';
import { Audit } from './audit';
import { Clock } from './clock';
import type { Config } from './config';
import { Database } from './db';
import { EventHub } from './events';
import { FileStore } from './fileStore';
import { Scope } from './scope';
import type { Actor } from './types';

/** Everything a service needs, built once at start-up and passed in. */
export interface Ctx {
  config: Config; db: Database; clock: Clock; audit: Audit; files: FileStore; events: EventHub;
  scope(actor: Actor, session?: ClientSession): Scope;
}

export async function createContext(config: Config): Promise<Ctx> {
  const db = await Database.connect(config.mongoUrl, config.dbName);
  const clock = new Clock(db);
  await clock.load();
  return {
    config, db, clock, audit: new Audit(db, clock), files: new FileStore(config.filesDir), events: new EventHub(),
    scope: (actor, session) => new Scope(db, actor, session),
  };
}
