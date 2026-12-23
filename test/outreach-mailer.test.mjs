import { test } from 'node:test';
import assert from 'node:assert';
import { makeMailer } from '../outreach/mailer.mjs';
import { makeMailLoop } from '../outreach/worker.mjs';

const MIN = 60_000, NOW = Date.parse('2026-12-23T06:00:00Z');
const err = (o) => Object.assign(new Error('x'), o);
const LOGIN = { smtpUser: 'namaskar@rajmudra.example', smtpPass: 'abcd efgh ijkl mnop' };

function gmail({ boxes = {}, verify, send, login } = {}) {
  const g = { sent: [], opened: [], logins: [], closed: 0 };
  g.smtp = (user) => { g.logins.push(user); return { verify: async () => { if (verify) throw verify; }, sendMail: async (m) => { if (send) throw send; g.sent.push(m); }, close() {} }; };
  g.imap = () => { let box; return { on() {}, async connect() { if (login) throw login; }, async logout() { g.closed++; }, close() { g.closed++; },
    async list() { return [{ path: 'INBOX' }, { path: '[Gmail]/Gesendet', specialUse: '\\Sent' }, { path: '[Gmail]/Spam', specialUse: '\\Junk' }]; },
    async mailboxOpen(path, o) { g.opened.push([path, o.readOnly]); box = boxes[path] || { uidValidity: 1n, uidNext: 1, mail: {} }; return box; },
    async search(q) { if (g.broken) return false; g.query = q; const uids = Object.keys(box.mail).map(Number); if (q.uid) { const from = Number(q.uid.split(':')[0]), hit = uids.filter(u => u >= from); return hit.length ? hit : uids.slice(-1); } if (q.since) return uids; return Object.values(box.mail).some(s => s.includes(q.or?.[0]?.header['message-id'])) ? [1] : []; },
    async fetchAll(range, q) { g.fetched = q; return range.split(',').map(Number).filter(u => box.mail[u]).map(uid => ({ uid, source: Buffer.from(box.mail[uid]), internalDate: new Date(NOW) })); } }; };
  g.mailer = makeMailer(() => LOGIN, { smtp: g.smtp, imap: g.imap, now: () => NOW, resolver: g.resolver = { resolveTxt: async (n) => ({ 'rajmudra.example': [['v=spf1 include:_spf.goo', 'gle.com ~all']], 'google._domainkey.rajmudra.example': [['v=DKIM1; k=rsa; p=ABC']] })[n] || (() => { throw err({ code: 'ENOTFOUND' }); })() } });
  return g;
}
const mail = (n) => `From: a${n}@b.in\nMessage-ID: <${n}@b.in>\n\nHello ${n}`;
const MSG = { to: 'a@b.in', fromName: 'Asha', subject: 'Hi', text: 'Body', messageId: '<1@rajmudra.example>', inReplyTo: '<0@x>', references: '<0@x>' };

