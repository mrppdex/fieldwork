const PREFIX = `fieldwork:${self.registration.scope}:`,
  CACHE = PREFIX + "74";
const shell = [
  "./",
  "index.html",
  "styles.css",
  "app.mjs",
  "meta.mjs",
  "engine.mjs",
  "adaptive.mjs",
  "anatomy.mjs",
  "science.mjs",
  "exercise-metadata.mjs",
  "sync.mjs",
  "demos.mjs",
  "viewer3d.mjs",
  "motions3d.mjs",
  "mocap-exercises.mjs",
  "vendor/three/three.module.min.js",
  "vendor/three/GLTFLoader.js",
  "vendor/three/SkeletonUtils.js",
  "vendor/three/BufferGeometryUtils.js",
  "assets/human_rig.glb",
  "assets/human_rig_female.glb",
  "assets/hand_rig.glb",
  "assets/gnm_male_normal.png",
  "assets/gnm_male_detail.png",
  "assets/gnm_female_normal.png",
  "assets/gnm_female_detail.png",
  "assets/gnm_hands_normal.png",
  "assets/gnm_hands_detail.png",
  "assets/audio/swap-sides.mp3",
  "assets/audio/5.mp3",
  "assets/audio/4.mp3",
  "assets/audio/3.mp3",
  "assets/audio/2.mp3",
  "assets/audio/1.mp3",
  "coach/deepseek.mjs",
  "coach/skills.mjs",
  "coach/validator.mjs",
  "coach/tools.mjs",
  "coach/harness.mjs",
  "coach/crossApp.mjs",
  "art/beastmaker-1000.svg",
  "art/beastmaker-2000.svg",
  "art/board-art-license.txt",
  "art/fingers.svg",
  "icons.mjs",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "manifest.webmanifest",
  ...["climb", "run", "cali", "hands"].map((id) => `art/${id}.svg`),
];
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          shell.map(
            (path) =>
              new Request(new URL(path, self.registration.scope), {
                cache: "reload",
              }),
          ),
        ),
      )
      .then(() => self.skipWaiting?.()),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(PREFIX) && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients?.claim?.()),
  ),
);
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const scopeOrigin = self.location?.origin || new URL(self.registration.scope).origin;
  const reqUrl = new URL(event.request.url, self.registration.scope);
  if (
    reqUrl.origin !== scopeOrigin ||
    reqUrl.pathname.startsWith("/api/") ||
    reqUrl.pathname.startsWith("/.netlify/") ||
    reqUrl.pathname.startsWith("/shared/")
  ) {
    return;
  }
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(event.request);
        if (fresh && fresh.ok && typeof cache.put === "function") {
          cache.put(event.request, fresh.clone()).catch(() => {});
          return fresh;
        }
        if (fresh && !fresh.ok && fresh.status >= 500) {
          const cached = await cache.match(event.request, { ignoreSearch: true });
          if (cached) return cached;
        }
        return fresh;
      } catch {
        return (await cache.match(event.request, { ignoreSearch: true })) || Response?.error?.();
      }
    })(),
  );
});
