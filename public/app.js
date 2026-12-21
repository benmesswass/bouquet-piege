(() => {
  'use strict';

  // ---------- état et outils ----------
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const connEl = document.getElementById('conn');
  const socket = io(); // HTTP d'abord puis WebSocket : marche aussi derrière les réseaux qui bloquent les WebSockets

  let S = null; // dernière vue reçue du serveur (null = pas dans une partie)
  const ui = { amount: null, leaveArmed: false, logOpen: false, busy: false };

  const PATH_CODE = ((location.pathname.match(/^\/r\/([a-z]{4})\/?$/i) || [])[1] || '').toUpperCase() || null;
  const LS = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch { /* idem */ } },
  };
  const session = {
    get: () => { try { return JSON.parse(LS.get('bouquet.session')); } catch { return null; } },
    set: (s) => LS.set('bouquet.session', JSON.stringify(s)),
    clear: () => LS.del('bouquet.session'),
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- boucle virale : analytics, WhatsApp, QR code, autres jeux ----------
  const GAME_SLUG = 'bouquet-piege';
  const SITE_URL = 'https://bouquetpiege.onrender.com';
  const OTHER_GAMES = [{"slug": "fil-rouge", "name": "Fil Rouge", "url": "https://filrouge-kn6h.onrender.com"}, {"slug": "minuit-au-village", "name": "Minuit au Village", "url": "https://minuitauvillage.onrender.com"}, {"slug": "agents-doubles", "name": "Agents Doubles", "url": "https://agentsdoubles.onrender.com"}];
  const track = (name, params = {}) => {
    try { window.trackEvent?.(name, { game: GAME_SLUG, ...params }); } catch { /* analytics optionnel */ }
  };
  const inviteUrl = () => `${location.origin}/r/${S.code}`;
  const waUrl = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
  const VIRAL_TEXTS = { inviteWhats: "Inviter sur WhatsApp", qrCaption: "Ou fais scanner ce QR code par tes amis.", shareWhats: "Partager sur WhatsApp", otherGames: "Rejouer à un autre jeu", hub: "Tous les jeux du Salon", waInvite: "Rejoins ma partie de Bouquet Piégé (code {c}) :", waResult: "On vient de finir une partie de Bouquet Piégé entre amis ! À toi de jouer :" };
  const viralText = (k) => (VIRAL_TEXTS[k] || k).replace('{c}', S?.code || '');
  // QR code d'invitation généré sur l'appareil (qrcode-generator vendored dans
  // public/qrcode.js, aucune API externe) : à montrer à la tablée.
  let qrCache = { code: null, svg: '' };
  function qrSvg() {
    if (qrCache.code === S.code) return qrCache.svg;
    let svg = '';
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(inviteUrl());
      qr.make();
      const n = qr.getModuleCount();
      const m = 2; // marge blanche (zone de silence) en modules
      const size = n + m * 2;
      let d = '';
      for (let r = 0; r < n; r++) {
        let c = 0;
        while (c < n) {
          if (qr.isDark(r, c)) {
            let w = 1;
            while (c + w < n && qr.isDark(r, c + w)) w++;
            d += `M${c + m} ${r + m}h${w}v1h-${w}z`;
            c += w;
          } else c++;
        }
      }
      svg = `<svg viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code d'invitation"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
    } catch { svg = ''; }
    qrCache = { code: S.code, svg };
    return svg;
  }
  function inviteExtras() {
    const qr = qrSvg();
    return `<a class="btn block wa" href="${waUrl(`${viralText('waInvite')} ${inviteUrl()}`)}" target="_blank" rel="noopener" data-wa="lobby">${viralText('inviteWhats')}</a>
      ${qr ? `<div class="qr">${qr}</div><p class="muted small">${viralText('qrCaption')}</p>` : ''}`;
  }
  function resultExtras() {
    const utm = 'utm_source=jeu&utm_medium=resultat&utm_campaign=cross-sell';
    const links = OTHER_GAMES.map((g) => `<a class="btn ghost block" href="${g.url}/?${utm}" data-other-game="${esc(g.slug)}">${esc(g.name)}</a>`).join('');
    return `<div class="cross-sell">
      <a class="btn block wa" href="${waUrl(`${viralText('waResult')} ${SITE_URL}/?${utm}`)}" target="_blank" rel="noopener" data-wa="result">${viralText('shareWhats')}</a>
      <h3>${viralText('otherGames')}</h3>
      ${links}
      <a class="btn ghost block" href="https://salondesjeux.onrender.com/?${utm}" data-other-game="hub">${viralText('hub')}</a>
    </div>`;
  }
  // Transitions de partie -> événements analytics (une fois par transition).
  function trackPhase(prev, st) {
    if (!prev || !st) return;
    const players = st.players.filter((p) => !p.spectator && !p.left).length;
    if (prev.phase === 'lobby' && st.phase !== 'lobby') track('game_started', { players });
    if (prev.game && prev.game.phase !== 'over' && st.game?.phase === 'over') track('game_finished', { players });
  }
  document.addEventListener('click', (e) => {
    const wa = e.target.closest?.('[data-wa]');
    if (wa) track('invite_shared', { method: 'whatsapp', from: wa.dataset.wa });
    const other = e.target.closest?.('[data-other-game]');
    if (other) track('other_game_click', { target: other.dataset.otherGame });
  });
  if (PATH_CODE && session.get()?.code !== PATH_CODE) track('invite_landed');

  const frText = (s) => esc(String(s).replace(/ ([:;!?])/g, '\u00a0$1'));
  const isHost = () => S.hostId === S.you;
  const nameOf = (id) => S.game?.names?.[id] || S.players.find((p) => p.id === id)?.name || '?';
  const who = (id) => (id === S.you ? 'Toi' : esc(nameOf(id)));
  const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
  const seatOf = (g, id) => g.seats.find((x) => x.id === id);

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }

  // ---------- narrateur vocal (synthèse vocale du navigateur) ----------
  // Un seul téléphone suffit (par défaut celui de l'hôte). Il ne lit que le journal public.
  const voice = {
    supported: 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window,
    unlocked: false,
    enabled() {
      const v = LS.get('bouquet.narrator');
      if (v === 'on') return true;
      if (v === 'off') return false;
      return !!S && S.hostId === S.you;
    },
    set(on) { LS.set('bouquet.narrator', on ? 'on' : 'off'); },
    pick() {
      const vs = speechSynthesis.getVoices();
      return vs.find((v) => /^fr[-_]FR/i.test(v.lang)) || vs.find((v) => /^fr/i.test(v.lang)) || null;
    },
    // `now` = appelé par un toucher (exigé par iOS pour la 1re lecture) : on parle tout de suite.
    // Sinon on coupe d'abord la phrase en cours, avec un court délai (Safari ignore un speak() juste après cancel()).
    speak(text, { now = false, onResult = null } = {}) {
      if (!this.supported || !this.enabled()) return;
      try {
        const go = () => {
          const u = new SpeechSynthesisUtterance(text);
          u.lang = 'fr-FR';
          u.rate = 0.95;
          const v = this.pick();
          if (v) u.voice = v;
          let done = false;
          const report = (ok) => { if (!done) { done = true; onResult?.(ok); } };
          u.onstart = () => report(true);
          u.onerror = (e) => { console.warn('narrateur :', e.error); report(false); };
          if (onResult) setTimeout(() => report(false), 4000);
          speechSynthesis.resume();
          speechSynthesis.speak(u);
          this.unlocked = true;
        };
        const busy = speechSynthesis.speaking || speechSynthesis.pending;
        if (busy) speechSynthesis.cancel();
        if (busy && !now) setTimeout(go, 150);
        else go();
      } catch { onResult?.(false); }
    },
    unlock() {
      if (this.unlocked || !this.supported || !this.enabled()) return;
      try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); this.unlocked = true; } catch { /* sans gravité */ }
    },
  };

  // Appel au serveur : { ok, ... } ou { ok:false, error:{code,message} } (affiché en toast).
  function send(event, data = {}, { silent = false } = {}) {
    return new Promise((resolve) => {
      socket.timeout(8000).emit(event, data, (err, res) => {
        const r = err ? { ok: false, error: { code: 'TIMEOUT', message: 'Le serveur ne répond pas. Réessaie.' } } : res;
        if (!r.ok && !silent) toast(r.error.message);
        resolve(r);
      });
    });
  }

  // ---------- illustrations ----------
  const ICON = {
    flower: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><circle cx="12" cy="6.6" r="3.9"/><circle cx="17.1" cy="10.3" r="3.9"/><circle cx="15.2" cy="16.4" r="3.9"/><circle cx="8.8" cy="16.4" r="3.9"/><circle cx="6.9" cy="10.3" r="3.9"/></g><circle cx="12" cy="12" r="3.1" fill="#f2c14e"/></svg>',
    skull: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.0 1.2L13.8 7.8L19.6 4.4L16.2 10.2L22.8 12.0L16.2 13.8L19.6 19.6L13.8 16.2L12.0 22.8L10.2 16.2L4.4 19.6L7.8 13.8L1.2 12.0L7.8 10.2L4.4 4.4L10.2 7.8Z"/><circle cx="12" cy="12" r="2.6" fill="#0b1511"/></svg>',
  };
  const DISC_NAME = { flower: 'fleur', skull: 'piège' };
  const disc = (kind, extra = '') => `<span class="disc ${kind} ${extra}" role="img" aria-label="${kind === 'hidden' ? 'disque caché' : DISC_NAME[kind]}">${kind === 'hidden' ? '' : ICON[kind]}</span>`;

  const POSTER = `<svg class="poster" viewBox="0 0 400 230" role="img" aria-label="Trois piles de disques sur une table ; le disque du dessus de la pile centrale montre une fleur">
    <rect width="400" height="230" fill="#10221b"/>
    <g transform="translate(0 46)"><g fill="none" stroke="#2c5244" stroke-width="3" stroke-linecap="round">
      <path d="M-10 60c40-30 80 10 120-14s60-30 90-10"/><path d="M410 40c-40 20-70-14-110 6s-50 26-80 8"/>
    </g>
    <g fill="#2c5244"><ellipse cx="58" cy="38" rx="9" ry="4" transform="rotate(-30 58 38)"/><ellipse cx="150" cy="44" rx="9" ry="4" transform="rotate(25 150 44)"/><ellipse cx="300" cy="30" rx="9" ry="4" transform="rotate(-20 300 30)"/><ellipse cx="352" cy="52" rx="9" ry="4" transform="rotate(35 352 52)"/></g>
    <g fill="#ff7aa2" opacity=".5"><circle cx="40" cy="24" r="4"/><circle cx="364" cy="34" r="4"/><circle cx="120" cy="32" r="3"/></g></g>
    <ellipse cx="200" cy="200" rx="190" ry="34" fill="#173027"/>
    ${[[110, 3, false], [200, 4, true], [290, 2, false]].map(([x, n, open]) => Array.from({ length: n }, (_, i) => {
      const y = 188 - i * 12;
      const top = i === n - 1;
      return `<g><rect x="${x - 36}" y="${y - 6}" width="72" height="12" fill="#d9cfb9"/><ellipse cx="${x}" cy="${y + 6}" rx="36" ry="12" fill="#cfc4ac"/>
        <ellipse cx="${x}" cy="${y - 6}" rx="36" ry="12" fill="${top && open ? '#f6efe0' : '#2f5a4a'}" stroke="#3e6b5a" stroke-width="${top && open ? 0 : 2}"/>
        ${top && open ? `<g transform="translate(${x} ${y - 6}) scale(1.6 .55)" fill="#ff7aa2"><circle cx="0" cy="-6" r="5"/><circle cx="6" cy="-2" r="5"/><circle cx="4" cy="5" r="5"/><circle cx="-4" cy="5" r="5"/><circle cx="-6" cy="-2" r="5"/><circle r="3.6" fill="#f2c14e"/></g>` : ''}</g>`;
    }).join('')).join('')}
  </svg>`;

  function rulesBlock(open = false) {
    return `<details class="rules" ${open ? 'open' : ''}><summary>Comment on joue ?</summary>
      <ol>
        <li>Chacun a 4 disques : 3 fleurs et 1 piège. Les autres ne savent jamais ce que tu as.</li>
        <li>À chaque manche, tout le monde pose d'abord un disque face cachée devant soi.</li>
        <li>Puis, chacun son tour : on ajoute un disque sur sa pile, ou on lance un défi en annonçant combien de fleurs on va retourner.</li>
        <li>Une fois le défi lancé, chacun monte l'annonce ou passe. Le dernier à avoir parlé relève le défi.</li>
        <li>Il retourne d'abord toute sa propre pile, puis choisit chez les autres, toujours le disque du dessus.</li>
      </ol>
      <h4>Qui gagne ?</h4>
      <ul>
        <li>Un défi réussi rapporte un point. <b>Deux points : victoire.</b></li>
        <li>Tomber sur un piège fait perdre un disque : au hasard si c'est le piège d'un autre, au choix si c'est le sien.</li>
        <li>Sans disque, on est éliminé. Le dernier en lice gagne aussi.</li>
      </ul>
    </details>`;
  }

  // ---------- écrans ----------
  function home() {
    const s = session.get();
    const name = LS.get('bouquet.name') || '';
    return `<section class="home">
      ${POSTER}
      <h1>Bouquet Piégé</h1>
      <p class="lead">Des fleurs, un piège, et beaucoup de bluff. Pariez sur ce que cachent les autres. De 3 à 6 joueurs, chacun sur son téléphone.</p>
      <form class="stack" novalidate>
        <div class="stack tight"><label for="name-in">Ton pseudo</label>
          <input type="text" id="name-in" maxlength="20" autocomplete="nickname" enterkeyhint="go" placeholder="Ex. Wass" value="${esc(name)}"></div>
        ${PATH_CODE
          ? `<button class="btn block" data-act="join" data-code="${PATH_CODE}">Rejoindre la partie ${PATH_CODE}</button>
             <button class="btn ghost block" data-act="create">Créer ma propre partie</button>`
          : `<button class="btn block" data-act="create">Créer une partie</button>
             <p class="or">ou rejoindre avec un code</p>
             <div class="row"><input type="text" id="code-in" class="grow" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" aria-label="Code de la partie">
             <button class="btn ghost" data-act="join">Rejoindre</button></div>`}
      </form>
      ${s?.code && s.code !== PATH_CODE ? `<button class="resume" data-act="resume">Reprendre la partie <b>${esc(s.code)}</b></button>` : ''}
      ${rulesBlock()}
      <p class="foot"><a href="https://bouquetpiege.onrender.com/regles/">Règles complètes</a> · <a href="https://bouquetpiege.onrender.com/faq/">Questions</a><br>Projet personnel, gratuit et non commercial, sans lien avec un éditeur de jeux. <a href="#" data-cookies>Cookies</a></p>
    </section>`;
  }

  function scoreboard(highlight = []) {
    const sc = S.scores || {};
    const rows = S.players.filter((p) => sc[p.id]?.games).map((p) => ({ p, ...sc[p.id] }))
      .sort((a, b) => b.wins - a.wins || a.games - b.games || a.p.name.localeCompare(b.p.name));
    if (!rows.length) return '';
    return `<ol class="scores">${rows.map((r) => {
      const rank = 1 + rows.filter((x) => x.wins > r.wins).length;
      return `<li><span class="rank ${rank === 1 ? 'top' : ''}">${rank}</span><span class="pname">${esc(r.p.name)}${r.p.id === S.you ? ' <span class="tag you">toi</span>' : ''}</span>${highlight.includes(r.p.id) ? '<span class="plus">+1</span>' : ''}<b>${r.wins}</b><span class="muted small">/ ${r.games}</span></li>`;
    }).join('')}</ol>`;
  }

  function voiceBlock() {
    if (!voice.supported) return '<p class="muted small">La voix n\'est pas disponible dans ce navigateur : ouvre le lien dans Safari ou Chrome.</p>';
    const on = voice.enabled();
    return `<div class="row"><button class="btn ${on ? '' : 'ghost'} grow" data-act="voiceToggle" aria-pressed="${on}">${on ? 'Activé sur ce téléphone' : 'Désactivé sur ce téléphone'}</button>
      <button class="btn ghost" data-act="voiceTest">Tester</button></div>`;
  }

  function lobby() {
    const host = isHost();
    const n = S.players.filter((p) => !p.spectator && !p.left).length;
    const ok = n >= S.limits.min && n <= S.limits.max;
    const sb = scoreboard();
    return `<section>
      <div class="invite">
        <p class="muted">Code de la partie</p>
        <div class="big-code">${esc(S.code)}</div>
        <button class="btn block" data-act="share">Inviter des joueurs</button>
        ${inviteExtras()}
      </div>
      <div class="section">
        <div class="spread"><h3>Joueurs</h3><span class="muted">${n} / ${S.limits.max}</span></div>
        <ul class="plist">${S.players.filter((p) => !p.left).map((p) => playerRow(p, host)).join('')}</ul>
        ${ok ? '' : `<p class="muted small">Il faut entre ${S.limits.min} et ${S.limits.max} joueurs.</p>`}
      </div>
      ${sb ? `<div class="section"><div class="spread"><h3>Classement de la soirée</h3><span class="muted small">victoires / parties</span></div>${sb}
        ${host ? '<button class="btn ghost block small" data-act="resetScores">Remettre les scores à zéro</button>' : ''}</div>` : ''}
      <div class="section"><h3>Narrateur vocal</h3>
        <p class="muted small">Un seul téléphone suffit : il annonce les manches, les défis et chaque disque retourné.</p>${voiceBlock()}</div>
      <div class="section">
        ${host ? `<button class="btn block" data-act="start" ${ok ? '' : 'disabled'}>Lancer la partie</button>` : '<p class="waiting">L\'hôte prépare la partie…</p>'}
      </div>
      ${rulesBlock()}
    </section>`;
  }

  function playerRow(p, host) {
    const tags = [
      p.id === S.hostId ? '<span class="tag">hôte</span>' : '',
      p.id === S.you ? '<span class="tag you">toi</span>' : '',
      p.spectator ? '<span class="tag">prochaine partie</span>' : '',
      p.connected ? '' : '<span class="tag">hors ligne</span>',
    ].join('');
    const canKick = host && p.id !== S.you && (S.phase === 'lobby' || S.game?.phase === 'over');
    return `<li class="${p.connected ? '' : 'off'}"><span class="dot"></span><span class="pname">${esc(p.name)}</span>${tags}
      ${canKick ? `<button class="kick" data-act="kick" data-id="${esc(p.id)}" aria-label="Retirer ${esc(p.name)}">Retirer</button>` : ''}</li>`;
  }

  // Bandeau d'état : ce qui se passe, et à qui c'est.
  function status(g) {
    const mine = g.current === S.you;
    const bid = g.bid ? `<div class="bidbox"><b>${g.bid.value}</b><span>${g.bid.value > 1 ? 'fleurs annoncées' : 'fleur annoncée'} par ${who(g.bid.by)}</span></div>` : '';
    let title;
    let sub = '';
    switch (g.phase) {
      case 'place': {
        const waiting = g.seats.filter((x) => !x.eliminated && x.stack === 0).map((x) => who(x.id));
        title = 'Chacun pose un disque';
        sub = waiting.length ? `On attend : ${waiting.join(', ')}.` : '';
        break;
      }
      case 'turn':
        title = mine ? 'À toi de jouer' : `Au tour de ${who(g.current)}`;
        sub = `${plural(g.onTable, 'disque')} sur la table.`;
        break;
      case 'bid':
        title = mine ? 'Monte l\'annonce ou passe' : `${who(g.current)} réfléchit…`;
        break;
      case 'reveal':
        title = g.bid.by === S.you ? 'Retourne les disques' : `${who(g.bid.by)} retourne les disques`;
        sub = `${g.found} / ${g.bid.value} ${g.bid.value > 1 ? 'fleurs trouvées' : 'fleur trouvée'}.`;
        break;
      case 'discard':
        title = g.bid.by === S.you ? 'Ton propre piège !' : `${who(g.bid.by)} est tombé sur son propre piège`;
        sub = g.bid.by === S.you ? '' : 'Il choisit en secret le disque qu\'il perd.';
        break;
      default:
        title = '';
    }
    if (!title) return '';
    return `<div class="status"><span class="kicker">Manche ${g.round}</span><h2>${title}</h2>${bid}${sub ? `<p class="muted small">${sub}</p>` : ''}</div>`;
  }

  // Panneau d'action du joueur, selon la phase.
  function actions(g) {
    const m = g.me;
    const me = seatOf(g, S.you);
    if (!m) return '<p class="waiting">Tu regardes cette partie. Tu joueras à la suivante.</p>';
    if (me.eliminated) return g.phase === 'over' ? '' : '<p class="waiting">Tu es éliminé. Regarde les autres finir !</p>';
    const hand = m.hand;
    const placeBtns = (what) => `<div class="row">
      <button class="btn grow" data-act="place" data-kind="flower" ${hand.flower ? '' : 'disabled'}>${disc('flower')} ${what} une fleur</button>
      <button class="btn dark grow" data-act="place" data-kind="skull" ${hand.skull ? '' : 'disabled'}>${disc('skull')} ${what} le piège</button></div>`;

    if (g.phase === 'place') {
      if (me.stack) return '<p class="waiting">Disque posé. On attend les autres…</p>';
      return `<div class="panel"><p class="kicker">Pose ton premier disque</p>${placeBtns('Poser')}</div>`;
    }
    if (g.phase === 'turn' && g.current === S.you) {
      const can = hand.flower + hand.skull > 0;
      return `<div class="panel">
        ${can ? `<p class="kicker">Ajoute un disque sur ta pile…</p>${placeBtns('Ajouter')}<p class="or">… ou lance le défi</p>`
          : '<p class="kicker">Plus de disque en main : tu dois lancer le défi</p>'}
        ${stepper(1, g.onTable)}
        <button class="btn block" data-act="challenge">Je retourne ${plural(amount(1, g.onTable), 'fleur')}</button></div>`;
    }
    if (g.phase === 'bid' && g.current === S.you) {
      const min = g.bid.value + 1;
      return `<div class="panel"><p class="kicker">Tu montes ou tu passes ?</p>
        ${stepper(min, g.onTable)}
        <div class="row"><button class="btn grow" data-act="raise">Monter à ${amount(min, g.onTable)}</button>
          <button class="btn ghost grow" data-act="pass">Passer</button></div></div>`;
    }
    if (g.phase === 'reveal' && g.bid.by === S.you) {
      return '<div class="panel"><p class="kicker">À toi de retourner</p><p>Touche « Retourner » sous la pile d\'un adversaire : tu découvres son disque du dessus.</p></div>';
    }
    if (g.phase === 'discard' && g.bid.by === S.you) {
      return `<div class="panel"><p class="kicker">Choisis le disque que tu perds</p><p class="small muted">Les autres ne sauront pas lequel.</p>
        <div class="row"><button class="btn grow" data-act="discard" data-kind="flower" ${m.discs.flower ? '' : 'disabled'}>${disc('flower')} Une fleur</button>
          <button class="btn dark grow" data-act="discard" data-kind="skull" ${m.discs.skull ? '' : 'disabled'}>${disc('skull')} Mon piège</button></div></div>`;
    }
    return '';
  }

  const amount = (min, max) => Math.min(max, Math.max(min, ui.amount ?? min));
  function stepper(min, max) {
    const v = amount(min, max);
    return `<div class="stepper"><button data-act="minus" data-min="${min}" data-max="${max}" ${v <= min ? 'disabled' : ''} aria-label="Moins">−</button>
      <b aria-live="polite">${v}</b><button data-act="plus" data-min="${min}" data-max="${max}" ${v >= max ? 'disabled' : ''} aria-label="Plus">+</button>
      <span class="muted small">sur ${max}</span></div>`;
  }

  function seat(g, x) {
    const meSeat = x.id === S.you;
    const points = `<span class="mat ${x.wins ? 'won' : ''}">${x.wins}/${g.winsNeeded} point${x.wins > 1 ? 's' : ''}</span>`;
    const inHand = meSeat && g.me
      ? `en main : ${plural(g.me.hand.flower, 'fleur')}${g.me.hand.skull ? ' + piège' : ''}`
      : `${x.inHand} en main`;
    // Pile, du bas vers le haut : disques cachés puis disques retournés (le dernier est le dessus).
    const flipped = x.shown.slice().reverse();
    const hiddenCount = x.stack - flipped.length;
    const pile = meSeat && g.me
      ? g.me.stack.map((k, i) => disc(k, i < hiddenCount ? 'own' : '')).join('')
      : [...Array(hiddenCount).fill('hidden'), ...flipped].map((k) => disc(k)).join('');
    const canFlip = g.phase === 'reveal' && g.bid.by === S.you && !meSeat && hiddenCount > 0;
    const tags = [
      meSeat ? '<span class="tag you">toi</span>' : '',
      g.phase === 'bid' && g.passed[x.id] ? '<span class="tag">passe</span>' : '',
      g.bid?.by === x.id && g.phase !== 'over' ? '<span class="tag gold">défi</span>' : '',
      x.eliminated ? '<span class="tag">éliminé</span>' : '',
    ].join('');
    return `<div class="seat ${g.current === x.id ? 'turn' : ''} ${meSeat ? 'me' : ''} ${x.eliminated ? 'out' : ''}">
      <div class="spread"><div class="sline"><b>${esc(nameOf(x.id))}</b>${tags}</div>${points}</div>
      <p class="muted small">${plural(x.discs, 'disque')} · ${inHand}</p>
      <div class="pile"><span class="lbl">${!x.stack ? 'pas de pile' : meSeat && g.me ? 'ta pile (toi seul la vois)' : 'pile'}</span>${pile}</div>
      ${canFlip ? `<button class="btn block small" data-act="flip" data-id="${esc(x.id)}">Retourner chez ${esc(nameOf(x.id))}</button>` : ''}
    </div>`;
  }

  function seats(g) {
    // On commence par soi, puis les autres dans l'ordre de jeu.
    const i = Math.max(0, g.order.indexOf(S.you));
    const order = [...g.order.slice(i), ...g.order.slice(0, i)];
    return order.map((id) => seat(g, seatOf(g, id))).join('');
  }

  function roundEnd(g) {
    const o = g.outcome;
    const c = who(o.challenger);
    const mineC = o.challenger === S.you;
    const title = o.success ? `${mineC ? 'Défi réussi !' : `${c} réussit son défi`}` : mineC ? 'Raté : piège !' : `${c} tombe sur un piège`;
    const detail = o.success
      ? `${mineC ? 'Tu marques' : 'Il marque'} un point.`
      : `${o.skullOwner === o.challenger ? (mineC ? 'Ton propre piège.' : 'Son propre piège.') : o.skullOwner === S.you ? 'Ton piège a fonctionné !' : `Le piège de ${esc(nameOf(o.skullOwner))}.`} ${mineC ? `Tu perds ${o.lost === 'skull' ? 'ton piège' : 'une fleur'}.` : 'Il perd un disque.'}`;
    return `<div class="result ${o.success ? '' : 'fail'}"><h2>${title}</h2><p>${detail}</p></div>
      <button class="btn block" data-act="next">Manche suivante</button>`;
  }

  function over(g) {
    const mine = g.winner === S.you;
    return `<div class="result"><h2>${mine ? 'Tu gagnes la partie !' : `${esc(nameOf(g.winner))} gagne !`}</h2><p>${frText(g.log.at(-1))}</p></div>
      ${isHost() ? '<button class="btn block" data-act="reset">Nouvelle partie</button>' : '<p class="waiting">L\'hôte peut relancer une partie.</p>'}
      ${resultExtras()}
      <div class="section"><div class="spread"><h3>Classement de la soirée</h3><span class="muted small">victoires / parties</span></div>${scoreboard([g.winner])}</div>`;
  }

  function logBlock(g) {
    const items = g.log.slice().reverse();
    const shown = ui.logOpen ? items : items.slice(0, 4);
    return `<div class="section"><h3>Journal</h3><ol class="log">${shown.map((t) => `<li>${frText(t)}</li>`).join('')}</ol>
      ${items.length > 4 ? `<button class="btn ghost small" data-act="toggleLog">${ui.logOpen ? 'Réduire' : `Tout afficher (${items.length})`}</button>` : ''}</div>`;
  }

  function game() {
    const g = S.game;
    return `<section class="stack">
      ${g.phase === 'over' ? over(g) : ''}
      ${g.phase === 'roundEnd' ? roundEnd(g) : ''}
      ${status(g)}
      ${actions(g)}
      ${seats(g)}
      ${logBlock(g)}
    </section>`;
  }

  function render() {
    const keep = {};
    app.querySelectorAll('input[id]').forEach((el) => { keep[el.id] = el.value; });
    const focused = document.activeElement?.id;
    app.innerHTML = S
      ? `<header class="bar"><span class="brand"><i aria-hidden="true"></i>Bouquet Piégé</span><span class="code-chip">${esc(S.code)}</span>
          <button class="btn ghost small" data-act="leave">${ui.leaveArmed ? 'Sûr ?' : 'Quitter'}</button></header>${S.phase === 'lobby' ? lobby() : game()}`
      : home();
    for (const [id, value] of Object.entries(keep)) { const el = document.getElementById(id); if (el) el.value = value; }
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  }

  // À voix haute : les nouvelles lignes du journal (publiques), au plus 3 à la fois.
  function narrate(prev) {
    const g = S?.game;
    if (!g || !prev?.game) return;
    const fresh = g.logCount - prev.game.logCount;
    if (fresh <= 0 || fresh > g.log.length) return;
    const text = g.log.slice(-Math.min(fresh, 3)).map((t) => t.replace(/\s*\([^)]*\)/g, '')).join(' ');
    voice.speak(text);
  }

  // ---------- actions ----------
  function readName() {
    const el = document.getElementById('name-in');
    const v = el?.value.trim();
    if (!v) { toast('Choisis un pseudo.'); el?.focus(); }
    return v;
  }

  function enterRoom(res, name) {
    session.set({ code: res.code, token: res.token, name });
    LS.set('bouquet.name', name);
    if (location.pathname !== `/r/${res.code}`) history.replaceState(null, '', `/r/${res.code}`);
  }

  async function doCreate() {
    const name = readName();
    if (!name) return;
    const r = await send('room:create', { name });
    if (r.ok) { enterRoom(r, name); track('room_created'); }
  }

  async function doJoin(codeArg) {
    const name = readName();
    if (!name) return;
    const code = (codeArg || document.getElementById('code-in')?.value || '').trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return toast('Entre le code à 4 lettres.');
    const s = session.get();
    const r = await send('room:join', { code, name, token: s?.code === code ? s.token : undefined });
    if (r.ok) { enterRoom(r, name); track('player_joined', { via: codeArg ? 'invite' : 'code' }); }
    return undefined;
  }

  async function rejoin(s, quiet) {
    const r = await send('room:join', { code: s.code, name: s.name, token: s.token }, { silent: true });
    if (r.ok) return session.set({ ...s, token: r.token });
    if (r.error.code === 'ROOM_NOT_FOUND') {
      session.clear();
      S = null;
      history.replaceState(null, '', '/');
      if (!quiet) toast("Cette partie n'existe plus.");
      render();
    }
    return undefined;
  }

  function backHome() {
    session.clear();
    S = null;
    ui.leaveArmed = false;
    history.replaceState(null, '', '/');
    render();
  }

  async function share() {
    const url = inviteUrl();
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Bouquet Piégé', text: `Rejoins ma partie (code ${S.code})`, url });
        track('invite_shared', { method: 'share' });
        return;
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      track('invite_shared', { method: 'copy' });
      toast('Lien copié !');
    } catch {
      toast(url);
    }
  }

  // Évite les doubles touchers pendant qu'une action part au serveur.
  async function act(event, data) {
    if (ui.busy) return null;
    ui.busy = true;
    try { return await send(event, data); } finally { ui.busy = false; }
  }

  const step = (b, d) => {
    const min = Number(b.dataset.min);
    const max = Number(b.dataset.max);
    ui.amount = Math.min(max, Math.max(min, (ui.amount ?? min) + d));
    render();
  };

  const handlers = {
    create: () => doCreate(),
    join: (b) => doJoin(b.dataset.code),
    resume: () => rejoin(session.get(), false),
    share: () => share(),
    leave: async () => {
      if (!ui.leaveArmed) {
        ui.leaveArmed = true;
        render();
        setTimeout(() => { if (ui.leaveArmed) { ui.leaveArmed = false; if (S) render(); } }, 3000);
        return;
      }
      await send('room:leave');
      backHome();
    },
    kick: (b) => send('lobby:kick', { playerId: b.dataset.id }),
    start: () => send('game:start'),
    place: (b) => act('game:place', { kind: b.dataset.kind }),
    minus: (b) => step(b, -1),
    plus: (b) => step(b, +1),
    challenge: () => act('game:challenge', { value: amount(1, S.game.onTable) }),
    raise: () => act('game:raise', { value: amount(S.game.bid.value + 1, S.game.onTable) }),
    pass: () => act('game:pass'),
    flip: (b) => act('game:flip', { target: b.dataset.id }),
    discard: (b) => act('game:discard', { kind: b.dataset.kind }),
    next: () => act('game:nextRound'),
    toggleLog: () => { ui.logOpen = !ui.logOpen; render(); },
    reset: () => send('game:reset'),
    resetScores: () => send('scores:reset'),
    voiceToggle: () => {
      voice.set(!voice.enabled());
      if (voice.enabled()) voice.speak('Narrateur activé.', { now: true });
      render();
    },
    voiceTest: () => {
      if (!voice.enabled()) voice.set(true);
      toast('Test de la voix…');
      voice.speak('Bienvenue à Bouquet Piégé. Qui cache un piège sous ses fleurs ?', {
        now: true,
        onResult: (ok) => { if (!ok) toast('Aucun son : monte le volume, désactive le mode silencieux, ou ouvre le lien dans Safari ou Chrome (pas dans WhatsApp).'); },
      });
      render();
    },
  };

  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    e.preventDefault();
    handlers[b.dataset.act]?.(b);
  });
  app.addEventListener('submit', (e) => {
    e.preventDefault();
    if (PATH_CODE) doJoin(PATH_CODE);
    else if (document.getElementById('code-in')?.value.trim()) doJoin();
    else doCreate();
  });

  // Écran allumé pendant la partie (si le navigateur le permet).
  let wakeLock = null;
  async function keepAwake() {
    if (wakeLock || !S || S.phase === 'lobby' || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* refusé : sans gravité */ }
  }
  document.addEventListener('click', keepAwake);
  document.addEventListener('click', () => voice.unlock()); // après les boutons : rien à faire si un bouton a déjà parlé
  document.addEventListener('visibilitychange', keepAwake);

  // ---------- temps réel ----------
  let connTimer = null;
  socket.on('connect', () => {
    clearTimeout(connTimer);
    connEl.hidden = true;
    const s = session.get();
    if (s && (S || s.code === PATH_CODE)) rejoin(s, !S);
  });
  socket.on('disconnect', () => {
    clearTimeout(connTimer);
    connTimer = setTimeout(() => { if (S) connEl.hidden = false; }, 1500);
  });

  // Mon tour commence quand je deviens le joueur à agir (ou celui qui retourne / défausse).
  const actor = (g) => (g && ['turn', 'bid'].includes(g.phase) ? g.current : g && ['reveal', 'discard'].includes(g.phase) ? g.bid.by : null);

  socket.on('state', (st) => {
    const prev = S;
    S = st;
    trackPhase(prev, st);
    const g = st.game;
    if (!prev || prev.phase !== st.phase) {
      ui.leaveArmed = false;
      ui.logOpen = false;
      window.scrollTo(0, 0);
    }
    if (prev?.game?.phase !== g?.phase || prev?.game?.current !== g?.current) ui.amount = null;
    const mineNow = actor(g) === st.you;
    if (mineNow && (actor(prev?.game) !== st.you || prev?.game?.phase !== g.phase)) {
      navigator.vibrate?.([120, 80, 120]);
      toast(g.phase === 'reveal' ? 'À toi de retourner !' : g.phase === 'discard' ? 'Choisis le disque que tu perds.' : 'À toi de jouer !');
    }
    if (g && prev?.game && g.round !== prev.game.round) window.scrollTo(0, 0);
    render();
    narrate(prev);
  });

  socket.on('kicked', () => {
    toast("L'hôte t'a retiré de la partie.");
    backHome();
  });

  render();
})();
