// Service worker: deixa o app abrir sem internet depois da primeira visita.
// Estratégia: busca na rede primeiro (para receber atualizações) e usa a
// cópia guardada quando estiver offline. O modelo de voz não passa por aqui:
// ele é guardado pelo próprio reconhecedor, dentro do aparelho.

const CACHE = 'teleprompter-v1';
const SHELL = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/text.js',
  'js/matcher.js',
  'js/prompter.js',
  'js/speech.js',
  'js/camera.js',
  'js/recorder.js',
  'js/storage.js',
  'js/diag.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/models/')) return; // o modelo de voz tem cache próprio
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('index.html'))),
  );
});
