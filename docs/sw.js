// オフライン対応: 画面とデータを端末に保存しておき、電波がなくても開けるようにする。
// 開くたびに裏で新しい版を取りに行き、データが変わっていたら画面に知らせる。
const CACHE = 'champions-support-v4';
const FILES = ['./', 'index.html', 'engine.js', 'calc.js', 'infer.js', 'calcfeat.js', 'explain.js', 'data.json', 'models.json',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function notifyUpdated() {
  const cs = await self.clients.matchAll();
  cs.forEach(c => c.postMessage({type: 'updated'}));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 文字(フォント)は一度取ったら使い回す
  if (url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com') {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req); c.put(req, res.clone()); return res; } catch (err) { return Response.error(); }
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;
  // 保存してある版をすぐ返し、裏で新しい版を取りに行く
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, {ignoreSearch: true});
    const net = fetch(req, {cache: 'no-cache'}).then(async res => {
      if (res.ok) {
        if (hit && url.pathname.endsWith('data.json')) {
          const [a, b] = [await hit.clone().text(), await res.clone().text()];
          if (a !== b) notifyUpdated();
        }
        await c.put(req, res.clone());
      }
      return res;
    }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || Response.error();
  }));
});
