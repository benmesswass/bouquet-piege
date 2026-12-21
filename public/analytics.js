// Mesure d'audience (Google Analytics 4), chargée seulement après accord du visiteur (bandeau Accepter / Refuser).
// Le choix est gardé sur l'appareil ; window.cookieChoice() rouvre le bandeau (lien « Cookies » en bas de page).
(() => {
  'use strict';
  const GA_ID = 'G-KZS9ZP2GPJ';
  const KEY = 'analytics.consent';
  // Textes choisis selon la langue de la page au moment de l'affichage (elle peut changer, ex. salle en arabe).
  const TEXTS = {
    fr: { text: 'On compte les visites avec Google Analytics (cookies). Tu es d’accord ?', yes: 'Accepter', no: 'Refuser' },
    ar: { text: 'نحسب عدد الزيارات عبر Google Analytics (ملفات تعريف الارتباط). هل توافق؟', yes: 'موافق', no: 'رفض' },
  };
  const isAr = () => document.documentElement.lang === 'ar';
  const texts = () => (isAr() ? TEXTS.ar : TEXTS.fr);
  const store = {
    get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
    set: (v) => { try { localStorage.setItem(KEY, v); } catch { /* navigation privée */ } },
  };

  function load() {
    if (window.__gaLoaded || !/^G-[A-Z0-9]+$/.test(GA_ID)) return;
    window.__gaLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    // Les codes de salle (/r/ABCD) sont remplacés pour ne pas éparpiller les statistiques.
    window.gtag('config', GA_ID, { page_location: location.href.replace(/\/r\/[A-Za-z]{4}\b/, '/r/salle') });
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(s);
  }

  // Événements produit (partie créée, invitation partagée…) : envoyés seulement
  // si le visiteur a accepté et que GA est chargé ; sinon, aucun envoi (no-op).
  window.trackEvent = (name, params = {}) => {
    try {
      if (store.get() !== 'yes' || typeof window.gtag !== 'function') return;
      window.gtag('event', name, params || {});
    } catch { /* la mesure ne doit jamais casser le jeu */ }
  };

  function banner() {
    if (document.getElementById('consent')) return;
    const box = document.createElement('div');
    box.id = 'consent';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Cookies');

    box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;max-width:560px;margin:0 auto;'
      + 'background:#1f2430;color:#fff;border-radius:14px;padding:14px 16px;box-shadow:0 8px 30px rgba(0,0,0,.35);font:15px/1.45 system-ui,sans-serif;'
      + 'display:flex;flex-wrap:wrap;gap:10px;align-items:center';
    const p = document.createElement('p');
    p.style.cssText = 'margin:0;flex:1 1 220px';
    const btn = (value) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.choice = value;
      // Les deux choix ont la même taille et la même visibilité (exigence CNIL).
      b.style.cssText = 'flex:1 1 110px;min-height:44px;padding:8px 14px;border-radius:10px;font:600 15px system-ui,sans-serif;cursor:pointer;border:2px solid #fff;background:transparent;color:#fff';
      b.addEventListener('click', () => {
        store.set(value);
        box.remove();
        if (value === 'yes') load();
      });
      return b;
    };
    box.append(p, btn('no'), btn('yes'));
    document.body.appendChild(box);
    translate();
  }

  function translate() {
    const box = document.getElementById('consent');
    if (!box) return;
    const T = texts();
    box.dir = isAr() ? 'rtl' : 'ltr';
    box.querySelector('p').textContent = T.text;
    for (const b of box.querySelectorAll('button')) b.textContent = b.dataset.choice === 'yes' ? T.yes : T.no;
  }
  new MutationObserver(translate).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

  window.cookieChoice = () => {
    // Retirer son accord est aussi simple que le donner : on oublie le choix et on redemande.
    if (store.get() === 'yes') {
      store.set('');
      for (const c of document.cookie.split(';')) {
        const name = c.split('=')[0].trim();
        if (!name.startsWith('_ga')) continue;
        document.cookie = `${name}=; Max-Age=0; path=/`;
        document.cookie = `${name}=; Max-Age=0; path=/; domain=${location.hostname}`;
      }
      location.reload();
      return;
    }
    banner();
  };

  // Tout lien ou bouton marqué data-cookies (ex. « Cookies » en bas de page) rouvre le choix.
  document.addEventListener('click', (e) => {
    const el = e.target.closest && e.target.closest('[data-cookies]');
    if (!el) return;
    e.preventDefault();
    window.cookieChoice();
  });

  const choice = store.get();
  if (choice === 'yes') load();
  else if (!choice) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', banner);
    else banner();
  }
})();
