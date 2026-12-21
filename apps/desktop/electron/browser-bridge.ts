import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  browserCardInput, getLibraryMetaDir, VisualBrewError, type VisualBrewCore,
} from '@visualbrew/core';

// The public key in the unpacked MV3 manifest fixes the ID across installations.
export const EXTENSION_ORIGIN = 'chrome-extension://jliaidlbmbkmgbpjcjkonncdlgoonkeo';
const LIMIT = 12 * 1024 * 1024;

function readToken(core: VisualBrewCore) {
  const file = path.join(getLibraryMetaDir(core.libraryPath), 'bridge-token');
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  }
  const token = fs.readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Invalid local pairing token');
  return token;
}

export async function startBrowserBridge(core: VisualBrewCore, onAdded: (id: string) => void) {
  const port = core.getConfig().http_bridge_port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid bridge port');
  const token = readToken(core);
  const expected = Buffer.from('Bearer ' + token);
  let stopped = false;
  const server = http.createServer({ requestTimeout: 15000 }, async (req, res) => {
    const send = (status: number, payload: object = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    };
    try {
      if (req.headers.host !== '127.0.0.1:' + port || req.headers.origin !== EXTENSION_ORIGIN) return send(403);
      res.setHeader('Access-Control-Allow-Origin', EXTENSION_ORIGIN);
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        return send(204);
      }
      const auth = Buffer.from(req.headers.authorization ?? '');
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return send(401);
      // Chromium can omit Origin on extension GETs. Use POST for the popup probe.
      if (req.url === '/v1/health' && (req.method === 'GET' || req.method === 'POST')) {
        return send(200, { ok: true });
      }
      if (req.method !== 'POST' || req.url !== '/v1/cards') return send(404);
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415);
      if (Number(req.headers['content-length']) > LIMIT) return send(413);
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > LIMIT) return send(413);
        chunks.push(chunk);
      }
      const input = await browserCardInput(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      if (!input) return send(400);
      if (stopped) return send(503);
      const record = await core.add(input);
      const id = record.card.frontmatter.id;
      if (!stopped) onAdded(id);
      send(200, { id });
    } catch (error) {
      send(error instanceof SyntaxError || error instanceof VisualBrewError && error.code === 'INVALID_ARGUMENT' ? 400 : 500);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    port,
    pairingCode: port + '.' + token,
    close() {
      stopped = true;
      server.close();
      server.closeAllConnections();
    },
  };
}
