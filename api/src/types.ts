export type Role = 'buyer' | 'manager' | 'supplier';
export type SupplierState = 'Candidate' | 'Approved' | 'Active' | 'Blocked';
export type RfqStatus =
  | 'draft' | 'pending_approval' | 'approved' | 'sent' | 'closed' | 'award_pending' | 'awarded';

/** Who is acting. `system` is used by background jobs only and can never come from a token. */
export type Actor =
  | { id: string; name: string; role: 'buyer' | 'manager' }
  | { id: string; name: string; role: 'supplier'; supplierId: string }
  | { id: 'system'; name: string; role: 'system' };
export const SYSTEM: Actor = { id: 'system', name: 'System', role: 'system' };

export interface User {
  _id: string; email: string; name: string; role: Role; supplierId?: string; passwordHash: string;
}
export interface Supplier {
  _id: string; name: string; country: string; state: SupplierState; updatedAt: Date;
}
export interface Part {
  _id: string; partNumber: string; name: string; plant: string; commodity: string;
  /** Pins are only valid against the revision they were placed on. */
  modelRevision: string;
  models: Record<'optimised' | 'original', string>;
  modelCredit: string;
}
export interface Rfq {
  _id: string; number: string; title: string; status: RfqStatus; currency: string;
  lines: { partId: string; partNumber: string; quantity: number }[];
  /** Embedded: at most a handful of suppliers, always read with the RFQ. */
  bidList: string[];
  responseDays: number;
  createdBy: string; createdAt: Date;
  approvedBy?: string; rejectionReason?: string;
  sentAt?: Date; deadline?: Date; reminderSentAt?: Date; closedAt?: Date;
}

/* ---- Supplier-owned collections: every document carries supplierId, and only Scope reads them ---- */
export interface Invitation {
  _id: string; rfqId: string; supplierId: string; invitedAt: Date; latestVersion: number; awardShare?: number;
}
export interface Flag { code: string; message: string; suggestion?: number }
export interface Correction<T> { value: T; by: string; at: Date; note?: string }
export interface ExtractedField<T> {
  value: T | null; confidence: number; header: string | null; cell: string | null;
  flags: Flag[];
  /** Kept beside the original value, oldest first. The original is never overwritten. */
  corrections: Correction<T>[];
}
export const COST_FIELDS = ['material', 'process', 'overhead', 'tooling', 'logistics', 'margin', 'total'] as const;
export type CostField = (typeof COST_FIELDS)[number];
export interface QuoteLine { partNumber: string; fields: Record<CostField, ExtractedField<number>> }
export type QuoteStatus = 'queued' | 'processing' | 'review' | 'failed' | 'confirmed';
/** One document per submitted version. Versions are never replaced. */
export interface Quote {
  _id: string; rfqId: string; supplierId: string; version: number; status: QuoteStatus;
  fileId: string; fileName: string; leadTimeDays: number; note?: string;
  submittedBy: string; receivedAt: Date;
  currency?: ExtractedField<string>; lines: QuoteLine[]; extractionError?: string;
  confirmedBy?: string; confirmedAt?: Date;
}
export interface StoredFile {
  _id: string; supplierId: string; rfqId: string; name: string; size: number; sha256: string; path: string; createdAt: Date;
}
export interface Pin {
  /** Name of the mesh node, plus a point and normal in that mesh's own local space. */
  meshId: string; position: [number, number, number]; normal: [number, number, number]; modelRevision: string;
}
export interface Comment {
  _id: string; rfqId: string; supplierId: string; text: string; pin?: Pin;
  authorId: string; authorName: string; authorRole: 'buyer' | 'manager' | 'supplier'; createdAt: Date;
}
export interface Notification {
  _id: string; supplierId: string; rfqId: string; kind: 'invited' | 'reminder' | 'closed' | 'awarded'; createdAt: Date;
}
export interface OwnedCollections {
  invitations: Invitation; quotes: Quote; files: StoredFile; comments: Comment; notifications: Notification;
}

export interface Award {
  _id: string; rfqId: string; status: 'pending' | 'approved' | 'rejected'; reason: string;
  split: { supplierId: string; quoteId: string; share: number }[];
  recommendedBy: string; recommendedAt: Date; decidedBy?: string; decidedAt?: Date;
}
export interface ExtractionJob {
  _id: string; quoteId: string; status: 'queued' | 'running' | 'done'; attempts: number;
  runAfter: Date; leaseUntil?: Date; lastError?: string;
}
export interface AuditEntry {
  _id: number; at: Date; recordedAt: Date; actorId: string; actorName: string; actorRole: string;
  action: string; entity: string; entityId: string; from?: string; to?: string; data?: Record<string, unknown>;
  prevHash: string; hash: string;
}
