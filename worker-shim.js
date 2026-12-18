'use strict';
// Test helper: runs worker.js behind a small local server, with a stand-in for Cloudflare's asset hosting.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
(async () => {
  const { default: worker } = await import('./worker.js');
  const TYPES = { '.png': 'image/png', '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.webmanifest': 'application/manifest+json' };
  const ASSETS = { fetch: async rq => { const p = decodeURIComponent(new URL(rq.url).pathname); const f = path.join(__dirname, 'public', p); try { return new Response(fs.readFileSync(f), { status: 200, headers: { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' } }); } catch { return new Response('That page could not be found.', { status: 404 }); } } };
  const FIRST = /^(\/|\/index\.html|\/(upcoming|treks|banaras|reviews|about|faq|contact)\/?|\/admin\/?|\/api\/.*|\/robots\.txt|\/sitemap\.xml|\/healthz|\/apple-touch-icon\.png)$/; // same list as run_worker_first in wrangler.toml
  const env = { ...process.env, ASSETS };
  const pending = [];
  http.createServer((q, r) => {
    const chunks = []; q.on('data', c => chunks.push(c));
    q.on('end', async () => {
      const h = new Headers(); for (const [k, v] of Object.entries(q.headers)) h.set(k, String(v));
      h.set('cf-connecting-ip', q.socket.remoteAddress);
      const init = { method: q.method, headers: h }; if (!['GET', 'HEAD'].includes(q.method)) init.body = Buffer.concat(chunks);
      const rq = new Request('http://' + q.headers.host + q.url, init);
      const rs = FIRST.test(new URL(rq.url).pathname) ? await worker.fetch(rq, env, { waitUntil: p => pending.push(p) }) : await ASSETS.fetch(rq);
      void (0);
      const out = {}; rs.headers.forEach((v, k) => { out[k] = v; });
      const sc = rs.headers.getSetCookie ? rs.headers.getSetCookie() : []; if (sc.length) out['set-cookie'] = sc;
      r.writeHead(rs.status, out); r.end(Buffer.from(await rs.arrayBuffer()));
    });
  }).listen(Number(process.env.PORT), '127.0.0.1');
})();
