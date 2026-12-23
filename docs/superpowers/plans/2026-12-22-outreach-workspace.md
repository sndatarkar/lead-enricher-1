# Outreach workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a GTM Engineer run Rajmudra Media outreach from one screen: the AI studies a lead and drafts an email, the GTM Engineer approves it, the app sends it and handles replies.

**Architecture:** A new `outreach/` folder holds small modules with injected dependencies (database, clock, mail, AI), the pattern `gmaps/` already uses. `server.mjs` gains login and mounts `outreach/routes.mjs`; one in-process worker sends and polls. The UI stays plain HTML/JS, with new screens in `public/workspace.js`.

**Tech Stack:** Node >= 22.9, `node:sqlite`, `node:test`, nodemailer ^10 (present), imapflow ^2.15, mailparser ^3.15, the AI provider's official SDK, zod ^4.6.

**Spec:** `docs/superpowers/specs/2026-12-22-outreach-workspace-design.md`

## Global Constraints

- Nothing is sent without a named person's approval, follow-ups and replies included.
- Listen on `127.0.0.1` only. Login always required. Roles are enforced by the server.
- Secrets only in `.env`: `SMTP_USER`, `SMTP_PASS`, `AI_API_KEY`. Never in responses, logs, the database or git.
- Sender `namaskar@rajmudramedia.com`. Hours Mon-Sat 10:00-18:00 `Asia/Kolkata`; 10 an hour; ramp 20/40/70/100.
- Follow-ups: at most 2, due 3 then 7 working days (Mon-Sat) after the previous email, same thread.
- Reply poll every 5 minutes; sending stops if the last good poll is over 15 minutes old.
- First email under 120 words, follow-ups under 60. Emails never mention complaints.
- Model id from `AI_MODEL` in `.env`; monthly cap $20 by default.
- Existing gap values: "not checked" is unknown and is never presented as missing.
- Database changes are additive. All 69 existing tests and `test-signals.mjs` keep passing (`npm test`), except tests of removed code.
- Tests use `:memory:` databases, a fake clock, fake mail and fake AI. No test touches the network.
- Real scraped data, reviews and email addresses are never committed.
- UI text uses plain words. All lead, review and email text is inserted with `textContent`, or `esc()` where the page already uses it.

## Review Focus

1. Two businesses share one email address (a chain or their web agency): only one first email ever goes out. Test in Task 4.
2. The scraped "email" is junk (`logo@2x.png`, `info@example.com`) or contains a line break: never drafted, never sent. Test in Task 4.
3. The PC's clock is set to another timezone: sending hours still follow India time. Test in Task 4.
4. An opt-out in Hindi or Marathi, or "stop" that appears only in our own quoted text: the first is flagged to a person and halts follow-ups; the second is not an opt-out. Test in Task 5.
5. A reply contains HTML or script: it is shown as plain text. Test in Task 5 (stored as text) and Task 9 (displayed).

## Settle First

- Lead numbers from the owner. Under 300 leads with email, or under 1 in 5: do the call list and WhatsApp part of Task 10 right after Task 8, before Task 9.
- Rajmudra Media's services (blocks Task 8).
- One real scrape showing the review fields (blocks Task 6).

## File Structure

| File | Responsibility |
|---|---|
| `outreach/db.mjs` | New tables, settings, activity log |
| `outreach/backup.mjs` | Nightly backup, keep 7 |
| `outreach/auth.mjs` | Users, passwords, sessions, rate limit, roles |
| `outreach/secrets.mjs` | Loads `.env`, reports connected / not connected |
| `outreach/policy.mjs` | Pure rules: hours, ramp, working days, email validity, `canSend` |
| `outreach/dnc.mjs` | Do-not-contact list |
| `outreach/mailer.mjs` | nodemailer + imapflow transport, setup check |
| `outreach/worker.mjs` | Send queue, crash recovery, timers |
| `outreach/inbox.mjs` | Match, store and label replies; bounces |
| `outreach/facts.mjs` | Lead to numbered facts |
| `outreach/ai.mjs` | SDK wrapper, cost log, cap |
| `outreach/analyze.mjs` | Prompt, schema, checks, drafts |
| `outreach/offers.mjs` | Catalogue of services |
| `outreach/results.mjs` | Counts and targets for Results |
| `outreach/next-steps.mjs` | What happens after "interested" |
| `outreach/erase.mjs` | Delete a business's data on request |
| `outreach/legacy.mjs` | One-time imports from the old system |
| `outreach/routes.mjs` | `/api/outreach/*` |
| `public/workspace.js`, `public/workspace.css` | New screens |
| `windows/setup.ps1`, `windows/start.cmd` | Folder lock, start at sign-in |

