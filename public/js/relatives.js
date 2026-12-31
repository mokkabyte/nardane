// Angehörige hinzufügen (Vater, Mutter, Partner, Kind, Geschwister) – neu oder vorhanden.
import * as St from './store.js';
import { S } from './store.js';
import { pickPerson, personOps, toast, errorToast, refreshPlaceList } from './ui.js';
import { t } from './i18n.js';

const nameOf = p => St.fullName(p);

/**
 * Darf an Person pid ein Angehöriger ergänzt werden? Braucht das Recht zum Anlegen, Bearbeitungsrecht an pid
 * und – wenn eine bestehende Familie geändert wird – an dieser Familie (siehe docs/PERMISSIONS.md).
 * Mit dem Rollenrecht „Eigenen Haushalt bearbeiten“ liefert der Server Ehepartner, Kinder und die eigene Ehe-Familie
 * schon in perm.editable/perm.editableFamilies mit – St.can() deckt das ab.
 */
export function canAddRelative(pid, fid = null) {
  return !!pid && St.can('add') && St.can('edit', pid) && (!fid || St.can('editFamily', fid));
}
/** Vater/Mutter ergänzen: zusätzlich nicht, wenn die Eltern außerhalb der Freigabe liegen (sonst doppelte Eltern). */
export function canAddParent(pid, fid = null) {
  return canAddRelative(pid, fid) && St.can('addParent', pid);
}

// ---------- Eigener Haushalt: Grenzen (wie famHouseholdOnly/children in lib/scope.mjs) ----------

const myId = () => St.me()?.user?.id ?? null;
/** Selbst angelegt? Fremde created_by-Werte liefert der Server gar nicht erst aus (null). */
const ownRow = r => !!r?.created_by && myId() != null && String(r.created_by) === String(myId());
/** Hat die Rolle das Recht „Bearbeiten“? Admin immer; ohne Angabe der Rollenrechte (caps) ebenfalls ja. */
const roleEdits = () => St.can('admin') || (St.me()?.user?.caps ? !!St.me().user.caps.edit : true);

/**
 * Familie nur über die Regel „Eigener Haushalt“ änderbar (Rolle ohne Bearbeiten, Familie nicht selbst angelegt)?
 * Dort darf das Mitglied Ereignisse, Notizen, Beziehungsart und Reihenfolge pflegen, Kinder und einen fehlenden
 * Partner neu anlegen – auflösen, Partner austragen und fremd eingetragene Kinder entfernen nur der Administrator.
 */
export function householdOnly(f) {
  return !!f && !roleEdits() && !ownRow(f);
}

/**
 * Darf die Kind-Zuordnung row (children-Zeile) gelöst oder umgehängt werden? Braucht 'editFamily'; in
 * Haushalts-Familien nur, wenn das Mitglied die Zuordnung selbst eingetragen hat oder das Kind ohnehin ihm gehört
 * (selbst angelegt oder „Das bin ich“). Sonst lehnt der Server mit der Haushalt-Meldung ab.
 */
export function canUnlinkChild(row) {
  const f = row ? St.family(row.family_id) : null;
  if (!f || !St.can('editFamily', f.id)) return false;
  if (!householdOnly(f) || ownRow(row)) return true;
  return ownRow(St.person(row.child_id)); // „Das bin ich“ nicht: Eltern bleiben nur lesbar (PARENTS_LIMIT)
}

/**
 * Hat die Person schon sichtbare, nicht selbst eingetragene Eltern (außer in famId)? Dann ordnet ein Mitglied ohne
 * Bearbeiten-Recht sie keiner weiteren Familie als Kind zu (wie otherParents in lib/scope.mjs – sonst doppelte Eltern).
 */
export const foreignParents = (pid, famId = null) => !roleEdits()
  && St.parentFamilies(pid).some(x => String(x.family.id) !== String(famId ?? '') && !ownRow(x.row));
const parentsTaken = pid => skip(t('{name} hat schon Eltern im Stammbaum – eine weitere Zuordnung kannst du nicht selbst vornehmen; sende dafür eine Korrektur.', { name: nameOf(St.person(pid)) }));

