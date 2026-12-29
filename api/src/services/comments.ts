import type { Ctx } from '../context';
import { newId } from '../db';
import { conflict } from '../errors';
import type { Actor, Comment, Pin } from '../types';
import { getPart, getRfq } from './rfqs';
import { assertMayWrite } from './suppliers';

/** A thread is one supplier on one RFQ. Staff must name the supplier, so threads are never mixed. */
export async function listComments(ctx: Ctx, actor: Actor, rfqId: string, requestedSupplier?: string) {
  const scope = ctx.scope(actor);
  const supplierId = scope.supplierId(requestedSupplier);
  await scope.get('invitations', { rfqId, supplierId });
  return scope.find('comments', { rfqId, supplierId }, { createdAt: 1, _id: 1 });
}

export async function addComment(
  ctx: Ctx, actor: Exclude<Actor, { role: 'system' }>, rfqId: string,
  input: { supplierId?: string; text: string; pin?: Pin },
) {
  const supplierId = ctx.scope(actor).supplierId(input.supplierId);
  await ctx.scope(actor).get('invitations', { rfqId, supplierId });
  if (input.pin) {
    const part = await getPart(ctx, actor, (await getRfq(ctx, rfqId)).lines[0]!.partId);
    if (input.pin.modelRevision !== part.modelRevision)
      throw conflict('STALE_MODEL', 'The part has a newer model revision. Reload and place the pin again.');
  }
  const comment = await ctx.db.tx(async (session) => {
    await assertMayWrite(ctx, session, actor);
    const doc: Comment = {
      _id: newId(), rfqId, supplierId, text: input.text, pin: input.pin,
      authorId: actor.id, authorName: actor.name, authorRole: actor.role, createdAt: ctx.clock.now(),
    };
    await ctx.scope(actor, session).insert('comments', doc);
    await ctx.audit.append(session, actor, {
      action: 'comment.added', entity: 'comment', entityId: doc._id, data: { rfqId, supplierId, pinned: Boolean(input.pin) },
    });
    return doc;
  });
  ctx.events.publish({ type: 'comment', rfqId, supplierId });
  return comment;
}