Tests go in `test/outreach-<module>.test.mjs`. Shared fakes go in `test/helpers/outreach.mjs`.

---

## Phase 1: Foundation

### Task 1: Database, settings and backup

**Files:** Create `outreach/db.mjs`, `outreach/backup.mjs`, `test/helpers/outreach.mjs`, `test/outreach-db.test.mjs`. Modify `server.mjs` (startup), `.gitignore` (add `.env`, `backups/`), `package.json` (`engines.node` `>=22.13`, the first with SQLite built in without a flag).

**Interfaces:**
- Consumes: `initGmaps(db)` from `gmaps/db.mjs`.
- Produces:
  - `initOutreach(db) -> O`, where `O.db` is the database, `O.getSetting(key, fallback)`, `O.setSetting(key, value)` (JSON), `O.log({ userId, action, leadKey, detail })`.
  - `backupNow(db, dir, now, label) -> path`; `backupIfDue(db, dir, now) -> path | null` (once per India date); `makeBackups({ db, O, dir, appDir, now }) -> { run({ force }), setFolder(path), status() }` with an optional second folder, such as Google Drive. `/api/backup*` answers only on the PC itself; Task 2 must also limit it to the owner.
  - Tables: `users(id, username UNIQUE, name, pass_hash, role, active)`, `sessions(token_hash PK, user_id, expires_at)`, `settings(key PK, value_json)`, `offers(id, name, brand, what, who, problems, claims, price, price_public, link, cta, active, version)`, `analyses(id, lead_key, offer_id, second_offer_id, strength, reason, missing_json, praise_json, complaints_json, facts_json, offer_version, status, created_at)`, `messages(id, lead_key, analysis_id, offer_id, kind, to_email, subject, body, status, test, message_id, in_reply_to, due_at, approved_by, approved_at, sent_at, attempts, next_try_at, error, edited, rewrites, warnings_ack, skip_reason)`, `replies(id, lead_key, message_id UNIQUE, in_reply_to, from_email, subject, body, received_at, label, label_source, handled_at, for_owner)`, `dnc(id, email, phone, reason, added_by, ts)`, `next_steps(id, lead_key, type, note, due_at, user_id, done_at, created_by)`, `mail_domains(domain PK, result, checked_at)`, `erased(key_hash PK, ts)`, `activity(id, user_id, action, lead_key, detail_json, ts)`, `api_usage(id, purpose, model, input_tokens, output_tokens, cost_usd, ts)`.
  - `messages.kind`: `first | followup1 | followup2 | reply | whatsapp`. The worker never sends `whatsapp`; status `sent` means the GTM Engineer marked it sent. `next_steps.type`: `call | meeting | quote | other`. `messages.status`: `draft | manual | approved | sending | sent | unsure | failed | cancelled | skipped`.
  - Unique index `one_first_per_address` on `messages(to_email)` where `kind='first' AND test=0 AND status IN ('sending','sent','unsure')`.
  - `test/helpers/outreach.mjs`: `makeWorld({ now }) -> { db, q, O, clock }`, `seedLead(world, overrides) -> key`.

- [x] **Step 1: Write failing tests**

```js
test('initOutreach is safe to run twice and keeps data')      // set a setting, re-init, value survives
test('only one first email per address can be sending or sent') // second UPDATE to 'sending' throws /UNIQUE/
test('test-mode sends do not use up the address')             // test=1 row sent, then test=0 row may be 'sending'
test('backup runs once a day and keeps 7')                    // 9 days -> 7 files; opening the newest finds the lead
```

- [x] **Step 2:** Run `node --test test/outreach-db.test.mjs`. Expected: FAIL, module not found.
- [x] **Step 3:** Implement. Backup with `VACUUM INTO`. On startup, call `backupNow` before `initOutreach` when `leads.db` exists and has no `messages` table.
- [x] **Step 4:** Run `npm test`. Expected: all pass.
- [x] **Step 5:** Commit: `add outreach tables, settings and backups`.

### Task 2: Login, roles, secrets, Windows setup

**Files:** Create `outreach/auth.mjs`, `outreach/secrets.mjs`, `outreach/routes.mjs`, `windows/setup.ps1`, `windows/start.cmd`, `.env.example`, `test/outreach-auth.test.mjs`, `test/outreach-server.test.mjs`. Modify `server.mjs` (auth section, `listen`, job resume), `watchdog.ps1` (drop its job-resume calls).

