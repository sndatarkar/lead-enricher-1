// poster/posts.mjs — a post's life: drafted by Claude, checked and approved by a person, posted by hand, then its results.
import { createHash } from 'node:crypto';
import { settings } from './db.mjs';
import { BLOCKING, isDay, isLink, istDay, problems, sentences, xLength } from './rules.mjs';

const DAY = 86_400_000, NEWS_LIFE = 3 * DAY, RESULTS_AFTER = 2 * DAY, ENOUGH = 5;
export const VOICES = ['founder', 'brand'], LANES = ['planned', 'search', 'pr'], KINDS = ['story', 'joke', 'question', 'tip', 'numbers', 'product', 'news', 'research'];
export const REASONS = ['not true', 'not funny', 'not us', 'too late'];
// a change about these always needs a person to check the facts, and so does a mistake that affected users
const CAREFUL = /\b(pay\w*|paid|money|refund\w*|fees?|charg\w*|invoic\w*|pric\w*|gst|tax\w*|commission|privacy|personal)\b/i, MISTAKE = /^fix\b|^Fixed in /;

const REGULAR = new Set(['india asks google', 'what we broke this week', 'what we broke at meeticulous this week', 'the monthly receipt']); // these names may come back every week

const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const lines = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();
const find = (O, id) => O.db.prepare('SELECT * FROM poster_posts WHERE id=?').get(Number(id) || 0);
const GONE = { error: "Can't find that post." };
// what a person saw: the words and the first reply. It changes when either does
const version = (r) => createHash('sha256').update(JSON.stringify([r.text, r.first_reply])).digest('hex').slice(0, 12);
const source = (r) => ({ text: r.text, kind: r.kind, sourceUrl: r.source_url, sourceDate: r.source_date });
const show = (r, now) => r && { id: r.id, voice: r.voice, lane: r.lane, kind: r.kind, text: r.text, length: xLength(r.text), version: version(r), status: r.status, edited: !!r.edited, day: r.for_day,
  source: r.source_url && { name: r.source_name, url: r.source_url, date: r.source_date }, confirm: JSON.parse(r.confirm_json), picture: r.picture, firstReply: r.first_reply, expiresAt: r.expires_at,
  warnings: r.status === 'draft' ? problems(source(r), now) : [], postedAt: r.posted_at, url: r.post_url, views: r.views, likes: r.likes, replies: r.replies, saves: r.saves,
  due: r.status === 'posted' && !r.results_at && now - r.posted_at >= RESULTS_AFTER };
const log = (O, user, action, id) => O.log({ userId: user?.id ?? null, action, detail: { post: Number(id) } });

export function expire(O, now) { O.db.prepare(`UPDATE poster_posts SET status='expired' WHERE status IN ('draft','approved') AND expires_at<?`).run(now); }