/**
 * Leeren Partner-Platz der Familie f füllen: nur mit einer neuen Person? In Haushalts-Familien lehnt der Server eine
 * vorhandene Person ab (sie würde dadurch bearbeitbar) – mit einer neuen geht es.
 */
export const partnerNewOnly = f => householdOnly(f);

/**
 * Warum geht es an pid (bzw. in Familie fid) nicht? Nur aus dem, was das Mitglied ohnehin sieht (perm aus /api/tree):
 * kein Recht zum Ergänzen, Person nicht änderbar (gehört nicht zum Haushalt), Familie nicht änderbar. Alles, was
 * Verborgenes verraten könnte (z. B. Eltern außerhalb der Freigabe → keine weiteren Eltern), bleibt bei der neutralen
 * Meldung. Exportiert für andere Ansichten (Familienansicht, Leiste).
 */
export function denyReason(pid, fid = null) {
  const p = pid ? St.person(pid) : null;
  if (!St.can('add')) return St.can('edit') ? t('Neue Angehörige kannst du mit deinem Zugang nicht ergänzen.') : t('Mit deinem Zugang kannst du nur ansehen.');
  if (p && !p.anonymized && !St.can('edit', pid)) {
    return St.me()?.perms?.household
      ? t('{name} gehört nicht zu deinem Haushalt. Ändern kannst du dich selbst, deinen Ehepartner, eure gemeinsamen Kinder und alles, was du selbst angelegt hast.', { name: nameOf(p) })
      : t('{name} kannst du nicht ändern.', { name: nameOf(p) });
  }
  if (p && fid && St.can('edit', pid) && !St.can('editFamily', fid)) return t('Diese Familie kannst du nicht ändern.');
  return t('Diese Änderung ist nicht möglich.');
}

/**
 * Meldung „geht nicht“ mit Grund; wenn es Vorschläge gibt (suggest.js), mit Knopf „Korrektur oder Ergänzung senden“.
 * Fehlt das Modul, bleibt es bei der Meldung.
 */
export async function explainDenied(pid, fid = null) {
  const msg = denyReason(pid, fid);
  const target = fid && St.can('edit', pid) ? { familyId: fid } : { personId: pid };
  let m = null;
  try { m = await import('./suggest.js'); } catch { m = null; }
  let can = false;
  try { can = !!m?.canSuggest?.(target); } catch { can = false; }
  if (!can) { toast(msg, 'error', 5000); return; }
  toast(msg, 'error', 8000, { action: t('Korrektur oder Ergänzung senden'), onAction: () => { Promise.resolve(m.openSuggest(target)).catch(errorToast); } });
}

function allowed(pid, fid = null) {
  if (canAddRelative(pid, fid)) return true;
  explainDenied(pid, fid);
  return false;
}

/** Speichern aus dem Dialog heraus (pickPerson save): wirft bei Fehler – dann bleibt der Dialog mit allen Eingaben offen. */
async function saveOps(ops, msg) {
  const res = await St.batch(ops);
  refreshPlaceList();
  if (msg) toast(msg, 'ok');
  return res;
}
/** Abbruch ohne Fehler im Dialog (z. B. „ist bereits Kind“): Hinweis zeigen, Dialog schließen. */
const SKIP = Object.freeze({ skip: true });
const skip = msg => { toast(msg); return SKIP; };
const savedRes = choice => (choice && choice.result && choice.result !== SKIP ? choice.result : null);

/** Familie, in der a und b Partner sind (außer `exceptId`), oder null. */
function coupleFamily(a, b, exceptId = null) {
  if (!a || !b) return null;
  return (S.spouseFams.get(a) || []).find(f => f.id !== exceptId && (f.man_id === b || f.woman_id === b)) || null;
}

