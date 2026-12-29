import { loadConfig } from './config';
import { Database } from './db';
import { seed } from './seedData';

(async () => {
  const { mongoUrl, dbName } = loadConfig();
  const db = await Database.connect(mongoUrl, dbName);
  await seed(db);
  await db.close();
  console.log('Seeded');
})().catch((error) => { console.error(error); process.exit(1); });
