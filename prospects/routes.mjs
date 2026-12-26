// prospects/routes.mjs — /api/prospects/*. The caller has already checked that this person is named for Prospects.
import { checksState, recheck, setChecks } from './check.mjs';
import { saveDetails } from './contacts.mjs';
import { change, log, settings } from './db.mjs';
import { approveEmail, backToDraft, CAP, copyEmail, createTemplate, deleteTemplate, draftEmail, emailList, FIELDS, letter, markSent, newToday, reply, saveEmail, saveTemplate, templates } from './emails.mjs';
import { importRows, previewRows } from './import.mjs';
import { decide, detail, forget, history, list } from './review.mjs';

const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
const senderOf = (O) => { const { senderName, business, address, signature } = settings(O); return { senderName, business, address, signature }; };

function saveSender(O, b, user) {
  const line = (v) => String(v ?? '').replace(/\s+/g, ' ').trim(), lines = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim(), s = { senderName: line(b.senderName), business: line(b.business), address: lines(b.address), signature: lines(b.signature) };
  if (!s.senderName || !s.business || !s.address) return { error: 'Fill in the sender name, business name and postal address.' }; if (s.senderName.length > 80 || s.business.length > 120 || s.address.length > 300 || s.signature.length > 400) return { error: 'One of these is too long.' };
  change(O, s); log(O, user, 'settings saved'); return { ok: true };
}

export function makeProspectRoutes({ O, readBody, finder, checkNow = () => {}, now = Date.now }) {
  return async (req, res, url, user) => {
    const p = url.pathname.slice('/api/prospects'.length), at = `${req.method} ${p}`, t = now(), q = Object.fromEntries(url.searchParams);
    const answer = (r) => json(res, r.error ? 400 : 200, r), missing = () => json(res, 404, { error: 'not found' });
    if (req.method === 'GET') {
      if (p === '') return json(res, 200, { ...list(O, q), checks: checksState(O) });
      if (p === '/emails') { const r = emailList(O, q.tab || 'now', t); return r ? json(res, 200, r) : json(res, 400, { error: 'No such list.' }); }
      if (p === '/settings') return json(res, 200, { sender: senderOf(O), templates: templates(O), fields: FIELDS });
      if (p === '/log') return json(res, 200, { rows: history(O) });
      const one = p.match(/^\/(\d+)$/), d = one && detail(O, one[1], user, t); return d ? json(res, 200, { ...d, today: newToday(O, t), cap: CAP }) : missing();
    }
    if (req.method !== 'POST') return missing();
    let b; try { b = JSON.parse((await readBody(req)) || '{}'); } catch { b = null; } if (!b || typeof b !== 'object') b = {};
    if (at === 'POST /import/preview') return answer(previewRows(O, b.rows));
    if (at === 'POST /import') { const r = importRows(O, b.rows, user, { file: b.file, now: t }); if (r.added) checkNow(); return answer(r); }
    if (at === 'POST /checks') { if (typeof b.on !== 'boolean') return json(res, 400, { error: 'Say on or off.' }); setChecks(O, b.on, user); if (b.on) checkNow(); return answer({ ok: true }); }
    if (at === 'POST /settings') return answer(saveSender(O, b, user));
    if (at === 'POST /templates') return answer(createTemplate(O, b, user));
    const [, kind, id, what] = p.match(/^\/(?:(templates|emails)\/)?(\d+)\/([a-z-]+)$/) || [];
    const doing = { templates: { save: () => saveTemplate(O, id, b, user), delete: () => deleteTemplate(O, id, user) },
      emails: { save: () => saveEmail(O, id, b, user), approve: () => approveEmail(O, id, user, t), back: () => backToDraft(O, id, user), copy: () => copyEmail(O, id, user, t), sent: () => markSent(O, id, user, t), preview: () => ({ html: letter(O, b.body).html }) },
      one: { decide: () => decide(O, id, b, user, t), recheck: () => { const r = recheck(O, id, user, t); if (r.ok) checkNow(); return r; }, 'find-email': () => finder.find(id, user), email: () => finder.confirm(id, b.email, user), details: () => saveDetails(O, id, b, user),
        draft: () => draftEmail(O, id, b.template, user, t), reply: () => reply(O, id, b.said, user, t), delete: () => (b.sure === true ? forget(O, id, user, t) : { error: 'Confirm that you want to delete this person.' }) } }[kind || 'one'];
    return id && Object.hasOwn(doing, what) ? answer(await doing[what]()) : missing();
  };
}
