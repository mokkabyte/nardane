// Wörterbuch tr – Bereich „kinship“ (siehe public/js/i18n.js). Schlüssel = deutscher Text.
// Die Verwandtschaftsnamen selbst (amca, teyze kızı, babanın amcası …) baut public/js/kinship.js je Sprache.
// Außerdem: Angehörige ergänzen und Rechte am eigenen Haushalt (public/js/relatives.js) sowie Server-Meldungen der
// Rechteprüfung (lib/scope.mjs) – alle Bereiche werden zusammengeführt, der Server nutzt dieselben Wörterbücher.
export default {
  'Dieselbe Person': 'Aynı kişi',
  'Nicht verwandt': 'Akraba değil',
  'Entfernt verbunden ({n} Schritte)': 'Uzaktan bağlantılı ({n} adım)',
  '{label} (Adoptivfamilie)': '{label} – evlat edinme yoluyla',
  'Verwandtschaft mit {name}': '{name} ile akrabalık',

  // ---------- Angehörige ergänzen: Grund, warum etwas nicht geht (public/js/relatives.js) ----------
  'Mit deinem Zugang kannst du nur ansehen.': 'Erişiminiz yalnızca görüntüleme içindir.',
  'Neue Angehörige kannst du mit deinem Zugang nicht ergänzen.': 'Erişiminizle yeni akraba ekleyemezsiniz.',
  '{name} gehört nicht zu deinem Haushalt. Ändern kannst du dich selbst, deinen Ehepartner, eure gemeinsamen Kinder und alles, was du selbst angelegt hast.':
    '{name} hanenize ait değil. Kendinizi, eşinizi, ortak çocuklarınızı ve kendi eklediğiniz her şeyi değiştirebilirsiniz.',
  '{name} kannst du nicht ändern.': '{name} üzerinde değişiklik yapamazsınız.',
  'Diese Familie kannst du nicht ändern.': 'Bu ailede değişiklik yapamazsınız.',
  'Korrektur oder Ergänzung senden': 'Düzeltme veya ekleme gönder',

  // ---------- Server: Rechteprüfung (lib/scope.mjs) ----------
  'Familien auflösen, Partner austragen und Kinder entfernen kann in deinem Haushalt nur der Administrator.':
    'Hanenizde aileyi silme, eşi çıkarma ve çocukları aileden çıkarma işlemlerini yalnızca yönetici yapabilir.',
  'Eine Person anderen Eltern zuordnen oder von ihren Eltern lösen kannst du nicht selbst – sende dafür eine Korrektur.':
    'Bir kişiyi başka bir anne-babaya kendiniz bağlayamaz veya anne-babasından ayıramazsınız – bunun için bir düzeltme gönderin.',
};