/** Hat die Familie außer `childId` noch Kinder, Ereignisse, Notizen, Quellen oder Medien? */
function familyInUse(f, childId) {
  return (S.kids.get(f.id) || []).some(c => c.child_id !== childId)
    || St.familyEventsOf(f.id).length || !!f.notes
    || (S.citations.family_id.get(f.id) || []).length || (S.mediaLinks.family_id.get(f.id) || []).length
    || S.data.todos.some(x => x.family_id === f.id);
}

/** role: 'M' (Vater) | 'F' (Mutter); familyId: angezeigte Elternfamilie (sonst die erste/leibliche). */
export async function addParent(childId, role, familyId = null, { prefill = null } = {}) {
  const child = St.person(childId);
  if (!child) return null;
  const own = St.parentFamilies(childId);
  const pfx = (familyId && own.find(x => x.family.id === familyId)) || own[0] || null;
  const pf = pfx?.family || null;
  const slot = role === 'M' ? 'man_id' : 'woman_id';
  const otherSlot = role === 'M' ? 'woman_id' : 'man_id';
  // Eltern außerhalb der Freigabe (lockedParents) bleiben bei der neutralen Meldung – denyReason prüft nur Sichtbares
  if (!canAddParent(childId, pf?.id)) { explainDenied(childId, pf?.id); return null; }
  if (pf && pf[slot]) { toast(role === 'M' ? t('{name} hat bereits einen Vater', { name: nameOf(child) }) : t('{name} hat bereits eine Mutter', { name: nameOf(child) })); return null; }
  // Gespeichert wird im Dialog: scheitert es (Funkloch), bleiben die Eingaben erhalten
  const parentOps = c => {
    const { ops, ref } = personOps(c);
  // Sind gewählter Elternteil und der andere Elternteil schon ein Paar? Dann Kind in deren Familie verschieben.
    const existing = pf && c.id ? coupleFamily(c.id, pf[otherSlot], pf.id) : null;
    if (existing) {
      if ((S.kids.get(existing.id) || []).some(k => k.child_id === childId)) ops.push({ op: 'delete', entity: 'children', id: pfx.row.id });
      else ops.push({ op: 'update', entity: 'children', id: pfx.row.id, data: { family_id: existing.id, sort: (S.kids.get(existing.id) || []).length } });
      if (!familyInUse(pf, childId)) ops.push({ op: 'delete', entity: 'families', id: pf.id });
    } else if (pf) {
      ops.push({ op: 'update', entity: 'families', id: pf.id, data: { [slot]: ref } });
    } else {
      // Noch keine Eltern: neue Familie (eine Alleinfamilie des Elternteils wird bewusst nicht wiederverwendet,
      // sonst würden dessen andere Kinder zu Vollgeschwistern)
      ops.push({ op: 'create', entity: 'families', data: { [slot]: ref, rel_type: 'married' } });
      const famRef = `$${ops.length - 1}`;
      ops.push({ op: 'create', entity: 'children', data: { family_id: famRef, child_id: childId, sort: 0 } });
    }
    return ops;
  };
  const choice = await pickPerson({
    title: role === 'M' ? t('Vater von {name} hinzufügen', { name: nameOf(child) }) : t('Mutter von {name} hinzufügen', { name: nameOf(child) }),
    gender: role, lastName: role === 'M' ? child.last_name : '', prefill, exclude: [childId, pf?.[otherSlot]].filter(Boolean),
    save: c => saveOps(parentOps(c), role === 'M' ? t('Vater hinzugefügt') : t('Mutter hinzugefügt')),
  });
  const res = savedRes(choice);
  return res ? (choice.id || res[0].id) : null;
}

