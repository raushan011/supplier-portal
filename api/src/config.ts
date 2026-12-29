export interface Config {
  port: number;
  mongoUrl: string;
  dbName: string;
  jwtSecret: string;
  docServiceUrl: string;
  filesDir: string;
  modelsDir: string;
  /** Lets staff move the simulated clock. Must be off in production. */
  simClock: boolean;
  deadlinePollMs: number;
  extractionPollMs: number;
}

export function loadConfig(env = process.env): Config {
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) throw new Error('JWT_SECRET is required');
  return {
    port: Number(env.PORT ?? 4000),
    mongoUrl: env.MONGO_URL ?? 'mongodb://localhost:27017/?replicaSet=rs0',
    dbName: env.DB_NAME ?? 'supplier_portal',
    jwtSecret,
    docServiceUrl: env.DOC_SERVICE_URL ?? 'http://localhost:8000',
    filesDir: env.FILES_DIR ?? './data/files',
    modelsDir: env.MODELS_DIR ?? '../models',
    simClock: env.ENABLE_SIM_CLOCK === 'true',
    deadlinePollMs: 5000,
    extractionPollMs: 1000,
  };
}