// ---------- Claude's side ----------
export function addDraft(O, d, { roundId = null, now }) {
  const text = lines(d.text), reply = lines(d.first_reply), sourceUrl = line(d.source_url, 500), sourceDate = line(d.source_date, 20), day = line(d.day, 10);
  if (!VOICES.includes(d.voice)) return { error: `voice must be one of: ${VOICES.join(', ')}.` };
  if (!LANES.includes(d.lane)) return { error: `lane must be one of: ${LANES.join(', ')}.` };
  if (!KINDS.includes(d.kind)) return { error: `kind must be one of: ${KINDS.join(', ')}.` };
  if (!text) return { error: 'The text is empty.' };
  if (day && !isDay(day)) return { error: 'day must look like 2026-12-31.' };
  const wrong = problems({ text, kind: d.kind, sourceUrl, sourceDate }, now); if (wrong.length) return { error: wrong.map(p => p.message).join(' ') };
  const wrongReply = reply && problems({ text: reply, kind: 'tip' }, now); if (wrongReply?.length) return { error: `In the first reply: ${wrongReply.map(p => p.message).join(' ')}` };

  const ids = [...new Set((Array.isArray(d.idea_ids) ? d.idea_ids : []).map(Number))], ideas = ids.map(i => O.db.prepare('SELECT * FROM poster_ideas WHERE id=?').get(i || 0));
  const uses = O.db.prepare(`SELECT COUNT(*) n FROM poster_posts p, json_each(p.ideas_json) j WHERE j.value=? AND p.voice=? AND p.status NOT IN ('skipped','expired')`);
  for (const [k, i] of ideas.entries()) {
    if (!i || i.state === 'passed') return { error: `Idea ${ids[k]} was not offered.` };
    if (i.state === 'waiting') return { error: `Idea ${i.id} is merged but not released yet.` };
    if (uses.get(i.id, d.voice).n >= (i.source === 'box' ? 2 : 1)) return { error: `The ${d.voice} already has a post about idea ${i.id}.` };
  }
  const changes = ideas.filter(i => i.source === 'changelog' || i.source === 'pr');
  if ((d.kind === 'product' || d.lane === 'pr') && !changes.length) return { error: 'A product post needs the id of an idea from the changelog or a released PR.' };
  const confirm = (Array.isArray(d.confirm) ? d.confirm : []).map(c => line(c, 300)).filter(Boolean).slice(0, 6);
  const careful = changes.some(i => CAREFUL.test(`${i.title}\n${i.body}`) || MISTAKE.test(i.title) || MISTAKE.test(i.body || '')), old = d.kind === 'research' && (sourceDate === 'undated' || sourceDate < istDay(now - 365 * DAY));
  if (!confirm.length && careful) return { error: 'This is about money, privacy or a mistake. Add a Confirm line with the fact a person must check.' };
  if (!confirm.length && old) return { error: 'The source is undated or over a year old. Add a Confirm line with the fact a person must check.' };
  const said = new Set(O.db.prepare('SELECT text, original FROM poster_posts').all().flatMap(p => [...sentences(p.text), ...sentences(p.original)])); // ponytail: reads every post, fine for years at ten a day
  const again = sentences(text).find(s => s.split(' ').length >= 4 && !REGULAR.has(s) && said.has(s)); if (again) return { error: `Another post already says: "${again}". Say it differently.` };

  O.db.exec('BEGIN IMMEDIATE');
  try {
    const id = Number(O.db.prepare(`INSERT INTO poster_posts (voice,lane,kind,text,original,source_name,source_url,source_date,confirm_json,picture,first_reply,ideas_json,status,for_day,round_id,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?,?)`)
      .run(d.voice, d.lane, d.kind, text, text, line(d.source_name, 120) || null, isLink(sourceUrl) ? sourceUrl : null, sourceDate || null, JSON.stringify(confirm), line(d.picture, 500) || null, reply || null, JSON.stringify(ids), day || null, roundId, now, d.kind === 'news' ? now + NEWS_LIFE : null).lastInsertRowid);
    for (const i of ids) O.db.prepare(`UPDATE poster_ideas SET state='used' WHERE id=?`).run(i);
    O.db.exec('COMMIT'); log(O, null, 'post drafted by Claude', id);
    return { id };
  } catch (e) { O.db.exec('ROLLBACK'); throw e; }
}

// what worked, what a person changed and what they threw away
export function lessons(O) {
  const all = (sql) => O.db.prepare(`SELECT * FROM poster_posts WHERE ${sql}`).all();
  return {
    results: all('results_at IS NOT NULL ORDER BY posted_at DESC LIMIT 20').map(r => ({ voice: r.voice, kind: r.kind, text: r.text, posted: istDay(r.posted_at), views: r.views, likes: r.likes, replies: r.replies, saves: r.saves })),
    person_changed: all(`edited=1 AND status<>'skipped' ORDER BY id DESC LIMIT 5`).map(r => ({ voice: r.voice, you_wrote: r.original, person_changed_it_to: r.text })),
    skipped: all(`status='skipped' ORDER BY id DESC LIMIT 10`).map(r => ({ voice: r.voice, kind: r.kind, text: r.text, reason: r.skip_reason })),
  };
}

// ---------- a person's side ----------
const CHANGED = { error: 'Someone changed this post. Look at it again.' };

export function editPost(O, id, { text, firstReply, seen }, user, now) {
  const p = find(O, id), t = lines(text), reply = firstReply === undefined ? p?.first_reply : lines(firstReply) || null;
  if (!p) return GONE; if (!t) return { error: 'Write something first.' }; if (t.length > 4000 || (reply || '').length > 1000) return { error: 'This is too long to save.' };
  if (p.status !== 'draft') return { error: p.status === 'approved' ? 'Move it back to draft first.' : 'This post is no longer a draft.' };
  if (seen !== undefined && seen !== version(p)) return CHANGED;
  if (!O.db.prepare(`UPDATE poster_posts SET text=?, first_reply=?, edited=? WHERE id=? AND status='draft' AND text=? AND first_reply IS ?`).run(t, reply, Number(t !== p.original), p.id, p.text, p.first_reply).changes) return CHANGED;
  log(O, user, 'post edited', id); return { ok: true, warnings: problems(source(find(O, id)), now) };
}

