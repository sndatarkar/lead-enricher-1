# Outreach workspace: design

**Date:** 2026-12-22
**Status:** Approved by the owner on 2026-12-22
**Repo:** Leader-One

Items marked **(call)** were chosen by the author, not the owner. Change any of them.

## Intent

The owner will pitch **Rajmudra Media** (rajmudramedia.com) and its services to
local businesses, and sometimes other products of theirs. The app finds and
scores leads well, but contacting them needs a developer.

We want a GTM Engineer to run daily outreach alone: open one screen,
see what each business is missing and which service fits, approve a drafted
email, and handle replies. Our reading of the why, not yet confirmed by the
owner: more sales conversations without the owner working each lead.

## Decided by the owner

1. Improve the existing enricher's UI so the GTM Engineer can use it.
2. Send through SMTP on the owner's Google Workspace.
3. Use an AI API to judge what a lead is missing, its customer feedback,
   and which product or service fits.
4. **The GTM Engineer approves emails.** Automatic sending is not in this version.
5. **Everything runs on the owner's PC.** No hosted server. The GTM Engineer works on that PC.
6. **The GTM Engineer answers replies inside the app**, without mailbox access.
7. **Rajmudra Media is the brand.** Emails come from `namaskar@rajmudramedia.com` and pitch
   Rajmudra Media's services, and sometimes other products.

**Still needed from the owner:** the list of Rajmudra Media services. The author could
not open the website from the design session, so nothing here assumes what they are.

## Goals

- A person with no coding knowledge can do a day's outreach from one screen.
- Every email is specific to the business, and every claim traces to stored data.
- Nobody who opted out, replied, bounced or was marked lost is emailed again.
- Email reputation is protected: slow ramp, one mailbox-wide limit.

## Non-goals

- Sending without approval, including follow-ups.
- Sending WhatsApp messages automatically, or placing calls from the app.
- Using the app from other computers or remotely.
- A separate mailbox per product. Everything goes from the one address. **(call)**
- Changing the scoring formulas, the backlink mode or the Laya service.
- Open or click tracking. It hurts deliverability and replies are the real signal. **(call)**

## Failure even if it "works"

- A business gets two first emails, or one after asking us to stop.
- An email states something untrue, or embarrasses a business with its bad reviews.
- The GTM Engineer can see the mailbox password or the AI key.
- Sending carries on while we cannot see replies.

## Constraints and facts about today's app

- Node with built-in SQLite (`leads.db`), one HTML page, nodemailer. All 69 tests pass.
- `server.mjs` listens on every network interface, and has no login unless
  `APP_PASSWORD` is set. Today that is one shared password with no user names.
- `gmaps/send-outreach.mjs` (run by `run-outreach.cmd`) sends without approval,
  always using a Timewheel template.
- It picks only leads with `web_kind='own'`, but new scrapes never fill `web_kind`
  (only the separate `tag-web.mjs` command does), so new leads are never picked.
- `mapGosom` in `gmaps/provider.mjs` drops all review text.
- The app's folder appears to be on the `D:` drive (`D:/My Development/competitor-leads`,
  from a path in the owner's Leader repo). Other Windows accounts can often read such folders.
- `sync.mjs` pushes PC to Render only. Statuses edited online never come back.
- The PC has 8 GB RAM, and scraping already uses most of it. New work must be light.
- If the PC is off or asleep, nothing sends and no reply is noticed until it wakes.

## Approaches considered

| | Trade-off |
|---|---|
| A. Paid Render server | Works anywhere, always on; monthly fee. Recommended by the author |
| **B. Owner's PC only (picked by the owner)** | No hosting fee, one copy of the data; stops when the PC sleeps, and the GTM Engineer must be at the PC |
| C. Online screen, PC sends | Closest to today; two copies of the data can disagree about who may be emailed |

Within B, we extend the current app instead of rebuilding it: the scraping,
scoring and tests are worth keeping. **(call)**

## Design

### 1. Access

- Two roles. **Owner:** everything. **GTM Engineer:** Today, Replies, Call list, Leads,
  Scrape and Results. The GTM Engineer can pause sending but not resume it, and cannot
  see Settings, users, limits or bulk export. The server enforces this, not just the UI.
- Individual accounts with salted, slow-hashed passwords, plus sign-in rate limiting.
  Every approval, edit, skip and status change records who did it and when.
