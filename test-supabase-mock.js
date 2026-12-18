'use strict';
// Runs test.js against a small in-memory imitation of Supabase's REST interface (PostgREST).
// This checks that the app builds correct Supabase requests. Run: node test-supabase-mock.js
const http = require('node:http');
const { spawn } = require('node:child_process');
const KEY = 'test-service-key';
const PK = { treks: 'id', upcoming: 'k', sessions: 'hash', inquiries: 'id', users: 'id', events: 'id', reviews: 'id', otps: 'id' };
const AUTO = { users: 1, events: 1, reviews: 1, otps: 1 };
const DEF = { inquiries: { email: '', month: 'Not sure yet', message: '', status: 'New', admin_note: '', travellers: '', emergency_name: '', emergency_phone: '', medical: '', pay_status: 'Unpaid', pay_method: '', pay_ref: '' }, users: { email: '' }, events: { detail: '' }, treks: { active: 1 }, upcoming: { shown: 1 } };
const NOT_NULL = { inquiries: ['id', 'name', 'phone', 'trek_id', 'created_at', 'updated_at'], users: ['name', 'phone', 'pass_salt', 'pass_hash', 'created_at'], sessions: ['hash', 'user_id', 'expires'], events: ['inquiry_id', 'actor', 'kind', 'at'], treks: ['id', 'slug', 'name', 'state'] };
const data = { treks: [], users: [], sessions: [], inquiries: [], events: [], upcoming: [], reviews: [], otps: [] };
const seq = { users: 0, events: 0, reviews: 0, otps: 0 };
const cmp = (a, b) => { const n = Number(b); return (typeof a === 'number' && !isNaN(n)) ? [a, n] : [String(a), String(b)]; };
function test(row, col, expr) {
  const v = row[col]; const i = expr.indexOf('.'), op = expr.slice(0, i), val = expr.slice(i + 1);
  if (op === 'is') return val === 'null' ? v == null : v != null;
  if (v == null) return false;
  if (op === 'eq') { const [x, y] = cmp(v, val); return x === y; }
  if (op === 'neq') { const [x, y] = cmp(v, val); return x !== y; }
  if (op === 'gte') { const [x, y] = cmp(v, val); return x >= y; }
  if (op === 'lt') { const [x, y] = cmp(v, val); return x < y; }
  if (op === 'in') { const list = val.slice(1, -1).split(',').map(s => s.replace(/^"|"$/g, '')); return list.some(s => cmp(v, s)[0] === cmp(v, s)[1]); }
  if (op === 'ilike') { const re = new RegExp('^' + val.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i'); return re.test(String(v)); }
  throw new Error('mock: unsupported operator ' + op);
}
function split(s) { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; }
function matcher(sp) {
  const conds = [];
  for (const [k, v] of sp) {
    if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
    if (k === 'or') { const parts = split(v.slice(1, -1)).map(p => { const i = p.indexOf('.'); return [p.slice(0, i), p.slice(i + 1)]; }); conds.push(r => parts.some(([c, e]) => test(r, c, e))); }
    else conds.push(r => test(r, k, v));
  }
  return r => conds.every(f => f(r));
}
const mock = http.createServer((req, res) => {
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'), send = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
    if (req.headers.apikey !== KEY || req.headers.authorization !== 'Bearer ' + KEY) return send(401, { message: 'Invalid API key' });
    const t = u.pathname.replace('/rest/v1/', ''); if (!data[t]) return send(404, { message: 'no table ' + t });
    const sp = [...u.searchParams.entries()], m = matcher(sp), prefer = req.headers.prefer || '';
    try {
      if (req.method === 'GET') {
        let rows = data[t].filter(m);
        const ord = u.searchParams.get('order'); if (ord) { const [c, d] = ord.split('.'); rows = rows.slice().sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (d === 'desc' ? -1 : 1)); }
        const lim = u.searchParams.get('limit'); if (lim) rows = rows.slice(0, Number(lim));
        const sel = u.searchParams.get('select'); if (sel && sel !== '*') { const cols = sel.split(','); rows = rows.map(r => Object.fromEntries(cols.map(c => [c, r[c] === undefined ? null : r[c]]))); }
        return send(200, rows);
      }
      if (req.method === 'POST') {
        const items = [].concat(JSON.parse(body)), out = [];
        for (const it of items) {
          const row = { ...(DEF[t] || {}), ...it };
          if (AUTO[t] && row[PK[t]] == null) row[PK[t]] = ++seq[t];
          for (const c of NOT_NULL[t] || []) if (row[c] == null) return send(400, { code: '23502', message: 'null value in column ' + c });
          const dup = data[t].find(r => r[PK[t]] === row[PK[t]] || (t === 'users' && r.phone === row.phone));
          if (dup) { if (prefer.includes('ignore-duplicates')) continue; return send(409, { code: '23505', message: 'duplicate key' }); }
          if (t === 'inquiries' && !data.treks.find(x => x.id === row.trek_id)) return send(409, { code: '23503', message: 'fk' });
          data[t].push(row); out.push(row);
        }
        return prefer.includes('return=representation') ? send(201, out) : send(201);
      }
      if (req.method === 'PATCH') { const patch = JSON.parse(body); const rows = data[t].filter(m); rows.forEach(r => Object.assign(r, patch)); return prefer.includes('return=representation') ? send(200, rows) : send(204); }
      if (req.method === 'DELETE') { data[t] = data[t].filter(r => !m(r)); if (t === 'users') { /* cascade */ } return send(204); }
    } catch (e) { return send(500, { message: e.message }); }
    send(405, {});
  });
});
mock.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, SUPABASE_URL: 'http://127.0.0.1:' + mock.address().port, SUPABASE_SERVICE_KEY: KEY, TEST_BACKEND: 'supabase' };
  const t = spawn(process.execPath, [require('node:path').join(__dirname, 'test.js')], { env, stdio: 'inherit' });
  t.on('exit', code => { console.log('(mock holds ' + data.treks.length + ' treks, ' + data.inquiries.length + ' bookings, ' + data.users.length + ' users)'); console.log('(Supabase request check: ' + (code === 0 ? 'passed' : 'FAILED') + ')'); mock.close(); process.exit(code); });
});
