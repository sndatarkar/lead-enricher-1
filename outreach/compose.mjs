// outreach/compose.mjs — the starter text for an email, and the check of what a person wrote. Pure.
import { classifyWeb } from '../gmaps/web-kind.mjs';
import { PLATFORM_PHRASE } from '../gmaps/pitch.mjs';

const GAP = /\[[^\][\n]*\]/; // [something to fill in]
const gapsOf = (lead) => { try { return JSON.parse(lead.tw_gap_json || '[]') || []; } catch { return []; } };

// Google Maps names often carry a slogan: "Smile Dental | Best Dentist in Nagpur"
export function shortName(name) {
  const full = String(name || '').trim(), short = full.split(/\s*[|(–—:]\s*|\s+-\s+/)[0].trim();
  return short.length >= 3 ? short : full;
}

// Only things we are sure of. "Website not working" and "not secure" are left out on purpose:
// sites block our check or move http to https, so those are often wrong.
function noticed(lead) {
  const web = classifyWeb(lead.website), where = PLATFORM_PHRASE[web.platform];
  const offer = 'We could make you a simple website with your services, photos and a WhatsApp button.';
  if (web.kind === 'none') return ["There is no website on your listing. Someone who finds you can call, but they can't see your services or past work first.", offer];
  if (web.kind === 'free_site' && where) return [`Your listing links to ${where}, so people who find you on Google don't reach a website of your own.`, offer];
  if (gapsOf(lead).includes('not_mobile')) return ["I had a look at your website. It doesn't seem to be set up for phone screens, so it can be hard to read there.", 'We could make it easy to use on a phone.'];
  return ['I had a look at your website. [Write one thing you noticed there.]', '[Say how we could help with it.]'];
}

export function starter(lead, { legalName = '' } = {}) {
  const name = shortName(lead.name), [saw, offer] = noticed(lead), good = lead.rating >= 4 && lead.review_count >= 5;
  return {
    subject: classifyWeb(lead.website).kind === 'own' ? `Your website, ${name}` : `A website for ${name}`,
    body: [
      'Hello,',
      `I came across ${name} on Google Maps while looking at businesses in ${lead.locality || 'Nagpur'}.${good ? ` You have a ${lead.rating} rating from ${lead.review_count} reviews.` : ''}`,
      saw,
      `We're ${legalName}, based in Nagpur. ${offer}`,
      'Is this something you would want to change?',
    ].join('\n\n'),
  };
}

// a bare name needs a small-letter ending, so "Dr.Garg" is not taken for a website
const NAMED_LINK = /\[([^\][\n]*)\]\((https:\/\/[^\s()]+)\)/g;
const LINK = /(?:[Hh][Tt][Tt][Pp][Ss]?:\/\/|[Ww]{3}\.)\S+|(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?/g;
const host = (u) => { try { return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const numbers = (s) => (String(s ?? '').match(/\d[\d,.]*/g) || []).map(n => n.replace(/[,.]+$/, ''));

// missing: a gap still to fill in, which stops approval. warnings: a person must say they checked these.
// site: website text Claude read, so its facts count as known. booking: our own page, the one link we may always send.
export function checkText({ subject, body }, lead = {}, site = '', booking = '') {
  const said = String(body || '').replace(NAMED_LINK, (all, words, url) => (booking && url === booking ? words : all)).replace(/^[1-3]\. /gm, ''); // the numbers of a list are not facts
  const text = `${subject || ''}\n${said}`, own = host(lead.website || ''), known = new Set([lead.name, lead.rating, lead.review_count, lead.address, lead.locality, site].flatMap(numbers));
  const links = text.match(LINK) || [];
  return {
    missing: text.match(GAP)?.[0] ?? null,
    warnings: [
      ...new Set(links.filter(l => !own || host(l) !== own).map(l => `The link ${l} is not this business's website.`)),
      ...new Set(numbers(text.replace(LINK, ' ')).filter(n => !known.has(n)).map(n => `The number ${n} is not in what we know about this business.`)),
    ],
  };
}

// The owner's pattern for every email: an opening, three pointers they can use without us, and an easy way to ask for help.
// The app writes the closing line, so it is always the owner's own words and the link is always right.
const call = (booking) => (booking ? `[schedule it here](${booking})` : '');
export const withPointers = (opening, pointers, { booking = '', studied = true } = {}) => [opening, ...pointers.map((p, i) => `${i + 1}. ${p}`),
  `These are ${studied ? 'the three changes I noted' : 'three changes I would start with'}. You can do them yourself, or if you need my help, ${booking ? `we can have a quick call. You can ${call(booking)}.` : 'reply to this email.'}`].join('\n\n');
export const withGoodbye = (body, booking) => `${body}\n\nIf you need my help later, ${booking ? `we can have a quick call. You can ${call(booking)}` : 'reply to this email'}.`;
