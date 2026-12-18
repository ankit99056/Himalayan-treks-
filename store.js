'use strict';
/*
  Data store for Himalayan Treks.
  Two back ends with the same small API:
    - Supabase (hosted Postgres), used when SUPABASE_URL and SUPABASE_SERVICE_KEY are set
    - SQLite file (built in to Node), used otherwise, for local use and tests
  API (all async): select, insert, insertIgnore, update, remove
    where: { column: value }  or  { column: { gte|lt|ne|in|ilike: value } }, plus  or: [ {..}, {..} ]
*/
const path = require('node:path');
const fs = require('node:fs');

const NAME = /^[a-z_]+$/;
const chk = n => { if (!NAME.test(n)) throw new Error('bad name ' + n); return n; };

// ---------- SQLite ----------
function sqliteStore(dir) {
  const { DatabaseSync } = require('node:' + 'sqlite');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'himalayan.db'));
  db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS treks (id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, state TEXT NOT NULL, altitude_ft INTEGER, difficulty TEXT, season TEXT, days INTEGER, nights INTEGER, route TEXT, price_inr INTEGER, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS inquiries (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', trek_id INTEGER NOT NULL REFERENCES treks(id), month TEXT NOT NULL DEFAULT 'Not sure yet', message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'New', admin_note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT UNIQUE NOT NULL, email TEXT NOT NULL DEFAULT '', pass_salt TEXT NOT NULL, pass_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_inq_status ON inquiries(status);
CREATE INDEX IF NOT EXISTS idx_inq_created ON inquiries(created_at);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, inquiry_id TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_events_inq ON events(inquiry_id);
CREATE TABLE IF NOT EXISTS otps (id INTEGER PRIMARY KEY AUTOINCREMENT, purpose TEXT NOT NULL, target TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_otps_target ON otps(purpose, target);
CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, trek TEXT NOT NULL, rating INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reply TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE(user_id, trek));
CREATE INDEX IF NOT EXISTS idx_reviews_status ON reviews(status);
CREATE TABLE IF NOT EXISTS upcoming (k INTEGER PRIMARY KEY, title TEXT, tag TEXT, intro TEXT, start_date TEXT, end_date TEXT, reg_date TEXT, shown INTEGER NOT NULL DEFAULT 1);
`);
  for (const col of ['user_id INTEGER', 'start_date TEXT', 'people INTEGER', "travellers TEXT NOT NULL DEFAULT ''", "emergency_name TEXT NOT NULL DEFAULT ''", "emergency_phone TEXT NOT NULL DEFAULT ''", "medical TEXT NOT NULL DEFAULT ''", 'terms_at TEXT', 'terms_version TEXT', "pay_status TEXT NOT NULL DEFAULT 'Unpaid'", "pay_method TEXT NOT NULL DEFAULT ''", "pay_ref TEXT NOT NULL DEFAULT ''", 'pay_amount INTEGER', 'pay_at TEXT']) {
    try { db.exec('ALTER TABLE inquiries ADD COLUMN ' + col); } catch {}
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_inq_user ON inquiries(user_id)');
  const PK = { treks: 'id', upcoming: 'k' };
  function cond(where, args) {
    const parts = [];
    const one = (c, v) => {
      chk(c);
      if (v === null) return c + ' IS NULL';
      if (v && typeof v === 'object') {
        const [op, val] = Object.entries(v)[0];
        if (op === 'in') { if (!val.length) return '0'; val.forEach(x => args.push(x)); return c + ' IN (' + val.map(() => '?').join(',') + ')'; }
        args.push(op === 'ilike' ? '%' + String(val).replace(/[%_]/g, '') + '%' : val);
        return c + ({ gte: ' >= ?', lt: ' < ?', ne: ' <> ?', eq: ' = ?', ilike: ' LIKE ?' }[op] || (() => { throw new Error('bad op'); })());
      }
      args.push(v); return c + ' = ?';
    };
    for (const [k, v] of Object.entries(where || {})) {
      if (k === 'or') parts.push('(' + v.map(w => '(' + cond(w, args) + ')').join(' OR ') + ')');
      else parts.push(one(k, v));
    }
    return parts.join(' AND ') || '1';
  }
  const clean = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [chk(k), v === undefined ? null : v]));
  return {
    kind: 'sqlite',
    async init() {},
    async select(t, o = {}) {
      const args = [];
      let sql = 'SELECT ' + (o.cols ? o.cols.map(chk).join(',') : '*') + ' FROM ' + chk(t) + ' WHERE ' + cond(o.where, args);
      if (o.order) sql += ' ORDER BY ' + chk(o.order[0]) + (o.order[1] === 'desc' ? ' DESC' : ' ASC');
      if (o.limit) sql += ' LIMIT ' + Number(o.limit);
      return db.prepare(sql).all(...args);
    },
    async insert(t, row) {
      row = clean(row); const ks = Object.keys(row);
      const r = db.prepare('INSERT INTO ' + chk(t) + ' (' + ks.join(',') + ') VALUES (' + ks.map(() => '?').join(',') + ')').run(...ks.map(k => row[k]));
      return { ...row, ...(PK[t] ? {} : { id: Number(r.lastInsertRowid) }) };
    },
    async insertIgnore(t, rows) {
      for (const row of rows) { const r = clean(row), ks = Object.keys(r); db.prepare('INSERT OR IGNORE INTO ' + chk(t) + ' (' + ks.join(',') + ') VALUES (' + ks.map(() => '?').join(',') + ')').run(...ks.map(k => r[k])); }
    },
    async update(t, where, patch) {
      patch = clean(patch); const ks = Object.keys(patch), args = ks.map(k => patch[k]);
      db.prepare('UPDATE ' + chk(t) + ' SET ' + ks.map(k => k + ' = ?').join(', ') + ' WHERE ' + cond(where, args)).run(...args);
    },
    async remove(t, where) { const args = []; db.prepare('DELETE FROM ' + chk(t) + ' WHERE ' + cond(where, args)).run(...args); }
  };
}

// ---------- Supabase (PostgREST over HTTPS, no extra packages) ----------
function supabaseStore(url, key) {
  const base = url.replace(/\/+$/, '') + '/rest/v1/';
  const H = extra => ({ apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...extra });
  const lit = v => v === null ? 'null' : typeof v === 'string' && /[,()":]/.test(v) ? '"' + v.replace(/"/g, '\\"') + '"' : String(v);
  function filt(c, v) {
    chk(c);
    if (v === null) return [c, 'is.null'];
    if (v && typeof v === 'object') {
      const [op, val] = Object.entries(v)[0];
      if (op === 'in') return [c, 'in.(' + val.map(lit).join(',') + ')'];
      if (op === 'ilike') return [c, 'ilike.*' + val.replace(/[%*,()]/g, '') + '*'];
      if (!['gte', 'lt', 'ne', 'eq'].includes(op)) throw new Error('bad op');
      return [c, (op === 'ne' ? 'neq' : op) + '.' + val];
    }
    return [c, 'eq.' + v];
  }
  function qs(o) {
    const p = new URLSearchParams();
    if (o.cols) p.set('select', o.cols.map(chk).join(','));
    for (const [k, v] of Object.entries(o.where || {})) {
      if (k === 'or') p.append('or', '(' + v.map(w => { const [c, val] = filt(...Object.entries(w)[0]); return c + '.' + val; }).join(',') + ')');
      else { const [c, val] = filt(k, v); p.append(c, val); }
    }
    if (o.order) p.set('order', chk(o.order[0]) + '.' + (o.order[1] === 'desc' ? 'desc' : 'asc'));
    if (o.limit) p.set('limit', String(Number(o.limit)));
    return p.toString();
  }
  async function call(method, table, query, body, prefer) {
    const r = await fetch(base + chk(table) + (query ? '?' + query : ''), { method, headers: H(prefer ? { Prefer: prefer } : {}), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    if (!r.ok) { const e = new Error('Database error (' + r.status + '): ' + text.slice(0, 300)); e.status = r.status; throw e; }
    return text ? JSON.parse(text) : null;
  }
  const PK = { treks: 'id', upcoming: 'k' };
  return {
    kind: 'supabase',
    async init() { await call('GET', 'treks', 'select=id&limit=1'); }, // fails early if the tables are missing or the key is wrong
    select: (t, o = {}) => call('GET', t, qs(o)),
    async insert(t, row) { const r = await call('POST', t, '', row, 'return=representation'); return r[0]; },
    async insertIgnore(t, rows) { await call('POST', t, 'on_conflict=' + (PK[t] || 'id'), rows, 'resolution=ignore-duplicates,return=minimal'); },
    async update(t, where, patch) { await call('PATCH', t, qs({ where }), patch, 'return=minimal'); },
    async remove(t, where) { await call('DELETE', t, qs({ where }), undefined, 'return=minimal'); }
  };
}

function createStore(env, dataDir) {
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) return supabaseStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY);
  return sqliteStore(dataDir);
}
module.exports = { createStore, sqliteStore, supabaseStore };
