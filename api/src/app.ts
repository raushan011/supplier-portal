import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { MongoServerError } from 'mongodb';
import multer from 'multer';
import { z } from 'zod';
import { authenticate, login, only } from './auth';
import type { Ctx } from './context';
import { HttpError, conflict } from './errors';
import * as awards from './services/awards';
import * as comments from './services/comments';
import { runDeadlineJob } from './services/deadlines';
import * as quotes from './services/quotes';
import * as rfqs from './services/rfqs';
import * as suppliers from './services/suppliers';
import { COST_FIELDS, type Actor } from './types';

const Id = z.string().regex(/^[\w-]{1,64}$/);
const Text = z.string().trim().min(1).max(2000);
const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const BidList = z.array(Id).max(20).transform((ids) => [...new Set(ids)]);
const Currency = z.enum(['EUR', 'USD', 'JPY', 'INR', 'CNY']);
const Decision = z.object({ approve: z.boolean(), reason: z.string().trim().max(2000).default('') })
  .refine((d) => d.approve || d.reason, 'Give a reason when rejecting');
const NewRfq = z.object({
  title: z.string().trim().min(1).max(200), partId: Id, quantity: z.number().int().positive(), currency: Currency,
  responseDays: z.number().int().min(1).max(90).default(21), bidList: BidList.default([]),
});
const Correction = z.discriminatedUnion('field', [
  z.object({ field: z.literal('currency'), value: Currency, note: z.string().max(500).optional() }),
  z.object({ field: z.enum(COST_FIELDS), partNumber: z.string().max(100), value: z.number().nonnegative(), note: z.string().max(500).optional() }),
]);
const Split = z.object({
  reason: Text,
  split: z.array(z.object({ supplierId: Id, share: z.number().int().min(1).max(100) })).min(1).max(5)
    .refine((s) => s.reduce((sum, x) => sum + x.share, 0) === 100, 'Shares must add up to 100')
    .refine((s) => new Set(s.map((x) => x.supplierId)).size === s.length, 'Name each supplier once'),
});
const Query = z.object({ supplierId: Id.optional() });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } }).single('file');

