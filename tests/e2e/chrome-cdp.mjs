import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { MOTIONS_3D } from '../../motions3d.mjs';
import {
  findChromeExecutable,
  getFreePort,
  isSandboxBlockedError,
  startStaticServer,
} from './helpers.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const VIRTUAL_RAF_PRELUDE = `(() => {
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  let virtualNow = 0;
  let nextId = 1;
  let queue = new Map();

  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  function drainAt(stamp) {
    const batch = [...queue.values()];
    queue.clear();
    for (const cb of batch) {
      cb(stamp);
    }
  }

  window.__fwResetClock = () => {
    virtualNow = 0;
    queue.clear();
  };

  window.__fwStepToMs = (targetMs, stepMs = 50) => {
    const target = Math.max(0, Number(targetMs) || 0);
    const step = Math.max(10, Math.min(90, Number(stepMs) || 50));
    if (virtualNow === 0 && queue.size > 0) {
      drainAt(0);
    }
    while (virtualNow < target && queue.size > 0) {
      virtualNow = Math.min(target, virtualNow + step);
      drainAt(virtualNow);
    }
    return virtualNow;
  };

  window.__fwFlushFrame = () =>
    new Promise((resolve) => {
      nativeRaf(() => nativeRaf(() => resolve(true)));
    });
})();`;

function buildChromeArgs({ cdpPort, userDataDir, viewport }) {
  return [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${viewport.width},${viewport.height}`,
    'about:blank',
  ];
}

