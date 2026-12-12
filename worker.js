// Cloudflare Worker entry: runs the Himalayan Treks backend (server.js) on Cloudflare, with the data in Supabase.
// Static files (icons, app manifest, service worker, share image) are served by Cloudflare's asset hosting from ./public.
import { EventEmitter } from 'node:events';

let core = null;

async function boot(env, request) {
  if (core) return core;
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string') process.env[k] = v; // settings and secrets become process.env
  globalThis.__WORKER = true;
  const origin = new URL(request.url).origin;
  const text = async p => { const r = await env.ASSETS.fetch(new Request(origin + p, { redirect: 'follow' })); return r.ok ? await r.text() : ''; };
  globalThis.__SITE_HTML = await text('/index.html');
  globalThis.__ADMIN_HTML = await text('/admin.html');
  core = (await import('./server.js')).default;
  return core;
}

// Lets the existing request handler (written for Node) answer a Cloudflare Request.
function toNode(request, body, ip) {
  const headers = {};
  request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  delete headers['accept-encoding']; // Cloudflare compresses replies by itself
  const u = new URL(request.url);
  const req = new EventEmitter();
  Object.assign(req, { method: request.method, url: u.pathname + u.search, headers, socket: { remoteAddress: ip || 'unknown', encrypted: true }, destroy() {} });
  const on = req.on.bind(req); let started = false;
  req.on = (ev, fn) => {
    on(ev, fn);
    if (ev === 'end' && !started) { started = true; queueMicrotask(() => { if (body.length) req.emit('data', body); req.emit('end'); }); }
    return req;
  };
  let finish; const done = new Promise(r => { finish = r; });
  const res = {
    statusCode: 200, headersSent: false, _h: new Headers(),
    setHeader(k, v) { this._h.set(k, String(v)); },
    getHeader(k) { return this._h.get(k); },
    writeHead(code, h) {
      this.statusCode = code; this.headersSent = true;
      for (const [k, v] of Object.entries(h || {})) { if (Array.isArray(v)) v.forEach(x => this._h.append(k, String(x))); else this._h.set(k, String(v)); }
    },
    end(data) {
      const empty = [101, 204, 205, 304].includes(this.statusCode) || request.method === 'HEAD';
      finish(new Response(empty ? null : (data === undefined ? '' : data), { status: this.statusCode, headers: this._h }));
    }
  };
  return { req, res, done };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      const c = await boot(env, request);
      globalThis.__waitUntil = p => ctx.waitUntil(p);
      if (url.pathname === '/apple-touch-icon.png') return env.ASSETS.fetch(new Request(url.origin + '/icons/apple-touch-icon.png', request));
      if (url.pathname.startsWith('/api/')) await c.ready(); // connects to Supabase and adds any new treks (once per start)
      const body = ['GET', 'HEAD'].includes(request.method) ? new Uint8Array(0) : new Uint8Array(await request.arrayBuffer());
      const { req, res, done } = toNode(request, body, request.headers.get('cf-connecting-ip'));
      c.handle(req, res);
      return await done;
    } catch (e) {
      console.error(e && e.stack || e);
      return new Response(JSON.stringify({ error: 'Something went wrong.' }), { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
  }
};
