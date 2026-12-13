// Service worker: salva i file in cache per usare l'app anche offline
const CACHE = "orario-v1";
const FILE = ["./", "index.html", "style.css", "app.js", "orario.json", "manifest.json", "icon.svg"];

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILE))));
self.addEventListener("activate", (e) =>
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))))
);
// Prima la rete (dati aggiornati), se offline la cache
self.addEventListener("fetch", (e) =>
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)))
);
