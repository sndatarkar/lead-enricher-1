// outreach/routes.mjs — /api/outreach/*. The caller has already checked the login and role.
import { approve, undoApprove, settleUnsure, pause, resume, sendingState, sentToday, todaysCap } from './queue.mjs';
import { addDnc, removeDnc, listDnc } from './dnc.mjs';

const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); return true; };

export function makeRoutes({ O, auth, secrets, readBody, now = Date.now }) {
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
    if (at === 'GET /settings') return json(res, 200, { connections: secrets().status() });
    return false;
  };
}
