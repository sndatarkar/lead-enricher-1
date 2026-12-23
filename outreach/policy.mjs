// outreach/policy.mjs — the rules for sending. Pure: no database, clock or network.

const DAY = 86400_000, INDIA = 5.5 * 3600_000; // India has no daylight saving
const india = (ts) => new Date(ts + INDIA);    // read with getUTC*, whatever zone the PC is in

export const DEFAULT_HOURS = { days: [1, 2, 3, 4, 5, 6], start: 10, end: 18 }; // Mon-Sat
export const HOURLY_CAP = 10;

// Emails allowed in a day. Grows with days on which mail was really sent, so a new
// mailbox earns its reputation slowly even if the PC is off for a while.
export function dailyCap(sentDays) {
  if (sentDays <= 2) return 20;
  if (sentDays <= 6) return 40;
  if (sentDays <= 10) return 70;
  return 100;
}

export const startOfIndiaDay = (ts) => Math.floor((ts + INDIA) / DAY) * DAY - INDIA;

export function inSendingHours(ts, { days, start, end } = DEFAULT_HOURS) {
  const d = india(ts), hour = d.getUTCHours();
  return days.includes(d.getUTCDay()) && hour >= start && hour < end;
}

export function addWorkingDays(ts, n) {
  while (n > 0) { ts += DAY; if (india(ts).getUTCDay() !== 0) n--; }
  return ts;
}

const PLACEHOLDER = /@(example\.(com|org|net)|(your|my)?(domain|company|website|site|email)\.com)$/;
const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster)([+.@-]|$)/;
const FILE = /\.(png|jpe?g|gif|svg|webp|css|js|ico|pdf)$/;
export function isUsableEmail(s) {
  if (typeof s !== 'string' || s.length > 200) return false;
  const e = s.toLowerCase();
  return /^[a-z0-9_%+-]+(\.[a-z0-9_%+-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/.test(e) && !PLACEHOLDER.test(e) && !ROBOT.test(e) && !FILE.test(e);
}

// Indian mobiles only. 0712 is Nagpur's landline code, which otherwise looks like a mobile.
export const isMobile = (phone) => /^(91|0)?(?!712)[6-9]\d{9}$/.test(String(phone ?? '').replace(/[\s()+-]/g, ''));

// The signature, address and opt-out line are added by code to every email, so nobody can leave them out
const OPT_OUT = "Not interested? Reply STOP and we won't email you again.";
export function emailParts(body, { senderName = '', legalName = '', address = '', signature = '' } = {}) {
  const tidy = (s) => String(s || '').replace(/\r\n?/g, '\n').trim();
  const p = { signature: tidy(signature) || tidy(senderName), business: tidy(legalName), address: tidy(address), optOut: OPT_OUT }, text = tidy(body);
  const footer = `${p.signature}\n\n${p.business}, ${p.address}\n${OPT_OUT}`;
  return { ...p, footer, letter: text.endsWith(footer) ? text.slice(0, -footer.length).trim() : text };
}
export function composeBody(body, who) { const { letter, footer } = emailParts(body, who); return `${letter}\n\n${footer}`; }
