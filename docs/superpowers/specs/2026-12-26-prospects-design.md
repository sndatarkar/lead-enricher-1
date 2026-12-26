# Prospects: find Calendly users in India, write to one at a time

Status: plan approved by the owner in chat on 26 December 2026. Lines marked **(my call)** were not stated by the owner.

## Why

Meeticulous is paid appointment booking for independent professionals in India. Some of them use
Calendly today and collect payment by hand. Prospects finds them from Semrush exports, checks each
website slowly and politely, and lets a person decide who to write to, one email at a time.

**It has failed if** it contacts someone who said no, guesses a fact or an address, or becomes a bulk sender.

## Build order

On 26 December the owner asked for everything to be built without stopping, and for the mailbox to wait.

| Step | What | State |
|---|---|---|
| 1 | Import Semrush exports | Built |
| 2 | Check each website, in the background | Built |
| 3 | Review screen: findings, decisions, groups, filters | Built |
| 4 | Contact details, only after "Fits" | Built |
| 5 | Email drafts, templates, limits | Built. A person copies and sends |
| 6 | Meeticulous mailbox in Mailer | Later, needs its own short design |

## Who may open it

Only people named under **People > Prospects**. The role is not enough: an owner must be named too **(my call)**.
The server checks every request. Nothing about prospects is sent to the page of anyone else.

## Data

Everything is in `leads.db`. SQLite has no access rules of its own, so the protection is: the server's checks,
the Windows folder lock from `windows/setup.ps1`, and triggers that make the database itself refuse a bad change.

- `prospects`: one row per website. `prospect_findings`, `prospect_contacts`, `prospect_emails` and `prospect_templates` hold the rest.
- `users.prospects`: may this person open the section.
- `dnc.domain` and `dnc.email_hash`: Mailer and Prospects share one do-not-contact list. An entry with a website or a hash can't be changed or removed.
- The hash is keyed. The key is in `leads.db`, so a restored backup still knows who was blocked. Someone with a stolen copy could test an address they already know.

## Step 1: import

- CSV or XLSX, read in the browser like the Backlinks screen. Only the matched columns are sent to the server.
- **Backlinks** needs a source URL. **Referring Domains** needs a domain. The columns are guessed and the person can change them.
- A preview counts what will be added and what will be skipped, and why. The import counts again, so nothing changes in between.
- Every row lands in exactly one group, checked in this order: no usable address, link is not a personal
  booking page, social or shared platform, do-not-contact, already imported, repeated in the file, new.
- When there is a target URL, only `calendly.com/name` and `calendly.com/d/...` links stay **(the second is my call)**.
- One website is one host, without `www.`. On shared hosts such as Linktree, each person's page counts as a website **(my call)**.
- A blocked website also blocks its subdomains and its parent, a blocked email address blocks the website it belongs to, and a blocked website blocks the addresses at it **(my call)**.
- Emails and phone numbers inside link text are hidden before saving **(my call)**.
- A workbook with several sheets asks which one to import. Hidden sheets are not offered. A list made by hand works too, if it has a `Website` column.
- `Country` is Semrush's guess from the server's location. It is shown, never used to decide.

## A list someone already went through

The import also reads a decision, a reason and a group, so nobody reviews those websites twice **(my call)**. "Fits" in a file becomes
"Maybe", because only a person looking at the website can say Fits. "Do not contact" in a file blocks the website.

## Step 2: website checks

As in the owner's brief. Up to five websites at once, one request per five seconds for each **(my call)**.
UPI IDs and GSTINs are hidden in quotes, because they can hold a phone number or a PAN **(my call)**.
Page text is never stored, only findings and short quotes. A page that shows almost nothing without its scripts is left for a person.
A website that did not open may be tried again after a day, others after 30 days.

## Steps 3 and 4: review and contact details **(all my calls)**

- Moving someone away from "Fits" deletes their contact details, after asking.
- "Do not contact" and "They said no" delete the details at once.
- An address the website hides from programs is left hidden.
- Notes lose any email address or phone number when they are saved.

## Step 5: drafts **(all my calls)**

- The daily limit counts a person when their first email is copied, from the log, so deleting people doesn't free up places.
- A copied email counts as written, also if nobody marks it as sent. It can't go back to draft, and the address can't change after it.
- Emails 2 and 3 are due 3 and then 7 working days after the one before, as in Mailer.
- The layout is Rajmudra Media's simple letter in Meeticulous colours: wordmark, left-aligned text, signature, address, way out.
- The three starting templates use the approved price wording of 25 December 2026. The owner signs them off.

## Step 6: Meeticulous mailbox

The owner wants the same email system for Meeticulous that Rajmudra Media has: its own mailbox, sender details,
logo, replies and limits. Today Mailer has room for one mailbox, one identity and one set of limits, all in single settings,
and `messages` and `replies` don't say which brand they belong to.

The brief says version 1 of Prospects does not send. Whether prospect emails may leave through this mailbox, after a person
approves each one, is the owner's decision.

## Known limits

- Leader-One opens only on the PC that runs it, so reviewers take turns there.
- Daily backups keep the last 7 copies. Deleted details stay in them until they are replaced.
- The app can't tell whether a prospect already uses Meeticulous.
- The list of Calendly's own pages is written by hand. A new marketing page could get through and is caught at review.
