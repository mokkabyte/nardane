// Notausgang ohne E-Mail: Link zum Setzen eines neuen Passworts, für alle, die auf dem Server selbst Befehle ausführen dürfen
// (z. B. wenn der einzige Administrator sein Passwort vergessen hat). Gilt 2 Stunden und einmal, wie der Link aus der Mail.
//   node --disable-warning=ExperimentalWarning lib/reset-link.mjs <E-Mail>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TreeDB } from './db.mjs';
import { newToken, sha256, inHours, RESET_HOURS } from './auth.mjs';
import { lt } from './i18n.mjs';

const datei = path.join(path.resolve(process.env.FT_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '../data')), 'familytree.db');
const ende = text => { console.error(text); process.exit(1); };
const email = process.argv[2];
if (!email) ende(lt('Aufruf: node lib/reset-link.mjs <E-Mail-Adresse>'));
if (!fs.existsSync(datei)) ende(lt('Keine Datenbank gefunden: {file}', { file: datei }));

const db = new TreeDB(datei), u = db.userByEmail(email.trim().toLowerCase());
if (u?.status !== 'active') {
  const admins = db.users().filter(x => x.role === 'admin' && x.status === 'active').map(x => x.email).join(', ');
  db.close();
  ende(lt('Kein aktives Konto mit dieser Adresse. Aktive Administratoren: {emails}', { emails: admins || '–' }));
}
const token = newToken();
db.invalidateTokens(u.id, 'reset');
db.createToken({ id: sha256(token), user_id: u.id, kind: 'reset', expires_at: inHours(RESET_HOURS) });
db.close();
const adresse = (process.env.APP_URL || '').trim().replace(/\/+$/, ''), base = adresse || `http://localhost:${process.env.PORT || 5195}`;
console.log(lt('Neues Passwort setzen (gilt {n} Stunden, einmal):', { n: RESET_HOURS }));
console.log(`${base}/#/reset/${token}`);
if (!adresse) console.log(lt('APP_URL ist nicht gesetzt: Auf einem anderen Gerät „localhost“ durch die Adresse ersetzen, unter der die App zu erreichen ist.'));
