// アプリ本体（HTML/CSS/JS）だけをキャッシュする。API・認証・AIの通信は一切キャッシュしない。
const CACHE = 'thai-school-v33';
const SHELL = ['./', 'index.html', 'app.js', 'speech.js', 'recorder.js', 'live.js', 'charts.js', 'cheer.js', 'image.js', 'levels.js', 'levels/th.json', 'levels/ja.json', 'infographic.js', 'mascot/happy.png', 'mascot/joy.png', 'mascot/rest.png', 'mascot/cheer.png', 'srs.js', 'report.js', 'mascot.js', 'config.js', 'styles.css', 'manifest.json', 'i18n/ja.json', 'i18n/th.json', 'mascot-ja/happy.png', 'mascot-ja/joy.png', 'mascot-ja/rest.png', 'mascot-ja/cheer.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // 他オリジン（Supabase等）は触らない
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => {   // ブラウザの配信キャッシュに頼らず、毎回更新を確認する
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))),
  );
});
