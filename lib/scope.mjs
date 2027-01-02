// Berechtigungs-Engine: Wer sieht und bearbeitet welche Personen?
// Rein funktional – kein DB-Zugriff. Grundlage ist ein Datensatz wie db.all() (inkl. created_by-Spalten).
// Vertrag: docs/PERMISSIONS.md.
//
//   computeAccess(user, grants, data)  → { all, admin, visible, editable, anonymized, root, … }
//   filterTree(data, access, user)     → Datensatz wie db.all(), gefiltert/anonymisiert (Admin: unverändert)
//   mediaFileAllowed(filtered, rel)    → darf /media/<rel> ausgeliefert werden?
//   checkOp(ctx, op)                   → wirft 403 „Diese Änderung ist nicht möglich.“
//   finishBatch(ctx)                   → Prüfungen am Ende eines Mitglieds-Batches (wirft 403)
//   previewGrant(grant, data)          → { count, sample, anonymized }
//   hiddenBehind(access)               → { Person: Anzahl } für den Hinweis „(+ n weitere Personen)“, nur mit Schalter im Profil
//
// Zusätzlich (additiv): normalizeGrant(), permsOf(), treePerm(), livingSet().
// Eigener Haushalt (Rollenrecht caps.household): Familien, in denen „Das bin ich“ Partner ist, sowie Ehepartner und
// Kinder darin werden bearbeitbar (access.household). Fotos von Vorfahren: eigene Medien dürfen mit sichtbaren,
// verstorbenen, nicht bearbeitbaren Personen verknüpft werden (access.mediaLinkable). Siehe docs/PERMISSIONS.md.
// KI-Zugang (lib/ki.mjs): rechnet mit einem eigenen Benutzer (user.ki, nie Administrator) und denselben Funktionen; dazu kiData(),
// kiGrants() und in checkOp die festen Grenzen kiOnly(). Nur dort gibt es „Lebende nur mit Namen“ (NAMES_ONLY → access.sealed).
import { livingSet } from '../public/js/living.js';
import { N_ } from '../public/js/i18n.js';
export { livingSet };

// Meldungen sind deutsche Übersetzungsschlüssel – der Server übersetzt sie beim Senden in die Sprache der Anfrage.
export const DENIED = N_('Diese Änderung ist nicht möglich.');
/**
 * Grenze des eigenen Haushalts (nur ohne Bearbeiten-Recht): die Familie löschen, einen Partner austragen/ersetzen oder
 * ein nicht selbst eingetragenes Kind entfernen. Wird nur geworfen, wenn die Familie sichtbar und bearbeitbar ist und
 * bevor Prüfungen laufen, die von verborgenen Datensätzen abhängen – die Meldung verrät also nichts Verborgenes.
 */
export const HOUSEHOLD_LIMIT = N_('Familien auflösen, Partner austragen und Kinder entfernen kann in deinem Haushalt nur der Administrator.');
/**
 * Eltern bleiben ohne Bearbeiten-Recht nur lesbar: eine Person mit sichtbarer, nicht selbst eingetragener Elternfamilie
 * keiner weiteren Familie als Kind zuordnen und sie nicht aus einer fremd angelegten Elternfamilie lösen oder umhängen.
 * Entschieden nur nach Sichtbarem (verborgene Eltern: lockedParents mit neutraler Meldung).
 */
export const PARENTS_LIMIT = N_('Eine Person anderen Eltern zuordnen oder von ihren Eltern lösen kannst du nicht selbst – sende dafür eine Korrektur.');
const denyParents = () => { throw httpError(403, PARENTS_LIMIT); };
export const SCOPES = ['branch', 'descendants', 'ancestors', 'person', 'all'];
/** Name anonymisierter Personen (gespeichert/gefiltert deutsch; GET /api/tree zeigt ihn in der Sprache der Anfrage). */
export const ANON_NAME = N_('Lebende Person');
/** Tabellen, die ein Mitglied (gefiltert) erhält – alles andere (users, grants, changes …) nie. */
export const TREE_ENTITIES = ['persons', 'families', 'children', 'events', 'places', 'names', 'media', 'media_links', 'sources', 'citations', 'todos', 'labels'];

// Pflege-/Stiefkinder zählen nicht zur Verwandtschaft (keine Ausweitung über sie); adoptiert schon.
const NO_EXPAND = new Set(['foster', 'step']);

function httpError(status, message, params) {
  const e = new Error(message);
  e.status = status;
  if (params) e.params = params;
  return e;
}
const deny = () => { throw httpError(403, DENIED); };
const denyHousehold = () => { throw httpError(403, HOUSEHOLD_LIMIT); };
const truthy = v => v === true || (v != null && v !== '' && v !== false && Number(v) !== 0 && !Number.isNaN(Number(v)));
const sameId = (a, b) => a != null && b != null && a !== '' && String(a) === String(b);
const has = (v) => v != null && v !== '';
/** Generationen-Grenze: null/leer = unbegrenzt. */
const limit = v => (v === null || v === undefined || v === '' ? Infinity : Math.max(0, Math.trunc(Number(v)) || 0));

// ---------- Graph ----------

/** Eltern/Kinder (ohne Pflege/Stief), Partner und Familien-Mitglieder aus dem Datensatz. */
function buildGraph(data) {
  const persons = new Map((data.persons || []).map(p => [p.id, p]));
  const families = new Map((data.families || []).map(f => [f.id, f]));
  const parents = new Map(); // Kind → [Elternteil]
  const kids = new Map(); // Elternteil → [Kind]
  const partners = new Map(); // Person → Set(Partner)
  const famKids = new Map(); // Familie → [Kind] (alle Zuordnungen)
  const add = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const f of families.values()) {
    if (f.man_id && f.woman_id && f.man_id !== f.woman_id) {
      if (!partners.has(f.man_id)) partners.set(f.man_id, new Set());
      if (!partners.has(f.woman_id)) partners.set(f.woman_id, new Set());
      partners.get(f.man_id).add(f.woman_id);
      partners.get(f.woman_id).add(f.man_id);
    }
  }
  for (const c of data.children || []) {
    const f = families.get(c.family_id);
    if (!f || !c.child_id) continue;
    add(famKids, f.id, c.child_id);
    if (NO_EXPAND.has(c.relation)) continue;
    for (const p of [f.man_id, f.woman_id]) {
      if (!p || p === c.child_id) continue;
      add(parents, c.child_id, p);
      add(kids, p, c.child_id);
    }
  }
  return { persons, families, parents, kids, partners, famKids };
}

/** Vorfahren von R bis `up` Generationen: Map Person → Generation (R = 0). */
function ancestorsGen(R, up, G) {
  const gen = new Map([[R, 0]]);
  let frontier = [R];
  for (let g = 1; g <= up && frontier.length; g++) {
    const next = [];
    for (const id of frontier) {
      for (const p of G.parents.get(id) || []) {
        if (gen.has(p)) continue;
        gen.set(p, g);
        next.push(p);
      }
    }
    frontier = next;
  }
  return gen;
}

/** Nachkommen ab Startpersonen (Map Person → Ebene relativ zu R), bis Ebene `maxLevel`. Kleinste Ebene gewinnt (Ahnenschwund). */
function descend(start, maxLevel, G) {
  const best = new Map(start);
  const queue = [...start.keys()].sort((a, b) => best.get(a) - best.get(b));
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const nl = best.get(id) + 1;
    if (nl > maxLevel) continue;
    for (const c of G.kids.get(id) || []) {
      const old = best.get(c);
      if (old === undefined || nl < old) { best.set(c, nl); queue.push(c); }
    }
  }
  return new Set(best.keys());
}

/** Kern-Ausschnitt einer Freigabe (ohne Partner). null = alle Personen. */
function grantCore(grant, G) {
  if (grant.scope === 'all') return null;
  const R = grant.root_person_id;
  if (!R || !G.persons.has(R)) return new Set();
  const up = limit(grant.up), down = limit(grant.down);
  switch (grant.scope) {
    case 'person': return new Set([R]);
    case 'ancestors': return new Set(ancestorsGen(R, up, G).keys());
    case 'descendants': return descend(new Map([[R, 0]]), down, G);
    case 'branch': {
      const anc = ancestorsGen(R, up, G);
      return descend(new Map([...anc].map(([id, g]) => [id, -g])), down, G);
    }
    default: return new Set();
  }
}

// ---------- KI-Zugang ----------

/** Wert von hide_living: Lebende mit Namen, Geschlecht und Verwandtschaft zeigen, alles Übrige an ihnen ist versiegelt (access.sealed). */
const NAMES_ONLY = 2;
/** Freigabe je Stufe: 1 = Lebende verborgen, 2 = nur ihre Namen, 3 = alles. */
export const kiGrants = level => [{ scope: 'all', hide_living: level === 3 ? 0 : level === 2 ? NAMES_ONLY : 1 }];
/** Datenbestand, mit dem der KI-Zugang rechnet: in jeder Stufe ohne als privat markierte Personen. privatePartner: Hat eine der Familien darin einen? */
export function kiData(data) {
  const d = dropPrivate(data), asIs = new Set(data.families || []);
  return d === data ? d : { ...d, privatePartner: d.families.some(f => !asIs.has(f)) };
}
/** Der KI-Zugang darf niemanden für verstorben erklären: Sonst würden Namen und Angaben Lebender für alle sichtbar, denen sie verborgen sind. */
export const STILL_LIVING = N_('Danach gälte jemand als verstorben, der bisher als lebend gilt. Das entscheidet ein Mensch: Es geht nur als Vorschlag oder von Hand in der App. Es wurde nichts gespeichert.');