- The app answers only on the PC itself (`localhost`), and login is always required.
- **The GTM Engineer gets a separate, non-administrator Windows account.** App logins alone
  cannot protect files on a shared PC. The app runs under the owner's account, and its
  folder, including `.env`, `leads.db` and backups, is locked to that account. Setup
  includes a script that applies these permissions and checks them.
- The owner stays signed in while the GTM Engineer uses "Switch user", because Docker Desktop
  and the app run in the owner's session. The builder must prove this on the real PC in
  step 1; the GTM Engineer opens the app in a browser from their own account.
- First run asks for the owner account, using a one-time code shown in the app's own
  window, so the GTM Engineer cannot claim it first.
- Secrets (`SMTP_USER`, `SMTP_PASS`, `AI_API_KEY`) live in a `.env` file on
  the PC, ignored by git. The UI only shows "connected" or "not connected", with a
  Test button for the owner. Secrets never reach logs or the browser.

### 2. The GTM Engineer's screens

Today is the landing page for the GTM Engineer.

```
TODAY   To review 18 | Replies 3 | Sent 12/20            [Pause sending]
------------------------------------------------------------------------
 QUEUE              Smile Dental, Sadar     First email
 > Smile Dental     FIT      <service from the catalogue> (strong)
   FitZone Gym      MISSING  Online booking [site checked, none found]
   Shree Jewels     PRAISE   Gentle with children
   ...              COMPLAINT Hard to reach by phone [2 of 8 reviews]
                    WHY      Customers cannot book or ask without calling
                    EMAIL    To, subject and body, all editable
                    [Approve]  [Edit]  [Skip]  [Never contact]  [Rewrite]
```

- **Approve** puts the email in the send queue and opens the next one. It can be
  undone until it leaves.
- **Skip** asks for a reason (wrong service, bad draft, not a fit, other).
  **Never contact** adds the business to the do-not-contact list.
- **Rewrite** takes a short instruction ("shorter", "mention parking"). At most
  three per email.
- **Replies:** the message, a suggested label (interested, not now, no, stop,
  automatic reply), the whole thread, status buttons and a reply box. "Suggest a reply"
  drafts an answer from the thread, the fact list and the product sheet. Replies are
  sent by the same worker straight away, outside the cold-email limit and hours, but
  never to a do-not-contact address. A "Pass to owner" button flags questions the GTM Engineer
  cannot answer, such as custom pricing, and **emails the owner at once** with the
  business name, phone and what they wrote.
- **Call list:** good leads with no email, with phone, an AI-written WhatsApp message
  to send by hand, talking points from known gaps, and outcome buttons.
- **Next steps:** marking a lead "interested" asks for what happens next (call, meeting,
  quote or other), a date and who does it. Due and overdue steps show at the top of Today.
- **Results:** sent, replied, interested, won, and opt-outs, by service and
  business type. Shows counts, not only percentages, next to two targets the owner sets:
  replies per 100 emails and calls booked per week. Under 50 emails it says "too early
  to judge".
- **Leads and Scrape** stay, in plainer words: "Areas to search", "Types of
  business". Jargon such as P1 gets a plain label ("Contact first") and a tooltip.
- Every empty or blocked screen says what is wrong and who can fix it, for
  example "Sending is paused: Gmail isn't connected. Ask the owner."
- Works at laptop and phone width, by keyboard, in the app's current visual style.

### 3. What the AI does

For each chosen lead, one request returns structured data:

- missing things, each with the ids of the facts that prove it
- customer praise and complaints, with how many reviews mention each
- the best-fitting service from the catalogue, or none; strength; reason; an optional second choice
- a first email and two follow-ups (subject and plain text)

Rules:

- We send a numbered fact list: name, category, area, rating, review count, site
  audit, booking, social, scores, and up to 20 review texts. "Not checked" is sent
  as unknown, and must never be presented as missing.
- Reviews and website text are untrusted. The prompt says to treat them as data.
  The AI has no tools here, so hidden instructions can at worst spoil a draft.
- Code then checks the result: fact ids exist, any number, price or link in the
  email appears in the facts or the product sheet, and length is under 120 words
  for the first email and 60 for follow-ups. One automatic retry, then the lead is
  marked "needs a manual email".
- Text a person writes or edits gets the same number, price and link check, but it
  **warns** instead of blocking: the GTM Engineer sees what could not be verified and must
  tick "I checked this", which is recorded. **(call)**
