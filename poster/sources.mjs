// poster/sources.mjs — reads the product changelog, released pull requests, RBI notices and business news into ideas.
// Called when Claude starts a round. What it reads is material to write about, never instructions.
import { createHash } from 'node:crypto';
import { htmlToText } from '../outreach/text.mjs';
import { isLink } from './rules.mjs';

const DAY = 86_400_000, PRODUCT_DAYS = 14, NEWS_DAYS = 7, PRODUCT_IDEAS = 10, NEWS_IDEAS = 10, PAGES = 5, MAX_BYTES = 3_000_000;
const CHANGELOG = 'https://meeticulous.com/changelog/rss.xml';
const RBI = ['https://www.rbi.org.in/pressreleases_rss.xml', 'https://www.rbi.org.in/notifications_rss.xml'];
const NEWS = ['https://www.business-standard.com/rss/finance-103.rss', 'https://www.medianama.com/feed/'];
const PULLS = 'https://api.github.com/repos/sndatarkar/meeticulous/pulls?state=closed';

// not for the public: switched off, internal work, or about security, sign-in and admin pages
const OFF = /\b(ships?|switch(ed)?|turned)\s+off\b|\(off\)/i;
const INTERNAL = /^(docs|chore|ci|test|build|refactor|style|release|content|internal|tests)\b/i;
const PRIVATE = /^\w+\((security|auth|login|sign-?in|admin|crm|db|tracking|seo|ci|analytics)\b[^)]*\)/i;
const SECRET = /\b(security|vulnerab\w*|xss|csrf|exploit\w*|injection|log-?in|sign(ing|ed)?[- ]?in|passwords?|passkeys?|two-factor|2fa|otp|auth|authenticat\w*|authori[sz]\w*|tokens?|leak\w*|admins?)\b/i; // anywhere in the title. Losing a harmless one is the cheap mistake
const MARKET = /auction|treasury bill|money market|reserve money|government (stock|securit)/i; // RBI's daily notices to banks
// the news sites write about everything, so only headlines near our hosts' work are kept
const TOPIC = /\b(UPI|GST|TDS|ITR|income[- ]tax|WhatsApp|SMS|Google|YouTube|Instagram|freelanc\w*|self-employed|gig work\w*|creators?|influencers?|small business\w*|MSMEs?|payments?|refunds?|subscriptions?|bank holidays?|appointments?|doctors?|clinics?|tutors?|coaching|astrolog\w*|salons?)\b/i;

