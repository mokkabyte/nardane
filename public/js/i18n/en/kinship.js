// Wörterbuch en – Bereich „kinship“ (siehe public/js/i18n.js). Schlüssel = deutscher Text.
// Die Verwandtschaftsnamen selbst (great-uncle, first cousin once removed …) baut public/js/kinship.js je Sprache.
// Außerdem: Angehörige ergänzen und Rechte am eigenen Haushalt (public/js/relatives.js) sowie Server-Meldungen der
// Rechteprüfung (lib/scope.mjs) – alle Bereiche werden zusammengeführt, der Server nutzt dieselben Wörterbücher.
export default {
  'Dieselbe Person': 'Same person',
  'Nicht verwandt': 'Not related',
  'Entfernt verbunden ({n} Schritte)': { one: 'Distantly connected ({n} step)', other: 'Distantly connected ({n} steps)' },
  '{label} (Adoptivfamilie)': '{label} (adoptive family)',
  'Verwandtschaft mit {name}': 'Relationship to {name}',

  // ---------- Angehörige ergänzen: Grund, warum etwas nicht geht (public/js/relatives.js) ----------
  'Mit deinem Zugang kannst du nur ansehen.': 'Your access is view-only.',
  'Neue Angehörige kannst du mit deinem Zugang nicht ergänzen.': 'Your access does not allow adding new relatives.',
  '{name} gehört nicht zu deinem Haushalt. Ändern kannst du dich selbst, deinen Ehepartner, eure gemeinsamen Kinder und alles, was du selbst angelegt hast.':
    '{name} is not part of your household. You can change your own details, your spouse, the children you have together and anything you added yourself.',
  '{name} kannst du nicht ändern.': 'You cannot change {name}.',
  'Diese Familie kannst du nicht ändern.': 'You cannot change this family.',
  'Korrektur oder Ergänzung senden': 'Send a correction or addition',

  // ---------- Server: Rechteprüfung (lib/scope.mjs) ----------
  'Familien auflösen, Partner austragen und Kinder entfernen kann in deinem Haushalt nur der Administrator.':
    'In your household, only the administrator can dissolve a family, remove a partner or remove children.',
  'Eine Person anderen Eltern zuordnen oder von ihren Eltern lösen kannst du nicht selbst – sende dafür eine Korrektur.':
    'You can’t assign a person to other parents or unlink them from their parents yourself – please send a correction instead.',
};
