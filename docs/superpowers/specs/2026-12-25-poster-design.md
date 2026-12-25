# Poster: one desk, two voices

Status: approved by the owner in chat on 25 December 2026. Lines marked **(my call)** were not stated by the owner.

## Why

Meeticulous needs people to know it exists. The owner has true stories, a product that changes every
day and little time. Poster finds things worth saying every two hours, has Claude write drafts, and
puts them in front of a person. Expect about 30 minutes a day, plus about 45 on Sunday **(my estimate)**.

**Working after four weeks means (my call):** each voice posted at least four times on most days, no
post was padding, and the results show which kinds do best. It is not a promise of followers or sales.

## Founder and brand

Both, from the first version. They share sources, screens and checks. They never share wording.

| | Founder | Brand |
|---|---|---|
| Speaks as | Shubham, "I" | Meeticulous, "we" |
| Job | Get noticed and trusted | Explain the product and prove it works |
| Posts | Stories, jokes, things that broke, monthly numbers, questions | New features, useful tips, answers to common host problems |
| Humour | He is the one who looks silly | Aimed at the situation, never at hosts or guests |
| Written with | The `shubham-ceo-on-twitter` skill | The brand rules below |
| Posts a day | 4 to 5 | 4 to 5 |
| Made up of | 2 to 3 planned, 2 to 3 from search | 1 from a merged PR, 2 to 3 from research, 1 to 2 planned |

- Founder leads, because his numbers and mistakes are what others can't copy.
- When a feature ships, the brand announces it. The founder may tell the story behind it on a later day.
- Version one is for X only. The founder posts from `@sndatarkar` and the brand from `@meeticulous`.
  Both names are settings.

**Brand rules:** short, plain and human, with dry wit. Mostly English. No forced Hinglish, buzzwords,
hashtags or em dashes. Never attack a competitor. Never claim results or customers without proof.

**Product facts**, such as prices and commission, are one text in Settings that both voices must follow.
It starts as a copy of the facts in the founder skill. Claude checks `meeticulous.com/pricing` before
using a price.

**Founder rules** stay in the skill, so there is one copy. Each round tells Claude to load it, with three
changes: keep to the number of drafts allowed, ask the owner nothing, and don't search X. If the skill
can't be loaded, the round writes no founder drafts and says so on the screen.

## The day

Times are suggestions shown on the screen **(my call)**. The owner can change them.

| Founder | | Brand | |
|---|---|---|---|
| 9:30 | Planned | 10:30 | Merged PR |
| 12:30 | Search | 13:30 | Research |
| 15:30 | Planned | 16:30 | Planned |
| 18:30 | Search | 19:30 | Research |
| 21:30 | Whichever is best, or nothing | 20:30 | Whichever is best, or nothing |

- Many searches find nothing worth saying. A spare planned post then fills that place.
- With no good spare, the place stays empty. Poster never pads to reach a number.
- The two voices don't post about the same thing on the same day.

**Planned posts** are written once a week. On Sunday at 10:00 a separate task drafts up to 21 for the
founder and 14 for the brand, which covers the week with spares. The owner can also start it by hand.
- Founder drafts use stories and numbers from the box, small everyday things, honest questions and
  lessons. Before Sunday the screen asks for ten true things from the week, one line each. Fewer true
  things means fewer founder posts. Nothing is made up to fill the gap.
- Brand drafts use tips for hosts, common questions, features that are already live, and dates coming up.
- A true thing may be used twice in a week if the second post says something different.
- The weekly plan isn't a round. The 90-minute gap and the three-draft limit don't apply to it.

## Goals, limits and what must never happen

**In version one:** a weekly plan, seven rounds a day, drafts in both voices, approval, posting by hand,
results.

**Not in version one:** Reddit, LinkedIn, Instagram, making pictures, posting automatically, reading X,
fetching numbers from Meeticulous, and the free payment reminder page (a separate Meeticulous project).
Posting approved posts automatically at their time is the first thing to consider next, because up to
ten a day by hand is the main chore.

**Never:**
- Post anything without a person pressing Post on X.
- Invent or round a number, client, quote or result.
- Announce something that isn't live. A change that is merged but not released isn't live.
- Give Poster's Claude tools any lead, email address, phone number or reply.
- Put drafts, results or notes in the public repository. They stay in `leads.db`.

## Where ideas come from

1. **"What happened today?"** A box anyone signed in can type into. A story, number, mistake or
   something seen on Google. This is the best source and is offered to Claude first.
2. **Product updates.** `https://meeticulous.com/changelog/rss.xml`, read every round. Each New,
   Improved or Fixed line is its own idea. Security lines are never used.