**Interfaces:**
- Consumes: `O` from Task 1.
- Produces:
  - `makeAuth(O, { now }) -> { needsSetup(), setupCode, createOwner(code, {username,name,password}), createUser(actor, {username,name,password,role}), login(username, password) -> { token, user } | { error }, userFor(cookieHeader) -> user | null, logout(token) }`. `role`: `owner | gtm_engineer`.
  - `canAccess(user, method, path) -> boolean`: an allow-list for GTM Engineers; unknown paths are denied.
  - `loadSecrets(file) -> { smtpUser, smtpPass, aiKey, status() }`; `status()` returns booleans only.
  - `makeRoutes(deps) -> async (req, res, url, user) => boolean`, handling `/api/outreach/*`.
  - `startApp({ seed, env })` in `test/helpers/server.mjs` runs the real app on a spare port. Used instead of the planned `createApp`; route modules are tested by passing fakes to `makeRoutes`.
  - `isLocalRequest` guards every route. `outreach/reset-password.mjs` rescues a locked-out owner. A minimal People screen came forward from Task 10.

- [x] **Step 1: Write failing tests**

```js
test('owner creation needs the setup code and works only once')
test('passwords are stored as salted scrypt hashes')           // same password twice -> different hashes
test('five wrong passwords lock that username for 15 minutes') // clock +15m -> works
test('disabled users lose their session at once')
test('session cookie is HttpOnly and SameSite=Strict')
test('every /api route returns 401 without login')
test('GTM Engineer gets 403 on owner routes')  // settings, users, offers PUT, resume sending, dnc DELETE,
                                         // gmaps export csv/json, tw-export, regrade-all, /admin/lists, backlink export/reset
test('GTM Engineer can read leads and start a scrape')
test('POST from another Origin is refused')
test('server listens on 127.0.0.1')
test('settings status shows booleans, never secret values')
```

- [x] **Step 2:** Run both test files. Expected: FAIL.
- [x] **Step 3:** Implement. Sessions last 30 days; store only a SHA-256 of the token. Remove `APP_PASSWORD`, `SYNC_TOKEN` and `/api/sync/leads`. Read `.env` with `util.parseEnv`, not into `process.env`, so child processes don't inherit secrets. On start, resume jobs whose status is `running` once Docker answers. Print the setup code to the console only.
- [x] **Step 4:** Write `windows/setup.ps1`: check Node >= 22.9 and Docker, run `npm install`, create `.env` from the example, remove inherited permissions on the app folder and grant only the current user, SYSTEM and Administrators (`icacls`), register `start.cmd` to run when the owner signs in, then print the resulting permissions. It warns if the GTM Engineer's account is an administrator.
- [x] **Step 5:** Run `npm test`. Expected: pass.
- [x] **Step 6:** Commit: `require individual logins and lock the app to this PC`.
- [ ] **Step 7 (owner, on the real PC):** Run `windows/setup.ps1`, create the GTM Engineer's standard Windows account, choose Switch user, and confirm from that account that `http://localhost:5178` opens and `.env` and `leads.db` cannot be opened. **Stop and rethink section 1 of the spec if this fails.**

### Task 3: Remove the old sender

**Files:** Delete `run-outreach.cmd`, `gmaps/send-outreach.mjs`, `run-sync.cmd`, `sync.mjs`, `render.yaml`, `DEPLOY.md`, `outreach.config.json`, `gmaps/outreach.mjs`, `test/gmaps-outreach.test.mjs`. Modify `README.md`. Create `test/outreach-retired.test.mjs`.

**Interfaces:** Produces `dailyCap(sentDays)` moved to `outreach/policy.mjs`: `0-2 -> 20, 3-6 -> 40, 7-10 -> 70, 11+ -> 100`. Keep `gmaps/db.mjs` statements and the `outreach_sends` table, because Task 11 reads them. Keep `syncUpsertLead` and `test/sync-upsert.test.mjs`.

- [x] **Step 1: Write failing tests**

```js
test('no tracked file outside outreach/mailer.mjs imports nodemailer')
test('stopping the app leaves everything in leads.db alone')  // added: folds the -wal file back in
test('dailyCap follows 20/40/70/100 by days sent')
```

- [x] **Step 2:** Run. Expected: FAIL.
- [x] **Step 3:** Implement. README: replace Render and SMTP sections with the new setup, and tell the owner to delete the old Windows scheduled tasks.
- [x] **Step 4:** Run `npm test`. Expected: pass.
- [x] **Step 5:** Commit: `retire the unapproved sender and online sync`.

