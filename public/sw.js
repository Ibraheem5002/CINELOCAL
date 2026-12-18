// public/sw.js — Intercepts video Range requests and fetches slices over WebRTC
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith('/p2p-stream/')) return;

  const rangeHeader = event.request.headers.get('range') || 'bytes=0-';
  event.respondWith(handleStreamRequest(event.clientId, rangeHeader));
});

async function handleStreamRequest(clientId, rangeHeader) {
  const client = clientId ? await self.clients.get(clientId) : (await self.clients.matchAll())[0];
  if (!client) return new Response('No active viewer tab', { status: 503 });

  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      const { status, headers, body, error } = e.data;
      if (error) {
        resolve(new Response(error, { status: 500 }));
      } else {
        resolve(new Response(body, { status, headers }));
      }
    };

    client.postMessage(
      { type: 'p2p-range-request', range: rangeHeader },
      [channel.port2]
    );
  });
}