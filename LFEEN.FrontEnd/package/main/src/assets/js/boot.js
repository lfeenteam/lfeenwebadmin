// Runs from <head>, before the app bundles. Kept as a file (not inline <script>s) so the
// Content-Security-Policy in index.html can stay at script-src 'self' (BUG-3196).
// Order matters: each block below relies on the ones above it.

// Anti-clickjacking. GitHub Pages can't send X-Frame-Options or CSP frame-ancestors
// (and neither works from a <meta> tag), so the page hides itself (the #anti-clickjack
// style in index.html) until this confirms it is not inside a frame. Inside a frame it
// tries to move the top window to the admin instead; if the browser blocks that
// (sandboxed frame) or scripts are disabled in the frame, the page simply stays hidden.
(function () {
  if (window.self === window.top) {
    var s = document.getElementById('anti-clickjack');
    if (s) { s.parentNode.removeChild(s); }
  } else {
    try { window.top.location = window.self.location.href; } catch (e) {}
  }
})();

// Storage fallback (BUG-3182, same idea as the client's BUG-3150). When the browser
// blocks site data, merely reading window.localStorage / sessionStorage throws a
// SecurityError, and the first service that reads it at startup kills the bootstrap
// (blank page). Swap each blocked storage for an in-memory one so the app runs and
// the session lasts until the tab closes. Must run before every other script.
// Only a failing read triggers it: a full storage (QuotaExceededError on write) keeps
// the real one, so a signed-in admin is never logged out by this.
(function () {
  function memoryStorage() {
    var data = {};
    var has = function (k) { return Object.prototype.hasOwnProperty.call(data, k); };
    var store = {
      getItem: function (k) { k = String(k); return has(k) ? data[k] : null; },
      setItem: function (k, v) { data[String(k)] = String(v); },
      removeItem: function (k) { delete data[String(k)]; },
      clear: function () { data = {}; },
      key: function (i) { var keys = Object.keys(data); return i >= 0 && i < keys.length ? keys[i] : null; }
    };
    Object.defineProperty(store, 'length', { get: function () { return Object.keys(data).length; } });
    return store;
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      window[name].getItem('__lfeen_storage_probe__');
    } catch (e) {
      try {
        Object.defineProperty(window, name, { value: memoryStorage(), configurable: true, writable: true });
        window.__lfeenMemoryStorage = true;
      } catch (e2) {}
    }
  });
})();

// Apply light/dark before the app loads so a dark-mode page never flashes white.
// Same key and rules as ThemeService (src/app/services/theme.service.ts).
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('lfeen_theme') || 'system'; } catch (e) {}
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.add(dark ? 'dark-theme' : 'light-theme');
})();
