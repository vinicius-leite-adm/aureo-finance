const CACHE_SHELL = "aureo-shell-v3.1";
const CACHE_API = "aureo-api-v3.1";
const DB_NAME = "aureo-offline-db";
const DB_VERSION = 1;
const STORE_OUTBOX = "outbox";
const STORE_CACHE = "cache";
const STORE_META = "meta";

const SHELL_URLS = ["/", "/index.html", "/manifest.webmanifest", "/icon-192.svg", "/icon-512.svg"];

function openOfflineDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        const outbox = db.createObjectStore(STORE_OUTBOX, { keyPath: "client_mutation_id" });
        outbox.createIndex("created_at", "created_at", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll(storeName) {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(storeName, key) {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName, value) {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(storeName, key) {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function broadcastClients(message) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
  for (const client of clients) {
    client.postMessage(message);
  }
}

function inferEntityType(pathname) {
  if (pathname.includes("/transactions")) return "transaction";
  if (pathname.includes("/goals")) return "goal";
  if (pathname.includes("/me/records")) return "me_record";
  if (pathname.includes("/vault/documents")) return "vault_document";
  return "transaction";
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_SHELL)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_SHELL && k !== CACHE_API)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function handleApiGet(request) {
  const cache = await caches.open(CACHE_API);
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(JSON.stringify({ offline: true, detail: "Dados indisponíveis no cache local" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }
}

async function handleApiMutation(request) {
  const url = new URL(request.url);
  const cloned = request.clone();
  let bodyPayload = {};
  try {
    const text = await cloned.text();
    bodyPayload = text ? JSON.parse(text) : {};
  } catch {
    bodyPayload = {};
  }

  const authHeader = request.headers.get("Authorization") || "";
  const mutId =
    bodyPayload.client_mutation_id ||
    request.headers.get("X-Client-Mutation-Id") ||
    `sw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    const response = await fetch(request);
    if (response.status >= 500) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response;
  } catch {
    const mutationRecord = {
      client_mutation_id: mutId,
      method: request.method,
      path: url.pathname,
      entity_type: inferEntityType(url.pathname),
      payload: { ...bodyPayload, client_mutation_id: mutId },
      auth_header: authHeader,
      created_at: new Date().toISOString(),
    };
    await idbPut(STORE_OUTBOX, mutationRecord);

    if (self.registration && "sync" in self.registration) {
      try {
        await self.registration.sync.register("aureo-sync-outbox");
      } catch {
        // Background Sync API opcional no navegador
      }
    }

    const pending = await idbGetAll(STORE_OUTBOX);
    await broadcastClients({
      type: "OUTBOX_UPDATED",
      pendingCount: pending.length,
      latestMutation: mutationRecord,
    });

    return new Response(
      JSON.stringify({
        queued: true,
        offline: true,
        client_mutation_id: mutId,
        pending_count: pending.length,
        payload: mutationRecord.payload,
      }),
      {
        status: 202,
        headers: { "Content-Type": "application/json", "X-Aureo-Offline-Queued": "1" },
      },
    );
  }
}

async function flushOutbox(overrideAuthHeader) {
  const items = await idbGetAll(STORE_OUTBOX);
  if (!items.length) {
    return { synced: 0, remaining: 0 };
  }
  items.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));

  const tokenMeta = await idbGet(STORE_META, "auth_token");
  const authHeader =
    overrideAuthHeader ||
    items.find((i) => i.auth_header)?.auth_header ||
    (tokenMeta && tokenMeta.value ? `Bearer ${tokenMeta.value}` : "");

  if (!authHeader) {
    return { synced: 0, remaining: items.length, error: "missing_auth" };
  }

  const response = await fetch("/api/sync/batch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify({
      mutations: items.map((i) => ({
        client_mutation_id: i.client_mutation_id,
        method: i.method,
        path: i.path,
        entity_type: i.entity_type,
        payload: i.payload,
        created_at: i.created_at,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(`Sync HTTP ${response.status}`);
  }

  const data = await response.json();
  let synced = 0;
  for (const res of data.results || []) {
    if (res.status === "applied" || res.status === "already_synced") {
      await idbDelete(STORE_OUTBOX, res.client_mutation_id);
      synced += 1;
    }
  }
  const remaining = await idbGetAll(STORE_OUTBOX);
  await broadcastClients({
    type: "SYNC_COMPLETE",
    synced,
    remainingCount: remaining.length,
  });
  return { synced, remaining: remaining.length };
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    if (url.pathname.startsWith("/api/vault/documents/") && url.pathname.endsWith("/file")) {
      event.respondWith(fetch(req));
      return;
    }
    if (req.method === "GET") {
      event.respondWith(handleApiGet(req));
      return;
    }
    const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
    const contentType = req.headers.get("content-type") || "";
    const bypassQueue =
      contentType.includes("multipart/form-data") ||
      url.pathname.startsWith("/api/auth/") ||
      url.pathname.startsWith("/api/profile/") ||
      url.pathname.startsWith("/api/accounts") ||
      url.pathname.startsWith("/api/credit-cards") ||
      url.pathname.startsWith("/api/budgets") ||
      url.pathname.startsWith("/api/vault/") ||
      url.pathname.startsWith("/api/imports/") ||
      url.pathname.startsWith("/api/transactions/transfer-pj-to-pf") ||
      url.pathname.startsWith("/api/transactions/generate-recurring") ||
      url.pathname.startsWith("/api/sync/batch") ||
      url.pathname.startsWith("/api/ai/");
    if (isMutating && !bypassQueue) {
      event.respondWith(handleApiMutation(req));
    }
    return;
  }

  if (req.method === "GET") {
    if (req.mode === "navigate") {
      event.respondWith(
        fetch(req)
          .then((res) => {
            if (res && res.ok) {
              caches.open(CACHE_SHELL).then((c) => c.put(req, res.clone()));
            }
            return res;
          })
          .catch(() => caches.match(req).then((c) => c || caches.match("/"))),
      );
      return;
    }
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              caches.open(CACHE_SHELL).then((c) => c.put(req, res.clone()));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      }),
    );
  }
});

self.addEventListener("sync", (event) => {
  if (event.tag === "aureo-sync-outbox") {
    event.waitUntil(flushOutbox().catch(() => undefined));
  }
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "FLUSH_OUTBOX") {
    event.waitUntil(flushOutbox(data.token ? `Bearer ${data.token}` : "").catch(() => undefined));
  }
});
