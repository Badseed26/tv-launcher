# TV Launcher: working notes

Ethan's custom home screen for his EKO Android TV (Android 11, MediaTek, low RAM, about 1.3 GB, not rooted), plus a
Filer screen that runs his inbox filer (the EC Inbox Filer userscript from Badseed26/ec-userscripts) on the TV.
This repo is **public**: never put logins, PINs, tokens, IP addresses or the business name in it.

## Ground rules
- Modern clean look (blue and violet glows on dark). Not the orange and warm grey, those are for his work stuff only.
- No em dashes anywhere (code, comments, commits, notes). Plain, short Aussie English in comments.
- Remote control is for the Filer only, never Netflix or other apps on the TV. Exception (Ethan, 22/11): the movie finder
  opens a streaming app on a movie's page and can drive that app's menus (profile picker, title page, search). Never Play,
  Resume, Rent, Buy or anything that pays, and never while a movie's actually playing. Pictures of streaming app menus
  are fine (Ethan, 22/11: "I only don't want video playback"), never of playback, and never of other apps or HDMI.
- Outlook is read only (never send, move or change read status). Never touch AroFlo admin or settings areas.
- Commit as `-c user.name="Ethan Callaghan" -c user.email="Badseed26@users.noreply.github.com"`, push with
  `git -c push.negotiate=true push`.

## Building and updating
- Every push to main builds on GitHub Actions (`.github/workflows/build.yml`), except pushes that only touch `jobs/` or
  CLAUDE.md (21/11: those load fresh on the TV, and a build mid-update used to make `update` miss). versionCode = run number, so the
  build number is the Actions run number. The APK and `version.json` go on the release tagged `latest`.
- Check a build: `gh api repos/Badseed26/tv-launcher/actions/runs --jq '.workflow_runs[0] | [.run_number,.status,.conclusion]|@tsv'`
- Quick syntax check without the Android SDK:
  `javac -d /tmp/jc app/src/main/java/com/ethan/tvlauncher/*.java 2>&1 | grep error: | grep -vE "does not exist|cannot find symbol|method does not override|cannot be applied|incompatible types|is not abstract|cannot access"`
  (only real syntax errors survive the filter, so CI is the real compile).
- **Remote update (build 32 on):** send `update` to the TV remote (Todoist, see below) or press Update TV on the
  phone page or the dashboard. The app downloads the APK, opens the install prompt, and HomeButtonService (the
  accessibility helper) presses Install, only for our own app and only for 3 min after the command. The Filer
  reopens afterwards if it was open. Before build 32 an update needed Home > Updates > Install at the TV.
- Recovery if a build ever breaks the home screen (the stock launcher is disabled): over ADB (AirHQ on Ethan's
  phone, works away from home over Tailscale) run `pm enable com.google.android.tvlauncher`.

## Talking to the TV
1. **Todoist TV remote** (task `6j3H69pvQ9hQ86pX` in the job tracker's settings section). Add a comment with a
   command; the TV polls every 20 s (every 2 s for 10 min after a command, 21/11) and answers with a comment starting `TV:`. Commands: wake, open filer,
   close filer, status, log, reload, press <label>, code <n>, update, web remote, web remote new pin, check mail,
   test mail check, mail check on/off, mail check opens on/off, stay awake on/off, inbox pull <day>,
   lookup <terms; ...>, tv code (shows it), tv code <4 to 8 digits> (sets it), weather <town>, weather, weather off. The TV ignores anything over
   30 min old and deletes comments over 2 days old. The task description is the TV's heartbeat (last check-in,
   build, screen, Filer states, last mail check), rewritten every few minutes; the dashboard shows it.
2. **Phone remote page** (build 34 on, `RemoteServer.java`, `assets/remote.html`, `assets/remote-login.html`).
   Port 8765, answers only Tailscale addresses (100.64.0.0/10, fd7a:115c:a1e0::/48) and only after the PIN
   (5 wrong tries locks it 10 min, cookie lasts 30 days, last 5 phones). Send `web remote` on the Todoist remote
   to get the address and PIN. Live picture of the Filer's Outlook or AroFlo page (PixelCopy, falls back to
   drawing the WebView), taps, typing, keys, scroll, AroFlo code, Filer buttons. The chosen page shows on the TV
   while it's being used and hides again 2 min after.
   From 20/11 the picture is whatever the TV app has on screen at all times (home, all apps, Filer, Runner, and any
   screen we add later, as long as it calls `Screen.on/off` in onResume/onPause). Any other app or HDMI only gets its
   name in a text box (streaming apps show, see Movie finder), never a picture: HomeButtonService notes the front app's package name (nothing else) for that.
   Taps, Back, Enter and scroll work on any of our screens (`Screen.tap/key`; a Filer page still gets the Filer's
   own tap). The page reloads itself when the TV's build changes, so an old copy never runs against a new build.
3. **ADB** from AirHQ: `am broadcast` to SecretsReceiver (saves logins into the Keystore) and CodeReceiver (log,
   press, code). Both need the DUMP permission, so only the ADB shell can send them.

## How the pieces fit
- `MainActivity`: home screen (clock, Ethan work apps, Updates, All apps, Settings, favourite app tiles). `Ui`: shared views.
- `Lock` (21/11): Filer and Runner sit behind one "Ethan work apps" button on the home row. It asks for a code when
  pressed on the TV itself (number keys or an on screen pad, 5 wrong tries locks it 10 min, no asking again for 2 min
  after), then opens `WorkAppsActivity`, a menu screen with a tile per work app (Filer, Runner). Closing an app comes
  back to the menu, Back goes home, and the menu closes itself after 5 min untouched. Taps and keys from the phone page
  (`Screen.tap/key` mark `Lock.remoteAt`), the Todoist remote and auto runs never ask. The code is `tv code <digits>`
  on the Todoist remote, kept in the app's own storage; until one's set it's the phone page PIN. New work apps go in
  as tiles on that menu. The phone page has a TV row: Home (build 106 on, the home screen from any app, Live TV and HDMI too), Wake TV, TV off
  (build 104 on: standby through the accessibility helper's lock screen action, the Shell helper's sleep key if that
  fails) and Update TV. Home and TV off are phone only, refused via the relay.
- `Weather` (21/11): live weather under the home screen's buttons (beside the clock pushed the top row off screen) from Open-Meteo (no key), every 15 min. The
  place is set with `weather <town>` on the Todoist remote (kept in app storage, never in this public repo),
  `weather` shows it, `weather off` hides it. Nothing shows until a place is set.
