// 오프라인에서도 열리도록 앱 파일을 저장해 둡니다.
// 파일을 고친 뒤 배포할 때는 VERSION 숫자를 올려 주세요.
const VERSION = 'v17';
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
