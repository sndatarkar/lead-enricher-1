# Intern outreach workspace: design

**Date:** 2026-12-22
**Status:** Approved by the owner on 2026-12-22
**Repo:** lead-enricher-1 (the app calls itself Leadforge)

Items marked **(call)** were chosen by the author, not the owner. Change any of them.

## Intent

The owner will pitch **Rajmudra Media** (rajmudramedia.com) and its services to
local businesses, and sometimes other products of theirs. Book A Sloth is dropped.
The app finds and scores leads well, but contacting them needs a developer, and it
is built around Book A Sloth and Timewheel.

We want a GTM engineering intern to run daily outreach alone: open one screen,
see what each business is missing and which service fits, approve a drafted
email, and handle replies. Our reading of the why, not yet confirmed by the
owner: more sales conversations without the owner working each lead.

## Decided by the owner

1. Improve the existing enricher's UI so the intern can use it.
2. Send through SMTP on the owner's Google Workspace.
3. Use the Claude API to judge what a lead is missing, its customer feedback,
   and which product or service fits.
4. **The intern approves emails.** Automatic sending is not in this version.
5. **Everything runs on the owner's PC.** No hosted server. The intern works on that PC.
6. **The intern answers replies inside the app**, without mailbox access.
7. **Book A Sloth is dropped.** Emails come from `namaskar@rajmudramedia.com` and pitch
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
- Sending WhatsApp messages or placing calls from the app.
- Using the app from other computers or remotely.
- A separate mailbox per product. Everything goes from the one address. **(call)**
- Changing the scoring formulas, the backlink mode or the Laya service.
- Open or click tracking. It hurts deliverability and replies are the real signal. **(call)**

## Failure even if it "works"

- A business gets two first emails, or one after asking us to stop.
- An email states something untrue, or embarrasses a business with its bad reviews.
- The intern can see the mailbox password or the Claude key.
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
| **B. Owner's PC only (picked by the owner)** | No hosting fee, one copy of the data; stops when the PC sleeps, and the intern must be at the PC |
| C. Online screen, PC sends | Closest to today; two copies of the data can disagree about who may be emailed |

Within B, we extend the current app instead of rebuilding it: the scraping,
scoring and tests are worth keeping. **(call)**

## Design

### 1. Access

- Two roles. **Owner:** everything. **Intern:** Today, Replies, Call list, Leads,
  Scrape and Results. The intern can pause sending but not resume it, and cannot
  see Settings, users, limits or bulk export. The server enforces this, not just the UI.
- Individual accounts with salted, slow-hashed passwords, plus sign-in rate limiting.
  Every approval, edit, skip and status change records who did it and when.
- The app answers only on the PC itself (`localhost`), and login is always required.
- **The intern gets a separate, non-administrator Windows account.** App logins alone
  cannot protect files on a shared PC. The app runs under the owner's account, and its
  folder, including `.env`, `leads.db` and backups, is locked to that account. Setup
  includes a script that applies these permissions and checks them.
- The owner stays signed in while the intern uses "Switch user", because Docker Desktop
  and the app run in the owner's session. The builder must prove this on the real PC in
  step 1; the intern opens the app in a browser from their own account.
- First run asks for the owner account, using a one-time code shown in the app's own
  window, so the intern cannot claim it first.
- Secrets (`SMTP_USER`, `SMTP_PASS`, `ANTHROPIC_API_KEY`) live in a `.env` file on
  the PC, ignored by git. The UI only shows "connected" or "not connected", with a
  Test button for the owner. Secrets never reach logs or the browser.

### 2. The intern's screens

Today is the landing page for the intern.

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
  never to a do-not-contact address. A "Pass to owner" button flags questions the intern
  cannot answer, such as custom pricing.
- **Call list:** good leads with no email, with phone, WhatsApp link, talking
  points from known gaps, and call outcome buttons.
- **Results:** sent, replied, interested, won, and opt-outs, by service and
  business type. Shows counts, not only percentages.
- **Leads and Scrape** stay, in plainer words: "Areas to search", "Types of
  business". Jargon such as P1 gets a plain label ("Contact first") and a tooltip.
- Every empty or blocked screen says what is wrong and who can fix it, for
  example "Sending is paused: Gmail isn't connected. Ask the owner."
- Works at laptop and phone width, by keyboard, in the app's current visual style.

### 3. What Claude does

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
  Claude has no tools here, so hidden instructions can at worst spoil a draft.
- Code then checks the result: fact ids exist, any number, price or link in the
  email appears in the facts or the product sheet, and length is under 120 words
  for the first email and 60 for follow-ups. One automatic retry, then the lead is
  marked "needs a manual email".
- Text a person writes or edits gets the same number, price and link check, but it
  **warns** instead of blocking: the intern sees what could not be verified and must
  tick "I checked this", which is recorded. **(call)**
