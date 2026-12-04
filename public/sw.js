// 캐시를 전혀 사용하지 않는 최소 PWA 등록용 서비스 워커.
// 구버전 화면이 캐시되는 위험 없이 PC·안드로이드 브라우저의 앱 설치(beforeinstallprompt)를 지원한다.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