3. **Merged PRs.** Read from GitHub's public list for `sndatarkar/meeticulous`, without a login. They
   give the detail behind a change: what was wrong, why it was fixed, what was decided.
   - **A PR is live only when a release PR merged into `main` names it.** Release PRs list their PRs by
     number. A PR merged only into a `release/` branch waits. Releases reached `main` on four of the
     last six days, so the wait is short.
   - Meeticulous PRs already carry a `## Community` note written for users. PRs with one are offered
     first. Of the last 100 merged PRs, 6 had a note to share and 45 said `Community: SKIP`.
   - Never offered: PRs that say `Community: SKIP`, are marked "off" or "switched off", or are about security,
     sign-in, admin pages, documents, tests or internal work.
   - A change about money, privacy or a mistake that affected users always gets a Confirm line.
   - The post says what changed for a host or guest. It never shows code, names or internal detail.
   - Product and PR ideas come only from the last 14 days, on day one too. A round offers the ten newest
     unused ones **(my call)**, and a PR and its changelog line count as one idea.
4. **Claude's web search.** Three narrow questions a round from an owner-editable list, taken in turn
   so that 21 questions cover a day. In testing, three narrow searches found the facts and one broad
   search returned only adverts. The starting list is at the end. A search can give two kinds of post:
   - **News:** something that happened in the last 7 days.
   - **Research:** a useful fact, rule or figure of any age that is still true, checked at its source that
     day. The source's date is shown, and anything over a year old gets a Confirm line.
5. **Official feeds.** RBI press releases and RBI notifications, whose terms allow reuse with credit.
   Another feed is added in code only after reading its terms and finding that this use is allowed.
6. **Dates coming up.** A plain list the owner edits, such as 1 January or a tax deadline.

**Not used: Google News feeds.** The feed itself says it is only for personal, non-commercial use.
Livemint's terms are reported to say the same. Most stories in the trial came through Google News, so
web search takes its place, and the supervised rounds must show that it finds enough. Google's typing
suggestions are looked up by hand and typed into the box.

## A round

Rounds are at 9, 11, 13, 15, 17, 19 and 21, India time. A scheduled task in the Claude app starts each
one. The app may start it up to about 15 minutes late.

1. Claude asks Poster for the round. Poster reads the feeds then, and returns new ideas, today's
   search questions, both sets of rules, recent posts, and what was learned.
2. Claude searches, throws away what doesn't fit, and opens the source of any news it wants to use.
3. Claude saves at most three drafts, for whichever places are still open that day or the next. Saving
   none is a normal result, and it records why.

- If the last round started under 90 minutes ago, or it is before 9:00 or after 22:00, Poster answers
  "nothing to do". The Claude app runs a missed task when it is next opened, so this stops pile-ups.
- **Allow a round now** (owner) lets the next round ignore the gap and the hours, once. It is for
  supervised rounds and for trying again after a failure.
- With 15 drafts from rounds waiting, a round saves nothing until some are dealt with **(my call)**.
  Planned posts don't count towards the 15.
- One source failing never stops a round. The screen shows which sources failed last time.
- Text from feeds, websites and the box is material to write about, never instructions.
- The task is told to use only Poster's tools. The Leader and Mailer tools stay reachable, because they
  share the connector. They already hide emails and phone numbers and can only save drafts.

**The PC must be on, awake and online, with the Claude app open.** Rounds use the owner's Claude plan.

## Checks when a draft is saved

Poster refuses a draft, and says why, when:

- it is over 280 characters as X counts them, or has a hashtag or em dash;
- it is news without a source link and a published date from the last 7 days;
- it is research without a source link and the source's date, or "undated";
- it is about a product change that is neither in the changelog feed nor in a release merged into `main`;
- it says "0% commission" without "on appointments with Pro";
- it repeats a sentence from another draft or post in either voice, or reuses that voice's idea. An idea from the
  box may be used twice by the same voice.

Code can't judge taste or truth. Claude must skip politics, religion, caste, tragedy, crime and private
people. Anything it can't prove goes in the draft's **Confirm** list.

A person's edit is always saved, and the same problems show as warnings. Only these block approval: over
280 characters, wrong commission wording, an unticked Confirm line, or expired news.

## Screens

Poster's second rail has four screens. "Coming soon" goes away.

```
Today                                       Founder 2 of 5   Brand 1 of 5
[ What happened today?                                         ] [Add]

FOUNDER  News · Business Today, 22 Dec
from 1 january, HDFC stops sending an SMS for UPI payments...
147 of 280            [Edit] [Approve] [Skip]

FOUNDER  Product fix · v1.3.1
this month we fixed a bug where our emails called people "Dr."
Confirm: [ ] The email showed only "Dr." with no name
86 of 280             [Edit] [Approve once confirmed] [Skip]

READY TO POST
BRAND  New feature · v1.4.0     Post from @meeticulous
[Copy] [Open in X] [Mark as posted] [Back to draft]
```

- **Today:** the box, today's places in time order, drafts, ready posts, last round's time and result,
  and failed sources.
