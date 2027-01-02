import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { normalizeDate, sortKey } from '../public/js/dates.js';
import { N_ } from '../public/js/i18n.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS persons (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '',
  name_prefix TEXT NOT NULL DEFAULT '', name_suffix TEXT NOT NULL DEFAULT '', nickname TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT 'U',
  is_private INTEGER NOT NULL DEFAULT 0, bookmarked INTEGER NOT NULL DEFAULT 0,
  label_id TEXT, photo_id TEXT, notes TEXT NOT NULL DEFAULT '',
  gedcom_id TEXT, ext_id TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY, man_id TEXT, woman_id TEXT,
  rel_type TEXT NOT NULL DEFAULT 'married', notes TEXT NOT NULL DEFAULT '', label_id TEXT,
  gedcom_id TEXT, ext_id TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS children (
  id TEXT PRIMARY KEY, family_id TEXT NOT NULL, child_id TEXT NOT NULL,
  sort REAL NOT NULL DEFAULT 0, relation TEXT NOT NULL DEFAULT 'natural', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, person_id TEXT, family_id TEXT, type TEXT NOT NULL,
  date TEXT NOT NULL DEFAULT '', date_sort TEXT NOT NULL DEFAULT '', place_id TEXT,
  description TEXT NOT NULL DEFAULT '', value TEXT NOT NULL DEFAULT '', cause TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', county TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', lat REAL, lon REAL,
  notes TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS names (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'other',
  first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '', file TEXT NOT NULL DEFAULT '', thumb TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS media_links (
  id TEXT PRIMARY KEY, media_id TEXT NOT NULL, person_id TEXT, family_id TEXT, event_id TEXT,
  sort REAL NOT NULL DEFAULT 0, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '',
  publication TEXT NOT NULL DEFAULT '', repository TEXT NOT NULL DEFAULT '', call_number TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS citations (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL, person_id TEXT, family_id TEXT, event_id TEXT,
  page TEXT NOT NULL DEFAULT '', quality INTEGER, notes TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', priority INTEGER NOT NULL DEFAULT 2, due TEXT NOT NULL DEFAULT '',
  person_id TEXT, family_id TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS labels (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#255a64', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, action TEXT NOT NULL,
  entity TEXT NOT NULL, entity_id TEXT, summary TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member', password_hash TEXT, status TEXT NOT NULL DEFAULT 'invited',
  person_id TEXT, start_person_id TEXT, can_export INTEGER NOT NULL DEFAULT 0,
  created_at TEXT, updated_at TEXT, last_login_at TEXT, lang TEXT
);
CREATE TABLE IF NOT EXISTS grants (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, root_person_id TEXT,
  scope TEXT NOT NULL DEFAULT 'person', up INTEGER NOT NULL DEFAULT 0, down INTEGER,
  partners INTEGER NOT NULL DEFAULT 1, access TEXT NOT NULL DEFAULT 'read', hide_living INTEGER NOT NULL DEFAULT 0,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  last_seen_at TEXT, user_agent TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, expires_at TEXT NOT NULL,
  used_at TEXT, created_by TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', builtin INTEGER NOT NULL DEFAULT 0,
  can_edit INTEGER NOT NULL DEFAULT 0, can_add INTEGER NOT NULL DEFAULT 0, can_upload INTEGER NOT NULL DEFAULT 0,
  can_export INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 50, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS profile_rules (
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, root_person_id TEXT,
  scope TEXT NOT NULL DEFAULT 'branch', up INTEGER NOT NULL DEFAULT 0, down INTEGER,
  partners INTEGER NOT NULL DEFAULT 1, hide_living INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id TEXT NOT NULL, profile_id TEXT NOT NULL, PRIMARY KEY (user_id, profile_id)
);
CREATE TABLE IF NOT EXISTS uploads (
  file TEXT PRIMARY KEY, user_id TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, linked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS purged_files (
  file TEXT PRIMARY KEY, user_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ki_keys (
  id TEXT PRIMARY KEY, hash TEXT UNIQUE, name TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1, can_suggest INTEGER NOT NULL DEFAULT 0, can_change INTEGER NOT NULL DEFAULT 0,
  nets TEXT NOT NULL DEFAULT '', awake_until TEXT, last_used_at TEXT, last_ip TEXT NOT NULL DEFAULT '',
  win_at INTEGER NOT NULL DEFAULT 0, win_n INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ki_seen (
  key_id TEXT NOT NULL, person_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (key_id, person_id)
);
CREATE TABLE IF NOT EXISTS accesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, kind TEXT NOT NULL, user_id TEXT, key_id TEXT,
  ip TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', n INTEGER
);
CREATE INDEX IF NOT EXISTS ix_children_family ON children(family_id);
CREATE INDEX IF NOT EXISTS ix_children_child ON children(child_id);
CREATE INDEX IF NOT EXISTS ix_events_person ON events(person_id);
CREATE INDEX IF NOT EXISTS ix_events_family ON events(family_id);
CREATE INDEX IF NOT EXISTS ix_names_person ON names(person_id);
CREATE INDEX IF NOT EXISTS ix_grants_user ON grants(user_id);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_tokens_user ON tokens(user_id);
CREATE INDEX IF NOT EXISTS ix_uploads_user ON uploads(user_id);
CREATE INDEX IF NOT EXISTS ix_rules_profile ON profile_rules(profile_id);
CREATE INDEX IF NOT EXISTS ix_user_profiles_profile ON user_profiles(profile_id);
CREATE INDEX IF NOT EXISTS ix_accesses_ts ON accesses(ts);
`;

/** Bearbeitbare Spalten je Entität (alles andere wird ignoriert). */
/** Eingebaute Rollen (nicht löschbar; „admin“ auch nicht änderbar). Weitere Rollen legt der Administrator an. */
export const BUILTIN_ROLES = [
  { id: 'admin', name: 'Administrator', description: 'Sieht und darf alles, verwaltet Benutzer, Profile und Rollen.', can_edit: 1, can_add: 1, can_upload: 1, can_export: 1, sort: 0 },
  { id: 'editor', name: 'Bearbeiter', description: 'Darf im freigegebenen Bereich ändern, ergänzen und Fotos hochladen.', can_edit: 1, can_add: 1, can_upload: 1, can_export: 0, sort: 10 },
  { id: 'contributor', name: 'Mitwirkender', description: 'Sieht den freigegebenen Bereich, ergänzt Neues (Personen, Fotos), ändert selbst Angelegtes und den eigenen Haushalt.', can_edit: 0, can_add: 1, can_upload: 1, can_export: 0, can_household: 1, sort: 20 },
  { id: 'viewer', name: 'Betrachter', description: 'Darf den freigegebenen Bereich nur ansehen.', can_edit: 0, can_add: 0, can_upload: 0, can_export: 0, sort: 30 },
];
/** Standardbeschreibungen eingebauter Rollen in Datenbanken ohne „Eigenen Haushalt bearbeiten“ – die Migration ersetzt sie. */
export const OLD_ROLE_DESCRIPTIONS = {
  contributor: 'Sieht den freigegebenen Bereich, darf Neues ergänzen (Personen, Fotos) und nur selbst Angelegtes ändern.',
};
/**
 * Rechte einer Rolle (Spalten in roles). can_household = „Eigenen Haushalt bearbeiten“: Partner und gemeinsame Kinder der
 * „Das bin ich“-Person ändern (nur zusammen mit can_add sinnvoll; Regel in lib/scope.mjs, Bearbeiter dürfen ohnehin mehr).
 */
export const ROLE_CAPS = ['can_edit', 'can_add', 'can_upload', 'can_export', 'can_household'];

export const ENTITIES = {
  persons: ['first_name', 'last_name', 'name_prefix', 'name_suffix', 'nickname', 'gender', 'is_private', 'bookmarked', 'label_id', 'photo_id', 'notes', 'gedcom_id', 'ext_id'],
  families: ['man_id', 'woman_id', 'rel_type', 'notes', 'label_id', 'gedcom_id', 'ext_id'],
  children: ['family_id', 'child_id', 'sort', 'relation'],
  events: ['person_id', 'family_id', 'type', 'date', 'place_id', 'description', 'value', 'cause', 'notes'],
  places: ['name', 'county', 'state', 'country', 'lat', 'lon', 'notes'],
  names: ['person_id', 'type', 'first_name', 'last_name'],
  media: ['title', 'description', 'date', 'file', 'thumb', 'mime'],
  media_links: ['media_id', 'person_id', 'family_id', 'event_id', 'sort'],
  sources: ['title', 'author', 'publication', 'repository', 'call_number', 'url', 'text', 'notes'],
  citations: ['source_id', 'person_id', 'family_id', 'event_id', 'page', 'quality', 'notes'],
  todos: ['title', 'description', 'status', 'priority', 'due', 'person_id', 'family_id'],
  labels: ['title', 'color'],
};

export const ENTITY_LABEL = {
  persons: 'Person', families: 'Familie', children: 'Kind-Zuordnung', events: 'Ereignis', places: 'Ort',
  names: 'Weiterer Name', media: 'Medium', media_links: 'Medien-Zuordnung', sources: 'Quelle',
  citations: 'Quellenangabe', todos: 'To-Do', labels: 'Etikett', settings: 'Einstellungen', users: 'Benutzer',
};
const SETTING_LABEL = { tree_name: 'Name des Stammbaums', start_person: 'Hauptperson' };
/** Meldung „… nicht gefunden“ je Entität – ganze Sätze (Übersetzungsschlüssel, der Server übersetzt sie). */
const NOT_FOUND = {
  persons: N_('Person nicht gefunden'), families: N_('Familie nicht gefunden'), children: N_('Kind-Zuordnung nicht gefunden'),
  events: N_('Ereignis nicht gefunden'), places: N_('Ort nicht gefunden'), names: N_('Weiterer Name nicht gefunden'),
  media: N_('Medium nicht gefunden'), media_links: N_('Medien-Zuordnung nicht gefunden'), sources: N_('Quelle nicht gefunden'),
  citations: N_('Quellenangabe nicht gefunden'), todos: N_('To-Do nicht gefunden'), labels: N_('Etikett nicht gefunden'),
};
/** Gründe, warum „Rückgängig“ nicht geht – ganze Sätze mit {summary} (Protokoll-Kurztext) und {label} (Bezeichnung). */
const UNDO_FAIL = {
  changed: N_('Rückgängig nicht möglich: „{summary}“ wurde inzwischen erneut geändert. Bitte zuerst die späteren Änderungen rückgängig machen.'),
  recreated: N_('Rückgängig nicht möglich: „{summary}“ wurde inzwischen neu angelegt. Bitte zuerst die späteren Änderungen rückgängig machen.'),
  deleted: N_('Rückgängig nicht möglich: „{summary}“ wurde inzwischen gelöscht. Bitte zuerst die späteren Änderungen rückgängig machen.'),
  linked: N_('Rückgängig nicht möglich: „{summary}“ wurde inzwischen mit weiteren Daten verknüpft ({label}). Bitte zuerst die späteren Änderungen rückgängig machen.'),
  refGone: N_('Rückgängig nicht möglich: „{summary}“ wurde mit inzwischen gelöschten Daten verknüpft ({label}). Bitte zuerst die späteren Änderungen rückgängig machen.'),
  purged: N_('Rückgängig nicht möglich: Die Datei zu „{summary}“ wurde endgültig gelöscht.'),
  extended: N_('Rückgängig nicht möglich: An „{summary}“ wurde inzwischen weitergeschrieben. Bitte den neuen Stand ansehen und erneut versuchen.'),
};

/** Entitäten mit Spalte created_by (Benutzer, der den Datensatz angelegt hat; NULL = Bestand/Import). */
export const OWNED = new Set(['persons', 'families', 'events', 'places', 'sources', 'media', 'todos', 'children', 'names', 'citations', 'media_links']);

/** Verweise: Entität → {Spalte: Ziel-Entität}. Für „Rückgängig“ (Abhängigkeiten prüfen) und mutate() im Server. */
export const REFS = {
  persons: { label_id: 'labels', photo_id: 'media' },
  families: { man_id: 'persons', woman_id: 'persons', label_id: 'labels' },
  children: { family_id: 'families', child_id: 'persons' },
  events: { person_id: 'persons', family_id: 'families', place_id: 'places' },
  names: { person_id: 'persons' },
  media_links: { media_id: 'media', person_id: 'persons', family_id: 'families', event_id: 'events' },
  citations: { source_id: 'sources', person_id: 'persons', family_id: 'families', event_id: 'events' },
  todos: { person_id: 'persons', family_id: 'families' },
};
/** Weiche Verweise: fehlt das Ziel beim Wiederherstellen, wird das Feld geleert statt abzubrechen. */
const SOFT_REFS = new Set(['persons.label_id', 'persons.photo_id', 'families.man_id', 'families.woman_id', 'families.label_id', 'events.place_id', 'todos.person_id', 'todos.family_id']);

/** Zahlenspalten je Entität → Ersatzwert bei leerem/ungültigem Wert (null = leer lassen). */
const NUM_COLS = {
  places: { lat: null, lon: null }, children: { sort: 0 }, media_links: { sort: 0 }, citations: { quality: null },
  todos: { priority: 2 }, persons: { is_private: 0, bookmarked: 0 },
};

/** Kennwörter aus festen Listen (Art des Ereignisses, der Beziehung …), kein Freitext: einzeilig und kurz, siehe clean(). */
const CODE_COLS = ['type', 'rel_type', 'relation', 'status', 'mime'];

/** Beim Tippen gespeicherte Textfelder: aufeinanderfolgende Teilspeicherungen bilden im Protokoll einen Schritt (extendLog). */
const TYPED = new Set(['first_name', 'last_name', 'name_prefix', 'name_suffix', 'nickname', 'notes', 'description', 'text', 'title', 'value', 'cause', 'date',
  'author', 'publication', 'repository', 'call_number', 'url', 'name', 'county', 'state', 'country']);
const TYPING_GAP = 2 * 60000; // höchstens so lange Pause zwischen zwei Teilspeicherungen
const UNDO_SUFFIX = ' (rückgängig)';

const USER_COLS = ['email', 'name', 'role', 'password_hash', 'status', 'person_id', 'start_person_id', 'can_export', 'last_login_at', 'lang'];

const now = () => new Date().toISOString();
const parseJSON = s => {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
};
/** Gleicher Wert (SQLite liefert Zahlen, das Protokoll evtl. Text) */
export const sameVal = (a, b) => (a ?? null) === (b ?? null) || (a != null && b != null && String(a) === String(b));
const sameRow = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].every(k => sameVal(a?.[k], b?.[k]));
const personName = p => (p ? [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Unbenannt' : '');
/**
 * Nur Zeilen aus create/update/delete mit Vorher/Nachher lassen sich rückgängig machen (keine Importe, keine Altdaten) –
 * dazu umgehängte Zugänge beim Zusammenführen (repoint).
 */
const undoable = r => !!r.batch_id && (
  (['create', 'update', 'delete'].includes(r.action) && !!(r.before || r.after) && (Object.hasOwn(ENTITIES, r.entity) || r.entity === 'settings'))
  || (r.action === 'repoint' && r.entity === 'users' && !!r.after));
/**
 * Vergleichsschlüssel für Mediendateien (Groß-/Kleinschreibung und Unicode-Form egal, ohne „media/“). Umwege wie
 * „media/x/../foto.jpg“ aus fremden GEDCOM-Dateien werden aufgelöst wie in mediaPath() (server.mjs).
 */
const fileKey = f => {
  const n = String(f || '').replace(/^\.?\/+/, '').replace(/^media\//, '');
  return n && path.posix.resolve('/media', n).replace(/^\/media\//, '').normalize('NFC').toLowerCase();
};

const DEMO_KENNZAHL = 0x44454d4f; // „DEMO“
/** So lange bleibt das Zugriffsprotokoll (Anmeldungen, Fehlversuche, Exporte, KI-Zugang). */
export const ACCESS_DAYS = 90;

export class TreeDB {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');
    // Kurz halten: node:sqlite wartet synchron, währenddessen steht der ganze Server still
    this.db.exec('PRAGMA busy_timeout = 1500');
    this.db.exec(SCHEMA);
    this.notices = []; // Hinweise der Migration für den Administrator (Server gibt sie beim Start aus)
    this.migrate();
    this.ctx = null; // {userId, owner, batchId, suffix} während einer Transaktion
    this.actor = null; // Benutzer-ID für Schreibzugriffe außerhalb von tx()
    this.version = 0; // wird bei jeder Änderung erhöht (Caches im Server)
    this.colCache = new Map();
  }

  /** Additive Migrationen – laufen gefahrlos auf bestehenden Datenbanken. */
  migrate() {
    const cols = t => new Set(this.db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const t of OWNED) if (!cols(t).has('created_by')) this.db.exec(`ALTER TABLE ${t} ADD COLUMN created_by TEXT`);
      if (!cols('users').has('lang')) this.db.exec('ALTER TABLE users ADD COLUMN lang TEXT'); // Sprache der Oberfläche/E-Mails
      // Zuletzt aktiv (überlebt das Löschen abgelaufener Sitzungen); ändert weder updated_at noch den Datenstand
      if (!cols('users').has('last_seen_at')) this.db.exec('ALTER TABLE users ADD COLUMN last_seen_at TEXT');
      // „Eigenen Haushalt bearbeiten“: beim ersten Hinzufügen nur für die eingebaute Rolle „Mitwirkender“ einschalten –
      // danach entscheidet allein der Administrator (auch ein späteres Abschalten bleibt bestehen)
      const householdNew = !cols('roles').has('can_household');
      if (householdNew) this.db.exec('ALTER TABLE roles ADD COLUMN can_household INTEGER NOT NULL DEFAULT 0');
      // Hinweis „(+ n weitere Personen)“: Person, an der er für dieses Profil steht (leer = aus). Am Profil und nicht an den
      // Regeln: Die löscht und schreibt auch eine ältere Version bei jedem Speichern neu, die Wahl ginge dort verloren
      if (!cols('profiles').has('hint_person_id')) this.db.exec('ALTER TABLE profiles ADD COLUMN hint_person_id TEXT');
      const have = cols('changes');
      // note: Begründung einer Änderung über den KI-Zugang
      for (const c of ['user_id', 'batch_id', 'before', 'after', 'undone_at', 'note']) {
        if (!have.has(c)) this.db.exec(`ALTER TABLE changes ADD COLUMN "${c}" TEXT`);
      }
      this.db.exec(`CREATE INDEX IF NOT EXISTS ix_changes_batch ON changes(batch_id);
        CREATE INDEX IF NOT EXISTS ix_persons_created_by ON persons(created_by);`);
      const ts = now();
      const seed = this.db.prepare(`INSERT OR IGNORE INTO roles (id, name, description, builtin, can_edit, can_add, can_upload, can_export, can_household, sort, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const r of BUILTIN_ROLES) seed.run(r.id, r.name, r.description, r.can_edit, r.can_add, r.can_upload, r.can_export, r.can_household || 0, r.sort, ts, ts);
      if (householdNew) this.db.prepare("UPDATE roles SET can_household = 1 WHERE id = 'contributor' AND builtin = 1").run();
      // Standardbeschreibung nachziehen – nur, solange sie unverändert ist und die Rolle den Haushalt wirklich hat
      // (eigene Texte des Administrators und ein abgeschalteter Haushalt bleiben, wie sie sind)
      const descUpd = this.db.prepare('UPDATE roles SET description = ?, updated_at = ? WHERE id = ? AND builtin = 1 AND description = ? AND can_add = 1 AND can_household = 1');
      for (const [id, old] of Object.entries(OLD_ROLE_DESCRIPTIONS)) {
        const r = BUILTIN_ROLES.find(x => x.id === id);
        if (r && r.description !== old) descUpd.run(r.description, ts, id, old);
      }
      this.migrateGrants(ts);
      this.db.exec('COMMIT');
    } catch (e) {
      this.rollback();
      throw e;
    }
  }

  /**
   * Alte Einzel-Freigaben (grants je Benutzer, Rolle „member“) → Rolle + persönliches Profil.
   * Nur Bearbeiten-Freigaben ⇒ Bearbeiter, nur Lese-Freigaben ⇒ Betrachter; can_export ⇒ eigene Rolle „… mit Export“.
   * Gemischte Freigaben (Bearbeiten + nur Lesen) kann eine Rolle nicht ausdrücken: Bearbeiter machte den bisher nur
   * lesbaren Bereich bearbeitbar. Die Migration erweitert nie Rechte – daher „Mitwirkender“ (sieht alles wie bisher,
   * ergänzt Neues, ändert nur selbst Angelegtes) und ein Hinweis im Änderungsprotokoll und beim Start.
   */
  migrateGrants(ts) {
    const members = this.db.prepare("SELECT * FROM users WHERE role = 'member'").all();
    const roleId = (base, exp) => {
      if (!exp) return base;
      const id = `${base}-export`;
      const b = BUILTIN_ROLES.find(r => r.id === base);
      this.db.prepare(`INSERT OR IGNORE INTO roles (id, name, description, builtin, can_edit, can_add, can_upload, can_export, can_household, sort, created_at, updated_at)
        VALUES (?, ?, ?, 0, ?, ?, ?, 1, ?, ?, ?, ?)`).run(id, `${b.name} mit Export`, `${b.description} Darf den eigenen Ausschnitt exportieren.`, b.can_edit, b.can_add, b.can_upload, b.can_household || 0, b.sort + 1, ts, ts);
      return id;
    };
    for (const u of members) {
      const gs = this.db.prepare('SELECT * FROM grants WHERE user_id = ? ORDER BY created_at, rowid').all(u.id);
      const edits = gs.filter(g => g.access === 'edit').length;
      const mixed = edits > 0 && edits < gs.length;
      const role = roleId(mixed ? 'contributor' : edits ? 'editor' : 'viewer', !!u.can_export);
      if (mixed) {
        const msg = `Migration: ${u.name || u.email} hatte Bearbeiten- und Nur-Lesen-Freigaben und ist jetzt „Mitwirkender“ `
          + '(sieht alles wie bisher, ändert aber nur selbst Angelegtes) – bitte unter „Benutzer“ Rolle und Profile prüfen.';
        this.notices.push(msg);
        this.db.prepare('INSERT INTO changes (ts, action, entity, entity_id, summary, user_id, batch_id) VALUES (?, ?, ?, NULL, ?, NULL, ?)')
          .run(ts, 'update', 'users', msg, randomUUID());
      }
      if (gs.length) {
        const pid = randomUUID();
        this.db.prepare('INSERT INTO profiles (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(pid, this.freeProfileName(`Freigabe für ${u.name || u.email}`), 'Aus den bisherigen Einzel-Freigaben übernommen.', ts, ts);
        const st = this.db.prepare('INSERT INTO profile_rules (id, profile_id, root_person_id, scope, up, down, partners, hide_living, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        gs.forEach((g, i) => st.run(randomUUID(), pid, g.root_person_id, g.scope, g.up, g.down, g.partners, g.hide_living, i));
        this.db.prepare('INSERT OR IGNORE INTO user_profiles (user_id, profile_id) VALUES (?, ?)').run(u.id, pid);
        this.db.prepare('DELETE FROM grants WHERE user_id = ?').run(u.id);
      }
      this.db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, ts, u.id);
    }
  }

  columns(entity) {
    if (!this.colCache.has(entity)) this.colCache.set(entity, new Set(this.db.prepare(`PRAGMA table_info(${entity})`).all().map(c => c.name)));
    return this.colCache.get(entity);
  }

  /** Datenstand für Caches: eigene Änderungen + Änderungen anderer Verbindungen (z. B. Import-Werkzeug). */
  dataVersion() {
    return `${this.version}.${this.db.prepare('PRAGMA data_version').get().data_version}`;
  }

  /** Zurückrollen – nach „disk is full“ u. Ä. hat SQLite das schon selbst getan; dann zählt der ursprüngliche Fehler. */
  rollback() {
    try { this.db.exec('ROLLBACK'); } catch { /* schon zurückgerollt */ }
  }

  /**
   * Transaktion. actor = {userId, owner, suffix, note}: userId und note (Begründung) landen im Protokoll, owner (Standard: userId) in created_by.
   * Alle Protokollzeilen einer Transaktion teilen sich eine batch_id (Einheit für „Rückgängig“).
   * Verschachtelte Aufrufe laufen in der äußeren Transaktion mit.
   */
  tx(fn, actor = {}) {
    if (this.ctx) return fn();
    const userId = actor.userId ?? this.actor ?? null;
    // Schreibsperre gleich holen: Nur dann wartet SQLite kurz auf einen anderen Prozess (busy_timeout), statt sofort zu
    // scheitern. Vor ctx – sonst hielte sich nach einem Fehlschlag jeder weitere Aufruf für verschachtelt.
    this.db.exec('BEGIN IMMEDIATE');
    this.ctx = { userId, owner: 'owner' in actor ? actor.owner : userId, batchId: randomUUID(), suffix: actor.suffix || '', note: actor.note || null };
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.rollback();
      throw e;
    } finally {
      this.ctx = null;
      this.version++;
    }
  }

  /** Synchroner Block mit festem Benutzer (z. B. für Importe, die selbst tx() aufrufen). */
  withActor(userId, fn) {
    const prev = this.actor;
    this.actor = userId;
    try { return fn(); } finally { this.actor = prev; }
  }

  get(entity, id) {
    return this.db.prepare(`SELECT * FROM ${entity} WHERE id = ?`).get(id) || null;
  }

  all() {
    const out = {};
    for (const e of Object.keys(ENTITIES)) out[e] = this.db.prepare(`SELECT * FROM ${e}`).all();
    out.settings = this.settings();
    return out;
  }

  /** Demo mit erfundenen Daten (lib/demo.mjs)? Kennzahl im Dateikopf: in keinem Export, in keiner Einstellung, aber in jeder Sicherung. */
  get demo() { return this.db.prepare('PRAGMA application_id').get().application_id === DEMO_KENNZAHL; }
  markDemo() { this.db.exec(`PRAGMA application_id = ${DEMO_KENNZAHL}`); }

  settings() {
    const s = {};
    for (const r of this.db.prepare('SELECT key, value FROM settings').all()) s[r.key] = r.value;
    return s;
  }

  /** Einstellungen schreiben; protokolliert nur tatsächlich geänderte Schlüssel (Vorher/Nachher). */
  setSettings(obj, { log = true } = {}) {
    const cur = this.settings();
    const before = {}, after = {};
    const st = this.db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(obj)) {
      const nv = v == null ? null : String(v);
      if ((cur[k] ?? null) === nv) continue;
      before[k] = cur[k] ?? null;
      after[k] = nv;
      st.run(k, nv);
    }
    if (Object.keys(after).length) {
      this.version++;
      if (log) this.log('update', 'settings', null, before, after);
    }
    return this.settings();
  }

  clean(entity, data) {
    const cols = Object.hasOwn(ENTITIES, entity) ? ENTITIES[entity] : null; // nicht über den Prototyp ("constructor" …)
    if (!cols) throw httpError(404, 'Unbekannte Entität: {entity}', { entity: String(entity) });
    const out = {};
    for (const c of cols) {
      if (!(c in data)) continue;
      let v = data[c];
      if (v === undefined) continue;
      if (typeof v === 'boolean') v = v ? 1 : 0;
      if (v !== null && typeof v === 'object') v = JSON.stringify(v);
      out[c] = v;
    }
    // Zahlenspalten nie mit beliebigem Text füllen (SQLite behält Text in REAL/INTEGER-Spalten unverändert → XSS-Gefahr)
    for (const [c, def] of Object.entries(NUM_COLS[entity] || {})) {
      if (!(c in out)) continue;
      const v = typeof out[c] === 'string' ? out[c].trim().replace(',', '.') : out[c];
      const n = v === null || v === '' ? NaN : Number(v);
      out[c] = Number.isFinite(n) ? n : def;
    }
    for (const c of CODE_COLS) if (typeof out[c] === 'string') out[c] = out[c].replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120);
    if (entity === 'events' && 'date' in out) {
      out.date = normalizeDate(out.date || '');
      out.date_sort = sortKey(out.date);
    }
    if (entity === 'persons' && 'gender' in out && !['M', 'F', 'U'].includes(out.gender)) out.gender = 'U';
    return out;
  }

  create(entity, data = {}, { log = true, keepTimestamps = false } = {}) {
    const row = this.clean(entity, data);
    const id = data.id && typeof data.id === 'string' ? data.id : randomUUID();
    const ts = now();
    // Sicherung wiederherstellen: gültige Original-Zeitstempel übernehmen
    const stamp = v => (keepTimestamps && typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : ts);
    const cols = ['id', ...Object.keys(row), 'created_at', 'updated_at'];
    const vals = [id, ...Object.values(row), stamp(data.created_at), stamp(data.updated_at)];
    if (OWNED.has(entity)) {
      cols.push('created_by');
      // Sicherung: Ersteller übernehmen; sonst der angemeldete Benutzer (Importe: NULL = Bestand)
      vals.push(keepTimestamps ? (typeof data.created_by === 'string' ? data.created_by : null) : this.owner());
    }
    this.db.prepare(`INSERT INTO ${entity} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
    this.version++;
    const saved = this.get(entity, id);
    if (log) this.log('create', entity, id, null, saved);
    return saved;
  }

  /** typing: einzelne Änderung aus der Oberfläche – langsam Getipptes landet als ein Schritt im Protokoll. */
  update(entity, id, data = {}, { log = true, typing = false } = {}) {
    const row = this.clean(entity, data);
    const before = this.get(entity, id);
    if (!before) throw httpError(404, NOT_FOUND[entity] || N_('Nicht gefunden'));
    // Unveränderte Werte (Autosave) nicht schreiben und nicht protokollieren
    const keys = Object.keys(row).filter(k => !sameVal(row[k], before[k]));
    if (!keys.length) return before;
    this.db.prepare(`UPDATE ${entity} SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map(k => row[k]), now(), id);
    this.version++;
    const saved = this.get(entity, id);
    if (log && !sameRow({ ...before, updated_at: null }, { ...saved, updated_at: null })
      && !(typing && keys.length === 1 && this.extendLog(entity, id, keys[0], before, saved))) this.log('update', entity, id, before, saved);
    return saved;
  }

  /** Löscht inkl. abhängiger Datensätze. Gibt alle gelöschten IDs je Entität zurück. Jeder Schritt wird protokolliert. */
  remove(entity, id, { log = true } = {}) {
    const removed = {};
    const del = (e, i) => {
      const row = this.get(e, i);
      if (!row) return;
      (removed[e] ||= []).push(i);
      this.db.prepare(`DELETE FROM ${e} WHERE id = ?`).run(i);
      this.version++;
      if (log) this.log('delete', e, i, row, null);
    };
    // Abhängiges Feld leeren – mit Vorher/Nachher, damit „Rückgängig“ es wiederherstellen kann
    const clear = (e, i, col) => {
      const before = this.get(e, i);
      if (!before) return;
      this.db.prepare(`UPDATE ${e} SET ${col} = NULL, updated_at = ? WHERE id = ?`).run(now(), i);
      this.version++;
      if (log) this.log('update', e, i, before, this.get(e, i));
    };
    const ids = (sql, ...p) => this.db.prepare(sql).all(...p).map(r => r.id);
    const clearAll = (e, col, val) => { for (const x of ids(`SELECT id FROM ${e} WHERE ${col} = ?`, val)) clear(e, x, col); };
    // Familie ohne Partner und ohne Kinder ist verwaist → samt Ereignissen entfernen
    const prune = fid => {
      const f = fid && this.get('families', fid);
      if (f && !f.man_id && !f.woman_id && !this.db.prepare('SELECT 1 FROM children WHERE family_id = ?').get(fid)) cascade('families', fid);
    };
    const cascade = (e, i) => {
      if (e === 'persons') {
        const parentFams = this.db.prepare('SELECT DISTINCT family_id FROM children WHERE child_id = ?').all(i).map(r => r.family_id);
        for (const x of ids('SELECT id FROM events WHERE person_id = ?', i)) cascade('events', x);
        for (const x of ids('SELECT id FROM names WHERE person_id = ?', i)) del('names', x);
        for (const x of ids('SELECT id FROM children WHERE child_id = ?', i)) del('children', x);
        for (const x of ids('SELECT id FROM citations WHERE person_id = ?', i)) del('citations', x);
        for (const x of ids('SELECT id FROM media_links WHERE person_id = ?', i)) del('media_links', x);
        clearAll('todos', 'person_id', i);
        for (const f of this.db.prepare('SELECT * FROM families WHERE man_id = ? OR woman_id = ?').all(i, i)) {
          const other = f.man_id === i ? f.woman_id : f.man_id;
          const kids = this.db.prepare('SELECT count(*) n FROM children WHERE family_id = ?').get(f.id).n;
          if (!other && !kids) cascade('families', f.id);
          else clear('families', f.id, f.man_id === i ? 'man_id' : 'woman_id');
        }
        del('persons', i);
        for (const fid of parentFams) prune(fid);
      } else if (e === 'children') {
        const fid = this.get('children', i)?.family_id;
        del('children', i);
        prune(fid);
      } else if (e === 'families') {
        for (const x of ids('SELECT id FROM events WHERE family_id = ?', i)) cascade('events', x);
        for (const x of ids('SELECT id FROM children WHERE family_id = ?', i)) del('children', x);
        for (const x of ids('SELECT id FROM citations WHERE family_id = ?', i)) del('citations', x);
        for (const x of ids('SELECT id FROM media_links WHERE family_id = ?', i)) del('media_links', x);
        clearAll('todos', 'family_id', i);
        del('families', i);
      } else if (e === 'events') {
        for (const x of ids('SELECT id FROM citations WHERE event_id = ?', i)) del('citations', x);
        for (const x of ids('SELECT id FROM media_links WHERE event_id = ?', i)) del('media_links', x);
        del('events', i);
      } else if (e === 'places') {
        clearAll('events', 'place_id', i);
        del('places', i);
      } else if (e === 'sources') {
        for (const x of ids('SELECT id FROM citations WHERE source_id = ?', i)) del('citations', x);
        del('sources', i);
      } else if (e === 'media') {
        for (const x of ids('SELECT id FROM media_links WHERE media_id = ?', i)) del('media_links', x);
        clearAll('persons', 'photo_id', i);
        del('media', i);
      } else if (e === 'labels') {
        clearAll('persons', 'label_id', i);
        clearAll('families', 'label_id', i);
        del('labels', i);
      } else {
        del(e, i);
      }
    };
    if (!Object.hasOwn(ENTITIES, entity)) throw httpError(404, 'Unbekannte Entität: {entity}', { entity: String(entity) });
    cascade(entity, id);
    return removed;
  }

  /**
   * Eigenen Ort/Quelle/Medium „löschen“, den auch (für das Mitglied) verborgene Datensätze verwenden: nicht löschen –
   * das veränderte fremde Daten –, sondern nur die übergebenen eigenen Verwendungen lösen (clear: [[entity, id, spalte]]
   * Verweis leeren, drop: [[entity, id]] Datensatz löschen) und den Besitz aufgeben (created_by leeren). Alles mit
   * Vorher/Nachher protokolliert („Rückgängig“ möglich). Rückgabe wie remove(): IDs je Entität.
   */
  detach(entity, id, { clear = [], drop = [] } = {}) {
    if (!OWNED.has(entity)) throw httpError(404, 'Unbekannte Entität: {entity}', { entity: String(entity) });
    const removed = { [entity]: [id] };
    for (const [e, i, col] of clear) {
      if (REFS[e]?.[col] !== entity || this.get(e, i)?.[col] !== id) continue; // nur echte Verweise auf diesen Datensatz
      this.update(e, i, { [col]: null });
    }
    for (const [e, i] of drop) {
      if (!OWNED.has(e)) continue;
      for (const [k, ids] of Object.entries(this.remove(e, i))) (removed[k] ||= []).push(...ids);
    }
    const before = this.get(entity, id);
    if (before?.created_by != null) {
      this.db.prepare(`UPDATE ${entity} SET created_by = NULL, updated_at = ? WHERE id = ?`).run(now(), id);
      this.version++;
      this.log('update', entity, id, before, this.get(entity, id));
    }
    return removed;
  }

  wipe() {
    for (const e of Object.keys(ENTITIES)) this.db.exec(`DELETE FROM ${e}`);
    this.db.exec("DELETE FROM settings WHERE key IN ('start_person')");
    this.version++;
  }

  // ---------- Änderungsprotokoll ----------

  /** Benutzer, der in created_by eingetragen wird */
  owner() {
    return this.ctx ? this.ctx.owner : this.actor;
  }

  /** Lesbare Kurzbeschreibung einer Protokollzeile */
  summary(entity, row) {
    const label = ENTITY_LABEL[entity] || entity;
    if (!row) return label;
    const p = id => (id ? this.get('persons', id) : null);
    let text = '';
    if (entity === 'persons') text = personName(row);
    else if (entity === 'events') text = `${row.type}${row.date ? ' ' + row.date : ''}`;
    else if (entity === 'names') text = [row.first_name, row.last_name].filter(Boolean).join(' ');
    else if (entity === 'families') text = [p(row.man_id), p(row.woman_id)].filter(Boolean).map(personName).join(' & ');
    else if (entity === 'children') text = personName(p(row.child_id));
    else if (entity === 'citations') text = (row.source_id && this.get('sources', row.source_id)?.title) || '';
    else if (entity === 'media_links') text = (row.media_id && this.get('media', row.media_id)?.title) || '';
    else if (entity === 'settings') text = Object.keys(row).map(k => SETTING_LABEL[k] || k).join(', ');
    else text = row.title || row.name || '';
    return text ? `${label}: ${text}` : label;
  }

  /** Bezugsdatensatz für die Anzeige (Ereignisse/Namen → Person bzw. Familie) */
  ownerOf(entity, id, row) {
    if (entity === 'events' || entity === 'names') return row?.person_id || row?.family_id || id;
    if (entity === 'children') return row?.child_id || id;
    if (entity === 'citations' || entity === 'media_links') return row?.person_id || row?.family_id || row?.event_id || id;
    return id;
  }

  log(action, entity, id, before, after) {
    const row = after || before;
    const ctx = this.ctx || {};
    this.db.prepare(`INSERT INTO changes (ts, action, entity, entity_id, summary, user_id, batch_id, "before", "after", note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(now(), action, entity, this.ownerOf(entity, id, row), this.summary(entity, row) + (ctx.suffix || ''),
        ctx.userId ?? this.actor ?? null, ctx.batchId || randomUUID(),
        before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, ctx.note || null);
  }

  /**
   * Autosave beim Tippen: Folgt die Änderung unmittelbar auf die eigene letzte am selben Textfeld (jüngste Zeile des ganzen
   * Protokolls, allein in ihrem Vorgang, höchstens TYPING_GAP alt), wird diese Zeile fortgeschrieben statt je Buchstabe eine
   * neue. „before“ bleibt der Stand vor dem Tippen – ein Rückgängig führt genau dorthin. false = bitte eigene Zeile.
   */
  extendLog(entity, id, col, before, saved) {
    if (!TYPED.has(col) || !this.ctx?.userId || this.ctx.suffix) return false;
    const r = this.db.prepare('SELECT * FROM changes ORDER BY id DESC LIMIT 1').get();
    if (!r || r.action !== 'update' || r.entity !== entity || r.user_id !== this.ctx.userId || r.undone_at || r.summary.endsWith(UNDO_SUFFIX)) return false;
    if (!(Date.now() - Date.parse(r.ts) <= TYPING_GAP)) return false;
    const a = parseJSON(r.after), b = parseJSON(r.before);
    if (a?.id !== id || !b || !sameRow(a, before)) return false;
    if (Object.keys(a).some(k => k !== 'updated_at' && k !== col && !sameVal(a[k], b[k]))) return false; // betraf (auch) anderes
    if (sameVal(saved[col], b[col])) return false; // wieder beim Ausgangstext – eigene Zeile statt eines Eintrags ohne Unterschied
    if (this.batchRows(r.batch_id).length !== 1) return false;
    this.db.prepare('UPDATE changes SET ts = ?, summary = ?, "after" = ? WHERE id = ?').run(now(), this.summary(entity, saved), JSON.stringify(saved), r.id);
    return true;
  }

  /** Wer hat eines dieser Felder zuletzt geändert? Benutzer-ID oder null (Hinweis bei gleichzeitigem Bearbeiten). */
  lastEditor(entity, id, fields) {
    const rows = this.db.prepare(`SELECT user_id, "before", "after" FROM changes WHERE entity = ? AND action IN ('create', 'update') ORDER BY id DESC LIMIT 300`).all(entity);
    for (const r of rows) {
      const a = parseJSON(r.after), b = parseJSON(r.before);
      if (a?.id === id && fields.some(k => !sameVal(a[k], b?.[k]))) return r.user_id;
    }
    return null;
  }

  logRaw(action, entity, summary) {
    const ctx = this.ctx || {};
    this.db.prepare('INSERT INTO changes (ts, action, entity, entity_id, summary, user_id, batch_id) VALUES (?, ?, ?, NULL, ?, ?, ?)')
      .run(now(), action, entity, summary, ctx.userId ?? this.actor ?? null, ctx.batchId || randomUUID());
  }

  /** Protokoll, neueste zuerst; before = ID-Cursor für weitere Seiten. Inkl. Benutzername und „rückgängig möglich“; vom KI-Zugang mit ki: true, dem Namen des Schlüssels und seiner Begründung (note). */
  changes(limit = 200, before = null) {
    const sql = `SELECT c.*, coalesce(u.name, k.name) AS user_name, u.email AS user_email, k.name AS ki FROM changes c
      LEFT JOIN users u ON u.id = c.user_id LEFT JOIN ki_keys k ON k.id = c.user_id`;
    const rows = before != null
      ? this.db.prepare(`${sql} WHERE c.id < ? ORDER BY c.id DESC LIMIT ?`).all(before, limit)
      : this.db.prepare(`${sql} ORDER BY c.id DESC LIMIT ?`).all(limit);
    const ok = new Map();
    return rows.map(({ ki, note, ...r }) => {
      if (!ok.has(r.batch_id)) ok.set(r.batch_id, this.canUndo(r.batch_id));
      const row = { ...r, ...(ki ? { ki: true } : {}), ...(note ? { note } : {}), user_name: r.user_name || (r.user_id ? 'Gelöschter Benutzer' : null), before: parseJSON(r.before), after: parseJSON(r.after), can_undo: ok.get(r.batch_id) };
      // Gelöschtes Medium: Datei schon endgültig gelöscht? (dann kein „Rückgängig“ und kein Löschknopf mehr)
      if (r.entity === 'media' && r.action === 'delete') row.file_purged = this.isPurged(row.before?.file);
      return row;
    });
  }

  batchRows(batchId) {
    return this.db.prepare('SELECT * FROM changes WHERE batch_id = ? ORDER BY id').all(String(batchId));
  }

  /** Grund (Meldung aus UNDO_FAIL), warum eine Protokollzeile nicht mehr zum aktuellen Stand passt – oder null. key = Einstellungsname. */
  staleReason(r, key) {
    if (r.action === 'repoint') return null; // hängt nur Verweise zurück, die noch auf die Zielperson zeigen
    const before = parseJSON(r.before), after = parseJSON(r.after);
    if (r.entity === 'settings') {
      const cur = this.settings();
      const keys = key ? [key] : Object.keys(after || {});
      return keys.every(k => (cur[k] ?? null) === (after?.[k] ?? null)) ? null : UNDO_FAIL.changed;
    }
    const id = (after || before)?.id;
    const cur = id ? this.get(r.entity, id) : null;
    // Medium, dessen Datei endgültig gelöscht wurde: nicht ohne Datei wiederherstellen
    if (r.entity === 'media' && before && ['file', 'thumb'].some(k => before[k] && !sameVal(before[k], cur?.[k]) && this.isPurged(before[k]))) return UNDO_FAIL.purged;
    if (r.action === 'delete') return cur ? UNDO_FAIL.recreated : null;
    if (!cur) return UNDO_FAIL.deleted;
    return sameRow(cur, after) ? null : UNDO_FAIL.changed;
  }

  /** Schnelle Prüfung für die Liste: passt jeder betroffene Datensatz noch zum Stand nach dem Batch? */
  canUndo(batchId) {
    if (!batchId) return false;
    const rows = this.batchRows(batchId);
    if (!rows.length || rows.some(r => r.undone_at || !undoable(r))) return false;
    const last = new Map(); // je Datensatz bzw. Einstellung die letzte Änderung im Batch
    for (const r of rows) {
      if (r.entity === 'settings') for (const k of Object.keys(parseJSON(r.after) || {})) last.set(`settings:${k}`, [r, k]);
      else if (r.action === 'repoint') last.set(`repoint:${r.id}`, [r]);
      else last.set(`${r.entity}:${(parseJSON(r.after) || parseJSON(r.before))?.id}`, [r]);
    }
    for (const [r, k] of last.values()) if (this.staleReason(r, k)) return false;
    return true;
  }

  /** Datensatz, der noch auf (entity, id) verweist – als Bezeichnung, sonst null */
  inboundRef(entity, id) {
    for (const [src, refs] of Object.entries(REFS)) {
      for (const [col, target] of Object.entries(refs)) {
        if (target === entity && this.db.prepare(`SELECT 1 FROM ${src} WHERE ${col} = ? LIMIT 1`).get(id)) return ENTITY_LABEL[src];
      }
    }
    return null;
  }

  /** Eine Protokollzeile umkehren (innerhalb von undo). Wirft 409 bei Konflikt mit späteren Änderungen. */
  revert(r) {
    const before = parseJSON(r.before), after = parseJSON(r.after);
    // {summary} bleibt der gespeicherte deutsche Kurztext – der Server übersetzt beim Senden bekannte Teile (lib/i18n.mjs)
    const fail = (msg, label) => httpError(409, msg, { summary: r.summary, ...(label ? { label } : {}) });
    const e = r.entity;
    const stale = this.staleReason(r);
    if (stale) throw fail(stale);
    if (r.action === 'repoint') {
      // Zugänge zurück auf die (wiederhergestellte) Person – nur Verweise, die noch auf die Zielperson zeigen
      const from = after?.person_id, to = before?.person_id;
      if (typeof from !== 'string' || typeof to !== 'string') return;
      const back = { users: [], rules: [] };
      for (const x of after.refs?.users || []) {
        if (!['person_id', 'start_person_id'].includes(x?.col)) continue;
        if (this.db.prepare(`UPDATE users SET ${x.col} = ?, updated_at = ? WHERE id = ? AND ${x.col} = ?`).run(to, now(), String(x.id), from).changes) back.users.push(x);
      }
      for (const rid of after.refs?.rules || []) {
        if (this.db.prepare('UPDATE profile_rules SET root_person_id = ? WHERE id = ? AND root_person_id = ?').run(to, String(rid), from).changes) back.rules.push(rid);
      }
      for (const pid of after.refs?.hints || []) {
        if (this.db.prepare('UPDATE profiles SET hint_person_id = ? WHERE id = ? AND hint_person_id = ?').run(to, String(pid), from).changes) (back.hints ||= []).push(pid);
      }
      this.version++;
      const n = back.users.length + back.rules.length + (back.hints?.length || 0);
      this.logRepoint(from, to, back, `Zugänge zurückgehängt (${n} Verweis${n === 1 ? '' : 'e'})`);
      return;
    }
    if (e === 'settings') {
      this.setSettings(before || {});
      return;
    }
    const id = (after || before).id;
    const cur = this.get(e, id);
    if (r.action === 'create') {
      const ref = this.inboundRef(e, id);
      if (ref) throw fail(UNDO_FAIL.linked, ref);
      this.db.prepare(`DELETE FROM ${e} WHERE id = ?`).run(id);
      this.version++;
      this.log('delete', e, id, cur, null);
      return;
    }
    // update/delete: alten Stand zurückschreiben – Verweise müssen noch existieren
    const row = { ...before };
    for (const [col, target] of Object.entries(REFS[e] || {})) {
      const v = row[col];
      if (v == null || (cur && sameVal(cur[col], v)) || this.get(target, v)) continue;
      if (SOFT_REFS.has(`${e}.${col}`)) row[col] = null;
      else throw fail(UNDO_FAIL.refGone, ENTITY_LABEL[target]);
    }
    const cols = Object.keys(row).filter(k => k !== 'id' && this.columns(e).has(k));
    if (r.action === 'update') {
      this.db.prepare(`UPDATE ${e} SET ${cols.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...cols.map(k => row[k]), id);
      this.version++;
      this.log('update', e, id, cur, this.get(e, id));
    } else {
      const all = ['id', ...cols];
      this.db.prepare(`INSERT INTO ${e} (${all.join(',')}) VALUES (${all.map(() => '?').join(',')})`).run(id, ...cols.map(k => row[k]));
      this.version++;
      this.log('create', e, id, null, this.get(e, id));
    }
  }

  /**
   * Alle Änderungen eines Batches in umgekehrter Reihenfolge zurücknehmen – ganz oder gar nicht. seen = Zeit der jüngsten
   * Zeile, wie der Benutzer sie gesehen hat: Wurde der Eintrag seither fortgeschrieben (extendLog), nähme „Rückgängig“ auch
   * Ungesehenes zurück → 409. Fehlt der Wert (vor einem Update geöffnete Seite), wird nicht geprüft.
   */
  undo(batchId, userId, seen) {
    const rows = this.batchRows(batchId);
    if (!rows.length) throw httpError(404, 'Änderung nicht gefunden');
    if (rows.some(r => r.undone_at)) throw httpError(409, 'Diese Änderung wurde bereits rückgängig gemacht.');
    if (rows.some(r => !undoable(r))) throw httpError(409, 'Diese Änderung kann nicht rückgängig gemacht werden (Import oder Eintrag aus einer älteren Version).');
    const last = rows[rows.length - 1];
    if (seen != null && seen !== last.ts) throw httpError(409, UNDO_FAIL.extended, { summary: last.summary });
    return this.tx(() => {
      for (const r of [...rows].reverse()) this.revert(r);
      this.db.prepare('UPDATE changes SET undone_at = ? WHERE batch_id = ?').run(now(), String(batchId));
      return { ok: true, undone: rows.length, batch_id: this.ctx.batchId };
    }, { userId, suffix: UNDO_SUFFIX });
  }

  // ---------- Benutzer ----------

  countUsers() {
    return this.db.prepare('SELECT count(*) n FROM users').get().n;
  }

  users() {
    return this.db.prepare("SELECT * FROM users ORDER BY role = 'admin' DESC, name COLLATE NOCASE, email").all();
  }

  user(id) {
    return id ? this.db.prepare('SELECT * FROM users WHERE id = ?').get(String(id)) || null : null;
  }

  userByEmail(email) {
    return email ? this.db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase()) || null : null;
  }

  createUser(u) {
    const id = randomUUID(), ts = now();
    this.db.prepare(`INSERT INTO users (id, email, name, role, password_hash, status, person_id, start_person_id, can_export, created_at, updated_at, lang)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, String(u.email).trim().toLowerCase(), u.name || '', u.role || 'viewer',
      u.password_hash || null, u.status || 'invited', u.person_id || null, u.start_person_id || null, u.can_export ? 1 : 0, ts, ts, u.lang || null);
    this.version++;
    return this.user(id);
  }

  /** Nur bekannte Spalten; last_login_at allein ändert weder updated_at noch den Datenstand. */
  updateUser(id, fields) {
    const keys = USER_COLS.filter(k => k in fields);
    if (!keys.length) return this.user(id);
    const vals = keys.map(k => (k === 'can_export' ? (fields[k] ? 1 : 0) : k === 'email' ? String(fields[k]).trim().toLowerCase() : fields[k] ?? null));
    const touch = keys.some(k => k !== 'last_login_at');
    if (('role' in fields && fields.role !== 'admin') || ('status' in fields && fields.status !== 'active')) this.revokeKeys({ by: id });
    this.db.prepare(`UPDATE users SET ${keys.map(k => `${k} = ?`).join(', ')}${touch ? ', updated_at = ?' : ''} WHERE id = ?`)
      .run(...vals, ...(touch ? [now()] : []), String(id));
    if (touch) this.version++;
    return this.user(id);
  }

  deleteUser(id) {
    this.revokeKeys({ by: id });
    for (const t of ['grants', 'sessions', 'tokens', 'user_profiles']) this.db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(String(id));
    this.db.prepare('DELETE FROM users WHERE id = ?').run(String(id));
    this.version++;
  }

  // ---------- KI-Zugang (lib/ki.mjs) & Zugriffsprotokoll ----------

  kiKey(id) {
    return id ? this.db.prepare('SELECT * FROM ki_keys WHERE id = ?').get(String(id)) || null : null;
  }

  /**
   * Schlüssel widerrufen: einen (id) oder alle, die ein Administrator angelegt hat (by: gelöscht, gesperrt, herabgestuft). Die Zeile
   * bleibt ohne Prüfsumme stehen, damit das Änderungsprotokoll den Namen noch kennt.
   */
  revokeKeys({ id = null, by = null }) {
    return this.db.prepare('UPDATE ki_keys SET hash = NULL, awake_until = NULL WHERE hash IS NOT NULL AND (id = ? OR created_by = ?)')
      .run(id == null ? null : String(id), by == null ? null : String(by)).changes;
  }

  /** Abgelaufene KI-Schlüssel endgültig ausschalten. */
  sleepKeys() {
    this.db.prepare('UPDATE ki_keys SET awake_until = NULL WHERE awake_until <= ?').run(now());
  }

  /** Zugriff vermerken (ohne Suchtext und Namen). kind und detail sind feste Kennwörter, n = Anzahl der Personen oder Änderungen. */
  logAccess(kind, { userId = null, keyId = null, ip = '', detail = '', n = null } = {}) {
    this.db.prepare('INSERT INTO accesses (ts, kind, user_id, key_id, ip, detail, n) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(now(), kind, userId, keyId, String(ip || '').slice(0, 100), String(detail || '').slice(0, 200), n);
  }

  /** Zugriffe, neueste zuerst; before = ID-Cursor für weitere Seiten. */
  accesses(limit = 200, before = null) {
    return this.db.prepare(`SELECT a.*, u.name AS user_name, k.name AS key_name FROM accesses a LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN ki_keys k ON k.id = a.key_id WHERE a.id < ? ORDER BY a.id DESC LIMIT ?`).all(before ?? Number.MAX_SAFE_INTEGER, limit);
  }

  // ---------- Rollen (was jemand darf) ----------

  roles() {
    return this.db.prepare(`SELECT r.*, (SELECT count(*) FROM users u WHERE u.role = r.id) AS users FROM roles r ORDER BY sort, name`).all();
  }

  role(id) {
    return id ? this.db.prepare('SELECT * FROM roles WHERE id = ?').get(String(id)) || null : null;
  }

  saveRole(id, r) {
    const ts = now();
    const caps = ROLE_CAPS.map(k => (r[k] ? 1 : 0));
    if (id && this.role(id)) {
      this.db.prepare(`UPDATE roles SET name = ?, description = ?, ${ROLE_CAPS.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(r.name, r.description || '', ...caps, ts, String(id));
    } else {
      id = randomUUID();
      this.db.prepare(`INSERT INTO roles (id, name, description, builtin, ${ROLE_CAPS.join(', ')}, sort, created_at, updated_at) VALUES (?, ?, ?, 0, ${ROLE_CAPS.map(() => '?').join(', ')}, 40, ?, ?)`)
        .run(id, r.name, r.description || '', ...caps, ts, ts);
    }
    this.version++;
    return this.role(id);
  }

  deleteRole(id) {
    this.db.prepare('DELETE FROM roles WHERE id = ? AND builtin = 0').run(String(id));
    this.version++;
  }

  // ---------- Profile (was jemand sieht) ----------

  profiles() {
    const rules = this.db.prepare('SELECT * FROM profile_rules ORDER BY sort, rowid').all();
    const users = this.db.prepare('SELECT up.profile_id, u.id, u.name, u.email FROM user_profiles up JOIN users u ON u.id = up.user_id ORDER BY u.name').all();
    return this.db.prepare('SELECT * FROM profiles ORDER BY name').all().map(({ hint_person_id, ...p }) => ({
      ...p, ...(hint_person_id ? { hint_person_id } : {}),
      rules: rules.filter(r => r.profile_id === p.id).map(({ profile_id, sort, ...r }) => r),
      users: users.filter(u => u.profile_id === p.id).map(({ profile_id, ...u }) => u),
    }));
  }

  profile(id) {
    return this.profiles().find(p => p.id === String(id)) || null;
  }

  /** Profil anlegen/ändern; rules ersetzt die Regeln vollständig (Werte bereits geprüft). hint_person_id: undefined = unverändert, null = aus. */
  saveProfile(id, { name, description = '', rules, hint_person_id }) {
    const ts = now();
    if (id && this.db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(String(id))) {
      this.db.prepare('UPDATE profiles SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(name, description, ts, String(id));
    } else {
      id = randomUUID();
      this.db.prepare('INSERT INTO profiles (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, name, description, ts, ts);
    }
    if (hint_person_id !== undefined) this.db.prepare('UPDATE profiles SET hint_person_id = ? WHERE id = ?').run(hint_person_id, id);
    if (rules) {
      this.db.prepare('DELETE FROM profile_rules WHERE profile_id = ?').run(id);
      const st = this.db.prepare('INSERT INTO profile_rules (id, profile_id, root_person_id, scope, up, down, partners, hide_living, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      rules.forEach((g, i) => st.run(randomUUID(), id, g.root_person_id ?? null, g.scope, g.up ?? 0, g.down ?? null, g.partners ? 1 : 0, g.hide_living ? 1 : 0, i));
    }
    this.version++;
    return this.profile(id);
  }

  deleteProfile(id) {
    this.db.prepare('DELETE FROM user_profiles WHERE profile_id = ?').run(String(id));
    this.db.prepare('DELETE FROM profile_rules WHERE profile_id = ?').run(String(id));
    this.db.prepare('DELETE FROM profiles WHERE id = ?').run(String(id));
    this.version++;
  }

  /** Freier Profilname: base, sonst „base (2)“, „base (3)“ … (Groß-/Kleinschreibung egal). */
  freeProfileName(base) {
    const taken = new Set(this.db.prepare('SELECT name FROM profiles').all().map(r => String(r.name).toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`;
  }

  profilesOf(userId) {
    return this.db.prepare('SELECT p.id, p.name FROM user_profiles up JOIN profiles p ON p.id = up.profile_id WHERE up.user_id = ? ORDER BY p.name').all(String(userId));
  }

  /** Profile eines Benutzers vollständig ersetzen (IDs bereits geprüft). */
  setUserProfiles(userId, ids) {
    this.db.prepare('DELETE FROM user_profiles WHERE user_id = ?').run(String(userId));
    const st = this.db.prepare('INSERT OR IGNORE INTO user_profiles (user_id, profile_id) VALUES (?, ?)');
    for (const pid of ids) st.run(String(userId), String(pid));
    this.version++;
  }

  /** Alle Regeln aus den Profilen eines Benutzers (für den Zugriff), je Regel mit der Hinweis-Person ihres Profils. */
  rulesFor(userId) {
    return this.db.prepare(`SELECT r.*, p.hint_person_id FROM user_profiles up JOIN profile_rules r ON r.profile_id = up.profile_id
      JOIN profiles p ON p.id = r.profile_id
      WHERE up.user_id = ? ORDER BY r.profile_id, r.sort`).all(String(userId));
  }

  /** Regeln, deren Bezugsperson es nicht (mehr) gibt (z. B. nach GEDCOM-Import mit neuen IDs). */
  brokenRules() {
    return this.db.prepare(`SELECT r.*, p.name AS profile_name FROM profile_rules r JOIN profiles p ON p.id = r.profile_id
      WHERE r.scope != 'all' AND (r.root_person_id IS NULL OR r.root_person_id NOT IN (SELECT id FROM persons))`).all();
  }

  /**
   * Verweise auf Person `from` (z. B. ein zusammengeführtes Duplikat) auf `to` umhängen: „Das bin ich“, Startperson,
   * Bezugsperson von Profil-Regeln, Hinweis-Person von Profilen. Protokolliert im laufenden Batch (action „repoint“), damit „Rückgängig“ des
   * Zusammenführens die Zugänge zurückhängt. Gibt die Anzahl der geänderten Verweise zurück.
   */
  repointPerson(from, to) {
    const ts = now();
    from = String(from); to = String(to);
    const refs = { users: [], rules: [] };
    for (const r of this.db.prepare('SELECT id FROM profile_rules WHERE root_person_id = ?').all(from)) refs.rules.push(r.id);
    this.db.prepare('UPDATE profile_rules SET root_person_id = ? WHERE root_person_id = ?').run(to, from);
    const hints = this.db.prepare('SELECT id FROM profiles WHERE hint_person_id = ?').all(from).map(r => r.id);
    if (hints.length) refs.hints = hints;
    this.db.prepare('UPDATE profiles SET hint_person_id = ? WHERE hint_person_id = ?').run(to, from);
    for (const col of ['person_id', 'start_person_id']) {
      for (const r of this.db.prepare(`SELECT id FROM users WHERE ${col} = ?`).all(from)) refs.users.push({ id: r.id, col });
      this.db.prepare(`UPDATE users SET ${col} = ?, updated_at = ? WHERE ${col} = ?`).run(to, ts, from);
    }
    const n = refs.users.length + refs.rules.length + hints.length;
    if (n) {
      this.version++;
      this.logRepoint(from, to, refs, `Zugänge nach Zusammenführen umgehängt (${n} Verweis${n === 1 ? '' : 'e'})`);
    }
    return n;
  }

  /** Protokollzeile für umgehängte Zugänge – nur Personen-IDs und betroffene Verweise, keine Benutzerdaten. */
  logRepoint(from, to, refs, summary) {
    const ctx = this.ctx || {};
    this.db.prepare(`INSERT INTO changes (ts, action, entity, entity_id, summary, user_id, batch_id, "before", "after")
      VALUES (?, 'repoint', 'users', NULL, ?, ?, ?, ?, ?)`)
      .run(now(), summary + (ctx.suffix || ''), ctx.userId ?? this.actor ?? null, ctx.batchId || randomUUID(),
        JSON.stringify({ person_id: from }), JSON.stringify({ person_id: to, refs }));
  }

  // ---------- Sitzungen & Tokens (IDs sind SHA-256-Hashes, nie die Klartext-Tokens) ----------

  createSession({ id, user_id, expires_at, user_agent = '', ip = '' }) {
    const ts = now();
    this.db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, user_id, ts, expires_at, ts, String(user_agent).slice(0, 300), String(ip).slice(0, 100));
    this.seen(user_id, ts);
  }

  session(id) {
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(String(id)) || null;
  }

  touchSession(id, expires_at, ip) {
    const ts = now();
    this.db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ?, ip = ? WHERE id = ?').run(ts, expires_at, String(ip || '').slice(0, 100), id);
    const s = this.session(id);
    if (s) this.seen(s.user_id, ts);
  }

  /** „Zuletzt aktiv“ am Benutzer vermerken – ohne updated_at/Datenstand (sonst würden alle Caches verworfen). */
  seen(userId, ts = now()) {
    this.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)').run(ts, String(userId), ts);
  }

  /** Jüngste Aktivität je Benutzer: Vermerk am Benutzer bzw. jüngste Sitzung (ältere Datenbanken). Map user_id → ISO-Zeit. */
  lastSeenAll() {
    const out = new Map();
    const put = (id, ts) => { if (ts && (!out.has(id) || out.get(id) < ts)) out.set(id, ts); };
    for (const r of this.db.prepare('SELECT id, last_seen_at FROM users').all()) put(r.id, r.last_seen_at);
    for (const r of this.db.prepare('SELECT user_id, max(last_seen_at) AS ts FROM sessions GROUP BY user_id').all()) put(r.user_id, r.ts);
    return out;
  }

  deleteSession(id) {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(String(id));
  }

  /** Alle Sitzungen eines Benutzers beenden (optional außer der aktuellen). */
  deleteSessions(userId, exceptId = null) {
    return this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?').run(String(userId), exceptId).changes;
  }

  sessionCount(userId) {
    return this.db.prepare('SELECT count(*) n FROM sessions WHERE user_id = ? AND expires_at > ?').get(String(userId), now()).n;
  }

  createToken({ id, user_id, kind, expires_at, created_by = null }) {
    this.db.prepare('INSERT INTO tokens (id, user_id, kind, expires_at, used_at, created_by, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)')
      .run(id, user_id, kind, expires_at, created_by, now());
  }

  token(id) {
    return this.db.prepare('SELECT * FROM tokens WHERE id = ?').get(String(id)) || null;
  }

  /** Einmalig einlösen: true nur für den ersten Aufruf. */
  useToken(id) {
    return this.db.prepare('UPDATE tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now(), String(id)).changes === 1;
  }

  /** Offene Tokens eines Benutzers entwerten (z. B. nach Passwortwechsel oder neuer Einladung). */
  invalidateTokens(userId, kind = null) {
    if (kind) this.db.prepare('UPDATE tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL').run(now(), String(userId), kind);
    else this.db.prepare('UPDATE tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now(), String(userId));
  }

  /** Neuestes offenes Token einer Art (für die Benutzerliste: „Einladung gültig bis …“). */
  openToken(userId, kind) {
    return this.db.prepare('SELECT expires_at, created_at FROM tokens WHERE user_id = ? AND kind = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1')
      .get(String(userId), kind) || null;
  }

  // ---------- Uploads von Mitgliedern (Besitz, Kontingent, Aufräumen – überlebt Neustarts) ----------

  addUpload(file, userId, size) {
    this.db.prepare('INSERT OR REPLACE INTO uploads (file, user_id, size, linked, created_at) VALUES (?, ?, ?, 0, ?)').run(String(file), String(userId), Math.max(0, Math.trunc(size) || 0), now());
  }

  upload(file) {
    return this.db.prepare('SELECT * FROM uploads WHERE file = ?').get(String(file)) || null;
  }

  uploadsOf(userId) {
    return this.db.prepare('SELECT * FROM uploads WHERE user_id = ?').all(String(userId));
  }

  /** Nie verknüpfte Uploads, die älter als `before` sind (Kandidaten zum Löschen). */
  staleUploads(before) {
    return this.db.prepare('SELECT * FROM uploads WHERE linked = 0 AND created_at < ?').all(before);
  }

  markUploadLinked(file) {
    this.db.prepare('UPDATE uploads SET linked = 1 WHERE file = ?').run(String(file));
  }

  /** Verweist eine protokollierte Medien-Zeile auf die Datei (z. B. ein gelöschtes Medium, das „Rückgängig“ zurückholt)? */
  fileInChanges(file) {
    const key = fileKey(file);
    if (!key) return false;
    const pat = `%${key.replace(/[\\%_]/g, c => `\\${c}`)}%`;
    const rows = this.db.prepare(`SELECT "before", "after" FROM changes WHERE entity = 'media'
      AND (lower("before") LIKE ? ESCAPE '\\' OR lower("after") LIKE ? ESCAPE '\\')`).all(pat, pat);
    return rows.some(r => [r.before, r.after].some(j => { const m = parseJSON(j); return !!m && [m.file, m.thumb].some(f => f && fileKey(f) === key); }));
  }

  dropUpload(file) {
    this.db.prepare('DELETE FROM uploads WHERE file = ?').run(String(file));
  }

  // ---------- Endgültig gelöschte Mediendateien (nur auf Wunsch eines Administrators) ----------

  change(id) {
    const r = this.db.prepare('SELECT * FROM changes WHERE id = ?').get(Number(id));
    return r ? { ...r, before: parseJSON(r.before), after: parseJSON(r.after) } : null;
  }

  isPurged(file) {
    const key = fileKey(file);
    return !!key && !!this.db.prepare('SELECT 1 FROM purged_files WHERE file = ?').get(key);
  }

  /** Datei als endgültig gelöscht vermerken: „Rückgängig“ lehnt danach alles ab, was sie zurückbrächte. */
  markPurged(file, userId) {
    this.db.prepare('INSERT OR IGNORE INTO purged_files (file, user_id, created_at) VALUES (?, ?, ?)').run(fileKey(file), userId ?? null, now());
    this.dropUpload(file);
  }

  /** Abgelaufene Sitzungen löschen, Tokens 30 Tage nach Ablauf, Zugriffe nach ACCESS_DAYS. */
  purgeExpired() {
    const t = now();
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(t);
    this.db.prepare('DELETE FROM tokens WHERE expires_at < ?').run(new Date(Date.now() - 30 * 864e5).toISOString());
    this.db.prepare('DELETE FROM accesses WHERE ts < ?').run(new Date(Date.now() - ACCESS_DAYS * 864e5).toISOString());
    this.db.prepare('DELETE FROM ki_seen WHERE at < ?').run(new Date(Date.now() - 864e5).toISOString());
    this.sleepKeys();
  }

  /** Datenbank prüfen (PRAGMA quick_check) → true, wenn in Ordnung. */
  quickCheck() {
    try { return Object.values(this.db.prepare('PRAGMA quick_check').get() || {})[0] === 'ok'; } catch { return false; }
  }

  /** Schließen beim Herunterfahren: WAL in die Hauptdatei übernehmen, dann schließen. */
  close() {
    if (this.closed) return;
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* z. B. noch offene Leser */ }
    this.db.close();
    this.closed = true;
  }
}

/**
 * Datenbankfehler, die nicht an der Anfrage liegen: 'busy' (ein anderer Prozess schreibt gerade), 'full' (Platte voll),
 * sonst null. Auch für Dateifehler (ENOSPC beim Hochladen).
 */
export function dbTrouble(e) {
  if (e?.code === 'ENOSPC') return 'full';
  if (e?.code !== 'ERR_SQLITE_ERROR') return null;
  const c = e.errcode & 0xff; // ohne die erweiterten Kennungen (z. B. SQLITE_BUSY_SNAPSHOT)
  return c === 5 || c === 6 ? 'busy' : c === 13 ? 'full' : null;
}

/** Fehler mit HTTP-Status. message = deutscher Text = Übersetzungsschlüssel, params = Platzhalter ({name} …). */
export function httpError(status, message, params) {
  const e = new Error(message);
  e.status = status;
  if (params) e.params = params;
  return e;
}
