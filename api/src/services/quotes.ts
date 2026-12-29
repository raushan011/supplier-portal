import type { ClientSession } from 'mongodb';
import type { Ctx } from '../context';
import { newId } from '../db';
import { conflict, notFound } from '../errors';
import {
  COST_FIELDS, type Actor, type CostField, type ExtractedField, type Quote, type QuoteLine, type Rfq,
} from '../types';
import { getRfq } from './rfqs';
import { assertMayWrite } from './suppliers';

export interface Upload { name: string; bytes: Buffer; leadTimeDays: number; note?: string }

const TOLERANCE = 0.011; // one cent, plus room for floating-point noise

/** Each upload is a new version. The deadline is judged on when the file arrived, not on when it was read. */
export async function submitQuote(ctx: Ctx, actor: Actor, rfqId: string, upload: Upload) {
  const receivedAt = ctx.clock.now();
  const scope = ctx.scope(actor);
  const supplierId = scope.supplierId();
  await scope.get('invitations', { rfqId }); // 404 before anything is written to disk
  const fileId = newId();
  const stored = await ctx.files.write(supplierId, fileId, upload.bytes);

  const quote = await ctx.db.tx(async (session) => {
    const scoped = scope.in(session);
    await assertMayWrite(ctx, session, actor);
    const rfq = await getRfq(ctx, rfqId, session);
    if (rfq.status !== 'sent' || !rfq.deadline || receivedAt >= rfq.deadline)
      throw conflict('SUBMISSIONS_CLOSED', `${rfq.number} is closed for submissions`, { deadline: rfq.deadline });
    // Incrementing on the invitation gives two simultaneous uploads two different version numbers.
    const { latestVersion } = await scoped.update('invitations', { rfqId }, { $inc: { latestVersion: 1 } });
    await scoped.insert('files', {
      _id: fileId, supplierId, rfqId, name: upload.name, createdAt: receivedAt, ...stored,
    });
    const doc = await scoped.insert('quotes', {
      _id: newId(), rfqId, supplierId, version: latestVersion, status: 'queued', fileId, fileName: upload.name,
      leadTimeDays: upload.leadTimeDays, note: upload.note, submittedBy: actor.name, receivedAt, lines: [],
    });
    await ctx.db.collection('jobs').insertOne(
      { _id: newId(), quoteId: doc._id, status: 'queued', attempts: 0, runAfter: new Date() }, { session });
    await ctx.audit.append(session, actor, {
      action: 'quote.submitted', entity: 'quote', entityId: doc._id, to: 'queued',
      data: { rfqId, supplierId, version: latestVersion, sha256: stored.sha256 },
    });
    return doc;
  });
  publishQuote(ctx, quote);
  return supplierQuote(quote);
}

export const publishQuote = (ctx: Ctx, quote: Quote) =>
  ctx.events.publish({ type: 'quote', rfqId: quote.rfqId, supplierId: quote.supplierId });

/** The buyer's corrections and confirmation are internal, so suppliers see only what was read from their file. */
export function supplierQuote(quote: Quote) {
  const strip = <T>({ corrections: _hidden, ...field }: ExtractedField<T>) => field;
  return {
    _id: quote._id, rfqId: quote.rfqId, version: quote.version, fileId: quote.fileId, fileName: quote.fileName,
    leadTimeDays: quote.leadTimeDays, note: quote.note, receivedAt: quote.receivedAt,
    status: quote.status === 'confirmed' ? 'review' : quote.status, extractionError: quote.extractionError,
    currency: quote.currency && strip(quote.currency),
    lines: quote.lines.map((line) => ({
      partNumber: line.partNumber,
      fields: Object.fromEntries(COST_FIELDS.map((name) => [name, strip(line.fields[name])])),
    })),
  };
}

export async function listQuotes(ctx: Ctx, actor: Actor, rfqId: string, supplierId?: string) {
  const scope = ctx.scope(actor);
  if (actor.role === 'supplier') {
    await scope.get('invitations', { rfqId });
    return (await scope.find('quotes', { rfqId, supplierId: scope.supplierId(supplierId) }, { version: -1 })).map(supplierQuote);
  }
  return scope.find('quotes', { rfqId, ...(supplierId && { supplierId }) }, { supplierId: 1, version: -1 });
}

