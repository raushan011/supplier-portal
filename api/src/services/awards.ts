import type { Ctx } from '../context';
import { newId } from '../db';
import { conflict, notFound } from '../errors';
import type { Actor, Award } from '../types';
import { getRfq, latestQuotes, moveRfq, publishToAll } from './rfqs';
import { moveSupplier } from './suppliers';

export const latestAward = (ctx: Ctx, rfqId: string) =>
  ctx.db.collection('awards').findOne({ rfqId }, { sort: { recommendedAt: -1, _id: -1 } });

export async function recommendAward(
  ctx: Ctx, actor: Actor, rfqId: string, input: { split: { supplierId: string; share: number }[]; reason: string },
) {
  const award = await ctx.db.tx(async (session) => {
    const latest = await latestQuotes(ctx, actor, rfqId, session);
    const split = input.split.map(({ supplierId, share }) => {
      const quote = latest.find((q) => q.supplierId === supplierId);
      if (quote?.status !== 'confirmed')
        throw conflict('QUOTE_NOT_CONFIRMED', 'Confirm the latest quote of every recommended supplier first', { supplierId });
      return { supplierId, share, quoteId: quote._id };
    });
    await moveRfq(ctx, session, actor, rfqId, 'award_pending', {}, { split, reason: input.reason });
    const doc: Award = {
      _id: newId(), rfqId, status: 'pending', split, reason: input.reason,
      recommendedBy: actor.name, recommendedAt: ctx.clock.now(),
    };
    await ctx.db.collection('awards').insertOne(doc, { session });
    return doc;
  });
  ctx.events.publish({ type: 'rfq', rfqId });
  return award;
}

/** One transaction covers the award, the RFQ, every winner's state and the audit entries. */
export async function decideAward(ctx: Ctx, actor: Actor, rfqId: string, approve: boolean, reason: string) {
  const award = await ctx.db.tx(async (session) => {
    const pending = await ctx.db.collection('awards').findOneAndUpdate(
      { rfqId, status: 'pending' },
      { $set: { status: approve ? 'approved' : 'rejected', decidedBy: actor.name, decidedAt: ctx.clock.now() } },
      { session, returnDocument: 'after' },
    );
    if (!pending) throw notFound('Pending award');
    const rfq = await moveRfq(ctx, session, actor, rfqId, approve ? 'awarded' : 'closed', {}, { awardId: pending._id, reason });
    if (approve) {
      const winners = pending.split.map((s) => s.supplierId);
      const suppliers = await ctx.db.collection('suppliers').find({ _id: { $in: winners } }, { session }).toArray();
      for (const supplier of suppliers) {
        // Active suppliers stay Active. Approved ones move. Anything else, such as Blocked, fails the whole award.
        if (supplier.state !== 'Active')
          await moveSupplier(ctx, session, { id: 'system', name: `System (award approved by ${actor.name})`, role: 'system' },
            supplier._id, 'Active', `Won ${rfq.number}`);
      }
      for (const { supplierId, share } of pending.split) {
        await ctx.scope(actor, session).update('invitations', { rfqId, supplierId }, { $set: { awardShare: share } });
        await ctx.scope(actor, session).insert('notifications',
          { _id: newId(), rfqId, supplierId, kind: 'awarded', createdAt: ctx.clock.now() });
      }
    }
    return pending;
  });
  publishToAll(ctx, await getRfq(ctx, rfqId));
  return award;
}