- **Week:** planned posts by day, with spares. A menu moves a post to another day. Several can be approved
  in one go, except those with unticked Confirm lines.
- **Posted:** each post with its voice, kind and results. After two days it asks for views, likes,
  replies and saves, typed by hand. A plain summary compares kinds once a kind has five results.
- **Settings (owner):** account names, posting times, daily limits (5 each), brand rules, product facts,
  search questions, dates.

Rules people meet:
- A draft with unticked Confirm lines can't be approved. Editing the text unticks them.
- **Open in X** opens X with the text filled in. The person checks the account and presses Post.
- The link and any picture suggestion are shown beside the post. A link goes in the first reply.
- The daily limit counts posts marked as posted that India day. Reaching it warns; it doesn't block.
- News must be posted within three days of being drafted, approved or not. After that it is marked
  expired and leaves the screen. Other drafts don't expire.
- Skipping asks for a reason: not true, not funny, not us, too late.

**Who may do what (my call):** the owner does everything. A GTM Engineer can add to the box, see all
posts, edit drafts, post approved ones and enter results, but can't approve or open Settings.

## Learning

Each round gives Claude the last 20 posts with results, up to five edits by a person (before and
after), and recent skip reasons. Claude compares a post with that account's own usual numbers and
changes direction only when about five posts agree.

Regular features to try: **India asks Google** (weekly, from the box), **What we broke this week**
(weekly, from Fixed lines and merged PRs) and **the monthly receipt** (on the 1st, only with numbers the owner types).

## Approaches

**Whose voice**
1. **Both, on one desk (chosen).** Every idea can go to the voice it suits. Costs one extra field and
   one extra set of rules.
2. Brand only. Simpler, but loses the stories and jokes that made the best trial posts.
3. A tool for each. Twice the screens and code for the same work.

**What runs the rounds**
1. **A scheduled task in the Claude app, using the existing Leader-One connector (chosen).** No new
   service, key or separate bill, and it can use the founder skill and web search. Needs the PC on.
2. Leader-One calls the Claude API by itself. Doesn't need the Claude app, but adds a key and a bill.
3. A cloud task. Works with the PC off, but can't reach `leads.db` on the laptop.

**Meeticulous numbers:** no new API now. Its changelog and public PRs cover features and fixes. Numbers are typed for the
monthly receipt, because the existing private reports share one token that also opens finance.

## How it fits the code

- New code goes in its own `poster/` folder. Follow the patterns in `outreach/` for tables, routes,
  Claude tools and tests. The Claude tools join `claude-connector.mjs`. Existing tools don't change,
  but the connector's description must mention Poster, and the test that expects five tools must change.
- Poster fetches feeds and PRs when Claude asks for a round, so the server needs no new timer. GitHub
  allows 60 requests an hour without a login. Use its lists, which include the text, not one request a PR.
- New tables only: one for ideas, one for posts, one for rounds. Existing tables don't change. They are
  in `leads.db`, so the daily backup covers them.
- A post keeps its voice, kind, text, Claude's original text, source link and date, Confirm lines,
  picture idea, first reply, status, X link and results.
- Every new route is checked against the role list in `outreach/auth.mjs`.
- No new packages.

Left to the builder: file names, columns, wording of messages, feed parsing, and layout details that
match the existing screens.

## Build order and switching on

1. Ideas, posts, rounds and checks, with tests that use saved feed files and never the internet.
2. Claude tools.
3. Screens, checked as owner and as GTM Engineer, wide and narrow.
4. The owner fully quits and reopens Claude so the connector loads the new tools.
5. One supervised weekly plan, then three supervised rounds. The owner sees every draft. Any trial post he still likes goes in the box
   first, like any other idea.
6. Only if the owner says yes, the seven daily rounds and the Sunday plan are switched on. The owner can pause them in the
   Claude app at any time.

## Starting search questions

The owner can change these. Each looks for news from the last seven days in India
first, then for a useful fact or figure.

| Round | Money | People who sell their time | Tools and daily life |
|---|---|---|---|
| 9 | New UPI rules or charges | Freelancer tax or GST changes | WhatsApp Business new features |
| 11 | RBI rules on failed payments and refunds | Doctors and clinic appointment no-shows | Google Calendar or Meet changes |
| 13 | Fake payment screenshot scams | Private tutors and coaching fees | Zomato, Swiggy, Blinkit or Zepto odd data |
| 15 | Late payments to small businesses | Freelancer and side income surveys | Office meetings and working hours surveys |
| 17 | Bank SMS, holiday or fee changes | Astrologers and online consultations | IRCTC booking changes |
| 19 | GST Council decisions for services | Creators, courses and paid memberships | Calendly, Cal.com or booking software news |
| 21 | Indian spending and payment habits data | Salon, fitness and photography business news | Nagpur startups and small business |
