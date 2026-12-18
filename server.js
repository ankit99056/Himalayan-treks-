'use strict';
/*
  Himalayan Treks: website and backend in one app
  - Zero dependencies. Needs Node.js 22.5 or newer.
  - Data is kept in Supabase (set SUPABASE_URL and SUPABASE_SERVICE_KEY). Without them it uses a local SQLite file (DATA_DIR), which is fine for testing.
  - Serves the website (public/index.html) at / and the admin dashboard at /admin.
  - Stores trek inquiries/bookings, lets customers look up, change or cancel their own booking,
    and keeps trek prices that the website reads live.
*/
const IN_WORKER = !!globalThis.__WORKER; // true when running as a Cloudflare Worker (see worker.js)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createStore } = require('./store');

// ---------- settings (from environment) ----------
const PORT = Number(process.env.PORT) || 8787;
const DATA_DIR = process.env.DATA_DIR || (typeof __dirname === 'undefined' ? '.' : path.join(__dirname, 'data'));
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || ''; // leave empty: the website and API share one address, so no cross-site access is needed
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, ''); // e.g. https://www.yourdomain.in (used for Google and sharing links)
const NOTIFY_WEBHOOK_URL = process.env.NOTIFY_WEBHOOK_URL || '';
// Optional: a Google Apps Script web app that keeps every booking in a Google Sheet in your Google Drive (see google-drive/README.txt)
const SHEET_WEBHOOK_URL = process.env.SHEET_WEBHOOK_URL || '', SHEET_WEBHOOK_SECRET = process.env.SHEET_WEBHOOK_SECRET || '';
// payment details shown to customers (set these to your own; nothing is shown if empty)
const DEFAULT_BANK = 'Account name: Ankit Kumar\nBank: State Bank of India, Paliganj branch (code 7116)\nAccount number: 40804537352\nIFSC: SBIN0007116\nAccount type: Savings';
// Defaults are the owner's own details. Set UPI_ID or BANK_DETAILS to an empty value to hide one of them, or to your own value to replace it.
const UPI_ID = (process.env.UPI_ID ?? '9905617225@ptsbi').trim(), UPI_NAME = (process.env.UPI_NAME || 'Ankit Kumar').trim(), BANK_DETAILS = (process.env.BANK_DETAILS ?? DEFAULT_BANK).trim();
const ADVANCE_PERCENT = Math.min(100, Math.max(1, Number(process.env.ADVANCE_PERCENT) || 25)); // suggested advance; your team confirms the final amount
const TERMS_VERSION = 'v2-2026-12';
let ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim(); // spaces or a new line pasted by mistake are ignored
const ADMIN_PW_MISSING = IN_WORKER && !ADMIN_PASSWORD; // on Cloudflare a temporary password would differ on every server, so login is refused until you set one
if (!ADMIN_PASSWORD && !IN_WORKER) {
  ADMIN_PASSWORD = crypto.randomBytes(9).toString('base64url');
  console.log('\nADMIN_PASSWORD is not set. Using a temporary password for this run:\n  ' + ADMIN_PASSWORD + '\nSet ADMIN_PASSWORD in your environment to choose your own.\n');
}
const SECRET = process.env.TOKEN_SECRET || crypto.createHash('sha256').update('ht-secret|' + ADMIN_PASSWORD).digest('hex');

