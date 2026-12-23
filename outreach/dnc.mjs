// outreach/dnc.mjs — people we must never contact again, by email or phone.
const mail = (e) => String(e || '').trim().toLowerCase();
const last10 = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };

const find = (O, email, phone) => O.db.prepare(`SELECT id FROM dnc WHERE (?1<>'' AND email=?1) OR (?2<>'' AND phone=?2) LIMIT 1`).get(email, phone);
export const isDnc = (O, { email, phone } = {}) => !!find(O, mail(email), last10(phone));

export function addDnc(O, { email, phone, reason = '', userId = null, now = Date.now() }) {
  const e = mail(email), p = last10(phone);
  if (!e && !p) throw new Error('Enter an email address or a phone number.');
  const had = O.db.prepare('SELECT id FROM dnc WHERE email IS ? AND phone IS ?').get(e || null, p || null);
  if (had) return had.id;
  const id = Number(O.db.prepare('INSERT INTO dnc (email,phone,reason,added_by,ts) VALUES (?,?,?,?,?)').run(e || null, p || null, reason, userId, now).lastInsertRowid);
  O.log({ userId, action: 'do not contact added', detail: { id, reason } });
  return id;
}

export function removeDnc(O, id, user) {
  if (user?.role !== 'owner') return { error: 'Only the owner can remove this.' };
  if (!O.db.prepare('DELETE FROM dnc WHERE id=?').run(Number(id) || 0).changes) return { error: "Can't find that entry." };
  O.log({ userId: user.id, action: 'do not contact removed', detail: { id: Number(id) } });
  return { ok: true };
}
export const listDnc = (O) => O.db.prepare('SELECT * FROM dnc ORDER BY id DESC').all();
