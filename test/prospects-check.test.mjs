// Reading websites politely and safely. No test here touches the internet: every website is invented.
import { test } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { makeWorld } from './helpers/outreach.mjs';
import { initProspects } from '../prospects/db.mjs';
import { importRows } from '../prospects/import.mjs';
import { addDnc } from '../outreach/dnc.mjs';
import { isPrivate } from '../outreach/site.mjs';
import { httpGet, makeReader, parseRobots, UA } from '../prospects/reader.mjs';
import { checksState, makeChecker, recheck, setChecks } from '../prospects/check.mjs';

const DAY = 86400_000;
// a pretend internet: { 'https://host/path': 'html' | { status, headers, body } | Error }
function world(web = {}, { online = async () => true } = {}) {
  const w = makeWorld(); initProspects(w.O); const asked = [];
  const get = async (url) => { asked.push({ url, at: w.clock.t }); const r = web[url] ?? (url.endsWith('/robots.txt') ? { status: 404 } : { status: 404 }); if (r instanceof Error) throw r; const { status = 200, headers = {}, body = '' } = typeof r === 'string' ? { body: r } : r; return { status, headers: { 'content-type': 'text/html', ...headers }, body: Buffer.from(body) }; };
  const sleep = async (ms) => { w.clock.add(ms); };
  const reader = makeReader({ get, sleep, now: w.clock.now }), checker = makeChecker({ O: w.O, reader, online, now: w.clock.now, lanes: 1 });
  const add = (...hosts) => importRows(w.O, hosts.map(h => (h.includes('/') ? { source_url: h } : { domain: h })), { id: 1 }, { now: w.clock.t });
  const row = (site) => w.db.prepare('SELECT * FROM prospects WHERE website=?').get(site), found = (site) => w.db.prepare('SELECT kind, value, page_url, quote FROM prospect_findings WHERE prospect_id=? ORDER BY id').all(row(site).id);
  return { ...w, web, asked, urls: () => asked.map(a => a.url), checker, reader, add, row, found };
}
const WORDS = 'I teach yoga in small groups. '.repeat(20);
const HOME = '<title>Asha</title><a href="/services">Services</a><a href="/pricing#fees">Fees</a><a href="/contact-us">Contact</a><a href="/about">About me</a><a href="/book">Book</a><a href="/blog">Blog</a><a href="/work">Work with me</a><a href="https://other.example/pricing">Other</a><a href="https://calendly.com/asha-sample">Book a call</a><a href="/brochure.pdf">Pricing PDF</a>';

test('a website is read: the homepage and up to five linked pages, and the proof is saved', async () => {
  const w = world({ 'https://asha.example/': HOME, 'https://asha.example/pricing': '<p>₹1,500 a session</p>', 'https://asha.example/contact-us': '<p>12 MG Road, Pune 411001</p>' }); w.add('asha.example'); await w.checker.run();
  assert.deepEqual(w.urls(), ['https://asha.example/robots.txt', 'https://asha.example/', 'https://asha.example/services', 'https://asha.example/pricing', 'https://asha.example/book', 'https://asha.example/about', 'https://asha.example/contact-us']);
  const p = w.row('asha.example'); assert.deepEqual([p.check_status, p.check_note, p.city], ['done', null, 'Pune']); assert.equal(p.checked_at, w.clock.t);
  assert.deepEqual(w.found('asha.example').map(f => [f.kind, f.value, f.page_url]), [['calendly', 'Link', 'https://asha.example/'], ['price', '₹1,500', 'https://asha.example/pricing'], ['india', 'Address', 'https://asha.example/contact-us'], ['india', 'Pune', 'https://asha.example/contact-us']]);
});
test('requests to one website are at least five seconds apart, and longer if it asks', async () => {
  const gaps = (w) => w.asked.slice(1).map((a, i) => a.at - w.asked[i].at), site = { 'https://asha.example/': HOME };
  const w = world(site); w.add('asha.example'); await w.checker.run(); assert.ok(gaps(w).every(g => g >= 5000), String(gaps(w)));
  const slow = world({ ...site, 'https://asha.example/robots.txt': 'User-agent: *\nCrawl-delay: 12' }); slow.add('asha.example'); await slow.checker.run(); assert.ok(gaps(slow).every(g => g >= 12_000));
  const never = world({ ...site, 'https://asha.example/robots.txt': 'User-agent: *\nCrawl-delay: 600' }); never.add('asha.example'); await never.checker.run(); assert.equal(never.asked.length, 1); assert.equal(never.row('asha.example').check_status, 'by_hand');
});
test('people on one shared host are never read at the same moment', async () => {
  const w = world({ 'https://linktr.ee/asha': WORDS, 'https://linktr.ee/ravi': WORDS }); w.add('https://linktr.ee/asha', 'https://linktr.ee/ravi'); const c = makeChecker({ O: w.O, reader: w.reader, online: async () => true, now: w.clock.now, lanes: 5 }); await c.run();
  const at = w.asked.map(a => a.at); for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 5000); assert.equal(w.row('linktr.ee/ravi').check_status, 'done'); assert.equal(w.urls().filter(u => u.endsWith('robots.txt')).length, 1);
});