const PAY_STATUSES = ['Unpaid', 'Submitted', 'Verified', 'Rejected'];
const STATUSES = ['New', 'Contacted', 'Confirmed', 'Paid', 'Completed', 'Cancelled'];
const MONTHS = ['Not sure yet', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------- database ----------
const store = createStore(process.env, DATA_DIR);
const first = async (t, where) => (await store.select(t, { where, limit: 1 }))[0] || null;
const TREK_SEED = [
    [1, 'kedarkantha', 'Kedarkantha', 'Uttarakhand', 12500, 'Easy to moderate', 'Dec to Apr', 6, 5, 'Varanasi to Varanasi', 8999],
    [2, 'hampta-pass', 'Hampta Pass', 'Himachal Pradesh', 14100, 'Moderate', 'Jun to Sep', 4, 3, 'Manali to Manali', null],
    [3, 'valley-of-flowers', 'Valley of Flowers', 'Uttarakhand', 11500, 'Easy to moderate', 'Jul to Sep', 5, 4, 'Haridwar to Haridwar', null],
    [4, 'kedarnath', 'Kedarnath', 'Uttarakhand', 11755, 'Moderate', 'May to Oct', 4, 3, 'Haridwar to Haridwar', null],
    [5, 'triund', 'Triund', 'Himachal Pradesh', 9350, 'Easy', 'Mar to Jun, Sep to Nov', 2, 1, 'McLeod Ganj to McLeod Ganj', null],
    [6, 'patalsu-peak', 'Patalsu Peak', 'Himachal Pradesh', 13845, 'Moderate', 'May to Jun, Sep to Oct', 3, 2, 'Manali to Manali', null],
    [7, 'beas-kund', 'Beas Kund', 'Himachal Pradesh', 12300, 'Easy to moderate', 'May to Jun, Sep to Oct', 4, 3, 'Manali to Manali', null],
    [8, 'brahmatal', 'Brahmatal', 'Uttarakhand', 12250, 'Easy to moderate', 'Dec to Mar', 5, 4, 'Kathgodam to Kathgodam', null],
    [9, 'kuari-pass', 'Kuari Pass', 'Uttarakhand', 12516, 'Easy to moderate', 'Dec to Apr, Sep to Nov', 5, 4, 'Haridwar to Haridwar', null],
    [10, 'dayara-bugyal', 'Dayara Bugyal', 'Uttarakhand', 11800, 'Easy to moderate', 'Apr to Jun, Sep to Mar', 4, 3, 'Dehradun to Dehradun', null],
    [11, 'nag-tibba', 'Nag Tibba', 'Uttarakhand', 9915, 'Easy', 'Oct to Jun', 2, 1, 'Dehradun to Dehradun', null],
    [12, 'manali-strangers-trip', 'Manali Strangers Trip', 'Himachal Pradesh', 6700, 'Easy', 'Dec to Feb', 5, 4, 'Varanasi to Varanasi', 8999],
  [13, 'roopkund', 'Roopkund', 'Uttarakhand', 15750, 'Moderate to difficult', 'May to Jun, Sep to Oct', 8, 7, 'Kathgodam to Kathgodam', null],
  [14, 'har-ki-dun', 'Har Ki Dun', 'Uttarakhand', 11700, 'Easy to moderate', 'Apr to Jun, Sep to Nov', 7, 6, 'Dehradun to Dehradun', null],
  [15, 'chadar', 'Chadar', 'Ladakh', 11150, 'Difficult', 'Jan to Feb', 9, 8, 'Leh to Leh', null]
].map(r => ({ id: r[0], slug: r[1], name: r[2], state: r[3], altitude_ft: r[4], difficulty: r[5], season: r[6], days: r[7], nights: r[8], route: r[9], price_inr: r[10], active: 1 }));

// ---------- helpers ----------
const now = () => new Date().toISOString();
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const digits = v => String(v == null ? '' : v).replace(/\D/g, '');
const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://api.open-meteo.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
// the website: the page learns the API address from the address it is opened on
let SITE = '<!doctype html><title>Himalayan Treks</title><p>The website file public/index.html is missing.';
try { SITE = (IN_WORKER ? String(globalThis.__SITE_HTML || '') : fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8')).replace("var API_BASE='';", 'var API_BASE=location.origin;'); } catch (e) { console.log('Warning: public/index.html not found.'); }
const seoTags = SITE_URL ? '<link rel="canonical" href="' + SITE_URL + '/"><meta property="og:url" content="' + SITE_URL + '/"><meta property="og:image" content="' + SITE_URL + '/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:image" content="' + SITE_URL + '/og.png">' : '';
SITE = SITE.replace('<!--SEO-->', seoTags);
// Pages that have their own web address (these go in the sitemap for Google)
const PAGES = {
  '/': { t: null, d: null, p: '1.0' },
  '/upcoming': { t: 'Upcoming Trips from Varanasi | Himalayan Treks', d: 'See the next group trips from Varanasi: dates, price, what is included and how to register.', p: '0.9' },
  '/treks': { t: 'Himalayan Treks from Varanasi | Trek Itineraries, Maps and Weather', d: 'Day-wise itineraries, route maps, weather and costs for Himalayan treks organised from Varanasi.', p: '0.9' },
  '/banaras': { t: 'Explore Banaras (Varanasi) 1 to 4 Day Packages | Himalayan Treks', d: 'Explore Banaras with 1, 2, 3 or 4 day packages. Stay, food, travel and a local guide, with a day-wise schedule and route map.', p: '0.8' },
  '/reviews': { t: 'Rating and Review | Himalayan Treks', d: 'Read what trekkers say about Himalayan Treks and share your own rating and review.', p: '0.6' },
  '/about': { t: 'About Himalayan Treks | A Journey of Faith and Adventure', d: 'Himalayan Treks is a Varanasi based company that organises safe, friendly group treks in the Indian Himalayas.', p: '0.6' },
  '/faq': { t: 'Trek Help and FAQ | Himalayan Treks', d: 'Answers about fitness, packing, safety, payment and booking for our group treks.', p: '0.6' },
  '/contact': { t: 'Contact Himalayan Treks | Varanasi', d: 'Call or WhatsApp Himalayan Treks on +91 9905617225 or write to himalayantrekss@gmail.com.', p: '0.7' }
};
const escA = x => String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const pageCache = {};
function pageHtml(p) {
  if (pageCache[p]) return pageCache[p];
  let h = SITE; const pg = PAGES[p];
  if (p !== '/' && pg) {
    h = h.replace(/<title>[^<]*<\/title>/, '<title>' + escA(pg.t) + '</title>')
      .replace(/(<meta name="description" content=")[^"]*(")/, '$1' + escA(pg.d) + '$2')
      .replace(/(<meta property="og:title" content=")[^"]*(")/, '$1' + escA(pg.t) + '$2')
      .replace(/(<meta property="og:description" content=")[^"]*(")/, '$1' + escA(pg.d) + '$2');
    if (SITE_URL) h = h.split('<link rel="canonical" href="' + SITE_URL + '/">').join('<link rel="canonical" href="' + SITE_URL + p + '">').split('<meta property="og:url" content="' + SITE_URL + '/">').join('<meta property="og:url" content="' + SITE_URL + p + '">');
  }
  return (pageCache[p] = { html: h, gz: zlib.gzipSync(h, { level: 9 }), etag: '"' + crypto.createHash('sha1').update(h).digest('hex').slice(0, 20) + '"' });
}
const baseUrl = req => SITE_URL || ((IN_WORKER || TRUST_PROXY) && /^[a-z0-9.-]+(:\d+)?$/i.test(req.headers.host || '') ? ((req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() === 'http' ? 'http' : 'https') + '://' + req.headers.host : '');
const SITE_BUILT = new Date().toISOString().slice(0, 10);
let OG = null; try { if (!IN_WORKER) OG = fs.readFileSync(path.join(__dirname, 'public', 'og.png')); } catch {}
// files that make the website installable as a phone app (PWA)
const APP_FILES = {};
for (const [url, file, type, cache] of [
  ['/manifest.webmanifest', 'manifest.webmanifest', 'application/manifest+json; charset=utf-8', 'no-cache'],
  ['/sw.js', 'sw.js', 'application/javascript; charset=utf-8', 'no-cache'],
  ['/icons/icon-192.png', 'icons/icon-192.png', 'image/png', 'public, max-age=604800'],
  ['/icons/icon-512.png', 'icons/icon-512.png', 'image/png', 'public, max-age=604800'],
  ['/icons/icon-maskable-512.png', 'icons/icon-maskable-512.png', 'image/png', 'public, max-age=604800'],
  ['/apple-touch-icon.png', 'icons/apple-touch-icon.png', 'image/png', 'public, max-age=604800']
]) { try { if (!IN_WORKER) APP_FILES[url] = { data: fs.readFileSync(path.join(__dirname, 'public', file)), type, cache }; } catch {} }
const NOT_FOUND_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found – Himalayan Treks</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f2a47;color:#fff;font:18px/1.6 system-ui,sans-serif;text-align:center;padding:20px}a{color:#fff;background:#d9561e;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;margin-top:14px}</style></head><body><div><h1>This page could not be found</h1><p>The trail you are looking for does not exist.</p><a href="/">Back to Himalayan Treks</a></div></body></html>';

const UPCOMING_SEED = [{ k: 11, title: 'Manali Strangers Trip in New Year 2027', tag: 'Travel with Strangers... Return with Friends',
  intro: 'Start the New Year with strangers, mountains, friendship and unforgettable memories!', start_date: '2027-01-09', end_date: '2027-01-13', reg_date: '2026-12-25', shown: 1 }];
// ----- one-time codes (OTP) -----
const OTP_TEST_ECHO = process.env.OTP_TEST_ECHO === '1'; // tests only: returns the code in the reply. NEVER set this on the live website.
const OTP_TTL = 600000, OTP_COOLDOWN = Number(process.env.OTP_COOLDOWN_MS || 45000), OTP_TRIES = 5;
const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const maskTarget = (ch, t) => ch === 'email' ? t.split('@')[0].slice(0, 1) + '***@' + t.split('@')[1] : '******' + String(t).slice(-4);
const otpHash = (purpose, target, code) => crypto.createHmac('sha256', SECRET).update(purpose + '|' + target + '|' + code).digest('hex');
const signTicket = o => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return b + '.' + crypto.createHmac('sha256', SECRET).update('ticket|' + b).digest('base64url'); };
function readTicket(t, purpose) {
  const [b, s] = String(t || '').split('.'); if (!b || !s) return null;
  if (!sameText(crypto.createHmac('sha256', SECRET).update('ticket|' + b).digest('base64url'), s)) return null;
  try { const o = JSON.parse(Buffer.from(b, 'base64url').toString()); return o.p === purpose && o.x > Date.now() ? o : null; } catch { return null; }
}
function otpChannels() {
  const e = process.env;
  return { phone: OTP_TEST_ECHO || !!(e.FAST2SMS_API_KEY || (e.MSG91_AUTHKEY && e.MSG91_TEMPLATE_ID)), email: OTP_TEST_ECHO || !!((e.RESEND_API_KEY || e.BREVO_API_KEY) && e.EMAIL_FROM) };
}
async function postJson(url, headers, body) {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 15000);
  try { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal }); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {} return { ok: r.ok, j, text }; }
  finally { clearTimeout(tm); }
}
// returns true (sent), false (the provider refused) or null (no provider is set up)
async function deliverOtp(channel, target, code) {
  const e = process.env;
  try {
    if (channel === 'email') {
      const from = (e.EMAIL_FROM || '').trim(), subject = 'Your Himalayan Treks verification code';
      const text = 'Your Himalayan Treks verification code is ' + code + '.\nIt is valid for 10 minutes. Please do not share it with anyone.\nIf you did not ask for this code, you can ignore this email.';
      if (e.RESEND_API_KEY && from) return (await postJson('https://api.resend.com/emails', { Authorization: 'Bearer ' + e.RESEND_API_KEY }, { from, to: [target], subject, text })).ok;
      if (e.BREVO_API_KEY && from) {
        const mm = /^(.*)<(.+)>$/.exec(from), sender = mm ? { name: mm[1].trim().replace(/"/g, '') || 'Himalayan Treks', email: mm[2].trim() } : { name: 'Himalayan Treks', email: from };
        return (await postJson('https://api.brevo.com/v3/smtp/email', { 'api-key': e.BREVO_API_KEY }, { sender, to: [{ email: target }], subject, textContent: text })).ok;
      }
      return null;
    }
    if (e.FAST2SMS_API_KEY) { const r = await postJson('https://www.fast2sms.com/dev/bulkV2', { authorization: e.FAST2SMS_API_KEY }, { route: 'otp', variables_values: code, numbers: target }); return r.ok && !!(r.j && r.j.return === true); }
    if (e.MSG91_AUTHKEY && e.MSG91_TEMPLATE_ID) {
      const r = await postJson('https://control.msg91.com/api/v5/otp?' + new URLSearchParams({ template_id: e.MSG91_TEMPLATE_ID, mobile: '91' + target, otp: code, otp_expiry: '10', otp_length: '6', realTimeResponse: '1' }), { authkey: e.MSG91_AUTHKEY }, {});
      return r.ok && !!(r.j && r.j.type === 'success');
    }
    return null;
  } catch (err) { console.log('OTP delivery error:', err && err.message); return false; }
}
async function issueOtp(purpose, channel, target) {
  const old = (await store.select('otps', { where: { purpose, target }, limit: 1 }))[0];
  if (old && Date.now() - old.created < OTP_COOLDOWN) return { err: 429, msg: 'Please wait ' + Math.ceil((OTP_COOLDOWN - (Date.now() - old.created)) / 1000) + ' seconds before asking for a new code.' };
  if (limited('otp|' + purpose + '|' + target, 5, 3600000)) return { err: 429, msg: 'Too many codes were requested. Please try again after an hour.' };
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  if (!OTP_TEST_ECHO) {
    const ok = await deliverOtp(channel, target, code);
    if (ok === null) return { err: 503, msg: 'Sending ' + (channel === 'email' ? 'email' : 'SMS') + ' codes is not set up yet. Please try the other option or message us on WhatsApp at +91 9905617225.' };
    if (!ok) return { err: 502, msg: 'We could not send the code right now. Please try again in a minute.' };
  }
  await store.remove('otps', { expires: { lt: Date.now() } });
  await store.remove('otps', { purpose, target });
  await store.insert('otps', { purpose, target, code_hash: otpHash(purpose, target, code), attempts: 0, expires: Date.now() + OTP_TTL, created: Date.now() });
  return { ok: true, dev_code: OTP_TEST_ECHO ? code : undefined };
}
async function checkOtp(purpose, target, code) {
  const row = (await store.select('otps', { where: { purpose, target }, limit: 1 }))[0];
  if (!row || row.expires < Date.now()) { if (row) await store.remove('otps', { purpose, target }); return { code: 400, msg: 'This code has expired. Please ask for a new code.' }; }
  if (!sameText(otpHash(purpose, target, String(code || '').replace(/\D/g, '')), row.code_hash)) {
    const left = OTP_TRIES - row.attempts - 1;
    if (left <= 0) { await store.remove('otps', { purpose, target }); return { code: 429, msg: 'Too many wrong codes. Please ask for a new code.' }; }
    await store.update('otps', { id: row.id }, { attempts: row.attempts + 1 });
    return { code: 400, msg: 'That code is not correct. ' + left + ' ' + (left > 1 ? 'tries' : 'try') + ' left.' };
  }
  await store.remove('otps', { purpose, target });
  return null;
}
function signupFields(b) {
  const name = clean(b.name, 80), phone = digits(b.phone).slice(-10), email = clean(b.email, 120).toLowerCase(), pw = String(b.password || ''), channel = b.channel === 'email' ? 'email' : 'phone';
  if (name.length < 2) return { error: 'Please enter your name.' };
  if (phone.length !== 10) return { error: 'Please enter a 10-digit phone number.' };
  if (email && !emailOk(email)) return { error: 'Please enter a valid email address.' };
  if (channel === 'email' && !email) return { error: 'Please enter your email address to get the code by email.' };
  if (pw.length < 8 || pw.length > 100) return { error: 'Password must be at least 8 characters.' };
  return { name, phone, email, pw, channel };
}
async function findUser(id) {
  if (!id) return null;
  if (id.includes('@')) return emailOk(id.toLowerCase()) ? await first('users', { email: id.toLowerCase() }) : null;
  const ph = digits(id).slice(-10); return ph.length === 10 ? await first('users', { phone: ph }) : null;
}
const REVIEW_EXTRA = ['Banaras tour', 'Himalayan Treks (overall)'];
const shortName = n => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); return w.length > 1 ? w[0] + ' ' + w[w.length - 1][0].toUpperCase() + '.' : (w[0] || 'Traveller'); };
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
function send(res, code, body, type, extra) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const h = {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
  if (ALLOWED_ORIGIN) Object.assign(h, {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  });
  if (extra) Object.assign(h, extra);
  h['Vary'] = h['Vary'] ? h['Vary'] + ', Accept-Encoding' : 'Accept-Encoding';
  if (/^text\/html/.test(h['Content-Type'])) Object.assign(h, { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': CSP });
  res.writeHead(code, h);
  res.end(data);
}
const fail = (res, code, msg) => send(res, code, { error: msg });

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 20000) { reject(Object.assign(new Error('Request too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}

// simple in-memory rate limiter
const hits = new Map();
function limited(key, max, windowMs) {
  const t = Date.now(); let h = hits.get(key);
  if (!h || h.reset < t) h = { n: 0, reset: t + windowMs };
  h.n++; hits.set(key, h);
  return h.n > max;
}
if (!IN_WORKER) setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, 60000).unref();
function clientIp(req) {
  if (TRUST_PROXY) { const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (f) return f; }
  return req.socket.remoteAddress || 'unknown';
}

// admin tokens (HMAC signed, 12 hours)
function makeToken() {
  const p = Buffer.from(JSON.stringify({ exp: Date.now() + 12 * 3600e3 })).toString('base64url');
  return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
}
function isAdmin(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || ''); if (!m) return false;
  const [p, sig] = m[1].split('.'); if (!p || !sig) return false;
  const good = crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
  if (!sameText(sig, good)) return false;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString()).exp > Date.now(); } catch { return false; }
}

// ----- customer accounts: password hashing and cookie sessions -----
const SESSION_DAYS = 14;
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }
function checkPw(pw, salt, hash) { return sameText(hashPw(pw, salt), hash); }
const sidHash = sid => crypto.createHash('sha256').update(sid).digest('hex');
function cookieOf(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); }
  return '';
}
function isHttps(req) { return !!req.socket.encrypted || (TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'); }
function sessionCookie(req, value, maxAge) { return 'ht_sid=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (isHttps(req) ? '; Secure' : ''); }
async function currentUser(req) {
  const sid = cookieOf(req, 'ht_sid'); if (!/^[A-Za-z0-9_-]{30,80}$/.test(sid)) return null;
  const s = await first('sessions', { hash: sidHash(sid) });
  if (!s) return null;
  if (Number(s.expires) < Date.now()) { await store.remove('sessions', { hash: sidHash(sid) }); return null; }
  const r = await first('users', { id: s.user_id });
  if (!r) return null;
  return { id: r.id, name: r.name, phone: r.phone, email: r.email };
}
async function startSession(req, res, userId, body, code) {
  const sid = crypto.randomBytes(32).toString('base64url');
  await store.insert('sessions', { hash: sidHash(sid), user_id: userId, expires: Date.now() + SESSION_DAYS * 86400e3 });
  send(res, code || 200, body, null, { 'Set-Cookie': sessionCookie(req, sid, SESSION_DAYS * 86400) });
}
if (!IN_WORKER) setInterval(() => { store.remove('sessions', { expires: { lt: Date.now() } }).catch(() => {}); }, 3600e3).unref();

// bookings are joined with their trek (name and price) here, so the same code works on any database
async function withTrek(rows) {
  const ts = new Map((await store.select('treks')).map(t => [t.id, t]));
  return rows.map(r => ({ ...r, trek_name: (ts.get(r.trek_id) || {}).name, trek_price: (ts.get(r.trek_id) || {}).price_inr }));
}
const getInq = async id => (await withTrek(await store.select('inquiries', { where: { id }, limit: 1 })))[0] || null;
function parseTravellers(t) { try { const v = JSON.parse(t || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
const totalOf = r => (r.trek_price != null && r.people) ? r.trek_price * r.people : null;
const advanceOf = r => { const t = totalOf(r); return t == null ? null : Math.min(t, Math.ceil(t * ADVANCE_PERCENT / 100)); };
const publicView = r => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, trek: r.trek_id, trek_name: r.trek_name, month: r.month, message: r.message, status: r.status, created_at: r.created_at, updated_at: r.updated_at , start_date: r.start_date || '', people: r.people || 1, travellers: parseTravellers(r.travellers), emergency_name: r.emergency_name || '', emergency_phone: r.emergency_phone || '', medical: r.medical || '', pay_status: r.pay_status || 'Unpaid', pay_method: r.pay_method || '', pay_ref: r.pay_ref || '', pay_amount: r.pay_amount == null ? null : r.pay_amount, price_per_person: r.trek_price == null ? null : r.trek_price, total_inr: totalOf(r), advance_inr: advanceOf(r), terms_at: r.terms_at || '' });
const adminView = r => ({ ...publicView(r), admin_note: r.admin_note });
const logEvent = (id, actor, kind, detail) => store.insert('events', { inquiry_id: id, actor, kind, detail: String(detail || '').slice(0, 500), at: now() });

async function newId(preferred) {
  const taken = async id => !!(await first('inquiries', { id }));
  if (/^HT\d{6}$/.test(preferred || '') && !(await taken(preferred))) return preferred;
  for (let i = 0; i < 30; i++) { const id = 'HT' + crypto.randomInt(100000, 1000000); if (!(await taken(id))) return id; }
  throw new Error('Could not create an id');
}

async function validateFields(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) { out.name = clean(b.name, 80); if (out.name.length < 2) return { error: 'Please enter your name.' }; }
  if (!partial || b.phone !== undefined) { out.phone = digits(b.phone).slice(-10); if (out.phone.length !== 10) return { error: 'Please enter a 10-digit phone number.' }; }
  if (b.email !== undefined || !partial) { out.email = clean(b.email, 120); if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) return { error: 'Please enter a valid email address.' }; }
  if (b.trek !== undefined || !partial) {
    const t = await first('treks', { id: Number(b.trek) });
    if (!t || !t.active) return { error: 'Please choose a valid trek.' }; out.trek_id = t.id;
  }
  if (b.month !== undefined || !partial) out.month = MONTHS.includes(b.month) ? b.month : 'Not sure yet';
  if (b.message !== undefined || !partial) out.message = clean(b.message, 1000);
  return { ok: out };
}

const GENDERS = ['Male', 'Female', 'Other'];
function validateBooking(b) {
  const out = {};
  const sd = String(b.start_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sd) || isNaN(Date.parse(sd + 'T00:00:00Z'))) return { error: 'Please choose your preferred start date.' };
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), max = new Date(Date.now() + 5.5 * 3600e3 + 800 * 864e5).toISOString().slice(0, 10);
  if (sd < today) return { error: 'The start date cannot be in the past.' }; if (sd > max) return { error: 'Please choose a nearer start date.' };
  out.start_date = sd;
  const tv = Array.isArray(b.travellers) ? b.travellers : [];
  if (tv.length < 1 || tv.length > 10) return { error: 'Please add between 1 and 10 travellers.' };
  out.travellers = [];
  for (let i = 0; i < tv.length; i++) {
    const t = tv[i] || {}, name = clean(t.name, 80), age = Math.round(Number(t.age)), gender = GENDERS.includes(t.gender) ? t.gender : '';
    if (name.length < 2) return { error: 'Please enter the full name of traveller ' + (i + 1) + '.' };
    if (!Number.isFinite(age) || age < 5 || age > 90) return { error: 'Please enter a valid age for traveller ' + (i + 1) + '.' };
    if (!gender) return { error: 'Please choose the gender of traveller ' + (i + 1) + '.' };
    const idType = ['Aadhaar', 'Passport', 'Voter ID', 'Driving licence', 'Other'].includes(t.id_type) ? t.id_type : '';
    out.travellers.push({ name, age, gender, id_type: idType, id_no: clean(t.id_no, 30), city: clean(t.city, 60) });
  }
  out.people = out.travellers.length;
  out.emergency_name = clean(b.emergency_name, 80); out.emergency_phone = digits(b.emergency_phone).slice(-10);
  if (out.emergency_name.length < 2 || out.emergency_phone.length !== 10) return { error: 'Please enter an emergency contact name and a 10-digit phone number.' };
  out.medical = clean(b.medical, 600);
  if (b.terms_accepted !== true) return { error: 'Please accept the terms and conditions to book.' };
  return { ok: out };
}

// On Cloudflare a background job must be handed to waitUntil or it is cut off when the reply is sent
const keep = p => { try { if (globalThis.__waitUntil) globalThis.__waitUntil(p); } catch {} return p; };
function sheetSync(id, event) {
  if (!SHEET_WEBHOOK_URL) return;
  keep((async () => {
    try {
      const r = await getInq(id); if (!r) return;
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 15000);
      const booking = { id: r.id, created_at: r.created_at, updated_at: r.updated_at, event, status: r.status, name: r.name, phone: r.phone, email: r.email, trek: r.trek_name, month: r.month, start_date: r.start_date || '', people: r.people || '', travellers: r.travellers || '', emergency_name: r.emergency_name || '', emergency_phone: r.emergency_phone || '', medical: r.medical || '', message: r.message || '', pay_status: r.pay_status, pay_method: r.pay_method, pay_ref: r.pay_ref, pay_amount: r.pay_amount == null ? '' : r.pay_amount, pay_at: r.pay_at || '', terms_version: r.terms_version || '', admin_note: r.admin_note || '' };
      await fetch(SHEET_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ secret: SHEET_WEBHOOK_SECRET, event, booking }), signal: ctl.signal }).catch(() => {});
      clearTimeout(tm);
    } catch {}
  })());
}
function customerSync(id, name, phone, email, created_at) {
  if (!SHEET_WEBHOOK_URL) return;
  keep((async () => {
    try {
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 15000);
      await fetch(SHEET_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ secret: SHEET_WEBHOOK_SECRET, event: 'signup', customer: { id: 'C' + id, created_at, name, phone, email } }), signal: ctl.signal }).catch(() => {});
      clearTimeout(tm);
    } catch {}
  })());
}
function notify(text) {
  if (!NOTIFY_WEBHOOK_URL) return;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  keep(fetch(NOTIFY_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: ctl.signal })
    .catch(() => {}).finally(() => clearTimeout(t)));
}

