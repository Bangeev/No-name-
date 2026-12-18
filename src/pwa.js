// Installable app: service worker for offline play and an "add to Home Screen" hint on iPhone and iPad.
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (standalone) document.documentElement.classList.add('app');

// Service worker: production builds only, and quietly skipped where it is not allowed (embedded previews).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// iPhone/iPad Safari, not yet installed: explain how to get the full-screen app.
if (iOS && !standalone) {
  const p = document.createElement('p');
  p.className = 'small install-hint';
  p.innerHTML = 'Play full screen like an app: tap <b>Share</b> <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 12v8h14v-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> then <b>Add to Home Screen</b>.';
  document.querySelector('#lobby')?.after(p);
}
