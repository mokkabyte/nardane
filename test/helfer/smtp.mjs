// Nachgestellter Mailserver für Tests (nur auf diesem Rechner, ohne Verschlüsselung). Nimmt alles an; über `antwort` lehnt er ab,
// z. B. s.antwort.anmeldung = '535 5.7.8 Authentication failed'. Zählt Verbindungen und Anmeldungen und merkt sich die Mails.
import net from 'node:net';

export async function mailserver() {
  const s = { antwort: {}, verbindungen: 0, anmeldungen: 0, mails: [] };
  const offen = new Set();
  const server = net.createServer(sock => {
    s.verbindungen++;
    offen.add(sock);
    sock.on('close', () => offen.delete(sock)).on('error', () => {});
    const sag = z => sock.write(`${z}\r\n`);
    let rest = '', mail = null, inhalt = false;
    sag(s.antwort.gruss || '220 test ESMTP');
    sock.on('data', d => {
      rest += d;
      for (let i; (i = rest.indexOf('\r\n')) >= 0;) {
        const z = rest.slice(0, i), wort = z.split(/[ :]/)[0].toUpperCase();
        rest = rest.slice(i + 2);
        if (inhalt) {
          if (z !== '.') { mail.text += `${z}\n`; continue; }
          inhalt = false;
          if (!s.antwort.nachricht) s.mails.push(mail);
          sag(s.antwort.nachricht || '250 angenommen');
        } else if (wort === 'EHLO') sock.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (wort === 'AUTH') { s.anmeldungen++; sag(s.antwort.anmeldung || '235 ok'); }
        else if (wort === 'MAIL') { mail = { von: z, an: [], text: '' }; sag(s.antwort.absender || '250 ok'); }
        else if (wort === 'RCPT') { mail.an.push(/<([^>]*)>/.exec(z)[1]); sag(s.antwort.empfaenger || '250 ok'); }
        else if (wort === 'DATA') { inhalt = true; sag('354 bitte'); }
        else if (wort === 'QUIT') { sag('221 bis bald'); sock.end(); }
        else sag('500 ?');
      }
    });
  });
  const an = port => new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  await an(0);
  const { port } = server.address();
  return Object.assign(s, {
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), SMTP_SECURE: 'none', SMTP_USER: 'postfach@example.org', SMTP_PASS: 'Streng-geheim-7', SMTP_TIMEOUT: '3000' },
    /** Netzstörung: nicht mehr erreichbar, und wieder da */
    aus: () => new Promise(r => { server.close(r); for (const x of offen) x.destroy(); }),
    an: () => an(port),
  });
}
