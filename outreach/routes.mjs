// outreach/routes.mjs — /api/outreach/*. The caller has already checked the login and role.
import { approve, undoApprove, settleUnsure, pause, resume, sendingState, setSending, sentToday, todaysCap } from './queue.mjs';
import { addDnc, removeDnc, listDnc } from './dnc.mjs';
import { isUsableEmail } from './policy.mjs';
import { composeEmail } from './letter.mjs';

const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); return true; };

// who the emails come from. Going live is a separate, later step and can't be switched on here.
function saveSender(O, user, b) {
  const line = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const lines = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();
  const who = { senderName: line(b.senderName), legalName: line(b.legalName), address: lines(b.address), signature: lines(b.signature) }, testAddress = line(b.testAddress);
  if (!who.senderName || !who.legalName || !who.address) return { error: 'Fill in the sender name, business name and postal address.' };
  if (who.senderName.length > 80 || who.legalName.length > 120 || who.address.length > 300 || who.signature.length > 400) return { error: 'One of these is too long.' };
  if (!isUsableEmail(testAddress)) return { error: 'Enter your own email address for test emails.' };
  O.setSetting('identity', { ...O.getSetting('identity', {}), ...who }); setSending(O, { testAddress });
  O.log({ userId: user.id, action: 'sender details saved' });
  return { ok: true };
}

async function sendTest(O, user, mailer) {
  const who = O.getSetting('identity', {}), to = O.getSetting('sending', {}).testAddress;
  if (!who.senderName || !to) return { error: 'Save the sender details first.' };
  if (!mailer.ready) return { error: 'Add the mailbox and its app password to the .env file first.' };
  try {
    await mailer.send({ to, fromName: who.senderName, subject: '[Test] Leader-One can send email', ...composeEmail('Hello,\n\nThis is a test from Leader-One. If you can read it, sending works.\n\nYour emails to businesses will look like this one.', who) });
  } catch (e) { return { error: e.kind === 'rejected' ? 'Gmail refused your test address. Check it.' : e.kind ? e.message : 'The connection dropped. Look in your inbox to see whether the test arrived.' }; }
  O.log({ userId: user.id, action: 'connection test email sent' });
  return { ok: true };
}

export function makeRoutes({ O, auth, secrets, mailer, mailLoop, readBody, now = Date.now }) {
  return async function outreach(req, res, url, user) {
    const p = url.pathname.slice('/api/outreach'.length), at = `${req.method} ${p}`;
    const body = async () => JSON.parse((await readBody(req)) || '{}');
    const answer = (r) => json(res, r.error ? 400 : 200, r);
    if (at === 'GET /users') return json(res, 200, { users: auth.listUsers() });
    if (at === 'POST /users') return answer(auth.createUser(user, await body()));
    const one = req.method === 'POST' && p.match(/^\/users\/(\d+)$/);
    if (one) {
      const b = await body();
      if ('password' in b) return answer(auth.setPassword(user, one[1], b.password));
      if (typeof b.active === 'boolean') return answer(auth.setActive(user, one[1], b.active));
      return json(res, 400, { error: 'Nothing to change.' });
    }
    if (at === 'GET /sending') { const { paused, pausedReason, live } = sendingState(O); return json(res, 200, { paused, pausedReason, live, sent: sentToday(O, now()), cap: todaysCap(O, now()) }); }
    if (at === 'POST /pause') return answer(pause(O, { userId: user.id, now: now() }));
    if (at === 'POST /resume') return answer(resume(O, user, now()));
    const msg = req.method === 'POST' && p.match(/^\/messages\/(\d+)\/(approve|undo|settle)$/);
    if (msg) {
      const b = await body();
      if (msg[2] === 'approve') return answer(approve(O, msg[1], user, { warningsAck: b.warningsAck === true, now: now() }));
      if (msg[2] === 'undo') return answer(undoApprove(O, msg[1], user));
      return typeof b.sent === 'boolean' ? answer(settleUnsure(O, msg[1], user, b.sent)) : json(res, 400, { error: 'Say whether it was sent.' });
    }
    if (at === 'GET /dnc') return json(res, 200, { list: listDnc(O) });
    if (at === 'POST /dnc') { const b = await body(); try { return json(res, 200, { id: addDnc(O, { email: b.email, phone: b.phone, reason: String(b.reason || ''), userId: user.id, now: now() }) }); } catch (e) { return json(res, 400, { error: e.message }); } }
    const gone = req.method === 'DELETE' && p.match(/^\/dnc\/(\d+)$/);
    if (gone) return answer(removeDnc(O, gone[1], user));
    if (at === 'GET /settings') {
      const { lastOkAt = null, error = null } = O.getSetting('inbox') ?? {}, { senderName = '', legalName = '', address = '', signature = '' } = O.getSetting('identity', {}), s = sendingState(O);
      return json(res, 200, { connections: secrets().status(), live: s.live, identity: { senderName, legalName, address, signature }, testAddress: s.testAddress || '', inbox: { lastOkAt, error } });
    }
    if (at === 'POST /settings') return answer(saveSender(O, user, await body()));
    if (at === 'POST /check-mail') { const checks = await mailer.check(); if (checks.imap.ok) mailLoop.reset(); return json(res, 200, { checks }); }
    if (at === 'POST /test-email') return answer(await sendTest(O, user, mailer));
    return false;
  };
}
