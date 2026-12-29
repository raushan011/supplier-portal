import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Database } from './db';
import { HttpError, forbidden } from './errors';
import type { Actor, Role } from './types';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { actor: Actor } }
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}
function passwordMatches(password: string, stored: string) {
  const [salt = '', hash = ''] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, 'hex'));
}

const Claims = z.discriminatedUnion('role', [
  z.object({ id: z.string(), name: z.string(), role: z.enum(['buyer', 'manager']) }),
  z.object({ id: z.string(), name: z.string(), role: z.literal('supplier'), supplierId: z.string() }),
]);

/** Throws on a bad signature, an expired token or claims that are not one of our three roles. */
export function verifyToken(token: string, secret: string): Actor {
  return Claims.parse(jwt.verify(token, secret, { algorithms: ['HS256'] }));
}

export async function login(db: Database, secret: string, email: string, password: string) {
  const user = await db.collection('users').findOne({ email: email.toLowerCase() });
  if (!user || !passwordMatches(password, user.passwordHash))
    throw new HttpError(401, 'BAD_CREDENTIALS', 'Email or password is wrong');
  const claims = Claims.parse({ id: user._id, name: user.name, role: user.role, supplierId: user.supplierId });
  return { token: jwt.sign(claims, secret, { algorithm: 'HS256', expiresIn: '8h' }), user: claims };
}

export const authenticate = (secret: string) => (req: Request, _res: Response, next: NextFunction) => {
  try {
    req.actor = verifyToken((req.headers.authorization ?? '').replace(/^Bearer /, ''), secret);
  } catch { throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in first'); }
  next();
};

export const only = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!roles.includes(req.actor.role as Role)) throw forbidden(`Only for: ${roles.join(', ')}`);
  next();
};