const KI_NAMES = ['first_name', 'last_name', 'name_prefix', 'name_suffix', 'nickname', 'gender'];
/** Was der KI-Zugang anlegen und ändern darf. new = Felder beim Anlegen, set = Felder beim Ändern, fill = nur, solange leer. */
const KI_FIELDS = {
  persons: { new: KI_NAMES, set: KI_NAMES },
  names: { new: ['person_id', 'type', 'first_name', 'last_name'], set: ['type', 'first_name', 'last_name'] },
  events: { new: ['person_id', 'family_id', 'type', 'date', 'place_id'], set: ['type', 'date', 'place_id'] },
  families: { new: ['man_id', 'woman_id', 'rel_type'], set: [], fill: ['man_id', 'woman_id'] },
  children: { new: ['family_id', 'child_id', 'relation', 'sort'], set: [] },
  places: { new: ['name', 'county', 'state', 'country'], set: [] },
};
/** Leer, auch auf Umwegen: nur Satzzeichen oder „Geschlecht unbekannt“. */
const blank = (k, v) => !/[\p{L}\p{N}]/u.test(String(v ?? '')) || (k === 'gender' && v === 'U');
/**
 * Feste Grenzen des KI-Zugangs, zusätzlich zu allen anderen Prüfungen: nie löschen, nichts leeren, belegte Verbindungen (Partner,
 * Eltern) nicht ersetzen und keine zweiten Eltern eintragen, niemanden zum Kind seiner Nachkommen machen, bestehende Orte nicht ändern
 * (sie gehören allen Ereignissen), nur die Felder oben. Versiegelte Angaben Lebender bleiben unangetastet.
 * Die Ablehnung darf nichts Verborgenes verraten, sie hängt deshalb nur von dem ab, was die KI ohnehin sieht.
 */
function kiOnly(ctx, kind, entity, id, data, { get, snap }) {
  const f = KI_FIELDS[entity], keys = Object.keys(data), sealed = pid => !!ctx.access.sealed?.has(pid), { G } = snap;
  if (!f || kind === 'delete') deny();
  const row = kind === 'update' ? get(entity, id) : null;
  if (kind === 'create' ? keys.some(k => !f.new.includes(k)) : !row || keys.some(k => (!f.set.includes(k) && !(f.fill?.includes(k) && !has(row[k]))) || (blank(k, data[k]) && !blank(k, row[k])))) deny();
  // Familie mit freiem Platz: Er kann in Wahrheit mit einer privaten Person besetzt sein. Gibt es so etwas im Stammbaum, sind alle solchen
  // Familien zu, denn eine Ablehnung nur bei der einen verriete sie.
  const fam = G.families.get(entity === 'families' ? id : data.family_id);
  if (snap.data.privatePartner && fam && !(has(fam.man_id) && has(fam.woman_id))) deny();
  // Vorfahren, so weit die KI sie sieht (über Verborgene hinweg verriete die Ablehnung deren Verwandtschaft)
  const shown = { parents: { get: x => (ctx.access.anonymized?.has(x) ? [] : G.parents.get(x)) } };
  const above = (pid, kid) => has(pid) && ancestorsGen(pid, Infinity, shown).has(kid);
  if (entity === 'families' && row && (G.famKids.get(id) || []).some(kid => above(data.man_id, kid) || above(data.woman_id, kid))) deny();
  if (entity === 'children') {
    const other = [...(snap.data.children || []), ...createdOf(ctx, 'children').map(x => get('children', x))], of = get('families', data.family_id);
    if (other.some(c => sameId(c?.child_id, data.child_id)) || above(of?.man_id, data.child_id) || above(of?.woman_id, data.child_id)) deny();
  }
  if (entity === 'names' && row && 'type' in data && sealed(row.person_id)) deny(); // die Art steht dort nicht immer richtig (filterTree)
  if (entity === 'events') {
    const r = row || data, of = get('families', r.family_id);
    if (!sealed(r.person_id) && !sealed(of?.man_id) && !sealed(of?.woman_id)) return;
    // Nicht nur dieselbe Art: Sonst verriete die Antwort, welche Ereignisse es gibt
    if (row || (snap.data.events || []).some(e => sameId(e.person_id, r.person_id) || sameId(e.family_id, r.family_id))) deny();
  }
}

// ---------- Freigaben ----------

/** Prüft/vereinheitlicht eine Freigabe (für Speichern & Vorschau). Wirft 400 bei Unsinn. */
export function normalizeGrant(g = {}, data = null) {
  if (!g || typeof g !== 'object') throw httpError(400, 'Ungültige Freigabe');
  const scope = g.scope ?? 'branch';
  if (!SCOPES.includes(scope)) throw httpError(400, 'Ungültiger Ausschnitt');
  const access = g.access ?? 'read';
  if (access !== 'read' && access !== 'edit') throw httpError(400, 'Ungültiges Recht');
  // Nur Text als Bezugsperson – Listen/Objekte nicht still per String() umdeuten
  if (has(g.root_person_id) && typeof g.root_person_id !== 'string') throw httpError(400, 'Ungültige Bezugsperson');
  const root =scope === 'all' ? null : (has(g.root_person_id) ? String(g.root_person_id) : null);
  if (scope !== 'all' && !root) throw httpError(400, 'Bezugsperson fehlt');
  if (root && data && !(data.persons || []).some(p => p.id === root)) throw httpError(400, 'Bezugsperson nicht gefunden');
  const gen = (v, def) => {
    if (v === undefined) return def;
    if (v === null || v === '') return null;
    const n = Math.trunc(Number(v));
    if (!Number.isFinite(n) || n < 0 || n > 99) throw httpError(400, 'Ungültige Generationenzahl');
    return n;
  };
  return {
    root_person_id: root,
    scope,
    up: scope === 'branch' || scope === 'ancestors' ? gen(g.up, 3) : 0,
    down: scope === 'branch' || scope === 'descendants' ? gen(g.down, null) : 0,
    partners: g.partners === undefined ? 1 : (truthy(g.partners) ? 1 : 0),
    access,
    hide_living: truthy(g.hide_living) ? 1 : 0,
  };
}

function emptyAccess() {
  return {
    all: false, admin: false, visible: new Set(), editable: new Set(), anonymized: new Set(), root: null,
    expanded: new Set(), canAdd: false, canUpload: false, families: new Set(), editableFamilies: new Set(),
    household: null, mediaLinkable: new Set(),
  };
}

/** Rollenrechte als einheitliches Objekt (null = alte Freigaben ohne Rolle). household = „Eigenen Haushalt bearbeiten“. */
const capsObj = c => (c && typeof c === 'object'
  ? { edit: !!c.edit, add: !!c.add, upload: !!c.upload, export: !!c.export, household: !!c.household }
  : null);

const firstVisible = (cands, visible) => cands.find(id => has(id) && visible.has(id)) ?? null;

/**
 * Sichtbare/bearbeitbare/anonymisierte Personen eines Benutzers.
 * user.caps = Rechte der Rolle {edit, add, upload, export}; ohne caps gilt das alte Verhalten (Bearbeiten-Freigabe ⇒ anlegen).
 * „Lebende ausblenden“ gilt auch für Bearbeiten-Freigaben: anonymisierte Personen sind nie bearbeitbar.
 * Zusätzliche Felder (additiv zum Vertrag): expanded (Personen, deren Verwandtschaft im Ausschnitt liegt),
 * canAdd/canUpload, families/editableFamilies (Familien-IDs), household ({ families, persons } oder null, siehe
 * householdOf), mediaLinkable (Personen, mit denen eigene Fotos verknüpft werden dürfen, siehe finish).
 */
