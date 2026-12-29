import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Ctx } from '../context';
import { COST_FIELDS, SYSTEM, type ExtractedField, type ExtractionJob, type Quote, type QuoteLine } from '../types';
import { publishQuote } from './quotes';
import { getRfq } from './rfqs';

/* ---- The contract with the Python service. Its reply is checked before it reaches the database. ---- */
const Flag = z.object({ code: z.string(), message: z.string(), suggestion: z.number().nullish().transform((v) => v ?? undefined) });
const field = <T extends z.ZodType>(value: T) => z.object({
  value: value.nullable(), confidence: z.number().min(0).max(1), header: z.string().nullable(), cell: z.string().nullable(), flags: z.array(Flag),
});
const ExtractReply = z.object({
  currency: field(z.string()),
  lines: z.array(z.object({
    partNumber: z.string(),
    fields: z.object(Object.fromEntries(COST_FIELDS.map((name) => [name, field(z.number())])) as Record<(typeof COST_FIELDS)[number], ReturnType<typeof field<z.ZodNumber>>>),
  })),
});
type ExtractReply = z.infer<typeof ExtractReply>;

const LEASE_MS = 60_000;
const MAX_FILE_ERRORS = 5;

/** The workbook itself is the problem, so trying again will not help. */
class UnreadableWorkbook extends Error {}
/** The service answered but could not cope with this file. Worth a few retries. */
class ServiceError extends Error {}

async function callDocService(ctx: Ctx, quote: Quote): Promise<ExtractReply> {
  const { bytes } = await ctx.files.read(ctx.scope(SYSTEM), quote.fileId);
  const rfq = await getRfq(ctx, quote.rfqId);
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(bytes)]), 'workbook.xlsx');
  form.set('currency', rfq.currency);
  form.set('part_numbers', JSON.stringify(rfq.lines.map((l) => l.partNumber)));
  const res = await fetch(`${ctx.config.docServiceUrl}/extract`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
  if (res.status === 422) throw new UnreadableWorkbook(((await res.json()) as { detail: string }).detail);
  if (!res.ok) throw new ServiceError(`Document service answered ${res.status}`);
  const reply = ExtractReply.safeParse(await res.json());
  if (!reply.success) throw new ServiceError('Document service sent an unexpected reply');
  return reply.data;
}

const withCorrections = <T>(f: Omit<ExtractedField<T>, 'corrections'>): ExtractedField<T> => ({ ...f, corrections: [] });
const emptyField = <T>(): ExtractedField<T> => ({
  value: null, confidence: 0, header: null, cell: null, corrections: [], flags: [{ code: 'MISSING', message: 'Could not be read. Enter it by hand.' }],
});

/** Takes one due job. The lease lets another worker pick it up if this process dies half way. */
function claim(ctx: Ctx) {
  const now = new Date(); // queue timing uses real time, not the simulated clock
  return ctx.db.collection('jobs').findOneAndUpdate(
    { $or: [{ status: 'queued', runAfter: { $lte: now } }, { status: 'running', leaseUntil: { $lte: now } }] },
    { $set: { status: 'running', leaseUntil: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
    { sort: { runAfter: 1 }, returnDocument: 'after' },
  );
}

async function finish(ctx: Ctx, job: ExtractionJob, quote: Quote, set: Partial<Quote>) {
  const updated = await ctx.db.tx(async (session: ClientSession) => {
    // Only the worker that still holds this attempt may write, so a slow duplicate cannot overwrite a review.
    const mine = await ctx.db.collection('jobs').updateOne(
      { _id: job._id, status: 'running', attempts: job.attempts }, { $set: { status: 'done' }, $unset: { leaseUntil: '' } }, { session });
    if (!mine.matchedCount) return null;
    const after = await ctx.scope(SYSTEM, session).update('quotes', { _id: quote._id }, { $set: set });
    await ctx.audit.append(session, SYSTEM, {
      action: 'quote.status', entity: 'quote', entityId: quote._id, from: 'processing', to: after.status,
      data: { error: set.extractionError, flags: after.lines.flatMap((l) => COST_FIELDS.flatMap((f) => l.fields[f].flags.map((x) => `${f}:${x.code}`))) },
    });
    return after;
  });
  if (updated) publishQuote(ctx, updated);
}

/** Handles one job. Returns false when nothing is due. */
export async function runExtractionJob(ctx: Ctx): Promise<boolean> {
  const job = await claim(ctx);
  if (!job) return false;
  const scope = ctx.scope(SYSTEM);
  const quote = await scope.update('quotes', { _id: job.quoteId }, { $set: { status: 'processing' } });
  publishQuote(ctx, quote);
  try {
    const reply = await callDocService(ctx, quote);
    await finish(ctx, job, quote, {
      status: 'review', currency: withCorrections(reply.currency),
      lines: reply.lines.map((l) => ({
        partNumber: l.partNumber,
        fields: Object.fromEntries(COST_FIELDS.map((f) => [f, withCorrections(l.fields[f])])) as QuoteLine['fields'],
      })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof UnreadableWorkbook || (error instanceof ServiceError && job.attempts >= MAX_FILE_ERRORS)) {
      // The buyer still gets a row to fill in by hand, so one bad file never blocks a comparison.
      const rfq = await getRfq(ctx, quote.rfqId);
      await finish(ctx, job, quote, {
        status: 'failed', extractionError: message, currency: emptyField<string>(),
        lines: rfq.lines.map((l) => ({
          partNumber: l.partNumber, fields: Object.fromEntries(COST_FIELDS.map((f) => [f, emptyField<number>()])) as QuoteLine['fields'],
        })),
      });
      return true;
    }
    // The service is down or slow. Keep the job for as long as it takes and back off, up to 30 seconds.
    const waitMs = Math.min(1000 * 2 ** (job.attempts - 1), 30_000);
    await ctx.db.collection('jobs').updateOne({ _id: job._id, attempts: job.attempts },
      { $set: { status: 'queued', runAfter: new Date(Date.now() + waitMs), lastError: message }, $unset: { leaseUntil: '' } });
    publishQuote(ctx, await scope.update('quotes', { _id: quote._id }, { $set: { status: 'queued' } }));
  }
  return true;
}
