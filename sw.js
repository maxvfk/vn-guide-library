// The generated manifest binds each app-shell response to this worker release.
// BEGIN GENERATED SHELL
const VERSION = 'f3202b73217b1ecb7ced';
const ASSETS = {
  "app.js": "sha256-lRtxSiD6V1cZ8qo4cpQemH/VhcRsucNjFQ79gRpUAPs=",
  "catalog.js": "sha256-frIi32jqK+1mI59KBdUjsA/QZMqAmIaO5r5BG0hUeWg=",
  "dom.js": "sha256-xY7qwP5CBhPNqStBtr0fDAJ1RMMArdy+duhEDH4m5qY=",
  "guide-provider.js": "sha256-66VA9X8rHOzfaERt7AlTmRzOuubhqA3hlnYPY/Hf9J0=",
  "guide-search.js": "sha256-mXrTSO5TRpaxFIStTNtMa+bGy6v/RtsVC1DfxHIPbZ8=",
  "guide-targets.js": "sha256-T1YYkqrrFZPZIeuj6aaqPFkZnQDYwxCqorip/Wjm2Xc=",
  "guide.js": "sha256-FN9WouCDAhCu/U4Vm12xLs6EM5xD44cVoEfPbBCt0NU=",
  "icons/icon-192.png": "sha256-0at5+zl8WNm8mwYMY8OOrsBvs/wcglzOEXx06RBQRMg=",
  "icons/icon-512.png": "sha256-wIL5ImLtIgonCdLb+9SmFA+/77sZ+VZses0CtFnBBBg=",
  "icons/maskable-512.png": "sha256-tbZAbfpnvtzD01RpvSSEesDPYKJ60ny4OqZ5dFwUscI=",
  "index.html": "sha256-ky9B4nGsYgiGQct1g76F+VkYB+xAjiiVCHJOa4NjoYo=",
  "library-store.js": "sha256-u/5u27NfnbVIs6Y1MC1O9qXFCLw9VLv4cfRUkQQiXzU=",
  "manifest.webmanifest": "sha256-pi6qpkrbV2dg/U/qe2om/jpXQAOsGdOo/UzThT4kHZI=",
  "pwa.js": "sha256-bKOrcU8JyvEdAdZCn/abf4hj2iDxdlGKrL3xgiXnPak=",
  "reading-position.js": "sha256-BsfJyxNrhNQUDjseAoQtKTF1rKUkfDQRcP/w9GsmPog=",
  "renderer.js": "sha256-Q0TENBvDjb98AUhSnfQhTduRVzX1hViYdRAubiEgsW0=",
  "schema.js": "sha256-QxEKbkqgJvQ6+g8ycRhOwhZ0ruhP+ugIAGG8hDk1Xzo=",
  "styles.css": "sha256-rE856rRQY86Rz6emtsBsaefoC+zVf3ECSGQs77C9xT4=",
  "viewer.js": "sha256-uj0FicQ07S4+fZnEX14fnTMeLDW7dPFK8rA35Ug4qqg="
};
// END GENERATED SHELL

const scope = self.registration.scope;
const prefix = 'vn-guide-library:app-shell:' + scope + ':';
const cacheName = prefix + VERSION;
const assets = new Map(Object.entries(ASSETS).map(([path, integrity]) =>
  [new URL(path, scope).href, integrity]));
const entry = new URL('index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll([...assets].map(([url, integrity]) =>
        new Request(url, { cache: 'reload', integrity, redirect: 'error' })));
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  // Default activation waits for old clients to leave. Never take over a page mid-load.
  event.waitUntil((async () => {
    const names = await caches.keys();
    const current = names.indexOf(cacheName);
    if (current < 0) return;
    // CacheStorage lists names in creation order. Leave any later install's cache alone.
    for (const name of names.slice(0, current)) {
      if (name.startsWith(prefix)) await caches.delete(name);
    }
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const isEntry = request.mode === 'navigate' &&
    (url.origin + url.pathname === scope || url.origin + url.pathname === entry);
  const key = isEntry ? entry : url.href;
  if (!assets.has(key)) return;
  // A controlled client must never fall back to assets from another release.
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(key)) ?? Response.error()));
});