export function computeAccess(user, grants, data, opts = {}) {
  const persons = data?.persons || [];
  if (!user || user.status === 'disabled') return finish(emptyAccess(), data);
  const allIds = new Set(persons.map(p => p.id));
  if (user.role === 'admin') {
    const acc = emptyAccess();
    Object.assign(acc, {
      all: true, admin: true, visible: allIds, editable: allIds, expanded: allIds, canAdd: true, canUpload: true,
      root: firstVisible([user.start_person_id, data?.settings?.start_person, persons[0]?.id], allIds),
    });
    acc.families = new Set((data?.families || []).map(f => f.id));
    acc.editableFamilies = acc.families;
    return acc;
  }

  const G = buildGraph(data);
  const caps = user.caps && typeof user.caps === 'object' ? user.caps : null;
  const plain = new Set(); // sichtbar mit Daten
  const hideCand = new Set(); // sichtbar nur über „Lebende ausblenden“
  const editable = new Set(), expanded = new Set();
  const editHide = new Set(); // bearbeitbar, sofern nicht anonymisiert
  const nameOnly = new Set(); // Lebende darunter nur mit Namen (KI-Zugang)
  let all = false, canAdd = false;
  const mine = (grants || []).filter(g => g && (!has(g.user_id) || !has(user.id) || sameId(g.user_id, user.id)));
  for (const g of mine) {
    const edit = g.access === 'edit';
    const names = Number(g.hide_living) === NAMES_ONLY, hide = !names && truthy(g.hide_living);
    if (edit) canAdd = true;
    const core = g.scope === 'all' ? allIds : grantCore(g, G);
    if (g.scope === 'all') all = true;
    const vis = new Set(core);
    if (g.scope !== 'all' && (g.partners === undefined || g.partners === null || truthy(g.partners))) {
      for (const id of core) for (const q of G.partners.get(id) || []) vis.add(q);
    }
    for (const id of core) expanded.add(id);
    for (const id of vis) { (hide ? hideCand : plain).add(id); if (names) nameOnly.add(id); }
    if (edit) for (const id of core) (hide ? editHide : editable).add(id); // Partner bleiben nur lesbar
  }
  // „Das bin ich“ und selbst angelegte Personen: immer sichtbar; bearbeitbar, wenn die Rolle bearbeiten oder ergänzen darf
  const own = persons.filter(p => sameId(p.created_by, user.id)).map(p => p.id);
  if (has(user.person_id) && allIds.has(user.person_id)) own.push(user.person_id);
  const ownEditable = !caps || !!caps.edit || !!caps.add;
  for (const id of own) { plain.add(id); expanded.add(id); if (ownEditable) editable.add(id); }

  const visible = new Set([...plain, ...hideCand]);
  const onlyHidden = [...hideCand].filter(id => !plain.has(id) && !editable.has(id));
  const anonymized = onlyHidden.length ? livingSet(onlyHidden, data, opts) : new Set();
  for (const id of editHide) if (!anonymized.has(id)) editable.add(id);
  if (caps) canAdd = !!caps.add;

  const acc = {
    all, admin: false, visible, editable, anonymized, expanded, canAdd,
    ...(nameOnly.size ? { sealed: livingSet(nameOnly, data, opts) } : {}),
    ...(user.ki ? { living: livingSet(allIds, data, opts) } : {}), // für assertScopeKept, in jeder Stufe
    // Rechte der Rolle (null = alte Freigaben ohne Rolle) – checkOp prüft damit unabhängig vom übergebenen Benutzer
    caps: capsObj(caps),
    // Hochladen nur zusammen mit Bearbeiten oder Ergänzen: Fotos werden immer mit bearbeitbaren Personen verknüpft
    canUpload: caps ? !!caps.upload && (!!caps.edit || !!caps.add) : editable.size > 0,
    root: firstVisible([
      user.start_person_id, user.person_id, ...mine.map(g => g.root_person_id),
      ...(all ? [data?.settings?.start_person] : []), persons.find(p => visible.has(p.id))?.id,
    ], visible),
  };
  // Hinweis auf Verborgene: im Profil gewählte Person (profiles.hint_person_id) – fehlt ohne Schalter ganz, nie an „Lebende Person“
  const hint = [...new Set(mine.map(g => g.hint_person_id))].filter(id => allIds.has(id) && visible.has(id) && !anonymized.has(id));
  if (hint.length) acc.hint = hint;
  return finish(acc, data, G, user, opts);
}

/** Ab so vielen Verborgenen steht der Hinweis da: „+ 1“ verriete einen verborgenen Partner oder ein verborgenes Kind (Text dazu in users.js). */
export const HINT_MIN = 5;
/**
 * Wie viele Personen liegen hinter den im Profil gewählten Personen (access.hint)? Gezählt wird, wen man von dort aus über
 * Eltern, Geschwister, Partner und Kinder erreicht, ohne an jemandem vorbeizukommen, den das Mitglied sieht – jede Person
 * einmal. Als privat markierte zählen nicht mit, auch nicht ihre Partner und Kinder, die man nur über sie erreicht; Pflege- und
 * Stiefkinder ebenso wenig. → { Person: Anzahl }, nur ab HINT_MIN. Herausgegeben wird nur diese Zahl (GET /api/tree, perm.hidden).
 */
export function hiddenBehind(acc) {
  const out = {};
  if (!acc?.hint) return out;
  const { G, data, uid } = acc._snap;
  const members = new Map(), asChild = new Map(), asPartner = new Map();
  const add = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const f of G.families.values()) for (const p of [f.man_id, f.woman_id]) if (p) { add(members, f.id, p); add(asPartner, p, f.id); }
  for (const c of data.children || []) {
    // Nichts darf zählen, was das Mitglied selbst einstellen kann, sonst läse es am Unterschied ab, wer über welche Familie
    // erreicht wird: weder selbst eingetragene Eltern noch, in einer sichtbaren Familie, die Art der Beziehung (leiblich, Pflege …)
    const shown = acc.visible.has(c.child_id);
    if (shown && has(uid) && sameId(c.created_by, uid)) continue;
    if (NO_EXPAND.has(c.relation) && !(shown && acc.families.has(c.family_id))) continue;
    add(members, c.family_id, c.child_id);
    add(asChild, c.child_id, c.family_id);
  }
  for (const start of acc.hint) {
    const seen = new Set([start]), done = new Set();
    let n = 0;
    for (const id of seen) { // wächst beim Durchlaufen
      // Die gewählte Person gilt hier nie als privat: Auch das darf ein Mitglied womöglich selbst ankreuzen (eigener Haushalt)
      const priv = id !== start && truthy(G.persons.get(id).is_private);
      if (id !== start && !priv) n++;
      for (const f of [...(asChild.get(id) || []), ...(priv ? [] : asPartner.get(id) || [])]) {
        if (done.has(f)) continue;
        done.add(f);
        for (const m of members.get(f) || []) if (G.persons.has(m) && !acc.visible.has(m)) seen.add(m);
      }
    }
    if (n >= HINT_MIN) out[start] = n;
  }
  return out;
}

/**
 * Eigener Haushalt (nur mit Rollenrecht caps.household und Bearbeiten oder Ergänzen): P = „Das bin ich“ (sichtbar,
 * nicht anonymisiert). families = sichtbare Familien, in denen P Mann oder Frau ist – ohne anonymisierten und ohne
 * verborgenen Partner. persons = zusätzlich bearbeitbare Personen: der andere Partner und die Kinder dieser Familien,
 * sofern sichtbar und nicht anonymisiert. Nicht mitgezählt werden Verknüpfungen, die der Benutzer selbst hergestellt
 * hat (Partner in selbst angelegten Familien, selbst eingetragene Kind-Zuordnungen): sonst machte „vorhandene Person
 * als Partner/Kind wählen“ beliebige sichtbare Personen bearbeitbar (das verhindert zwar assertScopeKept, aber dann
 * schlüge schon das Verknüpfen fehl). Selbst angelegte Personen sind ohnehin bearbeitbar. null = Regel nicht aktiv.
 */
function householdOf(acc, data, user, D) {
  const c = acc.caps;
  const P = user?.person_id;
  if (!c?.household || !(c.edit || c.add) || !has(P) || !acc.visible.has(P) || acc.anonymized.has(P)) return null;
  const okPerson = id => has(id) && !sameId(id, P) && acc.visible.has(id) && !acc.anonymized.has(id);
  const mine = r => has(user.id) && sameId(r?.created_by, user.id);
  const families = new Set(), persons = new Set();
  for (const f of data.families || []) {
    if (!sameId(f.man_id, P) && !sameId(f.woman_id, P)) continue;
    if (!D.families.has(f.id) || D.famAnon.has(f.id)) continue;
    if ([f.man_id, f.woman_id].some(id => has(id) && !acc.visible.has(id))) continue;
    families.add(f.id);
    if (!mine(f)) {
      const other = sameId(f.man_id, P) ? f.woman_id : f.man_id;
      if (okPerson(other)) persons.add(other);
    }
  }
  for (const ch of data.children || []) {
    if (families.has(ch.family_id) && !mine(ch) && okPerson(ch.child_id)) persons.add(ch.child_id);
  }
  for (const id of persons) if (acc.editable.has(id)) persons.delete(id); // nur, was erst der Haushalt freischaltet
  return { families, persons };
}

/**
 * Lebend nach dem, was das Mitglied selbst sieht: livingSet nur über sichtbare Ereignisse, Familien und
 * Kind-Zuordnungen – damit z. B. „verstorben“ (Fotos von Vorfahren) nichts über verborgene Kinder verrät.
 * Selbst angelegte Datensätze zählen nicht mit: Sonst machte eine selbst angelegte Scheinehe (bzw. ein Scheinkind)
 * mit altem Datum eine lebende Person „verstorben“ – Foto anhängen, Scheinehe löschen, Foto bleibt an der Lebenden.
 */
function livingVisible(ids, data, acc, D, user, opts) {
  const mine = r => has(user?.id) && sameId(r?.created_by, user.id);
  const fams = new Map((data.families || []).map(f => [f.id, f]));
  const persons = new Map((data.persons || []).map(p => [p.id, p]));
  const vis = {
    events: (data.events || []).filter(e => D.events.has(e.id) && !mine(e) && !(has(e.family_id) && mine(fams.get(e.family_id)))
      && !(has(e.person_id) && mine(persons.get(e.person_id)))),
    families: (data.families || []).filter(f => D.families.has(f.id) && !mine(f)),
    children: (data.children || []).filter(c => D.families.has(c.family_id) && acc.visible.has(c.child_id) && !mine(c)
      && !mine(fams.get(c.family_id)) && !mine(persons.get(c.child_id))),
  };
  return livingSet(ids, vis, opts);
}