async function waitForPageTargetWsUrl(cdpPort, chromeProc, getStderr, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (chromeProc.exitCode !== null || chromeProc.signalCode !== null) {
      const errText = getStderr().trim();
      throw new Error(`Chrome exited early (code=${chromeProc.exitCode}, signal=${chromeProc.signalCode}): ${errText}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = Array.isArray(list) ? list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) : null;
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch (err) {
      if (isSandboxBlockedError(err)) throw err;
    }
    await sleep(60);
  }
  throw new Error(`Timed out waiting for Chrome CDP target on port ${cdpPort}: ${getStderr().trim()}`);
}

export async function launchChromeCdpSession({
  baseUrl,
  viewport = { width: 1280, height: 900 },
  virtualRaf = false,
  userDataParent,
  executablePath = findChromeExecutable(),
  timeoutMs = 10000,
} = {}) {
  if (!executablePath) {
    throw new Error('Chrome/Chromium executable not found');
  }
  const cdpPort = await getFreePort();
  const parentDir = userDataParent || os.tmpdir();
  mkdirSync(parentDir, { recursive: true });
  const userDataDir = mkdtempSync(path.join(parentDir, 'fieldwork-cdp-'));

  let stderr = '';
  const chrome = spawn(executablePath, buildChromeArgs({ cdpPort, userDataDir, viewport }), {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  chrome.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });

  let ws = null;
  let msgId = 0;
  const inflight = new Map();
  const networkRequests = new Map();
  const errors = [];
  let closed = false;

  const rejectInflight = (err) => {
    for (const entry of inflight.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    inflight.clear();
  };

  const send = (method, params = {}, callTimeoutMs = timeoutMs) =>
    new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error(`CDP WebSocket not open for ${method}`));
        return;
      }
      const id = ++msgId;
      const timer = setTimeout(() => {
        inflight.delete(id);
        reject(new Error(`CDP ${method} timed out after ${callTimeoutMs}ms`));
      }, callTimeoutMs);
      timer.unref?.();
      inflight.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalExpr = async (expression, { awaitPromise = true } = {}) => {
    const res = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res?.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Runtime.evaluate exception';
      throw new Error(desc);
    }
    return res?.result?.value;
  };

  const waitForCondition = async (expr, waitTimeoutMs = 5000, pollMs = 30) => {
    const deadline = Date.now() + waitTimeoutMs;
    while (Date.now() < deadline) {
      const val = await evalExpr(expr);
      if (val) return val;
      await sleep(pollMs);
    }
    throw new Error(`Timed out waiting for condition: ${expr}`);
  };

  async function close() {
    if (closed) return;
    closed = true;
    try {
      if (ws && ws.readyState === WebSocket.OPEN) {
        await Promise.race([
          send('Browser.close', {}, 1500).catch(() => {}),
          sleep(1500),
        ]);
      }
    } finally {
      try {
        ws?.close();
      } catch {
        // ignore
      }
      rejectInflight(new Error('CDP session closed'));

      if (chrome.exitCode === null && chrome.signalCode === null) {
        await new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(termTimer);
            clearTimeout(killTimer);
            resolve();
          };
          const killTimer = setTimeout(() => {
            try {
              chrome.kill('SIGKILL');
            } catch {
              // ignore
            }
            finish();
          }, 2500);
          killTimer.unref?.();

          const termTimer = setTimeout(() => {
            try {
              chrome.kill('SIGKILL');
            } catch {
              // ignore
            }
          }, 1200);
          termTimer.unref?.();

          chrome.once('exit', finish);
          try {
            chrome.kill('SIGTERM');
          } catch {
            finish();
          }
        });
      }

      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }

  try {
    const wsUrl = await waitForPageTargetWsUrl(cdpPort, chrome, () => stderr, timeoutMs);
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), timeoutMs);
      timer.unref?.();
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', (ev) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${ev?.message || 'connection failed'}`));
      });
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.id !== undefined) {
        const pending = inflight.get(msg.id);
        if (!pending) return;
        inflight.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) {
          pending.reject(new Error(`CDP ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          pending.resolve(msg.result);
        }
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        errors.push({
          kind: 'exception',
          message: d?.exception?.description || d?.text || 'Uncaught exception',
        });
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || [])
          .map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type))
          .join(' ');
        errors.push({ kind: 'console.error', message: txt });
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        const e = msg.params.entry;
        errors.push({ kind: 'log.error', url: e.url || '', message: e.text || 'Log error' });
      } else if (msg.method === 'Network.requestWillBeSent') {
        const p = msg.params || {};
        networkRequests.set(p.requestId, {
          requestId: p.requestId,
          url: p.request?.url || '',
          status: null,
          ok: false,
          finished: false,
          encodedDataLength: 0,
          fromServiceWorker: false,
          fromDiskCache: false,
          contentLength: null,
          errorText: null,
        });
      } else if (msg.method === 'Network.responseReceived') {
        const p = msg.params || {};
        const entry = networkRequests.get(p.requestId) || {
          requestId: p.requestId,
          url: p.response?.url || '',
          status: null,
          ok: false,
          finished: false,
          encodedDataLength: 0,
          fromServiceWorker: false,
          fromDiskCache: false,
          contentLength: null,
          errorText: null,
        };
        entry.requestId = p.requestId || entry.requestId;
        entry.url = p.response?.url || entry.url;
        entry.status = p.response?.status ?? null;
        entry.ok = entry.status >= 200 && entry.status < 400;
        entry.fromServiceWorker = Boolean(entry.fromServiceWorker || p.response?.fromServiceWorker);
        entry.fromDiskCache = Boolean(entry.fromDiskCache || p.response?.fromDiskCache);
        const headers = p.response?.headers || {};
        const clKey = Object.keys(headers).find((k) => k.toLowerCase() === 'content-length');
        if (clKey !== undefined && String(headers[clKey]).trim() !== '') {
          const cl = Number(headers[clKey]);
          if (Number.isFinite(cl)) entry.contentLength = cl;
        }
        networkRequests.set(p.requestId, entry);
        if (entry.status >= 400) {
          errors.push({
            kind: 'network.http',
            url: entry.url,
            status: entry.status,
            message: `HTTP ${entry.status} for ${entry.url}`,
          });
        }
      } else if (msg.method === 'Network.loadingFinished') {
        const p = msg.params || {};
        const entry = networkRequests.get(p.requestId) || {
          requestId: p.requestId,
          url: '',
          status: null,
          ok: false,
          finished: false,
          encodedDataLength: 0,
          fromServiceWorker: false,
          fromDiskCache: false,
          contentLength: null,
          errorText: null,
        };
        entry.finished = true;
        if (typeof p.encodedDataLength === 'number') {
          entry.encodedDataLength = p.encodedDataLength;
        }
        networkRequests.set(p.requestId, entry);
      } else if (msg.method === 'Network.loadingFailed') {
        const p = msg.params || {};
        const entry = networkRequests.get(p.requestId) || {
          requestId: p.requestId,
          url: '',
          status: null,
          ok: false,
          finished: true,
          encodedDataLength: 0,
          fromServiceWorker: false,
          fromDiskCache: false,
          contentLength: null,
          errorText: null,
        };
        entry.finished = true;
        entry.ok = false;
        entry.errorText = p.errorText || 'loadingFailed';
        networkRequests.set(p.requestId, entry);
        if (!p.canceled) {
          errors.push({
            kind: 'network.failed',
            url: entry.url,
            message: `${entry.errorText} for ${entry.url}`,
          });
        }
      }
    });

    ws.addEventListener('close', () => {
      rejectInflight(new Error('CDP WebSocket closed'));
    });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    if (virtualRaf) {
      await send('Page.addScriptToEvaluateOnNewDocument', { source: VIRTUAL_RAF_PRELUDE });
    }
  } catch (err) {
    await close();
    throw err;
  }

  async function goto(url, waitSelector) {
    await send('Page.navigate', { url });
    if (waitSelector) {
      await waitForCondition(`Boolean(document.querySelector(${JSON.stringify(waitSelector)}))`, 8000);
    }
  }

  async function openLibraryAndListExercises() {
    if (!baseUrl) throw new Error('baseUrl is required for openLibraryAndListExercises()');
    await goto(`${baseUrl}/index.html#library`, '.exercise-card[data-exercise-id]');
    const ids = await evalExpr(
      `[...document.querySelectorAll('.exercise-card[data-exercise-id]')].map((el) => el.dataset.exerciseId)`,
    );
    return Array.isArray(ids) ? ids : [];
  }

  async function openExerciseInViewer(id) {
    if (virtualRaf) {
      await evalExpr(`window.__fwResetClock?.()`);
    }
    const clicked = await evalExpr(`(() => {
      const btn = document.querySelector('.exercise-card[data-exercise-id=' + JSON.stringify(${JSON.stringify(id)}) + ']');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!clicked) {
      throw new Error(`Exercise card not found in #library: ${id}`);
    }
    await waitForCondition(
      `Boolean(document.querySelector('#viewer[open]') && document.querySelector('#viewer canvas.demo3d-canvas'))`,
      5000,
      15,
    );
  }

  async function closeViewer() {
    await evalExpr(`(() => {
      const closeBtn = document.querySelector('#viewer [data-action="close-viewer"]');
      if (closeBtn) { closeBtn.click(); return true; }
      const dlg = document.querySelector('#viewer');
      if (dlg && dlg.open) { dlg.close(); return true; }
      return false;
    })()`);
    await waitForCondition(`!document.querySelector('#viewer')?.open`, 3000, 15);
  }

  async function verifyActiveWebGLCanvas() {
    return evalExpr(`(() => {
      const viewer = document.querySelector('#viewer');
      const canvas = viewer?.querySelector('canvas.demo3d-canvas');
      if (!viewer || !viewer.open || !canvas) {
        return { ok: false, reason: 'viewer or canvas.demo3d-canvas missing' };
      }
      const motionBtnRemoved = viewer.querySelector('[data-action="motion"]') === null;
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl) {
        return { ok: false, reason: 'getContext("webgl2"|"webgl") returned null', motionBtnRemoved };
      }
      const contextLost = gl.isContextLost();
      const glError = gl.getError();

      // Trigger synchronous draw in the same JS turn so preserveDrawingBuffer:false stays populated
      const resetBtn = [...viewer.querySelectorAll('.demo3d-controls button')].find(
        (b) => b.textContent.trim() === 'Reset view',
      );
      if (resetBtn) {
        resetBtn.click();
      } else {
        const orbitBtn = viewer.querySelector('.demo3d-orbit button');
        orbitBtn?.click();
      }

      const probe = document.createElement('canvas');
      probe.width = 64;
      probe.height = 38;
      const ctx = probe.getContext('2d');
      ctx.drawImage(canvas, 0, 0, 64, 38);
      const data = ctx.getImageData(0, 0, 64, 38).data;
      const r0 = data[0];
      const g0 = data[1];
      const b0 = data[2];
      let diffPixels = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          Math.abs(data[i] - r0) > 4 ||
          Math.abs(data[i + 1] - g0) > 4 ||
          Math.abs(data[i + 2] - b0) > 4
        ) {
          diffPixels += 1;
        }
      }

      const ok = !contextLost && glError === 0 && motionBtnRemoved && diffPixels > 10;
      return {
        ok,
        contextLost,
        glError,
        motionBtnRemoved,
        diffPixels,
        cornerRgb: [r0, g0, b0],
        reason: ok
          ? 'ok'
          : \`contextLost=\${contextLost} glError=\${glError} motionBtnRemoved=\${motionBtnRemoved} diffPixels=\${diffPixels}\`,
      };
    })()`);
  }

  async function flushFrame() {
    if (virtualRaf) {
      await evalExpr(`window.__fwFlushFrame ? window.__fwFlushFrame() : true`);
    } else {
      await evalExpr(
        `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`,
      );
    }
  }

  async function orbitCamera(direction, steps = 1) {
    const keyMap = {
      left: 'ArrowLeft',
      right: 'ArrowRight',
      up: 'ArrowUp',
      down: 'ArrowDown',
      ArrowLeft: 'ArrowLeft',
      ArrowRight: 'ArrowRight',
      ArrowUp: 'ArrowUp',
      ArrowDown: 'ArrowDown',
    };
    const key = keyMap[direction];
    if (!key) throw new Error(`Unknown orbitCamera direction: ${direction}`);
    await evalExpr(`(() => {
      const canvas = document.querySelector('#viewer canvas.demo3d-canvas');
      if (!canvas) throw new Error('canvas.demo3d-canvas not found');
      for (let i = 0; i < ${Math.max(1, Number(steps) || 1)}; i++) {
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }));
      }
      return true;
    })()`);
    await flushFrame();
  }

  async function captureViewerCanvasPng(outPath, { clipToCanvas = true } = {}) {
    await evalExpr(`(() => {
      const canvas = document.querySelector('#viewer canvas.demo3d-canvas');
      if (!canvas) throw new Error('canvas.demo3d-canvas not found');
      canvas.scrollIntoView({ block: 'center', inline: 'center' });
      return true;
    })()`);
    await flushFrame();
    const rect = await evalExpr(`(() => {
      const canvas = document.querySelector('#viewer canvas.demo3d-canvas');
      const r = canvas.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    })()`);

    const params = { format: 'png' };
    if (clipToCanvas && rect && rect.width > 0 && rect.height > 0) {
      params.clip = {
        x: Math.max(0, rect.x),
        y: Math.max(0, rect.y),
        width: rect.width,
        height: rect.height,
        scale: 1,
      };
    }
    const shot = await send('Page.captureScreenshot', params);
    const buf = Buffer.from(shot.data, 'base64');
    if (outPath) {
      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, buf);
    }
    return { outPath: outPath || null, bytes: buf.byteLength, buffer: buf };
  }

  async function captureExerciseMultiFrame({
    id,
    outDir,
    fractions = [0, 0.35, 0.7],
    orbitSteps = 2,
  }) {
    if (!outDir) throw new Error('outDir is required for captureExerciseMultiFrame()');
    mkdirSync(outDir, { recursive: true });
    const seconds = MOTIONS_3D[id]?.seconds || 3.0;
    const isAlreadyOpen = await evalExpr(
      `Boolean(document.querySelector('#viewer[open] canvas.demo3d-canvas'))`,
    );
    if (!isAlreadyOpen) {
      await openExerciseInViewer(id);
    }

    const files = [];
    const sortedFractions = [...fractions].map(Number).sort((a, b) => a - b);
    let lastMs = 0;
    for (let i = 0; i < sortedFractions.length; i++) {
      const frac = sortedFractions[i];
      const targetMs = Math.round(frac * seconds * 1000);
      if (virtualRaf) {
        await evalExpr(`window.__fwStepToMs(${targetMs}, 50)`);
      } else if (targetMs > lastMs) {
        await sleep(Math.min(1500, targetMs - lastMs));
      }
      lastMs = targetMs;
      const outPath = path.join(outDir, `${id}_f${i}.png`);
      const cap = await captureViewerCanvasPng(outPath, { clipToCanvas: true });
      files.push({ kind: 'frame', fraction: frac, outPath: cap.outPath, bytes: cap.bytes });
    }

    if (orbitSteps > 0) {
      await orbitCamera('ArrowLeft', orbitSteps);
      await orbitCamera('ArrowUp', 1);
      const outPath = path.join(outDir, `${id}_oblique.png`);
      const cap = await captureViewerCanvasPng(outPath, { clipToCanvas: true });
      files.push({ kind: 'oblique', orbitSteps, outPath: cap.outPath, bytes: cap.bytes });
    }

    if (!isAlreadyOpen) {
      await closeViewer();
    }
    return files;
  }

  async function verifyAssetLoaded(suffix, minBytes = 1000, waitMs = 5000) {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const matches = [...networkRequests.values()].filter(
        (r) => (r.url.endsWith(suffix) || r.url.includes(suffix)) && r.finished,
      );
      if (matches.length > 0) {
        const direct = matches.find((r) => r.status === 200 && r.encodedDataLength >= minBytes);
        if (direct) {
          return {
            ok: true,
            url: direct.url,
            status: direct.status,
            encodedDataLength: direct.encodedDataLength,
            fromServiceWorker: direct.fromServiceWorker,
            fromDiskCache: direct.fromDiskCache,
          };
        }
        for (const r of matches) {
          if (r.status === 200 && (r.fromServiceWorker || r.fromDiskCache)) {
            let bodyBytes = null;
            if (r.requestId) {
              try {
                const bodyRes = await send('Network.getResponseBody', { requestId: r.requestId });
                bodyBytes = bodyRes?.base64Encoded
                  ? Buffer.from(bodyRes.body || '', 'base64').byteLength
                  : Buffer.byteLength(bodyRes?.body || '', 'utf8');
              } catch {
                // DevTools body buffer unavailable for SW/cached response; fall back to Content-Length
              }
            }
            const verifiedBytes = bodyBytes ?? r.contentLength;
            if (Number.isFinite(verifiedBytes) && verifiedBytes >= minBytes) {
              return {
                ok: true,
                url: r.url,
                status: r.status,
                encodedDataLength: r.encodedDataLength,
                byteLength: verifiedBytes,
                fromServiceWorker: r.fromServiceWorker,
                fromDiskCache: r.fromDiskCache,
              };
            }
          }
        }
        const last = matches[matches.length - 1];
        throw new Error(
          `Asset ${suffix} failed load check: status=${last.status}, bytes=${last.encodedDataLength}, contentLength=${last.contentLength}, fromSW=${last.fromServiceWorker}, fromCache=${last.fromDiskCache}, error=${last.errorText || 'none'}`,
        );
      }
      await sleep(30);
    }
    throw new Error(`Timed out waiting for asset network completion: ${suffix}`);
  }

  return {
    cdpPort,
    userDataDir,
    errors,
    networkRequests,
    send,
    evalExpr,
    waitForCondition,
    goto,
    openLibraryAndListExercises,
    openExerciseInViewer,
    closeViewer,
    verifyActiveWebGLCanvas,
    verifyAssetLoaded,
    orbitCamera,
    captureViewerCanvasPng,
    captureExerciseMultiFrame,
    close,
  };
}

