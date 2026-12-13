// Service worker: cache dei file dell'app per l'uso offline (i dati del database non vengono memorizzati qui)
const CACHE = "orario-v2";
const FILE = ["./", "index.html", "style.css", "app.js", "firebase-config.js", "orario.json", "manifest.json", "icon.svg"];

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILE))));
self.addEventListener("activate", (e) =>
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))))
);
// Solo file dello stesso sito: prima la rete, se offline la cache
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
