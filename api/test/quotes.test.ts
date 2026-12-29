import { runExtractionJob } from '../src/services/extraction';
import { docReply, mockDocService, startApi, type Api } from './helpers';

describe('quotes: upload, review, award', () => {
  let api: Api;
  beforeAll(async () => { api = await startApi(); });
  afterAll(() => api.stop());
  afterEach(() => jest.restoreAllMocks());

  const quoteOf = async (rfqId: string, supplier: string) =>
    (await api.get('buyer', `/rfqs/${rfqId}/quotes?supplierId=${supplier}`)).body[0];
  const makeDue = () => api.ctx.db.collection('jobs').updateMany({ status: 'queued' }, { $set: { runAfter: new Date(0) } });
  const read = async () => { while (await runExtractionJob(api.ctx)); };

  test('every version is kept, and parallel uploads get different numbers', async () => {
    const id = await api.sentRfq();
    mockDocService(200, docReply());
    const results = await Promise.all([api.upload('aoki', id), api.upload('aoki', id), api.upload('aoki', id)]);
    expect(results.map((r) => r.status)).toEqual([202, 202, 202]);
    expect((await api.get('aoki', `/rfqs/${id}/quotes`)).body.map((q: { version: number }) => q.version)).toEqual([3, 2, 1]);
    await read();
  });

  test('flags must be settled, corrections sit beside the original, and figures must add up', async () => {
    const id = await api.sentRfq();
    await api.upload('aoki', id).expect(202);
    mockDocService(200, docReply({ tooling: null }, 'USD'));
    await read();
    const { _id } = await quoteOf(id, 'sup-aoki');
    const correct = (body: object) => api.post('buyer', `/quotes/${_id}/corrections`, body);

    expect((await api.post('buyer', `/quotes/${_id}/confirm`).expect(409)).body.error.details).toHaveLength(3);
    await correct({ field: 'tooling', partNumber: 'BDY-1001', value: 7 }).expect(200);
    await correct({ field: 'currency', value: 'EUR', note: 'Confirmed by phone' }).expect(200);
    expect((await api.post('buyer', `/quotes/${_id}/confirm`).expect(409)).body.error.message).toMatch(/add up to 102.00/);
    await correct({ field: 'tooling', partNumber: 'BDY-1001', value: 5 }).expect(200);
    const confirmed = (await api.post('buyer', `/quotes/${_id}/confirm`).expect(200)).body;

    const tooling = confirmed.lines[0].fields.tooling;
    expect(tooling.value).toBeNull();
    expect(tooling.corrections.map((c: { value: number; by: string }) => [c.value, c.by])).toEqual([[7, 'Bea Buyer'], [5, 'Bea Buyer']]);
    await correct({ field: 'tooling', partNumber: 'BDY-1001', value: 6 }).expect(409);
    expect(JSON.stringify((await api.get('aoki', `/quotes/${_id}`)).body)).not.toMatch(/corrections|confirmed|Bea/);
  });

  test('a document service outage delays reading but loses nothing', async () => {
    const id = await api.sentRfq();
    await api.upload('baltic', id).expect(202);
    const down = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    for (let i = 0; i < 8; i += 1) { await makeDue(); await read(); }
    expect(down).toHaveBeenCalledTimes(8);
    expect((await quoteOf(id, 'sup-baltic')).status).toBe('queued');
    await api.ctx.clock.advance(22 * 86_400_000); // the deadline passes during the outage
    down.mockRestore();
    mockDocService(200, docReply());
    await makeDue(); await read();
    expect((await quoteOf(id, 'sup-baltic')).status).toBe('review');
  });

  test('a broken workbook still reaches the buyer, as a row to fill in', async () => {
    const id = await api.sentRfq();
    await api.upload('aoki', id).expect(202);
    const service = mockDocService(422, { detail: 'No cost table found' });
    await read();
    expect(service).toHaveBeenCalledTimes(1);
    expect(await quoteOf(id, 'sup-aoki')).toMatchObject({ status: 'failed', extractionError: 'No cost table found', lines: [{ partNumber: 'BDY-1001' }] });
  });
  test('something that is not a workbook is refused at the door', async () => {
    const id = await api.sentRfq();
    await api.post('aoki', `/rfqs/${id}/quotes`).field('leadTimeDays', '3').attach('file', Buffer.from('hello'), 'x.xlsx').expect(400);
    expect((await api.get('aoki', `/rfqs/${id}`)).body.latestVersion).toBe(0);
  });

  test('a split award moves the Approved winner to Active, and a blocked winner stops it', async () => {
    const id = await api.sentRfq();
    mockDocService(200, docReply());
    await api.upload('aoki', id).expect(202);
    await api.upload('baltic', id).expect(202);
    await read();
    await api.post('buyer', '/clock/advance', { hours: 22 * 24 }).expect(200);
    const split = [{ supplierId: 'sup-aoki', share: 60 }, { supplierId: 'sup-baltic', share: 40 }];
    await api.post('buyer', `/rfqs/${id}/award`, { split, reason: 'Best cost' }).expect(409); // not confirmed yet
    for (const s of ['sup-aoki', 'sup-baltic']) await api.post('buyer', `/quotes/${(await quoteOf(id, s))._id}/confirm`).expect(200);
    await api.post('buyer', `/rfqs/${id}/award`, { split: [split[0]], reason: 'x' }).expect(400); // 60 is not 100
    await api.post('buyer', `/rfqs/${id}/award`, { split, reason: 'Best cost' }).expect(201);
    await api.post('buyer', `/rfqs/${id}/award/decision`, { approve: true }).expect(403);

    const state = async (s: string) => (await api.ctx.db.collection('suppliers').findOne({ _id: s }))!.state;
    await api.post('manager', '/suppliers/sup-baltic/state', { to: 'Blocked', reason: 'audit' }).expect(200);
    await api.post('manager', `/rfqs/${id}/award/decision`, { approve: true }).expect(409);
    expect(await state('sup-aoki')).toBe('Approved');
    expect((await api.get('aoki', `/rfqs/${id}`)).body.status).toBe('closed');

    await api.post('manager', '/suppliers/sup-baltic/state', { to: 'Candidate', reason: 'x' }).expect(200);
    await api.post('manager', '/suppliers/sup-baltic/state', { to: 'Approved', reason: 'x' }).expect(200);
    await api.post('manager', `/rfqs/${id}/award/decision`, { approve: true }).expect(200);
    expect([await state('sup-aoki'), await state('sup-baltic')]).toEqual(['Active', 'Active']);
    expect((await api.get('aoki', `/rfqs/${id}`)).body).toMatchObject({ status: 'awarded', awardShare: 60 });
    expect((await api.get('manager', '/audit/verify')).body.ok).toBe(true);
  });
});
