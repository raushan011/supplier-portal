import { hashPassword } from './auth';
import type { Database } from './db';
import type { Part, Supplier, SupplierState } from './types';

export const DEMO_PASSWORD = 'demo1234';
const supplier = (_id: string, name: string, country: string, state: SupplierState): Supplier =>
  ({ _id, name, country, state, updatedAt: new Date('2026-12-01T00:00:00Z') });

export const SUPPLIERS = [
  supplier('sup-aoki', 'Aoki Precision', 'Japan', 'Approved'),
  supplier('sup-baltic', 'Baltic Castings', 'Poland', 'Active'),
  supplier('sup-chola', 'Chola Forge', 'India', 'Candidate'),
  supplier('sup-delta', 'Delta Stampings', 'Mexico', 'Blocked'),
];
export const PART: Part = {
  _id: 'part-body', partNumber: 'BDY-1001', name: 'Concept body assembly', plant: 'Plant 1', commodity: 'Body in white',
  modelRevision: 'A',
  models: { optimised: 'car-concept.optimised.glb', original: 'car-concept.original.glb' },
  modelCredit: 'Car Concept by Eric Chadwick, © 2024 Darmstadt Graphics Group GmbH, CC BY 4.0, Khronos glTF Sample Assets',
};
const USERS = [
  { _id: 'user-buyer', email: 'buyer@demo.test', name: 'Bea Buyer', role: 'buyer' as const },
  { _id: 'user-manager', email: 'manager@demo.test', name: 'Max Manager', role: 'manager' as const },
  ...SUPPLIERS.map((s) => {
    const key = s._id.replace('sup-', '');
    return { _id: `user-${key}`, email: `${key}@demo.test`, name: `${s.name} (sales)`, role: 'supplier' as const, supplierId: s._id };
  }),
];

/** Safe to run on every start: it inserts what is missing and never overwrites. */
export async function seed(db: Database) {
  const passwordHash = hashPassword(DEMO_PASSWORD);
  for (const s of SUPPLIERS) await db.collection('suppliers').updateOne({ _id: s._id }, { $setOnInsert: s }, { upsert: true });
  for (const u of USERS) await db.collection('users').updateOne({ _id: u._id }, { $setOnInsert: { ...u, passwordHash } }, { upsert: true });
  await db.collection('parts').updateOne({ _id: PART._id }, { $setOnInsert: PART }, { upsert: true });
}
