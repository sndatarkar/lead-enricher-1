// prospects/findings.mjs — what a website says about booking, prices, place and payment, each with its proof. Pure.
// Nothing here guesses: what is not found is not listed, and the screen shows it as Unknown.
import { dropHidden, hidePeople, textOf } from '../outreach/site.mjs';
import { htmlToText } from '../outreach/text.mjs';
import { isBookingPage, plainLink } from './website.mjs';

export const KINDS = ['calendly', 'price', 'india', 'payment', 'people'];
const QUOTE = 180, AROUND = 70, EACH = 3; // at most three proofs of one kind on a page

// Emails, phones, UPI addresses, account numbers, PAN and GSTIN. Taken out before anything is quoted or saved.
// The same characters however they were typed: odd spaces, dashes and full-width letters become plain, invisible ones go
const plain = (s) => String(s ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-');
const BETWEEN = '[\\s().\\/•·|_-]{0,3}';
const LOOSE_PHONE = new RegExp(`(?<![\\d,.])(?<!(?:₹|\\brs\\.?|\\binr)\\s{0,2})(?:(?:(?:\\+|00)?91${BETWEEN}|0)?[6-9](?:${BETWEEN}\\d){9}|(?:\\+|0)\\d(?:${BETWEEN}\\d){8,13})(?!\\d)`, 'gi');
export const hideDetails = (s) => hidePeople(plain(s)
  .replace(/\b(\d{2})[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/gi, '[GSTIN]').replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN]')
  .replace(/[\w.+-]{1,64}[ \t]?(?:[[(][ \t]?at[ \t]?[\])]|[ \t]at[ \t])[ \t]?[\w-]{1,64}[ \t]?(?:[[(][ \t]?dot[ \t]?[\])]|[ \t]dot[ \t])[ \t]?\w{1,24}/gi, '[email]')
  .replace(/[\w.+-]{1,64}\s{0,3}@\s{0,3}[\w-]{1,64}(?:\s{0,3}\.\s{0,3}[\w-]{1,64}){1,4}/g, '[email]').replace(/[\w.+-]{1,64}\s{1,3}at\s{1,3}[\w-]{1,64}\.(?:com|in|org|net|co|example)\b/gi, '[email]')
  .replace(/[\w.-]{2,64}@[a-z][\w-]{1,40}(?![\w-]*\.\w)/gi, '[payment address]')
  .replace(LOOSE_PHONE, '[phone]').replace(/[०-९][०-९ -]{7,}[०-९]/g, '[phone]')).replace(/\d{9,18}/g, '[number]');

// Addresses of pages can hold details too, for example in a link that fills in a form
export function hasDetails(link) { let s = String(link ?? ''); try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch { /* not encoded properly, so read as it is */ } return hideDetails(s) !== plain(s); }
export function cleanPage(href) { if (!hasDetails(href)) return href; const u = new URL(href), page = u.origin + u.pathname; return hasDetails(page) ? u.origin + '/' : page; }

const CITIES = `Mumbai|Navi Mumbai|Delhi|New Delhi|Bengaluru|Bangalore|Hyderabad|Chennai|Kolkata|Pune|Ahmedabad|Jaipur|Surat|Lucknow|Kanpur|Nagpur|Indore|Thane|Bhopal|Visakhapatnam|Patna|Vadodara|Baroda|Ghaziabad|Ludhiana|Agra|Nashik|Faridabad|Meerut|Rajkot|Varanasi|Srinagar|Aurangabad|Dhanbad|Amritsar|Prayagraj|Ranchi|Howrah|Coimbatore|Jabalpur|Gwalior|Vijayawada|Jodhpur|Madurai|Raipur|Kota|Guwahati|Chandigarh|Mohali|Panchkula|Mysuru|Mysore|Gurugram|Gurgaon|Noida|Greater Noida|Dehradun|Rishikesh|Haridwar|Kochi|Cochin|Thiruvananthapuram|Trivandrum|Kozhikode|Calicut|Thrissur|Mangaluru|Mangalore|Hubli|Belagavi|Goa|Panaji|Bhubaneswar|Cuttack|Jamshedpur|Siliguri|Udaipur|Ajmer|Kolhapur|Solapur|Shimla|Jammu|Puducherry|Pondicherry|Tiruchirappalli|Trichy|Warangal|Guntur|Nellore|Tirupati|Shillong|Imphal|Gandhinagar`;
const ONE_NAME = { bangalore: 'Bengaluru', gurgaon: 'Gurugram', mysore: 'Mysuru', baroda: 'Vadodara', cochin: 'Kochi', trivandrum: 'Thiruvananthapuram', calicut: 'Kozhikode', mangalore: 'Mangaluru', pondicherry: 'Puducherry', trichy: 'Tiruchirappalli', 'new delhi': 'Delhi' };
const CITY = new RegExp(`\\b(${CITIES})\\b`, 'g'), ADDRESS = new RegExp(`\\b(${CITIES})\\b[^\\n\\d]{0,40}\\b[1-9]\\d{2} ?\\d{3}\\b`, 'g');
const NUMBER = '\\d[\\d,]{0,11}(?:\\.\\d{1,2})?', BIG = '(?![\\d,.]*[ \\t]?(?:crores?|cr\\b|lakhs?|lacs?|lpa|millions?|billions?|k\\+))';
const PRICE = new RegExp(`(?:₹|\\bRs\\.?|\\bINR)[ \\t]?${NUMBER}${BIG}|\\b${NUMBER}(?:[ \\t]?/-|[ \\t]rupees\\b)`, 'gi');
const PAY = [['UPI', /\bUPI\b/g], ['GPay', /\b(?:G ?Pay|Google Pay)\b/gi], ['PhonePe', /\bPhone ?Pe\b/gi], ['Paytm', /\bPaytm\b/gi], ['Razorpay', /\bRazorpay\b/gi],
  ['Bank transfer', /\b(?:bank transfer|NEFT|IMPS|account (?:no|number))\b/gi],
  ['Screenshot', /\bscreenshot\b[^.\n]{0,40}\b(?:payment|paid|transaction)\b|\b(?:payment|paid|transaction)\b[^.\n]{0,40}\bscreenshot\b/gi]];
const JOB = 'coach|therapist|psychologist|counsell?or|astrologer|numerologist|healer|consultant|trainer|teacher|tutor|mentor|doctor|dietitian|nutritionist|physiotherapist|designer|photographer|lawyer|advocate|advis[eo]r|accountant|writer|practitioner|reader';
const PEOPLE = [['One person', new RegExp(`\\b(?:hi|hello|hey|namaste)\\b[ ,!]{1,3}(?:I am|I['’]m)\\b|\\bmy name is\\b|\\babout me\\b|\\bI(?: am|['’]m) an? (?:[\\w-]{1,20} ){0,4}(?:${JOB})\\b`, 'gi')],
  ['Team', /\b(?:meet (?:the|our) team|our team|our (?:therapists|doctors|coaches|counsell?ors|psychologists|experts|consultants|astrologers|trainers|teachers))\b/gi]];

const cut = (s) => s.replace(/\s+/g, ' ').trim().slice(0, QUOTE);
const around = (text, at, length) => cut(text.slice(text.lastIndexOf(' ', Math.max(0, at - AROUND)) + 1, at + length + AROUND));

function* onPage({ url, html }) {
  const raw = dropHidden(String(html || ''), ['<!--']), text = hideDetails(textOf(raw)), plain = raw.replace(/\\\//g, '/').replace(/&amp;/g, '&');
  // a) Calendly
  const seen = new Set();
  for (const m of plain.matchAll(/https?:\/\/(?:www\.)?calendly\.com\/[^"'\s<>\\)]{1,300}/gi)) {
    const link = plainLink(m[0])?.replace(/^https?:\/\/(www\.)?/i, 'https://').replace(/\/$/, ''); if (!isBookingPage(m[0]) || seen.has(link)) continue; seen.add(link);
    const before = plain.slice(Math.max(0, m.index - 300), m.index), tag = before.slice(before.lastIndexOf('<')), end = /^<a\s/i.test(tag) ? plain.indexOf('>', m.index) : -1;
    const words = end < 0 ? '' : cut(hideDetails(htmlToText(plain.slice(end + 1, end + 400).split(/<\/a>/i)[0]))).slice(0, 80);
    yield { kind: 'calendly', value: end < 0 ? 'Embedded' : 'Link', quote: words ? `${words}: ${hideDetails(link)}` : hideDetails(link) };
  }
  const all = function* (kind, re, value) { let n = 0; for (const m of text.matchAll(re)) { yield { kind, value: value ?? cut(m[0]), quote: around(text, m.index, m[0].length) }; if (++n === EACH) return; } };
  // b) prices
  yield* all('price', PRICE);
  // c) India
  if (/(?:\+|\b00)91[ \t(-]{0,3}[6-9]\d{4}[ \t-]?\d{5}\b|(?:\+|\b00)91[ \t(-]{0,3}\d{2,4}[ \t)-]{0,3}\d{3,4}[ \t-]?\d{3,4}\b|wa\.me\/91\d{10}\b/.test(raw)) yield { kind: 'india', value: '+91 number', quote: '+91 [phone]' };
  if (/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/.test(raw)) yield { kind: 'india', value: 'GSTIN', quote: 'GSTIN [hidden]' };
  yield* all('india', ADDRESS, 'Address');
  if (/"addressCountry"\s*:\s*(?:\{[^{}]{0,80}"name"\s*:\s*)?"(?:IN|IND|India)"/i.test(raw)) yield { kind: 'india', value: 'Address', quote: 'Address country in the page data: India' };
  const cities = new Set(); for (const m of text.matchAll(CITY)) { const city = ONE_NAME[m[1].toLowerCase()] ?? m[1]; if (cities.has(city)) continue; cities.add(city); yield { kind: 'india', value: city, quote: around(text, m.index, m[0].length) }; if (cities.size === 5) break; }
  // d) payment
  for (const [name, re] of PAY) { const [f] = all('payment', re, name); if (f) yield f; else if (name === 'Razorpay' && /checkout\.razorpay\.com|razorpay\.me\/|rzp\.io\//i.test(raw)) yield { kind: 'payment', value: name, quote: 'Razorpay checkout or payment link in the page' }; }
  // e) one person or a team
  for (const [value, re] of PEOPLE) { const [f] = all('people', re, value); if (f) yield f; }
}

export function findings(pages) {
  const out = [], had = new Set(); let links = 0;
  for (const p of pages) for (const f of onPage(p)) { const key = f.kind + f.value + (f.kind === 'calendly' ? f.quote.slice(f.quote.lastIndexOf('https://')) : ''); if (had.has(key) || (f.kind === 'calendly' && links++ >= EACH)) continue; had.add(key); out.push({ kind: f.kind, value: f.value, page_url: cleanPage(p.url), quote: f.quote }); }
  return out;
}

// A suggestion only. A person decides.
export const suggests = (list) => ['calendly', 'price', 'india'].every(k => list.some(f => f.kind === k));
export const paysByHand = (list) => list.some(f => f.kind === 'payment' && f.value !== 'Razorpay');

// The city in a postal address, or the only city named. Otherwise nobody knows.
export function cityOf(list) {
  const india = list.filter(f => f.kind === 'india'), cities = india.filter(f => !['+91 number', 'GSTIN', 'Address'].includes(f.value)).map(f => f.value), named = [...new Set(cities)];
  if (named.length === 1) return named[0];
  const inAddress = new Set(india.filter(f => f.value === 'Address').flatMap(f => [...f.quote.matchAll(ADDRESS)].map(m => ONE_NAME[m[1].toLowerCase()] ?? m[1])));
  return inAddress.size === 1 ? [...inAddress][0] : null;
}