test('sends plain text from the mailbox, with the spaces taken out of the app password', async () => {
  const g = gmail(); await g.mailer.send(MSG); const [m] = g.sent;
  assert.deepEqual([m.from, m.to, m.text, m.messageId, m.inReplyTo, m.html], [{ name: 'Asha', address: LOGIN.smtpUser }, 'a@b.in', 'Body', MSG.messageId, '<0@x>', undefined]);
  assert.equal(g.logins[0].smtpPass, 'abcdefghijklmnop'); assert.equal(g.mailer.domain, 'rajmudra.example');
});
test('the designed version and its pictures go out with the plain text', async () => {
  const g = gmail(), pic = { cid: 'logo', content: Buffer.from('x') }; await g.mailer.send({ ...MSG, html: '<p>Body</p>', attachments: [pic] });
  assert.deepEqual([g.sent[0].text, g.sent[0].html, g.sent[0].attachments], ['Body', '<p>Body</p>', [pic]]);
});
test('only a definite refusal is retried or blocks an address', async () => {
  const kind = async (o) => { try { await gmail(o).mailer.send(MSG); return 'sent'; } catch (e) { return e.kind; } };
  assert.equal(await kind({ verify: err({ code: 'EAUTH', responseCode: 535 }) }), 'auth'); assert.equal(await kind({ verify: err({ code: 'EAUTH', responseCode: 454 }) }), 'temporary'); assert.equal(await kind({ verify: err({ code: 'EDNS' }) }), 'temporary');
  assert.equal(await kind({ send: err({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550, response: '550 5.1.1 no such user' }) }), 'rejected');
  assert.equal(await kind({ send: err({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550, response: '550 5.4.5 Daily user sending limit exceeded' }) }), 'temporary');
  assert.equal(await kind({ send: err({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 450 }) }), 'temporary'); assert.equal(await kind({ send: err({ code: 'EENVELOPE', command: 'MAIL FROM', responseCode: 550 }) }), 'temporary');
  assert.equal(await kind({ send: err({ code: 'EMESSAGE', command: 'DATA', responseCode: 552 }) }), 'temporary');
  for (const code of ['ETIMEDOUT', 'ECONNECTION', 'ESOCKET']) assert.equal(await kind({ send: err({ code, command: 'CONN' }) }), undefined, code); // may have been sent
});
test('looks in Sent, in any language, and never says "not there" when it could not look', async () => {
  const g = gmail({ boxes: { '[Gmail]/Gesendet': { uidValidity: 1n, uidNext: 2, mail: { 1: 'Message-ID: <1@rajmudra.example>' } } } });
  assert.equal(await g.mailer.findSent('<1@rajmudra.example>'), true); assert.equal(await g.mailer.findSent('<2@x>'), false); assert.deepEqual(g.opened[0], ['[Gmail]/Gesendet', true]);
  g.broken = true; await assert.rejects(g.mailer.findSent('<1@x>')); assert.equal(g.closed, 3);
});
test('reads the inbox and spam without changing anything, from where it left off', async () => {
  const inbox = { uidValidity: 7n, uidNext: 3, mail: { 1: mail(1), 2: mail(2) } }, g = gmail({ boxes: { INBOX: inbox, '[Gmail]/Spam': { uidValidity: 9n, uidNext: 2, mail: { 1: mail(5) } } } });
  const a = await g.mailer.fetchNew(); assert.deepEqual(a.messages.map(m => m.messageId), ['<1@b.in>', '<2@b.in>', '<5@b.in>']); assert.ok(g.opened.every(o => o[1] === true)); assert.equal(a.more, false); assert.equal(a.messages[0].receivedAt, NOW);
  const saved = JSON.parse(JSON.stringify(a.state)); assert.deepEqual((await g.mailer.fetchNew(saved)).messages, []);
  inbox.mail[3] = mail(3); inbox.uidNext = 4; assert.deepEqual((await g.mailer.fetchNew(saved)).messages.map(m => m.messageId), ['<3@b.in>']);
  inbox.uidValidity = 8n; assert.equal((await g.mailer.fetchNew(saved)).messages.length, 3); assert.equal((await g.mailer.fetchNew({ ...saved, user: 'old@x.in' })).messages.length, 4);
});
test('a full inbox is read in batches, missing nothing', async () => {
  const m = {}; for (let i = 1; i <= 60; i++) m[i] = mail(i); const g = gmail({ boxes: { INBOX: { uidValidity: 1n, uidNext: 61, mail: m } } });
  const got = []; let state, r; do { r = await g.mailer.fetchNew(state); state = r.state; got.push(...r.messages.map(x => x.messageId)); } while (r.more); assert.equal(new Set(got).size, 60); assert.equal(got.length, 60);
});
test('a refused mailbox password is reported as a sign-in problem', async () => { await assert.rejects(gmail({ login: err({ authenticationFailed: true }) }).mailer.fetchNew(), { kind: 'auth' }); });
test('the connection check says what is wrong in plain words', async () => {
  const g = gmail({ verify: err({ code: 'EAUTH', responseCode: 535 }) }), r = await g.mailer.check(); assert.deepEqual(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.ok])), { smtp: false, imap: true, spf: true, dkim: true, dmarc: false });
  assert.match(r.smtp.detail, /app password/i); assert.match(r.dmarc.detail, /v=DMARC1/); assert.ok(!JSON.stringify(r).includes('abcdefgh'));
  g.resolver.resolveTxt = async () => { throw err({ code: 'ETIMEOUT' }); }; assert.match((await g.mailer.check()).spf.detail, /couldn't check/i);
});
test('without a password nothing connects', async () => { const m = makeMailer(() => ({ smtpUser: 'a@b.in', smtpPass: '' }), { smtp: () => assert.fail(), imap: () => assert.fail() }); assert.equal(m.ready, false); await assert.rejects(m.send(MSG), { kind: 'auth' });
  const none = await makeMailer(() => ({ smtpUser: '', smtpPass: '' }), { resolver: { resolveTxt: () => assert.fail() } }).check(); assert.ok(Object.values(none).every(c => !c.ok && /\.env/.test(c.detail))); });

test('the loop reads mail every 5 minutes, always before sending, and first thing after sleep', async () => {
  let t = NOW; const did = [], mailer = { ready: true }; const loop = makeMailLoop({ mailer, now: () => t, poll: async () => { did.push('poll'); return { ok: true }; }, worker: { tick: async () => { did.push('tick'); } } });
  await loop.run(); assert.deepEqual(did, ['poll', 'tick']); t += MIN; await loop.run(); assert.equal(did.join(), 'poll,tick,tick'); t += 4 * MIN; await loop.run(); assert.deepEqual(did.slice(-2), ['poll', 'tick']);
  t += 60 * MIN; await loop.run(); assert.deepEqual(did.slice(-2), ['poll', 'tick']); mailer.ready = false; const n = did.length; t += 60 * MIN; await loop.run(); assert.equal(did.length, n);
});
test('after a refused password the loop waits an hour, unless told to try again', async () => {
  let t = NOW, polls = 0; const loop = makeMailLoop({ mailer: { ready: true }, now: () => t, poll: async () => { polls++; return { ok: false, kind: 'auth' }; }, worker: { tick: async () => {} } });
  await loop.run(); t += 30 * MIN; await loop.run(); assert.equal(polls, 1); loop.reset(); await loop.run(); assert.equal(polls, 2); t += 60 * MIN; await loop.run(); assert.equal(polls, 3);
});
test('one problem never stops the loop, and it never runs twice at once', async () => {
  let polls = 0; const loop = makeMailLoop({ mailer: { ready: true }, now: () => NOW, report: () => {}, poll: async () => { polls++; return { ok: true }; }, worker: { tick: async () => { throw new Error('disk full'); } } });
  await Promise.all([loop.run(), loop.run()]); assert.equal(polls, 1); await loop.run();
});
