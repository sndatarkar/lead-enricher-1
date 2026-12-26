<div align="center">

# ◆ Leader-One

**Find local businesses on Google Maps, see which ones need your help, and build a contact list.**

Runs on your own PC · No API key needed · Your leads stay on your computer

![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-required_for_scraping-2496ED?logo=docker&logoColor=white)
![Windows, Mac, Linux](https://img.shields.io/badge/Windows_·_Mac_·_Linux-5b8cff)

[Install](#-install-once) · [Start](#-start-the-app) · [First list](#-make-your-first-lead-list) · [Problems?](#-something-not-working) · [Technical reference](docs/REFERENCE.md)

![Leader-One dashboard](docs/images/dashboard.png)

<sub>Screenshots use made-up businesses.</sub>

</div>

---

## 💡 What it does

```mermaid
flowchart LR
    A["🔎 Search<br/>areas × business types"] --> B["🧹 Remove<br/>duplicates"]
    B --> C["🌐 Check websites<br/>email, WhatsApp, booking"]
    C --> D["⭐ Score<br/>and rank"]
    D --> E["📥 Export<br/>CSV"]
```

You type *"Dentist"* and *"Dharampeth, Sadar"*. The app searches Google Maps for each combination and gives you one ranked list.

---

## 🧰 Install (once)

You need about 20 minutes and a PC with **8 GB of memory or more**.

### 1. Install Node.js

Download the **LTS** version from [nodejs.org](https://nodejs.org/) and click through the installer.

### 2. Install Docker Desktop

Download it from [docker.com](https://www.docker.com/products/docker-desktop/), install it, restart if it asks, then **open it** and wait until it says the engine is running.

### 3. Check that both work

Open **PowerShell** (Windows: press Start, type `PowerShell`) or **Terminal** (Mac), and run:

```bash
node --version
```

```bash
docker --version
```

The first must show `v22.13` or higher. If either says "not recognized" or "not found", close the window, open a new one and try again.

### 4. Download this app

**Without Git:** click the green **Code** button at the top of this page, choose **Download ZIP**, and extract it. In the extracted folder, right-click an empty space and choose **Open in Terminal**.

**With Git:**

```bash
git clone https://github.com/sndatarkar/Leader-One.git
```

```bash
cd Leader-One
```

### 5. Download the Google Maps scraper

```bash
docker pull gosom/google-maps-scraper
```

This is a large download, but you only do it once.

✅ **Installed.** There is nothing else to set up.

---

## ▶ Start the app

1. Open **Docker Desktop** and wait for the engine to start.
2. Open a terminal **in the app's folder** and run:

```bash
node server.mjs
```

3. When you see `Leader-One → http://localhost:5178`, open **<http://localhost:5178>** in your browser.

> [!IMPORTANT]
> Keep the terminal window open while you use the app. To stop the app, click that window and press `Ctrl` + `C`.

An "ExperimentalWarning: SQLite" message is normal.

### The first time: create your login

The page asks for a **set-up code**. It's in the terminal window that started the app. Copy it, then choose a username and a password of at least 10 characters.

After that, the app always asks you to sign in. It opens **only on this PC**, so nobody else on your network can reach it.

### On Windows: lock the folder and start automatically

Do this once if someone else will use this PC. Open PowerShell in the app's folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File windows\setup.ps1
```

It makes the app's folder private to your Windows account and starts Leader-One whenever you sign in. At the end it lists anything you still need to fix. You can run it again at any time.

---

## 👥 Add a GTM Engineer

1. In Windows, open **Settings → Accounts → Other users** and add an account for them. Keep it a **Standard user**, not an administrator.
2. In Leader-One, open **People** and add them with the role **GTM Engineer**.
3. Stay signed in to Windows. When they need the PC, choose **Start → your picture → Switch user**. Signing out or shutting down stops the app.
4. In their account, open <http://localhost:5178> and sign in with their Leader-One username.
5. Check that they **can't** open the app's folder. If they can, run the script above again.

| | Owner | GTM Engineer |
|---|---|---|
| Search, work on leads, update statuses | ✅ | ✅ |
| Add notes for posts, edit drafts, post, type results | ✅ | ✅ |
| Approve posts, change Poster settings | ✅ | – |
| Export, re-grade, backlinks, backups, people | ✅ | – |
| Prospects | Only if given access | Only if given access |

Forgot a password? The owner sets a new one under **People**. If the owner is locked out, stop the app and run this in its folder, with your own username:

```bash
node outreach/reset-password.mjs your-username
```

---

## 🚀 Make your first lead list

Start small, so you can see it work before running a big search.

1. On the far left, choose **Leader**, then **Search**. Leader, Mailer and Poster are the tools; the menu beside them shows the screens of the open one. Click the open tool again to hide that menu.
2. Fill in the form:

   | Field | Try this first |
   |---|---|
   | **City** | `Nagpur` |
   | **Most results for each search** | `10` |
   | **Areas to search** | `Dharampeth` |
   | **Types of business** | `Dentist` |

3. Click **Start searching** and watch the progress. One search can take a few minutes.
4. Open **Leads** to see the results, best first. Click a business for details.
5. Click **Export CSV** to open the list in Excel or Google Sheets.

![Search screen](docs/images/scrape.png)

**Then go bigger.** Searches = areas × queries, so 20 areas × 3 queries = 60 searches, or about half an hour. You can stop at any time and press **Resume** on the Dashboard later; finished searches are not repeated.

---

## 📊 Read the results

![Leads screen](docs/images/leads.png)

| You see | It means |
|---|---|
| **Contact first** | The best leads. Start here (P1 in exports) |
| **Contact next** | Good leads (P2 in exports) |
| **Check by hand** | Weak match, or no way to reach them (P3 in exports) |
| **A to D** | How much help the business seems to need, and how able it is to pay. **A** is best |
| **What's missing** | Gaps we found, such as no website or weak search setup |
| **Not checked** | The app could not check (UNKNOWN in exports), which is *not* the same as "no" |

The score looks for established businesses with a weak or missing website, search or social presence. Use the buttons above the list to see who to contact first, who has an email, or who has no website. **More filters** has the rest.

Use the status and notes on each business to track who you contacted, who replied, and who said no.

---

## 🩹 Something not working?

| Problem | Fix |
|---|---|
| `node` is not recognized | Install Node.js, then open a **new** terminal window |
| `Cannot find module ... server.mjs` | You are in the wrong folder. Open the terminal inside the app's folder |
| `No such built-in module: node:sqlite` | Your Node.js is too old. Install the current LTS version |
| `already running` | The app is already open. Open <http://localhost:5178>, or close the other window |
| The page asks for a set-up code | It's in the terminal window that started the app. It changes each time the app starts |
| Browser can't open the page | Check that the terminal is still open and shows the address |
| Every search ends in an error | Open Docker Desktop, wait for the engine, then start a new job |
| Many errors after a long run | Google may be slowing you down. Wait a few hours and run fewer searches |
| PC very slow, or the app closes | Run one job at a time, restart the app, then press **Resume** |

More detail: [technical troubleshooting](docs/REFERENCE.md#troubleshooting).

---

## 💾 Your data

- Everything is saved in **`leads.db`**, in the app's folder. If you also see `leads.db-wal` and `leads.db-shm`, they hold your newest changes. **Always copy all of them together**, with the app stopped.
- **A backup is made every day** the app runs, in the `backups` folder. The last 7 days are kept.
- **Never upload `leads.db` or exported lists to GitHub.** They hold people's contact details. Git ignores them by default, so don't force-add them.
- **Keep a second copy in Google Drive**, in case this PC breaks:
  1. Install [Google Drive for desktop](https://www.google.com/drive/download/) and sign in.
  2. In the app, open **Dashboard** and scroll down to **Backups**.
  3. Enter your Drive folder, usually `G:\My Drive`, and click **Save folder**. Copies go into a `Leader-One backups` folder there. Don't share that folder.
- **To restore a backup:** stop the app. Move `leads.db`, `leads.db-wal` and `leads.db-shm` out of the app's folder (the last two may not exist). Copy in the backup you want, rename it to `leads.db`, and start the app.
- **To update with Git:** stop the app, run these two commands, and start it again.

```bash
git pull
```

```bash
npm install --omit=dev
```

- **To update from a ZIP:** stop the app, extract the new version to a new folder, and copy every file starting with `leads.db` into it. Copy your `.env` file and `backups` folder too, if you have them. Then run `npm install --omit=dev` in the new folder.

---

## ✉ Connect your mailbox

The app can send and read email through Google Workspace. It starts in **test mode**: every email comes to you, never to a business.

1. Turn on 2-Step Verification for the mailbox, then create an [app password](https://myaccount.google.com/apppasswords).
2. Copy `.env.example` to a file named `.env`, if you don't have one. Enter the mailbox after `SMTP_USER=` and the app password after `SMTP_PASS=`.
3. In the app, open **Mailer > Settings**. Fill in the sender details and your signature, then click **Save**. In the signature, put one detail on each line: thanks, your name, your role, then phone, email or website.
4. Click **Check connection**, and fix anything marked "needs fixing".
5. Click **Send me a test email**. It shows the design your emails use: logo on top, your signature, then the address and opt-out line.

To use your own logo and seal, replace `logo.png` and `seal.png` in `outreach/brand`, then restart the app.

### Send to real businesses

Only the owner can do this. In **Mailer > Settings**, click **Turn on real sending**. The app checks your mailbox, domain, details and replies first, and you confirm two points. Anything already approved goes back to **Drafts**, so nothing leaves by surprise. The daily limit starts at 20. **Switch back to test mode** works at any time.

Once connected, the app reads the inbox and spam folder every 5 minutes. It never marks, moves or deletes your mail, and keeps only replies from businesses you emailed. Anyone who answers "stop" goes on the do-not-contact list.

### Let Claude write the emails

The Claude desktop app can read a business's website and write a personal draft. It uses your Claude plan, so there is no separate bill.

1. In the Claude app, open **Settings > Developer > Edit Config** and add this, with your own folder:

   ```json
   "mcpServers": { "leader-one": { "command": "node", "args": ["D:\\Leader-One\\claude-connector.mjs"] } }
   ```

2. Quit the Claude app fully and open it again.
3. In a new chat, ask: *Write emails for the next 5 dental clinics in Leader-One.*

Claude first picks one thing worth mentioning and scores it out of 12. If nothing scores 7 or more, or the website won't open, it writes about a common problem in that line of business instead, without pretending it studied them. The email moves from what it noticed, to a likely problem, to what that costs, to one question, in 50 to 80 words.

For each business Claude writes three versions in different styles, picks the one an owner would most likely answer, and saves all three. They appear under **Emails > Drafts**, with the lines from the website they are based on. Click **Use this one** to switch versions.

Every email has the same pattern: a short opening, three pointers the business can use without you, and a line that offers a call with a link to your booking page. Claude writes the opening and the pointers, and Leader-One adds the last line. When Claude could read the website, each pointer rests on words from it, shown beside the draft. Otherwise the pointers are general advice for that type of business. Emails 2 and 3 bring three new pointers each, and email 4 is a short goodbye.

In **Mailer > Settings** you can list what you offer, paste messages you wrote so Claude can copy your style, and add work you have really done. Claude also learns from the changes you make before approving, and from drafts you skip as "Nothing useful to say".

The app refuses a draft that uses marketing words, repeats a sentence from another email, or has the same style as the one before it.

Claude gets the business's name, type, area, rating and website text, plus those boxes and your past edits. It never gets email addresses or phone numbers from your leads, and it can't approve or send.

### Write and approve emails

1. Open **Emails** and choose a business under **To write**. The best leads come first. You can also click **Write email** on a lead.
2. The app fills in a starter using only what it knows. Replace anything in [square brackets]; an email with brackets left in it can't be approved.
3. Read the preview, then click **Approve**. If you mention a number or link the app doesn't recognise, it asks you to check it first.
4. Until it leaves, you can take it back from **Waiting to send**.

**Skip** hides a business. **Never contact** also blocks its email and phone.

---

### Follow-ups

A business that doesn't answer can get up to three more emails, 3, 7 and 7 working days after the one before. They show under **Emails > Follow-ups**. Write one yourself, or ask Claude: *Write the follow-ups that are due in Leader-One.* You approve each one, and it waits for its day. Any reply, opt-out, bounce or skip ends them. In test mode you can try them at once.

### Answer replies

Replies show under **Replies** within 5 minutes. Say what they meant, write your answer and click **Send**. **Offer a call** adds a sentence that fits what you wrote, with a link to your booking page, which you set in **Mailer > Settings**. Anyone who asks to stop is blocked at once.

**What works** shows how many businesses replied, were interested or asked to stop.

---

## 📣 Write posts for X with Poster

Poster plans a day of X posts for two accounts, the founder's and the brand's. The Claude app writes the drafts. A person approves every post and posts it by hand. The app never posts by itself.

1. Connect the Claude app as in [Let Claude write the emails](#let-claude-write-the-emails). For the founder's posts, also add the `shubham-ceo-on-twitter` skill to Claude. Without it, Claude writes only the brand's posts.
2. In **Poster > Settings**, check the accounts, times, brand rules, product facts and search questions.
3. In **Poster > Today**, type things that really happened. About ten a week gives Claude enough for the founder's plan.
4. In a new Claude chat, ask: *Run a Poster round in Leader-One.* For the week's plan, ask: *Run the Poster weekly plan in Leader-One.*
5. Tick the facts Claude asks you to check, then **Approve**, **Edit** or **Skip**.
6. Click **Open in X**, check that X shows the right account, and post. Then click **Mark as posted**.
7. Two days later, type the results under **Posted**. Claude learns from them, from your edits and from what you skipped.

Each round reads the product's changelog, merged changes, RBI press releases and business news (Business Standard and MediaNama), and gives Claude three questions to search the web for. A round saves at most 3 drafts, and may save none. Rounds run from 9 AM to 10 PM, India time, at least 90 minutes apart. **Allow a round now** lets one run outside that. A news draft leaves the screen if it is not posted within three days.

The app refuses a post that is too long for X, claims "0% commission" without saying it is for appointments on Pro, or repeats an earlier post.

A GTM Engineer can add notes, edit drafts, post, and type results. Only the owner approves, skips, moves posts and changes settings.

Claude never gets anything about your leads here. Don't type private things about clients in the box, because Claude reads it to write public posts.

---

## 🎯 Find Calendly users with Prospects

Prospects finds independent professionals in India who use Calendly and could use Meeticulous. It helps you prepare one personal email at a time. **It never sends anything.** You copy each email and send it from your own mailbox.

1. **Give access.** The owner opens **People** and clicks **Give access** next to each person who may use Prospects, themselves included. Nobody else sees it.
2. **Import.** In Semrush, export **Backlinks** or **Referring Domains** for `calendly.com` as Excel or CSV. In **Prospects > Import**, choose the file, check the columns, read what will be added, and click **Import**. If you have both exports, import Backlinks first, because a website is imported only once. A list made by hand works too, with its decisions, reasons and groups.
3. **Wait for the checks.** The app reads each website's homepage and up to five more pages, one request every five seconds, about 400 websites an hour. It follows the website's rules for programs and stops when a website says no. Those are marked **Check by hand**.
4. **Review.** Each website shows what was found, with the words and the page they came from. Nothing found means **Unknown**. Choose **Fits**, **Maybe**, **Not a fit** or **Do not contact**, and a group.
5. **Find the email.** After **Fits**, click **Find published email**. The app looks only at the website's contact page, about page and footer. You choose the right address.
6. **Write.** Fill in the four details, choose a template and click **Write draft**. Edit it, then **Approve**, **Copy email**, send it from your mailbox, and click **Mark as sent**.
7. **Say what they answered.** **They replied** ends the emails. **They said no** blocks them for good and deletes their details.

Fill in who the emails come from in **Prospects > Settings** first. The templates are there too.

**Limits:** 20 new people a day. Three emails for a person in group A or B, two in C or D, 3 and then 7 working days apart.

**Privacy:** contact details are deleted after six months without a reply, or at once with **Delete this person**. Only the website and a coded copy of the address stay, so nobody writes to them again. Backups keep deleted details until the last 7 daily copies are replaced. Every view, copy, edit and deletion is listed in **Prospects > Settings**.

Mailer and Prospects share one do-not-contact list. An entry made in Prospects can't be taken off it.

Don't load these files in **Leader > Backlinks**. That screen collects emails and phone numbers straight away.

---

## 🗺 What's coming

> [!NOTE]
> These features are **planned, not built yet**.

- [x] Claude reads a business's website and drafts a personal email
- [x] Emails that a person checks and approves before sending
- [x] Replies and opt-outs in one screen
- [x] Follow-up emails
- [x] Social media posts, drafted by Claude and approved by a person
- [x] Prospects: Calendly users in India, reviewed and written to one at a time ([design](docs/superpowers/specs/2026-12-26-prospects-design.md))
- [ ] A Meeticulous mailbox, so approved prospect emails can be sent from the app
- [ ] A call list for businesses without an email address

**Working on the project?** Start with the [task overview](../../issues/3), which explains every task and who does it.

Read the [design](docs/superpowers/specs/2026-12-22-outreach-workspace-design.md) and the [build plan](docs/superpowers/plans/2026-12-22-outreach-workspace.md).

> [!WARNING]
> **Used an older version?** It had an email sender and an online sync that could run on a timer. They are gone from this version, but a timer would still run them from your old folder. In Windows, open **Task Scheduler**, look through **Task Scheduler Library**, and delete any task that runs `run-outreach.cmd` or `run-sync.cmd`.

---

## ⚖ Use it responsibly

Collect business listings only, keep searches modest, and stop contacting anyone who asks you to. You are responsible for following Google's terms, data protection law and anti-spam rules.

---

## 👩‍💻 For developers

```bash
npm install
```

```bash
npm test
```

The tests need neither Docker nor the internet. For the API, scoring, architecture and backlink mode, see the [technical reference](docs/REFERENCE.md).
