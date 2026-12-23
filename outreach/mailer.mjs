// outreach/mailer.mjs — the only file that talks to Gmail: sends, reads, and checks the connection.
// Reading never marks, moves or deletes anything.
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { defaultResolver } from './domains.mjs';

const DAY = 86400_000, SECOND = 1000;
const BATCH = 25, LOOK_BACK = 30 * DAY, MAX_SIZE = 1_000_000;
const fail = (kind, message, cause) => Object.assign(new Error(message, { cause }), { kind });
const NO_LOGIN = 'Add the mailbox and its app password to the .env file.';
const REFUSED = "Google refused the sign-in. Check SMTP_USER and the 16-letter app password in the .env file.";

const realSmtp = (s) => nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: s.smtpUser, pass: s.smtpPass },
  connectionTimeout: 20 * SECOND, greetingTimeout: 20 * SECOND, socketTimeout: 60 * SECOND, disableFileAccess: true, disableUrlAccess: true });
const realImap = (s) => new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: s.smtpUser, pass: s.smtpPass },
  logger: false, disableAutoIdle: true, connectionTimeout: 20 * SECOND, greetingTimeout: 20 * SECOND, socketTimeout: 60 * SECOND });

// ---------- turning a raw email into plain facts ----------
// HTML to plain text in one pass, so no crafted email can make it slow. Quoted parts get "> ".
export function htmlToText(html) {
  const src = String(html || '').slice(0, 500_000), low = src.toLowerCase();
  let out = '', i = 0, quoted = 0;
  const line = () => { out += '\n' + (quoted > 0 ? '> ' : ''); };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    out += src.slice(i, lt < 0 ? src.length : lt).replace(/\s+/g, ' ');
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) { const end = src.indexOf('-->', lt); if (end < 0) break; i = end + 3; continue; }
    const gt = src.indexOf('>', lt); if (gt < 0) break;
    const [, slash, tag] = /^<(\/?)([a-z0-9]*)/.exec(low.slice(lt, lt + 20)) || [];
    i = gt + 1;
    if (!slash && ['script', 'style', 'head', 'title'].includes(tag)) { const end = low.indexOf(`</${tag}`, i); if (end < 0) break; i = end; continue; }
    if (tag === 'blockquote') { quoted = Math.max(0, quoted + (slash ? -1 : 1)); line(); }
    else if (['br', 'p', 'div', 'tr', 'li', 'hr', 'table', 'h1', 'h2', 'h3'].includes(tag)) line();
  }
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'" };
  return out.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (all, e) => {
    if (e[0] !== '#') return named[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }).split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const idsIn = (s) => String(s || '').match(/<[^<>\s]{1,300}>/g) || [];

export async function readMail(source, receivedAt) {
  const mail = await simpleParser(source, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true, keepDeliveryStatus: true });
  const header = (k) => { const v = mail.headers?.get(k); return typeof v === 'string' ? v.toLowerCase() : ''; };
  const auto = header('auto-submitted');
  const out = { messageId: mail.messageId || null, ids: [...new Set([...idsIn(mail.inReplyTo), ...idsIn([].concat(mail.references || []).join(' '))])],
    from: (mail.from?.value?.[0]?.address || '').toLowerCase(), subject: mail.subject || '', text: mail.text?.trim() ? mail.text : htmlToText(mail.html), receivedAt,
    auto: !!(auto && !auto.startsWith('no')) || !!header('x-autoreply') || !!header('x-autorespond') || ['auto_reply', 'bulk', 'list', 'junk'].includes(header('precedence')) };
  const report = mail.attachments.find(a => a.contentType === 'message/delivery-status');
  if (report) {
    const s = report.content.toString('latin1'), field = (re) => (re.exec(s)?.[1] || '').trim().toLowerCase();
    out.bounce = { failed: field(/^action:[ \t]*(\S+)/im) === 'failed', code: field(/^status:[ \t]*(\d\.\d+\.\d+)/im), to: field(/^(?:final|original)-recipient:[ \t]*[^;\n]*;[ \t]*<?([^\s<>]+)/im) };
    // the email that bounced is quoted at the end of the report
    out.ids = [...new Set([...out.ids, ...[...source.toString('latin1').matchAll(/^message-id:\s{0,10}(<[^<>\s]{1,300}>)/gim)].map(m => m[1])])].filter(id => id !== out.messageId);
  }
  return out;
}

// ---------- what a failed send means ----------
// No kind means "it may have been sent": the worker then looks in Sent instead of trying again.
function sendError(e, beforeSending) {
  const code = e.responseCode || 0, enhanced = /\b[45]\.\d{1,3}\.\d{1,3}\b/.exec(e.response || '')?.[0];
  if (e.code === 'EAUTH') return code >= 400 && code < 500 ? fail('temporary', 'Gmail is busy. The app will try again.', e) : fail('auth', REFUSED, e);
  if (beforeSending) return fail('temporary', "Couldn't reach Gmail.", e);
  if (e.code === 'EENVELOPE' || e.code === 'EMESSAGE') {
    const badAddress = e.command === 'RCPT TO' && code >= 500 && (!enhanced || enhanced.startsWith('5.1.')); // not our own daily limit
    return badAddress ? fail('rejected', 'The address was refused.', e) : fail('temporary', `Gmail did not accept the email${code ? ` (${code})` : ''}.`, e);
  }
  return fail(undefined, 'The connection dropped while sending.', e);
}