export function approve(O, id, { confirmed, seen } = {}, user, now) {
  expire(O, now); const p = find(O, id); if (!p) return GONE;
  if (seen !== undefined && seen !== version(p)) return CHANGED;
  if (p.status === 'approved') return { ok: true };
  if (p.status === 'expired') return { error: 'This news has expired. News must be posted within three days.' };
  if (p.status !== 'draft') return { error: 'Only a draft can be approved.' };
  const stop = problems(source(p), now).find(x => BLOCKING.has(x.code)); if (stop) return { error: stop.message };
  const ticks = new Set(Array.isArray(confirmed) ? confirmed : []); if (!JSON.parse(p.confirm_json).every((_, i) => ticks.has(i))) return { error: 'Tick each fact once you have checked it.' };
  if (!O.db.prepare(`UPDATE poster_posts SET status='approved', approved_by=? WHERE id=? AND status='draft' AND text=? AND first_reply IS ?`).run(user.id, p.id, p.text, p.first_reply).changes) return CHANGED;
  log(O, user, 'post approved', id); return { ok: true };
}
export function approveMany(O, posts, user, now) { // [{ id, seen }]
  const list = (Array.isArray(posts) ? posts : []).slice(0, 100), approved = list.filter(p => p?.seen && approve(O, p.id, { seen: p.seen }, user, now).ok).length;
  return { approved, left: list.length - approved };
}

const move = (O, id, from, set, args, user, action, error) => {
  if (!O.db.prepare(`UPDATE poster_posts SET ${set} WHERE id=? AND status=?`).run(...args, Number(id) || 0, from).changes) return find(O, id) ? { error } : GONE;
  log(O, user, action, id); return { ok: true };
};
export const skip = (O, id, reason, user) => REASONS.includes(reason) ? move(O, id, 'draft', `status='skipped', skip_reason=?`, [reason], user, 'post skipped', 'Only a draft can be skipped.') : { error: 'Choose why.' };
export const backToDraft = (O, id, user) => move(O, id, 'approved', `status='draft', approved_by=NULL`, [], user, 'post back to draft', 'Only an approved post can go back.');

export function setDay(O, id, day, user) {
  if (day && !isDay(day)) return { error: 'Choose a day.' };
  if (!O.db.prepare(`UPDATE poster_posts SET for_day=? WHERE id=? AND lane='planned' AND status IN ('draft','approved')`).run(day || null, Number(id) || 0).changes) return find(O, id) ? { error: 'Only a planned post can move to another day.' } : GONE;
  log(O, user, 'post moved', id); return { ok: true };
}

const postedOn = (O, voice, now) => O.db.prepare(`SELECT * FROM poster_posts WHERE voice=? AND status='posted' AND posted_at>? ORDER BY posted_at`).all(voice, now - 2 * DAY).filter(p => istDay(p.posted_at) === istDay(now));

export function markPosted(O, id, { url, place }, user, now) {
  const link = line(url, 300), p = find(O, id); if (!p) return GONE;
  if (link && !/^https:\/\/(x|twitter)\.com\/\w+\/status\/\d+/.test(link)) return { error: 'Paste the link of the post on X, or leave it empty.' };
  if (p.status === 'posted') { if (link) O.db.prepare('UPDATE poster_posts SET post_url=? WHERE id=?').run(link, p.id); return { ok: true }; }
  const r = move(O, id, 'approved', `status='posted', posted_by=?, posted_at=?, place=?, post_url=?`, [user.id, now, line(place, 5) || null, link || null], user, 'post marked as posted', 'Only an approved post can be marked as posted.');
  const limit = settings(O).limits[p.voice];
  return r.ok && postedOn(O, p.voice, now).length > limit ? { ok: true, warning: `That is more than ${limit} today.` } : r;
}

