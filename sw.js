// The generated manifest binds each app-shell response to this worker release.
// BEGIN GENERATED SHELL
const VERSION = 'adf812ea03851763fe73';
const ASSETS = {
  "app.js": "sha256-oTdiH+L2IMsYGNc1OGmMhQkMuhyREG0vZzrgWzZK4hE=",
  "backup.js": "sha256-xiJnBvGFNBprm5Y7SZmFbvI7RxO+99jFyRW87op9wCc=",
  "catalog.js": "sha256-JeROVdm7ZsNQ0S4XQ99Jo902RaztMG2752LMBb9Bq1Y=",
  "data-controls.js": "sha256-3L7QHs4nIXDAiC9FRmnxYxVSd30WPkIj6V545JCYinI=",
  "dom.js": "sha256-xY7qwP5CBhPNqStBtr0fDAJ1RMMArdy+duhEDH4m5qY=",
  "guide-provider.js": "sha256-RLSVHnagOAAz9WUx+XOVwqdXBGRGMef4pJdY4RShXRA=",
  "guide-search.js": "sha256-mXrTSO5TRpaxFIStTNtMa+bGy6v/RtsVC1DfxHIPbZ8=",
  "guide-targets.js": "sha256-BAeiQ5B3BgPZLHO1wAoWksB3HGF8xFO9AiecGhPoHjE=",
  "guide.js": "sha256-FN9WouCDAhCu/U4Vm12xLs6EM5xD44cVoEfPbBCt0NU=",
  "icons/icon-192.png": "sha256-0at5+zl8WNm8mwYMY8OOrsBvs/wcglzOEXx06RBQRMg=",
  "icons/icon-512.png": "sha256-wIL5ImLtIgonCdLb+9SmFA+/77sZ+VZses0CtFnBBBg=",
  "icons/maskable-512.png": "sha256-tbZAbfpnvtzD01RpvSSEesDPYKJ60ny4OqZ5dFwUscI=",
  "index.html": "sha256-/4tX0w87BrBCYw777n0GYvllfH5Yjqic8s94wfRa78Y=",
  "json-file.js": "sha256-PIUW7D7fLBOjpToLL0MDJ6d7YW+S44fpnkoQjV7SelY=",
  "legacy-progress.js": "sha256-Biw59blFcJhDjdkz4VMi0O2HjwWK8Csqjo2pScTbfxk=",
  "library-store.js": "sha256-dnwr0XhUdzoIBzmbJNTSFGDazAZakHVOctJySK2O3Pc=",
  "manifest.webmanifest": "sha256-pi6qpkrbV2dg/U/qe2om/jpXQAOsGdOo/UzThT4kHZI=",
  "pwa.js": "sha256-DsIzurZXuqklj6woOF8SN+tREtF5jEJKT3OoS9/otP0=",
  "reading-position.js": "sha256-BsfJyxNrhNQUDjseAoQtKTF1rKUkfDQRcP/w9GsmPog=",
  "renderer.js": "sha256-Q0TENBvDjb98AUhSnfQhTduRVzX1hViYdRAubiEgsW0=",
  "schema.js": "sha256-QxEKbkqgJvQ6+g8ycRhOwhZ0ruhP+ugIAGG8hDk1Xzo=",
  "styles.css": "sha256-8j7chbonfACnaPcDLbaH+oMMIwz73HY8ovRXwrp0Gjw=",
  "viewer.js": "sha256-IxGdE2potXtMLKZ6Y5iOAjNlWMBcuS6ARy2/miirSTg="
};
// END GENERATED SHELL

const scope = self.registration.scope;
const prefix = 'vn-guide-library:app-shell:' + scope + ':';
const cacheName = prefix + VERSION;
const assets = new Map(Object.entries(ASSETS).map(([path, integrity]) =>
  [new URL(path, scope).href, integrity]));
const entry = new URL('index.html', scope).href;

function verifiedRequest(url) {
  return new Request(url, { cache: 'reload', integrity: assets.get(url), redirect: 'error' });
}

async function missingAssets(cache) {
  const cached = new Set((await cache.keys()).map(request => request.url));
  return [...assets.keys()].filter(url => !cached.has(url));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll([...assets.keys()].map(verifiedRequest));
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

self.addEventListener('message', event => {
  const [reply] = event.ports;
  if (event.data !== 'vn-guide-library:offline-status' || !reply) return;
  event.waitUntil((async () => {
    let ready = false;
    try {
      if (await caches.has(cacheName)) ready = (await missingAssets(await caches.open(cacheName))).length === 0;
    } finally {
      reply.postMessage({ ready });
    }
  })().catch(() => {}));
});

async function loadAsset(key, navigation) {
  const cache = await caches.open(cacheName);
  if (navigation) {
    // Check the whole graph before handing its HTML to a new document.
    const missing = await missingAssets(cache);
    if (missing.length) await cache.addAll(missing.map(verifiedRequest));
  }
  const saved = await cache.match(key);
  if (saved) return saved;
  // An entry can also disappear after the navigation checks ran.
  await cache.add(verifiedRequest(key));
  const repaired = await cache.match(key);
  if (!repaired) throw new Error('Shell cache unavailable after repair');
  return repaired;
}

function recoveryPage() {
  const instruction = self.registration.waiting
    ? 'Обновление загружено. Сохраните изменения в других вкладках VN Guide Library, закройте все окна приложения, включая это, и откройте его снова.'
    : 'Подключитесь к сети и повторите. Если сервер уже содержит новую версию, приложение загрузит обновление. Затем закройте все окна VN Guide Library и откройте его снова.';
  return new Response(`<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Восстановление VN Guide Library</title>
<main>
  <h1>Восстановление VN Guide Library</h1>
  <p>Кеш приложения неполон. Библиотека и прогресс хранятся отдельно.</p>
  <p>${instruction}</p>
  <p><a href="./">Повторить подключение</a></p>
</main>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

let updateCheck;
function checkForUpdate() {
  if (!updateCheck && !self.registration.waiting) {
    updateCheck = self.registration.update().catch(() => {}).finally(() => { updateCheck = undefined; });
  }
  return updateCheck;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const isEntry = request.mode === 'navigate' &&
    (url.origin + url.pathname === scope || url.origin + url.pathname === entry);
  const key = isEntry ? entry : url.href;
  if (!assets.has(key)) return;
  let repairFailed = false;
  const response = loadAsset(key, isEntry).catch(() => {
    repairFailed = true;
    return isEntry ? recoveryPage() : Response.error();
  });
  event.respondWith(response);
  event.waitUntil(response.then(() => {
    if (repairFailed) return checkForUpdate();
  }));
});
