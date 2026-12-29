import type { ClientSession } from 'mongodb';
import type { Ctx } from '../context';
import { newId } from '../db';
import { conflict, notFound } from '../errors';
import { RFQ_TRANSITIONS, assertTransition, canBeInvited } from '../stateMachine';
import type { Actor, Invitation, Quote, Rfq, RfqStatus } from '../types';

export interface NewRfq { title: string; partId: string; quantity: number; currency: string; responseDays: number; bidList: string[] }

export async function getRfq(ctx: Ctx, id: string, session?: ClientSession) {
  const rfq = await ctx.db.collection('rfqs').findOne({ _id: id }, { session });
  if (!rfq) throw notFound('RFQ');
  return rfq;
}

/** The only code that writes `status`. */
export async function moveRfq(
  ctx: Ctx, session: ClientSession, actor: Actor, id: string, to: RfqStatus,
  set: Partial<Rfq> = {}, data?: Record<string, unknown>,
) {
  const rfq = await getRfq(ctx, id, session);
  assertTransition(RFQ_TRANSITIONS, rfq.number, rfq.status, to, actor.role);
  const updated = await ctx.db.collection('rfqs').findOneAndUpdate(
    { _id: id, status: rfq.status }, { $set: { ...set, status: to } }, { session, returnDocument: 'after' },
  );
  if (!updated) throw conflict('STALE', 'The RFQ was changed by someone else. Reload and try again.');
  await ctx.audit.append(session, actor, { action: 'rfq.status', entity: 'rfq', entityId: id, from: rfq.status, to, data });
  return updated;
}

/** Checked when the list is saved, on approval and again on send, because a supplier can be blocked in between. */
async function assertBidList(ctx: Ctx, session: ClientSession, supplierIds: string[]) {
  const suppliers = await ctx.db.collection('suppliers').find({ _id: { $in: supplierIds } }, { session }).toArray();
  const problems = supplierIds.flatMap((id) => {
    const supplier = suppliers.find((s) => s._id === id);
    if (!supplier) return [{ supplierId: id, problem: 'does not exist' }];
    return canBeInvited(supplier.state) ? [] : [{ supplierId: id, problem: `${supplier.name} is ${supplier.state}` }];
  });
  if (problems.length)
    throw conflict('SUPPLIER_NOT_ELIGIBLE',
      `Only Approved or Active suppliers can be on a bid list: ${problems.map((p) => p.problem).join('; ')}`, problems);
}

export async function createRfq(ctx: Ctx, actor: Actor, input: NewRfq) {
  const rfq = await ctx.db.tx(async (session) => {
    const part = await ctx.db.collection('parts').findOne({ _id: input.partId }, { session });
    if (!part) throw notFound('Part');
    await assertBidList(ctx, session, input.bidList);
    const counter = await ctx.db.collection('meta').findOneAndUpdate(
      { _id: 'rfqCounter' }, { $inc: { n: 1 } }, { session, upsert: true, returnDocument: 'after' });
    const doc: Rfq = {
      _id: newId(), number: `RFQ-${String(counter!.n).padStart(4, '0')}`, title: input.title, status: 'draft',
      currency: input.currency, lines: [{ partId: part._id, partNumber: part.partNumber, quantity: input.quantity }],
      bidList: input.bidList, responseDays: input.responseDays, createdBy: actor.name, createdAt: ctx.clock.now(),
    };
    await ctx.db.collection('rfqs').insertOne(doc, { session });
    await ctx.audit.append(session, actor, {
      action: 'rfq.created', entity: 'rfq', entityId: doc._id, to: 'draft', data: { bidList: input.bidList },
    });
    return doc;
  });
  ctx.events.publish({ type: 'rfq', rfqId: rfq._id });
  return rfq;
}

export async function setBidList(ctx: Ctx, actor: Actor, id: string, bidList: string[]) {
  const rfq = await ctx.db.tx(async (session) => {
    await assertBidList(ctx, session, bidList);
    const before = await getRfq(ctx, id, session);
    if (before.status !== 'draft') throw conflict('NOT_DRAFT', 'The bid list can only change while the RFQ is a draft');
    await ctx.db.collection('rfqs').updateOne({ _id: id, status: 'draft' }, { $set: { bidList } }, { session });
    await ctx.audit.append(session, actor, {
      action: 'rfq.bidList', entity: 'rfq', entityId: id, data: { before: before.bidList, after: bidList },
    });
    return { ...before, bidList };
  });
  ctx.events.publish({ type: 'rfq', rfqId: id });
  return rfq;
}

export async function submitForApproval(ctx: Ctx, actor: Actor, id: string) {
  const rfq = await ctx.db.tx(async (session) => {
    const { bidList } = await getRfq(ctx, id, session);
    if (!bidList.length) throw conflict('EMPTY_BID_LIST', 'Add at least one supplier first');
    await assertBidList(ctx, session, bidList);
    return moveRfq(ctx, session, actor, id, 'pending_approval', { rejectionReason: '' });
  });
  ctx.events.publish({ type: 'rfq', rfqId: id });
  return rfq;
}

