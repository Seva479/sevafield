// Firebase Cloud Messaging background push notification handler
self.addEventListener('push', (event) => {
  if (!event.data) return;
  try {
    const payload = event.data.json();
    const title = payload.notification?.title || payload.data?.title || 'SEVA FIELD Alert';
    const body = payload.notification?.body || payload.data?.body || 'New field operations update';
    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: payload.data?.tag || 'kshetraops-alert',
        data: payload.data || {},
      })
    );
  } catch (e) {
    // Fallback for plain text payloads
    event.waitUntil(
      self.registration.showNotification('SEVA FIELD', {
        body: event.data.text(),
        icon: '/pwa-192x192.png',
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow('/');
      return undefined;
    })
  );
});
