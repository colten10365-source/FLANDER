/* flander - tab cloak. Swaps the tab title and icon for a disguise and can
   reopen the site inside an about:blank window. app.js feeds it the settings.
   While the decoy screen is up (html[data-locked]) the tab is always IXL. */
(function () {
  'use strict';

  var PRESETS = {
    classroom: {
      title: 'Classroom',
      icon: '/cloak/classroom.png'
    },
    ixl: {
      title: 'IXL | Math, Language Arts, Science, Social Studies, and Spanish',
      icon: '/cloak/ixl.png'
    },
    kahoot: {
      title: 'Kahoot! | Learning games | Make learning awesome!',
      icon: '/cloak/kahoot.png'
    }
  };

  var HOME = { title: 'flander', icon: '/favicon.svg', type: 'image/svg+xml' };
  var AWAY_URL = 'https://classroom.google.com/';

  var current = 'off';

  function locked() {
    return document.documentElement.hasAttribute('data-locked');
  }

  function iconNode() {
    var node = document.getElementById('siteIcon');
    if (!node) {
      node = document.createElement('link');
      node.rel = 'icon';
      node.id = 'siteIcon';
      document.head.appendChild(node);
    }
    return node;
  }

  function effective() {
    return locked() ? 'ixl' : current;
  }

  function paint() {
    var preset = PRESETS[effective()] || HOME;
    document.title = preset.title;
    var node = iconNode();
    node.type = preset.type || 'image/png';
    node.href = preset.icon;
  }

  function apply(name) {
    current = PRESETS[name] ? name : 'off';
    paint();
  }

  /* Reopen this site in an about:blank window, then move this tab off it.
     Needs a user gesture in most browsers, so it reports whether it worked. */
  function launchBlank() {
    var preset = PRESETS[effective()] || PRESETS.classroom;
    var win = null;
    try { win = window.open('about:blank', '_blank'); } catch (e) {}
    if (!win) { return false; }

    var url = location.href.split('#')[0];
    var doc = win.document;
    doc.title = preset.title;
    var link = doc.createElement('link');
    link.rel = 'icon';
    link.href = location.origin + preset.icon;
    doc.head.appendChild(link);

    doc.documentElement.style.cssText = 'height:100%;margin:0;background:#050505';
    doc.body.style.cssText = 'height:100%;margin:0;overflow:hidden;background:#050505';
    var frame = doc.createElement('iframe');
    frame.src = url;
    frame.setAttribute('allow', 'autoplay; fullscreen; gamepad; clipboard-write');
    frame.allowFullscreen = true;
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
    doc.body.appendChild(frame);

    window.location.replace(AWAY_URL);
    return true;
  }

  /* Auto mode: try now, and if the browser refuses without a gesture, try
     again on the first click. Never runs inside a frame, so the cloaked copy
     does not spawn another one. */
  function auto() {
    if (window.top !== window.self) { return; }
    if (launchBlank()) { return; }
    var retry = function () {
      document.removeEventListener('click', retry, true);
      launchBlank();
    };
    document.addEventListener('click', retry, true);
  }

  window.flanderCloak = { apply: apply, refresh: paint, launchBlank: launchBlank, auto: auto };
}());
