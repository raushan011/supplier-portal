import { RFQ_TRANSITIONS, SUPPLIER_TRANSITIONS, assertTransition } from '../src/stateMachine';
import { runDeadlineJob } from '../src/services/deadlines';
import type { SupplierState } from '../src/types';
import { startApi, type Api } from './helpers';

describe('supplier state machine', () => {
  const states: SupplierState[] = ['Candidate', 'Approved', 'Active', 'Blocked'];
  // Written from the brief, not from the code: every pair that is not here must be refused.
  const legal = ['Candidate>Approved', 'Approved>Active', 'Candidate>Blocked', 'Approved>Blocked', 'Active>Blocked', 'Blocked>Candidate'];

  for (const from of states) for (const to of states) {
    const isLegal = legal.includes(`${from}>${to}`);
    test(`${from} to ${to} is ${isLegal ? 'allowed' : 'refused'}`, () => {
      const role = to === 'Active' ? 'system' : 'manager';
      const attempt = () => assertTransition(SUPPLIER_TRANSITIONS, 'S', from, to, role);
      if (isLegal) expect(attempt).not.toThrow(); else expect(attempt).toThrow(/cannot move/);
    });
  }
  test('a manager cannot make a supplier Active by hand', () => {
    expect(() => assertTransition(SUPPLIER_TRANSITIONS, 'S', 'Approved', 'Active', 'manager')).toThrow(/only by: system/);
  });
  test('an awarded RFQ is final', () => expect(RFQ_TRANSITIONS.awarded).toEqual({}));
});

describe('workflow over HTTP', () => {
  let api: Api;
  beforeAll(async () => { api = await startApi(); });
  afterAll(() => api.stop());

  test('illegal supplier transitions return a clear 409', async () => {
    const res = await api.post('manager', '/suppliers/sup-delta/state', { to: 'Approved', reason: 'x' }).expect(409);
    expect(res.body.error).toMatchObject({ code: 'ILLEGAL_TRANSITION', details: { from: 'Blocked', allowed: ['Candidate'] } });
  });
  test('only a manager can change a supplier', async () => {
    await api.post('buyer', '/suppliers/sup-chola/state', { to: 'Approved', reason: 'x' }).expect(403);
    await api.post('chola', '/suppliers/sup-chola/state', { to: 'Approved', reason: 'x' }).expect(403);
  });

  test('bid list accepts only Approved and Active suppliers', async () => {
    const id = await api.draftRfq();
    for (const bad of ['sup-chola', 'sup-delta', 'sup-nobody']) {
      const res = await api.put('buyer', `/rfqs/${id}/bid-list`, { bidList: ['sup-aoki', bad] }).expect(409);
      expect(res.body.error.code).toBe('SUPPLIER_NOT_ELIGIBLE');
    }
    await api.put('buyer', `/rfqs/${id}/bid-list`, { bidList: ['sup-aoki', 'sup-baltic'] }).expect(200);
  });
  test('a supplier blocked after approval stops the send, and nothing is half written', async () => {
    const id = await api.draftRfq(['sup-aoki']);
    await api.post('buyer', `/rfqs/${id}/submit`).expect(200);
    await api.post('manager', `/rfqs/${id}/decision`, { approve: true }).expect(200);
    await api.post('manager', '/suppliers/sup-aoki/state', { to: 'Blocked', reason: 'quality' }).expect(200);
    await api.post('buyer', `/rfqs/${id}/send`).expect(409);
    expect((await api.get('buyer', `/rfqs/${id}`)).body.status).toBe('approved');
    await api.post('manager', '/suppliers/sup-aoki/state', { to: 'Candidate', reason: 'reassess' }).expect(200);
    await api.post('manager', '/suppliers/sup-aoki/state', { to: 'Approved', reason: 'passed' }).expect(200);
  });
  test('steps cannot be skipped or done by the wrong role', async () => {
    const id = await api.draftRfq();
    await api.post('buyer', `/rfqs/${id}/send`).expect(409);
    await api.post('buyer', `/rfqs/${id}/submit`).expect(200);
    await api.post('buyer', `/rfqs/${id}/decision`, { approve: true }).expect(403);
    await api.put('buyer', `/rfqs/${id}/bid-list`, { bidList: ['sup-aoki'] }).expect(409);
  });

  test('deadline: one reminder at 24 hours, only to those who have not answered, then closed', async () => {
    const id = await api.sentRfq();
    await api.upload('aoki', id).expect(202);
    const early = await api.post('buyer', '/clock/advance', { hours: 19 * 24 }).expect(200);
    expect(early.body.reminded).toEqual([]);
    const reminded = await api.post('buyer', '/clock/advance', { hours: 30 }).expect(200);
    expect(reminded.body.reminded).toHaveLength(1);
    expect(await runDeadlineJob(api.ctx)).toEqual({ reminded: [], closed: [] });
    const kinds = async (who: 'aoki' | 'baltic') =>
      (await api.get(who, '/notifications')).body.filter((n: { rfqId: string }) => n.rfqId === id).map((n: { kind: string }) => n.kind);
    expect(await kinds('baltic')).toContain('reminder');
    expect(await kinds('aoki')).not.toContain('reminder');

    await api.post('buyer', '/clock/advance', { hours: 24 }).expect(200);
    expect((await api.get('buyer', `/rfqs/${id}`)).body.status).toBe('closed');
    expect((await api.upload('baltic', id).expect(409)).body.error.code).toBe('SUBMISSIONS_CLOSED');
  });
  test('a late upload is refused even if the job has not run yet', async () => {
    const id = await api.sentRfq();
    await api.ctx.clock.advance(22 * 86_400_000);
    expect((await api.get('buyer', `/rfqs/${id}`)).body.status).toBe('sent');
    await api.upload('aoki', id).expect(409);
  });

  test('the audit log covers the changes, is manager only, and detects tampering', async () => {
    await api.get('buyer', '/audit').expect(403);
    await api.get('aoki', '/audit').expect(403);
    const actions = (await api.get('manager', '/audit').expect(200)).body.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['supplier.state', 'rfq.status', 'rfq.reminder', 'quote.submitted']));
    expect((await api.get('manager', '/audit/verify')).body.ok).toBe(true);

    const audit = api.ctx.db.collection('audit');
    const third = (await audit.findOne({ _id: 3 }))!;
    await audit.updateOne({ _id: 3 }, { $set: { actorName: 'Someone else' } });
    expect((await api.get('manager', '/audit/verify')).body).toMatchObject({ ok: false, brokenAt: 3 });
    await audit.updateOne({ _id: 3 }, { $set: { actorName: third.actorName } });
    const last = (await audit.find().sort({ _id: -1 }).limit(1).toArray())[0]!;
    await audit.deleteOne({ _id: last._id });
    expect((await api.get('manager', '/audit/verify')).body.ok).toBe(false);
    await audit.insertOne(last);
    expect((await api.get('manager', '/audit/verify')).body.ok).toBe(true);
  });
  test('a failed transaction leaves neither the change nor its audit entry', async () => {
    const before = await api.ctx.db.collection('audit').countDocuments();
    const append = jest.spyOn(api.ctx.audit, 'append').mockRejectedValueOnce(new Error('disk full'));
    await api.post('manager', '/suppliers/sup-chola/state', { to: 'Approved', reason: 'x' }).expect(500);
    append.mockRestore();
    expect((await api.ctx.db.collection('suppliers').findOne({ _id: 'sup-chola' }))!.state).toBe('Candidate');
    expect(await api.ctx.db.collection('audit').countDocuments()).toBe(before);
  });
});
