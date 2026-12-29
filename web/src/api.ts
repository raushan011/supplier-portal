/* Typed client for the Express API. */
export type Role = 'buyer' | 'manager' | 'supplier';
export interface Me { id: string; name: string; role: Role; supplierId?: string }
export type SupplierState = 'Candidate' | 'Approved' | 'Active' | 'Blocked';
export interface Supplier { _id: string; name: string; country: string; state: SupplierState }
export interface Part { _id: string; partNumber: string; name: string; plant: string; modelRevision: string; modelCredit: string }
export interface RfqLine { partId: string; partNumber: string; quantity: number }
export interface Award {
  _id: string; status: 'pending' | 'approved' | 'rejected'; reason: string; recommendedBy: string;
  split: { supplierId: string; share: number }[];
}
/** Staff see every field. Suppliers get a smaller document, so what they lack is optional here. */
export interface Rfq {
  _id: string; number: string; title: string; status: string; currency: string; lines: RfqLine[]; deadline?: string;
  bidList?: string[]; responseDays?: number; createdBy?: string; approvedBy?: string; rejectionReason?: string;
  invited?: number; responded?: number; award?: Award | null; latestVersion?: number; awardShare?: number;
}
export const COST_FIELDS = ['material', 'process', 'overhead', 'tooling', 'logistics', 'margin', 'total'] as const;
export type CostField = (typeof COST_FIELDS)[number];
export interface Flag { code: string; message: string; suggestion?: number }
export interface Extracted<T> {
  value: T | null; confidence: number; header: string | null; cell: string | null; flags: Flag[];
  corrections?: { value: T; by: string; at: string; note?: string }[];
}
export interface Quote {
  _id: string; rfqId: string; supplierId: string; version: number; fileId: string; fileName: string; leadTimeDays: number;
  note?: string; receivedAt: string; status: 'queued' | 'processing' | 'review' | 'failed' | 'confirmed';
  extractionError?: string; currency?: Extracted<string>; lines: { partNumber: string; fields: Record<CostField, Extracted<number>> }[];
}
export type Vec3 = [number, number, number];
export interface Pin { meshId: string; position: Vec3; normal: Vec3; modelRevision: string }
export interface Comment { _id: string; text: string; pin?: Pin; authorName: string; authorRole: Role; createdAt: string }
export interface Notification { _id: string; rfqId: string; kind: string; createdAt: string }
export interface AuditEntry {
  _id: number; at: string; actorName: string; action: string; entity: string; entityId: string; from?: string; to?: string;
  data?: Record<string, unknown>; hash: string;
}

export const effective = <T,>(field?: Extracted<T>): T | null => field?.corrections?.at(-1)?.value ?? field?.value ?? null;
export const isOpen = (field?: Extracted<unknown>) => Boolean(field?.flags.length && !field.corrections?.length);

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

/* sessionStorage is per tab, so a buyer and a supplier can be signed in side by side. */
const KEY = 'portal-session';
export interface Session { token: string; user: Me }
export const session = {
  get: (): Session | null => JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Session | null,
  set: (value: Session | null) => (value ? sessionStorage.setItem(KEY, JSON.stringify(value)) : sessionStorage.removeItem(KEY)),
};

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = session.get()?.token;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`/api${path}`, { ...init, headers });
  if (res.ok) return res;
  if (res.status === 401 && token) { session.set(null); window.location.assign('/'); }
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  throw new ApiError(res.status, body?.error?.code ?? 'NETWORK', body?.error?.message ?? 'The server did not answer');
}
export const get = <T,>(path: string) => request(path).then((r) => r.json() as Promise<T>);
const withBody = (method: string) => <T,>(path: string, body: unknown = {}) =>
  request(path, body instanceof FormData ? { method, body } : { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    .then((r) => r.json() as Promise<T>);
export const post = withBody('POST');
export const put = withBody('PUT');

export async function download(fileId: string, name: string) {
  const url = URL.createObjectURL(await (await request(`/files/${fileId}`)).blob());
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