async function verifyHumanRigGlbInPage(session) {
  await session.verifyAssetLoaded('assets/human_rig.glb', 10000);
  const parsed = await session.evalExpr(`(async () => {
    const { GLTFLoader } = await import('./vendor/three/GLTFLoader.js');
    const gltf = await new GLTFLoader().loadAsync('./assets/human_rig.glb');
    let hasSkinnedMesh = false;
    let hasHipsBone = false;
    gltf.scene.traverse((obj) => {
      if (obj.isSkinnedMesh) hasSkinnedMesh = true;
      if (obj.isBone && /^mixamorig:?Hips$/.test(obj.name)) hasHipsBone = true;
    });
    return { ok: hasSkinnedMesh && hasHipsBone, hasSkinnedMesh, hasHipsBone };
  })()`);
  if (!parsed?.ok) {
    throw new Error(`assets/human_rig.glb failed in-page GLTFLoader check: ${JSON.stringify(parsed)}`);
  }
  return parsed;
}

const PROBE_CANVAS_FN = `(selector) => {
  const root = document.querySelector(selector);
  const canvas = root?.querySelector('canvas.demo3d-canvas');
  if (!root || !canvas) return { ok: false, reason: 'missing container or canvas for ' + selector };
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  if (!gl) return { ok: false, reason: 'webgl2/webgl context null for ' + selector };
  const contextLost = gl.isContextLost();
  const glError = gl.getError();
  const resetBtn = [...root.querySelectorAll('.demo3d-controls button')].find(
    (b) => b.textContent.trim() === 'Reset view',
  );
  if (resetBtn) resetBtn.click();
  else root.querySelector('.demo3d-orbit button')?.click();

  const probe = document.createElement('canvas');
  probe.width = 64;
  probe.height = 38;
  const ctx = probe.getContext('2d');
  ctx.drawImage(canvas, 0, 0, 64, 38);
  const data = ctx.getImageData(0, 0, 64, 38).data;
  const r0 = data[0], g0 = data[1], b0 = data[2];
  let diffPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (Math.abs(data[i] - r0) > 4 || Math.abs(data[i + 1] - g0) > 4 || Math.abs(data[i + 2] - b0) > 4) {
      diffPixels += 1;
    }
  }
  const rect = canvas.getBoundingClientRect();
  return {
    ok: !contextLost && glError === 0 && diffPixels > 10 && rect.width > 0 && rect.height > 0,
    contextLost,
    glError,
    diffPixels,
    width: rect.width,
    height: rect.height,
    bytes: Array.from(data),
  };
}`;

