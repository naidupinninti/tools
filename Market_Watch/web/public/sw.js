/*
 * Market Watch service worker: shows alert notifications sent by the server.
 * It does no caching. Every push MUST show a notification: Safari revokes
 * push permission from web apps that receive a push silently.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Market Watch alert";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || undefined,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          // Alerts open "/", which the app already shows; an access request opens /admin.
          const samePage = new URL(c.url).pathname === new URL(url).pathname;
          return c.focus().then((w) => (samePage || !("navigate" in c) ? w : c.navigate(url)));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
