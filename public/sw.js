// Offline cache for the installed app. Every build file is cached on install, so the game
// starts offline after one visit. Build files are served from the cache first. The page itself
// is fetched fresh when online (so updates arrive on the next launch) and falls back to the
// cached copy offline or after 3 s on a weak signal. Google Fonts are cached as they load.
// The build fills in BUILD (a hash of the files) and ASSETS (every file in dist/), see vite.config.js.
const BUILD = '__BUILD__';
const ASSETS = ['__ASSETS__'];
const CACHE = 'starforge-' + BUILD;
const CORE = ['./', ...ASSETS.filter(a => a !== 'sw.js').map(a => './' + a)];

// The page's Google Fonts stylesheet and the font files it names (best effort: the game falls back to system fonts).
const FONTS = 'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600;700&family=Inter:wght@400;500;600&display=swap';
const cacheFonts = c => fetch(FONTS).then(res => res.ok && res.clone().text().then(css => {
  c.put(FONTS, res);
  return Promise.all([...css.matchAll(/url\((https:[^)]+)\)/g)].map(m => fetch(m[1]).then(r => r.ok && c.put(m[1], r))));
})).catch(() => {});

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE).then(() => cacheFonts(c))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const put = (req, res) => { if (res.ok || res.type === 'opaque') caches.open(CACHE).then(c => c.put(req, res)); };

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === location.origin;
  const fonts = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!same && !fonts) return; // multiplayer broker and anything else go straight to the network

  if (req.mode === 'navigate') { // the page: network first, cache when offline
    const net = fetch(req).then(res => { put('./index.html', res.clone()); return res; });
    const slow = new Promise(r => setTimeout(r, 3000)).then(() => caches.match('./index.html', { ignoreVary: true }));
    e.respondWith(Promise.race([net, slow.then(hit => hit || net)])
      .catch(() => caches.match('./index.html', { ignoreVary: true })));
    return;
  }
  // build assets, icons and fonts: cache first, then network (and remember it)
  e.respondWith(caches.match(req, { ignoreVary: true }).then(hit => hit || fetch(req).then(res => { put(req, res.clone()); return res; })));
});
