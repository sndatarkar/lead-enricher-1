// poster/rules.mjs — what a post may say, and the starting rules, facts and search questions.
const DAY = 86_400_000, IST = 5.5 * 3_600_000;
export const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);

// ---------- counting ----------
// X counts every link as 23, an emoji as 2, and most letters as 1. ₹ and Chinese characters are 2.
const LINK = /https?:\/\/\S*[^\s.,;:!?)'"\]]|(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:com|in|org|net|io|co|app|dev|ai)\b(?:\/\S*[^\s.,;:!?)'"\]])?/gi; // ponytail: common endings only, X knows them all
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });
const light = (c) => c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
export function xLength(text) {
  let n = 0;
  const rest = String(text ?? '').normalize('NFC').replace(LINK, () => { n += 23; return ''; });
  for (const { segment } of letters.segment(rest)) {
    if (EMOJI.test(segment)) n += 2;
    else for (const c of segment) n += light(c.codePointAt(0)) ? 1 : 2;
  }
  return n;
}

// ---------- checks ----------
export const MAX = 280, NEWS_DAYS = 7;
export const BLOCKING = new Set(['long', 'commission']);
export const isLink = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
export const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().startsWith(d);

export function problems({ text, kind, sourceUrl, sourceDate }, now) {
  const t = String(text ?? ''), n = xLength(t), out = [], today = istDay(now);
  const add = (code, message) => out.push({ code, message });
  if (n > MAX) add('long', `This is ${n} characters. X allows ${MAX}.`);
  if (/(?<![\p{L}\p{N}_&])[#＃]\p{N}*[\p{L}_]/u.test(t)) add('hashtag', 'Take out the hashtag.');
  if (/[\u2014\u2015]/.test(t)) add('dash', 'Take out the long dash.');
  if (/(?<![\d.])(?:0|zero)[\s-]*(?:%|percent|per cent)?[\s-]*commission/i.test(t) && !/on appointments with pro\b/i.test(t)) add('commission', 'Say "0% commission on appointments with Pro". Other sales still have a commission.');
  if (kind === 'news' || kind === 'research') {
    if (!isLink(sourceUrl)) add('source', 'Add the link to the source.');
    if (kind === 'news' && !(isDay(sourceDate) && sourceDate <= today && sourceDate >= istDay(now - NEWS_DAYS * DAY))) add('date', `News needs its published date, from the last ${NEWS_DAYS} days.`);
    if (kind === 'research' && sourceDate !== 'undated' && !(isDay(sourceDate) && sourceDate <= today)) add('date', 'Add the date of the source, or "undated".');
  }
  return out;
}

// the first word that needs a capital letter: at the start of a line or sentence, or "i" on its own. Bullets, links and names like iPhone are left alone
const START = /(?:^|(?<!\.\.|\b(?:e\.g|i\.e|vs|etc|rs|no|approx))[.!?][ \t]+)["'“‘(]*(?!\S+(?:\.[a-z]{2}|:\/\/))([a-z][\p{L}'’]*)/gimu, ALONE = /(?<![\p{L}\p{N}.'’-])i(?=['’\s,!?;:]|\.(?!e)|$)/u;
export function smallLetter(text) {
  const t = String(text ?? ''), word = [...t.matchAll(START)].map(m => m[1]).find(w => /^[a-z]/.test(w) && !/^[a-z]\p{Lu}/u.test(w));
  return word ?? t.match(ALONE)?.[0] ?? null;
}

// a founder's post that speaks of the brand, by name or as "we", must carry the brand's account name. "US" is the country
export function brandTag(text, account) {
  const t = String(text ?? ''), has = new RegExp(`${account}(?!\\w)`, 'i').test(t);
  if (new RegExp(`^\\s*${account}(?!\\w)`, 'i').test(t)) return `Don't start with ${account}. X would treat the post as a reply and show it to fewer people.`;
  if (/(?<![@\w./])meeticulous(?!\w|\.com)/i.test(t)) return `Write ${account} instead of the brand's name.`;
  if (!has && /\b(?:[Ww]e|[Uu]s|[Oo]urs?|[Oo]urselves)\b/.test(t)) return `"We" or "our" means the brand here, so name ${account} once. If it means anyone else, say it another way.`;
  return null;
}

// each sentence as plain lower-case words, so small changes in punctuation don't hide a repeat
export const sentences = (text) => String(text ?? '').normalize('NFC').toLowerCase().split(/[.!?।\n]+/)
  .map(s => (s.match(/[\p{L}\p{M}\p{N}]+/gu) || []).join(' ')).filter(Boolean);

// ---------- starting settings (the owner can change all of these) ----------
const at = (s) => s.split(', ').map(x => { const [time, lane] = x.split(' '); return { time, lane }; });
const BRAND_RULES = `Speak as Meeticulous, "we".
Short, plain and human, with dry wit. Mostly English. No forced Hinglish, buzzwords, hashtags or em dashes.
The humour is aimed at the situation, never at hosts or guests.
Never attack a competitor. Never claim results or customers without proof.`;
const FACTS = `Meeticulous is paid appointment booking for independent professionals in India.
Starter is free and takes 9% of appointments.
Pro is ₹1,199 a year or ₹199 a month and takes 0% of appointments.
Products, courses and memberships are 12% on Starter and 6% on Pro.
Gateway charges and taxes are separate on appointments.
Never write "0% commission" without "on appointments with Pro".
Correct in December 2026. Check meeticulous.com/pricing before using a price.`;
// three for each round of the day, in order: 9, 11, 13, 15, 17, 19, 21
const SEARCHES = `New UPI rules or charges
Freelancer tax or GST changes
WhatsApp Business new features
RBI rules on failed payments and refunds
Doctors and clinic appointment no-shows
Google Calendar or Meet changes
Fake payment screenshot scams
Private tutors and coaching fees
Zomato, Swiggy, Blinkit or Zepto odd data
Late payments to small businesses
Freelancer and side income surveys
Office meetings and working hours surveys
Bank SMS, holiday or fee changes
Astrologers and online consultations
IRCTC booking changes
GST Council decisions for services
Creators, courses and paid memberships
Calendly, Cal.com or booking software news
Indian spending and payment habits data
Salon, fitness and photography business news
Nagpur startups and small business`.split('\n');

export const DEFAULTS = {
  accounts: { founder: '@sndatarkar', brand: '@meeticulous' },
  times: { founder: at('9:30 planned, 12:30 search, 15:30 planned, 18:30 search, 21:30 any'), brand: at('10:30 pr, 13:30 search, 16:30 planned, 19:30 search, 20:30 any') },
  limits: { founder: 5, brand: 5 },
  brandRules: BRAND_RULES, facts: FACTS, searches: SEARCHES, dates: '',
};