export function saveResults(O, id, body, user, now) {
  const p = find(O, id); if (!p) return GONE; if (p.status !== 'posted') return { error: 'Results are for posts that are out.' };
  const got = ['views', 'likes', 'replies', 'saves'].map(k => { const v = String(body[k] ?? '').replace(/[,\s]/g, ''); return v === '' ? null : /^\d{1,10}$/.test(v) ? Number(v) : NaN; });
  if (got.some(Number.isNaN) || got.every(v => v === null)) return { error: 'Type whole numbers, such as 1200.' };
  O.db.prepare('UPDATE poster_posts SET views=?, likes=?, replies=?, saves=?, results_at=? WHERE id=?').run(...got, now, p.id);
  log(O, user, 'post results saved', id); return { ok: true };
}

// ---------- the screens ----------
const subjects = (r) => [...JSON.parse(r.ideas_json), ...(r.source_url ? [r.source_url] : [])];

export function today(O, now) {
  expire(O, now);
  const s = settings(O), day = istDay(now), out = VOICES.map(v => postedOn(O, v, now)), said = new Set(out.flat().flatMap(subjects)), places = {}, placeOf = new Map();
  const approved = O.db.prepare(`SELECT * FROM poster_posts WHERE status='approved' ORDER BY id`).all().filter(r => !(r.for_day > day)).sort((a, b) => (b.for_day === day) - (a.for_day === day));
  for (const voice of ['brand', 'founder']) { // the brand announces first
    const slots = s.times[voice].map(t => ({ ...t, post: null })), free = (test) => slots.find(x => !x.post && test(x));
    for (const r of out[VOICES.indexOf(voice)]) { const x = free(p => p.time === r.place) || free(p => p.lane === r.lane) || free(() => true); if (x) x.post = r; else slots.push({ time: null, lane: null, post: r }); }
    const fill = (where, which) => { for (const x of slots) if (!x.post && where(x)) { const r = approved.find(a => a.voice === voice && !placeOf.has(a.id) && which(a, x) && !subjects(a).some(k => said.has(k))); if (r) { x.post = r; placeOf.set(r.id, x.time); subjects(r).forEach(k => said.add(k)); } } };
    fill(x => x.lane !== 'any', (a, x) => a.lane === x.lane); fill(x => x.lane !== 'any', (a) => a.lane === 'planned'); fill(() => true, () => true);
    places[voice] = slots.map(x => ({ ...x, post: show(x.post, now) }));
  }
  return { day, accounts: s.accounts, places,
    counts: Object.fromEntries(VOICES.map((v, i) => [v, { posted: out[i].length, limit: s.limits[v] }])),
    drafts: O.db.prepare(`SELECT * FROM poster_posts WHERE status='draft' AND (lane<>'planned' OR for_day<=? OR round_id IN (SELECT id FROM poster_rounds WHERE kind='round')) ORDER BY id DESC`).all(day).map(r => show(r, now)),
    ready: approved.map(r => ({ ...show(r, now), place: placeOf.get(r.id) ?? null })) };
}

export function week(O, now) {
  expire(O, now);
  const day = istDay(now), rows = O.db.prepare(`SELECT * FROM poster_posts WHERE lane='planned' AND status IN ('draft','approved') ORDER BY id`).all().map(r => show(r, now)), ahead = rows.filter(r => r.day >= day && r.day);
  const days = [...new Set([...Array.from({ length: 8 }, (_, i) => istDay(now + i * DAY)), ...ahead.map(r => r.day)])].sort();
  return { accounts: settings(O).accounts, days: days.map(d => ({ day: d, posts: ahead.filter(r => r.day === d) })), spares: rows.filter(r => !ahead.includes(r)) };
}

export function posted(O, now) {
  const posts = O.db.prepare(`SELECT * FROM poster_posts WHERE status='posted' ORDER BY posted_at DESC, id DESC LIMIT 200`).all().map(r => show(r, now)), groups = new Map();
  for (const p of posts) if (p.views !== null) { const k = `${p.voice} ${p.kind}`; groups.set(k, [...(groups.get(k) || []), p.views]); }
  const middle = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
  return { posts, summary: [...groups].filter(([, v]) => v.length >= ENOUGH).map(([k, v]) => { const [voice, kind] = k.split(' '); return { voice, kind, count: v.length, views: middle(v) }; }).sort((a, b) => b.views - a.views) };
}