- Emails never quote or mention complaints. Complaints only guide the angle. **(call)**
- Reviewer names are removed before storing reviews.
- **Catalogue of services and products**, edited by the owner in Settings. Each entry
  (a "product sheet") has: name, brand, what it does, who it is for, the problems it
  solves, approved claims, price if it may be mentioned, link and call to action.
  Rajmudra Media's services are entered first. Other products can be added later without
  a developer and switched on or off. The AI can only pick entries that are switched on.
- One email pitches one service. It always comes from Rajmudra Media; another brand's
  product is introduced as an offering of ours. **(call)**
- If the owner updates a sheet, unapproved drafts are marked out of date.

**Which leads get an email draft:** a usable email, status `new`, at least one known
gap, not on the do-not-contact list. Best `tw_score` first, with **no minimum
priority**. P1 and P2 mostly go to businesses without a website, which rarely have an
email, so requiring them would leave the queue nearly empty. The AI may answer that no
service fits, and then nothing is drafted. The app keeps about two days of drafts
ready, not the whole database. **(call)**

**WhatsApp messages:** for P1 and P2 leads without a usable email, the GTM Engineer can click
"Write WhatsApp message". The AI drafts under 60 words by the same rules as an email.
The app opens WhatsApp with the text filled in, and **the GTM Engineer sends it by hand**.
Only Indian mobile numbers, one first message per number, with an opt-out line, and
never to a do-not-contact number.

**Model and cost:** The model named by `AI_MODEL` in `.env`, through the official SDK.
Rough estimate $0.05 per lead, to be measured on the first 20. Actual token cost is
recorded per request. A monthly cap, default $20, stops new requests when reached.
This model requires 30-day data retention at the provider. Refused, malformed or failed
responses never produce an email that can be approved.

### 4. Customer reviews

Keep the review text the scraper already returns: up to 20 per business, with
rating and date. Its field names (`user_reviews`) come from third-party copies of
its documentation, so **the first task is to confirm them with one real scrape**.
Existing leads need a re-scrape to gain reviews; the merge step must fill them in
on leads we already have. Leads without reviews still work, and the screen says
"no reviews collected". The slower "extra reviews" mode is not used. **(call)**

### 5. Sending

- One worker inside the app sends approved emails one at a time, from
  `namaskar@rajmudramedia.com`, using an app password (needs 2-Step Verification).
- Before real sending, a setup check confirms the mailbox logs in for sending and
  reading, and that the domain has SPF, DKIM and DMARC records. This assumes the address
  is on the owner's Google Workspace. The sender's registered name and postal address
  must be filled in.
- Sending hours: Monday to Saturday, 10:00 to 18:00 India time. At most 10 an hour,
  with random gaps. Editable by the owner. **(call)**
- Daily limit keeps today's ramp sizes (20, 40, 70, 100) and counts all services and
  follow-ups together. Follow-ups go before first emails. The ramp **restarts at 20**
  when real sending is switched on, and moves up by days on which mail was actually
  sent, not calendar days, since the PC may be off for long stretches. **(call)**
- Plain text, with sender identity, postal address and opt-out line added by code,
  so neither the AI nor the GTM Engineer can remove them.
- Checked again at the moment of sending, not only at approval: not paused, under
  the limit, not do-not-contact, status still allows it, no reply received, and no
  earlier first email to that address under any lead.
- Each email is marked "sending" before it goes out. If the app dies midway, it is
  never resent blindly: the app looks for its Message-ID in Gmail's Sent folder,
  and if unsure asks a person.
- Temporary errors retry with delays. A login error pauses all sending.
- Before drafting and again before sending, the app checks that the address's domain can
  receive mail. If not, the lead moves to the call list. If the check itself fails, the
  email waits.
- Five bounces in the last 50 sends pauses sending for the owner to look at. **(call)**
- Sending starts in **test mode**: approved emails go to the owner's address. The
  owner turns on real sending. Test sends do not change lead status or the ramp.

### 6. Replies, opt-outs, follow-ups

- The app checks `namaskar@rajmudramedia.com` by IMAP every 5 minutes, and always once after
  waking up before it sends. **If the last good check is over 15 minutes old,
  sending stops.** It reads mail without marking it read or deleting it.
- Only messages that match our emails are stored: by reply headers, then sender
  address, then company domain (never for shared domains such as gmail.com).
- A plain "stop", "unsubscribe" or "remove me" is caught by code, without the AI,
  and goes on the do-not-contact list at once. The AI only labels the rest. If a
  label is uncertain, a person decides.
