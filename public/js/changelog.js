// i18n-ignore-file – Texte stehen hier je Sprache (de/en/tr), nicht über t().
// Versionshistorie für die Anwender („Neuigkeiten“): kurz, ohne Technik, je Eintrag alle drei Sprachen.
// Neue Version: oben in CHANGELOG einfügen, APP_VERSION und package.json mitziehen. admin: true = nur für Administratoren.
//   { version: '1.2.3', date: '2026-01-31', title: { de, en, tr }, items: [{ de, en, tr, admin? }] }
// test/i18n.test.mjs prüft Vollständigkeit und Version.

export const APP_VERSION = '1.2.0';

export const CHANGELOG = [
  {
    version: '1.2.0',
    date: '2027-01-02',
    title: { de: 'Mehr Schutz und KI-Zugang', en: 'More protection and AI access', tr: 'Daha fazla koruma ve yapay zekâ erişimi' },
    items: [
      {
        de: 'Unter „Einstellungen“ erfährst du jetzt, was die App protokolliert: Anmeldungen und Downloads. Nur Administratoren sehen diese Einträge, nach 90 Tagen werden sie gelöscht.',
        en: 'Settings now explain what the app logs: sign-ins and downloads. Only administrators can see these records, and they are deleted after 90 days.',
        tr: 'Ayarlar bölümünde artık uygulamanın hangi kayıtları tuttuğunu görebilirsiniz: girişler ve indirmeler. Bu kayıtları yalnızca yöneticiler görür, 90 gün sonra silinirler.',
      },
      {
        de: 'Auf Wunsch kann ein KI-Programm im Stammbaum nachsehen, Vorschläge senden oder etwas ändern. Du musst den Zugang erst einschalten, auch auf dem Server (siehe Anleitung). Es kann nichts löschen und niemanden als verstorben markieren.',
        en: 'If you like, an AI program can look things up in the family tree, send suggestions or make changes. Access is off until you turn it on, on the server as well (see the guide). It cannot delete anything or mark anyone as deceased.',
        tr: 'İsterseniz bir yapay zekâ programı soy ağacında bilgi arayabilir, öneri gönderebilir veya değişiklik yapabilir. Siz açana kadar erişim kapalıdır; sunucuda da açılması gerekir (kılavuza bakın). Hiçbir şeyi silemez ve kimseyi vefat etmiş olarak işaretleyemez.',
        admin: true,
      },
      {
        de: 'Vor wichtigen Schritten, etwa einem Export oder einer neuen Einladung, fragt die App dich erneut nach deinem Passwort.',
        en: 'Before important steps, such as exporting data or sending an invitation, the app asks for your password again.',
        tr: 'Verileri dışa aktarma veya davet gönderme gibi önemli adımlardan önce uygulama şifrenizi yeniden sorar.',
        admin: true,
      },
    ],
  },
  {
    version: '1.1.0',
    date: '2027-01-01',
    title: { de: 'Zeigen, dass die Familie weitergeht', en: 'Show that the family goes on', tr: 'Ailenin devam ettiğini gösterin' },
    items: [
      {
        de: 'Sieht jemand nur einen Teil des Stammbaums, kann an einer Person deiner Wahl stehen, wie viele weitere verborgen sind, z. B. „(+ 385 weitere Personen)“. Nur die Anzahl, keine Namen. Du schaltest es im Profil ein.',
        en: 'If somebody sees only part of the tree, one person you choose can show how many more are hidden, e.g. ‘(+ 385 more people)’. Only the number, no names. You turn it on in the profile.',
        tr: 'Biri soy ağacının yalnızca bir bölümünü görüyorsa, seçtiğiniz bir kişinin yanında kaç kişinin daha gizli olduğu yazabilir, örneğin “(+ 385 kişi daha)”. Yalnızca sayı, isim yok. Bunu profilde açarsınız.',
        admin: true,
      },
    ],
  },
  {
    version: '1.0.1',
    date: '2027-01-01',
    title: { de: 'Kleine Verbesserungen', en: 'Small improvements', tr: 'Küçük iyileştirmeler' },
    items: [
      {
        de: 'Neu erstellte Offline-Dateien starten in der Sprache, auf die der Browser eingestellt ist: Deutsch, Englisch oder Türkisch.',
        en: 'Newly created offline files open in the language your browser is set to: German, English or Turkish.',
        tr: 'Yeni oluşturulan çevrimdışı dosyalar, tarayıcınızın ayarlı olduğu dilde açılır: Almanca, İngilizce veya Türkçe.',
      },
      {
        de: 'Kann die App keine E-Mails mehr verschicken, siehst du das jetzt auf der Startseite, mit einem Rat, was zu tun ist. In den Einstellungen gibt es dazu den Knopf „Testmail an mich“.',
        en: 'If the app can no longer send emails, you now see it on the home page, with advice on what to do. The settings have a new button for this, ‘Test email to me’.',
        tr: 'Uygulama e-posta gönderemezse bunu artık ana sayfada görürsünüz; ne yapmanız gerektiği de orada yazar. Ayarlarda bunun için “Bana deneme e-postası” düğmesi var.',
        admin: true,
      },
      {
        de: 'Sicherung wiederherstellen: Zwei Versuche direkt hintereinander kommen sich nicht mehr in die Quere.',
        en: 'Restoring a backup: two attempts right after each other no longer get in each other’s way.',
        tr: 'Yedeği geri yükleme: Arka arkaya yapılan iki deneme artık birbirine karışmaz.',
        admin: true,
      },
    ],
  },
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
