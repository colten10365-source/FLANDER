/* flander - hub shell, catalog browsing, settings and live chat client. */
(function () {
  'use strict';

  var LS = {
    fav: 'flander.favs',
    recent: 'flander.recent',
    name: 'flander.name',
    settings: 'flander.settings'
  };

  /* The site used to store under nova.*. Carry anything saved then across to
     the new keys once, so the rename costs nobody their favourites. */
  (function migrate() {
    var pairs = [
      ['nova.favs', LS.fav],
      ['nova.recent', LS.recent],
      ['nova.name', LS.name],
      ['nova.settings', LS.settings]
    ];
    try {
      pairs.forEach(function (pair) {
        var old = localStorage.getItem(pair[0]);
        if (old !== null && localStorage.getItem(pair[1]) === null) {
          localStorage.setItem(pair[1], old);
        }
        if (old !== null) { localStorage.removeItem(pair[0]); }
      });
    } catch (e) {}
  }());

  var DEFAULTS = {
    mode: 'dark',
    theme: 'mono',
    gloss: 100,
    motion: true,
    radius: 18,
    hoverZoom: 112,
    cardSize: 176,
    compact: false,
    covers: true,
    coverSat: 100,
    hideBroken: true,
    defaultView: 'home',
    defaultSort: 'title',
    perPage: 60,
    chatOpen: false,
    chatAuto: false,
    chatTimes: true,
    chatSound: false,
    cloak: 'off',
    autoBlank: false,
    decoy: true,
    intro: true
  };

  var el = {
    grid: document.getElementById('grid'),
    empty: document.getElementById('empty'),
    search: document.getElementById('search'),
    sort: document.getElementById('sort'),
    cats: document.getElementById('cats'),
    themes: document.getElementById('themes'),
    viewTitle: document.getElementById('viewTitle'),
    gridView: document.getElementById('gridView'),
    playerView: document.getElementById('playerView'),
    playTitle: document.getElementById('playTitle'),
    playerNote: document.getElementById('playerNote'),
    frame: document.getElementById('frame'),
    frameWrap: document.getElementById('frameWrap'),
    backBtn: document.getElementById('backBtn'),
    favBtn: document.getElementById('favBtn'),
    reloadBtn: document.getElementById('reloadBtn'),
    fsBtn: document.getElementById('fsBtn'),
    randomBtn: document.getElementById('randomBtn'),
    brandHome: document.getElementById('brandHome'),
    countLine: document.getElementById('countLine'),
    layout: document.getElementById('layout'),
    topnav: document.getElementById('topnav'),
    moreBtn: document.getElementById('moreBtn'),
    moreMenu: document.getElementById('moreMenu'),
    homeView: document.getElementById('homeView'),
    homeGreeting: document.getElementById('homeGreeting'),
    homePlay: document.getElementById('homePlay'),
    homeBrowse: document.getElementById('homeBrowse'),
    homeRandom: document.getElementById('homeRandom'),
    homeRecent: document.getElementById('homeRecent'),
    homeRecentBlock: document.getElementById('homeRecentBlock'),
    homeFavs: document.getElementById('homeFavs'),
    homeFavBlock: document.getElementById('homeFavBlock'),
    homePicks: document.getElementById('homePicks'),
    homePicksBlock: document.getElementById('homePicksBlock'),
    openRecent: document.getElementById('openRecent'),
    sidebar: document.getElementById('sidebar'),
    menuBtn: document.getElementById('menuBtn'),
    main: document.getElementById('main'),
    chat: document.getElementById('chat'),
    chatBtn: document.getElementById('chatBtn'),
    chatClose: document.getElementById('chatClose'),
    chatJoin: document.getElementById('chatJoin'),
    chatBody: document.getElementById('chatBody'),
    nameInput: document.getElementById('nameInput'),
    joinBtn: document.getElementById('joinBtn'),
    joinErr: document.getElementById('joinErr'),
    messages: document.getElementById('messages'),
    onlineStrip: document.getElementById('onlineStrip'),
    chatForm: document.getElementById('chatForm'),
    msgInput: document.getElementById('msgInput'),
    chatStatus: document.getElementById('chatStatus'),
    whoAmI: document.getElementById('whoAmI'),
    onlineCount: document.getElementById('onlineCount'),
    onlineDot: document.getElementById('onlineDot'),
    settingsBtn: document.getElementById('settingsBtn'),
    settingsScrim: document.getElementById('settingsScrim'),
    settingsClose: document.getElementById('settingsClose'),
    settingsDone: document.getElementById('settingsDone'),
    resetBtn: document.getElementById('resetBtn'),
    exportBtn: document.getElementById('exportBtn'),
    importBtn: document.getElementById('importBtn'),
    importFile: document.getElementById('importFile'),
    clearFavs: document.getElementById('clearFavs'),
    clearRecent: document.getElementById('clearRecent'),
    dataLine: document.getElementById('dataLine')
  };

  var state = {
    games: [],
    filtered: [],
    rendered: 0,
    view: 'all',
    section: 'home',
    target: 'home',
    category: null,
    query: '',
    sort: 'title',
    current: null
  };

  /* ---------------- storage ---------------- */

  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  function favs() { return read(LS.fav, []); }
  function isFav(id) { return favs().indexOf(id) >= 0; }

  function toggleFav(id) {
    var list = favs();
    var i = list.indexOf(id);
    if (i >= 0) { list.splice(i, 1); } else { list.push(id); }
    write(LS.fav, list);
    return i < 0;
  }

  function pushRecent(id) {
    var list = read(LS.recent, []).filter(function (x) { return x !== id; });
    list.unshift(id);
    write(LS.recent, list.slice(0, 40));
  }

  /* ---------------- settings ---------------- */

  var settings = {};

  function loadSettings() {
    var saved = read(LS.settings, {}) || {};
    settings = {};
    Object.keys(DEFAULTS).forEach(function (key) {
      settings[key] = (key in saved) ? saved[key] : DEFAULTS[key];
    });
  }

  function saveSettings() { write(LS.settings, settings); }

  function applySettings() {
    var root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.mode = settings.mode;
    root.dataset.motion = settings.motion ? 'on' : 'off';
    root.dataset.covers = settings.covers ? 'on' : 'off';
    root.dataset.compact = settings.compact ? 'on' : 'off';
    root.dataset.times = settings.chatTimes ? 'on' : 'off';

    var s = root.style;
    s.setProperty('--gloss', (settings.gloss / 100).toFixed(2));
    s.setProperty('--card-min', settings.cardSize + 'px');
    s.setProperty('--cover-sat', (settings.coverSat / 100).toFixed(2));
    s.setProperty('--radius', settings.radius + 'px');
    s.setProperty('--zoom', (settings.hoverZoom / 100).toFixed(2));
    s.setProperty('--radius-sm', Math.max(4, Math.round(settings.radius * 0.66)) + 'px');

    Array.prototype.forEach.call(el.themes.children, function (b) {
      b.classList.toggle('on', b.dataset.theme === settings.theme);
    });


    if (window.flanderCloak) { window.flanderCloak.apply(settings.cloak); }
  }

  function syncControls() {
    Array.prototype.forEach.call(
      document.querySelectorAll('[data-set]'),
      function (node) {
        var key = node.dataset.set;
        var value = settings[key];
        if (node.tagName === 'SELECT') {
          node.value = String(value);
        } else if (node.type === 'range') {
          node.value = value;
        } else {
          node.setAttribute('aria-checked', value ? 'true' : 'false');
        }
      }
    );
    showValues();
    showDataLine();
  }

  function showValues() {
    var units = { gloss: '%', coverSat: '%', cardSize: 'px', radius: 'px', hoverZoom: '%' };
    Array.prototype.forEach.call(
      document.querySelectorAll('[data-value]'),
      function (node) {
        var key = node.dataset.value;
        node.textContent = settings[key] + (units[key] || '');
      }
    );
  }

  function showDataLine() {
    var f = favs().length;
    var r = read(LS.recent, []).length;
    el.dataLine.textContent = f + ' favourite' + (f === 1 ? '' : 's') +
      ', ' + r + ' recently played';
  }

  function setSetting(key, value) {
    settings[key] = value;
    saveSettings();
    applySettings();
    showValues();

    if (key === 'hideBroken' || key === 'covers' || key === 'perPage') {
      applyFilters();
    }
  }

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-set]'),
    function (node) {
      var key = node.dataset.set;
      if (node.tagName === 'SELECT') {
        node.addEventListener('change', function () {
          var raw = node.value;
          var value = /^\d+$/.test(raw) ? parseInt(raw, 10) : raw;
          setSetting(key, value);
        });
      } else if (node.type === 'range') {
        node.addEventListener('input', function () {
          setSetting(key, parseInt(node.value, 10));
        });
      } else {
        node.addEventListener('click', function () {
          var next = node.getAttribute('aria-checked') !== 'true';
          node.setAttribute('aria-checked', next ? 'true' : 'false');
          setSetting(key, next);
        });
      }
    }
  );

  function openSettings() {
    syncControls();
    el.settingsScrim.hidden = false;
  }

  function closeSettings() { el.settingsScrim.hidden = true; }

  document.getElementById('blankBtn').addEventListener('click', function () {
    if (!window.flanderCloak || !window.flanderCloak.launchBlank()) {
      window.alert('The browser blocked the new window. Allow pop-ups for this site and try again.');
    }
  });

  el.settingsBtn.addEventListener('click', openSettings);
  el.settingsClose.addEventListener('click', closeSettings);
  el.settingsDone.addEventListener('click', closeSettings);
  el.settingsScrim.addEventListener('click', function (e) {
    if (e.target === el.settingsScrim) { closeSettings(); }
  });

  el.resetBtn.addEventListener('click', function () {
    if (!window.confirm('Reset every setting to its default?')) { return; }
    settings = JSON.parse(JSON.stringify(DEFAULTS));
    saveSettings();
    applySettings();
    syncControls();
    applyFilters();
  });

  el.exportBtn.addEventListener('click', function () {
    var payload = {
      settings: settings,
      favourites: favs(),
      recent: read(LS.recent, [])
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'flander-settings.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  });

  el.importBtn.addEventListener('click', function () { el.importFile.click(); });

  el.importFile.addEventListener('change', function () {
    var file = el.importFile.files && el.importFile.files[0];
    if (!file) { return; }
    var reader = new FileReader();
    reader.onload = function () {
      var payload;
      try { payload = JSON.parse(String(reader.result)); }
      catch (e) { window.alert('That file is not valid settings JSON.'); return; }

      if (payload && payload.settings) {
        Object.keys(DEFAULTS).forEach(function (key) {
          if (key in payload.settings) { settings[key] = payload.settings[key]; }
        });
        saveSettings();
      }
      if (payload && Array.isArray(payload.favourites)) { write(LS.fav, payload.favourites); }
      if (payload && Array.isArray(payload.recent)) { write(LS.recent, payload.recent); }

      applySettings();
      syncControls();
      applyFilters();
    };
    reader.readAsText(file);
    el.importFile.value = '';
  });

  el.clearFavs.addEventListener('click', function () {
    write(LS.fav, []);
    showDataLine();
    applyFilters();
  });

  el.clearRecent.addEventListener('click', function () {
    write(LS.recent, []);
    showDataLine();
    applyFilters();
  });

  Array.prototype.forEach.call(el.themes.children, function (b) {
    b.addEventListener('click', function () { setSetting('theme', b.dataset.theme); });
  });

  loadSettings();
  applySettings();

  /* ---------------- catalog ---------------- */

  function normalise(raw, index) {
    var id = raw.id || ('g' + index);
    return {
      id: String(id),
      title: raw.title || raw.label || ('Game ' + id),
      category: (raw.category || 'arcade').toLowerCase(),
      emoji: raw.emoji || '🎮',
      accent: raw.accent || '',
      blurb: raw.blurb || '',
      src: raw.src || raw.url || '',
      cover: raw.cover || raw.imageUrl || '',
      source: raw.source || 'built-in'
    };
  }

  function loadCatalog() {
    return fetch('api/games', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var list = (data.games || []).concat(data.external || []);
        state.games = list.map(normalise).filter(function (g) { return g.src; });
        buildCategories();
        el.countLine.textContent = state.games.length + ' games loaded';
        applyFilters();
      })
      .catch(function (err) {
        el.empty.hidden = false;
        el.empty.textContent = 'Catalog failed to load: ' + err.message;
      });
  }

  function buildCategories() {
    var seen = {};
    state.games.forEach(function (g) { seen[g.category] = (seen[g.category] || 0) + 1; });
    var names = Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a]; });

    el.cats.innerHTML = '';
    names.forEach(function (name) {
      var b = document.createElement('button');
      b.className = 'cat';
      b.textContent = name + ' (' + seen[name] + ')';
      b.dataset.cat = name;
      b.addEventListener('click', function () {
        state.category = state.category === name ? null : name;
        syncCatButtons();
        applyFilters();
      });
      el.cats.appendChild(b);
    });
  }

  function syncCatButtons() {
    Array.prototype.forEach.call(el.cats.children, function (b) {
      b.classList.toggle('on', b.dataset.cat === state.category);
    });
  }

  function baseList() {
    if (state.view === 'fav') {
      var f = favs();
      return state.games.filter(function (g) { return f.indexOf(g.id) >= 0; });
    }
    if (state.view === 'recent') {
      var r = read(LS.recent, []);
      return r.map(function (id) {
        return state.games.filter(function (g) { return g.id === id; })[0];
      }).filter(Boolean);
    }
    if (state.view === 'builtin') {
      return state.games.filter(function (g) { return g.source === 'built-in'; });
    }
    return state.games.slice();
  }

  function applyFilters() {
    var list = baseList();

    if (settings.hideBroken && state.category !== 'needs files') {
      list = list.filter(function (g) { return g.category !== 'needs files'; });
    }

    if (state.category) {
      list = list.filter(function (g) { return g.category === state.category; });
    }

    var q = state.query.trim().toLowerCase();
    if (q) {
      list = list.filter(function (g) {
        return g.title.toLowerCase().indexOf(q) >= 0 ||
               g.category.indexOf(q) >= 0;
      });
    }

    if (state.view !== 'recent') {
      if (state.sort === 'title') {
        list.sort(function (a, b) { return a.title.localeCompare(b.title); });
      } else if (state.sort === 'ztoa') {
        list.sort(function (a, b) { return b.title.localeCompare(a.title); });
      } else if (state.sort === 'category') {
        list.sort(function (a, b) {
          return a.category.localeCompare(b.category) || a.title.localeCompare(b.title);
        });
      } else if (state.sort === 'random') {
        for (var i = list.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var t = list[i]; list[i] = list[j]; list[j] = t;
        }
      }
    }

    state.filtered = list;
    state.rendered = 0;
    el.grid.innerHTML = '';
    el.empty.hidden = list.length > 0;
    if (!list.length) {
      el.empty.textContent = q ? 'No game matches "' + state.query + '".' : 'Nothing here yet.';
    }
    renderMore();
  }

  function renderMore() {
    var slice = state.filtered.slice(state.rendered, state.rendered + settings.perPage);
    if (!slice.length) { return; }
    var frag = document.createDocumentFragment();
    slice.forEach(function (game) { frag.appendChild(cardFor(game)); });
    el.grid.appendChild(frag);
    state.rendered += slice.length;
  }

  function glowNode() {
    var g = document.createElement('span');
    g.className = 'glow';
    return g;
  }

  function cardFor(game) {
    var card = document.createElement('button');
    card.className = 'card';
    card.type = 'button';

    var thumb = document.createElement('div');
    thumb.className = 'thumb';
    if (game.accent) { thumb.style.setProperty('--accent', game.accent); }

    if (game.cover && settings.covers) {
      var img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.src = game.cover;
      img.addEventListener('error', function () {
        img.remove();
        thumb.appendChild(glowNode());
        thumb.appendChild(document.createTextNode(game.emoji));
      });
      thumb.appendChild(img);
    } else {
      thumb.appendChild(glowNode());
      thumb.appendChild(document.createTextNode(game.emoji));
    }

    if (isFav(game.id)) {
      var star = document.createElement('div');
      star.className = 'fav-tag';
      star.textContent = '★';
      card.appendChild(star);
    }

    var body = document.createElement('div');
    body.className = 'card-body';

    var title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = game.title;

    var sub = document.createElement('div');
    sub.className = 'card-sub';
    sub.textContent = game.blurb || game.category;

    body.appendChild(title);
    body.appendChild(sub);
    card.appendChild(thumb);
    card.appendChild(body);

    card.addEventListener('click', function () { openGame(game); });
    return card;
  }

  /* ---------------- player ---------------- */

  function hostOf(url) {
    try { return new URL(url, location.href).host || 'this machine'; }
    catch (e) { return 'this machine'; }
  }

  function openGame(game) {
    state.current = game;
    pushRecent(game.id);
    setSection('player');
    el.playTitle.textContent = game.title;
    el.frame.src = game.src;
    el.playerNote.textContent = game.source === 'built-in'
      ? 'Built-in game, served from this machine.'
      : 'Loaded from ' + hostOf(game.src) + '.';
    syncFavBtn();
    el.main.scrollTop = 0;
    location.hash = 'play/' + encodeURIComponent(game.id);
  }

  function stopGame() {
    el.frame.src = 'about:blank';
    state.current = null;
  }

  /* Leave the player and return to wherever the game was opened from. */
  function closeGame() {
    stopGame();
    if (location.hash) { location.hash = ''; }
    go(state.target || 'home');
  }

  function syncFavBtn() {
    if (!state.current) { return; }
    var on = isFav(state.current.id);
    el.favBtn.textContent = (on ? '★' : '☆') + ' ' + (on ? 'Favourited' : 'Favourite');
  }

  el.backBtn.addEventListener('click', closeGame);
  el.reloadBtn.addEventListener('click', function () {
    if (state.current) { el.frame.src = state.current.src; }
  });
  el.favBtn.addEventListener('click', function () {
    if (!state.current) { return; }
    toggleFav(state.current.id);
    syncFavBtn();
    showDataLine();
  });
  el.fsBtn.addEventListener('click', function () {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (el.frameWrap.requestFullscreen) { el.frameWrap.requestFullscreen(); }
  });
  el.randomBtn.addEventListener('click', function () {
    var pool = state.filtered.length ? state.filtered : state.games;
    if (!pool.length) { return; }
    openGame(pool[Math.floor(Math.random() * pool.length)]);
  });

  /* ---------------- nav / filters ---------------- */

  var VIEW_TITLES = {
    all: 'All games',
    fav: 'Favourites',
    recent: 'Recent',
    builtin: 'Built‑in'
  };

  function selectView(name) {
    state.view = VIEW_TITLES[name] ? name : 'all';
    el.viewTitle.textContent = VIEW_TITLES[state.view];
  }

  /* One main area is visible at a time: home, games, player or browser. */
  function setSection(name) {
    state.section = name;
    el.homeView.hidden = name !== 'home';
    el.gridView.hidden = name !== 'games';
    el.playerView.hidden = name !== 'player';
    if (window.flanderBrowser) {
      if (name === 'browser') { window.flanderBrowser.show(); }
      else { window.flanderBrowser.hide(); }
    }
    el.layout.dataset.section = name;
    el.sidebar.classList.remove('open');
    el.main.scrollTop = 0;
    syncTopnav();
  }

  function syncTopnav() {
    var gamesOn = state.section === 'games' && state.view === 'all';
    var moreOn = state.section === 'games' && (state.view === 'fav' || state.view === 'builtin');
    Array.prototype.forEach.call(el.topnav.querySelectorAll('[data-go]'), function (b) {
      var on = (b.dataset.go === 'all' && gamesOn) ||
               (b.dataset.go === 'browser' && state.section === 'browser');
      b.classList.toggle('active', on);
    });
    el.moreBtn.classList.toggle('active', moreOn);
    Array.prototype.forEach.call(el.moreMenu.querySelectorAll('[data-go]'), function (b) {
      b.classList.toggle('active', state.section === 'games' && state.view === b.dataset.go);
    });
  }

  /* Every navigation goes through here: home, browser, or a game list. */
  function go(target) {
    closeMore();
    if (state.section === 'player') { stopGame(); }
    if (target !== 'player') { state.target = target; }

    if (target === 'home') {
      renderHome();
      setSection('home');
    } else if (target === 'browser') {
      setSection('browser');
    } else {
      selectView(target);
      applyFilters();
      setSection('games');
    }
  }

  function closeMore() {
    el.moreMenu.hidden = true;
    el.moreBtn.setAttribute('aria-expanded', 'false');
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (b) {
    b.addEventListener('click', function () { go(b.dataset.go); });
  });

  el.moreBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = el.moreMenu.hidden;
    el.moreMenu.hidden = !open;
    el.moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.addEventListener('click', function (e) {
    if (!el.moreMenu.hidden && !el.moreMenu.contains(e.target)) { closeMore(); }
  });

  /* ---------------- home ---------------- */

  function pick(list, n) {
    var copy = list.slice();
    for (var i = copy.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = copy[i]; copy[i] = copy[j]; copy[j] = t;
    }
    return copy.slice(0, n);
  }

  function fillHome(node, block, games) {
    node.innerHTML = '';
    block.hidden = games.length === 0;
    games.forEach(function (g) { node.appendChild(cardFor(g)); });
  }

  function renderHome() {
    var hour = new Date().getHours();
    var hello = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    var who = read(LS.name, '');
    el.homeGreeting.textContent = who ? hello + ', ' + who : hello;

    var byId = {};
    state.games.forEach(function (g) { byId[g.id] = g; });
    var visible = function (g) { return g && !(settings.hideBroken && g.category === 'needs files'); };

    var recent = read(LS.recent, []).map(function (id) { return byId[id]; }).filter(visible).slice(0, 6);
    var favs_ = favs().map(function (id) { return byId[id]; }).filter(visible).slice(0, 6);
    var builtin = state.games.filter(function (g) { return g.source === 'built-in'; });
    var picks = pick(builtin.length >= 6 ? builtin : state.games.filter(visible), 6);

    fillHome(el.homeRecent, el.homeRecentBlock, recent);
    fillHome(el.homeFavs, el.homeFavBlock, favs_);
    fillHome(el.homePicks, el.homePicksBlock, picks);
  }

  el.brandHome.addEventListener('click', function (e) { e.preventDefault(); go('home'); });
  el.homePlay.addEventListener('click', function () { go('all'); });
  el.homeBrowse.addEventListener('click', function () { go('browser'); });
  el.homeRandom.addEventListener('click', function () {
    if (state.games.length) { openGame(state.games[Math.floor(Math.random() * state.games.length)]); }
  });

  el.openRecent.addEventListener('click', function () {
    closeSettings();
    go('recent');
  });

  el.search.addEventListener('input', function () {
    state.query = el.search.value;
    if (state.section !== 'games' && state.query.trim()) { go('all'); return; }
    applyFilters();
  });

  el.sort.addEventListener('change', function () {
    state.sort = el.sort.value;
    applyFilters();
  });

  el.menuBtn.addEventListener('click', function () {
    el.sidebar.classList.toggle('open');
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && document.activeElement !== el.search && document.activeElement !== el.msgInput) {
      e.preventDefault();
      el.search.focus();
      el.search.select();
    }
    if (e.key === 'Escape') {
      if (!el.settingsScrim.hidden) { closeSettings(); }
      else if (!el.playerView.hidden) { closeGame(); }
      else if (document.activeElement === el.search) { el.search.blur(); }
    }
  });

  el.main.addEventListener('scroll', function () {
    if (!el.gridView.hidden &&
        el.main.scrollTop + el.main.clientHeight > el.main.scrollHeight - 300) {
      renderMore();
    }
  });

  /* ---------------- chat ---------------- */

  var chat = { token: null, name: null, source: null, retry: 0 };
  var audio = null;

  function blip() {
    if (!settings.chatSound) { return; }
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) { return; }
      audio = audio || new Ctx();
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = 660;
      gain.gain.setValueAtTime(0.0001, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.06, audio.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.18);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 0.2);
    } catch (e) {}
  }

  function openChat() {
    el.chat.hidden = false;
    if (chat.token) { el.msgInput.focus(); }
    else { el.nameInput.focus(); }
  }

  function closeChat() { el.chat.hidden = true; }

  el.chatBtn.addEventListener('click', function () {
    if (el.chat.hidden) { openChat(); } else { closeChat(); }
  });
  el.chatClose.addEventListener('click', closeChat);

  function stamp(ts) {
    var d = new Date((ts || Date.now() / 1000) * 1000);
    var h = d.getHours(), m = d.getMinutes();
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  function addMessage(payload, live) {
    var row = document.createElement('div');

    if (payload.kind === 'system') {
      row.className = 'msg system';
      row.textContent = payload.text;
    } else {
      row.className = 'msg' + (payload.name === chat.name ? ' mine' : '');
      var nick = document.createElement('span');
      nick.className = 'nick';
      nick.style.color = payload.color || 'var(--a)';
      nick.textContent = payload.name;
      var text = document.createElement('span');
      text.textContent = payload.text;
      var time = document.createElement('span');
      time.className = 'time';
      time.textContent = stamp(payload.ts);
      row.appendChild(nick);
      row.appendChild(text);
      row.appendChild(time);
      if (live && payload.name !== chat.name) { blip(); }
    }

    var atBottom = el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 60;
    el.messages.appendChild(row);
    if (atBottom) { el.messages.scrollTop = el.messages.scrollHeight; }
  }

  function setPresence(payload) {
    var n = payload.online || 0;
    el.onlineCount.textContent = n;
    el.onlineDot.classList.toggle('live', n > 0);
    if (payload.users && payload.users.length) {
      el.onlineStrip.textContent = 'online: ' + payload.users.join(', ');
    } else {
      el.onlineStrip.textContent = 'nobody else here yet';
    }
  }

  function connectStream() {
    if (chat.source) { chat.source.close(); }
    chat.source = new EventSource('api/chat/stream?token=' + encodeURIComponent(chat.token));

    chat.source.onmessage = function (ev) {
      var payload;
      try { payload = JSON.parse(ev.data); } catch (e) { return; }
      if (payload.kind === 'presence') { setPresence(payload); return; }
      addMessage(payload, true);
    };

    chat.source.onopen = function () {
      chat.retry = 0;
      el.chatStatus.textContent = '';
    };

    chat.source.onerror = function () {
      el.chatStatus.textContent = 'connection dropped, rejoining...';
      chat.source.close();
      chat.source = null;
      chat.retry++;
      if (chat.retry > 6) {
        el.chatStatus.textContent = 'chat offline. reload the page to retry.';
        return;
      }
      setTimeout(function () { join(chat.name); }, 1200 * chat.retry);
    };
  }

  function join(name) {
    if (!name) { return Promise.resolve(); }
    el.joinErr.textContent = '';
    return fetch('api/chat/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name })
    }).then(function (r) { return r.json(); })
      .then(function (data) {
        chat.token = data.token;
        chat.name = data.name;
        write(LS.name, data.name);
        el.whoAmI.textContent = 'you are ' + data.name;
        el.chatJoin.hidden = true;
        el.chatBody.hidden = false;
        el.messages.innerHTML = '';
        (data.history || []).forEach(function (m) { addMessage(m, false); });
        el.messages.scrollTop = el.messages.scrollHeight;
        connectStream();
      })
      .catch(function (err) {
        el.joinErr.textContent = 'could not join: ' + err.message;
      });
  }

  el.joinBtn.addEventListener('click', function () {
    var name = el.nameInput.value.trim();
    if (name.length < 2) {
      el.joinErr.textContent = 'at least 2 characters';
      return;
    }
    join(name).then(function () { el.msgInput.focus(); });
  });

  el.nameInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { el.joinBtn.click(); }
  });

  el.chatForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = el.msgInput.value.trim();
    if (!text || !chat.token) { return; }
    el.msgInput.value = '';
    fetch('api/chat/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: chat.token, text: text })
    }).then(function (r) { return r.json(); })
      .then(function (data) {
        el.chatStatus.textContent = data.ok ? '' : data.message;
        if (!data.ok) { setTimeout(function () { el.chatStatus.textContent = ''; }, 2000); }
      })
      .catch(function () { el.chatStatus.textContent = 'send failed'; });
  });

  window.addEventListener('beforeunload', function () {
    if (!chat.token) { return; }
    try {
      navigator.sendBeacon('api/chat/leave',
        new Blob([JSON.stringify({ token: chat.token })], { type: 'application/json' }));
    } catch (e) {}
  });

  function pollPresence() {
    if (chat.token) { return; }
    fetch('api/chat/presence', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(setPresence)
      .catch(function () {});
  }

  /* ---------------- boot ---------------- */

  var savedName = read(LS.name, '') || '';
  el.nameInput.value = savedName;

  state.sort = settings.defaultSort;
  el.sort.value = settings.defaultSort;

  /* The first screen: whatever the opening-view setting says. */
  go(settings.defaultView === 'browser' ? 'home' : settings.defaultView);

  /* Cloak follows the decoy: locked shows the IXL tab, unlocked the chosen one. */
  document.addEventListener('flander:unlock', function () {
    if (window.flanderCloak) { window.flanderCloak.apply(settings.cloak); }
    if (window.flanderGate) { window.flanderGate.check(); }
  });
  document.addEventListener('flander:lock', function () {
    if (window.flanderCloak) { window.flanderCloak.apply(settings.cloak); }
  });

  el.frame.addEventListener('load', function () {
    if (window.flanderDecoy && el.frame.contentWindow) { window.flanderDecoy.attach(el.frame.contentWindow); }
  });

  /* gate.js writes the first-run choices through here. */
  window.flanderApp = {
    setSetting: setSetting,
    getSettings: function () { return settings; },
    syncControls: syncControls,
    go: go
  };

  if (settings.autoBlank && window.flanderCloak) { window.flanderCloak.auto(); }

  if (settings.chatOpen) { el.chat.hidden = false; }
  if (settings.chatAuto && savedName) { join(savedName); }

  pollPresence();
  setInterval(pollPresence, 12000);

  window.addEventListener('load', function () {
    if (location.hash === '#browser') { go('browser'); }
  });

  loadCatalog().then(function () {
    if (state.section === 'home') { renderHome(); }
    var hash = location.hash.replace(/^#/, '');
    if (hash.indexOf('play/') === 0) {
      var id = decodeURIComponent(hash.slice(5));
      var found = state.games.filter(function (g) { return g.id === id; })[0];
      if (found) { openGame(found); }
    }
  });
}());
