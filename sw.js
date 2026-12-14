// Keeps the whole app on the device so it opens offline. build.mjs fills in the two constants.
const VERSION = 'chess-coach-04a905c53c8d';
const FILES = [
  "./",
  "LICENSES.txt",
  "app.css",
  "icons/180.png",
  "icons/192.png",
  "icons/512.png",
  "index.html",
  "manifest.webmanifest",
  "pieces/LICENSE.txt",
  "pieces/bB.svg",
  "pieces/bK.svg",
  "pieces/bN.svg",
  "pieces/bP.svg",
  "pieces/bQ.svg",
  "pieces/bR.svg",
  "pieces/wB.svg",
  "pieces/wK.svg",
  "pieces/wN.svg",
  "pieces/wP.svg",
  "pieces/wQ.svg",
  "pieces/wR.svg",
  "src/app.js",
  "src/coach/explain.js",
  "src/coach/feedback.js",
  "src/coach/tactics.js",
  "src/engine.js",
  "src/game.js",
  "src/opponent.js",
  "src/pgn.js",
  "src/score.js",
  "src/squares.js",
  "src/ui.js",
  "vendor/VERSIONS.txt",
  "vendor/chess.js",
  "vendor/stockfish/stockfish.js",
  "vendor/stockfish/stockfish.wasm"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (event) => {
  const old = (names) => names.filter((name) => name.startsWith('chess-coach-') && name !== VERSION);
  event.waitUntil(caches.keys().then((names) => Promise.all(old(names).map((name) => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.match(event.request, { ignoreSearch: true }).then((hit) => hit ?? fetch(event.request)));
});
