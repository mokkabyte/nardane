// i18n-ignore-file – Texte stehen hier je Sprache (de/en/tr), nicht über t().
// Versionshistorie für die Anwender („Neuigkeiten“): kurz, ohne Technik, je Eintrag alle drei Sprachen.
// Neue Version: oben in CHANGELOG einfügen, APP_VERSION und package.json mitziehen. admin: true = nur für Administratoren.
//   { version: '1.2.3', date: '2026-01-31', title: { de, en, tr }, items: [{ de, en, tr, admin? }] }
// test/i18n.test.mjs prüft Vollständigkeit und Version.

export const APP_VERSION = '1.0.0';

export const CHANGELOG = [
  {
    version: '1.0.0',
    date: '2026-12-31',
    title: { de: 'Die erste Version', en: 'The first version', tr: 'İlk sürüm' },
    items: [
      {
        de: 'Nardane sammelt den Stammbaum der ganzen Familie an einem Ort: Personen, Fotos, Feste und Erinnerungen, am Handy und am Computer.',
        en: 'Nardane keeps the whole family’s tree in one place: people, photos, celebrations and memories, on your phone and on your computer.',
        tr: 'Nardane, bütün ailenin soy ağacını tek yerde toplar: kişiler, fotoğraflar, özel günler ve anılar; telefonda ve bilgisayarda.',
      },
    ],
  },
];
