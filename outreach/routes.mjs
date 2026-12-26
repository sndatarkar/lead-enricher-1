// outreach/routes.mjs — /api/outreach/*. The caller has already checked the login and role.
import { approve, undoApprove, settleUnsure, pause, resume, sendingState, setSending, sentToday, todaysCap } from './queue.mjs';
import { addDnc, removeDnc, listDnc } from './dnc.mjs';
import { isUsableEmail } from './policy.mjs';
import { POPPINS, composeEmail } from './letter.mjs';
import { openFollowup } from './followups.mjs';
import { checklist, goLive, goTest } from './golive.mjs';
import { labelReply, listReplies, openReplies, readThread, results, sendReply } from './replies.mjs';
import { listEmails, neverContact, openDraft, readEmail, saveDraft, skipDraft } from './drafts.mjs';

const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); return true; };

// who the emails come from. Going live is a separate, later step and can't be switched on here.
function saveSender(O, user, b) {
  const line = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const lines = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();
  const who = { senderName: line(b.senderName), legalName: line(b.legalName), address: lines(b.address), signature: lines(b.signature) }, testAddress = line(b.testAddress), services = lines(b.services), voice = lines(b.voice), proof = lines(b.proof), page = line(b.booking), booking = !page || /^[a-z][a-z0-9+.-]*:/i.test(page) ? page : 'https://' + page;
  if (!who.senderName || !who.legalName || !who.address) return { error: 'Fill in the sender name, business name and postal address.' };
  if (who.senderName.length > 80 || who.legalName.length > 120 || who.address.length > 300 || who.signature.length > 400 || services.length > 2000 || voice.length > 8000 || proof.length > 4000) return { error: 'One of these is too long.' };
  if (booking && !/^https:\/\/[\w-]+(\.[\w-]+)+(\/[^\s<>"'`]*)?$/.test(booking)) return { error: 'Enter a full web address for your booking page, starting with https://' };
  if (!isUsableEmail(testAddress)) return { error: 'Enter your own email address for test emails.' };
  O.setSetting('identity', { ...O.getSetting('identity', {}), ...who }); setSending(O, { testAddress }); O.setSetting('services', services); O.setSetting('voice', voice); O.setSetting('proof', proof); O.setSetting('booking', booking);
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

// the letter as it will look, with its pictures written into the page
function preview(O, body) {
  const { html, attachments } = composeEmail(String(body ?? '').slice(0, 10_000), O.getSetting('identity', {}));
  return attachments.reduce((h, a) => h.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString('base64')}`), html.replace(POPPINS, '').replace('</body>', POPPINS + '</body>')); // last, so a slow font doesn't hold up the text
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
      if (typeof b.prospects === 'boolean') return answer(auth.setProspects(user, one[1], b.prospects));
      return json(res, 400, { error: 'Nothing to change.' });
    }
    if (at === 'GET /sending') { const { paused, pausedReason, live } = sendingState(O); return json(res, 200, { replies: openReplies(O), paused, pausedReason, live, sent: sentToday(O, now()), cap: todaysCap(O, now()) }); }
    if (at === 'POST /pause') return answer(pause(O, { userId: user.id, now: now() }));
    if (at === 'POST /resume') return answer(resume(O, user, now()));
    if (at === 'GET /emails') { const r = listEmails(O, url.searchParams.get('tab') || 'write', url.searchParams.get('q') || '', now()); return r ? json(res, 200, r) : json(res, 400, { error: 'No such list.' }); }
    if (at === 'GET /replies') { const r = listReplies(O, url.searchParams.get('tab') || 'open'); return r ? json(res, 200, { ...r, checked: O.getSetting('inbox')?.lastOkAt ?? null, problem: O.getSetting('inbox')?.error ?? null }) : json(res, 400, { error: 'No such list.' }); }
    if (at === 'GET /results') return json(res, 200, results(O));
    const thread = p.match(/^\/replies\/(\d+)(?:\/(send|label))?$/);
    if (thread && at.startsWith('GET') && !thread[2]) { const t = readThread(O, thread[1]); return t ? json(res, 200, t) : json(res, 404, { error: "Can't find that reply." }); }
    if (thread && at.startsWith('POST') && thread[2]) { const b = await body(); return answer(thread[2] === 'send' ? sendReply(O, thread[1], b.body, user, now()) : labelReply(O, thread[1], b.label, user, now())); }
    if (at === 'POST /drafts') return answer(openDraft(O, (await body()).leadKey, user));
    if (at === 'POST /followups') return answer(openFollowup(O, (await body()).leadKey, user, now()));
    if (at === 'POST /preview') return json(res, 200, { html: preview(O, (await body()).body) });
    const read = req.method === 'GET' && p.match(/^\/messages\/(\d+)$/);
    if (read) { const r = readEmail(O, read[1]); return r ? json(res, 200, r) : json(res, 404, { error: "Can't find that email." }); }
    const msg = req.method === 'POST' && p.match(/^\/messages\/(\d+)\/(approve|undo|settle|save|skip|never)$/);
    if (msg) {
      const b = await body();
      if (msg[2] === 'approve') return answer(approve(O, msg[1], user, { warningsAck: b.warningsAck === true, now: now() }));
      if (msg[2] === 'save') return answer(saveDraft(O, msg[1], b, user));
      if (msg[2] === 'skip') return answer(skipDraft(O, msg[1], b.reason, user));
      if (msg[2] === 'never') return answer(neverContact(O, msg[1], user, now()));
      if (msg[2] === 'undo') return answer(undoApprove(O, msg[1], user));
      return typeof b.sent === 'boolean' ? answer(settleUnsure(O, msg[1], user, b.sent)) : json(res, 400, { error: 'Say whether it was sent.' });
    }
    if (at === 'GET /dnc') return json(res, 200, { list: listDnc(O) });
    if (at === 'POST /dnc') { const b = await body(); try { return json(res, 200, { id: addDnc(O, { email: b.email, phone: b.phone, reason: String(b.reason || ''), userId: user.id, now: now() }) }); } catch (e) { return json(res, 400, { error: e.message }); } }
    const gone = req.method === 'DELETE' && p.match(/^\/dnc\/(\d+)$/);
    if (gone) return answer(removeDnc(O, gone[1], user));
    if (at === 'GET /settings') {
      const { lastOkAt = null, error = null } = O.getSetting('inbox') ?? {}, { senderName = '', legalName = '', address = '', signature = '' } = O.getSetting('identity', {}), s = sendingState(O);
      return json(res, 200, { connections: secrets().status(), live: s.live, identity: { senderName, legalName, address, signature }, testAddress: s.testAddress || '', services: O.getSetting('services', ''), voice: O.getSetting('voice', ''), proof: O.getSetting('proof', ''), booking: O.getSetting('booking', ''), inbox: { lastOkAt, error } });
    }
    if (at === 'POST /settings') return answer(saveSender(O, user, await body()));
    if (at === 'POST /go-live/check') return json(res, 200, { items: await checklist(O, { mailer, now }) });
    if (at === 'POST /go-live') return answer(await goLive(O, user, await body(), { mailer, now }));
    if (at === 'POST /test-mode') return answer(goTest(O, user));
    if (at === 'POST /check-mail') { const checks = await mailer.check(); if (checks.imap.ok) mailLoop.reset(); return json(res, 200, { checks }); }
    if (at === 'POST /test-email') return answer(await sendTest(O, user, mailer));
    return false;
  };
}
