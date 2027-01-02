<p align="center"><img src="docs/logo.svg" width="112" alt=""></p>
<h1 align="center">Nardane: Stammbaum-Programm für die ganze Familie</h1>
<p align="center"><em>Aus einem werden tausend.</em></p>
<p align="center"><a href="README.md">English</a> · Deutsch · <a href="README.tr.md">Türkçe</a></p>

Nardane ist ein kostenloses, quelloffenes Programm für Stammbaum und Ahnenforschung, bei dem die ganze Familie mitmacht. Alle arbeiten an
einem gemeinsamen Stammbaum, am Handy und am Computer, und jeder sieht nur den Teil, der für ihn freigegeben ist. Der Onkel deiner Frau sieht
zum Beispiel ihre Seite der Familie, dich und eure Kinder, aber nicht deine Eltern und Geschwister. Wer nicht selbst bearbeiten darf, schickt
Korrekturen und Fotos als Vorschlag.

Nardane läuft auf deinem eigenen Server und ist vollständig auf Deutsch, Englisch und Türkisch verfügbar.

*Nardane* ist ein altes türkisches Wort für den Kern des Granatapfels: Aus einem werden tausend, wie in einer Familie.

| | |
|---|---|
| ![Startseite mit Geburtstagen und engster Familie](docs/screenshots/de/home.webp) | ![Interaktiver Stammbaum](docs/screenshots/de/tree.webp) |
| ![Fächerdiagramm mit fünf Generationen Vorfahren](docs/screenshots/de/fan.webp) | <img src="docs/screenshots/de/phone.webp" width="32%" alt="Startseite am Handy"> <img src="docs/screenshots/de/phone-family.webp" width="32%" alt="Familienansicht am Handy, dunkles Thema"> |

