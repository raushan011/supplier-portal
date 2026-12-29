import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../src/app';
import { createContext, type Ctx } from '../src/context';
import { DEMO_PASSWORD, seed } from '../src/seedData';
import type { CostField } from '../src/types';

export type Who = 'buyer' | 'manager' | 'aoki' | 'baltic' | 'chola' | 'delta';

/** A real replica set, because transactions fail on a standalone server. Set TEST_MONGO_URL to use your own. */
export async function startApi() {
  const replSet = process.env.TEST_MONGO_URL ? null : await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  const filesDir = mkdtempSync(path.join(tmpdir(), 'portal-'));
  const ctx: Ctx = await createContext({
    port: 0, mongoUrl: process.env.TEST_MONGO_URL ?? replSet!.getUri(), dbName: `test_${process.pid}_${Date.now()}`,
    jwtSecret: 'test-secret', docServiceUrl: 'http://doc.test', filesDir, modelsDir: path.join(__dirname, '../../models'),
    simClock: true, deadlinePollMs: 0, extractionPollMs: 0,
  });
  await seed(ctx.db);
  const app = createApp(ctx);
  const tokens = {} as Record<Who, string>;
  for (const who of ['buyer', 'manager', 'aoki', 'baltic', 'chola', 'delta'] as const)
    tokens[who] = (await request(app).post('/api/login').send({ email: `${who}@demo.test`, password: DEMO_PASSWORD })).body.token;

  const call = (method: 'get' | 'post' | 'put') => (who: Who, url: string, body?: object) => {
    const req = request(app)[method](`/api${url}`).set('Authorization', `Bearer ${tokens[who]}`);
    return body ? req.send(body) : req;
  };
  const get = call('get'), post = call('post'), put = call('put');
  const upload = (who: Who, rfqId: string, extra: Record<string, string> = {}) => {
    const req = post(who, `/rfqs/${rfqId}/quotes`).field('leadTimeDays', '30').attach('file', Buffer.from(`PK-${who}`), `${who}.xlsx`);
    for (const [key, value] of Object.entries(extra)) void req.field(key, value);
    return req;
  };
  const draftRfq = async (bidList = ['sup-aoki', 'sup-baltic']) =>
    (await post('buyer', '/rfqs', { title: 'Body', partId: 'part-body', quantity: 1000, currency: 'EUR', bidList }).expect(201)).body._id as string;
  const sentRfq = async (bidList?: string[]) => {
    const id = await draftRfq(bidList);
    await post('buyer', `/rfqs/${id}/submit`).expect(200);
    await post('manager', `/rfqs/${id}/decision`, { approve: true }).expect(200);
    await post('buyer', `/rfqs/${id}/send`).expect(200);
    return id;
  };
  const stop = async () => { await ctx.db.drop(); await ctx.db.close(); await replSet?.stop(); };
  return { ctx, app, tokens, get, post, put, upload, draftRfq, sentRfq, stop };
}
export type Api = Awaited<ReturnType<typeof startApi>>;

/** What the Python service would answer. Override single values, or pass null for a missing one. */
export function docReply(values: Partial<Record<CostField, number | null>> = {}, currency = 'EUR') {
  const all = { material: 50, process: 20, overhead: 10, tooling: 5, logistics: 5, margin: 10, total: 100, ...values };
  return {
    currency: { value: currency, confidence: 1, header: 'Currency', cell: 'B4', flags: currency === 'EUR' ? [] : [{ code: 'CURRENCY_MISMATCH', message: 'x' }] },
    lines: [{
      partNumber: 'BDY-1001',
      fields: Object.fromEntries(Object.entries(all).map(([name, value]) => [name, {
        value, confidence: value === null ? 0 : 1, header: name, cell: 'B8', flags: value === null ? [{ code: 'MISSING', message: 'x' }] : [],
      }])),
    }],
  };
}
export const mockDocService = (status: number, body: unknown) =>
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));
