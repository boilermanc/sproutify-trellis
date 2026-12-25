import type { Plugin } from 'vite';
import { Conflict, localStore, requestSchema } from './store.ts';
import { createMetaRehearsal } from './meta.ts';

// Only the loopback dev server can run fixtures. No production handler,
// database client, live scheduler, account secrets or model client.
export function autopilotPreview(store = localStore()): Plugin {
  const meta = createMetaRehearsal();
  return {
    name: 'trellis-local-autopilot',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const host = req.headers.host ?? '';
        const local = /^(127\.0\.0\.1|localhost):\d+$/.test(host)
          && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
        const [path, query] = (req.url ?? '/').split('?');
        if (path === '/' && (server.config.mode === 'autopilot' || new URLSearchParams(query).get('view') === 'autopilot')) {
          if (!local) { res.writeHead(403).end(); return; }
          res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'");
          const html = await server.transformIndexHtml('/', `<!doctype html>
            <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <title>Autopilot · Trellis local simulation</title><link rel="icon" href="/favicon.svg"></head>
            <body><div id="root"></div><script type="module" src="/scripts/autopilot/preview.tsx"></script></body></html>`);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
          return;
        }
        const setup = path === '/__autopilot/meta';
        if (!setup && path !== '/__autopilot') return next();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        const fail = (code: number, error: string) => res.writeHead(code).end(JSON.stringify({ error }));
        if (!local || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
          fail(403, 'Local access only.'); return;
        }
        try {
          if (req.method === 'GET') { res.end(JSON.stringify(setup ? meta.view() : store.read())); return; }
          if (req.method !== 'POST' || req.headers.origin !== 'http://' + host ||
            req.headers['content-type'] !== 'application/json') {
            fail(403, 'Expected a same-origin JSON decision.'); return;
          }
          let body = '';
          for await (const part of req.setEncoding('utf8')) {
            body += part;
            if (body.length > 4096) { fail(413, 'Decision too large.'); return; }
          }
          const input = JSON.parse(body);
          if (setup) { res.end(JSON.stringify(meta.decide(input))); return; }
          const parsed = requestSchema.safeParse(input);
          if (!parsed.success) { fail(400, 'Invalid simulation decision.'); return; }
          res.end(JSON.stringify(store.transact(parsed.data.revision, [parsed.data.action])));
        } catch (error) {
          if (error instanceof Conflict) fail(409, error.message);
          else if (error instanceof SyntaxError) fail(400, 'Unreadable JSON. Check the request and local queue.');
          else if (error instanceof Error && !('code' in error)) fail(400, error.message);
          else fail(500, 'Unable to access the local queue. Check file permissions.');
        }
      });
    },
  };
}
