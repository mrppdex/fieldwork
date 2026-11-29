# Fieldwork — Kinetic Precision Lab

An adaptive, offline-first strength training studio for **climbing, Beastmaker 1000/2000 finger strength, running support, calisthenics, and handstand walking**. Built with zero external npm dependencies, no build step, live WebGL 3D movement telemetry, interactive Beastmaker hold boards, and a sports-science autoregulation engine.

## Run locally

With Node.js 20 or newer:

```sh
npm start
# http://localhost:5173
npm test
```

For a phone on the same trusted Wi-Fi, run `npm run dev -- --host 0.0.0.0` and open `http://<your-computer-LAN-IP>:5173` on the phone.

## Kinetic Precision Lab Experience

1. **Stage-First `#today` Cockpit**
   - **Live Split Stage**: Interactive WebGL **3D movement rig** right on `#today` alongside a **clickable Beastmaker 1000/2000 board**. Tap any hold on the board to open the **Hold Inspector** with your personal session count, best load, last RPE, and 1-tap swap into that hold.
   - **Tactile Magnetic Scrubber Dials**: Drag, scroll, or arrow-key horizontal ruler dials for **Duration (`15–90 min`)** and **Climbing Grade (`6a–8c`)**, paired with hardware pills for disciplines, equipment, and 5 multi-hold Beastmaker protocols (`A–E`).
   - **Kinetic Metro Track**: Clickable station timeline with mini-board hold previews; selecting any station updates the live 3D rig, board highlight, and Active Station Card.
   - **10-Second Gesture Readiness Drawer**: Draggable **2D Readiness Pad** (`Sleep × Energy`) + interactive **Climber Hand/Pulley & Body Soreness Maps** that morph studio ambient glow and live-adapt session volume, rest, and joint-friendly swaps.

2. **Full-Screen "Action Mode" Live Player (`#player`)**
   - Phase-reactive full-screen canvas (`PREP → WORK → REST → DONE`) with a **3-2-1 prep countdown** and Web Audio API countdown beeps.
   - Live 3D rig + Beastmaker board beside a radial kinetic timer, set-by-set steppers, **RPE Tension Slider**, live autoregulation alerts, and keyboard shortcuts (`Space` pause/resume, `R` rest, `←`/`→` prev/next station).
   - Post-session debrief records structured performance, celebrates PRs, detects cumulative fatigue for auto-deloading, and immediately displays how the next session adapted.

3. **Command Palette (`⌘K` / `Ctrl+K`)**
   - Instant fuzzy search to jump to any view, discipline, Beastmaker protocol, climbing grade (`6a–8c`), quick action, or any of the 114 3D exercises.

4. **Mountain-Profile Periodization (`#program`) & 5-Axis Grip Radar (`#progress`)**
   - Clickable **5-Week Mountain-Profile Wave** (`Accumulation → Intensification → Peak → Deload`) with Beastmaker 2x/week + 48 h tendon guardrails and full Athlete Profile & Benchmark calibration.
   - **5-Axis Grip-Balance Radar** (*Half-Crimp, 3F Drag, Slopers, 2F Pockets, Pinch*), Strength Index trend, 8-week volume, 28-day consistency heatmap, PR Wall, session history, and **JSON Backup Export/Import**.

5. **Deduplicated 114-Movement 3D Exercise Library (`#library`)**
   - Strictly deduplicated by exercise ID with live WebGL 3D demos, reduced-motion SVG fallbacks, and labeled `L`/`R`/`W`/`A`/`1` Beastmaker hold guides.

## Offline PWA & Deployment

Serve the static app over HTTPS for **Install app / Add to Home screen**. For static deployment, publish `index.html`, `styles.css`, `app.mjs`, `icons.mjs`, `engine.mjs`, `adaptive.mjs`, `demos.mjs`, `viewer3d.mjs`, `art/`, `icon.svg`, both PNG icons, `manifest.webmanifest`, and `sw.js` together, with JavaScript MIME types for `.mjs`. Increment `CACHE` in `sw.js` when publishing changed assets.