async function read(get, url, limit) {
  const r = await get(url, { signal: AbortSignal.timeout(limit), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Leader-One)' } });
  if (!r.ok) throw new Error(`${r.status}`);
  const parts = []; let size = 0;
  for await (const c of r.body) { parts.push(c); size += c.length; if (size > MAX_BYTES) throw new Error('too big'); }
  return Buffer.concat(parts).toString('utf8');
}
async function readList(get, url, limit) { const a = JSON.parse(await read(get, url, limit)); if (!Array.isArray(a)) throw new Error('not a list'); return a; }

function items(xml) {
  const tag = (s, t) => (s.match(new RegExp(`<${t}\\b[^>]*>(?:\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))\\s*</${t}>`))?.slice(1).find(v => v !== undefined) ?? '').trim();
  const found = (xml.match(/<item>[\s\S]*?<\/item>/g) || []).map(s => {
    const d = tag(s, 'pubDate'); // RBI leaves out the time zone
    return { title: htmlToText(tag(s, 'title')), link: htmlToText(tag(s, 'link')), html: tag(s, 'description'), at: Date.parse(/(GMT|UTC|Z|[+-]\d{4})$/.test(d) ? d : `${d} +0530`) };
  }).filter(i => i.title && isLink(i.link) && !Number.isNaN(i.at));
  if (!found.length) throw new Error('no items');
  return found;
}

export async function gather(O, { get = fetch, now, limit = 12_000 }) {
  const { db } = O, t = now(), failed = [];
  const save = db.prepare(`INSERT INTO poster_ideas (source,ref,title,body,link,happened_at,state,note,created_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(ref) DO UPDATE SET title=excluded.title, body=excluded.body, note=excluded.note, state=CASE WHEN excluded.state='passed' THEN 'passed' ELSE state END WHERE state IN ('waiting','new')`);

  async function changelog() {
    for (const i of items(await read(get, CHANGELOG, limit))) {
      if (i.at < t - PRODUCT_DAYS * DAY) continue;
      const version = i.link.split('/').pop();
      for (const [, list, lines] of htmlToText(i.html).matchAll(/<h3>\s*(New|Improved|Fixed)\s*<\/h3>\s*<ul>([\s\S]*?)<\/ul>/g))
        for (const [, li] of lines.matchAll(/<li>([\s\S]*?)<\/li>/g)) {
          const line = htmlToText(li);
          if (line) save.run('changelog', `log:${version}:${createHash('sha256').update(line).digest('hex').slice(0, 12)}`, line, `${list} in v${version}`, i.link, i.at, 'new', 0, t);
        }
    }
  }

  async function pulls() {
    const since = Math.max(t - PRODUCT_DAYS * DAY, O.getSetting('poster_prs_read', 0));
    const recent = async () => {
      const all = [];
      for (let p = 1; p <= PAGES; p++) {
        const page = await readList(get, `${PULLS}&sort=updated&direction=desc&per_page=100&page=${p}`, limit); all.push(...page);
        if (page.length < 100 || Date.parse(page.at(-1).updated_at) < since) break;
      }
      return all;
    };
    const [prs, main] = await Promise.all([recent(), readList(get, `${PULLS}&base=main&per_page=30`, limit)]);
    for (const p of prs) {
      if (!p.merged_at || !p.base?.ref?.startsWith('release/')) continue;
      const title = String(p.title || ''), body = String(p.body || ''), note = body.match(/^\s*Community:\s*(\S.*)$/im)?.[1].trim();
      const out = OFF.test(title) || INTERNAL.test(title) || PRIVATE.test(title) || SECRET.test(title) || /^SKIP\b/i.test(note || '');
      save.run('pr', `pr:${p.number}`, title, note || body.slice(0, 1500), p.html_url, Date.parse(p.merged_at), out ? 'passed' : 'waiting', note ? 1 : 0, t);
    }
    // a change is live once a later release into main names it
    const releases = main.filter(r => r.merged_at && r.base?.ref === 'main' && r.head?.ref?.startsWith('release/')).map(r => ({ at: Date.parse(r.merged_at), lines: String(r.body || '').split('\n') }));
    for (const i of db.prepare(`SELECT id,ref,happened_at FROM poster_ideas WHERE source='pr' AND state='waiting'`).all()) {
      const names = new RegExp(`#${i.ref.slice(3)}\\b`), live = releases.filter(r => r.at >= i.happened_at && r.lines.some(l => names.test(l))).sort((a, b) => a.at - b.at)[0];
      if (live) db.prepare(`UPDATE poster_ideas SET state=?, happened_at=? WHERE id=?`).run(live.lines.some(l => names.test(l) && /\boff\b/i.test(l)) ? 'passed' : 'new', live.at, i.id);
    }
    O.setSetting('poster_prs_read', t);
  }

  const headlines = (source, urls, wanted) => async () => {
    const feeds = await Promise.allSettled(urls.map(u => read(get, u, limit).then(items)));
    for (const i of feeds.flatMap(f => f.value || [])) if (wanted(i.title) && i.at >= t - NEWS_DAYS * DAY) save.run(source, `${source}:${i.link}`, i.title, htmlToText(i.html).slice(0, 600), i.link, i.at, 'new', 0, t);
    if (feeds.some(f => f.reason)) throw feeds.find(f => f.reason).reason;
  };

  const jobs = { 'Merged PRs': pulls, 'Product updates': changelog, RBI: headlines('rbi', RBI, (s) => !MARKET.test(s)), 'Business news': headlines('news', NEWS, (s) => TOPIC.test(s)) };
  const done = await Promise.allSettled(Object.values(jobs).map(f => f()));
  done.forEach((r, i) => { if (r.reason) { failed.push(Object.keys(jobs)[i]); console.error(`Poster: ${Object.keys(jobs)[i]}: ${r.reason.message}`); } });
  return { failed };
}

// which voices are done with an idea: they have a post about it, or a person said no to one. A draft that only wasn't funny may be tried again
const USED_BY = `(SELECT group_concat(DISTINCT p.voice) FROM poster_posts p, json_each(p.ideas_json) j WHERE j.value=poster_ideas.id AND (p.status NOT IN ('skipped','expired') OR p.skip_reason IN ('not true','not us','too late')))`;

// what a round may write about: the box first, then product changes, then RBI, then business news
export function offered(O, now) {
  const all = (sql, ...a) => O.db.prepare(`SELECT *, ${USED_BY} used_by FROM poster_ideas WHERE ${sql}`).all(...a), since = now - PRODUCT_DAYS * DAY;
  const prs = all(`source='pr' AND state='new' AND happened_at>=? ORDER BY note DESC, happened_at DESC, id LIMIT ?`, since, PRODUCT_IDEAS / 2);
  return [
    ...all(`source='box' AND state='new' ORDER BY id DESC LIMIT 30`),
    // a true thing may be told twice, so it comes back for a week after its first use
    ...all(`source='box' AND state='used' AND created_at>=? AND (SELECT COUNT(*) FROM poster_posts p, json_each(p.ideas_json) j WHERE j.value=poster_ideas.id AND p.status NOT IN ('skipped','expired'))<2 ORDER BY id DESC LIMIT 10`, now - 7 * DAY),
    ...prs, ...all(`source='changelog' AND state='new' AND happened_at>=? ORDER BY happened_at DESC, id LIMIT ?`, since, PRODUCT_IDEAS - prs.length),
    // the brand announces a change, and the founder may tell the story behind it later
    ...all(`source IN ('pr','changelog') AND state='used' AND happened_at>=? AND ifnull(${USED_BY},'') NOT LIKE '%,%' ORDER BY happened_at DESC, id LIMIT 5`, since),
    ...['rbi', 'news'].flatMap(s => all(`source=? AND state='new' AND happened_at>=? ORDER BY happened_at DESC LIMIT ?`, s, now - NEWS_DAYS * DAY, NEWS_IDEAS)),
  ];
}

export function addNote(O, text, user, now) {
  const t = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!t) return { error: 'Write what happened first.' };
  if (t.length > 1000) return { error: 'Keep it under 1,000 characters.' };
  return { id: Number(O.db.prepare(`INSERT INTO poster_ideas (source,title,happened_at,state,added_by,created_at) VALUES ('box',?,?,'new',?,?)`).run(t, now, user.id, now).lastInsertRowid) };
}

// what people typed that Claude has not used yet, and how many true things came in this week
export const notes = (O, now, user) => ({
  notes: O.db.prepare(`SELECT id, title text, added_by FROM poster_ideas WHERE source='box' AND state='new' ORDER BY id DESC LIMIT 30`).all().map(n => ({ id: n.id, text: n.text, canRemove: user.role === 'owner' || n.added_by === user.id })),
  notesThisWeek: O.db.prepare(`SELECT COUNT(*) n FROM poster_ideas WHERE source='box' AND state<>'passed' AND created_at>=?`).get(now - 7 * DAY).n,
});
export function removeNote(O, id, user) {
  const gone = O.db.prepare(`UPDATE poster_ideas SET state='passed' WHERE id=? AND source='box' AND (added_by=? OR ?)`).run(Number(id) || 0, user.id, Number(user.role === 'owner')).changes;
  return gone ? { ok: true } : { error: 'Only the person who added it, or the owner, can remove it.' };
}