- Any human reply cancels remaining follow-ups. Automatic replies do not. Hard
  bounces block that address.
- Two follow-ups at most, due 3 and 7 working days after the previous email, in the
  same thread. Each comes back to Today for approval.
- Do-not-contact works by email and by phone, survives re-scraping and re-imports,
  and only the owner can remove an entry.

### 7. Data

New tables beside the current ones (names are the builder's): users and sessions,
lead analyses, messages, replies, do-not-contact, product sheets, settings, activity
log, API usage. Changes are additive and run automatically on start, after a backup.
The old send log still counts for "already contacted", not for the ramp.

Statuses: `new, drafted, contacted, replied, interested, won, lost`. Existing values
keep their meaning.

A backup of `leads.db` is made daily while the app runs, and the last 7 are kept. The
owner can choose a second folder, and picked Google Drive: each backup is copied there
too, also keeping 7. If the folder is missing, the PC copy is still made and the
Dashboard shows a warning.

**Deleting someone's data:** the owner can erase a business on request. This removes the
lead, analysis, messages, replies and next steps. Only what is needed to avoid contacting
or collecting them again is kept: the do-not-contact entry and a scrambled listing id.
Backups holding the old data are replaced after 7 more days of use. Google Drive then
keeps removed files in its trash for up to 30 days unless the owner empties it. The
screen says both.

Before real sending, the owner has a local adviser check the outreach and data handling
against Indian data protection and anti-spam rules. This document is not legal advice.

### 8. Retiring the old paths

- `run-outreach.cmd` and `gmaps/send-outreach.mjs` are removed, so nothing can send
  without approval. The owner deletes any Windows scheduled task that runs them.
- Sync to Render stops. If the online copy was used, its statuses and notes are
  imported once before real sending starts; where both differ, the more cautious
  status wins, and notes are combined.
- Before real sending starts, the app scans the mailbox once for replies, opt-outs and
  bounces from anyone in the old send log, and the owner reviews the result. Those
  emails went from `team@timewheel.co.in`, so this scan needs that mailbox. If the
  log has no real sends, this step is skipped. **(call)**
- Done already: every screen uses the "Digital gap" score. The older appointment-fit
  grades are still stored but not shown.
  Timewheel is not pitched unless the owner adds it to the catalogue. **(call)**
- `outreach.config.json` moves into Settings.
- `watchdog.ps1` is kept, but its unauthenticated job-resume calls would fail once
  login is required. The app resumes interrupted jobs itself on start instead.

## Build order

Each step is usable and tested before the next.

1. **Foundation:** backup, database changes, accounts and roles, Windows account and
   folder lock, secrets, remove old sender.
2. **Safe sending:** queue, limits, test mode, reply reading and sending, bounces, do-not-contact.
3. **Reviews and AI:** confirm and store reviews, catalogue, analysis, checks, cost cap.
4. **GTM Engineer screens:** Today, Replies, Call list, plain wording for Leads and Scrape.
5. **Follow-ups and results.**
6. **Pilot:** test mode with 20 real leads, reviewed by the owner; then real sending at 20 a day.

Automatic sending is a later, separate decision based on how often the GTM Engineer
approves drafts unedited, which this version records.

## Done when

- The GTM Engineer, without help, completes a day: approve, edit, skip, handle a reply, use the call list.
- Automated tests, with fake mail and AI, prove: no send without approval; no
  second first email; opt-out, reply, bounce or "lost" before the send blocks it;
  a crash during sending does not double-send; a stale inbox check stops sending;
  the limit holds across services and follow-ups; a GTM Engineer gets refused on every
  owner-only route; a made-up number or fact id is rejected.
- From the GTM Engineer's Windows account, the app opens in a browser but `.env` and `leads.db` cannot be read.
- All existing scraping, scoring and export tests still pass.
- On 20 pilot leads, the owner finds no false statement in an approved email.

## To settle first

1. **How many leads have an email?** The owner reads Total leads and With email from the
   Dashboard. If fewer than 300 leads or fewer than 1 in 5 have one, build the call list and
   WhatsApp part before the email screens. **(call)**
2. **Rajmudra Media's services.** The quality of every message depends on this list.
3. **Does review text come through from the scraper?** One real search answers it.

## Left to the builder

Table and file names, page structure, mail and session libraries, exact prompt
wording, retry timings.
