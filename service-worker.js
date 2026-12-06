// ============================================================
// Service worker — офлайн-оболочка PWA «Расписание КИТИС».
//
// Стратегии:
//   • index.html и статика сайта — cache-first + обновление в фоне.
//   • admin.html — network-first, чтобы не отдавать вместо неё главную.
//   • Supabase API и Edge Functions — не кешируем: свежесть важнее,
//     а офлайн-данные приложение хранит в localStorage.
//   • Библиотека Supabase с CDN кешируется, чтобы работал офлайн-запуск.
// ============================================================

const VERSION = "kitis-v2-2026-12-06-fix";
const APP_SHELL = `${VERSION}-shell`;
const RUNTIME = `${VERSION}-runtime`;

// Библиотека Supabase грузится с CDN. Кешируем её, иначе без интернета
// приложение не сможет даже прочитать сохранённое расписание.
const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4";

const SHELL_FILES = [
  "./",
  "./index.html",
  "./admin.html",
  "./styles.css",
  "./fonts/nunito-cyrillic.woff2",
  "./fonts/nunito-cyrillic-ext.woff2",
  "./fonts/nunito-latin.woff2",
  "./fonts/nunito-latin-ext.woff2",
  "./app.js",
  "./admin.js",
  "./pwa.js",
  "./config.js",
  "./manifest.json",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  SUPABASE_CDN,
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_SHELL);
      // addAll падает целиком, если хотя бы один файл недоступен.
      await Promise.all(
        SHELL_FILES.map(async (file) => {
          try {
            const response = await fetch(file, { cache: "reload" });
            if (response.ok) await cache.put(file, response);
          } catch {
            // Пропускаем отсутствующий файл — приложение всё равно стартует.
          }
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("kitis-") && !key.startsWith(VERSION))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

function isSupabaseRequest(url) {
  return (
    url.hostname.endsWith(".supabase.co") ||
    url.hostname.endsWith(".supabase.in") ||
    url.pathname.includes("/functions/v1/") ||
    url.pathname.includes("/rest/v1/")
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin && isSupabaseRequest(url)) return;

  // Навигация. Для index.html — сначала кеш (мгновенный запуск), затем сеть.
  // Для admin.html нельзя отдавать index.html, поэтому там сеть первая.
  if (request.mode === "navigate") {
    const isAdmin = url.pathname.endsWith("/admin.html") || url.pathname.endsWith("admin.html");

    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_SHELL);

        if (isAdmin) {
          try {
            return await fetch(request);
          } catch {
            const cachedAdmin = await cache.match("./admin.html");
            return cachedAdmin || new Response("Админка недоступна офлайн", { status: 503 });
          }
        }

        const cached = await cache.match("./index.html");
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put("./index.html", response.clone());
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(network);
          return cached;
        }

        const fresh = await network;
        return fresh || new Response("Офлайн", { status: 503 });
      })(),
    );
    return;
  }

  // Библиотека Supabase с CDN — cache-first, чтобы работал офлайн.
  if (url.href.startsWith(SUPABASE_CDN)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_SHELL);
        const cached = await cache.match(request);
        if (cached) return cached;

        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(request, response.clone());
          return response;
        } catch {
          return new Response("", { status: 504 });
        }
      })(),
    );
    return;
  }

  // Статика своего origin.
  if (url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(request);
        if (cached) return cached;

        try {
          const response = await fetch(request);
          if (response.ok && (response.type === "basic" || response.type === "cors")) {
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          const shell = await caches.open(APP_SHELL);
          const fallback = await shell.match(request);
          if (fallback) return fallback;
          return new Response("", { status: 504 });
        }
      })(),
    );
  }
});
