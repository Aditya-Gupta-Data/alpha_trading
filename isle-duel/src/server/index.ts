import { fileURLToPath } from 'node:url';
import { startServer } from './server';

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';
const server = await startServer({
  port, host,
  dbPath: process.env.ISLE_DB ?? 'var/isle-duel.sqlite',
  clientDir: process.env.ISLE_CLIENT_DIR ?? fileURLToPath(new URL('../client', import.meta.url)),
});
console.log(`Isle Duel listening on http://${host}:${server.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => { void server.close().then(() => process.exit(0)); });
}
