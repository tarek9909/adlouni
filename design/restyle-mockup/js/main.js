/* Start: mark that scripts run (arms the reveals), play the lockup once per visit, draw the shell and the first page. */
(() => {
  'use strict';
  document.documentElement.classList.add('js');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  let seen = false;
  try {
    seen = sessionStorage.getItem('adl-intro') === '1';
    sessionStorage.setItem('adl-intro', '1');
  } catch {
    /* no storage: play the lockup every time */
  }
  const intro = document.getElementById('intro');
  if (!seen && !App.reduced()) {
    intro.classList.add('play');
    intro.addEventListener('animationend', (e) => e.animationName === 'intro-up' && intro.remove());
  } else intro.remove();
  App.mountShell();
  App.render();
})();