/** Routes validate input, check the role and call a service. None of them touches the database directly. */
export function createApp(ctx: Ctx) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  const id = (req: Request) => Id.parse(req.params.id);
  const isSupplier = (actor: Actor) => actor.role === 'supplier';

  app.get('/api/health', async (_req, res) => { await ctx.db.ping(); res.json({ ok: true }); });
  app.post('/api/login', async (req, res) => {
    const { email, password } = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    res.json(await login(ctx.db, ctx.config.jwtSecret, email, password));
  });

  app.use('/api', authenticate(ctx.config.jwtSecret));

  // Simulated clock
  app.get('/api/clock', (_req, res) => { res.json({ now: ctx.clock.now(), canMove: ctx.config.simClock }); });
  app.post('/api/clock/advance', only('buyer', 'manager'), async (req, res) => {
    if (!ctx.config.simClock) throw new HttpError(403, 'CLOCK_LOCKED', 'The simulated clock is turned off');
    const { hours } = z.object({ hours: z.number().positive().max(24 * 365) }).parse(req.body);
    const now = await ctx.clock.advance(hours * 3_600_000);
    await ctx.db.tx((session) => ctx.audit.append(session, req.actor, { action: 'clock.advanced', entity: 'clock', entityId: 'clock', data: { hours } }));
    const job = await runDeadlineJob(ctx);
    ctx.events.publish({ type: 'clock' });
    res.json({ now, ...job });
  });

  // Suppliers
  app.get('/api/suppliers', only('buyer', 'manager'), async (_req, res) => { res.json(await suppliers.listSuppliers(ctx)); });
  app.post('/api/suppliers/:id/state', only('manager'), async (req, res) => {
    const { to, reason } = z.object({ to: z.enum(['Candidate', 'Approved', 'Active', 'Blocked']), reason: Text }).parse(req.body);
    res.json(await suppliers.transitionSupplier(ctx, req.actor, id(req), to, reason));
  });

  // Parts and models
  app.get('/api/parts', only('buyer', 'manager'), async (_req, res) => { res.json(await ctx.db.collection('parts').find().toArray()); });
  app.get('/api/parts/:id', async (req, res) => { res.json(await rfqs.getPart(ctx, req.actor, id(req))); });
  app.get('/api/parts/:id/model', async (req, res) => {
    const part = await rfqs.getPart(ctx, req.actor, id(req));
    const variant = z.enum(['optimised', 'original']).default('optimised').parse(req.query.variant);
    const file = path.join(ctx.config.modelsDir, part.models[variant]);
    const { size } = statSync(file);
    res.set({ 'Content-Type': 'model/gltf-binary', 'Cache-Control': 'private, no-cache', ETag: `"${part.modelRevision}-${variant}-${size}"`, Vary: 'Authorization' });
    if (req.fresh) { res.status(304).end(); return; } // access is checked again, the bytes are not sent again
    res.set('Content-Length', String(size));
    createReadStream(file).pipe(res);
  });

  // RFQs
  app.get('/api/rfqs', async (req, res) => {
    res.json(await (isSupplier(req.actor) ? rfqs.listForSupplier : rfqs.listForStaff)(ctx, req.actor));
  });
  app.post('/api/rfqs', only('buyer'), async (req, res) => { res.status(201).json(await rfqs.createRfq(ctx, req.actor, NewRfq.parse(req.body))); });
  app.get('/api/rfqs/:id', async (req, res) => {
    if (isSupplier(req.actor)) { res.json(await rfqs.getForSupplier(ctx, req.actor, id(req))); return; }
    const [rfq, award] = await Promise.all([rfqs.getRfq(ctx, id(req)), awards.latestAward(ctx, id(req))]);
    res.json({ ...rfq, award });
  });
  app.put('/api/rfqs/:id/bid-list', only('buyer'), async (req, res) => {
    res.json(await rfqs.setBidList(ctx, req.actor, id(req), z.object({ bidList: BidList }).parse(req.body).bidList));
  });
  app.post('/api/rfqs/:id/submit', only('buyer'), async (req, res) => { res.json(await rfqs.submitForApproval(ctx, req.actor, id(req))); });
  app.post('/api/rfqs/:id/decision', only('manager'), async (req, res) => {
    const { approve, reason } = Decision.parse(req.body);
    res.json(await rfqs.decideBidList(ctx, req.actor, id(req), approve, reason));
  });
  app.post('/api/rfqs/:id/send', only('buyer'), async (req, res) => { res.json(await rfqs.sendRfq(ctx, req.actor, id(req))); });

  // Quotes
  app.get('/api/rfqs/:id/quotes', async (req, res) => {
    res.json(await quotes.listQuotes(ctx, req.actor, id(req), Query.parse(req.query).supplierId));
  });
  app.post('/api/rfqs/:id/quotes', only('supplier'), upload, async (req, res) => {
    const body = z.object({ leadTimeDays: z.coerce.number().int().min(1).max(730), note: z.string().max(2000).optional() }).parse(req.body);
    const file = req.file;
    // .xlsx is a zip archive, so it starts with "PK". The name is the sender's claim and proves nothing.
    if (!file || file.buffer.subarray(0, 2).toString('latin1') !== 'PK')
      throw new HttpError(400, 'NOT_A_WORKBOOK', 'Upload the cost breakdown as an .xlsx file');
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    res.status(202).json(await quotes.submitQuote(ctx, req.actor, id(req), { name, bytes: file.buffer, ...body }));
  });
  app.get('/api/quotes/:id', async (req, res) => { res.json(await quotes.getQuote(ctx, req.actor, id(req))); });
  app.post('/api/quotes/:id/corrections', only('buyer'), async (req, res) => { res.json(await quotes.correctField(ctx, req.actor, id(req), Correction.parse(req.body))); });
  app.post('/api/quotes/:id/confirm', only('buyer'), async (req, res) => { res.json(await quotes.confirmQuote(ctx, req.actor, id(req))); });
  app.get('/api/files/:id', async (req, res) => {
    const { file, bytes } = await ctx.files.read(ctx.scope(req.actor), id(req));
    res.attachment(file.name).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(bytes);
  });

  // Comments and pins
  app.get('/api/rfqs/:id/comments', async (req, res) => {
    res.json(await comments.listComments(ctx, req.actor, id(req), Query.parse(req.query).supplierId));
  });
  app.post('/api/rfqs/:id/comments', async (req, res) => {
    const input = z.object({
      supplierId: Id.optional(), text: Text,
      pin: z.object({ meshId: z.string().min(1).max(200), position: Vec3, normal: Vec3, modelRevision: z.string().max(100) }).optional(),
    }).parse(req.body);
    if (req.actor.role === 'system') throw new HttpError(403, 'FORBIDDEN', 'Not a user');
    res.status(201).json(await comments.addComment(ctx, req.actor, id(req), input));
  });

  // Awards
  app.post('/api/rfqs/:id/award', only('buyer'), async (req, res) => { res.status(201).json(await awards.recommendAward(ctx, req.actor, id(req), Split.parse(req.body))); });
  app.post('/api/rfqs/:id/award/decision', only('manager'), async (req, res) => {
    const { approve, reason } = Decision.parse(req.body);
    res.json(await awards.decideAward(ctx, req.actor, id(req), approve, reason));
  });

  // Supplier's own notifications, and the manager's audit log
  app.get('/api/notifications', only('supplier'), async (req, res) => { res.json(await ctx.scope(req.actor).find('notifications', {}, { createdAt: -1 })); });
  app.get('/api/audit', only('manager'), async (req, res) => {
    const { entityId, before } = z.object({ entityId: Id.optional(), before: z.coerce.number().int().optional() }).parse(req.query);
    res.json(await ctx.audit.list({ entityId }, before));
  });
  app.get('/api/audit/verify', only('manager'), async (_req, res) => { res.json(await ctx.audit.verify()); });

  app.use('/api', () => { throw new HttpError(404, 'NOT_FOUND', 'No such endpoint'); });
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(error); return; }
    const known = toHttpError(error);
    if (known.status >= 500) console.error(error);
    res.status(known.status).json({ error: { code: known.code, message: known.message, details: known.details } });
  });
  return app;
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (error instanceof z.ZodError)
    return new HttpError(400, 'INVALID_INPUT', error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  if (error instanceof multer.MulterError)
    return new HttpError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, error.code, error.message);
  if (error instanceof MongoServerError && error.code === 11000) return conflict('DUPLICATE', 'This already exists');
  if (error instanceof Error && 'status' in error && typeof error.status === 'number' && error.status < 500)
    return new HttpError(error.status, 'BAD_REQUEST', error.message); // malformed JSON and similar, from Express
  return new HttpError(500, 'INTERNAL', 'Something went wrong');
}