<sub>Alle Namen, Daten und Bilder sind erfunden; dieselbe Familie zeigt die [Demo](#demo-ausprobieren).</sub>

**Ansehen ohne Installation:** [nardane-demo.html](https://github.com/mokkabyte/nardane/releases/latest/download/nardane-demo.html) herunterladen und am Computer
im Browser öffnen. Passwort: `pomegranate-demo`. Die Datei zeigt dieselbe erfundene Familie; ändern lässt sich darin nichts.

## Warum es Nardane gibt – ein paar persönliche Worte

Seit über zehn Jahren beschäftige ich mich mit der digitalen Erfassung meiner Familiengeschichte. In dieser Zeit habe ich zahlreiche Stammbaumprogramme ausprobiert – sowohl Open-Source-Lösungen als auch kostenpflichtige Programme. Einige davon habe ich sogar über mehrere Jahre genutzt. Jedes hatte seine Stärken, aber keines hat langfristig alle meine persönlichen Erwartungen erfüllt.

Das war letztendlich der Grund, warum ich mit Nardane angefangen habe. Ich habe Informatik studiert, aber nie als Softwareentwickler gearbeitet. Programmieren war immer eine Leidenschaft von mir, und ich habe immer wieder neue Projekte begonnen, konnte sie aber leider nie richtig umsetzen. Dank der heutigen Möglichkeiten der künstlichen Intelligenz konnte ich mit Unterstützung von Claude Code ein eigenes Projekt verwirklichen, das ich mir schon seit Jahren gewünscht habe.

Mittlerweile nutze ich Nardane selbst für meine Familie. Auch andere nutzen die Anwendung bereits aktiv. Was im Alltag noch nicht passt, wird weiterentwickelt und verbessert.

Mit Nardane möchte ich insbesondere Menschen erreichen, denen es in den vergangenen Jahren ähnlich ergangen ist wie mir. Aber auch diejenigen, die einfach eine fertige Lösung nutzen möchten, ohne selbst Zeit in die Entwicklung investieren zu müssen.

Mir war von Anfang an wichtig, dass Nardane vollständig im Eigenbetrieb genutzt werden kann und sensible Familiendaten unter der eigenen Kontrolle bleiben.

Wer Nardane individuell anpassen oder mit eigenen Werkzeugen und KI-Agenten weiterentwickeln möchte, ist im Rahmen der Open-Source-Lizenz herzlich dazu eingeladen. Niemand muss mich dafür um Erlaubnis bitten oder mich persönlich darüber informieren.

Für konstruktives Feedback, Diskussionen, Verbesserungsvorschläge und Unterstützung bin ich selbstverständlich offen.

Mein Wunsch ist es, mit Nardane etwas für die Community zu schaffen und Menschen eine Freude zu machen, die vielleicht genauso lange wie ich nach einer passenden Lösung gesucht haben.

**Wenn Nardane auch nur einigen dieser Menschen weiterhilft, hat sich die Arbeit für mich bereits gelohnt.**

## Mit KI gebaut

Nardane ist „vibe-coded“: Die Ideen und Entscheidungen kommen von einem Menschen, den Code hat Claude geschrieben, die KI von Anthropic.
Automatische Tests laufen bei jeder Änderung, eine Garantie ist das nicht. Wen das stört, der nimmt am besten ein anderes Programm, völlig in
Ordnung 😉 Alle anderen sind willkommen, gern auch mit kritischem Blick in den Code.

## Was es kann

- **Stammbaum** mit interaktivem Baum, Familienansicht, Personenliste, Ereignissen, Orten auf der Karte, Fotos, Quellen und To-dos
- **Verwandte machen mit:** Rollen legen fest, was jemand darf, Profile, welchen Teil des Stammbaums er sieht. Lebende Personen lassen
  sich ausblenden. Auf Wunsch steht an einer Person, wie viele weitere jemand nicht sieht: „(+ 385 weitere Personen)“, ohne Namen.
  Wer nicht bearbeiten darf, schickt Korrekturen und Fotos als Vorschlag
- **Fehler lassen sich rückgängig machen.** Das Änderungsprotokoll zeigt, wer wann was geändert hat, und ein Administrator kann Änderungen
  zurücknehmen. Vor jedem Import legt die App eine Sicherung an, denn ein Import lässt sich nur durch deren Wiederherstellung zurücknehmen
- **Diagramme und Berichte:** Vorfahren, Nachkommen, Sanduhr, Fächer, Zeitleiste; Personenbericht, Familienblatt, Lebensgeschichte in
  ganzen Sätzen, Ahnen- und Nachkommenliste; zum Drucken oder als SVG, PNG und HTML
- **Werkzeuge:** Wie sind zwei Personen verwandt? Plausibilität, Duplikate, Statistik, Geburtstage für den Kalender
- **Eine verschlüsselte Datei** mit dem Stammbaum für Verwandte ohne Internet, siehe [Offline-Datei](#offline-datei)
- **KI-Zugang, wenn du willst:** Ein KI-Programm deiner Wahl sieht nach, sendet Vorschläge oder ändert etwas, und du kannst es rückgängig machen. Ab Werk aus,
  löscht nie, am besten mit einem Modell auf dem eigenen Rechner, siehe [KI-Zugang](docs/AI-ACCESS.md) (englisch)
- **GEDCOM** lesen und schreiben: Deine Daten kommen hinein und auch wieder heraus
- **Deutsch, Englisch, Türkisch;** hell und dunkel; für Handy, Tablet und Computer
- **Klein:** ein Node-Prozess, eine SQLite-Datei, keine weiteren Abhängigkeiten, nichts zu bauen. Keine Werbung, keine Zählung der
  Besucher, keine Cloud

## Schnellstart

Du brauchst einen Rechner, der anbleibt, mit [Docker](https://docs.docker.com/get-docker/). Das Image gibt es für amd64 und arm64.

```sh
docker run -d --name nardane --restart unless-stopped --stop-timeout 60 \
  -p 5195:5195 -v nardane:/data ghcr.io/mokkabyte/nardane:latest
```

Danach `http://<Adresse des Rechners>:5195` öffnen, am selben Rechner <http://localhost:5195>.

**Der erste Administrator.** Solange es noch kein Konto gibt, fragt die Seite nach einem Einrichtungscode. Er steht im Protokoll:

```sh
docker logs nardane
```

Ein Standardpasswort gibt es nicht: Eine neue Installation kann nur übernehmen, wer das Protokoll deines Servers lesen darf. Der Code
ändert sich bei jedem Start und gilt nicht mehr, sobald es das erste Konto gibt.

Danach: unter *Import & Einstellungen* dem Stammbaum einen Namen geben, die erste Person anlegen oder eine GEDCOM-Datei importieren und
unter *Benutzer & Profile* die Familie einladen. Ohne E-Mail bekommst du die Einladung als Link zum Weitergeben. Der Link enthält die Adresse,
unter der du die App selbst geöffnet hast. Öffne sie deshalb vor dem Einladen so, wie deine Familie sie öffnen wird, nicht als `localhost`, oder
setze `APP_URL`, siehe [HTTPS](#https).

### Mit Docker Compose

[`docker-compose.yml`](docker-compose.yml) in einen leeren Ordner legen, Einstellungen bei Bedarf als `.env` dazu (Vorlage:
[`.env.example`](.env.example)), dann:

```sh
docker compose up -d
docker compose logs     # zeigt den Einrichtungscode
```

Beide Wege benutzen dasselbe Daten-Volume (`nardane`), du kannst also später wechseln.

### Demo ausprobieren

```sh
docker run --rm --name nardane-demo -p 5196:5195 -e FT_DEMO=1 ghcr.io/mokkabyte/nardane:latest
```

Eine erfundene Familie aus vielen Ländern, unter <http://localhost:5196>. Die Zugänge stehen auf der Anmeldeseite. Die Demo verschickt keine
E-Mails, und ihre Daten sind weg, sobald du sie beendest. Stelle sie nicht ins Internet: Jeder kann sich dort als Administrator anmelden.

### Ohne Docker

Nötig ist Node ab 22.13. Zu installieren oder zu bauen gibt es nichts.

```sh
git clone https://github.com/mokkabyte/nardane.git && cd nardane
npm start               # http://localhost:5195, Daten in ./data
```

Der Einrichtungscode erscheint im Terminal. So ist die App nur an diesem Rechner erreichbar. `HOST=0.0.0.0` öffnet sie für dein Netz.
`npm run demo` startet stattdessen die Demo mit eigenen Daten in `./.tmp/demo`.

Zum Aktualisieren die App beenden (Strg+C), dann `git pull` und `npm start`. Die Befehle unter
[Sichern](#sichern-wiederherstellen-aktualisieren-umziehen) gelten für Docker. Hier liegen die Sicherungen in `./data/backups`, und bei beendeter
App stellst du eine so wieder her:

```sh
node lib/backup.mjs restore data/backups/<Archiv>.tar.gz
```

## HTTPS

Passwörter und Familiendaten gehören hinter HTTPS, sobald jemand von außerhalb deines Heimnetzes zugreift. Nardane selbst spricht nur HTTP
und erwartet davor einen Reverse Proxy mit dem Zertifikat. Zwei Dinge muss die App wissen:

| Einstellung | Bedeutung |
|---|---|
| `APP_URL=https://tree.example.org` | Die Adresse, die deine Familie benutzt. Sie steht in allen Links, die die App verschickt oder anzeigt, und das Sitzungs-Cookie geht dann nur noch über HTTPS |
| `FT_TRUST_PROXY=…` | Adresse oder Netz, von wo der Proxy die App erreicht. Nur so kann sie die Besucher auseinanderhalten und das Durchprobieren von Passwörtern bremsen. **Ohne diese Angabe hält sie alle Besucher für einen, und ein Fremder kann mit wenigen falschen Passwörtern alle aussperren.** Mit Docker und dem Proxy auf demselben Rechner oder in einem Docker-Netz: `172.16.0.0/12`. Ohne Docker und mit dem Proxy auf demselben Rechner: `1` |

Läuft der Proxy auf demselben Rechner, gib den Port nur für diesen frei: `-p 127.0.0.1:5195:5195`, mit Compose `PUBLISH=127.0.0.1:5195`.
Sonst bleibt der unverschlüsselte Port aus deinem Netz erreichbar.

Caddy holt sich das Zertifikat selbst:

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
    client_max_body_size 200m;            # Fotos und Videos
    location / {
        proxy_pass http://127.0.0.1:5195;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Die App braucht eine eigene Adresse (`tree.example.org`); ein Unterordner wie `example.org/tree` geht nicht.

## E-Mail (freiwillig)

`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` und `APP_URL` setzen. Dann verschickt die App Einladungen, Anmeldelinks und Links
für ein neues Passwort, gibt Administratoren Bescheid (neue Vorschläge, fehlgeschlagene Sicherungen, Anmeldung eines Administrators auf einem neuen Gerät)
und schickt auf Wunsch einmal im Monat einen Familienbrief. Ohne E-Mail geht alles andere auch; Administratoren bekommen die Links dann zum Weitergeben angezeigt.

Nimm ein Postfach, mit dem sich kein Administrator anmeldet. Sein Passwort liegt auf dem Server, und wer es kennt, könnte sich dorthin einen Anmeldelink schicken lassen.

Port 465 ist von Anfang an verschlüsselt (TLS), 587 nutzt STARTTLS. Über eine unverschlüsselte Verbindung schickt die App nie ein Passwort.

Geht der Versand nicht mehr, zum Beispiel nach einem neuen Passwort für das Postfach, sehen Administratoren einen Hinweis auf der Startseite. Prüfen lässt
es sich unter *Import & Einstellungen → Benachrichtigungen → Testmail an mich*.

**Das einzige Administrator-Passwort vergessen, und keine E-Mail eingerichtet?** Wer auf dem Server Befehle ausführen darf, bekommt so einen Link:

```sh
docker exec nardane node lib/reset-link.mjs du@example.org
```

Ohne `APP_URL` ersetzt du in diesem Link `localhost` durch die Adresse deines Servers.

## Sichern, wiederherstellen, aktualisieren, umziehen

**Sichern.** Jede Nacht um 03:15 schreibt die App, wenn sich etwas geändert hat, die Datenbank und alle Fotos in ein Archiv unter `/data/backups`,
öffnet es wieder und prüft es. 14 tägliche und 8 wöchentliche Sicherungen bleiben erhalten. Unter *Import & Einstellungen → Backups* sehen Administratoren alle,
können sie herunterladen und sofort eine anlegen.

Diese Sicherungen liegen auf derselben Platte wie deine Daten. **Kopiere sie regelmäßig auf ein anderes Gerät,** zum Beispiel mit einer
täglichen Aufgabe auf dem Server:

```sh
#!/bin/sh
# Kopiert die Sicherungen auf eine andere Platte und vermerkt die Zeit, damit die App warnt, wenn die Kopie zu alt wird
# Täglich um 04:30, Zeile für crontab: 30 4 * * * /usr/local/bin/nardane-copy.sh >>/var/log/nardane-offsite.log 2>&1
set -e
mkdir -p /mnt/andere-platte/nardane
docker cp nardane:/data/backups/. /mnt/andere-platte/nardane/
docker exec nardane sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > /data/backups/.offsite'
```

**Wiederherstellen.** Nur auf dem Server und nur, solange die App gestoppt ist. Der bisherige Stand wird beiseitegelegt
(`/data/.before-restore-…`), nicht gelöscht.

```sh
docker exec nardane ls /data/backups
docker stop nardane
docker run --rm --network none --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  node lib/backup.mjs restore /data/backups/<Archiv>.tar.gz
docker start nardane
```

**Aktualisieren.** Beim Start bringt die App die Datenbank auf den neuen Stand, und zwar nur durch Ergänzungen. Lege vorher eine Sicherung
an (*Jetzt sichern*), denn der Weg zurück auf eine ältere Version ist nicht garantiert. Was neu ist, steht in der App unter *Neuigkeiten* und
im [CHANGELOG](CHANGELOG.md).

```sh
docker pull ghcr.io/mokkabyte/nardane:latest
docker stop nardane && docker rm nardane
# danach derselbe „docker run“-Befehl wie beim ersten Mal; deine Daten liegen im Volume
```

Mit Compose: `docker compose pull && docker compose up -d`.

**Auf einen anderen Server umziehen.** Nardane dort wie oben einmal starten, anhalten, das Archiv in das Volume kopieren und
wiederherstellen:

```sh
docker stop nardane
docker run --rm -i --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  sh -c 'mkdir -p /data/backups && cat > /data/backups/umzug.tar.gz' < <Archiv>.tar.gz
docker run --rm --network none --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  node lib/backup.mjs restore /data/backups/umzug.tar.gz
docker start nardane
```

**Eigener Ordner statt Volume.** Die App läuft als gewöhnlicher Benutzer (1000:1000), nicht als root. Ein eingehängter Ordner muss ihm
gehören: `mkdir data && sudo chown 1000:1000 data`, dann `-v "$PWD/data:/data"`.

## GEDCOM-Datei importieren

GEDCOM (`.ged`) ist das Format, in dem Stammbaum-Programme ihre Daten austauschen. Unter *Import & Einstellungen → GEDCOM importieren*:

- **Hinzufügen** stellt die Personen der Datei neben die vorhandenen. Vorher sagt die App, wie viele davon sie vermutlich schon kennt
- **Ersetzen (alles neu)** entfernt, was da ist, und übernimmt nur die Datei

Beides legt zuerst eine Sicherung an. Gelesen wird Version 5.5.1, auch ältere Dateien in ANSEL-, ANSI- oder Macintosh-Kodierung.

**Fotos.** In einer GEDCOM-Datei stehen keine Fotos, nur ihre Pfade. Öffne sie in einem Texteditor und suche nach den Zeilen mit `FILE`:

- **Relative Pfade** wie `bilder/oma.jpg` oder `..\bilder\oma.jpg`: Beide sucht die App als `bilder/oma.jpg` in ihrem Medienordner. Kopiere den Ordner
  `bilder` dorthin, Groß- und Kleinschreibung genau wie in der Datei, dann erscheinen die Fotos:
  ```sh
  tar -C <Ordner, in dem bilder liegt> -cf - bilder | docker exec -i nardane tar -xf - -C /data/media
  ```
- **Pfade eines anderen Computers** wie `C:\Fotos\oma.jpg` lassen sich nicht finden. Füge diese Fotos in der App hinzu

Bis dahin zeigen Personen ihre Initialen und andere Bilder ein graues Zeichen. Was sonst nicht zusammenpasst, zeigt *Plausibilität*.

## Einstellungen

Alle Einstellungen sind freiwillige Umgebungsvariablen: `-e NAME=Wert` bei `docker run` oder in der Datei `.env` bei Compose.
Geänderte Werte gelten erst in einem neuen Container, `docker restart` genügt nicht: mit Compose `docker compose up -d`, sonst
`docker stop nardane && docker rm nardane` und danach `docker run` mit den neuen Werten.

| Variable | Voreinstellung | Bedeutung |
|---|---|---|
| `APP_URL` | – | Adresse, die deine Familie benutzt, z. B. `https://tree.example.org`. Nötig für Links in E-Mails; ohne sie enthalten Einladungen die Adresse, die du selbst geöffnet hast |
| `TZ` | `UTC` | Zeitzone für Nachtsicherung und Familienbrief, z. B. `Europe/Vienna` |
| `FT_TRUST_PROXY` | – | Adresse(n) oder Netz(e) des Reverse Proxys, durch Kommas getrennt. `1` = Proxy auf demselben Rechner, nur ohne Docker |
| `FT_SECURE_COOKIE` | automatisch | `1` = Sitzungs-Cookie nur über HTTPS, auch ohne `APP_URL` mit `https` |
| `FT_ALLOWED_HOSTS` | – | Ohne `APP_URL`: Rechnernamen, für die „Passwort vergessen“ Links verschicken darf |
| `FT_ADMIN_EMAIL`, `FT_ADMIN_PASSWORD`, `FT_ADMIN_NAME` | – | Legt den ersten Administrator ohne Einrichtungscode an. Gilt nur, solange es keinen Benutzer gibt |
| `FT_TILE_URL` | OpenStreetMap | Kartenbilder, z. B. `https://tiles.example.org/{z}/{x}/{y}.png`. `0` = keine Karte |
| `FT_TILE_ATTRIBUTION` | Mitwirkende von OpenStreetMap | Quellenangabe auf der Karte, wie der Kartendienst sie verlangt; Verweise als HTML (`<a href="https://…">…</a>`) |
| `FT_GEOCODER_URL` | OpenStreetMap | Adresse der Suche für *Koordinaten suchen*, verträglich mit Nominatim, z. B. `https://geo.example.org/search`. `0` = keine Suche |
| `FT_DEMO` | – | `1` = einen leeren Datenordner mit einer erfundenen Familie füllen |
| `FT_MEMBER_UPLOAD_MB` | `50` | Größte Datei, die Verwandte hochladen dürfen (Administratoren: 200 MB) |
| `FT_MEMBER_QUOTA_MB` | `2048` | Speicherplatz für Uploads je Verwandtem |
| `FT_BACKUPS` | an | `0` = keine Nachtsicherung und keine Warnungen dazu |
| `FT_MIN_FREE_MB` | `500` | Bei weniger freiem Speicher bekommen Administratoren eine E-Mail |
| `FT_DIGEST` | an | `0` = Familienbrief und Tageszusammenfassung nie verschicken. Sonst entscheiden die Einstellungen in der App |
| `FT_MCP` | aus | KI-Zugang über MCP unter `/mcp`. `1` = nur über HTTPS mit dem Reverse Proxy aus `FT_TRUST_PROXY` oder, ohne Docker, vom selben Rechner. `http` = zusätzlich unverschlüsselt aus dem eigenen Netz; jedes Gerät dort kann dann mitlesen. Jeden Schlüssel legt ein Administrator in der App an und schaltet ihn dort ein, siehe [KI-Zugang](docs/AI-ACCESS.md) (englisch) |
| `SMTP_HOST` | – | Mailserver. Leer = keine E-Mail |
| `SMTP_PORT` | `465` | `465` = TLS, `587` = STARTTLS |
| `SMTP_SECURE` | nach Port | `ssl`, `starttls` oder `none` (nur ohne Passwort) |
| `SMTP_USER`, `SMTP_PASS` | – | Zugang zum Mailserver |
| `SMTP_TIMEOUT` | `20000` | Millisekunden |
| `MAIL_FROM`, `MAIL_FROM_NAME` | `SMTP_USER`, `Nardane` | Absender |
| `HOST`, `PORT` | `127.0.0.1`, `5195` | Wo die App lauscht. Im Image ist `HOST` `0.0.0.0`; dort stattdessen den veröffentlichten Port ändern |
| `FT_DATA` | `./data` | Datenordner. Im Image `/data` |

Mit Compose kommen zwei dazu: `PUBLISH` (Voreinstellung `5195`) und `IMAGE_TAG` (Voreinstellung `latest`).

## Offline-Datei

*Import & Einstellungen → Ohne Internet ansehen* macht aus dem Stammbaum, auf Wunsch samt Fotos, eine einzige HTML-Datei. Sie ist mit einem
Passwort verschlüsselt, das du wählst. Doppelklick, Passwort eingeben, und die gewohnte App öffnet sich, nur zum Ansehen. Die Datei baut keine
Verbindung auf und lässt nichts auf dem Computer zurück.

Browser verschlüsseln nur auf sicheren Seiten. Öffne die App zum Erstellen über HTTPS oder am Server selbst als `http://localhost:5195`.

Gedacht ist sie für Computer mit aktuellem Browser; die Dateivorschau am Handy führt sie nicht aus. Schicke das Passwort getrennt, und denk
daran: Eine weitergegebene Datei kannst du nicht zurückholen. Einzelheiten (englisch): [docs/OFFLINE-FILE.md](docs/OFFLINE-FILE.md).

## Datenschutz

Ein Stammbaum enthält personenbezogene Daten, vor allem über **Menschen, die leben** und vielleicht nichts davon wissen.

- Frage lebende Verwandte, bevor du mehr als ihren Namen einträgst, und gib ihnen Zugang zu dem, was über sie gespeichert ist
- Blende Lebende für alle aus, die sie nicht sehen müssen (im Profil *Lebende ausblenden*), und kennzeichne Personen als *Privat*, die in keinen
  Export gehören, außer ein Administrator nimmt sie ausdrücklich auf (Verwandte mit Zugriff sehen sie weiterhin)
- Rein private Nutzung in der Familie ist in vielen Ländern vom Datenschutzrecht ausgenommen. Eine Veröffentlichung ist es nicht
- Lässt du ein KI-Programm hinein, liest das Modell dahinter alles mit, was das Programm liest. Bei einem Dienst im Internet ist das eine andere Firma
- Die App merkt sich 90 Tage lang Anmeldungen und Downloads mit der Internetadresse des Geräts. Diese Liste sehen nur Administratoren
- Ohne Anmeldung ist nichts zu sehen, und Suchmaschinen werden gebeten, draußen zu bleiben. Wer den Server betreibt, kann alles darauf lesen

Nur in drei Fällen ruft der Browser fremde Dienste auf. Die Ansicht *Orte* lädt die **Karte**: die Kartenbibliothek Leaflet von unpkg.com und
Kartenbilder von OpenStreetMap. Beide sehen die IP-Adresse des Besuchers, OpenStreetMap auch den Kartenausschnitt. Klickt jemand beim Bearbeiten
eines Ortes auf *Koordinaten suchen*, geht dessen Name an die Suche von OpenStreetMap. Karte und Suche lassen sich auf einen anderen Dienst umstellen
oder abschalten, siehe `FT_TILE_URL` und `FT_GEOCODER_URL` unter [Einstellungen](#einstellungen). Und verweist eine importierte GEDCOM-Datei auf ein
Bild im Internet, wird es von dort geladen. Die App meldet nichts nach Hause, sucht nicht nach Updates und zählt keine Besucher.

## Grenzen

Damit du sie nicht zu spät bemerkst:

- Eine Installation enthält einen Stammbaum
- Die Tests benutzen erfundene Stammbäume mit etwa 900 Personen, größere sind nicht erprobt. Der Browser lädt den ganzen sichtbaren Stammbaum auf
  einmal; viele Tausend werden vermutlich zäh, vor allem am Handy
- Automatisch getestet in Chromium, die Offline-Datei auch in Firefox. Safari und iPhone sind nicht systematisch geprüft
- Eine Familie hat höchstens zwei Eltern, auf den Plätzen „Vater“ und „Mutter“. Gleichgeschlechtliche Paare lassen sich eintragen, stehen als
  Eltern aber unter diesen beiden Wörtern
- Noch keine Anmeldung in zwei Schritten. Für den Zugriff aus dem Internet lange Passwörter benutzen oder die App hinter ein VPN stellen
- Geburtstage kommen als heruntergeladene Datei in den Kalender, nicht als Abo, das sich selbst aktualisiert
- Große Diagramme lassen sich auf ein Blatt bis A1 drucken, nicht auf mehrere Blätter verteilt
- Die App entsteht in der Freizeit, Hilfe ist nicht zugesichert

## Entwicklung und Tests

```sh
npm run demo                                          # http://localhost:5195 mit der erfundenen Familie
npm test                                              # etwa eine Minute
npm install --no-save playwright-core && npx playwright-core install --with-deps chromium && npm test    # samt Browsertests
```

`--with-deps` richtet unter Linux fehlende Systembibliotheken ein und fragt dafür nach deinem Passwort.

Einfache JavaScript-Module, kein Framework, kein Bauschritt. Was wo steht, zeigt [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), wie der Zugriff
geregelt ist, [docs/PERMISSIONS.md](docs/PERMISSIONS.md) (beide englisch). Die Ausgangstexte der Oberfläche und die Kommentare im Code sind
deutsch. Alles Weitere in [CONTRIBUTING.md](CONTRIBUTING.md).

Was noch kommen könnte und was nicht, steht in der [Roadmap](ROADMAP.md) (englisch).

Eine Sicherheitslücke gefunden? Bitte vertraulich melden, siehe [SECURITY.md](SECURITY.md).

## Lizenz

Copyright © 2026 mokkabyte und Mitwirkende. Freie Software unter der [GNU Affero General Public License](LICENSE), Version 3 oder
später: Du darfst sie benutzen, untersuchen, ändern und weitergeben. Bietest du anderen eine geänderte Fassung über ein Netz an, musst du ihnen
auch deren Quelltext anbieten; trage seine Adresse in `public/js/marke.js` ein (`QUELLTEXT`). Eine Gewährleistung gibt es nicht.

Karte: [Leaflet](https://leafletjs.com) (BSD-2-Clause), Kartendaten © Mitwirkende von [OpenStreetMap](https://www.openstreetmap.org/copyright).
Siehe [THIRD-PARTY.md](THIRD-PARTY.md).
