import { createServer } from 'node:http';
import { createApp } from './app';
import { loadConfig } from './config';
import { createContext } from './context';
import { runDeadlineJob } from './services/deadlines';
import { runExtractionJob } from './services/extraction';

/** Runs `work` again and again, never twice at once, and survives errors. Returns a stop function. */
function loop(name: string, everyMs: number, work: () => Promise<unknown>) {
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  let timer: NodeJS.Timeout;
  const tick = () => {
    current = (async () => {
      try { await work(); } catch (error) { console.error(`${name} failed`, error); }
      if (!stopped) timer = setTimeout(tick, everyMs);
    })();
  };
  tick();
  return async () => { stopped = true; clearTimeout(timer); await current; };
}

async function main() {
  const config = loadConfig();
  const ctx = await createContext(config);
  const server = createServer(createApp(ctx));
  const sockets = ctx.events.attach(server, config.jwtSecret);
  const stops = [
    loop('Deadline job', config.deadlinePollMs, () => runDeadlineJob(ctx)),
    loop('Extraction job', config.extractionPollMs, async () => { while (await runExtractionJob(ctx)); }),
  ];
  server.listen(config.port, () => console.log(`API on :${config.port}`));

  const shutdown = async () => {
    sockets.clients.forEach((socket) => socket.terminate());
    server.close();
    await Promise.all(stops.map((stop) => stop()));
    await ctx.db.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
main().catch((error) => { console.error(error); process.exit(1); });
