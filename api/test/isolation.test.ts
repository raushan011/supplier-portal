import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { WebSocket } from 'ws';
import { startApi, type Api } from './helpers';

const pin = { meshId: 'BodyHood', position: [0, 1, 0], normal: [0, 1, 0], modelRevision: 'A' };

/** Aoki is the attacker, Baltic the victim. Both are invited to `shared`; only Baltic is invited to `private`. */
describe('supplier isolation', () => {
  let api: Api, shared: string, hidden: string, balticQuote: string, balticFile: string;
  beforeAll(async () => {
    api = await startApi();
    shared = await api.sentRfq();
    hidden = await api.sentRfq(['sup-baltic']);
    ({ _id: balticQuote, fileId: balticFile } = (await api.upload('baltic', shared).expect(202)).body);
    await api.post('baltic', `/rfqs/${shared}/comments`, { text: 'BALTIC-SECRET', pin }).expect(201);
  });
  afterAll(() => api.stop());

  test('RFQs: only its own invitations, and nothing about the other bidders', async () => {
    const list = (await api.get('aoki', '/rfqs').expect(200)).body;
    expect(list.map((r: { _id: string }) => r._id)).toEqual([shared]);
    await api.get('aoki', `/rfqs/${hidden}`).expect(404);
    const text = JSON.stringify((await api.get('aoki', `/rfqs/${shared}`).expect(200)).body);
    expect(text).not.toMatch(/bidList|sup-baltic|responded|createdBy/);
  });
  test('quotes: another supplier\'s id in the path or query finds nothing', async () => {
    await api.get('aoki', `/quotes/${balticQuote}`).expect(404);
    await api.get('aoki', `/rfqs/${hidden}/quotes`).expect(404);
    await api.get('aoki', `/rfqs/${shared}/quotes?supplierId=sup-baltic`).expect(404);
    expect((await api.get('aoki', `/rfqs/${shared}/quotes`).expect(200)).body).toEqual([]);
    await api.get('baltic', `/quotes/${balticQuote}`).expect(200);
  });
  test('quotes: a supplierId in the upload body is ignored', async () => {
    await api.upload('aoki', shared, { supplierId: 'sup-baltic' }).expect(202);
    const all = (await api.get('buyer', `/rfqs/${shared}/quotes`)).body as { supplierId: string }[];
    expect(all.filter((q) => q.supplierId === 'sup-baltic')).toHaveLength(1);
    expect(all.filter((q) => q.supplierId === 'sup-aoki')).toHaveLength(1);
    await api.upload('aoki', hidden).expect(404);
  });
  test('query operators cannot be injected', async () => {
    const own = (await api.get('aoki', `/rfqs/${shared}/quotes`)).body;
    expect((await api.get('aoki', `/rfqs/${shared}/quotes?supplierId[$ne]=x`)).body).toEqual(own);
    await api.get('aoki', `/rfqs/${shared}/quotes?supplierId=sup-aoki&supplierId=sup-baltic`).expect(400);
    await request(api.app).post('/api/login').send({ email: { $ne: '' }, password: { $ne: '' } }).expect(400);
  });
  test('files: neither the id nor a forged path gives access', async () => {
    await api.get('aoki', `/files/${balticFile}`).expect(404);
    await api.get('baltic', `/files/${balticFile}`).expect(200);
    // Even if a record of Aoki's pointed at Baltic's file, the path check refuses it.
    const { fileId } = (await api.get('aoki', `/rfqs/${shared}/quotes`)).body[0];
    const files = api.ctx.db.ownedUnscoped('files');
    const original = (await files.findOne({ _id: fileId }))!.path;
    for (const forged of [`sup-baltic/${balticFile}.xlsx`, `sup-aoki/../sup-baltic/${balticFile}.xlsx`, '../../../etc/passwd']) {
      await files.updateOne({ _id: fileId }, { $set: { path: forged } });
      await api.get('aoki', `/files/${fileId}`).expect(404);
    }
    await files.updateOne({ _id: fileId }, { $set: { path: original } });
  });
  test('comments and pins: reading and writing stay in the own thread', async () => {
    expect((await api.get('aoki', `/rfqs/${shared}/comments`).expect(200)).body).toEqual([]);
    await api.get('aoki', `/rfqs/${shared}/comments?supplierId=sup-baltic`).expect(404);
    await api.post('aoki', `/rfqs/${shared}/comments`, { text: 'x', supplierId: 'sup-baltic' }).expect(404);
    await api.get('aoki', `/rfqs/${hidden}/comments`).expect(404);
    const own = await api.post('aoki', `/rfqs/${shared}/comments`, { text: 'mine' }).expect(201);
    expect(own.body.supplierId).toBe('sup-aoki');
  });
  test('comments: the buyer sees each thread separately and must say which', async () => {
    const texts = async (s: string) => (await api.get('buyer', `/rfqs/${shared}/comments?supplierId=${s}`)).body.map((c: { text: string }) => c.text);
    expect(await texts('sup-baltic')).toEqual(['BALTIC-SECRET']);
    expect(await texts('sup-aoki')).toEqual(['mine']);
    await api.get('buyer', `/rfqs/${shared}/comments`).expect(404);
  });
  test('notifications are its own', async () => {
    const list = (await api.get('aoki', '/notifications')).body as { supplierId: string }[];
    expect(new Set(list.map((n) => n.supplierId))).toEqual(new Set(['sup-aoki']));
  });
  test('parts and 3D models need an invitation', async () => {
    await api.get('aoki', '/parts/part-body/model').expect(200);
    await api.get('chola', '/parts/part-body').expect(404);
    await api.get('chola', '/parts/part-body/model').expect(404);
  });
  test('staff endpoints are closed to suppliers', async () => {
    for (const url of ['/suppliers', '/parts', '/audit', '/audit/verify']) await api.get('aoki', url).expect(403);
    await api.post('aoki', '/rfqs', {}).expect(403);
    await api.post('aoki', `/quotes/${balticQuote}/corrections`, { field: 'currency', value: 'EUR' }).expect(403);
    await api.post('aoki', '/clock/advance', { hours: 1 }).expect(403);
  });
  test('forged tokens are refused', async () => {
    const claims = { id: 'user-aoki', name: 'x', role: 'supplier', supplierId: 'sup-baltic' };
    const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const [header, , signature] = api.tokens.aoki.split('.');
    for (const token of [
      jwt.sign(claims, 'wrong-secret'),
      `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`,
      `${header}.${b64(claims)}.${signature}`,
      jwt.sign({ id: 'x', name: 'x', role: 'system' }, 'test-secret'),
      jwt.sign({ id: 'x', name: 'x', role: 'supplier' }, 'test-secret'),
    ]) await request(api.app).get('/api/rfqs').set('Authorization', `Bearer ${token}`).expect(401);
    await request(api.app).get('/api/rfqs').expect(401);
  });

  describe('live updates', () => {
    let server: Server;
    beforeAll(async () => {
      server = createServer(api.app);
      api.ctx.events.attach(server, 'test-secret');
      await new Promise<void>((done) => server.listen(0, done));
    });
    afterAll(() => { server.closeAllConnections(); server.close(); });
    const open = (token: string) => new Promise<{ socket: WebSocket; events: { type: string; supplierId?: string }[] }>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`);
      const events: { type: string; supplierId?: string }[] = [];
      socket.on('open', () => socket.send(token));
      socket.on('message', (raw) => { const e = JSON.parse(raw.toString()); if (e.type === 'ready') resolve({ socket, events }); else events.push(e); });
      socket.on('close', () => reject(new Error('closed')));
    });

    test('WebSocket events pass through the same supplier filter', async () => {
      const [aoki, baltic, buyer] = await Promise.all([open(api.tokens.aoki), open(api.tokens.baltic), open(api.tokens.buyer)]);
      await api.upload('baltic', shared).expect(202);
      await api.post('buyer', `/rfqs/${shared}/comments`, { text: 'hi', supplierId: 'sup-baltic' }).expect(201);
      await api.draftRfq();
      await api.post('aoki', `/rfqs/${shared}/comments`, { text: 'marker' }).expect(201);
      await new Promise((r) => setTimeout(r, 200));
      expect(aoki.events).toEqual([{ type: 'comment', rfqId: shared, supplierId: 'sup-aoki' }]);
      expect(baltic.events.map((e) => e.type)).toEqual(['quote', 'comment']);
      expect(buyer.events.map((e) => e.type)).toEqual(['quote', 'comment', 'rfq', 'comment']);
      for (const { socket } of [aoki, baltic, buyer]) socket.terminate();
    });
    test('a bad token is disconnected', () => expect(open('nonsense')).rejects.toThrow('closed'));
  });

  test('no code outside scope.ts and db.ts touches supplier-owned collections', () => {
    const src = path.join(__dirname, '../src');
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !['scope.ts', 'db.ts'].includes(f))
      .filter((f) => /ownedUnscoped/.test(readFileSync(path.join(src, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