export async function addPartner(pid, { prefill = null } = {}) {
  const p = St.person(pid);
  if (!p || !allowed(pid)) return null;
  const g = p.gender === 'M' ? 'F' : p.gender === 'F' ? 'M' : 'U';
  let existing = null;
  const choice = await pickPerson({
    title: t('Partner von {name} hinzufügen', { name: nameOf(p) }), gender: g, prefill, exclude: [pid],
    save: c => {
      existing = c.id ? coupleFamily(pid, c.id) : null;
      if (existing) return skip(t('Partnerschaft besteht bereits'));
      const { ops, ref } = personOps(c);
      const otherGender = c.id ? St.person(c.id)?.gender : c.data.gender;
      const pIsWoman = p.gender === 'F' || (p.gender === 'U' && otherGender === 'M');
      ops.push({ op: 'create', entity: 'families', data: pIsWoman ? { man_id: ref, woman_id: pid, rel_type: 'married' } : { man_id: pid, woman_id: ref, rel_type: 'married' } });
      return saveOps(ops, t('Partner hinzugefügt'));
    },
  });
  if (existing) return existing.id;
  const res = savedRes(choice);
  return res ? res[res.length - 1].id : null; // Familien-ID
}

/**
 * Leeren Partner-Platz der Familie fid füllen (Person mit Kindern, aber ohne eingetragenen Partner). Haushalts-Familie
 * (Rolle ohne Bearbeiten, nicht selbst angelegt): nur eine neue Person – eine vorhandene lehnt der Server ab.
 */
export async function fillPartner(pid, fid, { prefill = null } = {}) {
  const p = St.person(pid), f = St.family(fid);
  if (!p || !f) return null;
  // Grund nennen (Haushalt, nur ansehen …) und – wenn möglich – „Korrektur oder Ergänzung senden“ anbieten
  if (!allowed(pid, fid)) return null;
  const slotKey = f.man_id === pid ? 'woman_id' : 'man_id';
  const newOnly = partnerNewOnly(f);
  const picking = pickPerson({
    title: t('Partner von {name} hinzufügen', { name: nameOf(p) }), gender: slotKey === 'man_id' ? 'M' : 'F', prefill, exclude: [pid],
    save: c => {
      if (newOnly && c.id) { explainDenied(pid, fid); return SKIP; }
      const { ops, ref } = personOps(c);
      ops.push({ op: 'update', entity: 'families', id: fid, data: { [slotKey]: ref } });
      return saveOps(ops, t('Partner hinzugefügt'));
    },
  });
  if (newOnly) hideExistingTab();
  return savedRes(await picking) ? fid : null;
}

/** Auswahldialog nur mit „Neue Person“: Reiter „Vorhandene Person“ entfernen (pickPerson baut den Dialog synchron). */
function hideExistingTab() {
  const wrap = [...document.querySelectorAll('body > .modal-wrap')].pop();
  if (!wrap || !wrap.querySelector('[data-pane="new"]')) return;
  wrap.querySelector('.seg.tabs')?.remove();
  wrap.querySelector('[data-pane="existing"]')?.remove();
}

/** Kind zu einer bestimmten Familie (familyId) oder – ohne Familie – als Alleinelternteil hinzufügen. */
export async function addChild(pid, familyId = null, { prefill = null } = {}) {
  const p = St.person(pid);
  if (!p) return null;
  const fam = familyId ? St.family(familyId) : null;
  if (!allowed(pid, fam?.id)) return null;
  const father = fam ? St.person(fam.man_id) : (p.gender === 'M' ? p : null);
  const existingKids = (S.kids.get(fam?.id) || []).map(c => c.child_id);
  // Gespeichert wird im Dialog: scheitert es (Funkloch), bleiben Name, Geschlecht, Datum und Ort erhalten
  const choice = await pickPerson({
    title: t('Kind von {name} hinzufügen', { name: fam ? [St.person(fam.man_id), St.person(fam.woman_id)].filter(Boolean).map(nameOf).join(' & ') : nameOf(p) }),
    lastName: father?.last_name || p.last_name || '', prefill, exclude: [pid, fam?.man_id, fam?.woman_id, ...existingKids].filter(Boolean),
    save: c => {
      if (c.id && existingKids.includes(c.id)) return skip(t('{name} ist bereits Kind dieser Familie', { name: nameOf(St.person(c.id)) }));
      if (c.id && foreignParents(c.id, fam?.id)) return parentsTaken(c.id);
      const { ops, ref } = personOps(c);
      let famRef = fam?.id;
      if (!famRef) {
        ops.push({ op: 'create', entity: 'families', data: p.gender === 'F' ? { woman_id: pid } : { man_id: pid } });
        famRef = `$${ops.length - 1}`;
      }
      ops.push({ op: 'create', entity: 'children', data: { family_id: famRef, child_id: ref, sort: existingKids.length } });
      return saveOps(ops, t('Kind hinzugefügt'));
    },
  });
  const res = savedRes(choice);
  return res ? (choice.id || res[0].id) : null;
}

