import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startAppServer } from './appServer.ts';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';
const distDir = resolve(process.cwd(), 'dist');
const shouldServeStatic =
  process.env.SERVE_STATIC !== 'false' &&
  existsSync(join(distDir, 'index.html'));

startAppServer({
  port: PORT,
  host: HOST,
  staticDir: shouldServeStatic ? distDir : undefined,
}).then(({ port }) => {
  console.log(
    `[7colors server] Listening on http://localhost:${port}${shouldServeStatic ? ' (serving dist/)' : ''}`,
  );
});
