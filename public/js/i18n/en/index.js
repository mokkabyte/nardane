// Wörterbuch en: alle Bereiche zusammengeführt (spätere Bereiche überschreiben frühere bei gleichem Schlüssel).
import core from './core.js';
import shell from './shell.js';
import auth from './auth.js';
import admin from './admin.js';
import edit from './edit.js';
import charts from './charts.js';
import reports from './reports.js';
import analysis from './analysis.js';
import lists from './lists.js';
import kinship from './kinship.js';
import server from './server.js';
import contrib from './contrib.js';
import offline from './offline.js';
import protokoll from './protokoll.js';
import ki from './ki.js';

export default { ...core, ...shell, ...auth, ...admin, ...edit, ...charts, ...reports, ...analysis, ...lists, ...kinship, ...server, ...contrib, ...offline, ...protokoll, ...ki };