- `FilerActivity`: two hidden WebViews (Outlook and AroFlo) laid out at 1600x1000 pixels behind a dimmed,
  drifting Filer screen. Injects `gm-shim.js` (fakes Tampermonkey's GM_ API, storage in `GmStore`, HTTP in `Http`)
  wrapped around the filer script from ec-userscripts main (cached in filesDir, the new copy is used from the next
  open). `probe.js` reads each page's state every 8 s and fills the saved logins. Taps are real MotionEvents
  (AroFlo's Continue ignores script clicks). Closing the Filer shuts everything down. Auto runs (opened by the mail
  check) close themselves after about a minute of nothing to do and put the TV back to sleep if it was off.
- `RunnerActivity` (build 37 on): runs Ethan's other scripts on the TV, one job at a time, then goes back to how the TV
  was (Filer reopened, asleep again, or home). Never takes the TV off HDMI or another app.
  - The TV's pixel ratio is 2, so the Runner sizes its page at 1600x1000 times the density (true PC width, 20/11),
    shrinks it to fit and shows it full screen with a status strip while a job runs. Ethan's OK with any new TV job
    running full screen as long as the TV goes back to exactly how it was (Filer, home or asleep) after.
  - Scripts come from GitHub's API (not cached), raw file as fallback, so a push is live on the next run.
    The Filer's pages are still 1600x1000 pixels, which Outlook sees as 800x500 (folder list folded).
  - Inbox pull: the EC Inbox Pull script (ec-userscripts src, cached in filesDir) in a hidden PC-size Outlook page with
    `#ec-inbox-run=<day>`, read only, unread put back. Days: today and the 6 before, like the dashboard. Then
    `assets/runner-af.js` (loaded from GitHub main each run, so a push to it is live without a build; the built-in
    copy is the fallback) reads 5 weeks of the AroFlo calendar into the bundle. The bundle goes on the TV remote task as
    a file (`ec-inbox-<day>.txt`, Todoist upload; split into comments if that fails). Start it from the Runner tile on
    the home screen, the phone page's Runner day picker, or `inbox pull <day>` on the Todoist remote.
  - Lookup: `lookup 9364; Norman Dr; po 20251598; client Smith; desc solar; notes 9364` answers AroFlo task searches
    and a task's notes and upcoming schedules (read only) as a TV: comment. For the inbox check when the PC's off.
  - AroFlo writes still go through the filer's queues (filer-note, filer-site labels on follow ups). ListenService opens
    the Filer for them every 5 min while the TV's off or home (once per 30 min), and an auto run doesn't close while
    any are queued. Verified 20/11: the first cloud inbox run (no PC) queued 4 notes and 2 site info lines at 10:58 and
    the open Filer had all 6 on their tasks by 11:03 (the filer does one note per 50 s, on purpose).
  - Lookup answers have AroFlo's button and icon text stripped (runner-af.js, 20/11), one note per line.
  - A missed-day pull reads the calendar from the pull's own day through to 5 weeks past today (build 46 on passes
    `day` in the job; older builds start from today).
- `ListenService`: foreground service with a partial wake lock, beat every 60 s. Runs the mail check every 5 min
  while the TV's off or on the home screen (never over an HDMI input or another app). Starts `RemoteServer`.
- `Peek`: the screen-off mail check. Replays Outlook's own mail list request with the kept sign-in (code only,
  about 2 s); when that sign-in has run out it loads an invisible Outlook page (accessibility overlay, alpha 0)
  just long enough to catch the list, with every mailbox write blocked. A builder email newer than the filer's
  newest (matched to the minute) from a sender on the filer's rules wakes the TV and runs the Filer, unless the PC
  holds the device lock.
- `Remote`: the Todoist remote. `Status`: heartbeat. `Alerts`: follow ups the TV raises and ticks off itself
  (Outlook signed out, AroFlo bumped with work waiting, AroFlo login failing).
- `Updater`, `UpdateReceiver`, `UpdatedReceiver`: self update. `HomeButtonService`: presses Home after an update,
  sleeps the TV after an auto run, presses Install during a remote update. `WakeActivity`: turns the screen on
  from standby. `BootReceiver`: starts the listener on boot. `TvLog`: the TV's own log (`log` when the Filer's closed).
- Device lock with the PC: Todoist task `6j3H69rH7Cj9858X`. Only one of PC or TV files at a time.

## The TV api (21/11): the TV as Claude's computer
Ethan wants everything doable from a chat with the PC off, using the TV as the compute.
- Send `api {"id":"a1","do":"aroflo.task","args":{"jn":"9530"}}` on the Todoist remote. Answer: `TV: api a1 ok {...}`
  or `TV: api a1 err {...}` (no "queued" comment when it goes straight away, build 74 on). Build 76 on also rewrites the
  description of the "* TV answers" task (`6j44X9fp3rv7pPjX`, Api.BOARD) with the newest answers, newest first: read
  that with a direct task fetch, it's there straight away (Todoist's activity feed runs about a minute behind). Big results and every failed job's log come attached as a file. Optional: `"key"` (a write
  sent twice with the same key only runs once, the second gets the first answer back), `"dry":true`, `"branch":"test"`
  (job code from that branch), `args.timeout` (sec, default 180), `args.url` (start page, same site only).