// ---------- robots.txt ----------
test('robots.txt is followed: a blocked homepage is left alone, a blocked page is skipped', async () => {
  const w = world({ 'https://asha.example/robots.txt': 'User-agent: *\nDisallow: /', 'https://asha.example/': HOME, 'https://ravi.example/robots.txt': 'User-agent: *\nDisallow: /pricing', 'https://ravi.example/': HOME }); w.add('asha.example', 'ravi.example'); await w.checker.run();
  assert.deepEqual(w.urls().filter(u => u.includes('asha')), ['https://asha.example/robots.txt']); assert.deepEqual([w.row('asha.example').check_status, w.row('asha.example').check_code], ['by_hand', 'robots']); assert.match(w.row('asha.example').check_note, /robots\.txt/);
  assert.ok(!w.urls().includes('https://ravi.example/pricing')); assert.ok(w.urls().includes('https://ravi.example/about')); assert.equal(w.row('ravi.example').check_status, 'done');
});
test('robots.txt rules: our own name first, longest rule wins, * and $ work', () => {
  const can = (txt, p) => parseRobots(txt).allowed(p);
  assert.equal(can('User-agent: *\nDisallow: /\n\nUser-agent: MeeticulousProspects\nAllow: /', '/x'), true); assert.equal(can('User-agent: Googlebot\nDisallow: /', '/x'), true); assert.equal(can('User-agent: a\nUser-agent: *\nDisallow: /p', '/pq'), false);
  assert.equal(can('User-agent: *\nDisallow: /a\nAllow: /a/b', '/a/b/c'), true); assert.equal(can('User-agent: *\nDisallow: /*.php$', '/x.php'), false); assert.equal(can('User-agent: *\nDisallow: /*.php$', '/x.php5'), true); assert.equal(can('User-agent: *\nDisallow:', '/x'), true); assert.equal(can('User-agent: * # all\nDisallow: /x # no', '/x'), false); assert.equal(can('<html>not found</html>', '/x'), true);
  const t = Date.now(); can(`User-agent: *\nDisallow: /${'*a'.repeat(5000)}b`, '/' + 'a'.repeat(20_000)); assert.ok(Date.now() - t < 1000);
});
test('when robots.txt cannot be read, the website is left alone', async () => {
  for (const r of [{ status: 500 }, { status: 403 }, { status: 429 }, new Error('timeout')]) { const w = world({ 'https://asha.example/robots.txt': r, 'https://asha.example/': HOME }); w.add('https://asha.example/'); await w.checker.run(); assert.ok(!w.urls().includes('https://asha.example/')); assert.equal(w.row('asha.example').check_status, 'by_hand'); }
});

// ---------- stop signs ----------
test('403, 429, a CAPTCHA or a login page stops the check at once', async () => {
  const stops = { forbidden: [{ status: 403 }, { status: 401 }], slow: [{ status: 429 }], captcha: ['<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/x.js"></script>', '<h1>Verify you are human</h1>', '<title>One moment, please...</title>Please wait while your request is being verified...', { status: 503, headers: { 'cf-mitigated': 'challenge' } }], login: ['<form>Password <input type="password"></form>', { status: 302, headers: { location: '/login' } }] };
  for (const [code, answers] of Object.entries(stops)) for (const a of answers) {
    const w = world({ 'https://asha.example/': a, 'https://asha.example/login': 'x' }); w.add('asha.example'); await w.checker.run(); assert.deepEqual([w.row('asha.example').check_status, w.row('asha.example').check_code], ['by_hand', code], JSON.stringify(a)); assert.equal(w.asked.length, 2, code);
  }
  const w = world({ 'https://asha.example/': HOME, 'https://asha.example/services': { status: 403 } }); w.add('asha.example'); await w.checker.run(); assert.equal(w.asked.length, 3, 'nothing after the 403'); assert.equal(w.row('asha.example').check_code, 'forbidden'); assert.equal(w.found('asha.example')[0].kind, 'calendly', 'what was already found is kept');
});
test('a contact form with a CAPTCHA, or a members login beside real text, is not a stop sign', async () => {
  const text = 'I help people find work they enjoy. '.repeat(40); const w = world({ 'https://asha.example/': `<p>${text}</p><script src="https://www.google.com/recaptcha/api.js"></script><input type="password">` }); w.add('asha.example'); await w.checker.run(); assert.equal(w.row('asha.example').check_status, 'done');
});