export async function addSibling(pid, { prefill = null } = {}) {
  const p = St.person(pid);
  if (!p) return null;
  const pf = St.parentFamilies(pid)[0]?.family;
  if (!(pf ? canAddRelative(pid, pf.id) : canAddParent(pid))) { explainDenied(pid, pf?.id); return null; }
  const existingKids = (S.kids.get(pf?.id) || []).map(c => c.child_id);
  const choice = await pickPerson({
    title: t('Geschwister von {name} hinzufügen', { name: nameOf(p) }), lastName: p.last_name, prefill,
    exclude: [pid, pf?.man_id, pf?.woman_id, ...existingKids].filter(Boolean),
    save: c => {
      if (c.id && existingKids.includes(c.id)) return skip(t('{name} ist bereits Geschwister von {person}', { name: nameOf(St.person(c.id)), person: nameOf(p) }));
      if (c.id && foreignParents(c.id, pf?.id)) return parentsTaken(c.id);
      const { ops, ref } = personOps(c);
      let famRef = pf?.id;
      if (!famRef) {
        ops.push({ op: 'create', entity: 'families', data: {} });
        famRef = `$${ops.length - 1}`;
        ops.push({ op: 'create', entity: 'children', data: { family_id: famRef, child_id: pid, sort: 0 } });
      }
      ops.push({ op: 'create', entity: 'children', data: { family_id: famRef, child_id: ref, sort: existingKids.length + 1 } });
      return saveOps(ops, t('Geschwister hinzugefügt'));
    },
  });
  const res = savedRes(choice);
  return res ? (choice.id || res[0].id) : null;
}

/**
 * Neue Person über „+“: Womit kann sie verbunden werden? Angeboten wird, was an der gerade gezeigten Person pid erlaubt
 * ist. → [{ key, label, run(prefill) }] (run öffnet den passenden Dialog und liefert eine ID, wenn gespeichert wurde).
 */
export function relateOptions(pid) {
  const p = St.person(pid);
  if (!p || p.anonymized || !canAddRelative(pid)) return [];
  const out = [];
  const add = (label, run) => out.push({ key: String(out.length), label, run });
  const fams = St.partnerFamilies(pid);
  // Kind: je Partnerschaft ein Weg, damit es in der richtigen Familie landet
  if (!fams.length) add(t('Kind'), prefill => addChild(pid, null, { prefill }));
  for (const { family: f, partner: q } of fams) {
    if (!St.can('editFamily', f.id)) continue;
    add(fams.length > 1 ? t('Kind mit {name}', { name: q ? nameOf(q) : t('Unbekannter Partner') }) : t('Kind'), prefill => addChild(pid, f.id, { prefill }));
  }
  const open = fams.find(x => !x.partner && !x.family.man_id !== !x.family.woman_id && St.can('editFamily', x.family.id));
  add(t('Partner'), prefill => (open ? fillPartner(pid, open.family.id, { prefill }) : addPartner(pid, { prefill })));
  const pf = St.parentFamilies(pid)[0];
  if (canAddParent(pid, pf?.family.id)) {
    if (!pf?.family.man_id) add(t('Vater'), prefill => addParent(pid, 'M', pf?.family.id, { prefill }));
    if (!pf?.family.woman_id) add(t('Mutter'), prefill => addParent(pid, 'F', pf?.family.id, { prefill }));
  }
  if (pf ? canAddRelative(pid, pf.family.id) : canAddParent(pid)) add(t('Geschwister||Rolle'), prefill => addSibling(pid, { prefill }));
  return out;
}