export async function getQuote(ctx: Ctx, actor: Actor, id: string) {
  const quote = await ctx.scope(actor).get('quotes', { _id: id });
  return actor.role === 'supplier' ? supplierQuote(quote) : quote;
}

/* ---- Buyer review ---- */
export const effective = <T>(field: ExtractedField<T>): T | null => field.corrections.at(-1)?.value ?? field.value;
const isOpen = (field: ExtractedField<unknown>) => field.flags.length > 0 && field.corrections.length === 0;

/** Why a quote cannot be confirmed yet. Empty means it can. */
export function openIssues(quote: Quote, rfq: Rfq): string[] {
  const issues: string[] = [];
  if (!quote.currency || isOpen(quote.currency) || effective(quote.currency) !== rfq.currency)
    issues.push(`Currency must be settled as ${rfq.currency}`);
  for (const { partNumber } of rfq.lines) {
    const line = quote.lines.find((l) => l.partNumber === partNumber);
    if (!line) { issues.push(`${partNumber}: no figures`); continue; }
    for (const name of COST_FIELDS) {
      const field = line.fields[name];
      if (effective(field) === null) issues.push(`${partNumber}: ${name} has no value`);
      else if (isOpen(field)) issues.push(`${partNumber}: ${name} is flagged and not reviewed`);
    }
    const sum = COST_FIELDS.filter((f) => f !== 'total').reduce((acc, f) => acc + (effective(line.fields[f]) ?? 0), 0);
    const total = effective(line.fields.total);
    if (total !== null && Math.abs(sum - total) > TOLERANCE)
      issues.push(`${partNumber}: costs add up to ${sum.toFixed(2)} but the total is ${total.toFixed(2)}`);
  }
  return issues;
}

async function reviewable(ctx: Ctx, session: ClientSession, actor: Actor, quoteId: string) {
  const quote = await ctx.scope(actor, session).get('quotes', { _id: quoteId });
  if (quote.status !== 'review' && quote.status !== 'failed')
    throw conflict('NOT_REVIEWABLE', quote.status === 'confirmed' ? 'This quote is already confirmed' : 'The workbook is still being read');
  return quote;
}

export interface CorrectionInput { partNumber?: string; field: CostField | 'currency'; value: number | string; note?: string }

/** Stores the buyer's figure next to the original. Sending the original value back means "I checked it, it is right". */
export async function correctField(ctx: Ctx, actor: Actor, quoteId: string, input: CorrectionInput) {
  const quote = await ctx.db.tx(async (session) => {
    const before = await reviewable(ctx, session, actor, quoteId);
    const index = before.lines.findIndex((l) => l.partNumber === input.partNumber);
    if (input.field !== 'currency' && index < 0) throw notFound('Quote line');
    const path = input.field === 'currency' ? 'currency' : `lines.${index}.fields.${input.field}`;
    const field = input.field === 'currency' ? before.currency : (before.lines[index] as QuoteLine).fields[input.field];
    if (!field) throw notFound('Field');
    const correction = { value: input.value, by: actor.name, at: ctx.clock.now(), note: input.note };
    const after = await ctx.scope(actor, session).update('quotes', { _id: quoteId }, { $push: { [`${path}.corrections`]: correction } as never });
    await ctx.audit.append(session, actor, {
      action: 'quote.corrected', entity: 'quote', entityId: quoteId,
      data: { partNumber: input.partNumber, field: input.field, original: field.value, previous: effective<unknown>(field as ExtractedField<unknown>), value: input.value, note: input.note },
    });
    return after;
  });
  publishQuote(ctx, quote);
  return quote;
}

export async function confirmQuote(ctx: Ctx, actor: Actor, quoteId: string) {
  const quote = await ctx.db.tx(async (session) => {
    const before = await reviewable(ctx, session, actor, quoteId);
    const issues = openIssues(before, await getRfq(ctx, before.rfqId, session));
    if (issues.length) throw conflict('OPEN_ISSUES', issues.join('. '), issues);
    const after = await ctx.scope(actor, session).update('quotes', { _id: quoteId },
      { $set: { status: 'confirmed', confirmedBy: actor.name, confirmedAt: ctx.clock.now() } });
    await ctx.audit.append(session, actor, {
      action: 'quote.status', entity: 'quote', entityId: quoteId, from: before.status, to: 'confirmed',
    });
    return after;
  });
  publishQuote(ctx, quote);
  return quote;
}
