// prospects/website.mjs — which website an address belongs to, and whether a link is a personal Calendly page.
// Pure: nothing here opens a page.

const words = (s) => new Set(s.trim().split(/\s+/));

// Never prospects, whatever the page or subdomain
const SOCIAL = [...words(`linkedin.com instagram.com facebook.com fb.com twitter.com x.com threads.net youtube.com youtu.be tiktok.com pinterest.com
  reddit.com quora.com whatsapp.com wa.me t.me telegram.me calendly.com`)];
// The platform itself is not a prospect. A person's own subdomain on it, such as asha.substack.com, is.
const PLATFORMS = words(`github.com github.io gitlab.com medium.com dev.to producthunt.com notion.so notion.site substack.com wordpress.com wordpress.org
  blogspot.com tumblr.com wix.com wixsite.com weebly.com squarespace.com godaddy.com canva.com carrd.co webflow.io netlify.app vercel.app web.app
  behance.net dribbble.com slideshare.net gitbook.io readthedocs.io vimeo.com crunchbase.com g2.com capterra.com trustpilot.com yelp.com glassdoor.com
  stackoverflow.com hashnode.com justdial.com practo.com sulekha.com urbanpro.com`);
// Many people share one host here, so the first parts of the path say whose page it is
const SHARED = { 'linktr.ee': 1, 'bio.link': 1, 'beacons.ai': 1, 'about.me': 1, 'linkin.bio': 1, 'solo.to': 1, 'komi.io': 1, 'msha.ke': 1, 'topmate.io': 1, 'sites.google.com': 2 };

const HOST = /^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/; // a name with a dot, never a number address
function parse(address) {
  let s = String(address ?? '').trim();
  if (!/^https?:\/\//i.test(s)) { if (!/^[^\s/:@?#]+(:\d+)?([/?#]|$)/.test(s)) return null; s = 'https://' + s; }
  try {
    const u = new URL(s), host = u.hostname.replace(/\.$/, '').replace(/^www\./, '');
    return !u.username && HOST.test(host) ? { host, href: u.origin + u.pathname, path: u.pathname.split('/').filter(Boolean) } : null;
  } catch { return null; }
}

// { website, url } or { skip: 'invalid' | 'platform' }
export function websiteOf(address) {
  const a = parse(address); if (!a) return { skip: 'invalid' };
  const parts = Object.hasOwn(SHARED, a.host) ? SHARED[a.host] : 0;
  if (parts) {
    if (a.path.length < parts) return { skip: 'platform' };
    const own = `${a.host}/${a.path.slice(0, parts).join('/')}`;
    return { website: own.toLowerCase(), url: 'https://' + own };
  }
  if (PLATFORMS.has(a.host) || SOCIAL.some(h => a.host === h || a.host.endsWith('.' + h)) || /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(a.host)) return { skip: 'platform' };
  return { website: a.host, url: `https://${a.host}/` };
}

// Calendly's own pages. ponytail: written by hand, so a new marketing page can get through. A person sees it at review.
const CALENDLY = words(`about about-us academy accessibility affiliate affiliates ai analytics android api api-docs app apps assets availability blog board
  careers case-studies chrome community compare contact contact-us contact-sales cookie-policy cookies customer-success customer-stories customers demo
  developer developers dpa download downloads ebooks education embed en enterprise event_types events extensions faq features finance financial-services for
  free gdpr get-started getting-started guide guides help help-center home how-it-works images industries integration integrations invitees ios jobs landing
  learn legal login logout lp marketing media meeting-polls mobile news newsroom notetaker oauth pages partners payments plans podcast press pricing privacy
  privacy-policy product products professional-services recruiting referral reminders reports research resources robots.txt routing sales scheduling
  scheduled_events search security signup sign-up sign_up sitemap sitemap.xml solutions startups static status stories support teams technology templates terms
  terms-of-service trust tour url use-cases users webinars widget workflows
  cancellations reschedulings de es fr id it ja ko nl pl pt pt-br ru sv tr zh`);
export function isBookingPage(link) {
  const a = parse(link); if (a?.host !== 'calendly.com') return false;
  const name = (a.path[0] || '').toLowerCase();
  if (name === 'd') return a.path.length > 1; // calendly.com/d/<code>/<meeting>: a link someone made for one meeting
  return /^[a-z0-9][a-z0-9_-]*$/.test(name) && !CALENDLY.has(name);
}

// A link without the part after "?", which can hold an email address or a name
export function plainLink(link) {
  return parse(link)?.href.slice(0, 500) ?? null;
}
