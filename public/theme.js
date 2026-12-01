// Runs before the first paint (a classic script in <head>, so it blocks it): puts the dark class on
// <html> when the stored theme, or the system's, is dark, so a dark launch never flashes light (M-15),
// and points the status bar color at it when the stored theme differs from the system's.
// An external file because the CSP allows no inline script. src/lib/theme.ts does the same once the app
// runs (tests/theme.test.ts keeps the two in step); keep this file tiny and dependency-free.
;(function () {
  var LIGHT = '#f7f6f4'
  var DARK = '#18181a'
  try {
    var stored = null
    try {
      stored = localStorage.getItem('theme')
    } catch (e) {}
    var system = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches
    var dark = stored === 'dark' || (stored !== 'light' && system)
    document.documentElement.classList.toggle('dark', dark)
    if (stored === 'dark' || stored === 'light') {
      var metas = document.querySelectorAll('meta[name="theme-color"]')
      for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', dark ? DARK : LIGHT)
    }
  } catch (e) {}
})()
