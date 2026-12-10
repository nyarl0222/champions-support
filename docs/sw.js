// オフライン対応と自動更新。
// 公開するたびに BUILD(公開の番号)が変わる。ブラウザはこのファイルが変わったことに気づくと、新しい版の画面とデータを
// 裏でまとめて受け取り(このあいだも今の版は使える)、受け取り終わったら切り替える。アプリを入れ直す必要はない。
// 画面とデータは同じ版どうしで使うので、新しい画面に古いデータが混ざることはない。
const BUILD = '__BUILD__';
const CACHE = 'champions-support-' + BUILD;
const FILES = ['./', 'index.html', 'engine.js', 'calc.js', 'infer.js', 'calcfeat.js', 'explain.js', 'analysis.js', 'rules.js', 'data.json', 'models.json',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  // HTTPのキャッシュを通さず、必ず新しいものを取る
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => fetch(new Request(f, {cache: 'reload'})).then(res => {
    if (!res.ok) throw new Error(f + ' ' + res.status);
    return c.put(f, res);
  })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('champions-support') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 文字(フォント)は一度取ったら使い回す
  if (url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com') {
    e.respondWith(caches.open('champions-support-fonts').then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req); c.put(req, res.clone()); return res; } catch (err) { return Response.error(); }
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;
  // この版で保存したものを返す(なければネットから)
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, {ignoreSearch: true}) || (req.mode === 'navigate' ? await c.match('index.html') : null);
    if (hit) return hit;
    try { return await fetch(req); } catch (err) { return Response.error(); }
  }));
});
