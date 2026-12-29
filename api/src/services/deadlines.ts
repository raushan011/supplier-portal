import type { Ctx } from '../context';
import { newId } from '../db';
import { SYSTEM } from '../types';
import { moveRfq, publishToAll } from './rfqs';

const DAY = 86_400_000;

/**
 * Finds work by comparing stored deadlines with the clock, so nothing is lost if the process was down at the
 * exact minute. Each step claims its RFQ inside a transaction, which makes the job safe to run twice or in parallel.
 */
export async function runDeadlineJob(ctx: Ctx) {
  const now = ctx.clock.now();
  const rfqs = ctx.db.collection('rfqs');
  const result = { reminded: [] as string[], closed: [] as string[] };

  const due = { status: 'sent' as const, reminderSentAt: { $exists: false }, deadline: { $gt: now, $lte: new Date(now.getTime() + DAY) } };
  for (const { _id } of await rfqs.find(due).project<{ _id: string }>({ _id: 1 }).toArray()) {
    const rfq = await ctx.db.tx(async (session) => {
      const claimed = await rfqs.findOneAndUpdate({ ...due, _id }, { $set: { reminderSentAt: now } }, { session, returnDocument: 'after' });
      if (!claimed) return null;
      const scope = ctx.scope(SYSTEM, session);
      const waiting = await scope.find('invitations', { rfqId: _id, latestVersion: 0 });
      for (const { supplierId } of waiting)
        await scope.insert('notifications', { _id: newId(), rfqId: _id, supplierId, kind: 'reminder', createdAt: now });
      await ctx.audit.append(session, SYSTEM, {
        action: 'rfq.reminder', entity: 'rfq', entityId: _id, data: { suppliers: waiting.map((i) => i.supplierId) },
      });
      return claimed;
    });
    if (rfq) { result.reminded.push(rfq.number); publishToAll(ctx, rfq); }
  }

  const over = { status: 'sent' as const, deadline: { $lte: now } };
  for (const { _id } of await rfqs.find(over).project<{ _id: string }>({ _id: 1 }).toArray()) {
    const rfq = await ctx.db.tx(async (session) => {
      if (!(await rfqs.findOne({ ...over, _id }, { session }))) return null;
      const closed = await moveRfq(ctx, session, SYSTEM, _id, 'closed', { closedAt: now });
      for (const supplierId of closed.bidList)
        await ctx.scope(SYSTEM, session).insert('notifications', { _id: newId(), rfqId: _id, supplierId, kind: 'closed', createdAt: now });
      return closed;
    });
    if (rfq) { result.closed.push(rfq.number); publishToAll(ctx, rfq); }
  }
  return result;
}