export async function decideBidList(ctx: Ctx, actor: Actor, id: string, approve: boolean, reason: string) {
  const rfq = await ctx.db.tx(async (session) => {
    if (!approve) return moveRfq(ctx, session, actor, id, 'draft', { rejectionReason: reason }, { reason });
    await assertBidList(ctx, session, (await getRfq(ctx, id, session)).bidList);
    return moveRfq(ctx, session, actor, id, 'approved', { approvedBy: actor.name }, { reason });
  });
  ctx.events.publish({ type: 'rfq', rfqId: id });
  return rfq;
}

export async function sendRfq(ctx: Ctx, actor: Actor, id: string) {
  const rfq = await ctx.db.tx(async (session) => {
    const { bidList, responseDays } = await getRfq(ctx, id, session);
    await assertBidList(ctx, session, bidList);
    const now = ctx.clock.now();
    const deadline = new Date(now.getTime() + responseDays * 86_400_000);
    const sent = await moveRfq(ctx, session, actor, id, 'sent', { sentAt: now, deadline }, { deadline, bidList });
    const scope = ctx.scope(actor, session);
    for (const supplierId of bidList) {
      await scope.insert('invitations', { _id: newId(), rfqId: id, supplierId, invitedAt: now, latestVersion: 0 });
      await scope.insert('notifications', { _id: newId(), rfqId: id, supplierId, kind: 'invited', createdAt: now });
    }
    return sent;
  });
  publishToAll(ctx, rfq);
  return rfq;
}

/** Tells staff, then each invited supplier separately. */
export function publishToAll(ctx: Ctx, rfq: Rfq) {
  ctx.events.publish({ type: 'rfq', rfqId: rfq._id });
  for (const supplierId of rfq.bidList) ctx.events.publish({ type: 'rfq', rfqId: rfq._id, supplierId });
}

export async function listForStaff(ctx: Ctx, actor: Actor) {
  const rfqs = await ctx.db.collection('rfqs').find().sort({ createdAt: -1 }).limit(500).toArray();
  const invitations = await ctx.scope(actor).find('invitations', { rfqId: { $in: rfqs.map((r) => r._id) } });
  return rfqs.map((rfq) => {
    const invited = invitations.filter((i) => i.rfqId === rfq._id);
    return { ...rfq, invited: rfq.bidList.length, responded: invited.filter((i) => i.latestVersion > 0).length };
  });
}

/* ---- What a supplier is shown. Built field by field, so a new RFQ field stays hidden until it is added here. ---- */
function supplierView(rfq: Rfq, invitation: Invitation) {
  const status = rfq.status === 'sent' ? 'open'
    : rfq.status !== 'awarded' ? 'closed' : invitation.awardShare ? 'awarded' : 'not_awarded';
  return {
    _id: rfq._id, number: rfq.number, title: rfq.title, status, currency: rfq.currency, lines: rfq.lines,
    sentAt: rfq.sentAt, deadline: rfq.deadline, latestVersion: invitation.latestVersion, awardShare: invitation.awardShare,
  };
}

export async function listForSupplier(ctx: Ctx, actor: Actor) {
  const invitations = await ctx.scope(actor).find('invitations', {}, { invitedAt: -1 });
  const rfqs = await ctx.db.collection('rfqs').find({ _id: { $in: invitations.map((i) => i.rfqId) } }).toArray();
  return invitations.map((i) => supplierView(rfqs.find((r) => r._id === i.rfqId)!, i));
}

export async function getForSupplier(ctx: Ctx, actor: Actor, id: string) {
  const invitation = await ctx.scope(actor).get('invitations', { rfqId: id });
  return supplierView(await getRfq(ctx, id), invitation);
}

/** Suppliers see a part, and its 3D model, only when they are invited to an RFQ that contains it. */
export async function getPart(ctx: Ctx, actor: Actor, partId: string) {
  if (actor.role === 'supplier') {
    const rfqIds = (await ctx.scope(actor).find('invitations', {})).map((i) => i.rfqId);
    if (!(await ctx.db.collection('rfqs').findOne({ _id: { $in: rfqIds }, 'lines.partId': partId }))) throw notFound('Part');
  }
  const part = await ctx.db.collection('parts').findOne({ _id: partId });
  if (!part) throw notFound('Part');
  return part;
}

/** Latest quote version per supplier, for the comparison grid and the award. */
export async function latestQuotes(ctx: Ctx, actor: Actor, rfqId: string, session?: ClientSession) {
  const quotes = await ctx.scope(actor, session).find('quotes', { rfqId }, { version: -1 });
  const latest = new Map<string, Quote>();
  for (const quote of quotes) if (!latest.has(quote.supplierId)) latest.set(quote.supplierId, quote);
  return [...latest.values()];
}
