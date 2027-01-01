# Offline file ("View without internet")

The family tree as **one** HTML file for Windows, macOS and Linux: double-click, password, and the familiar app opens read-only. It is created under
*Import & settings → View without internet* and needs the right to export.

## How it is made

1. The browser fetches `GET /api/export/json?private=0`, filtered like every export (the server leaves out private people, only administrators can
   include them), and the photos. It scales the photos down to at most 1600 px and adds a small preview of each
2. The browser packs (gzip) and encrypts: key from the password with PBKDF2-SHA-256, 600,000 rounds and a random salt, then AES-256-GCM
3. `POST /api/offline` returns the shell, that is the program, styles and icons without any personal data (`lib/offline.mjs`), and records
   the creation in the change log. The browser puts both together and offers the file for download

The password never leaves the browser. Not included: name and email of accounts, who entered what, to-dos, documents and videos. "This is me" of
the person who created the file stays, so relationships are described from their point of view.

## What is in the file

| Part | Content |
|---|---|
| CSP in the head | `default-src 'none'`, `connect-src 'none'`: the browser itself prevents any connection |
| importmap | all modules as `data:` addresses named `ft/…`, because relative addresses do not exist there |
| `#ft-kopf` | salt, IV, rounds, language (used if the browser asks for none of the three) and date. Nothing else is readable without the password |
| preamble | replaces `localStorage` and `sessionStorage` with something that forgets, and checks the browser |
| `offline/start.js` | password page; decrypts in memory and starts `app.js` |
| `.ft-daten` | the encrypted data and photos, at the end, so that even a truncated copy can say that something is missing |

In the program there is one place for all this: `St.offline()` in `store.js`, which is `null` in the normal app. Views that need the server are listed
in `OHNE_ANSICHTEN` (`lib/offline.mjs`).

## Requirements and limits

- **Creating** the file works only over HTTPS, or on the server itself under `localhost`: browsers offer encryption only on secure pages. Opening the
  finished file needs neither
- Chrome and Edge from 111, Firefox from 113, Safari from 16.4. Older browsers show a message instead of the password page
- Tested in Chromium and Firefox. **Safari is not tested**; please try it once before you rely on it
- Made for computers. File previews on phones do not run scripts and only show a note
- Whoever has the file can try passwords without limit. That is why at least 10 characters are required
- Rights that are withdrawn later have no effect on files that already exist
- Creating it takes a few seconds, with many photos longer: the browser scales down and encrypts every single one

Tests: `node --test test/offline.test.mjs`, in Firefox as well with `FT_FIREFOX=<path to firefox>`.