test('a page that shows almost nothing without its scripts is left for a person', async () => {
  const w = world({ 'https://asha.example/': '<div id="root"></div><script src="app.js"></script>', 'https://ravi.example/': '<div id="root"></div><script>x="https://calendly.com/ravi-sample"</script>' }); w.add('asha.example', 'ravi.example'); await w.checker.run();
  assert.deepEqual([w.row('asha.example').check_status, w.row('asha.example').check_code], ['by_hand', 'empty']); assert.equal(w.row('ravi.example').check_status, 'done');
});

// ---------- where it may go ----------
test('redirects are followed on the same website only, and never to Calendly or a social network', async () => {
  const to = (location) => ({ status: 301, headers: { location } });
  const w = world({ 'https://asha.example/': to('https://www.asha.example/'), 'https://www.asha.example/': HOME, 'https://ravi.example/': to('https://calendly.com/ravi-sample'), 'https://uma.example/': to('https://www.instagram.com/uma'), 'https://om.example/': to('https://elsewhere.example/'), 'https://loop.example/': to('https://loop.example/') });
  w.add('asha.example', 'ravi.example', 'uma.example', 'om.example', 'loop.example'); await w.checker.run();
  assert.equal(w.row('asha.example').check_status, 'done'); assert.ok(w.urls().includes('https://www.asha.example/robots.txt')); for (const u of w.urls()) assert.doesNotMatch(u, /calendly|instagram|elsewhere/);
  for (const s of ['ravi.example', 'uma.example', 'om.example', 'loop.example']) assert.equal(w.row(s).check_status, 'by_hand', s);
  assert.deepEqual(w.found('ravi.example').map(f => [f.kind, f.value, f.quote]), [['calendly', 'Link', 'The website sends visitors to https://calendly.com/ravi-sample']]);
});
test('private and local addresses are refused, also when a redirect or the DNS points there', async () => {
  for (const location of ['http://127.0.0.1/', 'http://localhost/', 'http://192.168.1.1/admin', 'http://[::1]/', 'http://169.254.169.254/latest', 'file:///etc/passwd', 'https://asha.example:8443/']) {
    const w = world({ 'https://asha.example/': { status: 302, headers: { location } } }); w.add('asha.example'); await w.checker.run(); assert.equal(w.asked.length, 2, location); assert.equal(w.row('asha.example').check_status, 'by_hand', location);
  }
  let hits = 0; const server = http.createServer((q, r) => { hits++; r.end('secret'); }); await new Promise(r => server.listen(0, '127.0.0.1', r)); const { port } = server.address();
  const says = (address, family = 4) => (host, o, cb) => cb(null, o.all ? [{ address, family }] : address, family);
  try {
    for (const [a, f] of [['127.0.0.1', 4], ['::ffff:127.0.0.1', 6], ['10.0.0.8', 4], ['::1', 6], ['64:ff9b::7f00:1', 6]]) await assert.rejects(httpGet(`http://asha.example:${port}/`, { lookup: says(a, f) }), /private/i, a);
    await assert.rejects(httpGet(`http://127.0.0.1:${port}/`), /private/i); assert.equal(hits, 0);
  } finally { server.close(); }
});
test('the request names us honestly, and stops at the size and time limits', async () => {
  let ua; const server = http.createServer((q, r) => { ua = q.headers['user-agent']; if (q.url === '/slow') return; r.writeHead(200, { 'content-type': 'text/html' }); for (let i = 0; i < 40; i++) r.write('x'.repeat(100_000)); r.end(); }); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`, ok = { refuse: () => false };
  try { const r = await httpGet(base + '/', { ...ok, max: 500_000 }); assert.equal(ua, UA); assert.match(UA, /Meeticulous.*https:\/\/meeticulous\.com\/contact/); assert.ok(r.body.length <= 500_000); await assert.rejects(httpGet(base + '/slow', { ...ok, timeout: 150 })); } finally { server.closeAllConnections(); server.close(); }
});

// ---------- the job ----------
test('a website that does not open is tried with www and http, then left for a person', async () => {
  const e = Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); const w = world({ 'https://asha.example/robots.txt': e, 'https://www.asha.example/robots.txt': e, 'http://asha.example/': '<p>₹500</p>', 'https://ravi.example/robots.txt': e, 'https://www.ravi.example/robots.txt': e, 'http://ravi.example/robots.txt': e }); w.add('asha.example', 'ravi.example'); await w.checker.run();
  assert.equal(w.row('asha.example').check_status, 'done'); assert.deepEqual([w.row('ravi.example').check_status, w.row('ravi.example').check_code], ['by_hand', 'down']);
});
test('while this PC is offline nothing is marked, and the check carries on later', async () => {
  let online = false; const w = world({ 'https://asha.example/robots.txt': new Error('ENOTFOUND') }, { online: async () => online }); w.add('asha.example'); await w.checker.run(); assert.equal(w.row('asha.example').check_status, 'waiting'); assert.equal(w.asked.length, 0);
  online = true; w.web['https://asha.example/robots.txt'] = { status: 404 }; w.web['https://asha.example/'] = HOME; await w.checker.run(); assert.equal(w.row('asha.example').check_status, 'done');
});
test('results are kept for 30 days; a website that did not open may be tried after a day', async () => {
  const w = world({ 'https://asha.example/': HOME, 'https://ravi.example/': { status: 500 } }); w.add('asha.example', 'ravi.example'); await w.checker.run(); const n = w.asked.length, id = (s) => w.row(s).id; await w.checker.run(); assert.equal(w.asked.length, n);
  assert.match(recheck(w.O, id('asha.example'), { id: 1 }, w.clock.t).error, /30 days/); assert.match(recheck(w.O, id('ravi.example'), { id: 1 }, w.clock.t).error, /tomorrow/i); w.clock.add(DAY); assert.deepEqual(recheck(w.O, id('ravi.example'), { id: 1 }, w.clock.t), { ok: true }); assert.ok(recheck(w.O, id('asha.example'), { id: 1 }, w.clock.t).error);
  w.clock.add(30 * DAY); assert.deepEqual(recheck(w.O, id('asha.example'), { id: 1 }, w.clock.t), { ok: true }); w.web['https://asha.example/'] = '<p>Hello</p>'; await w.checker.run(); assert.deepEqual(w.found('asha.example'), [], 'old findings are replaced');
});
test('checks can be paused, and a blocked website is never opened', async () => {
  const w = world({ 'https://asha.example/': HOME }); w.add('asha.example', 'ravi.example'); setChecks(w.O, false, { id: 1 }); await w.checker.run(); assert.equal(w.asked.length, 0); assert.deepEqual(checksState(w.O), { on: false, waiting: 2 });
  addDnc(w.O, { domain: 'ravi.example' }); setChecks(w.O, true, { id: 1 }); await w.checker.run(); assert.ok(!w.urls().some(u => u.includes('ravi')));
});
test('no email address or phone number is saved by a check', async () => {
  const w = world({ 'https://asha.example/': `${HOME}<p>₹500, mail asha@asha.example or call 98765 43210, UPI asha@okbank</p><p>About me: asha@asha.example</p>` }); w.add('asha.example'); await w.checker.run();
  const all = JSON.stringify([w.db.prepare('SELECT * FROM prospects').all(), w.db.prepare('SELECT * FROM prospect_findings').all(), w.db.prepare('SELECT * FROM activity').all()]); assert.doesNotMatch(all, /asha@|98765/); assert.match(all, /₹500/);
});
test('a longer wait asked for by one address holds for the whole website', async () => {
  const w = world({ 'https://asha.example/robots.txt': 'User-agent: *\nCrawl-delay: 30', 'https://asha.example/': { status: 301, headers: { location: 'https://www.asha.example/' } }, 'https://www.asha.example/': HOME }); w.add('asha.example'); await w.checker.run(); assert.ok(w.asked.slice(1).every((a, i) => a.at - w.asked[i].at >= 30_000));
});
test('page addresses are saved without personal details in them', async () => {
  const w = world({ 'https://asha.example/': '<a href="/book?email=asha@letterbox.example&phone=9876543210">Book</a><a href="/?page_id=12">About</a>', 'https://asha.example/book?email=asha@letterbox.example&phone=9876543210': '₹500', 'https://asha.example/?page_id=12': 'My name is Asha' }); w.add('asha.example'); await w.checker.run();
  assert.deepEqual(w.found('asha.example').map(f => f.page_url), ['https://asha.example/book', 'https://asha.example/?page_id=12']); assert.doesNotMatch(w.row('asha.example').pages_json, /letterbox|98765/);
});
test('special address ranges are refused too', () => { for (const ip of ['198.18.0.1', '192.0.0.8', 'fec0::1', '64:ff9b:1::1', '::7f00:1', '::1']) assert.equal(isPrivate(ip), true, ip); for (const ip of ['8.8.8.8', '2606:4700::1', '::ffff:8.8.8.8']) assert.equal(isPrivate(ip), false, ip); });