/** Abgeleitete Mengen (Familien, Ereignisse, Orte …) + Schnappschuss für checkOp anhängen. */
function finish(acc, data, G = buildGraph(data || {}), user = null, opts = {}) {
  const D = derive(data || {}, acc, user, G);
  acc.families = D.families;
  // Eigener Haushalt: Ehepartner und Kinder werden bearbeitbar (vor editableFamilies – Bearbeiter zählen sie mit)
  acc.household = householdOf(acc, data || {}, user, D);
  for (const id of acc.household?.persons || []) acc.editable.add(id);
  // Wie famEditable in checkOp: ohne Bearbeiten-Recht nur selbst angelegte Familien und die des eigenen Haushalts;
  // selbst angelegte Kinder machen eine fremde Familie nicht bearbeitbar (sonst genügte ein eingehängtes Dummy-Kind)
  const capEdit = !acc.caps || acc.caps.edit;
  const mine = r => has(user?.id) && sameId(r?.created_by, user.id);
  acc.editableFamilies = new Set([...D.families].filter(fid => {
    const f = G.families.get(fid);
    if (!f || D.famAnon.has(fid)) return false;
    if ([f.man_id, f.woman_id].some(p => p && !acc.visible.has(p))) return false;
    const ownFam = mine(f);
    if (!capEdit && !ownFam) return !!acc.household?.families.has(fid);
    const kids = (G.famKids.get(fid) || []).filter(k => ownFam || !mine(G.persons.get(k)));
    return [f.man_id, f.woman_id, ...kids].some(p => p && acc.editable.has(p));
  }));
  // Sichtbare Personen mit verborgener Elternfamilie (z. B. an der Generationen-Grenze): keine weiteren Eltern
  // anlegen lassen, sonst entstehen doppelte Väter/Mütter im Gesamtbaum
  acc.lockedParents = new Set();
  for (const c of data?.children || []) if (acc.visible.has(c.child_id) && !D.families.has(c.family_id)) acc.lockedParents.add(c.child_id);
  // Fotos von Vorfahren: mit Hochladen-Recht eigene Medien an sichtbare, nicht anonymisierte, nicht bearbeitbare und
  // (nach den sichtbaren Daten) verstorbene Personen hängen – nur als Medien-Zuordnung, nie als Profilbild
  acc.mediaLinkable = new Set();
  if (!acc.admin && acc.canUpload) {
    const cand = [...acc.visible].filter(id => !acc.anonymized.has(id) && !acc.editable.has(id));
    const living = livingVisible(cand, data || {}, acc, D, user, opts);
    for (const id of cand) if (!living.has(id)) acc.mediaLinkable.add(id);
  }
  // Für checkOp: Schnappschuss der Beziehungen (nicht aufzählbar, damit JSON-Ausgaben schlank bleiben)
  Object.defineProperty(acc, '_snap', { value: { G, D, data: data || {}, uid: user?.id }, enumerable: false });
  return acc;
}

/** Welche Familien, Ereignisse, Orte, Quellen, Medien sind für diesen Ausschnitt sichtbar? */
function derive(data, acc, user, G) {
  const { visible, anonymized, sealed } = acc;
  const expanded = acc.expanded || visible;
  const uid = user?.id;
  const personOk = id => visible.has(id) && !anonymized.has(id) && !sealed?.has(id);
  const families = new Set(), famAnon = new Set(), famSealed = new Set(), famHiddenChild = new Set();
  for (const f of data.families || []) {
    const slots = [f.man_id, f.woman_id].filter(Boolean);
    const kids = G.famKids.get(f.id) || [];
    // Sichtbar, wenn ein Partner zum Ausschnitt gehört (nicht nur „Partner von …“), beide Partner sichtbar sind
    // oder die Familie gar keine Partner hat und ein Kind sichtbar ist. Familien verborgener Eltern entfallen ganz.
    const ok = slots.some(p => expanded.has(p) && visible.has(p))
      || (slots.length === 2 && slots.every(p => visible.has(p)))
      || (!slots.length && kids.some(k => visible.has(k)));
    if (!ok) continue;
    families.add(f.id);
    if (slots.some(p => anonymized.has(p))) famAnon.add(f.id);
    if (sealed && slots.some(p => sealed.has(p))) famSealed.add(f.id);
    if (kids.some(k => !visible.has(k))) famHiddenChild.add(f.id);
  }
  const famOk = id => families.has(id) && !famAnon.has(id) && !famSealed.has(id);
  const events = new Set();
  for (const ev of data.events || []) {
    const refs = [];
    if (has(ev.person_id)) refs.push(personOk(ev.person_id));
    if (has(ev.family_id)) refs.push(famOk(ev.family_id));
    if (refs.length && refs.every(Boolean)) events.add(ev.id);
  }
  const ownerOk = r => {
    const refs = [];
    if (has(r.person_id)) refs.push(personOk(r.person_id));
    if (has(r.family_id)) refs.push(famOk(r.family_id));
    if (has(r.event_id)) refs.push(events.has(r.event_id));
    return refs.length > 0 && refs.every(Boolean);
  };
  const mediaIds = new Set((data.media || []).map(m => m.id));
  const citations = new Set((data.citations || []).filter(ownerOk).map(c => c.id));
  const mediaLinks = new Set((data.media_links || []).filter(l => mediaIds.has(l.media_id) && ownerOk(l)).map(l => l.id));
  const media = new Set();
  for (const l of data.media_links || []) if (mediaLinks.has(l.id)) media.add(l.media_id);
  for (const p of data.persons || []) if (has(p.photo_id) && personOk(p.id) && mediaIds.has(p.photo_id)) media.add(p.photo_id);
  const places = new Set(), sources = new Set();
  for (const ev of data.events || []) if (events.has(ev.id) && has(ev.place_id)) places.add(ev.place_id);
  for (const c of data.citations || []) if (citations.has(c.id)) sources.add(c.source_id);
  // Selbst angelegte Orte/Quellen/Medien bleiben sichtbar, auch wenn (noch) nichts darauf verweist
  if (has(uid)) {
    for (const [key, set] of [['places', places], ['sources', sources], ['media', media]]) {
      for (const r of data[key] || []) if (sameId(r.created_by, uid)) set.add(r.id);
    }
  }
  return { families, famAnon, famSealed, famHiddenChild, events, citations, mediaLinks, media, places, sources };
}

// ---------- Filter ----------

/** Leerer Datensatz für eine anonymisierte Person – bewusst nur bekannte Spalten. */
function anonRow(p) {
  return {
    id: p.id, first_name: ANON_NAME, last_name: '', name_prefix: '', name_suffix: '', nickname: '',
    gender: p.gender || 'U', is_private: 0, bookmarked: 0, label_id: null, photo_id: null, notes: '',
    gedcom_id: null, ext_id: null, created_at: null, updated_at: null, created_by: null, anonymized: 1,
  };
}

/**
 * Datensatz für einen Benutzer. Admin: unverändert. Mitglied: nur der Ausschnitt – jede Spur verborgener
 * Personen entfällt (IDs in Familien, Kinder-Zuordnungen, Ereignisse, Orte, Quellen, Medien, To-Dos, Einstellungen).
 */
export function filterTree(data, access, user) {
  if (access?.admin) return data;
  const out = Object.fromEntries(TREE_ENTITIES.map(e => [e, []]));
  out.settings = { tree_name: data?.settings?.tree_name ?? '', start_person: '' };
  if (!access || !data) return out;
  const uid = user?.id;
  const G = buildGraph(data);
  // Selbst angelegte Personen sind immer sichtbar – auch wenn access älter ist als der Datensatz
  const visible = new Set(access.visible);
  const expanded = new Set(access.expanded || access.visible);
  for (const p of data.persons || []) if (has(uid) && sameId(p.created_by, uid)) { visible.add(p.id); expanded.add(p.id); }
  const anonymized = new Set([...(access.anonymized || [])].filter(id => !(access.editable?.has(id))));
  const sealed = access.sealed;
  const D = derive(data, { visible, anonymized, expanded, sealed }, user, G);
  // created_by fremder Benutzer verrät, dass es weitere Benutzer gibt → nur die eigene Kennung bleibt stehen
  const scrub = r => ('created_by' in r ? { ...r, created_by: has(uid) && sameId(r.created_by, uid) ? r.created_by : null } : { ...r });
  const pick = (key, set) => (data[key] || []).filter(r => set.has(r.id)).map(scrub);
  const types = new Map(); // versiegelt: nur, welche Arten von Ereignissen es gibt
  if (sealed) for (const e of data.events || []) for (const id of [e.person_id, e.family_id]) if (has(id)) types.set(id, [...(types.get(id) || []), e.type]);

  out.persons = (data.persons || []).filter(p => visible.has(p.id)).map(p => {
    if (anonymized.has(p.id)) return anonRow(p);
    const r = scrub(p);
    if (sealed?.has(p.id)) Object.assign(r, { photo_id: null, notes: '', label_id: null, sealed: { types: types.get(p.id) || [], notes: has(p.notes) } });
    if (has(r.photo_id) && !D.media.has(r.photo_id)) r.photo_id = null;
    return r;
  });
  out.families = (data.families || []).filter(f => D.families.has(f.id)).map(f => {
    const r = scrub(f);
    if (r.man_id && !visible.has(r.man_id)) r.man_id = null;
    if (r.woman_id && !visible.has(r.woman_id)) r.woman_id = null;
    // Anonymisiertes oder versiegeltes Paar: kein Beziehungsstatus (z. B. „geschieden“), kein Etikett, keine Zeitstempel
    if (D.famSealed.has(f.id)) r.sealed = { types: types.get(f.id) || [], notes: has(f.notes) };
    if (D.famAnon.has(f.id) || D.famSealed.has(f.id)) Object.assign(r, { rel_type: 'unknown', notes: '', label_id: null, gedcom_id: null, ext_id: null, created_at: null, updated_at: null });
    return r;
  });
  out.children = (data.children || []).filter(c => D.families.has(c.family_id) && visible.has(c.child_id)).map(c => {
    const r = scrub(c);
    // Kind oder Eltern anonymisiert: keine Art der Beziehung (adoptiert/Pflege/Stief) und keine Zeitstempel
    if (anonymized.has(c.child_id) || D.famAnon.has(c.family_id)) Object.assign(r, { relation: 'natural', created_at: null, updated_at: null });
    return r;
  });
  out.events = pick('events', D.events);
  // Versiegelt: Wie die Art der Kind-Zuordnung bleibt auch „Adoptivname“ verborgen
  out.names = (data.names || []).filter(n => visible.has(n.person_id) && !anonymized.has(n.person_id)).map(n => (sealed?.has(n.person_id) && n.type === 'adoptive' ? { ...scrub(n), type: 'other' } : scrub(n)));
  out.citations = pick('citations', D.citations);
  out.media_links = pick('media_links', D.mediaLinks);
  out.media = pick('media', D.media);
  out.places = pick('places', D.places);
  out.sources = pick('sources', D.sources);
  out.todos = (data.todos || []).filter(t => has(uid) && sameId(t.created_by, uid)).map(t => {
    const r = scrub(t);
    if (r.person_id && !visible.has(r.person_id)) r.person_id = null;
    if (r.family_id && !D.families.has(r.family_id)) r.family_id = null;
    return r;
  });
  out.labels = (data.labels || []).map(scrub);
  out.settings.start_person = firstVisible([access.root, out.persons[0]?.id], visible) || '';
  return out;
}

