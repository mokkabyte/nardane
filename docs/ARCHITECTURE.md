# Architecture

One Node process without dependencies serves the API and the interface. The data are in one SQLite file, photos are files next to it.

```
Browser ── https ── reverse proxy ── http ── server.mjs (port 5195)
                                             └─ data folder (/data in the image)
                                                familytree.db · media/ · backups/
```

| Part | Purpose |
|---|---|
| `server.mjs` | HTTP, sign-in, first setup, API, media, import and export, schedules |
| `lib/db.mjs` | Schema, additive migration, change log, undo |
| `lib/scope.mjs` | Access: who sees and changes what. Pure functions without database access, see [PERMISSIONS.md](PERMISSIONS.md) |
| `lib/auth.mjs`, `lib/mail.mjs` | Sessions, passwords, links; SMTP |
| `lib/backup.mjs` | Backup, check, rotation, restore; also a command-line tool |
| `lib/reset-link.mjs` | Command-line tool: link for a new password without email |
| `lib/gedcom.mjs` | GEDCOM in both directions |
| `lib/suggestions.mjs`, `lib/digest.mjs` | Suggestions from relatives; family letter and summary for administrators |
| `lib/ki.mjs` | AI access: keys, `/mcp` (MCP over Streamable HTTP), five tools, daily amounts. The permissions are in `lib/scope.mjs` |
| `lib/calendar.mjs` | Calendar file (.ics) with birthdays of living people and wedding anniversaries, as a download only |
| `lib/offline.mjs`, `public/js/offline/` | The encrypted offline file, see [OFFLINE-FILE.md](OFFLINE-FILE.md) |
| `lib/demo.mjs` | The invented family for `FT_DEMO=1` |
| `lib/i18n.mjs`, `public/js/i18n.js`, `public/js/i18n/` | Languages, shared by server and browser. The German text is the key |
| `public/js/marke.js` | Name, slogan, default language and address of the source code: the only place, for server and browser |
| `public/js/changelog.js` | Version and entries for *What's new* |
| `public/js/app.js` | Frame, routes, search. `public/js/views/*`: one file per view |
| `public/js/store.js` | Data in the browser, safe queue for saving |
| `public/js/conflict.js` | Two people changed the same entry: show both versions, let the person decide |
| `public/js/inspector.js` | Side panel for editing |
| `public/js/treelayout.js` | Layout of the tree, also for charts |
| `public/js/living.js` | Who counts as living: one rule for server and reports, "yes" if in doubt |
| `tools/i18n-check.mjs` | Finds missing translations and forgotten German texts |
| `tools/demo-file.mjs` | Makes the demo file attached to each release: the invented family as one offline file |

The names of functions, files and comments are partly German. The most important ones: *Marke* = brand, *Vorgang* = operation, *Sicherung* = backup,
*Vorschlag* = suggestion, *Kopf* = head, *Daten* = data.

## How it works

**First start.** While there is no user, `bootstrapAdmin()` creates the administrator from `FT_ADMIN_EMAIL` and `FT_ADMIN_PASSWORD`, fills the demo
(`FT_DEMO=1`, only into an empty folder), or prints a setup code to the log. `POST /api/setup` works only with this code, also from the
same computer, and slows down guessing. The demo carries a mark in the header of the database file (`db.markDemo()`). As long as the demo
administrator exists too, the sign-in page shows the accounts, and no email is sent.

**Slowing down password guessing.** Failed attempts count per address (IPv6: per /64 network), per account and address, and per account in total. Anyone who
knows the email address can trigger the last one, so it does not apply to devices on which the account has signed in before. They carry the cookie
`ft_device`: a random value with a seal per account (HMAC keyed with the password hash, nothing is stored). It signs nobody in and has a limit of its
own. Every other device uses the link by email in the meantime. Such links expire when one of them is used or the password changes, not when somebody
requests another.

**Does email work?** `lib/mail.mjs` remembers the result of every email sent. In addition, the server signs in to the mail server without sending anything, five
seconds after the start and once a day (`planMailCheck()`). A rejected sign-in or wrong settings count as a failure at once, a network error only if the check a quarter
of an hour later fails too, a rejected recipient never. After a rejected sign-in there is at most one attempt per hour (apart from the test email and a restart), because providers lock
mailboxes otherwise. Only administrators see the note (`GET /api/mail`); `/api/health` stays the same. While nothing can be sent, the sign-in page offers no links by email.

**Limits for members.** Storage for uploads, text per request, growth of the change history per day, and the number of tasks and suggestions. They are far
above normal use and keep a single account from filling the disk. Administrators and imports are exempt.

**Reading and writing.** `GET /api/tree` returns the data filtered for the account, with a version tag (`304` if nothing has changed). From then on the
browser works locally. Changes go back one by one (`PUT`) or as an indivisible bundle (`POST /api/batch`). Everything with the same `batch_id` is
one step for *undo*.

