'use strict';
// Starts the server on a temporary database and checks the main flows. Run: node test.js
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-')), PORT = 18000 + Math.floor(Math.random() * 1000), B = 'http://127.0.0.1:' + PORT;
const HP = 19000 + Math.floor(Math.random() * 900), hook = [];
const hookSrv = require('node:http').createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { try { hook.push(JSON.parse(b)) } catch {} r.end('ok') }) }).listen(HP, '127.0.0.1');
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, process.env.TEST_SERVER_FILE || 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'test-pass', TRUST_PROXY: '', UPI_ID: 'test@upi', RATE_NEW_PER_10MIN: '40', OTP_TEST_ECHO: '1', OTP_COOLDOWN_MS: '1000', SITE_URL: 'https://www.example.in/', SHEET_WEBHOOK_URL: 'http://127.0.0.1:' + HP, SHEET_WEBHOOK_SECRET: 's3' }, stdio: 'pipe' });
const j = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let d = t; try { d = JSON.parse(t) } catch {} return { s: r.status, d } };
(async () => {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(B + '/healthz')).ok) break } catch {} await new Promise(r => setTimeout(r, 100)) }
  let r = await j('GET', '/api/treks'); assert.equal(r.s, 200); assert.equal(r.d.length, 15); assert.equal(r.d[0].price_inr, 8999);
  r = await j('POST', '/api/inquiries', { name: 'A', phone: '123', trek: 1 }); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', { name: 'Test User', phone: '+91 98765 43210', email: 'bad', trek: 1 }); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', { name: 'Test User', phone: '+91 98765 43210', trek: 99 }); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', { id: 'HT123456', name: 'Test User', phone: '+91 98765 43210', email: 'a@b.co', trek: 1, month: 'December', message: '=cmd|x' }); assert.equal(r.s, 201); assert.equal(r.d.id, 'HT123456');
  r = await j('POST', '/api/inquiries', { id: 'HT123456', name: 'Second', phone: '9000000000', trek: 7 }); assert.equal(r.s, 201); assert.notEqual(r.d.id, 'HT123456');
  r = await j('POST', '/api/inquiries/lookup', { id: 'ht123456', phone: '0000000000' }); assert.equal(r.s, 404);
  r = await j('POST', '/api/inquiries/lookup', { id: 'ht123456', phone: '9876543210' }); assert.equal(r.s, 200); assert.equal(r.d.trek_name, 'Kedarkantha'); assert.ok(!('admin_note' in r.d));
  r = await j('PATCH', '/api/inquiries/HT123456', { phone: '9876543210', name: 'Changed Name', trek: 3 }); assert.equal(r.s, 200); assert.equal(r.d.name, 'Changed Name'); assert.equal(r.d.trek_name, 'Valley of Flowers');
  r = await j('GET', '/api/admin/inquiries'); assert.equal(r.s, 401);
  r = await j('POST', '/api/admin/login', { password: 'wrong' }); assert.equal(r.s, 401);
  r = await j('POST', '/api/admin/login', { password: 'test-pass' }); assert.equal(r.s, 200); const tok = r.d.token;
  r = await j('GET', '/api/admin/inquiries', null, tok); assert.equal(r.d.length, 2);
  r = await j('GET', '/api/admin/inquiries?q=Changed', null, tok); assert.equal(r.d.length, 1);
  r = await j('PATCH', '/api/admin/inquiries/HT123456', { status: 'Confirmed', admin_note: 'Advance paid' }, tok); assert.equal(r.d.status, 'Confirmed');
  r = await j('PATCH', '/api/inquiries/HT123456', { phone: '9876543210', name: 'Late Change' }); assert.equal(r.s, 409);
  r = await j('POST', '/api/inquiries/HT123456/cancel', { phone: '9876543210' }); assert.equal(r.d.status, 'Cancelled');
  r = await j('POST', '/api/inquiries/HT123456/cancel', { phone: '9876543210' }); assert.equal(r.s, 409);
  r = await j('GET', '/api/admin/inquiries/HT123456', null, tok); assert.ok(r.d.events.length >= 4);
  r = await j('GET', '/api/admin/stats', null, tok); assert.equal(r.d.total, 2); assert.equal(r.d.by_status.Cancelled, 1);
  r = await j('PUT', '/api/admin/treks/2', { price_inr: 12500 }, tok); assert.equal(r.d.price_inr, 12500);
  r = await j('GET', '/api/treks'); assert.equal(r.d[1].price_inr, 12500);
  const csv = await (await fetch(B + '/api/admin/export.csv', { headers: { Authorization: 'Bearer ' + tok } })).text(); assert.ok(csv.includes("'=cmd|x") && csv.includes('HT123456'));
  const html = await fetch(B + '/admin'); assert.equal(html.status, 200);
  const home = await fetch(B + '/'); const ht = await home.text(); assert.equal(home.status, 200); assert.ok(ht.includes('Himalayan Treks') && ht.includes('var API_BASE=location.origin;')); assert.ok((home.headers.get('content-security-policy') || '').includes("default-src 'self'")); assert.equal(home.headers.get('access-control-allow-origin'), null);
  r = await j('POST', '/api/inquiries', { name: 'Spam Bot', phone: '9999999999', trek: 1, website: 'http://spam' }); assert.equal(r.d.id, 'HT000000');
  r = await j('GET', '/api/admin/inquiries', null, tok); assert.equal(r.d.length, 2);
  // ----- customer accounts -----
  const jc = async (m, p, body, ck) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(ck ? { Cookie: ck } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie') || ''; return { s: r.status, d: await r.json(), ck: sc.split(';')[0], sc } };
  // OTP helpers (the test server returns the code as dev_code)
  const signup = async (f, channel = 'phone', code) => { let a = await jc('POST', '/api/auth/signup/start', { ...f, channel }); if (a.s !== 200) return a; return jc('POST', '/api/auth/signup/verify', { ...f, channel, code: code || a.d.dev_code }); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const loginOtp = async (id, password, channel = 'phone') => { await sleep(1100); let a = await jc('POST', '/api/auth/login/start', { id, password }); if (a.s !== 200) return a; const t = a.d.ticket; a = await jc('POST', '/api/auth/login/send', { ticket: t, channel }); if (a.s !== 200) return a; return jc('POST', '/api/auth/login/verify', { ticket: t, channel, code: a.d.dev_code }); };
  r = await jc('POST', '/api/auth/signup/start', { name: 'Asha Rao', phone: '9812345678', password: 'short', channel: 'phone' }); assert.equal(r.s, 400);
  r = await signup({ name: 'Asha Rao', phone: '9812345678', email: 'asha@x.co', password: 'longenough1' }); assert.equal(r.s, 201); assert.ok(/HttpOnly/.test(r.sc) && /SameSite=Lax/.test(r.sc)); let ck = r.ck; assert.ok(ck.startsWith('ht_sid='));
  assert.ok(!JSON.stringify(r.d).includes('pass'));
  r = await jc('POST', '/api/auth/signup/start', { name: 'Dup', phone: '+91 98123 45678', password: 'longenough1', channel: 'phone' }); assert.equal(r.s, 409);
  r = await jc('GET', '/api/auth/me', null, ck); assert.equal(r.d.user.name, 'Asha Rao');
  r = await jc('GET', '/api/auth/me'); assert.equal(r.d.user, null);
  r = await jc('GET', '/api/my/bookings'); assert.equal(r.s, 401);
  r = await jc('POST', '/api/inquiries', { name: 'Asha Rao', phone: '9812345678', trek: 5, month: 'May' }, ck); assert.equal(r.s, 201); const myId = r.d.id;
  r = await jc('POST', '/api/inquiries', { name: 'Guest', phone: '9000000001', trek: 2 }); assert.equal(r.s, 201);
  r = await jc('GET', '/api/my/bookings', null, ck); assert.equal(r.d.length, 1); assert.equal(r.d[0].id, myId);
  r = await jc('POST', '/api/auth/login/start', { id: '9812345678', password: 'wrong-pass' }); assert.equal(r.s, 401);
  r = await loginOtp('9812345678', 'longenough1'); assert.equal(r.s, 200); const ck2 = r.ck;
  r = await jc('POST', '/api/auth/password', { password: 'nope', new_password: 'brandnew123' }, ck2); assert.equal(r.s, 401);
  r = await jc('POST', '/api/auth/password', { password: 'longenough1', new_password: 'brandnew123' }, ck2); assert.equal(r.s, 200);
  r = await jc('GET', '/api/auth/me', null, ck); assert.equal(r.d.user, null); // other device logged out
  r = await jc('GET', '/api/auth/me', null, ck2); assert.equal(r.d.user.name, 'Asha Rao');
  r = await jc('POST', '/api/auth/logout', null, ck2); assert.ok(/Max-Age=0/.test(r.sc));
  r = await jc('GET', '/api/auth/me', null, ck2); assert.equal(r.d.user, null); // session really ended on the server
  r = await jc('GET', '/api/my/bookings', null, ck2); assert.equal(r.s, 401);
  r = await j('GET', '/api/admin/users'); assert.equal(r.s, 401);
  r = await j('GET', '/api/admin/users', null, tok); assert.equal(r.d.length, 1); assert.equal(r.d[0].bookings, 1);
  r = await j('POST', '/api/admin/users/' + r.d[0].id + '/reset-password', { new_password: 'resetby-admin1' }, tok); assert.equal(r.s, 200);
  r = await loginOtp('9812345678', 'resetby-admin1', 'email'); assert.equal(r.s, 200);
  // ----- OTP checks -----
  r = await jc('GET', '/api/auth/channels'); assert.equal(r.s, 200); assert.equal(r.d.phone, true); assert.equal(r.d.email, true);
  r = await jc('POST', '/api/auth/signup/start', { name: 'Ravi K', phone: '9833333333', password: 'longenough1', channel: 'email' }); assert.equal(r.s, 400); // email channel needs an email
  r = await jc('POST', '/api/auth/signup/start', { name: 'Ravi K', phone: '9833333333', email: 'asha@x.co', password: 'longenough1', channel: 'email' }); assert.equal(r.s, 409); // email already used
  r = await jc('POST', '/api/auth/signup/start', { name: 'Ravi K', phone: '9833333333', email: 'Ravi@X.co', password: 'longenough1', channel: 'email' }); assert.equal(r.s, 200); assert.equal(r.d.to, 'r***@x.co'); assert.ok(/^\d{6}$/.test(r.d.dev_code)); const rc = r.d.dev_code;
  r = await jc('POST', '/api/auth/signup/start', { name: 'Ravi K', phone: '9833333333', email: 'Ravi@X.co', password: 'longenough1', channel: 'email' }); assert.equal(r.s, 429); // resend too fast
  r = await jc('POST', '/api/auth/signup/verify', { name: 'Ravi K', phone: '9833333333', email: 'Ravi@X.co', password: 'longenough1', channel: 'email', code: rc === '000000' ? '111111' : '000000' }); assert.equal(r.s, 400); assert.ok(/4 tries left/.test(r.d.error));
  r = await jc('POST', '/api/auth/signup/verify', { name: 'Ravi K', phone: '9833333333', email: 'Ravi@X.co', password: 'longenough1', channel: 'email', code: rc }); assert.equal(r.s, 201);
  r = await jc('POST', '/api/auth/signup/verify', { name: 'Ravi K', phone: '9833333333', email: 'Ravi@X.co', password: 'longenough1', channel: 'email', code: rc }); assert.equal(r.s, 409); // a code works once
  r = await loginOtp('ravi@x.co', 'longenough1', 'email'); assert.equal(r.s, 200); assert.equal(r.d.user.email, 'ravi@x.co'); // log in with email
  { // five wrong codes lock the code
    await sleep(1100); const a = await jc('POST', '/api/auth/login/start', { id: '9833333333', password: 'longenough1' }); const sn = await jc('POST', '/api/auth/login/send', { ticket: a.d.ticket, channel: 'phone' }); assert.equal(sn.s, 200);
    let last; for (let i = 0; i < 5; i++) last = await jc('POST', '/api/auth/login/verify', { ticket: a.d.ticket, channel: 'phone', code: sn.d.dev_code === '123456' ? '654321' : '123456' }); assert.equal(last.s, 429);
    last = await jc('POST', '/api/auth/login/verify', { ticket: a.d.ticket, channel: 'phone', code: sn.d.dev_code }); assert.equal(last.s, 400); // right code no longer works
    last = await jc('POST', '/api/auth/login/verify', { ticket: a.d.ticket + 'x', channel: 'phone', code: '123456' }); assert.equal(last.s, 401); // forged ticket
    last = await jc('POST', '/api/auth/login/send', { ticket: 'abc.def', channel: 'phone' }); assert.equal(last.s, 401);
  }
  // forgot password: OTP first, then the new password
  r = await jc('POST', '/api/auth/reset/start', { id: '9999999999', channel: 'phone' }); assert.equal(r.s, 200); assert.equal(r.d.dev_code, undefined); // unknown account looks the same
  r = await jc('POST', '/api/auth/reset/verify', { id: '9999999999', channel: 'phone', code: '123456' }); assert.equal(r.s, 400);
  r = await jc('POST', '/api/auth/reset/start', { id: 'ravi@x.co', channel: 'email' }); assert.equal(r.s, 200); const rcode = r.d.dev_code; assert.ok(rcode);
  r = await jc('POST', '/api/auth/reset/finish', { reset_ticket: 'x.y', new_password: 'newpass12345' }); assert.equal(r.s, 401);
  r = await jc('POST', '/api/auth/reset/verify', { id: 'ravi@x.co', channel: 'email', code: rcode }); assert.equal(r.s, 200); const rt = r.d.reset_ticket; assert.ok(rt);
  r = await jc('POST', '/api/auth/reset/finish', { reset_ticket: rt, new_password: 'short' }); assert.equal(r.s, 400);
  r = await jc('POST', '/api/auth/reset/finish', { reset_ticket: rt, new_password: 'newpass12345' }); assert.equal(r.s, 200);
  r = await jc('POST', '/api/auth/reset/finish', { reset_ticket: rt, new_password: 'another12345' }); assert.equal(r.s, 401); // ticket works once
  r = await loginOtp('9833333333', 'longenough1'); assert.equal(r.s, 401); // old password is dead
  r = await loginOtp('9833333333', 'newpass12345'); assert.equal(r.s, 200);
  r = await jc('GET', '/api/auth/me', null, r.ck); assert.equal(r.d.user.name, 'Ravi K');
  let lk = false; for (let i = 0; i < 12; i++) { r = await jc('POST', '/api/auth/login/start', { id: '9812345678', password: 'x' + i }); if (r.s === 429) lk = true } assert.ok(lk);
  // ----- public launch extras -----
  let x = await fetch(B + '/robots.txt'); let xt = await x.text(); assert.ok(xt.includes('Disallow: /admin') && xt.includes('Sitemap: https://www.example.in/sitemap.xml'));
  x = await fetch(B + '/sitemap.xml'); xt = await x.text(); assert.ok(xt.includes('<loc>https://www.example.in/</loc>') && xt.includes('<loc>https://www.example.in/banaras</loc>') && xt.includes('<lastmod>') && xt.split('<url>').length === 9);
  x = await fetch(B + '/banaras'); xt = await x.text(); assert.equal(x.status, 200); assert.ok(xt.includes('<title>Explore Banaras') && xt.includes('rel="canonical" href="https://www.example.in/banaras"'));
  x = await fetch(B + '/reviews/'); assert.equal(x.status, 200);
  x = await fetch(B + '/nope'); assert.equal(x.status, 404);
  x = await fetch(B + '/og.png'); assert.equal(x.headers.get('content-type'), 'image/png');
  x = await fetch(B + '/nope'); assert.equal(x.status, 404); assert.ok((await x.text()).includes('could not be found'));
  x = await fetch(B + '/api/nope'); assert.equal(x.status, 404); assert.ok((await x.json()).error);
  x = await fetch(B + '/', { headers: { 'Accept-Encoding': 'gzip' } }); if (!process.env.TEST_SERVER_FILE) assert.equal(x.headers.get('content-encoding'), 'gzip'); const page = await x.text(); assert.ok(page.includes('rel="canonical" href="https://www.example.in/"') && page.includes('og:image') && page.includes('application/ld+json') && !page.includes('<!--SEO-->'));
  const et = x.headers.get('etag'); x = await fetch(B + '/', { headers: { 'If-None-Match': et } }); assert.equal(x.status, 304);
  x = await fetch(B + '/', { method: 'HEAD' }); assert.equal(x.status, 200);
  x = await fetch(B + '/admin'); assert.ok((x.headers.get('x-robots-tag') || '').includes('noindex'));
  x = await fetch(B + '/manifest.webmanifest'); const mf = await x.json(); assert.equal(mf.display, 'standalone'); assert.ok(mf.icons.length >= 3);
  for (const u of mf.icons.map(i => i.src).concat(['/sw.js', '/apple-touch-icon.png'])) { x = await fetch(B + u); assert.equal(x.status, 200, u); }
  x = await fetch(B + '/sw.js'); assert.ok((x.headers.get('content-type') || '').includes('javascript'));
  r = await j('GET', '/api/treks'); assert.equal(r.d.length, 15); assert.equal(r.d[11].price_inr, 8999); assert.deepEqual(r.d.slice(7).map(x => x.name), ['Brahmatal', 'Kuari Pass', 'Dayara Bugyal', 'Nag Tibba', 'Manali Strangers Trip', 'Roopkund', 'Har Ki Dun', 'Chadar']);
  r = await j('POST', '/api/inquiries', { name: 'Nag Tester', phone: '9000000077', trek: 11, month: 'Mar' }); assert.equal(r.s, 201);
  // ----- full booking with travellers, terms and payment -----
  const fut = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
  const bk = (o) => ({ booking: true, name: 'Pay Tester', phone: '9700000001', trek: 1, start_date: fut, travellers: [{ name: 'Pay Tester', age: 30, gender: 'Male', id_type: 'Aadhaar', id_no: '1111' }, { name: 'Friend', age: 28, gender: 'Female' }], emergency_name: 'Mom', emergency_phone: '9700000002', medical: 'None', terms_accepted: true, ...o });
  r = await j('POST', '/api/inquiries', bk({ terms_accepted: false })); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', bk({ start_date: '2020-01-01' })); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', bk({ travellers: [] })); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', bk({ travellers: [{ name: 'A B', age: 3, gender: 'Male' }] })); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', bk({ emergency_phone: '12' })); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries', bk({})); assert.equal(r.s, 201); const bid = r.d.id; assert.equal(r.d.people, 2); assert.equal(r.d.total_inr, 17998); assert.equal(r.d.advance_inr, 4500); assert.equal(r.d.pay_status, 'Unpaid'); assert.ok(r.d.terms_at);
  r = await j('POST', '/api/inquiries/' + bid + '/payment', { phone: '9999999999', method: 'UPI', reference: 'UTR123456789', amount: 4500 }); assert.equal(r.s, 404);
  r = await j('POST', '/api/inquiries/' + bid + '/payment', { phone: '9700000001', method: 'Cash', reference: 'UTR123456789', amount: 4500 }); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries/' + bid + '/payment', { phone: '9700000001', method: 'UPI', reference: 'bad ref!', amount: 4500 }); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries/' + bid + '/payment', { phone: '9700000001', method: 'UPI', reference: 'UTR123456789', amount: 99999 }); assert.equal(r.s, 400);
  r = await j('POST', '/api/inquiries/' + bid + '/payment', { phone: '9700000001', method: 'UPI', reference: 'UTR123456789', amount: 4500 }); assert.equal(r.s, 200); assert.equal(r.d.pay_status, 'Submitted'); assert.equal(r.d.pay_amount, 4500);
  r = await j('PATCH', '/api/admin/inquiries/' + bid, { pay_status: 'Nope' }, tok); assert.equal(r.s, 400);
  r = await j('PATCH', '/api/admin/inquiries/' + bid, { pay_status: 'Verified' }, tok); assert.equal(r.s, 200); assert.equal(r.d.pay_status, 'Verified'); assert.equal(r.d.status, 'Confirmed');
  r = await j('POST', '/api/inquiries/' + bid + '/payment', { phone: '9700000001', method: 'UPI', reference: 'UTR123456780', amount: 100 }); assert.equal(r.s, 409);
  r = await j('POST', '/api/inquiries', bk({ trek: 11, phone: '9700000003' })); assert.equal(r.s, 201); assert.equal(r.d.total_inr, null);
  r = await j('POST', '/api/inquiries/' + r.d.id + '/payment', { phone: '9700000003', method: 'UPI', reference: 'UTR123456789', amount: 100 }); assert.equal(r.s, 409);
  r = await j('GET', '/api/config/payment'); assert.equal(r.s, 200); assert.equal(r.d.upi_id, 'test@upi'); assert.equal(r.d.advance_percent, 25);
  x = await fetch(B + '/api/admin/export.csv', { headers: { Authorization: 'Bearer ' + tok } }); xt = await x.text(); assert.ok(xt.includes('Payment status') && xt.includes('UTR123456789'));
  let limited = false; for (let i = 0; i < 60; i++) { r = await j('POST', '/api/inquiries', { name: 'Rate Test', phone: '9111111111', trek: 1 }); if (r.s === 429) limited = true } assert.ok(limited);
  r = await j('GET', '/api/upcoming'); assert.equal(r.s, 200); assert.equal(r.d[0].reg_date, '2026-12-25');
  r = await j('PUT', '/api/admin/upcoming/11', { reg_date: '2026-12-20' }); assert.equal(r.s, 401);
  r = await j('PUT', '/api/admin/upcoming/11', { reg_date: '2027-02-01' }, tok); assert.equal(r.s, 400);
  r = await j('PUT', '/api/admin/upcoming/11', { reg_date: '2026-12-18' }, tok); assert.equal(r.s, 200);
  r = await j('GET', '/api/upcoming'); assert.equal(r.d[0].reg_date, '2026-12-18');
  // ----- reviews -----
  r = await signup({ name: 'Asha Rao', phone: '9822222222', email: 'asha2@x.co', password: 'longenough1' }); assert.equal(r.s, 201); const rck = r.ck;
  r = await j('GET', '/api/reviews'); assert.equal(r.s, 200); assert.equal(r.d.count, 0); assert.equal(r.d.reviews.length, 0);
  r = await j('POST', '/api/reviews', { trek: 'Kedarkantha', rating: 5, body: 'A wonderful trek with a great team.' }); assert.equal(r.s, 401);
  r = await jc('POST', '/api/reviews', { trek: 'Kedarkantha', rating: 9, body: 'A wonderful trek with a great team.' }, rck); assert.equal(r.s, 400);
  r = await jc('POST', '/api/reviews', { trek: 'Nowhere', rating: 5, body: 'A wonderful trek with a great team.' }, rck); assert.equal(r.s, 400);
  r = await jc('POST', '/api/reviews', { trek: 'Kedarkantha', rating: 5, body: 'Too short' }, rck); assert.equal(r.s, 400);
  r = await jc('POST', '/api/reviews', { trek: 'Kedarkantha', rating: 5, title: 'Magical', body: 'A wonderful trek with a great team. <b>Loved</b> it.' }, rck); assert.equal(r.s, 200); assert.equal(r.d.status, 'pending');
  r = await jc('POST', '/api/reviews', { trek: 'Kedarkantha', rating: 4, body: 'Trying to review the same trek twice.' }, rck); assert.equal(r.s, 409);
  r = await j('GET', '/api/reviews'); assert.equal(r.d.count, 0); // not shown until approved
  r = await jc('GET', '/api/reviews', null, rck); assert.equal(r.d.mine.length, 1); assert.equal(r.d.mine[0].status, 'pending'); assert.equal(r.d.loggedIn, true);
  r = await j('GET', '/api/admin/reviews'); assert.equal(r.s, 401);
  r = await j('GET', '/api/admin/reviews', null, tok); assert.equal(r.s, 200); assert.equal(r.d.length, 1); const rvId = r.d[0].id;
  r = await j('PUT', '/api/admin/reviews/' + rvId, { status: 'bogus' }, tok); assert.equal(r.s, 400);
  r = await j('PUT', '/api/admin/reviews/' + rvId, { status: 'approved', reply: 'Thank you Asha!' }, tok); assert.equal(r.s, 200);
  r = await j('GET', '/api/reviews'); assert.equal(r.d.count, 1); assert.equal(r.d.avg, 5); assert.equal(r.d.reviews[0].name, 'Asha R.'); assert.equal(r.d.reviews[0].reply, 'Thank you Asha!'); assert.ok(!JSON.stringify(r.d).includes('9812345678'));
  r = await j('PUT', '/api/admin/reviews/' + rvId, { status: 'hidden' }, tok); r = await j('GET', '/api/reviews'); assert.equal(r.d.count, 0);
  r = await j('DELETE', '/api/admin/reviews/' + rvId, null, tok); assert.equal(r.s, 200); r = await j('GET', '/api/admin/reviews', null, tok); assert.equal(r.d.length, 0);
  await new Promise(r => setTimeout(r, 600));
  assert.ok(hook.length >= 2, 'Google Sheet webhook was called'); assert.equal(hook[0].secret, 's3'); assert.match(hook[0].booking.id, /^HT\d{6}$/); assert.ok(hook.some(h => h.event === 'admin update' && h.booking.status === 'Confirmed'));
  console.log('All backend checks passed.');
})().catch(e => { console.error('FAILED:', e.stack); process.exitCode = 1 }).finally(() => { hookSrv.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }) });
