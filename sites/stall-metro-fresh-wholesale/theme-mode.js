// Appearance: 'light' (default), 'dark', or 'auto' (follows the device). Kept per site in this browser.
(function () {
  var KEY = 'openmarket.theme';
  function get() { try { return localStorage.getItem(KEY) || 'light'; } catch (e) { return 'light'; } }
  function apply() {
    var m = get();
    var dark = m === 'dark' || (m === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }
  window.OpenMarketTheme = {
    get: get,
    set: function (m) { try { localStorage.setItem(KEY, m); } catch (e) { /* ignore */ } apply(); },
    MODES: { light: 'Light', dark: 'Dark', auto: 'Match this device' }
  };
  apply();
  if (window.matchMedia) { try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply); } catch (e) { /* ignore */ } }
})();