export function makeMailer(getSecrets, { smtp = realSmtp, imap = realImap, resolver = defaultResolver(), now = Date.now } = {}) {
  // read each time, so a corrected password works without a restart. Google shows it with spaces.
  const login = () => { const s = getSecrets(); return { smtpUser: s.smtpUser, smtpPass: s.smtpPass.replace(/\s/g, '') }; };
  const usable = () => { const s = login(); if (!s.smtpUser || !s.smtpPass) throw fail('auth', NO_LOGIN); return s; };
  const address = () => login().smtpUser.toLowerCase();

  async function withMailbox(fn) {
    const s = usable(), client = imap(s);
    client.on('error', () => {}); // the call in progress fails too; without this the app would stop
    try { await client.connect(); }
    catch (e) { client.close(); throw e.authenticationFailed ? fail('auth', REFUSED, e) : fail('temporary', "Couldn't reach Gmail.", e); }
    try { return await fn(client); }
    finally { try { await client.logout(); } catch { client.close(); } }
  }
  const folder = async (client, use) => (await client.list()).find(f => f.specialUse === use)?.path; // names differ by language
  const search = async (client, query) => { const r = await client.search(query, { uid: true }); if (!Array.isArray(r)) throw fail('temporary', "Gmail couldn't search the mailbox."); return r; };

  async function findSent(id) {
    return withMailbox(async (client) => {
      const sent = await folder(client, '\\Sent'); if (!sent) throw fail('temporary', "Can't see the Sent folder.");
      await client.mailboxOpen(sent, { readOnly: true });
      return (await search(client, { or: [{ header: { 'message-id': id } }, { header: { 'x-google-original-message-id': id } }] })).length > 0;
    });
  }

  // state remembers the last message seen in each folder. more: call again, there is another batch.
  async function fetchNew(state) {
    const user = address(), before = state?.user === user ? state.boxes : {}, boxes = {}, messages = []; let more = false;
    await withMailbox(async (client) => {
      const spam = await folder(client, '\\Junk');
      for (const path of ['INBOX', spam].filter(Boolean)) {
        const box = await client.mailboxOpen(path, { readOnly: true }), v = String(box.uidValidity), known = before[path]?.v === v ? before[path].next : null;
        const found = (await search(client, known ? { uid: `${known}:*` } : { since: new Date(now() - LOOK_BACK) }))
          .filter(u => !known || u >= known).sort((a, b) => a - b); // "9:*" also returns the last message when it is older than 9
        const batch = found.slice(0, BATCH); if (found.length > BATCH) more = true;
        for (const m of batch.length ? await client.fetchAll(batch.join(','), { uid: true, internalDate: true, source: { maxLength: MAX_SIZE } }, { uid: true }) : []) {
          try { messages.push(await readMail(m.source, new Date(m.internalDate || now()).getTime())); } catch { messages.push({ unreadable: true }); }
        }
        const seen = batch.length ? batch.at(-1) + 1 : 1;
        boxes[path] = { v, next: found.length > BATCH ? seen : Math.max(seen, known || 1, Number(box.uidNext) || 1) };
      }
    });
    return { messages, state: { user, boxes }, more };
  }

  async function check() {
    const domain = address().split('@')[1] || '';
    const attempt = async (good, fn) => { try { await fn(); return { ok: true, detail: good }; } catch (e) { return { ok: false, detail: e.kind ? e.message : "Couldn't reach Gmail. Check the internet connection." }; } };
    const record = async (name, test, good, bad) => {
      if (!domain) return { ok: false, detail: NO_LOGIN };
      let found; try { found = (await resolver.resolveTxt(name)).map(r => r.join('')); }
      catch (e) { if (!['ENODATA', 'ENOTFOUND'].includes(e.code)) return { ok: false, detail: "Couldn't check this just now. Try again in a minute." }; found = []; }
      return found.some(r => test.test(r)) ? { ok: true, detail: good } : { ok: false, detail: bad };
    };
    const [smtpOk, imapOk, spf, dkim, dmarc] = await Promise.all([
      attempt('Gmail accepts the login for sending.', async () => { const t = smtp(usable()); try { await t.verify(); } catch (e) { throw sendError(e, true); } finally { t.close(); } }),
      attempt('The app can read replies.', () => withMailbox(async (c) => { if (!await folder(c, '\\Sent')) throw fail('temporary', "Can't see the Sent folder."); await c.mailboxOpen('INBOX', { readOnly: true }); })),
      record(domain, /^v=spf1\b.*\b_spf\.google\.com\b/i, 'Google may send for your domain.', `Add "include:_spf.google.com" to the SPF record of ${domain}.`),
      record(`google._domainkey.${domain}`, /\bp=[a-z0-9+/]/i, 'Your emails are signed.', 'Turn on DKIM in the Google Workspace admin console.'),
      record(`_dmarc.${domain}`, /^v=DMARC1\b/i, 'Your domain has a DMARC record.', `Add a TXT record named _dmarc.${domain} with the value: v=DMARC1; p=none`),
    ]);
    return { smtp: smtpOk, imap: imapOk, spf, dkim, dmarc };
  }

  return {
    get ready() { const s = login(); return !!(s.smtpUser && s.smtpPass); },
    get address() { return address(); },
    get domain() { return address().split('@')[1]; },
    async send({ to, fromName, subject, text, html, attachments, messageId, inReplyTo, references }) {
      const s = usable(), t = smtp(s);
      try {
        // signing in first means these failures are certain: nothing was sent
        try { await t.verify(); } catch (e) { throw sendError(e, true); }
        try { await t.sendMail({ from: { name: fromName, address: s.smtpUser }, to, subject, text, html, attachments, messageId, inReplyTo, references }); } catch (e) { throw sendError(e, false); }
      } finally { t.close(); }
    },
    findSent, fetchNew, check,
  };
}
