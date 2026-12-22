import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";

const argv = process.argv.slice(2),
  arg = (key) => {
    const i = argv.indexOf(key);
    return i < 0 ? undefined : argv[i + 1];
  };
const port = Number(arg("--port") || process.env.PORT || 5173);
const host =
  arg("--host")?.startsWith("--") || argv.at(-1) === "--host"
    ? "0.0.0.0"
    : arg("--host") || "127.0.0.1";
const mime = {
  ".html": "text/html",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".css": "text/css",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".glb": "model/gltf-binary",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain",
};
const files = new Set([
  "index.html",
  "styles.css",
  "app.mjs",
  "meta.mjs",
  "icons.mjs",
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
  "manifest.webmanifest",
  "sw.js",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  ...["climb", "run", "cali", "hands"].map((id) => `art/${id}.svg`),
]);
http
  .createServer(async (req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD" });
        res.end("Method not allowed");
        return;
      }
      if (!req.url || req.url.startsWith("//")) throw Error();
      const name =
        new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
      if (!files.has(name)) throw Error();
      const data = await readFile(new URL(name, import.meta.url));
      res.writeHead(200, {
        "Content-Type": mime[extname(name)],
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  })
  .listen(port, host, () => console.log(`Fieldwork: http://${host}:${port}`));
