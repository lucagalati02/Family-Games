/** The pack editor runs on its own, on this computer only, so the game never serves answers. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { preparePaths } from '../server/paths.ts';
import { isHostRequest } from '../server/app.ts';
import { checkPack, loadPack, savePack, type Pack } from '../pack/pack.ts';
import { build } from '../../scripts/build.mjs';

await build();
const { publicDir, packPath } = preparePaths();
const port = Number(process.env.EDITOR_PORT ?? 8081);

createServer(async (req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (!isHostRequest(req)) return json(403, { error: 'Only on this computer.' });
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path === '/api/pack' && req.method === 'GET') return json(200, loadPack(packPath));
  if (path === '/api/pack' && req.method === 'PUT') {
    if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'JSON only.' });
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 2_000_000) return json(413, { error: 'Too large.' });
    }
    try {
      const pack = JSON.parse(body) as Pack;
      const problems = checkPack(pack);
      if (problems.length) return json(422, { problems });
      savePack(packPath, pack);
      return json(200, { ok: true });
    } catch {
      return json(400, { error: 'That isn’t a pack.' });
    }
  }
  const file = path === '/' ? 'editor.html' : /^\/assets\/[\w.-]+$/.test(path) ? path.slice(1) : null;
  if (!file) return json(404, {});
  try {
    const data = await readFile(join(publicDir, file));
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html; charset=utf-8' : 'font/woff2';
    res.writeHead(200, { 'content-type': type });
    res.end(data);
  } catch {
    json(404, {});
  }
}).listen(port, '127.0.0.1', () => console.log(`Pack editor: http://localhost:${port}`));