/**
 * Datensatz ohne als privat markierte Personen („Privat (nicht exportieren)“) – für den JSON-Export der Mitglieder und den
 * Kalender. Mit ihnen entfällt alles, was an ihnen hängt (Ereignisse, Namen, Zuordnungen, Quellenangaben, To-Dos sowie
 * Orte, Quellen und Medien, die sonst niemand nutzt). Eine Familie mit privatem Partner bleibt wie im GEDCOM-Export nur
 * als Verbindung zu ihren übrigen Kindern: ohne Ereignisse, Status und Notizen.
 */
export function dropPrivate(data) {
  const priv = new Set((data.persons || []).filter(p => truthy(p.is_private)).map(p => p.id));
  if (!priv.size) return data;
  const all = e => data[e] || [];
  const kids = new Set(all('children').filter(c => !priv.has(c.child_id)).map(c => c.family_id));
  const redacted = f => priv.has(f.man_id) || priv.has(f.woman_id);
  const open = new Set(); // Familien mit Ereignissen und Belegen
  const families = [];
  for (const f of all('families')) {
    if (!redacted(f)) {
      if (!has(f.man_id) && !has(f.woman_id) && !kids.has(f.id)) continue;
      open.add(f.id);
      families.push(f);
    } else if (kids.has(f.id)) {
      const keep = id => (priv.has(id) ? null : id);
      families.push({ ...f, man_id: keep(f.man_id), woman_id: keep(f.woman_id), rel_type: 'unknown', notes: '', label_id: null });
    }
  }
  const famIds = new Set(families.map(f => f.id));
  const ownerOk = r => !priv.has(r.person_id) && (!has(r.family_id) || open.has(r.family_id));
  const persons = all('persons').filter(p => !priv.has(p.id));
  const events = all('events').filter(ownerOk);
  const evIds = new Set(events.map(e => e.id));
  const attached = r => ownerOk(r) && (!has(r.event_id) || evIds.has(r.event_id));
  const citations = all('citations').filter(attached), mediaLinks = all('media_links').filter(attached);
  // Orte, Quellen, Medien: nur weglassen, was vorher benutzt wurde und jetzt nicht mehr
  const unused = (before, after) => { const now = new Set(after.filter(has)); return new Set(before.filter(id => has(id) && !now.has(id))); };
  const col = (rows, k) => rows.map(r => r[k]);
  const goneMedia = unused([...col(all('media_links'), 'media_id'), ...col(all('persons'), 'photo_id')], [...col(mediaLinks, 'media_id'), ...col(persons, 'photo_id')]);
  const goneSources = unused(col(all('citations'), 'source_id'), col(citations, 'source_id'));
  const gonePlaces = unused(col(all('events'), 'place_id'), col(events, 'place_id'));
  return {
    ...data, persons, families, events, citations, media_links: mediaLinks,
    children: all('children').filter(c => !priv.has(c.child_id) && famIds.has(c.family_id)),
    names: all('names').filter(n => !priv.has(n.person_id)),
    media: all('media').filter(m => !goneMedia.has(m.id)),
    sources: all('sources').filter(x => !goneSources.has(x.id)),
    places: all('places').filter(x => !gonePlaces.has(x.id)),
    todos: all('todos').filter(ownerOk),
    settings: { ...data.settings, ...(priv.has(data.settings?.start_person) ? { start_person: '' } : {}) },
  };
}

