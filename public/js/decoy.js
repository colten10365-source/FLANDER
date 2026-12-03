/* flander - decoy screen. On load the page shows a fake IXL home page. Ctrl+Shift+7
   switches to the real site and back again. Runs in <head> so the decoy is the
   very first thing painted. The lock is not remembered: every load starts locked
   unless the "Decoy screen on open" setting is off. */
(function () {
  'use strict';

  var root = document.documentElement;
  var KEY_ATTR = 'data-locked';

  var enabled = true;
  try {
    var saved = JSON.parse(localStorage.getItem('flander.settings') || '{}');
    if (saved && saved.decoy === false) { enabled = false; }
  } catch (e) {}

  if (enabled && window.top === window.self) { root.setAttribute(KEY_ATTR, '1'); }

  function isLocked() { return root.hasAttribute(KEY_ATTR); }

  function isChord(e) {
    return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey &&
      (e.code === 'Digit7' || e.key === '7' || e.key === '&');
  }

  /* Stop anything that could still make noise behind the decoy. */
  function quiet() {
    var frames = document.querySelectorAll('iframe');
    Array.prototype.forEach.call(frames, function (f) {
      try {
        var doc = f.contentDocument;
        if (!doc) { return; }
        Array.prototype.forEach.call(doc.querySelectorAll('video,audio'), function (m) { m.pause(); });
      } catch (e) {}
    });
  }

  function lock() {
    if (isLocked()) { return; }
    quiet();
    root.setAttribute(KEY_ATTR, '1');
    if (window.flanderCloak) { window.flanderCloak.refresh(); }
    document.dispatchEvent(new CustomEvent('flander:lock'));
  }

  function unlock() {
    if (!isLocked()) { return; }
    root.removeAttribute(KEY_ATTR);
    document.dispatchEvent(new CustomEvent('flander:unlock'));
  }

  function toggle() {
    if (isLocked()) { unlock(); } else { lock(); }
  }

  function onKey(e) {
    if (!isChord(e)) { return; }
    e.preventDefault();
    e.stopPropagation();
    toggle();
  }

  document.addEventListener('keydown', onKey, true);

  /* Games and proxied pages are same-origin frames; keys typed inside them
     never reach this document, so the chord is attached to them as well. */
  var seen = typeof WeakSet === 'function' ? new WeakSet() : null;
  function attach(win) {
    try {
      if (!win || win === window) { return; }
      if (seen) {
        var key = win.document;
        if (seen.has(key)) { return; }
        seen.add(key);
      }
      win.addEventListener('keydown', onKey, true);
    } catch (e) {}
  }

  /* The fake page is inert. */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('#decoy')) { e.preventDefault(); }
  }, true);
  document.addEventListener('submit', function (e) {
    if (e.target && e.target.closest && e.target.closest('#decoy')) { e.preventDefault(); }
  }, true);

  window.flanderDecoy = { lock: lock, unlock: unlock, toggle: toggle, isLocked: isLocked, attach: attach };

  if (isLocked() && window.flanderCloak) { window.flanderCloak.refresh(); }
}());
