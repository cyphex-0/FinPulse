(function () {
  try {
    var pref = localStorage.getItem('finpulse:theme');
    var dark =
      pref === 'dark' ||
      (pref !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var theme = dark ? 'dark' : 'light';
    var root = document.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', dark ? '#0b1120' : '#f8fafc');
    }
  } catch (_e) {
    // Ignore storage access errors; ThemeProvider applies defaults on mount.
  }
})();
