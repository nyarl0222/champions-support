// オフライン対応と自動更新。
// 公開するたびに BUILD(公開の番号)が変わる。ブラウザはこのファイルが変わったことに気づくと、新しい版の画面とデータを
// 裏でまとめて受け取り(このあいだも今の版は使える)、受け取り終わったら切り替える。アプリを入れ直す必要はない。
// 画面とデータは同じ版どうしで使うので、新しい画面に古いデータが混ざることはない。
const BUILD = '__BUILD__';
const CACHE = 'champions-support-' + BUILD;
// 画面の部品(js/ は index.html の <script> と同じもの。足したら、ここにも足す。tools/check_app_files.py で確かめる)
const FILES = ['./', 'index.html', 'app.css', 'engine.js', 'calc.js', 'infer.js', 'calcfeat.js', 'explain.js', 'analysis.js', 'rules.js',
  'js/base.js', 'js/pick.js', 'js/battle.js', 'js/recs.js', 'js/oppinfo.js', 'js/panels.js', 'js/party.js', 'js/ui.js', 'js/turn.js', 'js/teamio.js', 'js/match.js', 'js/settings.js', 'js/actions.js', 'js/dcalc.js', 'js/update.js', 'js/boot.js',
  'data.json', 'models.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

// 公開のたびに、ファイルごとの中身の番号(files.json)も公開する。前の版と中身が同じファイルは、
// 前の版で保存したものを使い回す(models.json は約6MBあるので、変わっていない日は取り直さない)
async function install() {
  const c = await caches.open(CACHE);
  let man = null, oldMan = null, old = null;
  try { const r = await fetch(new Request('files.json', {cache: 'reload'})); if (r.ok) { man = await r.clone().json(); await c.put('files.json', r); } } catch (err) { man = null; }
  try {
    const ks = (await caches.keys()).filter(k => k.startsWith('champions-support-') && k !== CACHE && k !== 'champions-support-fonts');
    for (const k of ks) { const o = await caches.open(k), m = await o.match('files.json'); if (m) { old = o; oldMan = await m.json(); break; } }
  } catch (err) { old = null; }
  await Promise.all(FILES.map(async f => {
    if (man && oldMan && old && man[f] && man[f] === oldMan[f]) {
      const hit = await old.match(f);
      if (hit) return c.put(f, hit);
    }
    // サーバーに新しいかを確かめてから取る(変わっていなければ、ブラウザが持っている分を使うので、初めての日も2回取らない)
    const res = await fetch(new Request(f, {cache: 'no-cache'}));
    if (!res.ok) throw new Error(f + ' ' + res.status);
    return c.put(f, res);
  }));
}
self.addEventListener('install', e => {
  e.waitUntil(install().then(() => self.skipWaiting()));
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
