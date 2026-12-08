// Offline helper for the Sibanyoni Rentals app.
// Pages: always try the network first so people see the latest version; fall back to a saved copy, then to offline.html.
// API calls (/api/...) are never cached: account and ticket data always comes live from the server.

const CACHE = 'sibanyoni-v13'; // change this whenever site files change, so phones fetch fresh copies
const PRECACHE = [
    '/offline.html',
    '/login.html',
    '/register.html',
    '/terms.html',
    '/manifest.webmanifest',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/icons/favicon-32.png',
    '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return; // fonts, CDNs: let the browser handle them
    if (url.pathname.startsWith('/api/')) return;     // live data only

    if (req.mode === 'navigate') {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    // Don't save pages whose address carries data (e.g. a password reset code).
                    if (!url.search) {
                        const copy = res.clone();
                        caches.open(CACHE).then((cache) => cache.put(req, copy));
                    }
                    return res;
                })
                .catch(() => caches.match(req).then((hit) => hit || caches.match('/offline.html')))
        );
        return;
    }

    // Icons, scripts and other files: use the saved copy if there is one, refresh it in the background.
    event.respondWith(
        caches.match(req).then((hit) => {
            const fresh = fetch(req)
                .then((res) => {
                    if (res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE).then((cache) => cache.put(req, copy));
                    }
                    return res;
                })
                .catch(() => hit);
            return hit || fresh;
        })
    );
});