const fileSets = new WeakMap();
const normFile = s => String(s || '').replace(/^\.?\/+/, '').replace(/^media\//, '');
/** Vergleichsschlüssel für Dateinamen: Groß-/Kleinschreibung und Unicode-Form egal (macOS/APFS unterscheidet sie nicht). */
const fileKey = s => normFile(s).normalize('NFC').toLowerCase();

/**
 * Gespeicherter Dateiname (relativ zu media/) eines sichtbaren Mediums, das zu /media/<rel> passt – sonst null.
 * Der Server liefert dann genau diese Datei aus, nicht den angefragten Pfad (keine Umwege über Groß-/Kleinschreibung).
 */
export function mediaFileName(filteredData, relPath) {
  if (!filteredData || typeof relPath !== 'string' || !relPath) return null;
  let rel = relPath;
  if (rel.includes('%')) { try { rel = decodeURIComponent(rel); } catch { return null; } }
  if (rel.includes('\0') || rel.includes('\\') || rel.split('/').includes('..')) return null;
  if (!normFile(rel)) return null;
  let map = fileSets.get(filteredData);
  if (!map) {
    map = new Map();
    for (const m of filteredData.media || []) {
      for (const f of [m.file, m.thumb]) {
        const n = f && normFile(f);
        if (n && !n.includes('\0') && !n.includes('\\') && !n.split('/').includes('..') && !map.has(fileKey(n))) map.set(fileKey(n), n);
      }
    }
    fileSets.set(filteredData, map);
  }
  return map.get(fileKey(rel)) ?? null;
}

/** Darf die Mediendatei (Pfad relativ zu /media/ oder „media/…“) für diesen gefilterten Datensatz ausgeliefert werden? */
export function mediaFileAllowed(filteredData, relPath) {
  return mediaFileName(filteredData, relPath) !== null;
}

// ---------- Schreibrechte ----------

const scratch = new WeakMap(); // ctx → Map(Familie → Set(Kind)) – im selben Batch hinzugefügte Kinder
const pending = new WeakMap(); // ctx → Prüfungen, die erst am Ende des Batches entschieden werden (finishBatch)

function createdIn(ctx, entity, id) {
  const c = ctx?.created;
  if (!c || !has(id)) return false;
  let v;
  if (c instanceof Map) v = c.get(id);
  else if (c instanceof Set) v = c.has(id) ? true : undefined;
  else if (typeof c === 'object') v = Object.hasOwn(c, id) ? c[id] : undefined;
  if (v === undefined || v === null || v === false) return false;
  if (typeof v === 'string') return v === entity;
  if (typeof v === 'object' && typeof v.entity === 'string') return v.entity === entity;
  return true;
}

/** Im Batch angelegte IDs einer Entität (nur Map/Objekt kennen die Entität). */
function createdOf(ctx, entity) {
  const c = ctx?.created;
  const ent = v => (typeof v === 'string' ? v : v?.entity);
  if (c instanceof Map) return [...c].filter(([, v]) => ent(v) === entity).map(([id]) => id);
  if (c && typeof c === 'object' && !(c instanceof Set)) return Object.keys(c).filter(id => ent(c[id]) === entity);
  return [];
}

function batchState(ctx) {
  let s = pending.get(ctx);
  if (!s) pending.set(ctx, (s = { families: [], links: [], photos: new Set() }));
  return s;
}

/** "$n"-Verweise auflösen, falls der Server sie noch nicht ersetzt hat (ctx.results = bisherige Ergebnisse). */
function resolveRef(v, ctx) {
  if (typeof v !== 'string' || !/^\$\d+$/.test(v)) return v;
  const id = ctx?.results?.[+v.slice(1)]?.id;
  if (!id) deny();
  return id;
}

/** Rollenrechte für die Schreibprüfung: aus access (computeAccess), sonst user.caps; null = alte Freigaben ohne Rolle. */
function roleCaps(user, access) {
  return capsObj(access && 'caps' in access ? access.caps : user?.caps);
}

/** Bausteine der Schreibprüfung für einen Batch-Kontext (Stand: Schnappschuss + aktuelle Zeilen über ctx.db). */
function writeRules(ctx) {
  const { user, access, db } = ctx;
  const snap = access._snap || { G: buildGraph({}), D: derive({}, emptyAccess(), user, buildGraph({})), data: {} };
  const { G, D } = snap;
  const caps = roleCaps(user, access);
  const capEdit = !caps || caps.edit;
  // „Das bin ich“ und selbst Angelegtes nur, wenn die Rolle Bearbeiten oder Ergänzen enthält (wie computeAccess)
  const ownOk = !caps || caps.edit || caps.add;
  const fams = access.families || D.families || new Set();
  const get = (e, i) => (has(i) ? db.get(e, i) || null : null);
  const own = (e, r) => !!r && (sameId(r.created_by, user.id) || createdIn(ctx, e, r.id));
  const anon = pid => !!access.anonymized?.has(pid);

  const pVisible = pid => { const r = get('persons', pid); return !!r && (access.visible.has(pid) || own('persons', r)); };
  const selfMade = pid => own('persons', get('persons', pid));
  const hh = access.household || null;
  // Ohne den eigenen Haushalt bearbeitbar? (Bestand der Rolle: Freigabe, „Das bin ich“, selbst Angelegtes)
  const pEditableBase = pid => {
    const r = get('persons', pid);
    return !!r && !anon(pid) && ((access.editable.has(pid) && !hh?.persons.has(pid))
      || (ownOk && (sameId(pid, user.person_id) || own('persons', r))));
  };
  const pEditable = pid => pEditableBase(pid) || (!!hh?.persons.has(pid) && !!get('persons', pid) && !anon(pid));
  const kidsOf = fid => [...(G.famKids.get(fid) || []), ...(scratch.get(ctx)?.get(fid) || [])];
  const famVisible = f => !!f && (fams.has(f.id) || own('families', f));
  const slotsOk = f => [f.man_id, f.woman_id].every(p => !has(p) || pVisible(p));
  const famAnon = f => [f.man_id, f.woman_id].some(p => has(p) && anon(p));
  // Verknüpfbar: sichtbar, keine verborgenen Partner
  const famLinkable = f => famVisible(f) && slotsOk(f);
  // Familie des eigenen Haushalts (Stand vor dem Vorgang) – „Das bin ich“ muss weiterhin Partner sein
  const hhFam = f => !!hh?.families.has(f.id) && has(user.person_id) && (sameId(f.man_id, user.person_id) || sameId(f.woman_id, user.person_id));
  // Bearbeitbar: verknüpfbar, kein anonymisierter Partner, mind. ein bearbeitbares Mitglied. Ohne Bearbeiten-Recht nur
  // selbst angelegte Familien und die des eigenen Haushalts. Selbst angelegte Kinder zählen bei fremden Familien nicht
  // mit – sonst machte ein eingehängtes Dummy-Kind die ganze Familie samt Partnern, Ereignissen und fremden
  // Kind-Zuordnungen bearbeitbar.
  const famEditable = f => {
    if (!f || !famLinkable(f) || famAnon(f)) return false;
    const mine = own('families', f);
    if (!capEdit && !mine) return hhFam(f);
    return [f.man_id, f.woman_id, ...kidsOf(f.id).filter(k => mine || !selfMade(k))].some(p => has(p) && pEditable(p));
  };
  // Nur über den Haushalt bearbeitbar (ohne Bearbeiten-Recht, nicht selbst angelegt): löschen und umbauen nicht erlaubt
  const famHouseholdOnly = f => !!f && !capEdit && !own('families', f);
  const evEditable = ev => !!ev && ownerEditable(ev);
  function ownerEditable(r) {
    const refs = [];
    if (has(r.person_id)) refs.push(() => pEditable(r.person_id));
    if (has(r.family_id)) refs.push(() => famEditable(get('families', r.family_id)));
    if (has(r.event_id)) refs.push(() => evEditable(get('events', r.event_id)));
    return refs.length > 0 && refs.every(f => f());
  }
  return { snap, G, D, caps, capEdit, ownOk, get, own, anon, pVisible, pEditable, pEditableBase, kidsOf, famVisible, famAnon, famLinkable, famEditable, famHouseholdOnly, ownerEditable };
}

/**
 * Prüft eine Schreib-Operation eines Mitglieds. ctx = { user, access, db, created?, results? }:
 * db.get(entity, id) liefert den aktuellen Datensatz (innerhalb der Batch-Transaktion), created = im selben Batch
 * angelegte IDs (Map id → entity | Set | Objekt). op = { op: 'create'|'update'|'delete', entity, id, data }.
 * Admin: alles erlaubt. Verstoß → 403 mit neutraler Meldung (verrät nichts über verborgene Personen).
 * Rückgabe true – oder beim Löschen eigener Orte/Quellen/Medien, die auch verborgene Datensätze verwenden,
 * { detach: { clear: [[entity, id, spalte]], drop: [[entity, id]] } }: dann nicht löschen, sondern nur die eigenen
 * (sichtbaren) Verwendungen lösen und den Besitz aufgeben (TreeDB.detach) – nach außen wie gelöscht, ohne Orakel.
 * Nach dem letzten checkOp eines Batches muss finishBatch(ctx) laufen.
 */
export function checkOp(ctx, op) {
  const { user, access, db } = ctx || {};
  if (access?.admin) return true;
  if (!user || !access || !db || !op || typeof op !== 'object') deny();
  const kind = op.op, entity = op.entity;
  if (!['create', 'update', 'delete'].includes(kind) || typeof entity !== 'string') deny();
  const src = op.data && typeof op.data === 'object' && !Array.isArray(op.data) ? op.data : {};
  const data = {};
  for (const [k, v] of Object.entries(src)) data[k] = k === 'id' || k.endsWith('_id') ? resolveRef(v, ctx) : v;
  const id = resolveRef(op.id, ctx);
  if (kind !== 'create' && !has(id)) deny();
  if (kind === 'create' && has(data.id)) deny(); // keine selbst gewählten IDs (sonst Existenz-Orakel)
  if ('created_by' in data && !sameId(data.created_by, user.id)) deny();

  const R = writeRules(ctx);
  if (user.ki) kiOnly(ctx, kind, entity, id, data, R);
  // Ohne Bearbeiten und Ergänzen (Betrachter, „Nur Export“, herabgestufte Benutzer): nur die eigenen To-Dos.
  // Auch „Das bin ich“ und früher selbst Angelegtes bleiben dann nur lesbar (wie perm.editable).
  if (!R.ownOk && entity !== 'todos') deny();
  const { snap, D, capEdit, get, own, anon, pVisible, pEditable, pEditableBase, kidsOf, famVisible, famAnon, famLinkable, famEditable, famHouseholdOnly, ownerEditable } = R;
  const sets = { places: D.places, sources: D.sources, media: D.media };
  const usable = (e, i) => {
    if (!has(i)) return true;
    const r = get(e, i);
    return !!r && (sets[e]?.has(i) || own(e, r));
  };
  const labelOk = lid => !has(lid) || !!get('labels', lid);
  const ownerFields = ['person_id', 'family_id', 'event_id'];
  const merged = (old, keys) => {
    const m = { ...old };
    for (const k of keys) if (k in data) m[k] = data[k];
    return m;
  };
  // Mediendatei: nur „media/<name>“ – entweder die bisherige Datei dieses Mediums oder eine frisch selbst hochgeladene,
  // die noch kein Medium verwendet (ctx.ownUpload). Nie fremde oder verwaiste Dateien „übernehmen“ – auch nicht über
  // andere Groß-/Kleinschreibung. Gleiche Antwort, ob die Datei existiert/belegt ist oder nicht (kein Orakel).
  const fileOk = (v, selfId) => {
    if (!has(v)) return true;
    if (typeof v !== 'string' || !/^media\/[^/\\]+$/.test(v) || v.includes('..') || v.includes('\0')) return false;
    const fileOwner = new Map(); // Schlüssel → Set(Medien-ID)
    for (const m of snap.data.media || []) {
      for (const f of [m.file, m.thumb]) if (f) (fileOwner.get(fileKey(f)) || fileOwner.set(fileKey(f), new Set()).get(fileKey(f))).add(m.id);
    }
    const o = fileOwner.get(fileKey(v));
    if (selfId != null && o?.has(selfId)) return true;
    return !o && typeof ctx.ownUpload === 'function' && ctx.ownUpload(v) === true;
  };
  // Alle (Schnappschuss-)Verwendungen eines Mediums an bearbeitbaren Besitzern?
  const allUsesEditable = (key, field, rid) => (snap.data[key] || []).filter(r => r[field] === rid).every(ownerEditable);
  // Eigenen Ort/Quelle/Medium löschen: sichtbare Verwendungen müssen bearbeitbar sein. Verwenden auch verborgene
  // Datensätze ihn, wird nicht gelöscht (das änderte fremde Daten), sondern nur gelöst – gleiche Antwort wie beim
  // Löschen, damit der Statuscode nichts über verborgene Datensätze verrät.
  const detachOrDelete = (uses, shown, { clear = [], drop = [] }) => (shown.length === uses.length ? true : { detach: { clear, drop } });
  const ok = cond => { if (!cond) deny(); return true; };
  // Anonymisierte Personen sind nie bearbeitbar – auch nicht ihre Verknüpfungen (Eltern, Partner, Kind-Zuordnung).
  // Sonst ließe sich ihre Abstammung ändern und über die Nachprüfung erraten, ob ein Geburtsdatum gespeichert ist.
  const notAnon = pid => !has(pid) || !anon(pid);
  // Fotos von Vorfahren: eigenes Medium (auch im selben Vorgang angelegt) nur an eine Person – keine Familie, kein Ereignis
  const ownMedia = mid => has(mid) && own('media', get('media', mid));
  const personOnly = r => has(r.person_id) && !has(r.family_id) && !has(r.event_id);
  // Verknüpfen: Person laut Schnappschuss verknüpfbar (sichtbar, nicht anonymisiert, nicht bearbeitbar, verstorben)
  const photoLinkOk = r => personOnly(r) && ownMedia(r.media_id) && !!access.canUpload
    && !!access.mediaLinkable?.has(r.person_id) && pVisible(r.person_id) && !anon(r.person_id);
  // Lösen: eigenes Medium an einer sichtbaren Person – auch wenn sie inzwischen nicht mehr als verstorben gilt
  const photoUnlinkOk = r => personOnly(r) && ownMedia(r.media_id) && pVisible(r.person_id) && !anon(r.person_id);

  switch (entity) {
    case 'persons': {
      ok(labelOk(data.label_id));
      if ('photo_id' in data) ok(usable('media', data.photo_id));
      if (kind === 'create') return ok(access.canAdd);
      const r = get('persons', id);
      if (kind === 'update') {
        ok(r && pEditable(id));
        if (has(data.photo_id)) batchState(ctx).photos.add(id);
        return true;
      }
      return ok(own('persons', r)); // löschen: nur selbst angelegte
    }
    case 'families': {
      ok(labelOk(data.label_id));
      const slotChange = (old) => ['man_id', 'woman_id'].filter(k => k in data && (data[k] || null) !== (old?.[k] || null));
      if (kind === 'create') {
        ok(access.canAdd);
        const slots = [data.man_id, data.woman_id].filter(has);
        ok(slots.every(p => pVisible(p) && notAnon(p)));
        // Mindestens ein Beteiligter bearbeitbar – Kinder kommen oft erst mit der nächsten Operation dazu
        // („+ Mutter“: Familie mit vorhandener Mutter, dann Kind-Zuordnung). Daher am Batch-Ende prüfen.
        if (slots.length && !slots.some(pEditable)) {
          ok(Array.isArray(ctx.results));
          batchState(ctx).families.push(ctx.results.length);
        }
        return true;
      }
      const f = get('families', id);
      ok(f && famEditable(f));
      // Familie mit einem nur lesbaren Partner (z. B. dem Ehemann als „Partner von …“) nicht auflösen: keinen der
      // bisherigen Partner austragen oder ersetzen – auch nicht den bearbeitbaren, sonst stünde der andere allein da –
      // und die Familie nicht löschen; außer in selbst angelegten Familien. Tauschen und leeren Platz füllen bleibt erlaubt.
      const keepsPartners = (m = {}) => own('families', f) || ![f.man_id, f.woman_id].some(p => has(p) && !pEditable(p))
        || [f.man_id, f.woman_id].filter(has).every(p => p === m.man_id || p === m.woman_id);
      // Eigener Haushalt (ohne Bearbeiten-Recht, fremd angelegte Familie): nicht löschen, bisherige Partner bleiben
      // (leeren Platz füllen und tauschen geht). Vor den Prüfungen auf verborgene Kinder – sonst verriete die Meldung sie.
      const hhOnly = famHouseholdOnly(f);
      if (kind === 'delete') {
        if (hhOnly) denyHousehold();
        return ok(!D.famHiddenChild.has(id) && keepsPartners());
      }
      const changed = slotChange(f);
      if (changed.length) {
        const m = merged(f, ['man_id', 'woman_id']);
        if (hhOnly && ![f.man_id, f.woman_id].filter(has).every(p => p === m.man_id || p === m.woman_id)) denyHousehold();
        ok(!D.famHiddenChild.has(id));
        ok(keepsPartners(m));
        ok(changed.every(k => !has(data[k]) || (pVisible(data[k]) && notAnon(data[k]))));
        ok([m.man_id, m.woman_id, ...kidsOf(id)].some(p => has(p) && pEditable(p)));
      }
      return true;
    }
    case 'children': {
      // Kind-Zuordnung: Familie verknüpfbar, Kind sichtbar, weder Kind noch Eltern anonymisiert; ändern darf, wer das
      // Kind oder die Familie bearbeiten darf (fremde Kinder also nur über eine bearbeitbare Familie)
      const linkOk = c => {
        const f = get('families', c.family_id);
        return !!f && famLinkable(f) && !famAnon(f) && pVisible(c.child_id) && notAnon(c.child_id)
          && (pEditable(c.child_id) || famEditable(f));
      };
      // Person mit verborgener Elternfamilie bekommt keine zusätzliche (doppelte) Elternfamilie
      const parentsOpen = cid => !access.lockedParents?.has(cid);
      // Ohne den eigenen Haushalt änderbar? (Kind selbst bearbeitbar oder Familie selbst angelegt)
      const baseLinkOk = c => {
        const f = get('families', c.family_id);
        return pEditableBase(c.child_id)
          || (!!f && own('families', f) && [f.man_id, f.woman_id, ...kidsOf(f.id)].some(p => has(p) && pEditableBase(p)));
      };
      // Ohne Bearbeiten-Recht bleiben Eltern nur lesbar: hat die Person schon eine sichtbare, nicht selbst eingetragene
      // Elternfamilie (außer fid und der gerade geänderten Zuordnung exceptId), keine weitere – sonst doppelte Eltern,
      // seit dem Haushalt auch für Ehepartner und Kinder. Nur Sichtbares zählt (verborgene: parentsOpen, neutral).
      const otherParents = (cid, fid, exceptId = null) => !capEdit && (snap.data.children || []).some(c => {
        if (sameId(c.id, exceptId) || !sameId(c.child_id, cid)) return false;
        const cur = get('children', c.id); // Stand im Batch (inzwischen gelöscht/umgehängt?)
        return !!cur && sameId(cur.child_id, cid) && !sameId(cur.family_id, fid) && D.families.has(cur.family_id) && !own('children', cur);
      });
      if (kind !== 'create') {
        const r = get('children', id);
        ok(r && linkOk(r));
        // Eigener Haushalt: fremd eingetragene Kinder nicht entfernen oder umhängen (Reihenfolge und Art der
        // Beziehung pflegen geht). Entschieden nur nach Sichtbarem – linkOk ist schon erfüllt.
        const moves = kind === 'delete' || ['family_id', 'child_id'].some(k => k in data && data[k] !== r[k]);
        if (moves && !capEdit && !own('children', r)) {
          if (!baseLinkOk(r)) denyHousehold();
          // Auch „Das bin ich“ nicht aus einer fremd angelegten Elternfamilie lösen (selbst angelegte Personen schon)
          if (!own('families', get('families', r.family_id)) && !own('persons', get('persons', r.child_id))) denyParents();
        }
        if (kind === 'delete') return true;
        const m = merged(r, ['family_id', 'child_id']);
        ok(linkOk(m));
        if (m.child_id !== r.child_id) ok(parentsOpen(m.child_id));
        if (m.family_id !== r.family_id || m.child_id !== r.child_id) {
          if (otherParents(m.child_id, m.family_id, r.id)) denyParents();
          noteKid(ctx, m.family_id, m.child_id);
        }
        return true;
      }
      ok(linkOk(data) && parentsOpen(data.child_id));
      if (otherParents(data.child_id, data.family_id)) denyParents();
      noteKid(ctx, data.family_id, data.child_id);
      return true;
    }
    case 'events':
    case 'names':
    case 'citations':
    case 'media_links': {
      const fields = { events: ['person_id', 'family_id'], names: ['person_id'] }[entity] || ownerFields;
      const owner = r => Object.fromEntries(fields.map(k => [k, r[k]]));
      const refsOk = r => {
        if (entity === 'events') return usable('places', r.place_id);
        if (entity === 'citations') return has(r.source_id) && usable('sources', r.source_id);
        if (entity === 'media_links') return has(r.media_id) && usable('media', r.media_id);
        return true;
      };
      // Medien-Zuordnung zu einer nicht bearbeitbaren Person: nur eigenes Foto an verstorbene Vorfahren (photoLinkOk);
      // lösen darf nur, wem das Medium gehört (photoUnlinkOk)
      const photo = entity === 'media_links';
      if (kind === 'create') {
        ok((ownerEditable(owner(data)) && refsOk(data)) || (photo && photoLinkOk(data)));
        if (photo) batchState(ctx).links.push({ idx: ctx.results?.length, media_id: data.media_id });
        return true;
      }
      const r = get(entity, id);
      ok(r && (ownerEditable(owner(r)) || (photo && photoUnlinkOk(r))));
      if (kind === 'delete') return true;
      const m = merged(r, [...fields, 'place_id', 'source_id', 'media_id']);
      ok(ownerEditable(owner(m)) || (photo && photoLinkOk(m)));
      const refKey = { events: 'place_id', citations: 'source_id', media_links: 'media_id' }[entity];
      if (refKey && refKey in data) ok(refsOk(m));
      if (entity === 'media_links') batchState(ctx).links.push({ id, media_id: m.media_id });
      return true;
    }
    case 'places':
    case 'sources': {
      if (kind === 'create') return ok(access.canAdd);
      const r = get(entity, id);
      ok(own(entity, r));
      if (kind !== 'delete') return true;
      const [key, field, seen] = entity === 'places' ? ['events', 'place_id', D.events] : ['citations', 'source_id', D.citations];
      const uses = (snap.data[key] || []).filter(x => x[field] === id);
      const shown = uses.filter(x => seen.has(x.id));
      ok(shown.every(ownerEditable));
      return detachOrDelete(uses, shown, entity === 'places' ? { clear: shown.map(x => [key, x.id, field]) } : { drop: shown.map(x => [key, x.id]) });
    }
    case 'media': {
      const canUpload = access.canUpload ?? access.editable.size > 0;
      if (kind === 'create') return ok(canUpload && fileOk(data.file, null) && fileOk(data.thumb, null));
      const r = get('media', id);
      ok(r);
      if (kind === 'delete') {
        ok(own('media', r));
        const links = (snap.data.media_links || []).filter(l => l.media_id === id);
        const shownLinks = links.filter(l => D.mediaLinks.has(l.id));
        const photos = (snap.data.persons || []).filter(p => p.photo_id === id);
        const shownPhotos = photos.filter(p => access.visible.has(p.id) && !anon(p.id));
        ok(shownLinks.every(l => ownerEditable(l) || photoUnlinkOk(l)) && shownPhotos.every(p => pEditable(p.id)));
        return detachOrDelete([...links, ...photos], [...shownLinks, ...shownPhotos],
          { clear: shownPhotos.map(p => ['persons', p.id, 'photo_id']), drop: shownLinks.map(l => ['media_links', l.id]) });
      }
      // Fremde Medien ändern nur mit Bearbeiten-Recht – und nur, wenn alle Verknüpfungen bearbeitbar sind
      ok(own('media', r) || (capEdit && D.media.has(id) && allUsesEditable('media_links', 'media_id', id) && canUpload));
      if ('file' in data) ok(fileOk(data.file, id));
      if ('thumb' in data) ok(fileOk(data.thumb, id));
      return true;
    }
    case 'todos': {
      // Nur geänderte Bezüge prüfen: ein inzwischen verborgener Bezug bleibt unangetastet stehen
      const refsOk = t => (!has(t.person_id) || pVisible(t.person_id)) && (!has(t.family_id) || famVisible(get('families', t.family_id)));
      if (kind === 'create') return ok(refsOk(data));
      const r = get('todos', id);
      ok(r && (sameId(r.created_by, user.id) || createdIn(ctx, 'todos', id)));
      if (kind === 'update') ok(refsOk({ person_id: data.person_id, family_id: data.family_id }));
      return true;
    }
    default:
      // labels, settings, users, grants … und Unbekanntes: nur Admin
      return deny();
  }
}

/**
 * Abschluss eines Mitglieds-Batches (nach dem letzten checkOp, vor dem Speichern): Prüfungen, die von späteren
 * Operationen abhängen. Neu angelegte Familien mit vorhandenen Partnern brauchen am Ende ein bearbeitbares Mitglied
 * (z. B. das eigene, im selben Batch zugeordnete Kind); neu angelegte Medien müssen mit etwas verknüpft sein
 * (Medien-Zuordnung oder Profilbild) – sonst entstünden private, unverknüpfte Medien. Verstoß → 403.
 */
export function finishBatch(ctx) {
  if (!ctx || ctx.access?.admin) return true;
  const s = pending.get(ctx);
  const media = createdOf(ctx, 'media').filter(mid => ctx.db.get('media', mid));
  if (!s && !media.length) return true;
  const R = writeRules(ctx);
  for (const idx of s?.families || []) {
    const f = ctx.db.get('families', ctx.results?.[idx]?.id);
    if (!f) continue; // im selben Batch wieder gelöscht
    if (![f.man_id, f.woman_id, ...R.kidsOf(f.id)].some(p => has(p) && R.pEditable(p))) deny();
  }
  const linkOf = n => ctx.db.get('media_links', n.id ?? ctx.results?.[n.idx]?.id);
  for (const mid of media) {
    const linked = (s?.links || []).some(n => linkOf(n)?.media_id === mid)
      || [...(s?.photos || [])].some(pid => ctx.db.get('persons', pid)?.photo_id === mid);
    if (!linked) deny();
  }
  return true;
}

/**
 * Nach einem Mitglieds-Batch (noch in der Transaktion): Die eigene Änderung darf den eigenen Ausschnitt nie erweitern.
 * Sonst ließe sich z. B. der Ehepartner als Elternteil der Bezugsperson eintragen – und schon wären dessen ganze
 * Verwandtschaft sichtbar und bearbeitbar. before/after = { access, filtered } vor bzw. nach dem Batch,
 * created = im Batch angelegte IDs (Map/Set). Verboten (→ 403): neue sichtbare Datensätze, die nicht im Batch
 * angelegt wurden, neue bearbeitbare Personen, neue für eigene Fotos verknüpfbare Personen (mediaLinkable),
 * aufgehobene Anonymisierung. KI-Zugang zusätzlich: Wer vorher als lebend galt, gilt danach auch noch so (STILL_LIVING).
 */
export function assertScopeKept(before, after, created = new Map()) {
  if (before?.access?.admin) return true;
  if (!before?.access || !after?.access || !before.filtered || !after.filtered) deny();
  const isNew = id => (created instanceof Map || created instanceof Set ? created.has(id) : false);
  for (const e of TREE_ENTITIES) {
    if (e === 'labels') continue;
    const old = new Map((before.filtered[e] || []).map(r => [r.id, r]));
    for (const r of after.filtered[e] || []) {
      const o = old.get(r.id);
      if (!o) { if (!isNew(r.id)) deny(); continue; }
      if (e === 'persons' && o.anonymized && !r.anonymized) deny();
    }
  }
  for (const id of after.access.editable) if (!before.access.editable.has(id) && !isNew(id)) deny();
  // Fotos von Vorfahren: die eigene Änderung macht keine weitere Person „verstorben“ und damit verknüpfbar
  const linkBefore = before.access.mediaLinkable || new Set();
  for (const id of after.access.mediaLinkable || []) if (!linkBefore.has(id) && !isNew(id)) deny();
  for (const id of before.access.living || []) if (!after.access.living?.has(id)) throw httpError(403, STILL_LIVING);
  return true;
}

function noteKid(ctx, fid, cid) {
  if (!ctx || typeof ctx !== 'object' || !has(fid) || !has(cid)) return;
  let m = scratch.get(ctx);
  if (!m) scratch.set(ctx, (m = new Map()));
  if (!m.has(fid)) m.set(fid, new Set());
  m.get(fid).add(cid);
}

// ---------- Vorschau & Rechte für die Oberfläche ----------

const fullName = (p, unnamed = 'Unbenannt') => [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || unnamed;

/** „Diese Freigabe zeigt 143 Personen“ – Anzahl + Beispielnamen (nächste Verwandte zuerst). */
export function previewGrant(grant, data, opts = {}) {
  return previewProfile([grant], data, opts);
}

/**
 * Vorschau eines Profils: Vereinigung aller Regeln, Beispielnamen ab den Bezugspersonen. opts.unnamed = Text für Personen ohne Namen.
 * opts.hint = Person für den Hinweis auf Verborgene → zusätzlich hidden: Anzahl (0 = weniger als HINT_MIN), null = dort steht nie einer.
 */
export function previewProfile(rules, data, opts = {}) {
  if (!Array.isArray(rules)) throw httpError(400, 'Ungültige Regeln');
  const gs = rules.map(r => ({ ...normalizeGrant(r, data), access: 'read', ...(has(opts.hint) ? { hint_person_id: opts.hint } : {}) }));
  const acc = computeAccess({ id: '\0vorschau', role: 'viewer', status: 'active', caps: {} }, gs, data, opts);
  const G = acc._snap.G;
  const max = opts.sample ?? 8;
  const order = [];
  const seen = new Set();
  const start = gs.map(g => g.root_person_id).filter(id => id && acc.visible.has(id));
  // Breitensuche ab den Bezugspersonen: Partner, Eltern, Kinder
  for (let i = 0, q = start.slice(); i < q.length && order.length < max; i++) {
    const id = q[i];
    if (seen.has(id)) continue;
    seen.add(id);
    if (acc.visible.has(id)) order.push(id);
    for (const n of [...(G.partners.get(id) || []), ...(G.parents.get(id) || []), ...(G.kids.get(id) || [])]) if (!seen.has(n)) q.push(n);
  }
  for (const p of data.persons || []) { if (order.length >= max) break; if (acc.visible.has(p.id) && !order.includes(p.id)) order.push(p.id); }
  return {
    count: acc.visible.size,
    sample: order.map(id => fullName(G.persons.get(id) || {}, opts.unnamed || undefined)),
    anonymized: acc.anonymized.size,
    ...(has(opts.hint) ? { hidden: acc.hint ? hiddenBehind(acc)[opts.hint] || 0 : null } : {}),
  };
}

/** Rechte für GET /api/me. household = die Regel „Eigener Haushalt“ wirkt für diesen Benutzer (Admin: false). */
export function permsOf(user, access) {
  const admin = !!access?.admin;
  const canEdit = admin || (access?.editable?.size || 0) > 0;
  return {
    admin,
    all: !!access?.all,
    canEdit,
    canAdd: admin || !!access?.canAdd,
    canUpload: admin || !!(access?.canUpload ?? canEdit),
    canExport: admin || (user?.caps ? !!user.caps.export : truthy(user?.can_export)),
    household: !admin && !!access?.household,
  };
}

/**
 * perm-Block für GET /api/tree: bearbeitbare Personen/Familien oder 'all'. mediaLinkable = Personen, mit denen das
 * Mitglied eigene Fotos verknüpfen darf, ohne sie bearbeiten zu dürfen (leer ohne Hochladen-Recht; Admin: entfällt).
 */
export function treePerm(access) {
  if (!access) return { editable: [], editableFamilies: [], mediaLinkable: [] };
  if (access.admin) return { editable: 'all', editableFamilies: 'all' };
  const everything = access.all && !access.anonymized.size && access.editable.size >= access.visible.size;
  return {
    editable: everything ? 'all' : [...access.editable],
    editableFamilies: everything ? 'all' : [...(access.editableFamilies || [])],
    // Nur bearbeitbare Personen – nur bei ihnen bietet die Oberfläche „+ Vater/Mutter“ an
    lockedParents: [...(access.lockedParents || [])].filter(id => access.editable.has(id)),
    mediaLinkable: access.canUpload ? [...(access.mediaLinkable || [])] : [],
  };
}