const csvCell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method === 'HEAD' ? 'GET' : req.method;
  if (m === 'OPTIONS') return send(res, 204, '');
  const ip = clientIp(req);
  let g;

  if (m === 'GET' && (p === '/index.html' || PAGES[p.length > 1 ? p.replace(/\/+$/, '') : p])) {
    const pc = pageHtml(p === '/index.html' ? '/' : (p.length > 1 ? p.replace(/\/+$/, '') : p));
    const h = { 'Cache-Control': 'no-cache', 'ETag': pc.etag };
    if (req.headers['if-none-match'] === pc.etag) return send(res, 304, '', 'text/html; charset=utf-8', h);
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { h['Content-Encoding'] = 'gzip'; return send(res, 200, pc.gz, 'text/html; charset=utf-8', h); }
    return send(res, 200, pc.html, 'text/html; charset=utf-8', h);
  }
  if (m === 'GET' && p === '/robots.txt') { const bu = baseUrl(req); return send(res, 200, 'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n' + (bu ? '\nSitemap: ' + bu + '/sitemap.xml\n' : ''), 'text/plain; charset=utf-8'); }
  if (m === 'GET' && p === '/sitemap.xml') {
    const base = baseUrl(req);
    if (!base) return send(res, 404, NOT_FOUND_PAGE, 'text/html; charset=utf-8');
    const urls = Object.keys(PAGES).map(k => '<url><loc>' + base + (k === '/' ? '/' : k) + '</loc><lastmod>' + SITE_BUILT + '</lastmod><changefreq>' + (k === '/' || k === '/upcoming' ? 'weekly' : 'monthly') + '</changefreq><priority>' + PAGES[k].p + '</priority></url>').join('');
    return send(res, 200, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + urls + '</urlset>\n', 'application/xml; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
  }
  if (m === 'GET' && p === '/og.png' && OG) return send(res, 200, OG, 'image/png', { 'Cache-Control': 'public, max-age=86400' });
  if (m === 'GET' && p === '/favicon.ico') return send(res, 204, '');
  if (m === 'GET' && APP_FILES[p]) { const f = APP_FILES[p]; return send(res, 200, f.data, f.type, { 'Cache-Control': f.cache }); }
  if (m === 'GET' && p === '/healthz') return send(res, 200, { ok: true });
  if (m === 'GET' && p === '/admin') return send(res, 200, IN_WORKER ? (globalThis.__ADMIN_HTML || '<!doctype html><meta charset="utf-8"><title>Admin</title><p style="font:16px system-ui;padding:24px">The admin page file is missing. Upload <b>public/admin.html</b> to your GitHub repository and deploy again.') : fs.readFileSync(path.join(__dirname, 'public', 'admin.html')), 'text/html; charset=utf-8', { 'X-Robots-Tag': 'noindex, nofollow' });

  // ----- customer accounts: every sign up, login and password reset is confirmed with a one-time code (OTP) by SMS or email -----
  if (m === 'GET' && p === '/api/auth/channels') return send(res, 200, otpChannels());
  if (m === 'POST' && p === '/api/auth/signup/start') {
    if (limited('otpip|' + ip, 20, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const f = signupFields(await readJson(req)); if (f.error) return fail(res, 400, f.error);
    if (await first('users', { phone: f.phone })) return fail(res, 409, 'An account with this phone number already exists. Please log in.');
    if (f.email && await first('users', { email: f.email })) return fail(res, 409, 'An account with this email already exists. Please log in.');
    const target = f.channel === 'email' ? f.email : f.phone, r = await issueOtp('signup', f.channel, target);
    if (r.err) return fail(res, r.err, r.msg);
    return send(res, 200, { sent: true, channel: f.channel, to: maskTarget(f.channel, target), expires_in: OTP_TTL / 1000, dev_code: r.dev_code });
  }
  if (m === 'POST' && p === '/api/auth/signup/verify') {
    if (limited('otpv|' + ip, 40, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req), f = signupFields(b); if (f.error) return fail(res, 400, f.error);
    if (await first('users', { phone: f.phone })) return fail(res, 409, 'An account with this phone number already exists. Please log in.');
    if (f.email && await first('users', { email: f.email })) return fail(res, 409, 'An account with this email already exists. Please log in.');
    const bad = await checkOtp('signup', f.channel === 'email' ? f.email : f.phone, b.code); if (bad) return fail(res, bad.code, bad.msg);
    const salt = crypto.randomBytes(16).toString('hex');
    const r = await store.insert('users', { name: f.name, phone: f.phone, email: f.email, pass_salt: salt, pass_hash: hashPw(f.pw, salt), created_at: now() });
    customerSync(Number(r.id), f.name, f.phone, f.email, now());
    return startSession(req, res, Number(r.id), { user: { name: f.name, phone: f.phone, email: f.email } }, 201);
  }
  if (m === 'POST' && p === '/api/auth/login/start') {
    const b = await readJson(req), id = String(b.id || b.phone || '').trim(), pw = String(b.password || '');
    if (limited('login|' + ip, 15, 600000) || limited('loginp|' + id.toLowerCase(), 8, 600000)) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    const u = await findUser(id);
    const ok = u ? checkPw(pw, u.pass_salt, u.pass_hash) : (hashPw(pw, 'x'.repeat(32)), false);
    if (!ok) return fail(res, 401, 'Phone number, email or password is not correct.');
    const ch = { phone: maskTarget('phone', u.phone) }; if (u.email) ch.email = maskTarget('email', u.email);
    return send(res, 200, { ticket: signTicket({ u: u.id, p: 'login', x: Date.now() + 600000 }), channels: ch });
  }
  if (m === 'POST' && p === '/api/auth/login/send') {
    if (limited('otpip|' + ip, 20, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req), t = readTicket(b.ticket, 'login'); if (!t) return fail(res, 401, 'Your login session expired. Please start again.');
    const u = await first('users', { id: t.u }); if (!u) return fail(res, 401, 'Your login session expired. Please start again.');
    const channel = b.channel === 'email' && u.email ? 'email' : 'phone', target = channel === 'email' ? u.email : u.phone;
    const r = await issueOtp('login', channel, target); if (r.err) return fail(res, r.err, r.msg);
    return send(res, 200, { sent: true, channel, to: maskTarget(channel, target), expires_in: OTP_TTL / 1000, dev_code: r.dev_code });
  }
  if (m === 'POST' && p === '/api/auth/login/verify') {
    if (limited('otpv|' + ip, 40, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req), t = readTicket(b.ticket, 'login'); if (!t) return fail(res, 401, 'Your login session expired. Please start again.');
    const u = await first('users', { id: t.u }); if (!u) return fail(res, 401, 'Your login session expired. Please start again.');
    const bad = await checkOtp('login', b.channel === 'email' && u.email ? u.email : u.phone, b.code); if (bad) return fail(res, bad.code, bad.msg);
    return startSession(req, res, u.id, { user: { name: u.name, phone: u.phone, email: u.email } });
  }
  if (m === 'POST' && p === '/api/auth/reset/start') {
    if (limited('otpip|' + ip, 20, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req), channel = b.channel === 'email' ? 'email' : 'phone', u = await findUser(String(b.id || '').trim());
    const target = u ? (channel === 'email' ? u.email : u.phone) : '';
    let dev;
    if (target) { const r = await issueOtp('reset', channel, target); if (r.err) return fail(res, r.err, r.msg); dev = r.dev_code; }
    return send(res, 200, { sent: true, channel, message: 'If an account with these details exists, we have sent a code.', dev_code: target ? dev : undefined });
  }
  if (m === 'POST' && p === '/api/auth/reset/verify') {
    if (limited('otpv|' + ip, 40, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req), channel = b.channel === 'email' ? 'email' : 'phone', u = await findUser(String(b.id || '').trim());
    const target = u ? (channel === 'email' ? u.email : u.phone) : '';
    if (!target) return fail(res, 400, 'That code is not correct.');
    const bad = await checkOtp('reset', target, b.code); if (bad) return fail(res, bad.code, bad.msg);
    return send(res, 200, { reset_ticket: signTicket({ u: u.id, p: 'reset', h: String(u.pass_hash).slice(0, 12), x: Date.now() + 600000 }) });
  }
  if (m === 'POST' && p === '/api/auth/reset/finish') {
    if (limited('otpv|' + ip, 40, 3600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req), t = readTicket(b.reset_ticket, 'reset'), np = String(b.new_password || '');
    if (!t) return fail(res, 401, 'This reset link expired. Please start again.');
    if (np.length < 8 || np.length > 100) return fail(res, 400, 'Password must be at least 8 characters.');
    const u = await first('users', { id: t.u });
    if (!u || String(u.pass_hash).slice(0, 12) !== t.h) return fail(res, 401, 'This reset link was already used. Please start again.');
    const salt = crypto.randomBytes(16).toString('hex');
    await store.update('users', { id: u.id }, { pass_salt: salt, pass_hash: hashPw(np, salt) });
    await store.remove('sessions', { user_id: u.id }); // log out every device
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/auth/logout') {
    const sid = cookieOf(req, 'ht_sid'); if (sid) await store.remove('sessions', { hash: sidHash(sid) });
    return send(res, 200, { ok: true }, null, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }
  if (m === 'GET' && p === '/api/auth/me') {
    const u = await currentUser(req); return send(res, 200, { user: u ? { name: u.name, phone: u.phone, email: u.email } : null });
  }
  if (m === 'POST' && p === '/api/auth/password') {
    const u = await currentUser(req); if (!u) return fail(res, 401, 'Please log in first.');
    if (limited('pw|' + u.id, 8, 600000)) return fail(res, 429, 'Too many attempts. Please try again later.');
    const b = await readJson(req); const cur = await first('users', { id: u.id }), np = String(b.new_password || '');
    if (!checkPw(String(b.password || ''), cur.pass_salt, cur.pass_hash)) return fail(res, 401, 'Your current password is not correct.');
    if (np.length < 8 || np.length > 100) return fail(res, 400, 'New password must be at least 8 characters.');
    const salt = crypto.randomBytes(16).toString('hex');
    await store.update('users', { id: u.id }, { pass_salt: salt, pass_hash: hashPw(np, salt) });
    const keep = sidHash(cookieOf(req, 'ht_sid'));
    await store.remove('sessions', { user_id: u.id, hash: { ne: keep } }); // log out other devices
    return send(res, 200, { ok: true });
  }
  if (m === 'GET' && p === '/api/my/bookings') {
    const u = await currentUser(req); if (!u) return fail(res, 401, 'Please log in first.');
    return send(res, 200, (await withTrek(await store.select('inquiries', { where: { user_id: u.id }, order: ['created_at', 'desc'] }))).map(publicView));
  }

  // ----- public -----
  if (m === 'GET' && p === '/api/upcoming') {
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, await store.select('upcoming', { cols: ['k', 'title', 'tag', 'intro', 'start_date', 'end_date', 'reg_date', 'shown'], order: ['start_date', 'asc'] }));
  }
  // ----- reviews (customers write, the team approves, everyone reads) -----
  if (m === 'GET' && p === '/api/reviews') {
    res.setHeader('Cache-Control', 'no-store');
    const rows = await store.select('reviews', { where: { status: 'approved' }, order: ['created_at', 'desc'], limit: 500 });
    const dist = [0, 0, 0, 0, 0]; rows.forEach(r => { if (r.rating >= 1 && r.rating <= 5) dist[r.rating - 1]++; });
    const total = dist.reduce((a, b) => a + b, 0), avg = total ? dist.reduce((a, c, i) => a + c * (i + 1), 0) / total : 0;
    const u = await currentUser(req);
    const mine = u ? (await store.select('reviews', { where: { user_id: u.id }, order: ['created_at', 'desc'] })).map(r => ({ id: r.id, trek: r.trek, rating: r.rating, title: r.title, body: r.body, status: r.status, created_at: r.created_at })) : [];
    return send(res, 200, { count: total, avg: Math.round(avg * 10) / 10, dist, loggedIn: !!u, mine,
      reviews: rows.map(r => ({ id: r.id, name: shortName(r.name), trek: r.trek, rating: r.rating, title: r.title, body: r.body, reply: r.reply || '', created_at: r.created_at })) });
  }
  if (m === 'POST' && p === '/api/reviews') {
    const u = await currentUser(req); if (!u) return fail(res, 401, 'Please log in to write a review.');
    if (limited('rev|' + u.id, 6, 3600000) || limited('revip|' + ip, 20, 3600000)) return fail(res, 429, 'Too many reviews. Please try again later.');
    const b = await readJson(req);
    const rating = Number(b.rating), trek = clean(b.trek, 80), title = clean(b.title, 80), body = clean(b.body, 1000);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(res, 400, 'Please choose 1 to 5 stars.');
    const names = (await store.select('treks', { cols: ['name'] })).map(x => x.name).concat(REVIEW_EXTRA);
    if (!names.includes(trek)) return fail(res, 400, 'Please choose a trek or tour from the list.');
    if (body.length < 20) return fail(res, 400, 'Please write at least 20 characters about your experience.');
    if (await first('reviews', { user_id: u.id, trek })) return fail(res, 409, 'You have already reviewed this one. Thank you!');
    await store.insert('reviews', { user_id: u.id, name: clean(u.name, 60), trek, rating, title, body, status: 'pending', reply: '', created_at: now() });
    return send(res, 200, { ok: true, status: 'pending' });
  }
  if (m === 'GET' && p === '/api/treks') {
    return send(res, 200, await store.select('treks', { cols: ['id', 'slug', 'name', 'state', 'altitude_ft', 'difficulty', 'season', 'days', 'nights', 'route', 'price_inr'], where: { active: 1 }, order: ['id', 'asc'] }));
  }
  if (m === 'POST' && p === '/api/inquiries') {
    if (limited('new|' + ip, Number(process.env.RATE_NEW_PER_10MIN) || 12, 600000)) return fail(res, 429, 'Too many requests. Please try again later.');
    const b = await readJson(req);
    if (clean(b.website, 50)) return send(res, 201, { id: 'HT000000' }); // hidden spam trap field
    const v = await validateFields(b, false); if (v.error) return fail(res, 400, v.error);
    const f = v.ok, id = await newId(clean(b.id, 8)), t = now();
    let bk = null;
    if (b.booking === true) { const vb = validateBooking(b); if (vb.error) return fail(res, 400, vb.error); bk = vb.ok; if (!b.month || !MONTHS.includes(b.month)) f.month = MONTHS[Number(bk.start_date.slice(5, 7))]; }
    await store.insert('inquiries', { id, name: f.name, phone: f.phone, email: f.email, trek_id: f.trek_id, month: f.month, message: f.message, status: 'New', admin_note: '', created_at: t, updated_at: t,
      user_id: ((await currentUser(req)) || {}).id || null, start_date: bk ? bk.start_date : null, people: bk ? bk.people : 1, travellers: bk ? JSON.stringify(bk.travellers) : '',
      emergency_name: bk ? bk.emergency_name : '', emergency_phone: bk ? bk.emergency_phone : '', medical: bk ? bk.medical : '', terms_at: bk ? t : null, terms_version: bk ? TERMS_VERSION : null });
    await logEvent(id, 'customer', 'created', bk ? 'Booking received: ' + bk.people + ' traveller(s), start ' + bk.start_date + ', terms ' + TERMS_VERSION + ' accepted' : 'Inquiry received');
    const trek = (await first('treks', { id: f.trek_id })).name;
    sheetSync(id, bk ? 'booking' : 'inquiry');
    notify((bk ? 'New trek booking ' : 'New trek inquiry ') + id + ': ' + f.name + ', ' + f.phone + ', ' + trek + ', ' + (bk ? bk.start_date + ', ' + bk.people + ' traveller(s)' : f.month));
    return send(res, 201, bk ? publicView((await getInq(id))) : { id });
  }
  if (m === 'GET' && p === '/api/config/payment') return send(res, 200, { upi_id: UPI_ID, upi_name: UPI_NAME, bank: BANK_DETAILS, advance_percent: ADVANCE_PERCENT, terms_version: TERMS_VERSION });
  if (m === 'POST' && (g = /^\/api\/inquiries\/(HT\d{6})\/payment$/i.exec(p))) {
    if (limited('pay|' + ip, 15, 600000)) return fail(res, 429, 'Too many requests. Please try again later.');
    const id = g[1].toUpperCase(), b = await readJson(req);
    const r = (await getInq(id));
    if (!r || r.phone !== digits(b.phone).slice(-10)) return fail(res, 404, 'No booking found with that ID and phone number.');
    if (r.status === 'Cancelled') return fail(res, 409, 'This booking is cancelled.');
    if (r.pay_status === 'Verified') return fail(res, 409, 'Your payment is already confirmed. Please message us on WhatsApp for anything else.');
    const total = totalOf(r); if (total == null) return fail(res, 409, 'The price for this trek is not confirmed yet. Our team will tell you the price and how to pay.');
    const method = ['UPI', 'Bank transfer'].includes(b.method) ? b.method : ''; if (!method) return fail(res, 400, 'Please choose how you paid.');
    const ref = clean(b.reference, 40); if (!/^[A-Za-z0-9-]{6,30}$/.test(ref)) return fail(res, 400, 'Please enter the transaction or UTR number from your payment (6 to 30 letters and numbers).');
    const amount = Math.round(Number(b.amount)); if (!Number.isFinite(amount) || amount < 1 || amount > total) return fail(res, 400, 'Please enter the amount you paid (not more than the total of Rs ' + total + ').');
    await store.update('inquiries', { id }, { pay_status: 'Submitted', pay_method: method, pay_ref: ref, pay_amount: amount, pay_at: now(), updated_at: now() });
    await logEvent(id, 'customer', 'payment', 'Payment details sent: Rs ' + amount + ' by ' + method + ', ref ' + ref);
    sheetSync(id, 'payment');
    notify('Payment details for booking ' + id + ' (' + r.name + '): Rs ' + amount + ' by ' + method + ', ref ' + ref + '. Please check your bank or UPI app and mark it Verified in the dashboard.');
    return send(res, 200, publicView((await getInq(id))));
  }
  if (m === 'POST' && p === '/api/inquiries/lookup') {
    if (limited('look|' + ip, 20, 600000)) return fail(res, 429, 'Too many requests. Please try again later.');
    const b = await readJson(req);
    const r = await getInq(clean(b.id, 10).toUpperCase());
    if (!r || r.phone !== digits(b.phone).slice(-10)) return fail(res, 404, 'No booking found with that ID and phone number.');
    return send(res, 200, publicView(r));
  }
  if ((g = /^\/api\/inquiries\/(HT\d{6})(\/cancel)?$/i.exec(p)) && (m === 'PATCH' || (m === 'POST' && g[2]))) {
    if (limited('edit|' + ip, 20, 600000)) return fail(res, 429, 'Too many requests. Please try again later.');
    const id = g[1].toUpperCase(), b = await readJson(req);
    const r = (await getInq(id));
    if (!r || r.phone !== digits(b.phone).slice(-10)) return fail(res, 404, 'No booking found with that ID and phone number.');
    if (r.status === 'Cancelled') return fail(res, 409, 'This booking is already cancelled.');
    if (g[2]) {
      await store.update('inquiries', { id }, { status: 'Cancelled', updated_at: now() });
      await logEvent(id, 'customer', 'cancelled', 'Cancelled by customer');
      sheetSync(id, 'cancelled');
      notify('Booking ' + id + ' was cancelled by the customer (' + r.name + ', ' + r.phone + ').');
    } else {
      if (!['New', 'Contacted'].includes(r.status)) return fail(res, 409, 'This booking is already confirmed. Please contact us on WhatsApp to change it.');
      const v = await validateFields({ ...b, phone: r.phone }, true); if (v.error) return fail(res, 400, v.error);
      const f = v.ok, cur = { ...r, ...f };
      await store.update('inquiries', { id }, { name: cur.name, email: cur.email, trek_id: cur.trek_id, month: cur.month, message: cur.message, updated_at: now() });
      sheetSync(id, 'customer edit');
      await logEvent(id, 'customer', 'edited', 'Details changed by customer');
    }
    return send(res, 200, publicView((await getInq(id))));
  }

  // ----- admin -----
  if (m === 'POST' && p === '/api/admin/login') {
    if (limited('login|' + ip, 10, 600000)) return fail(res, 429, 'Too many attempts. Please wait and try again.');
    if (ADMIN_PW_MISSING) return fail(res, 503, 'The admin password is not set. In Cloudflare open your Worker, Settings, Variables and Secrets, add a secret named ADMIN_PASSWORD, then Deploy.');
    const b = await readJson(req);
    if (!sameText(crypto.createHash('sha256').update(String(b.password || '').trim()).digest('hex'), crypto.createHash('sha256').update(ADMIN_PASSWORD).digest('hex'))) return fail(res, 401, 'Wrong password.');
    return send(res, 200, { token: makeToken() });
  }
  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return fail(res, 401, 'Please sign in.');
    if (m === 'GET' && p === '/api/admin/users') {
      const us = await store.select('users', { cols: ['id', 'name', 'phone', 'email', 'created_at'], order: ['id', 'desc'] });
      const cnt = {}; (await store.select('inquiries', { cols: ['user_id'] })).forEach(x => { if (x.user_id != null) cnt[x.user_id] = (cnt[x.user_id] || 0) + 1; });
      return send(res, 200, us.map(u => ({ ...u, bookings: cnt[u.id] || 0 })));
    }
    if (m === 'POST' && (g = /^\/api\/admin\/users\/(\d+)\/reset-password$/.exec(p))) {
      const b = await readJson(req), np = String(b.new_password || '');
      if (np.length < 8 || np.length > 100) return fail(res, 400, 'New password must be at least 8 characters.');
      if (!(await first('users', { id: Number(g[1]) }))) return fail(res, 404, 'User not found.');
      const salt = crypto.randomBytes(16).toString('hex');
      await store.update('users', { id: Number(g[1]) }, { pass_salt: salt, pass_hash: hashPw(np, salt) });
      await store.remove('sessions', { user_id: Number(g[1]) });
      return send(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/admin/inquiries') {
      const st = clean(url.searchParams.get('status'), 20), q = clean(url.searchParams.get('q'), 60);
      const where = {};
      if (STATUSES.includes(st)) where.status = st;
      if (q) { const l = q.replace(/[%_*,():"\\]/g, ''); if (l) where.or = ['name', 'phone', 'id', 'email'].map(c => ({ [c]: { ilike: l } })); }
      const rows = await withTrek(await store.select('inquiries', { where, order: ['created_at', 'desc'], limit: 500 }));
      return send(res, 200, rows.map(adminView));
    }
    if (m === 'GET' && p === '/api/admin/stats') {
      const all = await store.select('inquiries', { cols: ['status', 'trek_id', 'created_at'] });
      const treks = await store.select('treks', { cols: ['id', 'name'], order: ['id', 'asc'] });
      const since = new Date(Date.now() - 7 * 864e5).toISOString();
      const cs = {}, ct = {}; all.forEach(x => { cs[x.status] = (cs[x.status] || 0) + 1; ct[x.trek_id] = (ct[x.trek_id] || 0) + 1; });
      return send(res, 200, {
        total: all.length,
        last7days: all.filter(x => x.created_at >= since).length,
        by_status: Object.fromEntries(STATUSES.map(s => [s, cs[s] || 0])), by_trek: treks.map(t => ({ name: t.name, n: ct[t.id] || 0 }))
      });
    }
    if (m === 'GET' && p === '/api/admin/export.csv') {
      const rows = await withTrek(await store.select('inquiries', { order: ['created_at', 'desc'] }));
      const head = ['Booking ID', 'Created', 'Name', 'Phone', 'Email', 'Trek', 'Travel month', 'Message', 'Status', 'Admin note', 'Start date', 'Travellers', 'Traveller details', 'Emergency contact', 'Medical notes', 'Total (INR)', 'Payment status', 'Payment method', 'Payment reference', 'Amount sent (INR)'];
      const csv = [head.map(csvCell).join(',')].concat(rows.map(r => [r.id, r.created_at, r.name, r.phone, r.email, r.trek_name, r.month, r.message, r.status, r.admin_note, r.start_date, r.people, parseTravellers(r.travellers).map(t => [t.name, t.age, t.gender, t.id_type, t.id_no, t.city].filter(x => x !== '' && x != null).join(' / ')).join(' ; '), (r.emergency_name || '') + ' ' + (r.emergency_phone || ''), r.medical, totalOf(r), r.pay_status, r.pay_method, r.pay_ref, r.pay_amount].map(csvCell).join(','))).join('\r\n');
      return send(res, 200, '﻿' + csv, 'text/csv; charset=utf-8');
    }
    if ((g = /^\/api\/admin\/inquiries\/(HT\d{6})$/i.exec(p))) {
      const id = g[1].toUpperCase(), r = await getInq(id);
      if (!r) return fail(res, 404, 'Not found.');
      if (m === 'GET') return send(res, 200, { ...adminView(r), events: await store.select('events', { cols: ['actor', 'kind', 'detail', 'at'], where: { inquiry_id: id }, order: ['id', 'desc'] }) });
      if (m === 'PATCH') {
        const b = await readJson(req), patch = {};
        if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return fail(res, 400, 'Unknown status.'); patch.status = b.status; }
        if (b.pay_status !== undefined) {
          if (!PAY_STATUSES.includes(b.pay_status)) return fail(res, 400, 'Unknown payment status.');
          patch.pay_status = b.pay_status;
          if (b.pay_status === 'Verified' && b.status === undefined && ['New', 'Contacted'].includes(r.status)) { patch.status = 'Confirmed'; }
        }
        if (b.admin_note !== undefined) { patch.admin_note = clean(b.admin_note, 2000); }
        if (!Object.keys(patch).length) return fail(res, 400, 'Nothing to change.');
        patch.updated_at = now();
        await store.update('inquiries', { id }, patch);
        sheetSync(id, 'admin update');
        if (b.status !== undefined && b.status !== r.status) await logEvent(id, 'admin', 'status', r.status + ' to ' + b.status);
        if (b.pay_status !== undefined && b.pay_status !== r.pay_status) await logEvent(id, 'admin', 'payment', 'Payment ' + r.pay_status + ' to ' + b.pay_status);
        if (b.admin_note !== undefined && clean(b.admin_note, 2000) !== r.admin_note) await logEvent(id, 'admin', 'note', 'Note updated');
        return send(res, 200, adminView((await getInq(id))));
      }
      if (m === 'DELETE') { await store.remove('events', { inquiry_id: id }); await store.remove('inquiries', { id }); return send(res, 200, { deleted: id }); }
    }
    if (m === 'GET' && p === '/api/admin/treks') return send(res, 200, await store.select('treks', { order: ['id', 'asc'] }));
    if (m === 'PUT' && (g = /^\/api\/admin\/treks\/(\d+)$/.exec(p))) {
      const id = Number(g[1]), t = await first('treks', { id });
      if (!t) return fail(res, 404, 'Not found.');
      const b = await readJson(req);
      let price = t.price_inr;
      if (b.price_inr !== undefined) { if (b.price_inr === null || b.price_inr === '') price = null; else { price = Math.round(Number(b.price_inr)); if (!Number.isFinite(price) || price < 0 || price > 10000000) return fail(res, 400, 'Enter a valid price.'); } }
      const active = b.active === undefined ? t.active : (b.active ? 1 : 0);
      await store.update('treks', { id }, { price_inr: price, active });
      return send(res, 200, await first('treks', { id }));
    }
    if (m === 'GET' && p === '/api/admin/reviews') return send(res, 200, await store.select('reviews', { order: ['created_at', 'desc'], limit: 1000 }));
    if ((m === 'PUT' || m === 'DELETE') && (g = /^\/api\/admin\/reviews\/(\d+)$/.exec(p))) {
      const id = Number(g[1]), r = await first('reviews', { id });
      if (!r) return fail(res, 404, 'Not found.');
      if (m === 'DELETE') { await store.remove('reviews', { id }); return send(res, 200, { deleted: true }); }
      const b = await readJson(req);
      const status = b.status === undefined ? r.status : String(b.status);
      if (!['pending', 'approved', 'hidden'].includes(status)) return fail(res, 400, 'Bad status.');
      const reply = b.reply === undefined ? r.reply : clean(b.reply, 500);
      await store.update('reviews', { id }, { status, reply });
      return send(res, 200, await first('reviews', { id }));
    }
    if (m === 'GET' && p === '/api/admin/upcoming') return send(res, 200, await store.select('upcoming', { order: ['start_date', 'asc'] }));
    if (m === 'PUT' && (g = /^\/api\/admin\/upcoming\/(\d+)$/.exec(p))) {
      const k = Number(g[1]), u = await first('upcoming', { k });
      if (!u) return fail(res, 404, 'Not found.');
      const b = await readJson(req);
      const title = b.title === undefined ? u.title : clean(b.title, 120);
      const start = b.start_date === undefined ? u.start_date : String(b.start_date);
      const end = b.end_date === undefined ? u.end_date : String(b.end_date);
      const reg = b.reg_date === undefined ? u.reg_date : String(b.reg_date);
      if (!title) return fail(res, 400, 'Enter a trip name.');
      if (!isDate(start) || !isDate(end) || !isDate(reg)) return fail(res, 400, 'Enter valid dates.');
      if (end < start) return fail(res, 400, 'The end date cannot be before the start date.');
      if (reg > start) return fail(res, 400, 'The registration last date must be on or before the start date.');
      const shown = b.shown === undefined ? u.shown : (b.shown ? 1 : 0);
      await store.update('upcoming', { k }, { title, start_date: start, end_date: end, reg_date: reg, shown });
      return send(res, 200, await first('upcoming', { k }));
    }
    return fail(res, 404, 'Not found.');
  }
  if (p.startsWith('/api/')) return fail(res, 404, 'Not found.');
  return send(res, 404, NOT_FOUND_PAGE, 'text/html; charset=utf-8');
}

const onError = (e, res) => {
  if (e && e.code === 413) return fail(res, 413, 'Request too large.');
  if (e && e.code === 400) return fail(res, 400, e.message);
  console.error(e); if (!res.headersSent) fail(res, 500, 'Something went wrong.');
};
async function startDb() {
  await store.init();
  await store.insertIgnore('treks', TREK_SEED); // new treks are added to existing data; prices already set are kept
  await store.insertIgnore('upcoming', UPCOMING_SEED);
}
if (IN_WORKER) {
  // Cloudflare Worker: worker.js calls ready() once, then handle() for each request
  let started = null;
  module.exports = { handle: (req, res) => handle(req, res).catch(e => onError(e, res)), ready: () => (started = started || startDb().catch(e => { started = null; throw e; })) };
} else {
  const server = http.createServer((req, res) => { handle(req, res).catch(e => onError(e, res)); });
  (async () => {
    try { await startDb(); } catch (e) { console.error('Could not start the database: ' + e.message); process.exit(1); }
    server.listen(PORT, () => console.log('Himalayan Treks running on port ' + PORT + ' (database: ' + store.kind + '). Website: /   Admin dashboard: /admin'));
  })();
  process.on('SIGTERM', () => { server.close(); process.exit(0); });
}
