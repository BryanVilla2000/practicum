// Service Worker de la app de Autotanques (carpeta autotanques).
// Solo administra sus propias cachés (prefijo autotanques-) para no borrar las del portal principal.
const CACHE_NAME = "autotanques-v5";
const APP_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./config.js",
  "./app.js",
  "./manifest.json",
  "./assets/autotanques-192.png",
  "./assets/autotanques-512.png",
  "./assets/autotanques-apple.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key.startsWith("autotanques-") && key !== CACHE_NAME).map(key => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  // Las llamadas a Google Apps Script nunca pasan por la caché.
  if (url.hostname.includes("google.com") || url.hostname.includes("googleusercontent.com")) return;
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      return response;
    }).catch(() => caches.match(request).then(cached => cached || caches.match("./index.html")))
  );
});
