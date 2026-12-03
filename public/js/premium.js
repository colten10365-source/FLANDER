/* flander - ads and premium. Loads Google AdSense unless this browser has
   redeemed a code. Codes are checked by server.py (11 single-use codes plus the
   admin code), so one code cannot be spent twice. The "ad-free" flag itself
   lives in this browser's localStorage. */
(function () {
  'use strict';

  var KEY = 'flander.premium';
  var CLIENT = 'ca-pub-7903764541384206';
  var root = document.documentElement;

  function state() {
    try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }

  function grant(kind) {
    try { localStorage.setItem(KEY, kind); } catch (e) {}
    root.setAttribute('data-premium', kind);
  }

  if (state()) {
    root.setAttribute('data-premium', state());
  } else if (window.top === window.self) {
    var ad = document.createElement('script');
    ad.async = true;
    ad.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + CLIENT;
    ad.crossOrigin = 'anonymous';
    document.head.appendChild(ad);
  }

  window.flanderPremium = { state: state, grant: grant };

  /* ---------------- settings panel ---------------- */

  document.addEventListener('DOMContentLoaded', function () {
    var codeInput = document.getElementById('premCode');
    var goBtn = document.getElementById('premGo');
    var stateLine = document.getElementById('premState');
    var msg = document.getElementById('premMsg');
    var panel = document.getElementById('adminPanel');
    var list = document.getElementById('adminList');
    if (!codeInput || !goBtn) { return; }

    var adminCode = '';

    function showState() {
      var s = state();
      stateLine.textContent = s === 'admin' ? 'Admin. Ads are off.'
        : s ? 'Premium is active. Ads are off.'
        : 'Ads are on. Enter a code to turn them off.';
    }

    function post(url, body) {
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(function (r) {
        return r.json().then(function (data) { return { status: r.status, data: data }; });
      });
    }

    function when(ts) {
      return ts ? new Date(ts * 1000).toLocaleString() : '';
    }

    function renderCodes(codes) {
      list.innerHTML = '';
      codes.forEach(function (c) {
        var row = document.createElement('div');
        row.className = 'admin-row' + (c.used ? ' used' : '');

        var code = document.createElement('code');
        code.textContent = c.code;

        var st = document.createElement('span');
        st.textContent = c.used ? 'used ' + when(c.usedAt) : 'free';

        var copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'btn-ghost';
        copy.textContent = 'Copy';
        copy.addEventListener('click', function () {
          try { navigator.clipboard.writeText(c.code); copy.textContent = 'Copied'; }
          catch (e) { copy.textContent = 'Select it'; }
          setTimeout(function () { copy.textContent = 'Copy'; }, 1200);
        });

        row.appendChild(code);
        row.appendChild(st);
        row.appendChild(copy);

        if (c.used) {
          var reset = document.createElement('button');
          reset.type = 'button';
          reset.className = 'btn-ghost';
          reset.textContent = 'Reset';
          reset.addEventListener('click', function () {
            post('/api/premium/admin/reset', { admin: adminCode, code: c.code })
              .then(function (res) { if (res.data.codes) { renderCodes(res.data.codes); } });
          });
          row.appendChild(reset);
        }
        list.appendChild(row);
      });
    }

    function openAdmin() {
      return post('/api/premium/admin', { admin: adminCode }).then(function (res) {
        if (res.data.codes) {
          panel.hidden = false;
          renderCodes(res.data.codes);
        }
      });
    }

    function redeem() {
      var code = codeInput.value.trim();
      if (!code) { return; }
      goBtn.disabled = true;
      msg.textContent = '';
      post('/api/premium/redeem', { code: code })
        .then(function (res) {
          msg.textContent = res.data.message || 'Something went wrong.';
          msg.dataset.kind = res.data.ok ? 'ok' : 'bad';
          if (res.data.ok) {
            grant(res.data.kind === 'admin' ? 'admin' : 'code');
            codeInput.value = '';
            showState();
            if (res.data.kind === 'admin') { adminCode = code; return openAdmin(); }
          }
        })
        .catch(function () {
          msg.textContent = 'Could not reach the server.';
          msg.dataset.kind = 'bad';
        })
        .then(function () { goBtn.disabled = false; });
    }

    goBtn.addEventListener('click', redeem);
    codeInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); redeem(); }
    });

    showState();
  });
}());