- `Api.java`: queue (kept through restarts, one at a time), keys, logs. Jobs wait while the TV's on another app or HDMI
  (Ethan, 21/11) and go once it's off or on our screens. `tv.*` answers straight away: tv.ping, tv.queue,
  tv.cancel {id|all}, tv.log {id} (or the last 15), tv.shots {id} (that job's pictures, one comment each), tv.safe
  {off:true}, tv.wake.
- Job code lives in `jobs/` and loads fresh from GitHub on every request (no build needed): `jobs/lib.js` (shared
  helpers) then `jobs/<area>.js`. It runs again on every page the job lands on, with `ec.state` carried over
  (`ec.go(url)` saves it). If a newer copy throws a script error, the TV runs the job once more with the last copy
  that worked. Areas so far: aroflo (check, search, task, calendar, files, file, run, plus writes: note.add, note.edit, siteinfo.add, schedule.add, schedule.move, quote.optiongroup, doc.copy), outlook (read only), web (tabs on CNW, Tradezone, Ambrose Tradies, AroFlo). `aroflo.run {js}` runs any bit of code on an
  AroFlo page and returns the result: use it to look at a page (and `ec.shot`) before writing or fixing a job.
- Presses: `ec.press(target, {expect, what})` only presses exactly one visible match, scrolls it into view, checks
  nothing's on top, real finger tap in its middle, then waits for `expect`. Pictures before and after go in the
  job's folder. Never pressed: send, submit, pay, delete, archive, reply, forward (ec.BLOCK). Admin and settings
  pages are blocked in lib and in the WebView. Writes must check `ec.dry`.
- Outlook (build 64 on): `jobs/outlook-hook.js` loads first on every Outlook job page (fresh from GitHub too, the job
  won't open Outlook without it). It blocks every mailbox write from the page, workers, beacons and graphql mutations, and
  notes the headers Outlook signs its mail calls with. `jobs/outlook.js` then asks Outlook's mail service directly with
  Find/Get calls only, never opening an email in the list (that would mark it read). Ops: outlook.check, outlook.search
  {q, folder, max}, outlook.read {id | q, n}, outlook.attachment {id | q, name | all} (files on the remote task),
  outlook.run {js} (has svc(action, body), search, getItem). If Outlook's signed out the job says so; the TV never types
  the Microsoft login.
  - Search (verified 21/11): Outlook's search words (QueryString) come back empty and a whole-mailbox (Deep) search is
    refused, so it's Contains restrictions on subject or body per folder ("all" = inbox and sent). Sender and date
    can't go in a restriction either, so from: and since: page through newest first (500 a folder tops).
  - Verified 21/11 on build 67-71: check 16 s, "Four Mile" over inbox and sent 32 hits, from:ambrose since:14d 4 hits,
    read with attachments list, a 698 KB PDF attachment came through whole on the remote task (32 s).
  - Not yet checked: reading an email that's unread (GetItem shouldn't change read status; check it on the first real one).
- `*.run` jobs: the TV puts the js on the page itself as `window.__ecRun` (build 68 on), because Outlook's page blocks
  turning text into code (CSP). A js that doesn't parse fails the job cleanly.
- Job code comes from the newest commit on the branch: one GitHub API call for the commit sha (kept 15 s), then the raw
  file at that sha (not rate limited, never stale). If GitHub's API is rate limited it falls back to the branch's raw file.
- Web tabs (build 72 on, `jobs/web.js`): Claude drives CNW, Tradezone, Ambrose Tradies Web and AroFlo pages one step at
  a time, like Chrome. web.open {url}, web.look, web.text, web.press {ref|text|sel}, web.fill {ref|label, value} or
  {fields}, web.key, web.scroll, web.wait, web.shot (picture posted after the answer), web.run {js}, web.close. Every
  answer has a look at the page: its text and each box, tick box, list and button with a ref number (refs stay the
  same while the tab's open). The page stays open as a tab after each web job (`args.keep` minutes, 5 by default, 15
  tops), so the next request carries on from there; then the TV goes back how it was. Ethan pressing Back or opening
  another app closes it. Never pressed on web pages: anything that sends, submits, pays, checks out, lodges, finalises,
  deletes or archives (wider than lib's list), and Enter isn't pressed in a form that has one of those. Passwords are
  never typed by job code.
- Saved logins (21/11): Ethan saves the CNW, Tradezone and Ambrose logins on the phone page (Saved logins box). They
  go in the Keystore (`Sites.java`, keys `site_<name>_user/pass`) and only the app reads them back: web.js spots a
  sign in page (or CNW's logged-out page), asks `ecApi.siteLogin(name)` and the TV fills it itself (one page or email
  then password, ticks remember me), at most 3 goes per site in 30 min. Then it goes back to the page it was after.
- Tradezone (21/11): Cloudflare's bot check came up on the TV and didn't clear by itself (it wanted a person). The job
  never ticks it: web.js waits 15 s, then fails saying so with the tab left open, so Ethan can tick it from the phone
  page. CNW signed itself in and searched fine (21/11, "rcbo 20a", 1457 results at Oxenford).
- Speed (21/11): a step on an open tab takes about 2 to 3 s on the TV; with the 2 s polling and the answers task the
  whole loop is about 5 to 10 s. A fresh page (web.open) is 10 to 45 s depending on the site.
- BridgeSelect is off on the TV (Ethan, 21/11, until he's shown Claude how): blocked in Sites.BLOCKED and the Runner.
- Ambrose admin (tradiesadmin.ambroseconstruct.com.au, Ethan 21/11) is allowed: it's where reports are found. It has its
  own saved login slot. `web.ambrose {po}` (with args.url .../PurchaseOrders) searches the PO list, opens the PO, then
  Bookings, then the report link, ending on Tradies Web as an open tab; it stops with a look when there's a choice.
  Blazor pages that hang (error bar, lost connection, never loads) get reloaded, 4 goes tops. Settings pages stay blocked.
- AroFlo documents and photos (21/11, same list as AroFlo's Documents tab, from AJAX_JSON_search_documents like the
  EC AroFlo photo grab script): `aroflo.files {jn, paths}` lists them (n, photo or doc, name, when, who, caption),
  `aroflo.file {jn, n | name | all, max}` sends them to Claude on the remote (photos shrunk to 1600 px). `web.upload
  {files:[{path, name, comment}], ref}` (or a step) puts AroFlo files into the open page's upload box: the app fetches
  each with the TV's AroFlo sign in (`ecApi.grab`, AroFlo only, 16 MB tops), batches of 4, and on Ambrose's image box
  waits for each batch then saves each card's comment (only when the cards line up exactly). Build 80 on.
- Three jobs from the 7/12 Chrome fixes (the Hub's afx-quoteOptionGroup and afx-docCopy helpers, and the Ambrose photo
  upload), so each is one tv_job:
  - `aroflo.quote.optiongroup {jn, name, options: [{name, lines: [[item, partNo, qty, costEx], ...]}], removeOld: [names],
    single}`: on the quote for jn (found through AroFlo's API, `/cf-api/quotes`) builds a pick-one option group (Add
    Option Group, its menu's "Only one item can be selected", group_type 2; `single: false` leaves it as AroFlo makes it),
    each option a folder (expandFolder) with its own lines, then takes the old top lines named in removeOld out with
    AroFlo's own remove. Stops on an Approved, Accepted, Rejected or locked quote (the status list's shown text), if an old
    line isn't there exactly once, or if a group with that name is already there and doesn't match. While it builds the
    page can't send anything (any post would mean the build saves by itself: it stops). Every line is read back; dry
    stops there and the page is thrown away. A real run presses Save Quote only when every check passed, then reads the
    saved quote back (group, options, lines, old lines gone, other top lines still there).
  - `aroflo.doc.copy {from, to, n: [..] | name | photos: true | docs: true | all: true, size}`: copies files from task
    from to task to (JNs, 8 a job, 16 MB each). Plans first (both tasks, the files, KB, what's on the target already by
    name, which is skipped), then on the target: Documents & Photos, Upload New Document, the originals one at a time
    (an image whose bytes are PNG under a .jpg name goes up as .png), Done, and the target's list has to grow by the
    files sent. The box's image size is set to Original if it has one (`size` picks another). Dry: the plan and a check
    that the target shows Upload New Document (not pressed). Pass `timeout` (up to 900) for big lots.
  - `web.ambrose.upload {po, booking, files: [{path, name, comment}], max, saveComments}` with args.url
    .../PurchaseOrders: the web.ambrose way in, that booking's photos box, then the files (paths from `aroflo.files {jn,
    paths: true}`, 12 a job) as originals (`max` px shrinks them) through web.upload's way, each card's comment typed in
    and its Save Comment pressed (Save Comment isn't on the TV's block list, same as web.upload since 21/11;
    `saveComments: false` leaves the comments typed in for Ethan to save). Checks the box's photo count grew by the files
    sent. Ambrose saves a photo the moment it goes in, so dry never puts one in: it opens the box and grabs each file to
    check it comes off AroFlo, and says what would happen.
- Ambrose admin, tested 22/11 on PO 20332055 (JN 9518): landing page LOG IN, then Auth0 (acg.au.auth0.com, email
  step then password step) signed in by itself. The PO row only opens with a script click (a real tap doesn't). The PO
  page's Bookings is a fold-out h5; `web.ambrose {po}` opens it and lists each booking (type, status, start, end,
  images, report, complete). `{po, booking: n, open: images | report | tradies}` opens that one: images opens the
  Bookings Images box (blazored-modal, file input, "minimum of 2 images", takes PDFs too) ready for web.upload; report
  and tradies are plain links, followed in the tab. Not yet done for real: an upload (no job needed one at the time).
- Tradies Web sign in (22/11): Ethan's is Trade Sign In (new). Admin and Tradies Web share one Auth0, so after admin
  the new button signs in as the admin email ("not linked"): web.js signs out, presses new again and fills the saved
  Tradies Web login (the Auth0 page title says Tradies Web or Tradies Admin). Redirects take up to a minute. Verified
  22/11: signed in and landed on the booking's safety page.
- NEVER on Tradies Web: the booking's site safety pages (sign in to site, PSEA, sign off). They're a real on-site record.
  web.js refuses presses and fills there, and sign on, sign off, acknowledge, attendance and clock in or out are on
  the press block list. (22/11: the old landing-page rule tried to press that page's SIGN IN; it was covered, so nothing
  happened. The LOG IN rule is now Ambrose admin's front page only.)
- Site sign in from the phone (22/11, build 96 on, Ethan's call). Ambrose reports need the booking's site sign in (PSEA plus
  his signature) first. That stays Ethan's: web jobs still never press or fill the safety pages, and the relay can't tap,
  type or press keys on any Tradies Web page (RemoteServer, `runnerOnTradies`). Web jobs put Ethan's Tradies quick fill
  (ec-userscripts src/tradies-quick-fill.js, 1.11 on) on every Tradies Web page in the Tampermonkey stand-in, with app
  timed waits. On the TV it shows no buttons, it only offers `window.__ecTqf`. The phone page's "Site sign in" card (folds
  away with its chevron) has Sign in to site (`/api/signin`, POST starts, GET reads how it went) and a signature pad that
  saves his strokes to the GM value `ecSignature` (`/api/signature`), where the script reads them. Neither path is on the
  relay's list. A web job's answer carries `signin` when the page is waiting on it: tell Ethan to hit Sign in to site, wait,
  then carry on with the report.
- `web.steps {steps:[{do:'press',ref:4},{do:'fill',fields:[...]},{do:'wait',text:'Saved'}]}` runs several actions in one
  request (look, press, fill, key, scroll, wait, sleep, shot), carrying on after a page change, stopping at the first
  failure with a look. Use it whenever the next few steps are known, it saves a round trip each.
- Quote pricing (22/11, build 93 on): `web.sup {fn, args}` or `{calls:[...]}` on an open AroFlo quote tab runs the AroFlo
  supplier items script's bridge (ec-userscripts src, 0.41 on: ping, search, candidates, choose, apply, lines, setValue).
  The TV puts the script on the quote page inside gm-shim; its CNW and Tradezone requests go through the app with the
  web tabs' own cookies and browser name (`supplierCookies`), so they're not slowed by the screen being off, and its waits
  use `window.__ecSleep` (lib). Signed out of a supplier: web.open its page so web.js signs in, then try again. The
  script never saves: Save Quote with web.run after. Tradezone still needs its bot check ticked once by Ethan.
  Verified 22/11 on build 93 (JN 9530, CNW only): candidates for 11 items 38 s, choose plus apply into the quote's
  existing folders 19 s (script 0.42 fixed finding those folders), the whole quote (scope, folders, pricing, save,
  re-read) about 2 min on a clean run against 25 min plus by hand. After Save Quote, wait for the page to come back
  before opening anything else, or the save gets cut off (a web.open straight after lost the lines once).
  Ethan wants his short names on the lines (22/11): pass them as `need` and call `apply` with `[skip, {short:true}]`
  (0.43 on). Part No still carries the supplier's code, so the script's Order and Reprice find the lines.
  Tradezone (build 94 on): Cloudflare turns away the app's own requests even after Ethan ticks the check (the cookie
  is tied to a real browser), so the script's Tradezone requests run as fetches on a hidden 1 pixel Tradezone page
  (`tzFetch`, robots.txt as the page). If the check's back, web.open a Tradezone page so Ethan can tick it.
- `RunnerActivity` runs api jobs (kind api) on its PC-size hidden page, full screen while they run, then back to how
  the TV was. With more jobs queued it stays open for them.
- Back to the Filer after back to back jobs (25/11): the Runner waits 4 s after a job before putting the TV back. A job
  sent in that gap used to look for the Filer, find it closed (it's closed while the Runner's up) and forget it was
  open, so after a run of 15 or so jobs the TV ended on home and then went off. Now a job in that gap takes on how the
  TV was before the first one (`restoring`). No extra waiting, jobs still start straight away.
- Verified 21/11 on build 63: tv.ping in ~10 s, aroflo.search "Four Mile" 21 s (signed itself in), aroflo.task 9530
  18 s with the edited 50A note in it. Remote updates on build 62+ wake a standby TV for the install box and put it
  back to sleep (61 and older couldn't, the install just waited).
- Stuck jobs fix themselves (22/11, build 95 on). A job left marked running with no Runner under it (the Runner closed
  part way) used to block the queue until Ethan pressed Home. Now the Runner answers its api job as it closes, the
  queue's watchdog (`Api.watchdog`, every beat) drops a job whose Runner has been gone 60 s, cancels one that's 2 min
  past its timeout and drops it if that doesn't take, and tv.cancel on a job with no Runner drops it straight away.
  Never ask Ethan to press anything on the TV for a stuck job: tv.cancel it, or wait for the watchdog.
- `*.run` js: wait with `ec.sleep` / `ec.waitFor`, never `setTimeout` loops (they crawl with the screen off, 22/11 one
  ran for 20+ min). `args.url` must be a full https:// address; a relative one quietly opens AroFlo home instead.
- `Crash.java`: any crash's trace is posted on the remote next start. Two crashes in 10 min = safe mode (api jobs
  paused, everything else runs). A new build or tv.safe {off:true} clears it.

## The relay and Claude's connector (22/11)
Faster than Todoist: Claude's custom MCP connector talks to a Cloudflare Worker (`relay/`, Durable Object "hub"), and
the TV keeps a long poll open to it (`Link.java`), so a tool call reaches the TV in well under a second.
- Deploys from `.github/workflows/relay.yml` on pushes to `relay/` (needs repo secrets CLOUDFLARE_API_TOKEN,
  CLOUDFLARE_ACCOUNT_ID, OWNER_PASSWORD). The Worker's address is in the deploy log; it's kept out of this repo.
- Sign in: OAuth with dynamic client registration; the sign in page takes Ethan's OWNER_PASSWORD (5 wrong tries locks
  it 15 min). Only Claude's own callback addresses can register. Tokens are stored hashed; access 24 h, refresh 60 days.
- Tools: tv_screen (picture), tv_tap, tv_type, tv_key, tv_scroll, tv_status, tv_filer, tv_view, tv_job (any api job,
  waits for the answer, pictures come back as images), tv_wait, tv_pictures, tv_pair, tv_movie and tv_stream (movie finder).
- The Hub (27/11): Ethan's PC desktop app (Badseed26/Custom-Browser-Hub) links to the same relay as a second
  channel (`/hub/pair`, `/hub/poll`, `/hub/result`, its own key). Tools hub_pair, hub_status, hub_read, hub_run,
  hub_helpers, hub_inbox, hub_activity pass straight to the Hub's connector, where all its rules apply. hub_pair gives
  a `link <url> <code>` line Ethan pastes in the Hub's Claude panel. hub_signin (27/11) asks the Hub to sign in with Ethan's saved login
  (the Hub's back end fills it, Claude only hears signed-in, code-needed, bot-check and so on). hub_recordings (27/11) reads
  the Teach Claude recordings Ethan sent from the Hub (his own steps on a job, to learn it from). Tested 27/11 on wrangler dev: 14 to 23 ms a call.
- The Hub on Ethan's iPhone (6/12, Custom-Browser-Hub `ios/hub`): a third channel with a key of its own
  (`/phub/pair`, `/phub/poll`, `/phub/result`). hub_pair `device:'phone'` makes its link line (pasted in the app's
  Claude panel); `device:'phone'` on hub_status, hub_read, hub_run, hub_wait, hub_helpers or hub_activity sends that
  call down the phone's poll, with `device` taken off first. Its key opens nothing else: not the PC Hub's poll, the
  alert list or ticks, the phones list or the Hub Link card (those stay the PC Hub's). The one thing it adds (6/12,
  Ethan OK'd the deploy): its scripts' own alerts and their photos, POST `/phub/alerts` and `/phub/alerts/photo`, only
  ids the Hub names `s-<script>-<id>` (never the PC Hub's alerts or Claude's notes), source `phone hub`. hub_signin, hub_recordings, hub_inbox and
  hub_update are answered here as not on the phone yet. The app only polls while it's open on the phone.
  A `device` word that isn't 'phone' or 'pc' is refused, never sent to the PC Hub.
- The Hub app for SideStore (6/12, `relay/src/app.js`, Ethan: "no easier way?"): the relay holds the iPhone Hub's
  `Hub.ipa` and serves a SideStore source for it at `/app/<40 random characters>/source.json` (with `Hub.ipa` and
  `icon.png` beside it), so a new build shows on the phone as an Update he taps himself. A build goes up at
  `/app/upload` only with GitHub's own signed token (OIDC) for the Hub repo's `ios-hub.yml` workflow: signature
  against GitHub's published keys, not expired, the repo by name and number, the owner by number, a push or a run
  by hand on main or a `claude/` branch, GitHub's own machines, at the relay's https address only. The token's
  audience names the upload address, the version, the build number and the file's SHA-256, so it's good for that
  one file. No kept secret. Only a build with a higher version and build number is kept (the build by 50 at most),
  one upload at a time. It can't tell the reviewed workflow from an edited one: whoever can push a branch to the Hub
  repo can change what's sent. The hub_app tool says what's held and gives the source's address, for Ethan only, in
  chat: never put it in this public repo, a log, a notice or a page. No tool changes the address or clears what's
  held. Nothing in it reaches the
  Hub's channels, keys, alerts or tools. Never loosen what a build is taken on, and every change gets a test.
- Phone alerts (28/11, `relay/src/push.js`): web push from the relay straight to Ethan's phone (Apple's or Google's push
  service only, every message encrypted for the phone, RFC 8291; VAPID keys made by the relay and kept in its storage, never
  in this repo). phone_pair gives a one-time code (15 min, 5 tries); Ethan opens `<relay>/push` on the phone (iPhone: Add to
  Home Screen first), puts it in and taps Turn on. phone_notify {title, body, tag} sends (30 an hour, 5 phones, job
  numbers and what's needed only, never addresses, names or email text); phone_list shows and removes phones. The page lists
  the last notices (3 days) with the phone's own key and can send itself a test.
  Hub Link (28/11, Ethan): the page is now Hub Link, one running alert list (30 days) shared with the Hub. Alerts have
  ids, levels (major, minor, hub, info), a tick, a shrunk JPEG photo (400 KB, gone when ticked) and an AroFlo link.
  Major and hub push straight away in business hours (Mon to Fri 7am to 5:30pm Brisbane), minor waits for the 12pm and
  4pm roundups, anything held out of hours goes in one 7am summary (the Durable Object's alarm); quiet ones (a first
  fill-in) never push. The Hub (its key) adds, reads, ticks and fetches photos (`/hub/alerts...`), makes phone codes
  and lists or removes phones (`/hub/phone...`). The phone's Hub card (`/push/hub`) asks the Hub through its poll
  (`link_status`, `link_do`: stop, resume with the Hub PIN checked by the Hub, leave, leave-end); the relay never keeps
  the PIN. Tests: `node --test relay/test/*.test.mjs`.
  Turned on on Ethan's iPhone 28/11 (page v3). Lessons: the helper worker's scope must be `/push` (the page's own
  address; `/push/` never controls it, so setup hung), iPhones only ask for the permission inside the tap itself, and
  Claude keeps a copy of a connector's tool list, so new relay tools need EC TV disconnected and connected again in
  Claude's Settings, Connectors. The page shows each step with its own time limit.
- Work order (Ethan, 29/11), in the connector's instructions: the Hub first, then the TV, then Claude in Chrome (Ethan's
  personal PC first, his work laptop if that's not connected).
- Helper rule (Ethan, 29/11): the connector's instructions and the hub_run and hub_helpers descriptions tell every chat to
  check the Hub's helpers before a Hub job, and to save one after any job no helper could do in one run, then tell Ethan
  it waits for his OK in the Hub. Changing that wording means EC TV disconnected and connected again in Claude's
  settings for chats to see it.
- Pairing: tv_pair gives a line to send on the Todoist remote (`link <relay url> <code>`, 15 min, 5 tries). The TV swaps
  the code for its own key (Keystore). `link` says how the link's going, `link off` unpairs.
- The TV side only runs the phone page's own actions (`RemoteServer.local`, never logins or the PIN) and api jobs, so
  every block on those still applies. If the TV's not connected, the tools say so: use the Todoist remote.
- Tested 22/11 locally (wrangler dev, fake TV): OAuth, wrong password, bad redirect, PKCE, refresh, pairing, all tools,
  30 to 70 ms per call.
- Live 22/11 (builds 88 to 92). Fixes it took: this TV's Android 11 doesn't trust the root workers.dev uses, so the app
  trusts the Mozilla root list for workers.dev only (`res/xml/network_security_config.xml`, `res/raw/relay_roots.pem`;
  the WebView was fine, it has its own list). Pairing ran on the main thread (Remote's commands run there), so it
  goes on its own thread now.
- Screen off = slow pages: the TV in standby makes the Runner's page count as hidden, and its own timers crawl (an
  0.8 s wait took 21 s). Job code waits go through `ecApi.wake` (the app times them, build 92 on). Looks read
  textContent, not innerText (200 elements took 20 s). `tv_screen` draws the Runner's page itself
  (`RunnerActivity.pageJpeg`) so it works with the screen off; `{tv:true}`-less it falls back to the phone page picture.
- Timed 22/11 over the connector, screen off: a step on an open tab 1.25 s door to door; a fresh CNW page 22 s; a cold
  AroFlo search (TV in standby) 16 s; tv_status under a second. Updates can be sent with tv_filer update.
- Build release fix (22/11): `gh release create` sometimes leaves a draft the TV can't see (404 on update). The build
  now finds the release by its name and publishes it by id, checking it took.

## Movie finder (22/11, build 97 on)
Ethan asks a chat "find <movie>" and Claude uses `tv_movie` (relay) or `tv_job` with `movie.*` (Todoist remote too).
- `Movies.java`. Answered straight away on its own thread (not the Runner queue), so it works while he's on Live TV or
  another app. `Api.side` sends the answer the same way a job's goes.
- `movie.find {q, year, type}`: JustWatch's GraphQL (apis.justwatch.com, AU, no key) for the title, picks the best match
  (same title, year, type), and lists `where` (app, kind subscription/free/rent/buy, price, onTv, loggedIn) plus
  `notLoggedIn` (subscriptions it's on that he hasn't got) and `plan` (what open would do). `otherMatches` when unsure.
- `movie.open` does the same then opens: a subscription or free app he's logged into first, else the cheapest rent on an
  app he's logged into (his `rent` list first). It never opens a subscription he hasn't got, it just says so. `app` forces one.
  Wakes the TV if it's off. Tries JustWatch's Android TV deep link (asked for, dropped if JustWatch refuses it), then
  `netflix://title/<id>` for Netflix, then the offer's web link aimed at the app's package, then just opens the app.
  The answer's `how` says which took and `front` is the app now on top (package name only, like the phone page).
- Ethan's logged into every streaming app on the home screen (22/11). `movie.apps {set:[...], rent:[...]}`: his logged in apps and rent apps, kept in the app's own storage (`movies` prefs).
  Until `set` is sent every streaming app on the TV counts as logged in (the answer's `note` says so).
- Streaming app menus (`Stream.java`, Ethan 22/11: the apps always stopped on "Who's watching"): the accessibility helper
  reads the app's screen as text and presses things. After movie.open it watches 25 s for a profile picker, presses
  Ethan's profile (`movie.apps {profile}`, "Ethan" in every app; movie.open `profile` or tv_movie `watchAs` for someone else
  that time). If that profile isn't on the picker it stops and the answer says to ask Ethan who to watch as and sends the movie's link again (apps drop it once a
  profile's picked). `movie.look`, `movie.press {ref|text}`, `movie.key {back, home, enter, up, down, left, right}`,
  `movie.type {text}` (relay `tv_stream`). Only on streaming apps (KNOWN or his logged in list) with the TV on.
  Never pressed (`Stream.BLOCK`, whole words on the thing and its inside text): play, resume, watch, start, rent, buy,
  pay, subscribe, sign up, trial, upgrade, sign out, delete, remove, pin and friends. Hands off while playing (a seek bar
  on screen, or sound with under 4 labels): everything's refused, and a press that starts playback gets Back pressed.
  The helper
  turns on FLAG_INCLUDE_NOT_IMPORTANT_VIEWS at start (runtime, not the XML) so tiles show up.
  Not yet tested: whether Netflix's TV app shows its tiles to accessibility at all (some apps draw their own UI).
- The TV's streaming apps are in `Movies.KNOWN` (same packages as the home screen tiles); others match by app name.
- Verified 22/11 on build 97: JustWatch answers in under a second and does give ANDROID_TV links (intent:// ones), but
  Disney+ (`/play/<id>`) and Prime (`/watch?gti=...&time=0`) ones start the movie. Build 98 on turns those into title
  pages (`/browse/entity-<id>`, `/detail?gti=`) and drops any other play link. Apple TV's is a title page already.
  JustWatch's "Apple TV" subscription means Apple TV+, not just the app. Prime Video is on the TV but not in his list.
- Disney+ verified 22/11 on build 98 (The Martian): the rewritten TV link opened Disney+ on "Who's watching?", the
  picker reads fine (tiles say "Access Ethan's profile", each twice; Nat's is "pin protected"), pressing Ethan's landed
  straight on the title page with PLAY focused and nothing playing. Build 99 on matches the "Access X's profile" form,
  stops on a PIN profile, and a look marks blocked things "(won't press)".
- Phone page streaming panel (22/11, Ethan: "I can't see Disney so how would I key the code"). Build 100 had a text list
  of the app's screen; build 101 on shows the app itself instead ("just stream the Disney screen like the app"):
  `home_service.xml` has `canTakeScreenshot` and `HomeButtonService.shot` takes the whole screen (Android 11 API, at
  most one a second), only when `Stream.front` is a streaming app and never while `Stream.playing` (the page says
  "playing, no picture"; protected video is black in it anyway). Claude's tv_screen gets the same picture. A tap on the
  picture presses the smallest clickable or focusable thing under it (`Stream.tapAt`, phone only; the relay's tv_tap is
  refused there, Claude uses tv_stream with its blocks). Under the picture: Back, Home, arrows, OK, and a PIN or search
  box. `/api/stream` (GET look, POST do press|key|type), phone only (not in LINK_OK, refused via the relay). It runs
  `Stream.run(..., owner=true)`: Ethan's own, so no block list, works while playing, no back out. Typing digits with no
  text box on screen presses each digit's button (PIN pads), and the answer never echoes a PIN.
- Shell helper (22/11, build 102 on): real remote keys and the live picture. Why: another chat got stuck on YouTube's
  "Who's watching" (YouTube and Netflix draw their own screens, the accessibility helper's presses and focus moves do
  nothing there), Disney+ only opened its lower rows for a real Down, the accessibility screenshots flickered the TV
  (one a second, each one flips how the TV draws) and were slow.
  - `Adb.java`: a small ADB client. The app connects to the TV's own debugging service on 127.0.0.1:5555 (the one AirHQ
    uses) with its own key (`files/shell.key`). First time the TV shows "Allow USB debugging?" and Ethan ticks Always
    allow with the TV remote: that's his OK, nothing presses it for him. Tested here against a stand-in adbd (sign in,
    key layout, streams).
  - `ShellMain.java`: started over that link with `app_process` out of our own APK, so it runs as the shell user (how
    Shizuku and scrcpy do it). It injects real key events, taps and typed text (InputManager), and mirrors the screen
    into an ImageReader (SurfaceControl.createDisplay, not secure, so protected video stays black) as JPEGs, 960 wide,
    8 a second tops and only when the screen changes. It talks only to the app over a local socket the app opened
    (random token), stops mirroring 5 s after the last ask and exits when the socket closes.
  - `Shell.java`: the app's end. Fixed asks only (keys off a short list, tap, text, picture): no job, relay tool or phone
    button can run a command of its own. `ensure` starts it (one go a minute), `ready` waits a few seconds for it once
    it's been allowed, `idle` (every beat) closes it after 10 min unused (it's a whole process on a low RAM TV).
    `tv.shell` shows how it's going with its log, `{start:true}`, `{off:true|false}`, `{port:n}`.
  - With it up: the phone page's picture of a streaming app is live (`/api/shot?after=<seq>` waits for the next frame,
    204 when nothing moved, `X-Seq` on each), arrows, OK, Back and Home are real keys for Ethan and for Claude's
    tv_stream, a press the app ignores gets a real tap in its middle, a tap on the picture with nothing readable under
    it is a real tap, and text with no box to put it in is typed as keys. Without it everything works the old way.
  - Still never while a movie's playing: the app stops the mirror and throws its last frame away. Frames are only kept
    while a streaming app's menus are up and a phone or tv_screen is asking.
  - Claude's Enter on a screen the helper can't read (YouTube) can't be checked against the block list, the answer says
    `blind`. The playing back out still applies. tv_stream's description tells Claude to look at tv_screen first.
  - Verified 22/11 on build 102: Ethan ticked the box, the helper came up as uid 2000 (shell), read the display
    (1920x1080), mirrored at 960x540 and sent 148 frames to the phone page. (The helper prints two MediaTek lines as it
    starts, "Init wrapper sys mutex" and "open mma dev failed": harmless.)
  - Playing, take two (build 103 on). YouTube's home screen plays a sponsored ad with sound and its screen can't be
    read, so the old guess (sound on, under 4 labels) called it a movie: Claude was locked out and Ethan's picture went.
    Now the helper splits each frame into a 12 by 8 grid and says how much moved and how much is black (`S` stats).
    Nearly all of it moving for 5 frames running is a full screen video: the helper holds frames back itself (from the
    second fast frame, so one frame at most gets out) until it calms down. `Stream.playing`: a seek bar is playing, 4 or
    more labels isn't, no sound isn't, and otherwise `Shell.video()` decides (full screen video, or 85% black with
    sound, which is a protected movie in the mirror). A menu with an ad or trailer in part of it isn't playing.
    Known soft spots: a video that's mostly a still picture reads as a menu, and a protected movie with its controls up
    can too. tv.shell shows the live numbers (`screen`).
  - A blind OK from Claude waits 6 s before the playing check (a video takes a few seconds to start).
  - movie.open with `app` when JustWatch has nothing (Iron Lung, YouTube only): opens that app (YouTube with its
    search link for the title, untested whether the TV app follows it) for Claude to find it with tv_screen and tv_stream.
  - Another chat's session, 22/11 (builds 101 to 103), and what build 105 does about it:
    - YouTube can't be read at all (a look is 10 things with no label), so a look now says `blind` and Claude's press
      on a thing with no label is refused. tv_screen plus real keys is the way. Real keys worked in YouTube from 102 on
      (the 22:51 failures were build 101's focus moves).
    - The way through YouTube that worked: key up (top bar), right (search), enter, type the title plus " movie", left
      to the suggestions, down to the right one, enter, enter on the movie's card (it shows a price), which lands on the
      movie page with Buy or rent focused. Stop there. movie.open's answer gives this as `next`.
    - YouTube opens on whoever used it last (it went straight to someone else's account the second time) and a rental
      charges the active account. Nothing can read which, so the answer's `account` tells Claude to check tv_screen and
      tell Ethan. Its account picker takes arrows and enter.
    - movie.open with `app` opens that app whenever JustWatch hasn't got the title on it (not only when JustWatch has
      nothing at all).
    - The app in front was sometimes stale ("Disney+" on Stan, "YouTube" on our home screen): Stream reads the window
      that has the remote's focus (`Stream.root`, FLAG_RETRIEVE_INTERACTIVE_WINDOWS) and gives up when one of our own
      screens is up.
    - Stan's profile tiles don't take the accessibility press (Paramount+'s do): `pressNode` then focuses the tile and
      sends a real OK, or taps it. The auto profile pick uses it too.
    - Paramount+'s JustWatch links for a show go to an episode, which starts playing: `Movies.page` cuts them back to
      the show's page (.../shows/<slug>/). Stan's /programs/ link already lands on the show page.
    - JustWatch lists one app several times (Netflix, Netflix Kids, Netflix Standard with Ads): `where` is one line per
      TV app and kind now.
  - 23/11, build 106: YouTube's search link works (movie.open with app YouTube lands on the TV app's search results),
    but the words showed with plus signs (107 sends %20). The first result was a sponsored ad with a preview playing,
    and a key right was refused as "a movie's playing": the helper had just been restarted by the update, takes about
    5 s from cold (link up, then 3 s for app_process), and `Stream.playing` only waited 4 s before falling back to the
    old guess. 107 waits 12 s, gives the mirror 6 s, starts the helper as soon as movie.open launches an app, and the
    black test is 90% (YouTube's dark pages read about 40 to 60% black).
- 23/11, build after 107 (Bluey on iview for Eden): JustWatch's iview link was `iview://video/<id>`, an episode of
  "Bluey's Auslan Sign & Seek", and after the profile pick it started playing. Now: any TV link with /play, /watch,
  /video or /episode is dropped, iview never uses JustWatch's links and goes to `iview.abc.net.au/show/<title slug>`
  (untested whether the iview TV app follows it, else it's app only and Claude searches), and if the app is playing
  once opened the TV presses Back (`backedOut`). The profile pick looks every 0.5 s, sends the link again as soon as the
  picker's gone, and has one more go with a real OK or tap when the app ignores the first press (iview did: 8 s stuck
  on "Who's Watching?" while the answer said "picked Eden"). That call took 11.6 s on the TV; the call before it never
  reached the TV at all (nothing in tv.log), so a hang before the TV sees a movie call is the relay or the connector.
- 23/11 on build 108: the iview show link works (`how`: the movie's web link), landing on normal Bluey's page (Resume
  focused, nothing playing). But the profile pick still didn't take: the answer said "picked Eden" in 11 s and iview was
  still on "Who's Watching?". A tv_stream press on the same tile (ref "Eden, Jeremy Buttons...") worked first go. Likely
  the picker flickers off between the pick and the link going again, so afterOpen thinks it's past it, sends the link,
  and the link brings the picker back. To look at: after sending the link again, keep watching a few seconds and pick again.
- 23/11 (Paw Patrol on Stan for Eden, about 10 calls when it should be 1): the auto pick saw "Who's watching?" before
  Stan drew its tiles (names read only "Stan logo, Edit") and gave up on Eden straight away. Then a press on the name
  "eden" climbed to the whole row of profiles, which took the press and did nothing. Now the pick gives the names 5 s to
  turn up, and presses go to the tile itself (`Stream.target`: never a wrapper holding other names, else the pressable
  thing nearest the name), with focus walked there by real arrow keys (`focusByKeys`) when the app won't take an
  accessibility focus. Stan's profile names are lowercase ("eden"); matching ignores case. Claude: load tv_movie and
  tv_stream in one ToolSearch, and pass watchAs for kids shows (Eden).
- Not yet tested: Paramount+'s show page link, Netflix (links, picker, whether it can be read), a real PIN pad.
  Note each app here once seen.

## AroFlo session limit
AroFlo caps how many devices can be signed in as one user. When Ethan signs in elsewhere, the TV gets the User
Session Limit page. Pressing CONTINUE on the TV does NOT sign his PC or phone out (Ethan, 21/11), so the Filer presses
it itself any time (at most every 10 min), day or night, and api jobs press it too (jobs/aroflo.js).

## AroFlo sign in page (26/11)
AroFlo's sign in moved to its own site, login.aroflo.com (one page: Username, Password, Log in, Remember Login). Api
jobs only knew office.aroflo.com, so a signed out TV sat on that page until the job timed out ("timed out on
https://login.aroflo.com/") and only the Filer could sign it back in.
- `jobs/web.js` and `jobs/aroflo.js` count login.aroflo.com as signed out and ask `ecApi.login` once the password box
  shows (8 s wait, the page draws its boxes late). `afLogin()` already took any aroflo.com host.
- The Runner runs web job code on any page, so `web.open` on an AroFlo address signs the TV in on any build. For
  `aroflo.*` jobs the Runner only ran job code on office.aroflo.com; the build after 110 adds login.aroflo.com.
  Until that build's on the TV: if an aroflo job times out on the sign in page, send a `web.open` for AroFlo home
  first, then the job again. Never ask Ethan to open the Filer just to sign AroFlo in.
- Verified 26/11 on build 110 (branch aroflo-login): `web.open` on AroFlo home filled the saved login by itself in 21 s.
- The code step: after the login AroFlo showed Verify Your Account (6 boxes for the authenticator app code, a "Don't ask
  again for 30 days" tick, Verify), still on login.aroflo.com. Job code never fills or presses that page. A web job
  answers with a look at it; an aroflo job fails saying AroFlo wants the code. Keep the tab up (`keep` 15) and ask Ethan
  to put the code in the phone page's AroFlo code box.
- Typing on a Runner page (26/11, build 112 on). Ethan couldn't get the code in: the phone page's Type box and AroFlo
  code box only reached Filer pages (`/api/type` and `/api/code` asked FilerActivity only), so on a Runner page taps
  worked and typing did nothing. Now both fall through to the Runner: `RunnerActivity.webType` sends real keys to the
  box that has focus, and `enterAroFloCode` (phone page code box, `code <n>` on the Todoist remote, AirHQ) focuses the
  first code box, types the digits and presses Verify if the page hasn't moved on. AroFlo's own pages only.
  `/api/code` isn't on the relay's list and the relay can't tap, type or press keys on login.aroflo.com
  (`onAroFloSignIn`, same rule as Tradies Web): the code is always Ethan's. Not yet tested on the TV.
- Build 112 missed the page itself: `remote.html` hid the Type box and the AroFlo code box whenever the Filer was
  closed, so Ethan still had nowhere to type. Build 113 on shows them while the Runner's up as well (`o.runner`).
- Build 113 typed into the wrong box: `webType` called `requestFocus` on the Runner's WebView first, and outside touch
  mode (always, on a TV) that puts the page's focus on its first box and selects it. So a tap put the cursor in
  Password, then Type wrote over Username. Build 114 on doesn't call it; the keys go to the box the tap focused.
  Never call requestFocus on the Runner's WebView before typing.
- Verified 26/11 on build 114: Ethan typed the login into AroFlo's sign in page from the phone page (Filer closed) and
  got in, and an aroflo.task job straight after answered in 20 s. Not yet seen: the AroFlo code box on the Runner
  (`enterAroFloCode`), and an aroflo job signing in by itself on login.aroflo.com.
- 26/11 lesson: AroFlo's code page also sits under /Login/ on the sign in site (`/ims/Login/sso/authorize.cfm`). web.js
  asked for the saved login there, nothing happened and the second go in 30 min was gone. On that site only a real
  password box counts now, and a web job that can't sign in answers with a look at the page, not a fail.

## Open items
- Deep dive on PDF grabs missing on the first go (follow up "Deep dive: why the TV filer misses PDFs"). Best long
  term fix: download attachments straight from Outlook with the kept sign-in instead of the preview.
- Watch for false wakes (2:53 am on 19/11 had nothing to file). Suspect: conversation times moving when someone
  replies in a builder thread.
- Inbox pulls on the TV (20/11): Outlook only loaded the newest 24 emails until the page ran full screen at true PC
  width and the pull waited longer for older mail (Inbox Pull 1.9.3: 3 goes of 10 sec). Wed 18/11 then matched the PC
  pull exactly (22 inbox, 9 sent). A couple of emails per day still say "pane check failed" but read fine.
- The Filer still runs at 800x500 to Outlook (folder list folded). Same density fix might help the PDF misses; not
  done without asking Ethan.
- Never tested: a real power cut (does the listener, helper and mail check come back after the TV boots to standby).
- Phone remote page is new (build 34 on): first real use 20/11. Pictures never change what the TV shows, only /api/view does (picking Outlook, AroFlo or Filer screen).
