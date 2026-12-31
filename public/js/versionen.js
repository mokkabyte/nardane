// Neuigkeiten je Benutzer und Vergleich von Versionsnummern. Die Einträge selbst stehen in changelog.js.
import { CHANGELOG } from './changelog.js';

/** Einträge für einen Benutzer in seiner Sprache (Admin-Einträge nur für Admins). */
export function changelogFor(lang, { admin = false } = {}) {
  return CHANGELOG.map(v => ({
    version: v.version,
    date: v.date,
    title: v.title[lang] || v.title.de,
    items: v.items.filter(i => admin || !i.admin).map(i => ({ text: i[lang] || i.de, admin: !!i.admin })),
  })).filter(v => v.items.length);
}

/** Vergleich von Versionsnummern „1.10.0“ > „1.9.2“. */
export function versionCmp(a, b) {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}
