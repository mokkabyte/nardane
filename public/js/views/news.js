// Neuigkeiten: Versionshistorie für Anwender (Inhalt in changelog.js, je Sprache).
import * as St from '../store.js';
import { esc, icon, sourceNote } from '../ui.js';
import { t, N_, getLang, locale } from '../i18n.js';
import { APP_VERSION } from '../changelog.js';
import { changelogFor } from '../versionen.js';
import { markNewsSeen } from '../news-badge.js';

const fmtDay = iso => {
  try { return new Date(`${iso}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return iso; }
};

export default {
  title: N_('Neuigkeiten'),
  inspector: false,
  render(el) {
    const list = changelogFor(getLang(), { admin: St.can('admin') });
    el.innerHTML = `<div class="page news-page">
      <p class="news-lead">${esc(t('Hier steht, was sich in der App geändert hat.'))} <span class="news-ver">${esc(t('Version {v}', { v: APP_VERSION.replace(/\.0$/, '') }))}</span></p>
      ${list.map((v, i) => `<section class="panel news-rel${i === 0 ? ' latest' : ''}">
        <header><h3>${esc(v.title)}</h3><small>${esc(t('Version {v}', { v: v.version.replace(/\.0$/, '') }))} · ${esc(fmtDay(v.date))}</small></header>
        <ul>${v.items.map(it => `<li>${esc(it.text)}${it.admin ? ` <span class="chip news-admin" title="${esc(t('Nur für Administratoren sichtbar'))}">${icon('shield', 11)} ${esc(t('Admin'))}</span>` : ''}</li>`).join('')}</ul>
      </section>`).join('')}
      ${sourceNote()}
    </div>`;
    markNewsSeen();
  },
};
