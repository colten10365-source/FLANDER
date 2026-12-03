/* flander - in-site browser. Tabs are Scramjet frames: every page is fetched
   through the service worker, the controller, libcurl.js and the /wisp/ relay
   in server.py. Nothing here runs until the Browser view is first opened. */
(function () {
  'use strict';

  var LS = { engine: 'flander.browser.engine' };

  var ENGINES = {
    duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
    google: { label: 'Google', url: 'https://www.google.com/search?q=%s' },
    bing: { label: 'Bing', url: 'https://www.bing.com/search?q=%s' },
    brave: { label: 'Brave', url: 'https://search.brave.com/search?q=%s' }
  };

  var QUICK = [
    { title: 'YouTube', url: 'https://www.youtube.com/', icon: '/browser-icons/youtube.png' },
    { title: 'Google', url: 'https://www.google.com/', icon: '/browser-icons/google.png' },
    { title: 'Wikipedia', url: 'https://www.wikipedia.org/', icon: '/browser-icons/wikipedia.png' },
    { title: 'GitHub', url: 'https://github.com/', icon: '/browser-icons/github.png' },
    { title: 'DuckDuckGo', url: 'https://duckduckgo.com/', icon: '/browser-icons/duckduckgo.png' }
  ];

  var POLL_MS = 500;

  var el = {
    view: document.getElementById('browserView'),
    tabs: document.getElementById('bTabs'),
    newTab: document.getElementById('bNewTab'),
    bar: document.getElementById('bBar'),
    back: document.getElementById('bBack'),
    fwd: document.getElementById('bFwd'),
    reload: document.getElementById('bReload'),
    home: document.getElementById('bHome'),
    omni: document.getElementById('bOmni'),
    engine: document.getElementById('bEngine'),
    fs: document.getElementById('bFs'),
    viewport: document.getElementById('bViewport'),
    start: document.getElementById('bStart'),
    startForm: document.getElementById('bStartForm'),
    startInput: document.getElementById('bStartInput'),
    quick: document.getElementById('bQuick'),
    status: document.getElementById('bStatus')
  };

  if (!el.view) { return; }

  var runtime = { controller: null, boot: null, ready: false };
  var tabs = [];
  var active = null;
  var counter = 0;
  var poller = null;
  var engineKey = 'duckduckgo';

  /* ---------------- helpers ---------------- */

  function readEngine() {
    try {
      var saved = localStorage.getItem(LS.engine);
      if (saved && ENGINES[saved]) { return saved; }
    } catch (e) {}
    return 'duckduckgo';
  }

  function saveEngine(key) {
    try { localStorage.setItem(LS.engine, key); } catch (e) {}
  }

  /* What the address bar means: a full http(s) URL, a bare hostname, or a
     search. Anything with another scheme is treated as a search so that
     javascript:, data: and file: never reach the controller. */
  function resolveInput(raw) {
    var text = String(raw || '').trim();
    if (!text) { return null; }
    if (/^https?:\/\/\S+$/i.test(text)) { return text; }
    if (!/\s/.test(text) &&
        /^([a-z0-9-]+\.)+[a-z]{2,}(:\d{1,5})?([\/?#].*)?$/i.test(text)) {
      return 'https://' + text;
    }
    return ENGINES[engineKey].url.replace('%s', encodeURIComponent(text));
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  function setStatus(text, kind) {
    el.status.textContent = text;
    el.status.dataset.kind = kind || '';
  }

  /* ---------------- runtime ---------------- */

  function boot() {
    if (runtime.boot) { return runtime.boot; }

    runtime.boot = (function () {
      if (!window.isSecureContext || !('serviceWorker' in navigator)) {
        return Promise.reject(new Error(
          'Service workers are only available on https or on localhost. ' +
          'Open this site as http://localhost:' + (location.port || '80') +
          ' on the machine running the server.'));
      }

      setStatus('starting the browser engine...', 'busy');

      return loadScript('/scramjet/scramjet.js')
        .then(function () { return loadScript('/controller/controller.api.js'); })
        .then(function () { return loadScript('/libcurl/index.js'); })
        .then(function () {
          return navigator.serviceWorker.register('/sw.js', { scope: '/' });
        })
        .then(function () { return navigator.serviceWorker.ready; })
        .then(function (registration) {
          /* A static host has no relay of its own: set window.FLANDER_WISP_URL
             in js/browser-config.js to a wss://.../wisp/ server. */
          var wisp = window.FLANDER_WISP_URL ||
            ((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/wisp/');
          var transport = new window.LibcurlTransport.LibcurlClient({ wisp: wisp });
          return Promise.resolve(transport.init()).then(function () {
            var controller = new window.$scramjetController.Controller({
              serviceworker: registration.active,
              transport: transport
            });
            return controller.wait().then(function () { return controller; });
          });
        })
        .then(function (controller) {
          runtime.controller = controller;
          runtime.ready = true;
          setStatus('ready', 'ok');
        });
    }());

    runtime.boot.catch(function (err) {
      runtime.boot = null;
      setStatus('engine failed: ' + err.message, 'bad');
    });

    return runtime.boot;
  }

  /* ---------------- tabs ---------------- */

  function newTab(url) {
    counter += 1;
    var tab = {
      id: counter,
      title: 'New tab',
      url: '',
      loading: false,
      iframe: null,
      frame: null
    };
    tabs.push(tab);
    select(tab);
    if (url) { navigate(tab, url); }
    return tab;
  }

  function select(tab) {
    active = tab;
    tabs.forEach(function (t) {
      if (t.iframe) { t.iframe.hidden = t !== tab; }
    });
    el.start.hidden = !!tab.url;
    el.omni.value = tab.url;
    renderTabs();
    if (!tab.url) { el.startInput.focus(); }
  }

  function closeTab(tab) {
    var i = tabs.indexOf(tab);
    if (i < 0) { return; }
    if (tab.iframe) {
      tab.iframe.src = 'about:blank';
      tab.iframe.remove();
    }
    if (runtime.controller && tab.frame) {
      var list = runtime.controller.frames;
      var at = list.indexOf(tab.frame);
      if (at >= 0) { list.splice(at, 1); }
    }
    tabs.splice(i, 1);
    if (!tabs.length) { newTab(); return; }
    if (active === tab) { select(tabs[Math.min(i, tabs.length - 1)]); }
    else { renderTabs(); }
  }

  function renderTabs() {
    el.tabs.innerHTML = '';
    tabs.forEach(function (tab) {
      var node = document.createElement('div');
      node.className = 'b-tab' + (tab === active ? ' on' : '') + (tab.loading ? ' loading' : '');
      node.title = tab.title;

      var label = document.createElement('span');
      label.className = 'b-tab-title';
      label.textContent = tab.title;

      var close = document.createElement('button');
      close.type = 'button';
      close.className = 'b-tab-x';
      close.textContent = '×';
      close.title = 'Close tab';
      close.addEventListener('click', function (e) {
        e.stopPropagation();
        closeTab(tab);
      });

      node.addEventListener('click', function () { select(tab); });
      node.addEventListener('auxclick', function (e) {
        if (e.button === 1) { closeTab(tab); }
      });

      node.appendChild(label);
      node.appendChild(close);
      el.tabs.appendChild(node);
    });
  }

  /* ---------------- navigation ---------------- */

  function ensureFrame(tab) {
    if (tab.frame) { return; }
    var iframe = document.createElement('iframe');
    iframe.className = 'b-frame';
    iframe.title = 'Browser tab';
    iframe.setAttribute('allow', 'autoplay; fullscreen; gamepad; clipboard-write');
    iframe.allowFullscreen = true;
    iframe.hidden = tab !== active;
    el.viewport.appendChild(iframe);
    tab.iframe = iframe;
    tab.frame = runtime.controller.createFrame(iframe);
  }

  function navigate(tab, url) {
    tab.url = url;
    tab.title = url.replace(/^https?:\/\//i, '');
    tab.loading = true;
    if (tab === active) {
      el.start.hidden = true;
      el.omni.value = url;
    }
    renderTabs();

    boot().then(function () {
      if (tabs.indexOf(tab) < 0) { return; }
      ensureFrame(tab);
      tab.iframe.hidden = tab !== active;
      tab.frame.go(url);
    }).catch(function () {
      tab.loading = false;
      tab.url = '';
      tab.title = 'New tab';
      if (tab === active) { el.start.hidden = false; }
      renderTabs();
    });
  }

  function goHome(tab) {
    if (tab.iframe) { tab.iframe.src = 'about:blank'; tab.iframe.hidden = true; }
    tab.url = '';
    tab.title = 'New tab';
    tab.loading = false;
    if (tab === active) {
      el.start.hidden = false;
      el.omni.value = '';
      el.startInput.focus();
    }
    renderTabs();
  }

  /* Read the tab's real address and title back out of the proxied page. The
     page is same-origin, so this is a plain DOM read. */
  function realUrl(tab) {
    try {
      var href = tab.iframe.contentWindow.location.href;
      if (href.indexOf(tab.frame.prefix) < 0) { return null; }
      return window.$scramjet.unrewriteUrl(href, tab.frame.context);
    } catch (e) { return null; }
  }

  function poll() {
    var changed = false;
    tabs.forEach(function (tab) {
      if (!tab.iframe || !tab.url) { return; }
      var url = realUrl(tab);
      var doc = null;
      try { doc = tab.iframe.contentDocument; } catch (e) {}

      if (url && url !== tab.url) {
        tab.url = url;
        changed = true;
        if (tab === active && document.activeElement !== el.omni) { el.omni.value = url; }
      }
      if (doc) {
        if (window.flanderDecoy) { window.flanderDecoy.attach(tab.iframe.contentWindow); }
        var loading = doc.readyState !== 'complete';
        if (loading !== tab.loading) { tab.loading = loading; changed = true; }
        var title = (doc.title || '').trim();
        if (title && title !== tab.title) { tab.title = title; changed = true; }
      }
    });
    if (changed) { renderTabs(); }
  }

  /* ---------------- view ---------------- */

  /* app.js owns which section is visible and calls these two. */
  function show() {
    el.view.hidden = false;
    if (!tabs.length) { newTab(); }
    if (!poller) { poller = setInterval(poll, POLL_MS); }
    boot().catch(function () {});
  }

  function hide() {
    if (el.view.hidden) { return; }
    el.view.hidden = true;
    if (poller) { clearInterval(poller); poller = null; }
  }

  /* ---------------- wiring ---------------- */

  Object.keys(ENGINES).forEach(function (key) {
    var o = document.createElement('option');
    o.value = key;
    o.textContent = ENGINES[key].label;
    el.engine.appendChild(o);
  });
  engineKey = readEngine();
  el.engine.value = engineKey;
  el.engine.addEventListener('change', function () {
    engineKey = el.engine.value;
    saveEngine(engineKey);
  });

  QUICK.forEach(function (q) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'b-quick';
    var mark = document.createElement('span');
    mark.className = 'b-quick-mark';
    var img = document.createElement('img');
    img.src = q.icon;
    img.alt = '';
    img.addEventListener('error', function () {
      img.remove();
      mark.textContent = q.title.charAt(0);
    });
    mark.appendChild(img);
    var name = document.createElement('span');
    name.textContent = q.title;
    b.appendChild(mark);
    b.appendChild(name);
    b.addEventListener('click', function () { if (active) { navigate(active, q.url); } });
    el.quick.appendChild(b);
  });

  /* Asks the server to dial a few hosts and prints what happened. This is the
     fastest way to see why a page fails with "error code 7". */
  var checkBtn = document.getElementById('bCheck');
  var checkOut = document.getElementById('bCheckOut');
  checkBtn.addEventListener('click', function () {
    checkBtn.disabled = true;
    checkOut.hidden = false;
    checkOut.textContent = 'checking...';
    fetch('/api/wisp-check', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.results) {
          throw new Error('this server has no browser relay. It is running old code: close every ' +
            '"python server.py" window, then start it again from the folder that contains wisp.py.');
        }
        var lines = ['relay allows private addresses: ' + data.allow_private];
        data.results.forEach(function (r) {
          lines.push((r.ok ? 'OK   ' : 'FAIL ') + r.host + '  ' + r.ms + 'ms' +
            (r.ok ? '' : '  close 0x' + r.close.toString(16)));
          r.notes.forEach(function (n) { lines.push('       ' + n); });
        });
        checkOut.textContent = lines.join('\n');
      })
      .catch(function (err) { checkOut.textContent = 'check failed: ' + err.message; })
      .then(function () { checkBtn.disabled = false; });
  });

  el.newTab.addEventListener('click', function () { newTab(); });

  el.bar.addEventListener('submit', function (e) {
    e.preventDefault();
    var url = resolveInput(el.omni.value);
    if (url && active) { navigate(active, url); el.omni.blur(); }
  });

  el.startForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var url = resolveInput(el.startInput.value);
    if (url && active) { navigate(active, url); el.startInput.value = ''; }
  });

  el.omni.addEventListener('focus', function () { el.omni.select(); });

  el.back.addEventListener('click', function () {
    if (active && active.frame && active.url) { active.frame.back(); }
  });
  el.fwd.addEventListener('click', function () {
    if (active && active.frame && active.url) { active.frame.forward(); }
  });
  el.reload.addEventListener('click', function () {
    if (active && active.frame && active.url) { active.frame.reload(); }
  });
  el.home.addEventListener('click', function () { if (active) { goHome(active); } });
  el.fs.addEventListener('click', function () {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (el.viewport.requestFullscreen) { el.viewport.requestFullscreen(); }
  });

  document.addEventListener('keydown', function (e) {
    if (el.view.hidden) { return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      el.omni.focus();
    }
  });

  window.flanderBrowser = { show: show, hide: hide };
}());
