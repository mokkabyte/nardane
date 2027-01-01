# Contributing

Thank you for helping. Bug reports, translations, documentation and code are all welcome, in English or German.

**Never post real family data.** Issues, pull requests, tests and screenshots are public. Use the demo (`npm run demo`) or invented names.

## Before you start

For anything larger than a small fix, please open an issue first and describe what you want to do for whom. That saves you work if
something similar is under way or does not fit. Nardane is meant for families, not for professional genealogists: it should stay easy to use
for a grandparent on a phone.

## Set up

You need Node 22.13 or newer. There is nothing to install.

```sh
npm run demo        # http://localhost:5195 with an invented family; the accounts are on the sign-in page
npm test
```

After changes to `server.mjs`, `lib/` or `public/index.html`, restart the server. For everything else under `public/`, reloading the page is
enough.

### Browser tests

About two thirds of the tests drive a real browser. Without one they are skipped, and the output says so. To run them:

```sh
npm install --no-save playwright-core
npx playwright-core install --with-deps chromium
npm test            # several minutes
```

`--with-deps` installs the system libraries the browser needs (Linux, asks for your password). Without them the browser does not start, and the
browser tests fail instead of being skipped.

If you have both elsewhere, `FT_PLAYWRIGHT=<folder of playwright-core>` and `PLAYWRIGHT_BROWSERS_PATH` point to them. One test also uses
Firefox when `FT_FIREFOX` contains the path to it.

## Rules for code

- No dependencies and no build step. What Node and the browser offer has to do
- **The server alone decides about access** (`lib/scope.mjs`). Any new output of personal data has to use the filtered data
  ([docs/PERMISSIONS.md](docs/PERMISSIONS.md))
- Escape everything people have typed with `esc()` before it goes into HTML. Inline event handlers do not work (Content Security Policy)
- Change existing databases only by adding (`TreeDB.migrate()`), and write inside `db.tx()`, otherwise *undo* breaks
- No requests to other services, apart from the map
- A bug fix comes with a test that fails without it

The comments in the code and the names of the tests are German, like the source texts of the interface. You may write yours in English.

## Texts and translations

The German text is the key: `t('Speichern')`. The translations are in `public/js/i18n/en/` and `public/js/i18n/tr/`.

- If you do not speak German, write the English text and mark it in the pull request; somebody will help with the rest
- `node tools/i18n-check.mjs` lists what is missing and must report 0/0
- For a further language, copy the folder `en/`, translate it, and add the language to `LANGS` in `public/js/i18n.js` and to `DICTS` in
  `lib/i18n.mjs`. From then on, `i18n-check` checks it as well. Some texts outside the dictionaries (page while loading, offline file, relationship names) need it too; search for `tr:`

## Pull requests

One topic per pull request, with a short description of what changes for the people using the app. Please send only your own work, or work
whose licence allows it, and say where it comes from. Your contribution is published under the licence of the project
(AGPL-3.0-or-later); you keep your copyright.

How we treat each other: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Security problems: [SECURITY.md](SECURITY.md).

## Releases (for maintainers)

1. Raise the version in `package.json` and `public/js/changelog.js`, with an entry in German, English and Turkish, and in `CHANGELOG.md`.
   Its section also becomes the text of the release on GitHub
2. Push the tag `v1.2.3`. GitHub then tests, builds the image for amd64 and arm64, starts it once, publishes it as `1.2.3`, `1.2`, `1` and
   `latest`, and creates the release with the demo file