export async function runBrowserInteractiveWorkflowAudit({
  baseUrl,
  timeoutMs = 12000,
} = {}) {
  const desktop = await launchChromeCdpSession({
    baseUrl,
    viewport: { width: 1280, height: 900 },
    virtualRaf: true,
    timeoutMs,
  });

  const report = {
    todayStage: null,
    todayStationSwitch: null,
    boxToggle: null,
    boardHoldClick: null,
    playerWorkflow: null,
    contextLostRecovery: null,
    bmOffsetAlternate: null,
    mobileViewport: null,
    errors: [],
  };

  try {
    // 1. #main Today view: open #customize-drawer so #stage-3d & gear controls are visible, then probe WebGL + station change
    await desktop.goto(`${baseUrl}/index.html#today`, '#stage-3d canvas.demo3d-canvas');
    await desktop.evalExpr(`(() => {
      if (document.querySelector('#customize-drawer-body[hidden]')) {
        document.querySelector('[data-action="toggle-customize"]')?.click();
      }
      return true;
    })()`);
    await desktop.waitForCondition(
      `Boolean(!document.querySelector('#customize-drawer-body[hidden]') && document.querySelector('#stage-3d canvas.demo3d-canvas'))`,
      5000,
      20,
    );
    report.todayStage = await desktop.evalExpr(`(${PROBE_CANVAS_FN})('#stage-3d')`);
    if (!report.todayStage.ok) {
      throw new Error(`Today #stage-3d render failed: ${JSON.stringify(report.todayStage)}`);
    }
    await verifyHumanRigGlbInPage(desktop);

    const switched = await desktop.evalExpr(`(() => {
      const nodes = [...document.querySelectorAll('.metro-node[data-station]')];
      const next = nodes.find((n) => !n.classList.contains('active'));
      if (!next) return { ok: false, reason: 'no secondary station node found' };
      const idx = next.dataset.station;
      next.click();
      return { ok: true, idx };
    })()`);
    if (!switched.ok) {
      throw new Error(`Station switch failed: ${JSON.stringify(switched)}`);
    }
    await desktop.waitForCondition(
      `Boolean(document.querySelector('.metro-node.active[data-station="' + ${JSON.stringify(switched.idx)} + '"]') && document.querySelector('#stage-3d canvas.demo3d-canvas'))`,
      5000,
      20,
    );
    report.todayStationSwitch = await desktop.evalExpr(`(${PROBE_CANVAS_FN})('#stage-3d')`);
    if (!report.todayStationSwitch.ok) {
      throw new Error(`Today station switch #stage-3d failed: ${JSON.stringify(report.todayStationSwitch)}`);
    }

    // M3 contract: verify [data-gear="box"] toggle in #customize-drawer
    report.boxToggle = await desktop.evalExpr(`(() => {
      const btn = document.querySelector('[data-gear="box"]');
      if (!btn) return { present: false, ok: false, reason: 'M3 contract: missing [data-gear="box"] in #customize-drawer' };
      const before = btn.getAttribute('aria-pressed');
      btn.click();
      const afterBtn = document.querySelector('[data-gear="box"]');
      const after = afterBtn?.getAttribute('aria-pressed');
      if (afterBtn && after === 'true') afterBtn.click();
      return { present: true, ok: before !== after, before, after };
    })()`);
    if (!report.boxToggle.ok) {
      throw new Error(`Box gear toggle failed: ${JSON.stringify(report.boxToggle)}`);
    }

    // 2. Enable bm1000 + climb/fingers focus -> #stage-board .bm-hold-hit click updating #hold-inspector
    await desktop.evalExpr(`(() => {
      if (document.querySelector('#customize-drawer-body[hidden]')) {
        document.querySelector('[data-action="toggle-customize"]')?.click();
      }
      const bm = document.querySelector('[data-gear="bm1000"]');
      if (bm && bm.getAttribute('aria-pressed') !== 'true') bm.click();
      const climbBtn = document.querySelector('[data-plan="climb"]');
      if (climbBtn) climbBtn.click();
      return true;
    })()`);
    await desktop.evalExpr(`(() => {
      const finFocus = document.querySelector('[data-climb-focus="fingers"]');
      if (finFocus) finFocus.click();
      return true;
    })()`);
    await desktop.waitForCondition(
      `Boolean(document.querySelector('#stage-board .bm-hold-hit[data-hold-key]') && document.querySelector('#hold-inspector'))`,
      5000,
      20,
    );
    report.boardHoldClick = await desktop.evalExpr(`(() => {
      const inspector = document.querySelector('#hold-inspector');
      const before = inspector?.textContent?.trim() || '';
      const beforeTitle = inspector?.querySelector('h4')?.textContent?.trim() || '';
      const hits = [...document.querySelectorAll('#stage-board .bm-hold-hit[data-hold-key]')];
      const target =
        hits.find((h) => {
          const role = h.getAttribute('data-hold-role');
          const label = (h.getAttribute('aria-label') || '').replace(/^Beastmaker\\s+\\d+:\\s*/, '').trim();
          return role !== 'primary' && label && label !== beforeTitle;
        }) ||
        hits.find((h) => h.getAttribute('data-hold-role') !== 'primary') ||
        hits[0];
      if (!target) return { ok: false, reason: 'no .bm-hold-hit found' };
      const key = target.dataset.holdKey || '';
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const afterInspector = document.querySelector('#hold-inspector');
      const after = afterInspector?.textContent?.trim() || '';
      const afterTitle = afterInspector?.querySelector('h4')?.textContent?.trim() || '';
      return {
        ok: hits.length > 0 && before.length > 0 && after.length > 0 && after !== before && afterTitle !== beforeTitle,
        hitCount: hits.length,
        key,
        beforeTitle,
        afterTitle,
        before,
        after,
      };
    })()`);
    if (!report.boardHoldClick.ok) {
      throw new Error(`Board hold click failed: ${JSON.stringify(report.boardHoldClick)}`);
    }

    // 3. [data-action="start"] -> #equip-prompt -> #player-3d & #player-board + timed 10s prep verification
    await desktop.evalExpr(`document.querySelector('[data-action="start"]')?.click()`);
    await desktop.waitForCondition(`Boolean(document.querySelector('#equip-prompt[open] [data-action="confirm-start"]'))`, 5000, 20);
    await desktop.evalExpr(`document.querySelector('#equip-prompt[open] [data-action="confirm-start"]')?.click()`);
    await desktop.waitForCondition(
      `Boolean(document.querySelector('#player[open] #player-3d canvas.demo3d-canvas'))`,
      5000,
      20,
    );

    const pStart = await desktop.evalExpr(`(${PROBE_CANVAS_FN})('#player-3d')`);
    let hasPlayerBoard = await desktop.evalExpr(`Boolean(document.querySelector('#player-board'))`);
    let sawPrepTen = await desktop.evalExpr(`(() => {
      const p = document.querySelector('#player');
      return p?.dataset?.phase === 'prep' && p.querySelector('.timer-digits')?.textContent?.trim() === '10';
    })()`);
    if (await desktop.evalExpr(`document.querySelector('#player')?.dataset?.phase === 'prep'`)) {
      await desktop.evalExpr(`document.querySelector('#player [data-action="skip-prep"]')?.click()`);
    }

    let steps = 0;
    while ((!hasPlayerBoard || !sawPrepTen) && steps < 10) {
      steps += 1;
      await desktop.evalExpr(`document.querySelector('#player [data-action="player-next"]')?.click()`);
      await desktop.waitForCondition(
        `Boolean(document.querySelector('#player[open] #player-3d canvas.demo3d-canvas'))`,
        5000,
        20,
      );
      const st = await desktop.evalExpr(`(() => {
        const p = document.querySelector('#player');
        const phase = p?.dataset?.phase || '';
        const digits = p?.querySelector('.timer-digits')?.textContent?.trim() || null;
        const hasBoard = Boolean(document.querySelector('#player-board'));
        return { phase, digits, hasBoard };
      })()`);
      if (st.phase === 'prep' && st.digits === '10') sawPrepTen = true;
      if (st.phase === 'prep') {
        await desktop.evalExpr(`document.querySelector('#player [data-action="skip-prep"]')?.click()`);
      }
      if (st.hasBoard) hasPlayerBoard = true;
    }
    const pBoardStage = await desktop.evalExpr(`(${PROBE_CANVAS_FN})('#player-3d')`);
    report.playerWorkflow = {
      ok: pStart.ok && hasPlayerBoard && pBoardStage.ok && sawPrepTen,
      startOk: pStart.ok,
      hasPlayerBoard,
      sawPrepTen,
      boardStageOk: pBoardStage.ok,
      stepsToBoard: steps,
    };
    if (!report.playerWorkflow.ok) {
      throw new Error(`Player workflow failed: ${JSON.stringify(report.playerWorkflow)}`);
    }

    // Exit Action Mode cleanly before navigating to #library
    await desktop.evalExpr(`document.querySelector('#player [data-action="player-close"]')?.click()`);
    await desktop.waitForCondition(
      `Boolean(document.querySelector('#player [data-action="player-leave"]'))`,
      3000,
      20,
    );
    await desktop.evalExpr(`document.querySelector('#player [data-action="player-leave"]')?.click()`);
    await desktop.waitForCondition(`!document.querySelector('#player')?.open`, 3000, 20);

    // 4. Live WEBGL_lose_context recovery on #viewer (non-reduced-motion animated SVG + [data-action="motion"])
    await desktop.goto(`${baseUrl}/index.html#library`, '.exercise-card[data-exercise-id="push-up"]');
    await desktop.openExerciseInViewer('push-up');
    const reducedMatches = await desktop.evalExpr(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
    await desktop.evalExpr(`(() => {
      const canvas = document.querySelector('#viewer canvas.demo3d-canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      const ext = gl?.getExtension('WEBGL_lose_context');
      if (!ext) throw new Error('WEBGL_lose_context unavailable');
      ext.loseContext();
      return true;
    })()`);
    await desktop.waitForCondition(
      `Boolean(document.querySelector('#viewer svg[data-exercise-demo="push-up"]') && document.querySelector('#viewer [data-action="motion"]'))`,
      5000,
      20,
    );
    report.contextLostRecovery = await desktop.evalExpr(`(() => {
      const viewer = document.querySelector('#viewer');
      const canvasAfter = Boolean(viewer?.querySelector('canvas.demo3d-canvas'));
      const svg = viewer?.querySelector('svg[data-exercise-demo="push-up"]');
      const still = svg?.querySelector('[data-demo-still]');
      const anim = svg?.querySelector('[data-demo-motion]');
      const motionBtn = viewer?.querySelector('[data-action="motion"]');
      const textInitial = motionBtn?.textContent?.trim() || '';
      motionBtn?.click();
      const pausedAfterClick = typeof svg?.animationsPaused === 'function' ? svg.animationsPaused() : null;
      const textAfterPause = motionBtn?.textContent?.trim() || '';
      motionBtn?.click();
      const pausedAfterResume = typeof svg?.animationsPaused === 'function' ? svg.animationsPaused() : null;
      const textAfterResume = motionBtn?.textContent?.trim() || '';
      const stillDisp = still?.style?.display || '';
      const animDisp = anim?.style?.display || '';
      return {
        ok: !canvasAfter && Boolean(svg) && stillDisp === 'none' && animDisp === 'inline' &&
            Boolean(motionBtn) && textInitial === 'Pause animation' && textAfterPause === 'Play animation' &&
            textAfterResume === 'Pause animation' && pausedAfterClick === true && pausedAfterResume === false,
        reducedMatches: ${JSON.stringify(reducedMatches)},
        canvasAfter,
        stillDisp,
        animDisp,
        textInitial,
        textAfterPause,
        textAfterResume,
        pausedAfterClick,
        pausedAfterResume,
      };
    })()`);
    if (!report.contextLostRecovery.ok) {
      throw new Error(`WEBGL_lose_context recovery failed: ${JSON.stringify(report.contextLostRecovery)}`);
    }
    await desktop.closeViewer();

    // 5. bm-offset-hang post-seconds alternate hold/limb switching (t=1.0s vs t=5.5s pixel diff)
    await desktop.openExerciseInViewer('bm-offset-hang');
    const captureAtMs = async (targetMs) =>
      desktop.evalExpr(`(() => {
        const steppedTo = window.__fwStepToMs(${targetMs}, 50);
        const c = document.querySelector('#viewer canvas.demo3d-canvas');
        if (!c) return { ok: false, reason: 'canvas.demo3d-canvas missing' };
        const p = document.createElement('canvas');
        p.width = 64;
        p.height = 38;
        const ctx = p.getContext('2d');
        ctx.drawImage(c, 0, 0, 64, 38);
        const data = ctx.getImageData(0, 0, 64, 38).data;
        const r0 = data[0];
        const g0 = data[1];
        const b0 = data[2];
        let nonBlack = 0;
        let frameSpread = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 16 || data[i + 1] > 16 || data[i + 2] > 16) nonBlack += 1;
          if (
            Math.abs(data[i] - r0) > 4 ||
            Math.abs(data[i + 1] - g0) > 4 ||
            Math.abs(data[i + 2] - b0) > 4
          ) {
            frameSpread += 1;
          }
        }
        return {
          ok: nonBlack > 100 && frameSpread > 10,
          steppedTo,
          nonBlack,
          frameSpread,
          cornerRgb: [r0, g0, b0],
          bytes: Array.from(data),
        };
      })()`);
    const snap1 = await captureAtMs(1000);
    if (!snap1.ok) {
      throw new Error(
        `bm-offset-hang snap1 blank/invalid at 1000ms: ${JSON.stringify({ ...snap1, bytes: undefined })}`,
      );
    }
    const snap2 = await captureAtMs(5500);
    if (!snap2.ok) {
      throw new Error(
        `bm-offset-hang snap2 blank/invalid at 5500ms: ${JSON.stringify({ ...snap2, bytes: undefined })}`,
      );
    }
    let altDiffPixels = 0;
    for (let i = 0; i < snap1.bytes.length; i += 4) {
      if (
        Math.abs(snap1.bytes[i] - snap2.bytes[i]) > 8 ||
        Math.abs(snap1.bytes[i + 1] - snap2.bytes[i + 1]) > 8 ||
        Math.abs(snap1.bytes[i + 2] - snap2.bytes[i + 2]) > 8
      ) {
        altDiffPixels += 1;
      }
    }
    report.bmOffsetAlternate = {
      ok: snap1.ok && snap2.ok && altDiffPixels > 25,
      altDiffPixels,
      snap1: {
        steppedTo: snap1.steppedTo,
        nonBlack: snap1.nonBlack,
        frameSpread: snap1.frameSpread,
        cornerRgb: snap1.cornerRgb,
      },
      snap2: {
        steppedTo: snap2.steppedTo,
        nonBlack: snap2.nonBlack,
        frameSpread: snap2.frameSpread,
        cornerRgb: snap2.cornerRgb,
      },
    };
    if (!report.bmOffsetAlternate.ok) {
      throw new Error(`bm-offset-hang alternate switch pixel diff too small: ${JSON.stringify(report.bmOffsetAlternate)}`);
    }
    await desktop.closeViewer();

    report.errors.push(...desktop.errors);
  } finally {
    await desktop.close();
  }

  // 6. Mobile viewport (390x844) layout overflow + WebGL check on #stage-3d and #viewer
  const mobile = await launchChromeCdpSession({
    baseUrl,
    viewport: { width: 390, height: 844 },
    virtualRaf: true,
    timeoutMs,
  });
  try {
    await mobile.goto(`${baseUrl}/index.html#today`, '#stage-3d canvas.demo3d-canvas');
    await mobile.evalExpr(`(() => {
      if (document.querySelector('#customize-drawer-body[hidden]')) {
        document.querySelector('[data-action="toggle-customize"]')?.click();
      }
      return true;
    })()`);
    await mobile.waitForCondition(
      `Boolean(!document.querySelector('#customize-drawer-body[hidden]') && document.querySelector('#stage-3d canvas.demo3d-canvas'))`,
      5000,
      20,
    );
    const stageOverflow = await mobile.evalExpr(
      `({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth })`,
    );
    const stageMob = await mobile.evalExpr(`(${PROBE_CANVAS_FN})('#stage-3d')`);

    // Also verify Beastmaker board scaling & 3D animation fit on mobile #today and running #player
    await mobile.evalExpr(`(() => {
      const bm = document.querySelector('[data-gear="bm1000"]');
      if (bm && bm.getAttribute('aria-pressed') !== 'true') bm.click();
      const climbBtn = document.querySelector('[data-plan="climb"]');
      if (climbBtn) climbBtn.click();
      return true;
    })()`);
    await mobile.evalExpr(`(() => {
      const finFocus = document.querySelector('[data-climb-focus="fingers"]');
      if (finFocus) finFocus.click();
      return true;
    })()`);
    await mobile.waitForCondition(
      `Boolean(document.querySelector('#stage-board svg.bm-svg'))`,
      5000,
      20,
    );
    const stageBoardMob = await mobile.evalExpr(`(() => {
      const wrap = document.querySelector('#stage-board');
      const svg = document.querySelector('#stage-board svg.bm-svg');
      const wRect = wrap?.getBoundingClientRect();
      const sRect = svg?.getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        wrapW: wRect ? Math.round(wRect.width) : 0,
        svgW: sRect ? Math.round(sRect.width) : 0,
        ok: Boolean(
          wRect && sRect &&
          sRect.width > 0 &&
          sRect.width <= wRect.width + 1 &&
          wRect.width <= window.innerWidth &&
          document.documentElement.scrollWidth <= window.innerWidth
        ),
      };
    })()`);

    await mobile.evalExpr(`document.querySelector('[data-action="start"]')?.click()`);
    await mobile.waitForCondition(
      `Boolean(document.querySelector('#equip-prompt[open] [data-action="confirm-start"]'))`,
      5000,
      20,
    );
    await mobile.evalExpr(`document.querySelector('#equip-prompt[open] [data-action="confirm-start"]')?.click()`);
    await mobile.waitForCondition(
      `Boolean(document.querySelector('#player[open] #player-3d canvas.demo3d-canvas'))`,
      5000,
      20,
    );
    for (let step = 0; step < 10; step += 1) {
      const found = await mobile.evalExpr(`Boolean(document.querySelector('#player-board svg.bm-svg'))`);
      if (found) break;
      await mobile.evalExpr(`document.querySelector('#player [data-action="player-next"]')?.click()`);
      await mobile.waitForCondition(
        `Boolean(document.querySelector('#player[open] #player-3d canvas.demo3d-canvas'))`,
        5000,
        20,
      );
    }
    const playerBoardMob = await mobile.evalExpr(`(() => {
      const dlg = document.querySelector('#player');
      const wrap = document.querySelector('#player-board');
      const svg = document.querySelector('#player-board svg.bm-svg');
      const canvas = document.querySelector('#player-3d canvas.demo3d-canvas');
      const dRect = dlg?.getBoundingClientRect();
      const wRect = wrap?.getBoundingClientRect();
      const sRect = svg?.getBoundingClientRect();
      const cRect = canvas?.getBoundingClientRect();
      return {
        innerW: window.innerWidth,
        dlgClientW: dlg ? dlg.clientWidth : 0,
        dlgScrollW: dlg ? dlg.scrollWidth : 0,
        dlgW: dRect ? Math.round(dRect.width) : 0,
        wrapW: wRect ? Math.round(wRect.width) : 0,
        svgW: sRect ? Math.round(sRect.width) : 0,
        canvasW: cRect ? Math.round(cRect.width) : 0,
        ok: Boolean(
          dlg && dRect && wRect && sRect && cRect &&
          sRect.width > 0 &&
          sRect.width <= wRect.width + 1 &&
          wRect.width <= dRect.width + 1 &&
          cRect.width <= dRect.width + 1 &&
          dlg.scrollWidth <= dlg.clientWidth + 1 &&
          document.documentElement.scrollWidth <= window.innerWidth
        ),
      };
    })()`);
    await mobile.evalExpr(`document.querySelector('#player [data-action="player-close"]')?.click()`);
    await mobile.waitForCondition(
      `Boolean(document.querySelector('#player [data-action="player-leave"]'))`,
      3000,
      20,
    );
    await mobile.evalExpr(`document.querySelector('#player [data-action="player-leave"]')?.click()`);
    await mobile.waitForCondition(`!document.querySelector('#player')?.open`, 3000, 20);

    await mobile.goto(`${baseUrl}/index.html#library`, '.exercise-card[data-exercise-id="push-up"]');
    await mobile.openExerciseInViewer('push-up');
    const viewerOverflow = await mobile.evalExpr(
      `({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth })`,
    );
    const viewerMob = await mobile.evalExpr(`(${PROBE_CANVAS_FN})('#viewer')`);
    await mobile.closeViewer();

    report.mobileViewport = {
      ok:
        stageOverflow.scrollW <= stageOverflow.innerW &&
        viewerOverflow.scrollW <= viewerOverflow.innerW &&
        stageMob.ok &&
        stageBoardMob.ok &&
        playerBoardMob.ok &&
        viewerMob.ok,
      stageOverflow,
      viewerOverflow,
      stageMobOk: stageMob.ok,
      stageBoardMob,
      playerBoardMob,
      viewerMobOk: viewerMob.ok,
    };
    if (!report.mobileViewport.ok) {
      throw new Error(`Mobile viewport check failed: ${JSON.stringify(report.mobileViewport)}`);
    }
    report.errors.push(...mobile.errors);
  } finally {
    await mobile.close();
  }

  return report;
}

export async function runBrowserWebGLAudit({
  baseUrl,
  ids,
  outDir,
  frames = [0, 0.35, 0.7],
  orbitSteps = 2,
  virtualRaf,
  timeoutMs = 12000,
} = {}) {
  const useVirtualRaf = virtualRaf ?? Boolean(outDir);
  const session = await launchChromeCdpSession({
    baseUrl,
    virtualRaf: useVirtualRaf,
    timeoutMs,
  });

  try {
    const libraryIds = await session.openLibraryAndListExercises();
    const targetIds = Array.isArray(ids) && ids.length > 0 ? ids : libraryIds;
    const failures = [];
    const captures = {};
    let passed = 0;
    let verifiedHumanGlb = false;

    for (const id of targetIds) {
      try {
        await session.openExerciseInViewer(id);
        if (!verifiedHumanGlb && MOTIONS_3D[id] && !MOTIONS_3D[id].fingers) {
          await verifyHumanRigGlbInPage(session);
          verifiedHumanGlb = true;
        }
        const check = await session.verifyActiveWebGLCanvas();
        if (!check.ok) {
          failures.push({ id, reason: check.reason, detail: check });
        } else {
          passed += 1;
          if (outDir) {
            captures[id] = await session.captureExerciseMultiFrame({
              id,
              outDir,
              fractions: frames,
              orbitSteps,
            });
          }
        }
      } catch (err) {
        failures.push({ id, reason: err?.message || String(err) });
      } finally {
        await session.closeViewer().catch(() => {});
      }
    }

    return {
      total: targetIds.length,
      libraryCount: libraryIds.length,
      passed,
      failures,
      errors: [...session.errors],
      captures,
    };
  } finally {
    await session.close();
  }
}

function parseCliArgs(argv) {
  const opts = { outDir: null, ids: null, frames: [0, 0.35, 0.7], orbitSteps: 2 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--out=')) {
      opts.outDir = path.resolve(arg.slice(6));
    } else if (arg.startsWith('--ids=')) {
      opts.ids = arg
        .slice(6)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith('--frames=')) {
      opts.frames = arg
        .slice(9)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter(Number.isFinite);
    } else if (arg.startsWith('--orbit=')) {
      opts.orbitSteps = Math.max(0, Number(arg.slice(8)) || 0);
    }
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseCliArgs(process.argv.slice(2));
  const srv = await startStaticServer();
  try {
    if (srv.sandboxBlocked) {
      console.error('ERROR: loopback TCP blocked in sandbox (run with BypassSandbox: true)');
      process.exitCode = 1;
    } else {
      const chromePath = findChromeExecutable();
      if (!chromePath) {
        console.error('ERROR: Chrome/Chromium executable not found');
        process.exitCode = 1;
      } else {
        const result = await runBrowserWebGLAudit({
          baseUrl: srv.baseUrl,
          ids: opts.ids,
          outDir: opts.outDir,
          frames: opts.frames,
          orbitSteps: opts.orbitSteps,
          virtualRaf: true,
        });
        console.log(JSON.stringify(result, null, 2));
        if (result.failures.length > 0 || result.errors.length > 0) {
          process.exitCode = 1;
        }
      }
    }
  } finally {
    await srv.stop();
  }
}
