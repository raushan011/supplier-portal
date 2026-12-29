import type { ClientSession } from 'mongodb';
import type { Ctx } from '../context';
import { conflict, notFound } from '../errors';
import { SUPPLIER_TRANSITIONS, assertTransition } from '../stateMachine';
import type { Actor, SupplierState } from '../types';

export const listSuppliers = (ctx: Ctx) => ctx.db.collection('suppliers').find().sort({ name: 1 }).toArray();

/** The only code that writes `state`. The filter on `from` stops two concurrent changes both succeeding. */
export async function moveSupplier(
  ctx: Ctx, session: ClientSession, actor: Actor, id: string, to: SupplierState, reason?: string,
) {
  const suppliers = ctx.db.collection('suppliers');
  const supplier = await suppliers.findOne({ _id: id }, { session });
  if (!supplier) throw notFound('Supplier');
  assertTransition(SUPPLIER_TRANSITIONS, supplier.name, supplier.state, to, actor.role);
  const updated = await suppliers.findOneAndUpdate(
    { _id: id, state: supplier.state }, { $set: { state: to, updatedAt: ctx.clock.now() } },
    { session, returnDocument: 'after' },
  );
  if (!updated) throw conflict('STALE', 'The supplier was changed by someone else. Reload and try again.');
  await ctx.audit.append(session, actor, {
    action: 'supplier.state', entity: 'supplier', entityId: id, from: supplier.state, to, data: { reason },
  });
  return updated;
}

export async function transitionSupplier(ctx: Ctx, actor: Actor, id: string, to: SupplierState, reason: string) {
  const supplier = await ctx.db.tx((session) => moveSupplier(ctx, session, actor, id, to, reason));
  ctx.events.publish({ type: 'supplier', supplierId: id });
  return supplier;
}

/** A blocked supplier can still read its history but cannot send anything new. */
export async function assertMayWrite(ctx: Ctx, session: ClientSession, actor: Actor) {
  if (actor.role !== 'supplier') return;
  const supplier = await ctx.db.collection('suppliers').findOne({ _id: actor.supplierId }, { session });
  if (!supplier || supplier.state === 'Blocked')
    throw conflict('SUPPLIER_BLOCKED', 'Your company is blocked. Contact the purchasing team.');
}
