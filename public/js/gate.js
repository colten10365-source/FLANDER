/* flander - first-run gate. After the decoy is dismissed, a new visitor accepts
   the terms of service, picks a look, and lands on the home screen. Both steps
   are remembered, so returning visitors go straight in. */
(function () {
  'use strict';

  var KEY_TOS = 'flander.tos';
  var KEY_SETUP = 'flander.setup';

  var el = {
    tos: document.getElementById('gateTos'),
    check: document.getElementById('tosCheck'),
    tosGo: document.getElementById('tosGo'),
    setup: document.getElementById('gateSetup'),
    setupGo: document.getElementById('setupGo'),
    mode: document.getElementById('setupMode'),
    theme: document.getElementById('setupTheme'),
    cloak: document.getElementById('setupCloak'),
    viewTerms: document.getElementById('viewTerms')
  };

  function get(key) {
    try { return localStorage.getItem(key) === '1'; } catch (e) { return false; }
  }

  function set(key) {
    try { localStorage.setItem(key, '1'); } catch (e) {}
  }

  function app() { return window.flanderApp; }

  function locked() {
    return window.flanderDecoy && window.flanderDecoy.isLocked();
  }

  /* ---------------- step 1: terms ---------------- */

  var readOnly = false;

  function showTos(viewOnly) {
    readOnly = !!viewOnly;
    el.check.checked = readOnly;
    el.check.disabled = readOnly;
    el.tosGo.disabled = !readOnly;
    el.tosGo.textContent = readOnly ? 'Close' : 'Continue';
    el.tos.hidden = false;
  }

  el.check.addEventListener('change', function () {
    el.tosGo.disabled = !el.check.checked;
  });

  el.tosGo.addEventListener('click', function () {
    if (readOnly) { el.tos.hidden = true; return; }
    if (!el.check.checked) { return; }
    set(KEY_TOS);
    el.tos.hidden = true;
    check();
  });

  if (el.viewTerms) {
    el.viewTerms.addEventListener('click', function () { showTos(true); });
  }

  /* ---------------- step 2: theme ---------------- */

  function mark(group, value) {
    Array.prototype.forEach.call(group.querySelectorAll('.choice'), function (b) {
      b.classList.toggle('on', b.dataset.v === String(value));
    });
  }

  function syncChoices() {
    var s = app() ? app().getSettings() : {};
    mark(el.mode, s.mode || 'dark');
    mark(el.theme, s.theme || 'mono');
    mark(el.cloak, s.cloak || 'off');
  }

  function wire(group, key) {
    group.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.choice') : null;
      if (!b || !app()) { return; }
      app().setSetting(key, b.dataset.v);
      syncChoices();
    });
  }

  wire(el.mode, 'mode');
  wire(el.theme, 'theme');
  wire(el.cloak, 'cloak');

  function showSetup() {
    syncChoices();
    el.setup.hidden = false;
  }

  el.setupGo.addEventListener('click', function () {
    set(KEY_SETUP);
    el.setup.hidden = true;
    if (app()) { app().syncControls(); app().go('home'); }
  });

  /* ---------------- flow ---------------- */

  function check() {
    if (locked()) { return; }
    if (!get(KEY_TOS)) { showTos(false); return; }
    if (!get(KEY_SETUP)) { showSetup(); }
  }

  window.flanderGate = { check: check };

  check();
}());
