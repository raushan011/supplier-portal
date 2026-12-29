import { conflict, forbidden } from './errors';
import type { Actor, RfqStatus, SupplierState } from './types';

type ActorRole = Actor['role'];
type Table<S extends string> = Record<S, Partial<Record<S, readonly ActorRole[]>>>;

/** Who may move a supplier from one state to another. Anything not listed is illegal. */
export const SUPPLIER_TRANSITIONS: Table<SupplierState> = {
  Candidate: { Approved: ['manager'], Blocked: ['manager'] },
  Approved: { Active: ['system'], Blocked: ['manager'] }, // Active only follows an approved award
  Active: { Blocked: ['manager'] },
  Blocked: { Candidate: ['manager'] }, // assumption: unblocking means being assessed again
};

export const RFQ_TRANSITIONS: Table<RfqStatus> = {
  draft: { pending_approval: ['buyer'] },
  pending_approval: { approved: ['manager'], draft: ['manager'] },
  approved: { sent: ['buyer'] },
  sent: { closed: ['system'] },
  closed: { award_pending: ['buyer'] },
  award_pending: { awarded: ['manager'], closed: ['manager'] },
  awarded: {},
};

/** Every state change goes through this check. */
export function assertTransition<S extends string>(table: Table<S>, what: string, from: S, to: S, role: ActorRole) {
  const allowed = table[from][to];
  if (!allowed) {
    const options = Object.keys(table[from]);
    throw conflict('ILLEGAL_TRANSITION',
      `${what} cannot move from ${from} to ${to}. ${options.length ? `From ${from} it can move to: ${options.join(', ')}.` : `${from} is final.`}`,
      { from, to, allowed: options });
  }
  if (!allowed.includes(role))
    throw forbidden(`${what} can move from ${from} to ${to} only by: ${allowed.join(', ')}`);
}

export const canBeInvited = (state: SupplierState) => state === 'Approved' || state === 'Active';
