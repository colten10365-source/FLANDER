/* flander - opening splash. Plays once per page load, the first moment the real
   site is on screen: straight away when the decoy is off, otherwise the first
   time Ctrl+Shift+7 reveals it (the decoy has to stay a plain page).
   Click or any key skips it. Settings, Look, Intro animation turns it off. */
(function () {
  'use strict';

  var WORD = 'flander';
  var TOTAL_MS = 2900;          /* long enough for the zoom, then the fade */

  var played = false;
  var timer = null;
  var node = null;

  function enabled() {
    var s = window.flanderApp ? window.flanderApp.getSettings() : null;
    return !s || s.intro !== false;
  }

  function build() {
    var root = document.createElement('div');
    root.className = 'intro';
    root.id = 'intro';
    root.setAttribute('aria-hidden', 'true');

    var word = document.createElement('div');
    word.className = 'intro-word';
    for (var i = 0; i < WORD.length; i++) {
      var letter = document.createElement('span');
      letter.className = 'intro-letter';
      letter.style.setProperty('--i', String(i));
      letter.textContent = WORD.charAt(i);
      word.appendChild(letter);
    }
    var line = document.createElement('i');
    line.className = 'intro-line';
    word.appendChild(line);

    var skip = document.createElement('div');
    skip.className = 'intro-skip';
    skip.textContent = 'click to skip';

    root.appendChild(word);
    root.appendChild(skip);
    return root;
  }

  function finish() {
    if (!node) { return; }
    clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
    var done = node;
    node = null;
    done.classList.add('leaving');
    setTimeout(function () { if (done.parentNode) { done.parentNode.removeChild(done); } }, 620);
  }

  /* Any key skips, except the decoy chord, which has to keep working. */
  function onKey(e) {
    if (e.ctrlKey && e.shiftKey) { return; }
    finish();
  }

  function play() {
    if (played) { return; }
    played = true;
    if (!enabled()) { return; }

    node = build();
    document.body.appendChild(node);
    node.addEventListener('click', finish);
    document.addEventListener('keydown', onKey, true);
    timer = setTimeout(finish, TOTAL_MS);
  }

  /* If the decoy goes back up mid-splash, drop the splash at once. */
  document.addEventListener('flander:lock', function () {
    if (node && node.parentNode) { node.parentNode.removeChild(node); }
    node = null;
    clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
  });

  document.addEventListener('flander:unlock', play);

  if (!window.flanderDecoy || !window.flanderDecoy.isLocked()) { play(); }

  window.flanderIntro = { play: function () { played = false; play(); } };
}());
