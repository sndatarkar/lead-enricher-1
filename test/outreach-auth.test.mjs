import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeWorld } from './helpers/outreach.mjs';
import { makeAuth, canAccess } from '../outreach/auth.mjs';
import { loadSecrets } from '../outreach/secrets.mjs';

const OWNER = { username: 'Owner', name: 'Olive', password: 'owner password' };
const ENG = { username: 'gita', name: 'Gita', password: 'engineer pass', role: 'gtm_engineer' };
function world() { const w = makeWorld(); const auth = makeAuth(w.O, { now: w.clock.now }); return { ...w, auth }; }
function ready() { const w = world(); const owner = w.auth.createOwner(w.auth.setupCode, OWNER).user; const eng = w.auth.createUser(owner, ENG).user; return { ...w, owner, eng }; }
const cookie = (t) => `other=1; leader_session=${t}`;

test('owner creation needs the setup code and works only once', () => {
  const { auth } = world();
  assert.equal(auth.needsSetup(), true);
  assert.ok(auth.createOwner('WRONG', OWNER).error); assert.equal(auth.needsSetup(), true);
  assert.equal(auth.createOwner(auth.setupCode.toLowerCase(), OWNER).user.role, 'owner');
  assert.equal(auth.needsSetup(), false);
  assert.ok(auth.createOwner(auth.setupCode, { ...OWNER, username: 'second' }).error);
});
test('guessing the setup code is blocked after five tries', () => {
  const { auth, clock } = world();
  for (let i = 0; i < 5; i++) auth.createOwner('WRONG', OWNER);
  assert.match(auth.createOwner(auth.setupCode, OWNER).error, /15 minutes/);
  clock.add(15 * 60_000 + 1); assert.ok(auth.createOwner(auth.setupCode, OWNER).user);
});
test('passwords are stored as salted scrypt hashes', () => {
  const w = ready(); w.auth.createUser(w.owner, { ...ENG, username: 'same' });
  const h = w.db.prepare(`SELECT pass_hash FROM users WHERE username IN ('gita','same')`).all().map(r => r.pass_hash);
  assert.notEqual(h[0], h[1]); for (const x of h) { assert.match(x, /^scrypt\$/); assert.ok(!x.includes('engineer')); }
});
test('sign in works whatever the capitals in the username; the password must match', () => {
  const { auth } = ready();
  const r = auth.login('OWNER', 'owner password'); assert.equal(r.user.name, 'Olive'); assert.equal('pass_hash' in r.user, false);
  assert.equal(auth.userFor(cookie(r.token)).username, 'Owner');
  assert.equal(auth.login('owner', 'Owner password').error, auth.login('nobody', 'x').error);
});
test('five wrong passwords lock that username for 15 minutes', () => {
  const { auth, clock } = ready();
  for (let i = 0; i < 5; i++) auth.login('gita', 'nope');
  assert.match(auth.login('GITA', 'engineer pass').error, /15 minutes/);
  assert.ok(auth.login('owner', 'owner password').token);
  clock.add(15 * 60_000 + 1); assert.ok(auth.login('gita', 'engineer pass').token);
});
test('a correct sign in clears earlier mistakes', () => {
  const { auth } = ready();
  for (let r = 0; r < 3; r++) { for (let i = 0; i < 4; i++) auth.login('gita', 'nope'); assert.ok(auth.login('gita', 'engineer pass').token); }
});
test('only a hash of the session token is stored, and it ends after 30 days', () => {
  const { auth, db, clock } = ready(); const { token } = auth.login('gita', 'engineer pass');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM sessions').all()).includes(token));
  clock.add(30 * 86400_000 - 1000); assert.ok(auth.userFor(cookie(token)));
  clock.add(2000); assert.equal(auth.userFor(cookie(token)), null);
});
test('signing out ends only that session', () => {
  const { auth } = ready(); const a = auth.login('gita', 'engineer pass').token, b = auth.login('gita', 'engineer pass').token;
  auth.logout(cookie(a)); assert.equal(auth.userFor(cookie(a)), null); assert.ok(auth.userFor(cookie(b)));
});
test('disabled users lose their session at once and cannot sign in', () => {
  const { auth, owner, eng } = ready(); const { token } = auth.login('gita', 'engineer pass');
  assert.ok(auth.setActive(owner, eng.id, false).user); assert.equal(auth.userFor(cookie(token)), null);
  assert.ok(auth.login('gita', 'engineer pass').error);
  auth.setActive(owner, eng.id, true); assert.ok(auth.login('gita', 'engineer pass').token);
});
test('a new password ends old sessions', () => {
  const { auth, owner, eng } = ready(); const { token } = auth.login('gita', 'engineer pass');
  assert.ok(auth.setPassword(owner, eng.id, 'brand new pass').user);
  assert.equal(auth.userFor(cookie(token)), null); assert.ok(auth.login('gita', 'engineer pass').error); assert.ok(auth.login('gita', 'brand new pass').token);
});
test('only an owner can manage people, and cannot lock themselves out', () => {
  const { auth, owner, eng } = ready();
  assert.ok(auth.createUser(eng, { ...ENG, username: 'x1x' }).error); assert.ok(auth.setPassword(eng, owner.id, 'hacked it all').error); assert.ok(auth.setActive(eng, owner.id, false).error);
  assert.ok(auth.setActive(owner, owner.id, false).error);
});
test('weak or duplicate details are refused with a reason', () => {
  const { auth, owner } = ready();
  for (const bad of [{ password: 'short' }, { username: 'a' }, { username: 'has space' }, { username: 'GITA' }, { role: 'admin' }, { name: ' ' }, { password: 'newperson99', username: 'newperson99' }])
    assert.ok(auth.createUser(owner, { ...ENG, username: 'newone', ...bad }).error, JSON.stringify(bad));
});
test('changes to people are logged without passwords', () => {
  const { db } = ready(); const log = JSON.stringify(db.prepare('SELECT * FROM activity').all());
  assert.match(log, /user added/); assert.ok(!log.includes('engineer pass'));
});
test('the GTM Engineer list allows daily work and denies everything else', () => {
  const eng = { role: 'gtm_engineer' }, owner = { role: 'owner' };
  for (const [m, p] of [['GET', '/'], ['GET', '/api/me'], ['GET', '/api/gmaps/tw-leads'], ['GET', '/api/gmaps/stats'], ['GET', '/api/progress'], ['POST', '/api/gmaps/jobs'], ['POST', '/api/gmaps/jobs/3/stop'],
    ['POST', '/api/gmaps/leads/ChIJ%2Fx/status'], ['POST', '/api/gmaps/enrich'], ['GET', '/api/gmaps/schedules']]) assert.equal(canAccess(eng, m, p), true, p);
  for (const [m, p] of [['GET', '/api/gmaps/tw-export.csv'], ['GET', '/api/gmaps/export.json'], ['GET', '/api/gmaps/leads'], ['POST', '/api/gmaps/tw-regrade-all'], ['POST', '/api/gmaps/grade-all'], ['GET', '/admin/lists'], ['GET', '/admin/lists/a/b.csv'],
    ['GET', '/api/export.csv'], ['GET', '/api/rows'], ['POST', '/api/reset'], ['POST', '/api/ingest'], ['GET', '/api/backup'], ['POST', '/api/backup/folder'], ['GET', '/api/outreach/users'], ['POST', '/api/outreach/users'], ['GET', '/api/outreach/settings'],
    ['PUT', '/api/gmaps/stats'], ['GET', '/api/something-new'], ['GET', '/api/gmaps/stats/../tw-export.csv']]) { assert.equal(canAccess(eng, m, p), false, p); }
  assert.equal(canAccess(owner, 'GET', '/api/something-new'), true); assert.equal(canAccess(null, 'GET', '/'), false);
});
test('secrets come from the file, stay out of process.env, and never print', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'leader-env-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, '.env'); fs.writeFileSync(f, 'SMTP_USER=me@x.in\nSMTP_PASS="abcd efgh"\nAI_API_KEY=\n');
  const s = loadSecrets(f);
  assert.deepEqual([s.smtpUser, s.smtpPass, s.aiKey], ['me@x.in', 'abcd efgh', '']);
  assert.deepEqual(s.status(), { email: true, ai: false });
  assert.ok(!JSON.stringify(s).includes('abcd')); assert.equal(process.env.SMTP_PASS, undefined);
  assert.deepEqual(loadSecrets(path.join(d, 'missing')).status(), { email: false, ai: false });
});
