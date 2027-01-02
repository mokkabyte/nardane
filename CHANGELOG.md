# Changelog

What changes for the people using the app is also shown in the app, under *What's new*. Versions follow `major.minor.patch`: a new major
version may need manual steps, which are then described here.

## 1.2.0 – 2027-01-02

- **AI access.** If you like, an AI program that supports MCP can look things up in the family tree, send suggestions or make changes, preferably with a local model on your own computer. It is off until you set `FT_MCP` and create a key. Every key has its own rights, sleeps until you switch it on for 24 hours or 7 days, and sees only the number of living people unless you decide otherwise. It cannot delete anything or mark anyone as deceased. See [AI access](docs/AI-ACCESS.md).
- New view *Changes → Access* for administrators: sign-ins, failed attempts, downloads and every request by an AI, kept for 90 days.
- The app asks administrators for their password again before important steps, such as exporting data, downloading a backup, importing, or changing users and roles.
- Administrators get an email when an administrator signs in on a new device, when an administrator is added or their address changes, and when an AI key is switched on.
- A note under *Users & profiles* if an administrator signs in with the same mailbox the app sends from. Anyone who can read that mailbox could otherwise sign in as that administrator.
- Older password links that contain the secret in the address itself no longer work. Request a new link if necessary.

## 1.1.0 – 2027-01-01

- New option in a profile: *Show a note about hidden people*. Next to one person you choose, for example the husband of the relative whose side of the family you share, the app then shows how many more people there are, such as “(+ 385 more people)”. Only the number, never names, and only from five people upwards. The option is off by default; [Permissions](docs/PERMISSIONS.md) explains how the number is counted and what it can give away.

## 1.0.1 – 2027-01-01

- If the app can no longer send emails, for example because the mailbox password has changed, administrators see a note on the home page with advice on what to do. To notice this, the app signs in to your mail server shortly after it starts and once a day, without sending anything.
- New button *Test email to me* under *Import & settings → Notifications*.
- While emails cannot be sent, the sign-in page no longer offers links by email and tells people to ask the administrator instead.
- Newly created offline files open in the language of the browser: German, English or Turkish.
- Restoring a backup twice within the same second no longer fails.

## 1.0.0 – 2026-12-31

First public version.