**Editing at the same time.** Each change carries the value it is based on. If somebody else has changed the entry in the meantime, both
versions are shown. Nothing is overwritten silently.

**Lost answers.** Every creation carries a random operation number (`X-FT-Vorgang`). If only the answer gets lost, the browser repeats the same
content with the same number, and the server does not carry it out twice. It remembers up to 50 operations per user for 15 minutes, in memory, IDs
only. Changed content is always a new operation.

**Suggestions.** A suggestion that has arrived is never changed again. Every draft has an identifier (`client_key`): only exactly the same submission
returns the existing suggestion, everything else becomes a new one. Better two similar suggestions than one that disappears. If people are merged later,
`suggestion_moved` notes where they went, and reading resolves it.

**Photos with suggestions** are scaled down in the browser, which also removes the place where they were taken. Accepting creates a media entry with the
same file. Never submitted photos are removed after 24 hours, those not accepted 30 days after the suggestion was closed.

**Files per version.** On start, the server rewrites all addresses `/js/…` in `index.html` to `/v<version>/js/…`. A page that was open during an
update therefore never mixes old and new modules. If it asks for an old view, it reloads once.

**Backups** are made with `VACUUM INTO`, packed with the photos, then unpacked and checked (`integrity_check`, number of people and files). An
unchanged tree is skipped, with at least one backup per calendar week. The app shows the time in `backups/.offsite` as "last external copy"; your own
copy script writes it.

**AI access** (`FT_MCP`, `lib/ki.mjs`): `POST /mcp` speaks the MCP revision 2026-07-28 and the earlier ones with `initialize`, without keeping anything between two requests. Order of the checks: no browser
(`Origin`), the way in (HTTPS through the registered proxy, the same computer, or a private network with `FT_MCP=http`; always `viaHttps()`, never `isHttps()`), key, sender address, switched on, requests per minute;
the key is checked again once the body has arrived. Only the checksum of a key is stored, and backups do not contain it, so no key survives a restore. A change runs through `mutate()` twice: first as a preview that is rolled back and returns a one-time code for exactly
this content, then for real. Administrators manage keys under *AI access* (`views/ki.js`). Setting it up: [AI-ACCESS.md](AI-ACCESS.md). Without `FT_MCP`, `/mcp`, `/.well-known/oauth-*` and `/api/ki` answer 404.

**Access log, password again, emails:** `accesses` keeps sign-ins, failed attempts, exports, downloaded backups and every AI request for 90 days, without names and search texts (`GET /api/access`, administrators only).
Before anything that gives somebody access or more rights, locks or deletes an account, replaces the tree or hands everything out at once, `needPassword()` asks for the password again (403 with `confirm: true`, then `POST /api/auth/confirm`); it counts for 10 minutes in this session. In the browser, `St.api()` opens the one dialog for it and then repeats the request; download links carry `data-confirm`. Administrators get an email at once on
exactly three occasions (`adminMail()`): an administrator signs in on a new device, an administrator is added or their address changes, an AI key is switched on.

## Easy to get wrong

- **Leaving a view.** `#view` stays the same element. Anything asynchronous (map, `fetch`, timer) has to check after each `await` whether the view is still
  open, and clean up in the function that `render()` returns
- **Translation key = German text.** Whoever changes a German sentence has to change the key in `en/` and `tr/` too
- **Patterns on foreign text.** The server has one thread. A regular expression that takes seconds on a malicious text stops everybody. Evaluate dates only
  with `parseDate()` or `fromGedcom()`, and add new ways for foreign text to `wege()` in `test/sicherheit.test.mjs`, which runs them against a time limit
- **Text fields save through `St.saveField`** with `base: { field: input.defaultValue }`, otherwise the protection against overwriting does not work
- **Create only with `St.create()`, `St.batch()` or `St.anlegen()`,** not with `St.api('POST', …)`, and without timestamps or random values in the data. Only
  then can the server recognise a repeated request
- **Files in `media/` do not belong to media entries alone.** Open suggestions refer to them as well (`suggestion_files`)
- **`index.html` is read once at start.** Restart the server after changing it. The address of the map library is in `views/places.js` *and* in the
  Content Security Policy (`PAGE_CSP` in `server.mjs`). The addresses of map images and search come from the settings (`MAP` in `server.mjs`) and reach
  the browser with `/api/me`
- **Pictures that cannot be loaded** are replaced in one place (`error` listener in `ui.js`): people by their initials, everything else by a grey symbol.
  Show people with `avatar()`, not with an `<img>` of your own
- **The offline file runs the same program without a server.** Hide new buttons there with `St.offline()`, and show photos only through `St.mediaUrl()`
- **Labels on phones:** measure instead of guessing. `test/helfer/abgeschnitten.mjs` finds everything that is cut off at 360 or 390 px