- Emails never quote or mention complaints. Complaints only guide the angle. **(call)**
- Reviewer names are removed before storing reviews.
- **Catalogue of services and products**, edited by the owner in Settings. Each entry
  (a "product sheet") has: name, brand, what it does, who it is for, the problems it
  solves, approved claims, price if it may be mentioned, link and call to action.
  Rajmudra Media's services are entered first. Other products can be added later without
  a developer and switched on or off. Claude can only pick entries that are switched on.
- One email pitches one service. It always comes from Rajmudra Media; another brand's
  product is introduced as an offering of ours. **(call)**
- If the owner updates a sheet, unapproved drafts are marked out of date.

**Which leads:** has an email, status `new`, not on the do-not-contact list, and
the existing digital-gap priority (`tw_priority`) is P1 or P2. Best first. Not
dependent on `web_kind`. This score rewards established businesses with a weak website,
search or social presence, so it suits marketing and web services. If Rajmudra's list
turns out to be mostly something else, this filter must be revisited before step 3. **(call)** The app keeps about two days of drafts ready, not the whole database. **(call)**

**Model and cost:** Claude Opus 5.6 (`claude-opus-5-6`) through the official SDK.
Rough estimate $0.05 per lead, to be measured on the first 20. Actual token cost is
recorded per request. A monthly cap, default $20, stops new requests when reached.
This model requires 30-day data retention at Anthropic. Refused, malformed or failed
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
  so neither Claude nor the intern can remove them.
- Checked again at the moment of sending, not only at approval: not paused, under
  the limit, not do-not-contact, status still allows it, no reply received, and no
  earlier first email to that address under any lead.
- Each email is marked "sending" before it goes out. If the app dies midway, it is
  never resent blindly: the app looks for its Message-ID in Gmail's Sent folder,
  and if unsure asks a person.
- Temporary errors retry with delays. A login error pauses all sending.
- Five bounces in the last 50 sends pauses sending for the owner to look at. **(call)**
- Sending starts in **test mode**: approved emails go to the owner's address. The
  owner turns on real sending. Test sends do not change lead status or the ramp.

### 6. Replies, opt-outs, follow-ups

- The app checks `namaskar@rajmudramedia.com` by IMAP every 5 minutes, and always once after
  waking up before it sends. **If the last good check is over 15 minutes old,
  sending stops.** It reads mail without marking it read or deleting it.
- Only messages that match our emails are stored: by reply headers, then sender
  address, then company domain (never for shared domains such as gmail.com).
- A plain "stop", "unsubscribe" or "remove me" is caught by code, without Claude,
  and goes on the do-not-contact list at once. Claude only labels the rest. If a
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

A backup of `leads.db` is made nightly and the last 7 are kept. They sit on the same
PC, so the owner should copy one elsewhere now and then.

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
- Book A Sloth disappears from every screen, along with the fixed "copy pitch" text.
  Its stored grades and scoring code stay untouched but unused, so nothing is lost. **(call)**
- "Timewheel" wording for scores becomes "Digital gap". The scoring itself is unchanged.
  Timewheel is not pitched unless the owner adds it to the catalogue. **(call)**
- `outreach.config.json` moves into Settings.
- `watchdog.ps1` is kept, but its unauthenticated job-resume calls would fail once
  login is required. The app resumes interrupted jobs itself on start instead.

## Build order

Each step is usable and tested before the next.

1. **Foundation:** backup, database changes, accounts and roles, Windows account and
   folder lock, secrets, remove old sender.
2. **Safe sending:** queue, limits, test mode, reply reading and sending, bounces, do-not-contact.
3. **Reviews and Claude:** confirm and store reviews, catalogue, analysis, checks, cost cap.
4. **Intern screens:** Today, Replies, Call list, plain wording for Leads and Scrape.
5. **Follow-ups and results.**
6. **Pilot:** test mode with 20 real leads, reviewed by the owner; then real sending at 20 a day.

Automatic sending is a later, separate decision based on how often the intern
approves drafts unedited, which this version records.

## Done when

- The intern, without help, completes a day: approve, edit, skip, handle a reply, use the call list.
- Automated tests, with fake mail and Claude, prove: no send without approval; no
  second first email; opt-out, reply, bounce or "lost" before the send blocks it;
  a crash during sending does not double-send; a stale inbox check stops sending;
  the limit holds across services and follow-ups; an intern gets refused on every
  owner-only route; a made-up number or fact id is rejected.
- From the intern's Windows account, the app opens in a browser but `.env` and `leads.db` cannot be read.
- All existing scraping, scoring and export tests still pass.
- On 20 pilot leads, the owner finds no false statement in an approved email.

## Left to the builder

Table and file names, page structure, mail and session libraries, exact prompt
wording, retry timings.
