<p align="center"><img src="docs/logo.svg" width="112" alt=""></p>
<h1 align="center">Nardane: a self-hosted family tree for the whole family</h1>
<p align="center"><em>One becomes a thousand.</em></p>
<p align="center">English · <a href="README.de.md">Deutsch</a> · <a href="README.tr.md">Türkçe</a></p>

Nardane is a free, open-source family tree and genealogy program for the whole family to use together. Everybody works on one shared tree, on
phones and computers, and each person sees only the part shared with them. Your wife's uncle, for example, sees her side of the family, you and
your children, but not your parents or siblings. Anyone without editing rights can suggest corrections and send in photos.

Nardane runs on your own server and is fully available in English, German and Turkish.

*Nardane* is an old Turkish word for a pomegranate seed: one becomes a thousand, just like a family.

| | |
|---|---|
| ![Home page with birthdays and the closest family](docs/screenshots/en/home.webp) | ![Interactive family tree](docs/screenshots/en/tree.webp) |
| ![Fan chart with five generations of ancestors](docs/screenshots/en/fan.webp) | <img src="docs/screenshots/en/phone.webp" width="32%" alt="Home page on a phone"> <img src="docs/screenshots/en/phone-family.webp" width="32%" alt="Family view on a phone, dark theme"> |

<sub>All names, dates and pictures are invented; you get the same family in the [demo](#try-the-demo).</sub>

**Look around without installing:** download [nardane-demo.html](https://github.com/mokkabyte/nardane/releases/latest/download/nardane-demo.html) and open it in
a browser on a computer. Password: `pomegranate-demo`. It shows the invented family, to look at only.

## Why Nardane exists – a few personal words

For more than ten years I have been recording my family's history digitally. In that time I have tried numerous family tree programs, open source as well as paid ones. Some of them I even used for several years. Each had its strengths, but in the long run none of them met all of my personal expectations.

That was ultimately why I started Nardane. I studied computer science but never worked as a software developer. Programming has always been a passion of mine, and I kept starting new projects, but sadly I never managed to see them through. Thanks to what artificial intelligence makes possible today, and with the support of Claude Code, I was able to build a project of my own that I had been wishing for for years.

By now I use Nardane for my own family. Others are already actively using the app as well. Whatever does not fit in everyday life yet is developed further and improved.

With Nardane I would especially like to reach people who have had a similar experience over the past years, but also those who simply want to use a finished solution without having to invest their own time in development.

From the very beginning it was important to me that Nardane can be run entirely on your own hardware and that sensitive family data stays under your own control.

If you would like to adapt Nardane to your needs, or develop it further with your own tools and AI agents, you are warmly invited to do so within the terms of the open source licence. Nobody has to ask my permission or let me know personally.

I am of course open to constructive feedback, discussions, suggestions for improvement and support.

My wish is to create something for the community with Nardane, and to bring some joy to people who may have been looking for the right solution for as long as I have.

**If Nardane helps even a few of these people, the work has already been worth it for me.**

## Built with AI

Nardane is vibe-coded: the ideas and decisions come from a human, the code was written by Claude, Anthropic's AI. Automated tests run on
every change, but that is no guarantee. If that bothers you, this is probably not the app for you, and that's perfectly fine 😉 Everyone else
is welcome, critical eyes on the code included.

## What it does

- **Family tree** with an interactive tree, a family view, a list of people, events, places on a map, photos, sources and to-dos
- **Relatives take part:** roles decide what somebody may do, profiles decide which part of the tree they see. Living people can be hidden.
  If you like, one person shows how many more people a relative cannot see: "(+ 385 more people)", without any names.
  Those who may not edit send corrections and photos as suggestions
- **Mistakes can be undone.** The change log shows who changed what and when, and an administrator can take changes back. The app makes a
  backup before every import, because an import can only be taken back by restoring it
- **Charts and reports:** ancestors, descendants, hourglass, fan, timeline; person report, family group sheet, life story in full sentences,
  lists of ancestors and descendants; to print or save as SVG, PNG or HTML
- **Tools:** how two people are related, consistency check, duplicates, statistics, birthdays for your calendar
- **One encrypted file** with the tree for a relative without internet, see [Offline file](#offline-file)
- **AI access, if you want it:** an AI program of your choice looks things up, sends suggestions or makes changes that you can undo. Off by default, never
  deletes, best used with a model on your own computer, see [AI access](docs/AI-ACCESS.md)
- **GEDCOM** import and export, so your data can come in and leave again
- **German, English, Turkish;** light and dark; for phone, tablet and computer
- **Small:** one Node process, one SQLite file, no other dependencies, nothing to build. No adverts, no tracking, no cloud

## Quick start

You need a computer that stays on and has [Docker](https://docs.docker.com/get-docker/). The image is built for amd64 and arm64.

```sh
docker run -d --name nardane --restart unless-stopped --stop-timeout 60 \
  -p 5195:5195 -v nardane:/data ghcr.io/mokkabyte/nardane:latest
```

Then open `http://<address of the computer>:5195`, on the same computer <http://localhost:5195>.

**The first administrator.** While there is no account yet, the page asks for a setup code. You find it in the log:

```sh
docker logs nardane
```

There is no default password: only somebody who can read the log of your server can take over a new installation. The code changes on
every start and stops working once the first account exists.

After that: name your tree under *Import & settings*, add the first person or import a GEDCOM file, and invite your family under
*Users & profiles*. Without email you get the invitation as a link to pass on. The link contains the address in your own address bar, so before you
invite anyone, open the app under the address your family will use, not as `localhost`. Or set `APP_URL`, see [HTTPS](#https).

### With Docker Compose

Save [`docker-compose.yml`](docker-compose.yml) into an empty folder, add your settings as `.env` if you need any
([`.env.example`](.env.example) is the template), then:

```sh
docker compose up -d
docker compose logs     # shows the setup code
```

Both ways use the same data volume (`nardane`), so you can switch from one to the other.

### Try the demo

```sh
docker run --rm --name nardane-demo -p 5196:5195 -e FT_DEMO=1 ghcr.io/mokkabyte/nardane:latest
```

An invented family from many countries, at <http://localhost:5196>. The sign-in page shows the accounts. The demo sends no email, and
its data are gone as soon as you stop it. Do not put it on the internet: anyone can sign in as administrator.

### Without Docker

You need Node 22.13 or newer. There is nothing to install or build.

```sh
git clone https://github.com/mokkabyte/nardane.git && cd nardane
npm start               # http://localhost:5195, data in ./data
```

The setup code appears in the terminal. The app then listens on this computer only. `HOST=0.0.0.0` opens it to your network.
`npm run demo` starts the demo instead, with its own data in `./.tmp/demo`.

To update, stop the app (Ctrl+C), then `git pull` and `npm start`. The commands under [Backup](#backup-restore-update-move) are written for Docker; here,
the backups are in `./data/backups`, and you restore one while the app is stopped with

```sh
node lib/backup.mjs restore data/backups/<archive>.tar.gz
```

## HTTPS

Passwords and family data belong behind HTTPS as soon as anyone uses the app from outside your home network. Nardane speaks plain HTTP
and expects a reverse proxy in front of it that holds the certificate. Tell the app two things:

| Setting | Meaning |
|---|---|
| `APP_URL=https://tree.example.org` | The address your family uses. It goes into all links the app hands out, and the session cookie then travels over HTTPS only |
| `FT_TRUST_PROXY=…` | Address or network from which the proxy reaches the app. The app needs it to tell visitors apart, so that somebody guessing passwords can be slowed down. **Without this setting it takes all visitors for one, and a stranger can lock everybody out with a few wrong passwords.** With Docker, and the proxy on the same machine or in a Docker network: `172.16.0.0/12`. Without Docker, and the proxy on the same machine: `1` |

If the proxy runs on the same machine, publish the port for that machine only: `-p 127.0.0.1:5195:5195`, or
`PUBLISH=127.0.0.1:5195` with Compose. Otherwise the unencrypted port stays reachable from your network.

Caddy fetches the certificate itself:

```
tree.example.org {
    reverse_proxy 127.0.0.1:5195
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name tree.example.org;
    # ssl_certificate …; ssl_certificate_key …;
    client_max_body_size 200m;            # photos and videos
    location / {
        proxy_pass http://127.0.0.1:5195;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

The app needs an address of its own (`tree.example.org`), a sub-path such as `example.org/tree` does not work.

## Email (optional)

Set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` and `APP_URL`. The app then sends invitations, sign-in links and links for a new
password, notes to administrators (new suggestions, failed backups, an administrator signing in on a new device) and, if you switch it on, a
monthly family letter. Without email everything else works; the app shows administrators the links to pass on.

Use a mailbox that no administrator signs in with. Its password is stored on the server, and anybody who knows it could have a sign-in link sent there.

Port 465 uses TLS from the start, 587 uses STARTTLS. The app never sends a password over an unencrypted connection.

If sending stops working, for example because the mailbox password has changed, administrators see a note on the home page. To check, use *Import & settings →
Notifications → Test email to me*.

**Forgotten the only administrator password, and no email?** Anyone who can run commands on the server can create a link:

```sh
docker exec nardane node lib/reset-link.mjs you@example.org
```

Without `APP_URL`, replace `localhost` in this link with the address of your server.

## Backup, restore, update, move

**Backup.** Every night at 03:15, if anything has changed, the app writes the database and all photos into one archive under `/data/backups`, opens it
again and checks it. It keeps 14 daily and 8 weekly backups. *Import & settings → Backups* shows them, and lets administrators download one or make
one now.

These backups are on the same disk as your data. **Copy them to another device regularly**, for example with a daily job on the server:

```sh
#!/bin/sh
# Copies the backups to another disk and notes the time, so that the app can warn when the copy gets too old
# Daily at 04:30, crontab line: 30 4 * * * /usr/local/bin/nardane-copy.sh >>/var/log/nardane-offsite.log 2>&1
set -e
mkdir -p /mnt/other-disk/nardane
docker cp nardane:/data/backups/. /mnt/other-disk/nardane/
docker exec nardane sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > /data/backups/.offsite'
```

**Restore.** Only on the server and only while the app is stopped. The current state is moved aside
(`/data/.before-restore-…`), not deleted.

```sh
docker exec nardane ls /data/backups
docker stop nardane
docker run --rm --network none --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  node lib/backup.mjs restore /data/backups/<archive>.tar.gz
docker start nardane
```

**Update.** The database is brought up to date on start, only by additions. Make a backup first (*Back up now*), because going back to
an older version is not guaranteed to work. The app shows what is new under *What's new*, and so does the [CHANGELOG](CHANGELOG.md).

```sh
docker pull ghcr.io/mokkabyte/nardane:latest
docker stop nardane && docker rm nardane
# then the same "docker run" command as the first time; your data are in the volume
```

With Compose: `docker compose pull && docker compose up -d`.

**Move to another server.** Start Nardane on the new server once as described above, stop it, copy the archive into its volume and
restore it:

```sh
docker stop nardane
docker run --rm -i --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  sh -c 'mkdir -p /data/backups && cat > /data/backups/move.tar.gz' < <archive>.tar.gz
docker run --rm --network none --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  node lib/backup.mjs restore /data/backups/move.tar.gz
docker start nardane
```

**Your own folder instead of a volume.** The app runs as an ordinary user (1000:1000), not as root. A folder you mount must belong to it:
`mkdir data && sudo chown 1000:1000 data`, then `-v "$PWD/data:/data"`.

## Importing a GEDCOM file

GEDCOM (`.ged`) is the format in which family tree programs exchange data. *Import & settings → Import GEDCOM*:

- **Add** puts the people of the file next to the existing ones. Before importing, the app says how many of them it probably knows already
- **Replace (start afresh)** removes what is there and takes only the file

Both make a backup first. Version 5.5.1 is supported, including older files in ANSEL, ANSI or Macintosh encoding.

**Photos.** A GEDCOM file contains no photos, only their paths. Open it in a text editor and look for the lines with `FILE`:

- **Relative paths** such as `pics/grandma.jpg` or `..\pics\grandma.jpg`: the app looks for both as `pics/grandma.jpg` in its media folder. Copy the
  folder `pics` there, with upper and lower case exactly as in the file, and the photos appear:
  ```sh
  tar -C <folder that contains pics> -cf - pics | docker exec -i nardane tar -xf - -C /data/media
  ```
- **Paths of another computer** such as `C:\Photos\grandma.jpg` cannot be found. Add these photos in the app

Until then, people show their initials and other pictures a grey symbol. *Consistency check* shows what else does not add up.

## Settings

All settings are optional environment variables: `-e NAME=value` with `docker run`, or in the file `.env` with Compose.
Changed values only take effect in a new container, `docker restart` is not enough: with Compose `docker compose up -d`, otherwise
`docker stop nardane && docker rm nardane`, then `docker run` with the new values.

| Variable | Default | Meaning |
|---|---|---|
| `APP_URL` | – | Address your family uses, e.g. `https://tree.example.org`. Needed for links in emails; without it, invitations contain the address you have opened yourself |
| `TZ` | `UTC` | Time zone for the nightly backup and the family letter, e.g. `Europe/Vienna` |
| `FT_TRUST_PROXY` | – | Address(es) or network(s) of the reverse proxy, separated by commas. `1` = a proxy on the same computer; only without Docker |
| `FT_SECURE_COOKIE` | automatic | `1` = send the session cookie over HTTPS only, even without an `https` `APP_URL` |
| `FT_ALLOWED_HOSTS` | – | Without `APP_URL`: host names for which "Forgotten password" may send links |
| `FT_ADMIN_EMAIL`, `FT_ADMIN_PASSWORD`, `FT_ADMIN_NAME` | – | Creates the first administrator without the setup code. Only used while there is no user |
| `FT_TILE_URL` | OpenStreetMap | Map images, e.g. `https://tiles.example.org/{z}/{x}/{y}.png`. `0` = no map |
| `FT_TILE_ATTRIBUTION` | OpenStreetMap contributors | Credit on the map that the map service asks for; links as HTML (`<a href="https://…">…</a>`) |
| `FT_GEOCODER_URL` | OpenStreetMap | Address of the search for *Find coordinates*, compatible with Nominatim, e.g. `https://geo.example.org/search`. `0` = no search |
| `FT_DEMO` | – | `1` = fill an empty data folder with an invented family |
| `FT_MEMBER_UPLOAD_MB` | `50` | Largest file a relative may upload (administrators: 200 MB) |
| `FT_MEMBER_QUOTA_MB` | `2048` | Upload space per relative |
| `FT_BACKUPS` | on | `0` = no nightly backup and no backup alerts |
| `FT_MIN_FREE_MB` | `500` | Below this much free space, administrators get an email |
| `FT_DIGEST` | on | `0` = never send the family letter or the daily summary. When on, the app's own settings decide |
| `FT_MCP` | off | AI access over MCP at `/mcp`. `1` = only over HTTPS through the reverse proxy in `FT_TRUST_PROXY` or, without Docker, from the same computer. `http` = also unencrypted from your own network; any device there can then read along. Every key is created and switched on by an administrator in the app, see [AI access](docs/AI-ACCESS.md) |
| `SMTP_HOST` | – | Mail server. Empty = no email |
| `SMTP_PORT` | `465` | `465` = TLS, `587` = STARTTLS |
| `SMTP_SECURE` | by port | `ssl`, `starttls`, or `none` (without a password only) |
| `SMTP_USER`, `SMTP_PASS` | – | Account at the mail server |
| `SMTP_TIMEOUT` | `20000` | Milliseconds |
| `MAIL_FROM`, `MAIL_FROM_NAME` | `SMTP_USER`, `Nardane` | Sender |
| `HOST`, `PORT` | `127.0.0.1`, `5195` | Where the app listens. In the image, `HOST` is `0.0.0.0`; there, change the published port instead |
| `FT_DATA` | `./data` | Data folder. In the image `/data` |

With Compose there are two more: `PUBLISH` (default `5195`) and `IMAGE_TAG` (default `latest`).

## Offline file

*Import & settings → View without internet* turns the tree, with photos if you like, into a single HTML file. It is encrypted with a
password you choose. Double-click, enter the password, and the familiar app opens read-only. The file connects to nothing and leaves
nothing behind on the computer.

Browsers encrypt only on secure pages. To create the file, open the app over HTTPS, or as `http://localhost:5195` on the server itself.

It is meant for computers with a current browser. Preview apps on phones do not run it. Send the password separately, and remember that a
file you have given away cannot be taken back. Details: [docs/OFFLINE-FILE.md](docs/OFFLINE-FILE.md).

## Privacy

A family tree contains personal data, most of all about **people who are alive** and who may not know about it.

- Ask living relatives before you enter more than their name, and give them access to what is stored about them
- Hide living people from those who do not need to see them (profile option *Hide living people*), and mark somebody as *Private* to
  keep them out of exports, unless an administrator includes them (relatives with access still see them)
- In many countries purely private use within the family is exempt from data protection law. Making the tree public is not
- If you let an AI program in, the model behind it reads everything the program reads. With a service on the internet, that is another company
- For 90 days, the app records sign-ins and downloads with the internet address of the device. Only administrators see this list
- Sign-in is always required, and search engines are asked to stay out. Whoever runs the server can read everything on it

The browser contacts other services in three cases only. Opening *Places* loads the **map**: the map library Leaflet from unpkg.com and map images
from OpenStreetMap; both see the visitor's IP address, and OpenStreetMap the section of the map. When somebody editing a place clicks *Find
coordinates*, its name goes to OpenStreetMap's search. Map and search can be switched to another service or off, see `FT_TILE_URL` and
`FT_GEOCODER_URL` under [Settings](#settings). And if an imported GEDCOM file refers to a picture by its internet address, the picture is loaded from
there. The app does not call home, look for updates or count visitors.

## Limits

So that you do not find out too late:

- One installation holds one tree
- The tests use invented trees of about 900 people, larger ones are untried. The browser loads the whole visible tree at once, so many
  thousands will probably feel slow, above all on phones
- Tested automatically in Chromium, and the offline file also in Firefox. Safari and iPhones are not tested systematically
- A family has at most two parents, in the places "father" and "mother". Couples of the same gender can be entered, but as parents they
  appear under these two words
- No two-factor sign-in yet. For access from the internet, use long passwords or put the app behind a VPN
- Birthdays go into your calendar as a downloaded file, not as a subscription that updates itself
- Large charts can be printed on one sheet of up to A1, not spread over several sheets
- The app is maintained in spare time, and there is no promise of support

## Development and tests

```sh
npm run demo                                          # http://localhost:5195 with the invented family
npm test                                              # about a minute
npm install --no-save playwright-core && npx playwright-core install --with-deps chromium && npm test    # with the browser tests
```

`--with-deps` installs missing system libraries on Linux and asks for your password.

Plain JavaScript modules, no framework, no build step. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows what is where,
[docs/PERMISSIONS.md](docs/PERMISSIONS.md) how access works. The source texts of the interface and the comments in the code are German;
you may write in English. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

What may come next, and what will not, is in the [roadmap](ROADMAP.md).

Found a security problem? Please report it confidentially, see [SECURITY.md](SECURITY.md).

## Licence

Copyright © 2026 mokkabyte and contributors. Free software under the [GNU Affero General Public License](LICENSE), version 3 or
later: you may use, study, change and share it. If you offer a changed version to others over a network, you must offer them its source
code as well; enter its address in `public/js/marke.js` (`QUELLTEXT`). The program comes without any warranty.

Map: [Leaflet](https://leafletjs.com) (BSD-2-Clause), map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
See [THIRD-PARTY.md](THIRD-PARTY.md).