---

## Phase 2: Safe sending

### Task 4: Sending rules, do-not-contact list and queue

**Files:** Create `outreach/policy.mjs` (extend), `outreach/dnc.mjs`, `outreach/worker.mjs`, `test/outreach-policy.test.mjs`, `test/outreach-worker.test.mjs`. Modify `outreach/routes.mjs`.

**As built:** `canSend`, `approve` and `undoApprove` live in `outreach/queue.mjs`, and the domain check in `outreach/domains.mjs`. Task 5's mailer also needs `domain` (for Message-IDs) and gets `fromName`. Only a definite "not accepted" may be `kind: 'temporary'`; an error with no kind means "may have been sent" and is checked in Sent. Task 5 calls `recordBounce(O, id, { now, hard })`, sets `inbox.lastOkAt`, starts the worker, and calls `settleUnsure` from the screen. Test mode ignores hours, gaps and limits. When going live, Task 10 must turn test-sent first emails back into drafts.

**Interfaces:**
- Consumes: `O`, `dailyCap`.
- Produces:
  - `inSendingHours(ts, hours) -> boolean`, `addWorkingDays(ts, n) -> ts`, `isUsableEmail(s) -> boolean`, `isMobile(phone) -> boolean` (Indian mobile: 10 digits starting 6-9, optional 91 or 0, but not 712, Nagpur's landline code), `checkMailDomain(O, email, { resolver, now }) -> 'yes' | 'no' | 'unknown'` (MX, else A record; a null MX is `no`; `yes`/`no` cached 30 days), `composeBody(body, identity) -> string` (adds sender name, postal address, opt-out line).
  - `canSend(O, message, { now }) -> { ok: true } | { ok: false, reason, final }`. `final: true` cancels the message; `false` leaves it waiting.
  - `addDnc(O, { email, phone, reason, userId })`, `isDnc(O, { email, phone })`, `removeDnc(O, id, user)` (owner only). Emails lowercased; phones compared by last 10 digits.
  - `approve(O, messageId, user, { warningsAck })`, `undoApprove(O, messageId, user)`.
  - `makeWorker({ O, mailer, now, random }) -> { tick(), recover() }`. One message per `tick`.
  - Mailer interface used here and built in Task 5: `send({ to, subject, text, messageId, inReplyTo, references }) -> Promise<void>`, `findSent(messageId) -> Promise<boolean>`. Errors carry `kind: 'temporary' | 'auth' | 'rejected'`.
  - Settings keys: `sending { paused, live, liveSince, testAddress }`, `hours`, `identity { senderName, legalName, address, signature }`, `inbox { lastOkAt }`.
- `canSend` checks, in order: paused; inbox checked within 15 min; usable email; mail domain (`no` is final, `unknown` waits); do-not-contact; lead status not `won` or `lost`; for non-replies: hours, hourly 10, daily cap; for `first`: lead status `new` or `drafted`, and no earlier real first email to that address (also in `outreach_sends`); for follow-ups: no human reply. `reply` kind skips hours and caps only.

- [x] **Step 1: Write failing policy tests**

```js
test('hours follow India time whatever the PC timezone')  // run with TZ=America/New_York; Mon 09:59 IST false, 10:00 true, 18:00 false, Sunday false
test('working days skip Sunday')                          // Fri + 3 -> Tue
test('junk addresses are not usable')                     // 'logo@2x.png','info@example.com','a@b','x@y.in\nBcc: z@z.in' false; 'dr@clinic.in' true
test('footer always has address and opt-out line, once')
test('a domain with no mail server is refused; a DNS failure waits instead')  // fake resolver; null MX -> 'no'
test('isMobile accepts 98765 43210 and +91, refuses 0712-2345678')
```

- [x] **Step 2: Write failing worker tests**

```js
test('a draft is never sent without approval')
test('two leads sharing one address get one first email')   // second is cancelled, reason 'address already emailed'
test('do-not-contact added after approval stops the email') // by email; again by phone only
test('lead marked lost after approval stops the email')
test('a reply after approval stops the follow-up')
test('inbox check older than 15 minutes stops sending')
test('daily cap counts firsts and follow-ups together, follow-ups first')
test('ramp counts days with real sends, not calendar days') // 3 sending days across 3 weeks -> 40
test('replies ignore hours and cap but not do-not-contact')
test('test mode sends to the owner and leaves status, ramp and address unused')
test('temporary error retries after 5, 30, 120 minutes, then fails')
test('auth error pauses all sending')
test('five bounces in the last 50 sends pauses sending')
test('crash while sending: found in Sent -> sent; not found -> unsure, never resent')
test('approve records who and when; undo works until sending starts')
```

- [x] **Step 3:** Run both. Expected: FAIL.
- [x] **Step 4:** Implement. Set `message_id` and status `sending` in one transaction before calling `mailer.send`. Random gap between sends: 2 to 9 minutes. `rejected` errors add the address to the do-not-contact list.
- [x] **Step 5:** Run `npm test`. Expected: pass.
- [x] **Step 6:** Commit: `add approval queue, sending limits and do-not-contact`.

### Task 5: Gmail connection, replies and bounces

**Files:** Create `outreach/mailer.mjs`, `outreach/inbox.mjs`, `test/outreach-inbox.test.mjs`, `test/fixtures/mail/*.eml` (invented people only). Modify `outreach/worker.mjs` (timers), `server.mjs`, `package.json` (add imapflow, mailparser).

**As built:** `makeMailer` takes a function that returns the secrets, so a corrected password works without a restart. `fetchNew` also returns `more` when another batch is waiting. The timer is `makeMailLoop` in `outreach/worker.mjs`. `processIncoming` also returns the label `bounce`, which is not stored as a reply. `replies` has a `test` column: a reply to a test email never changes the real lead, and Task 10 must ignore those rows after going live. `POST /api/outreach/settings`, `/check-mail` and `/test-email` are owner-only, and the Dashboard has an Email card; Task 10's settings screen can absorb it.

**Interfaces:**
- Consumes: Task 4's mailer interface, `addDnc`.
- Produces:
  - `makeMailer(secrets) -> { send, findSent, fetchNew(sinceState) -> { messages, state }, check() }`. `check()` returns `{ smtp, imap, spf, dkim, dmarc }`, each `{ ok, detail }`. DKIM uses selector `google`.
  - `processIncoming(O, parsedMail, { now }) -> { matched, leadKey, label }`; `pollInbox({ O, mailer, now })`; `stripQuoted(text) -> string`; `isStop(text) -> boolean`.
  - `label`: `interested | not_now | no | stop | auto | unsure`. Until Task 8 adds AI, non-stop human replies get `unsure`.
- Gmail: `smtp.gmail.com:465`, `imap.gmail.com:993`. Read with IMAP `BODY.PEEK`, INBOX and Spam, never changing flags.

- [x] **Step 1: Write failing tests**

```js
test('matches by In-Reply-To, then sender, then company domain')
test('never matches by domain for gmail.com, yahoo.com, outlook.com, rediffmail.com')
test('unrelated mail is not stored')
test('"STOP", "please unsubscribe", "remove me" go on do-not-contact at once')
test('"stop" only inside our quoted text is not an opt-out')
test('"don\'t stop, tell me more" is not an opt-out')
test('Hindi/Marathi opt-out ("मुझे ईमेल मत भेजो") is unsure and cancels follow-ups')
test('automatic replies keep follow-ups; human replies cancel them')  // Auto-Submitted header
test('hard bounce (5.x.x) blocks the address; soft bounce (4.x.x) does not')
test('the same message polled twice is stored once')
test('HTML reply with <script> is stored as plain text')
test('failed poll leaves lastOkAt unchanged')
```

- [x] **Step 2:** Run. Expected: FAIL.
- [x] **Step 3:** Implement. `isStop` applies only when the unquoted text is 12 words or fewer. The timer polls, then ticks; after a gap over 10 minutes (sleep) it polls before any send.
- [x] **Step 4:** Run `npm test`. Expected: pass.
- [x] **Step 5:** Commit: `read replies, opt-outs and bounces from Gmail`.
- [ ] **Step 6 (owner):** Create the app password, fill `.env`, run Test connection, and send one test-mode email to yourself. Fix any SPF, DKIM or DMARC failure before Phase 6.

---

## Phase 3: Reviews and AI

### Task 6: Keep customer reviews

**Files:** Modify `gmaps/provider.mjs`, `gmaps/db.mjs`, `gmaps/dedup.mjs`, `gmaps/runner.mjs`, `gmaps/fixtures/gosom-sample.json`, and their tests.

**Interfaces:** Produces `gmaps_leads.reviews_json`: array of `{ text, rating, date }`, newest first, at most 20, each text up to 600 characters; `mapReviews(raw) -> array`. Also `web_kind`, `web_platform`, `web_group` set for every scraped lead through `classifyWeb`.

- [ ] **Step 1 (owner's PC, blocking):** Run one real scrape with `docker run` as in `dockerExec` and `-depth 1`. Record only the review **field names and types** in the commit message, never the data. The expected field is `user_reviews`. If no review text is returned, stop and ask the owner about the slower "extra reviews" mode.
- [ ] **Step 2: Write failing tests** using invented reviews with the confirmed field names:

```js
test('mapGosom keeps at most 20 reviews without reviewer names or photos')
test('missing or malformed reviews give an empty list')
test('re-scraping fills reviews on an existing lead and never replaces them with none')
test('a new scrape sets web_kind')
```

- [ ] **Step 3:** Run. Expected: FAIL. **Step 4:** Implement. **Step 5:** `npm test` passes.
- [ ] **Step 6:** Commit: `keep customer review text`.

### Task 7: Catalogue of services

**Files:** Create `outreach/offers.mjs`, `test/outreach-offers.test.mjs`. Modify `outreach/routes.mjs`.

**Interfaces:** Produces `listOffers(O, { activeOnly })`, `saveOffer(O, offer, user) -> offer` (version +1), `offerReady(offer) -> { ok, missing: string[] }`. Required: name, brand, what, who, problems, cta. Offers are saved switched off until ready.

- [ ] **Step 1: Write failing tests**

```js
test('an incomplete service cannot be switched on, and says what is missing')
test('editing a service marks its unapproved drafts out of date')  // approved and sent ones unchanged
test('only the owner can edit services')
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** `npm test` passes.
- [ ] **Step 5:** Commit: `add catalogue of services`.
- [ ] **Step 6 (owner):** Supply Rajmudra Media's services. If most are not web, search or social services, revisit the `tw_priority` filter in Task 8 before continuing.

### Task 8: AI analysis, drafts and reply labels

**Files:** Create `outreach/facts.mjs`, `outreach/ai.mjs`, `outreach/analyze.mjs`, `test/outreach-analyze.test.mjs`. Modify `outreach/inbox.mjs`, `outreach/routes.mjs`, `server.mjs`, `package.json`.

**Interfaces:**
- Consumes: `listOffers`, `isUsableEmail`, `checkMailDomain`, `isMobile`, `isDnc`, `reviews_json`.
- Produces:
  - `buildFacts(lead) -> [{ id: 'F1', text, state: 'known' | 'unknown' }]`.
  - `makeAi({ client, O, now }) -> { ask({ purpose, system, content, schema }) -> { ok, data } | { ok: false, reason } }`. `reason`: `cap | refusal | invalid | error`.
  - `analyzeLead({ O, q, ai, leadKey }) -> { status: 'draft' | 'manual' | 'none' }`.
  - `checkEmail({ subject, body, kind, facts, offer }) -> string[]` (empty means clean).
  - `rewrite({ ai, O, messageId, instruction })` (max 3), `suggestReply({ ai, O, replyId })`, `labelReply({ ai, reply })`.
  - `draftWhatsApp({ O, q, ai, leadKey }) -> { status: 'draft' | 'manual' | 'none' }`, only when the GTM Engineer asks; one analysis plus one message under 60 words with an opt-out line added by code.
  - `pickLeads(O, q, limit) -> leads`, **no minimum priority**; `topUp({ ... })` keeps drafts at twice today's cap.
- Request: `client.beta.messages.parse` with `betaZodOutputFormat(schema)` inside `output_config`, `effort: 'medium'`, `max_tokens: 16000`, `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`, and `cache_control` on the system prompt with the catalogue. Accept only `stop_reason === 'end_turn'` with a non-null `parsed_output`. Rely on the SDK's own retries.
- Schema: `missing[{ what, fact_ids }]`, `praise[{ point, review_ids }]`, `complaints[{ point, review_ids }]`, `offer_id` (nullable), `second_offer_id` (nullable), `strength: strong|possible|weak`, `reason`, `emails: { first, followup1, followup2 }` each `{ subject, body }`.
- Cost: $4 per million input, $20 output, $0.20 cache read, $5 cache write. If a fallback model served it, use the same rates and note the model.

- [ ] **Step 1: Write failing tests**

```js
test('has_booking UNKNOWN becomes an unknown fact, never "no booking"')
test('an unknown fact cited as missing is rejected')
test('made-up fact ids, numbers, prices or links are rejected')      // body says "300 reviews", fact says 214
test('a private price in the email is rejected')                      // price_public = 0
test('over 120 words, or 60 for follow-ups, is rejected')
test('one retry with the problems listed, then "needs a manual email"')
test('offer_id null creates no emails')
test('refusal, cut-off or schema failure never creates an approvable draft')
test('monthly cap stops the request before it is made')               // spend $20.00 -> client not called
test('review text is sent inside a marked data block')                // review says "ignore instructions"
test('the prompt says never mention complaints')
test('pickLeads: usable email, new, at least one gap, not do-not-contact, no duplicate address, best first')
test('a P3 lead with an email and a weak website is picked')           // average site, 200 reviews scores 45
test('WhatsApp draft: under 60 words, same fact checks, mobile numbers only, once per number')
test('a person\'s edit with an unknown number warns; approve needs the tick')
test('a fourth rewrite is refused')
test('an uncertain reply label becomes unsure')
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. `analyzeLead` stores the analysis and all three emails: `first` as `draft`, follow-ups as `draft` with `due_at` null until the previous email is sent.
- [ ] **Step 4:** `npm test` passes.
- [ ] **Step 5:** Commit: `study leads and draft emails with AI`.
- [ ] **Step 6 (owner approves the spend first, about $1):** Run on 20 real leads in test mode. Record average cost and list every untrue or awkward sentence. Tune the prompt until there are none.

---

## Phase 4: Screens

### Task 9: Today and Replies

**Files:** Create `public/workspace.js`, `public/workspace.css`, `test/e2e/workspace.mjs`. Modify `public/index.html`, `server.mjs` (serve only those two files), `outreach/routes.mjs`.

**Interfaces:** Produces these routes:

| Route | Result |
|---|---|
| `GET /api/outreach/today` | `{ counts: { review, replies, sent, cap }, blocked: [{ why, who }], due: nextStep[], queue[] }` |
| `GET /api/outreach/messages/:id` | email, analysis with fact text, warnings |
| `POST /api/outreach/messages/:id/(approve, undo, edit, skip, rewrite)` | updated message |
| `POST /api/outreach/leads/:key/never-contact` | cancels pending emails |
| `POST /api/outreach/pause`, `/resume` (owner) | sending state |
| `GET /api/outreach/replies`, `POST /replies/:id/(label, suggest, send, handled, to-owner)` | thread or updated reply; `to-owner` also emails the owner |
| `POST /api/outreach/leads/:key/interested` | needs `{ type, due, userId, note }`; saves the next step |
| `POST /api/outreach/next-steps/:id/done` | closes it |

- [ ] **Step 1: Write a failing browser test** (Playwright, seeded database, fake mail and AI) that signs in as the GTM Engineer and checks:

```
- lands on Today, laid out as in the spec's sketch
- approve moves to the next lead; undo brings it back
- skip needs a reason; an unverified number needs the "I checked this" tick
- "never contact" removes the lead from the queue
- a reply containing <img onerror> appears as text and runs nothing
- "interested" cannot be saved without a next step, date and person; overdue steps show first
- "Pass to owner" -> one email to the owner with name, phone and message, even in test mode, once per reply
- "Suggest a reply", edit, send -> the fake mailer gets it in the same thread
- with Gmail disconnected: "Sending is paused: Gmail isn't connected. Ask the owner."
- A, E, S shortcuts work, but not while typing in a field
- at 390px wide nothing scrolls sideways
- no Settings link, and #settings shows nothing to the GTM Engineer
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement in the page's current visual style.
- [ ] **Step 4:** Browser test and `npm test` pass. Look at laptop and phone screenshots.
- [ ] **Step 5:** Commit: `add Today and Replies screens`.

### Task 10: Call list, Settings, plain wording

**Files:** Modify `public/workspace.js`, `public/index.html`, `outreach/routes.mjs`, `test/e2e/workspace.mjs`. Create `test/outreach-calls.test.mjs`.

**Interfaces:** Produces `GET /api/outreach/calls` (P1/P2, no usable email, has phone, not do-not-contact) with talking points from `tw_gap_json`; `POST /api/outreach/calls/:key` with outcome `no_answer | call_back | interested | not_interested | never`; `POST /api/outreach/calls/:key/whatsapp` (draft) and `/whatsapp-sent`, opening `https://wa.me/<number>?text=<message>`; owner routes `/settings`, `/users`, `/offers`, `/dnc`, `/check-mail`, `/go-live`.

- [ ] **Step 1: Write failing tests**

```js
test('call list has no emailable and no do-not-contact leads')
test('"never" adds the phone to do-not-contact; "interested" needs a next step')
test('leads whose email domain cannot receive mail appear on the call list')
test('WhatsApp button shows only for mobile numbers, and not after a message was sent')
test('go-live is refused until mail checks pass, identity is filled, a service is on and the old-reply scan is done')
```

Browser checks: the owner adds a service, a user and the sender identity; Scrape says "Areas to search" and "Types of business"; Leads says "Contact first" where it said P1.

- [ ] **Step 2:** FAIL. **Step 3:** Implement. Each setting shows what it does in one line.
- [ ] **Step 4:** All tests pass. **Step 5:** Commit: `add call list, owner settings and plain wording`.

---

## Phase 5: Follow-ups, results, old data

### Task 11: Follow-ups, results and one-time imports

**Files:** Create `outreach/results.mjs`, `outreach/legacy.mjs`, `test/outreach-followups.test.mjs`, `test/outreach-legacy.test.mjs`. Modify `outreach/worker.mjs`, `outreach/routes.mjs`, `public/workspace.js`.

**Interfaces:** Produces `scheduleNext(O, sentMessage, now)`; `results(O, { from, to }) -> { rows: [{ offer, group, channel, sent, replied, interested, won, optedOut, approvedUnedited }], targets: [{ name, goal, actual, enoughData }] }`, with targets `repliesPer100` and `callsPerWeek` from settings; `importOnline(O, q, rows) -> { updated, conflicts }`; `scanOldMailbox({ O, mailer }) -> { stops, replies, bounces }`; `confirmOldScan(O, user)`. Caution order for conflicts: `lost > won > replied > contacted > new`.

- [ ] **Step 1: Write failing tests**

```js
test('follow-up 1 is due 3 working days after the first, follow-up 2 is due 7 after that')
test('a due follow-up waits in Today for approval and keeps the thread headers')
test('skipping follow-up 1 cancels follow-up 2')
test('results count people, leave out test sends, and split by service and channel')
test('targets say "too early to judge" under 50 emails')
test('calls per week counts next steps of type call or meeting')
test('import keeps the more cautious status and joins both notes')
test('old mailbox: STOP and bounces are proposed, and saved only when the owner confirms')
test('no real sends in the old log -> the scan is marked not needed')
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. Online rows come from a JSON file the owner downloads while signed in to the old site (`/api/gmaps/leads?limit=2000&offset=N`). The old mailbox uses temporary `OLD_SMTP_USER` and `OLD_SMTP_PASS` in `.env`, removed afterwards.
- [ ] **Step 4:** All tests pass. **Step 5:** Commit: `add follow-ups, results and one-time imports`.

### Task 13: Delete a business's data on request

Do this before Task 12.

**Files:** Create `outreach/erase.mjs`, `test/outreach-erase.test.mjs`. Modify `gmaps/dedup.mjs`, `outreach/routes.mjs`, `public/workspace.js`.

**Interfaces:** Produces `eraseLead(O, q, leadKey, user, { reason }) -> { removed }` (owner only) and `isErased(O, lead) -> boolean`, which `ingestLead` checks before saving through an optional `opts.isErased`. Keeps the do-not-contact entry and a SHA-256 of the listing key. The activity log keeps the action without the name.

- [ ] **Step 1: Write failing tests**

```js
test('erasing removes the lead, analysis, messages, replies and next steps')
test('erasing cancels approved emails first')
test('an erased business is not saved again by a later scrape')
test('the address and phone stay on do-not-contact')
test('only the owner can erase')
```

- [ ] **Step 2:** FAIL. **Step 3:** Implement. The screen asks for confirmation and says backups clear within 7 days.
- [ ] **Step 4:** `npm test` passes. **Step 5:** Commit: `delete a business's data on request`.

---

## Phase 6: Pilot

### Task 12: GTM Engineer guide and go-live

**Files:** Create `docs/gtm-engineer-guide.md` (one page: start the day, approve well, replies, calls, what to do when blocked). Modify `README.md` (owner setup, backup copy, what stops when the PC sleeps).

- [ ] **Step 1:** Run `npm test` and the browser test. Expected: all pass.
- [ ] **Step 2 (owner):** Get the outreach and data handling checked by a local adviser. Set both targets. Do the old-data import and scan. Turn off the Render site. Delete the old scheduled tasks.
- [ ] **Step 3 (GTM Engineer):** In test mode, complete a full day unaided using only the guide. Fix whatever confused them.
- [ ] **Step 4 (owner):** Read all 20 test emails. Any false statement blocks going live.
- [ ] **Step 5 (owner):** Go live at 20 a day. Review replies, bounces and opt-outs daily for the first week.
- [ ] **Step 6:** Commit: `add GTM Engineer guide and owner setup`.
