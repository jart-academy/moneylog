// 오프라인에서도 열리도록 앱 파일을 저장해 둡니다.
// 파일을 고친 뒤 배포할 때는 VERSION 숫자를 올려 주세요.
const VERSION = 'v18';
const CACHE = `moneylog-${VERSION}`;
const ASSETS = [
  './', './index.html', './manifest.webmanifest',
  './css/app.css', './css/style-refined.css', './css/style-mz.css', './js/app.js', './js/store.js', './js/sync.js', './js/firebase-config.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('moneylog-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 네트워크 우선, 안 되면 저장해 둔 파일로 (항상 최신 + 오프라인 지원)
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Firebase 라이브러리(버전 고정)는 한 번 받아 두고 오프라인에서도 사용
  if (req.method === 'GET' && url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});

// ---- 푸시 알림: 다른 가족이 새 내역을 적었을 때 (서버: functions/index.js) ----
self.addEventListener('push', (e) => {
  let d = {};
  try { const j = e.data ? e.data.json() : {}; d = j.data || j; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || '우리집 머니로그';
  const opts = { body: d.body || '새 내역이 있어요', tag: d.tag || 'moneylog', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || './' } };
  e.waitUntil((async () => {
    // 앱을 보고 있는 중이면 알림 대신 화면 안 안내만
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visible = wins.filter((c) => c.visibilityState === 'visible');
    if (visible.length) { visible.forEach((c) => c.postMessage({ type: 'push', title, body: opts.body })); return; }
    await self.registration.showNotification(title, opts);
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((c) => c.url.startsWith(self.registration.scope));
    if (w) { await w.focus(); return w.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
