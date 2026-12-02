import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  E2E_ROOT,
  PROJECT_ROOT,
  advanceToTimedStation,
  computeWorkDensity,
  createAppHarness,
  createSwVmHarness,
  createWebGLHarness,
  extractStaticImportGraph,
  inspectBoxProps,
  loadManifest,
  loadMotionIds,
  loadPackageJson,
  measure3DKinematics,
  measureAnatomicalRubric,
  measureApparatusClearance,
  parseServeConfig,
  parseSwConfig,
  probeChrome,
  readRepeaterUiState,
  skipPrepIfPresent,
  startStaticServer,
} from './helpers.mjs';
import { launchChromeCdpSession, runBrowserWebGLAudit } from './chrome-cdp.mjs';
import { mountDemo3D } from '../../viewer3d.mjs';

function countTestCases(fileName) {
  const src = readFileSync(path.join(E2E_ROOT, fileName), 'utf8');
  return (src.match(/^\s*(?:it|test)\(/gm) || []).length;
}

describe('E2E Infrastructure Smoke Checks', () => {
  it('enforces zero external npm dependencies in package.json and tests/e2e/', () => {
    const pkg = loadPackageJson();
    assert.equal(pkg.type, 'module');
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);

    const e2eFiles = readdirSync(E2E_ROOT).filter((f) => f.endsWith('.mjs'));
    for (const file of e2eFiles) {
      const src = readFileSync(path.join(E2E_ROOT, file), 'utf8');
      for (const m of src.matchAll(/from\s+["']([^"']+)["']/g)) {
        const spec = m[1];
        assert.ok(
          spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../'),
          `External dependency import '${spec}' forbidden in ${file}`,
        );
      }
    }
  });

  it('verifies all Tier 1–4 files exist and meet required test count thresholds', () => {
    const expected = [
      ['tier1-features.test.mjs', 35],
      ['tier2-boundaries.test.mjs', 35],
      ['tier3-pairwise.test.mjs', 18],
      ['tier4-scenarios.test.mjs', 10],
    ];
    for (const [file, minCount] of expected) {
      const full = path.join(E2E_ROOT, file);
      assert.ok(existsSync(full), `Missing E2E tier file: ${file}`);
      const count = countTestCases(file);
      assert.ok(count >= minCount, `${file} has ${count} tests, expected >= ${minCount}`);
    }
  });

  it('parses motion-ids.txt, manifest, serve.mjs, and sw.js configs cleanly', () => {
    const { ids, entries } = loadMotionIds();
    assert.ok(ids.length >= 60);
    assert.equal(ids.length, entries.length);
    assert.ok(entries.every((e) => /^[a-z0-9-]+$/.test(e.id) && e.description.length > 0));

    const manifest = loadManifest();
    assert.equal(manifest.display, 'standalone');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);

    const serveCfg = parseServeConfig();
    assert.ok(serveCfg.files.has('index.html'));
    assert.ok(serveCfg.mime['.mjs'] === 'text/javascript');

    const swCfg = parseSwConfig();
    assert.ok(swCfg.cacheVersion);
    assert.ok(swCfg.shell.includes('index.html'));
  });

  it('exercises WebGL harness, kinematic evaluator, and SW VM harness without crashing', async () => {
    const { ids } = loadMotionIds();
    const firstId = ids[0];
    const kin = measure3DKinematics(firstId);
    assert.ok(kin && kin.allFinite && kin.distinctPoses > 1);

    const gl = createWebGLHarness({ reduce: true });
    const cleanup = mountDemo3D(gl.container, firstId);
    assert.equal(typeof cleanup, 'function');
    assert.ok(gl.draws.length > 0);
    cleanup();
    gl.cleanup();

    const sw = createSwVmHarness();
    await sw.triggerInstall();
    await sw.triggerActivate();
    const res = await sw.triggerFetch('index.html');
    assert.equal(res.status, 200);

    const density = computeWorkDensity({ exercises: [{ seconds: 60, dose: '3 × 10 (rest 30 s)' }] });
    assert.ok(density.totalSec === 60 && density.ratio >= 0);
  });

  it('boots and cleans up createAppHarness() with #equip-prompt, #coach-settings, locks, and zero leaked timers', async () => {
    const app = await createAppHarness({ hash: '#today', withEquipPrompt: true });
    try {
      assert.ok(app.main.innerHTML.length > 100);
      assert.ok(app.doc.querySelector('#header-coach-status'));
      assert.ok(app.doc.querySelector('#coach-settings'));
      assert.ok(app.doc.querySelector('#equip-prompt'));
      assert.equal(typeof globalThis.navigator?.locks?.request, 'function');
      assert.ok(app.doc.querySelector('[data-action="start"]'));
      app.click('[data-action="start"]');
      assert.equal(app.equipPromptDialog.open, true);
      app.click('#equip-prompt [data-action="confirm-start"]');
      assert.equal(app.playerDialog.open, true);
      const reached = advanceToTimedStation(app);
      assert.equal(reached.reached, true);
      skipPrepIfPresent(app);
      const ui = readRepeaterUiState(app.playerDialog);
      assert.equal(typeof ui.hudText, 'string');
      app.advanceMs(1000);
    } finally {
      app.cleanup();
    }
    assert.equal(app.activeTimers.size, 0);
  });

  it('verifies static import graph resolution, box/apparatus helpers, and WebGL2 CDP probe logic', () => {
    const graph = extractStaticImportGraph('index.html');
    assert.ok(graph.has('coach/deepseek.mjs'), 'extractStaticImportGraph must resolve relative coach/deepseek.mjs');
    assert.ok(graph.has('assets/human_rig.glb'), 'extractStaticImportGraph must include assets/human_rig.glb');

    const stepBox = inspectBoxProps('bulgarian-split-squat');
    assert.ok(stepBox && stepBox.boxes.length >= 1, 'inspectBoxProps must extract box geometry');

    const benchClear = measureApparatusClearance('db-bench-press');
    assert.ok(benchClear && benchClear.padCount >= 1, 'measureApparatusClearance must inspect bench pads');

    const cdpSrc = readFileSync(path.join(E2E_ROOT, 'chrome-cdp.mjs'), 'utf8');
    assert.match(cdpSrc, /getContext\('webgl2'\)\s*\|\|\s*canvas\.getContext\('webgl'\)/);
    assert.doesNotMatch(cdpSrc, /(?<!getContext\('webgl2'\)\s*\|\|\s*)canvas\??\.getContext\('webgl'\)/);
  });

  it('probes static server startup/shutdown and Chrome availability cleanly', async () => {
    const srv = await startStaticServer();
    try {
      assert.ok(srv.port > 0);
      assert.ok(srv.stdout.includes('Fieldwork: http://'));
      if (!srv.sandboxBlocked) {
        const res = await fetch(`${srv.baseUrl}/index.html`);
        assert.equal(res.status, 200);
      }
    } finally {
      await srv.stop();
    }

    const chrome = probeChrome();
    assert.equal(typeof chrome.available, 'boolean');
    assert.equal(typeof chrome.reason, 'string');
    assert.ok(existsSync(path.join(PROJECT_ROOT, 'package.json')));
  });

  it('handles probeChrome() timeout, missing binary, and available output without throwing ENOTEMPTY', () => {
    const missing = probeChrome({ executablePath: '' });
    assert.equal(missing.available, false);
    assert.equal(missing.executablePath, null);
    assert.match(missing.reason, /not found/i);

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'fieldwork-chrome-smoke-test-'));
    try {
      const slowBin = path.join(tmpDir, 'fake-chrome-timeout.sh');
      writeFileSync(
        slowBin,
        `#!/bin/sh
ud=""
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) ud="\${arg#--user-data-dir=}" ;;
  esac
done
if [ -n "$ud" ]; then
  (sleep 0.05; touch "$ud/SingletonLock" 2>/dev/null || true) &
fi
sleep 2
`,
        'utf8',
      );
      chmodSync(slowBin, 0o755);

      const timedOut = probeChrome({ executablePath: slowBin, timeoutMs: 80 });
      assert.equal(timedOut.available, false);
      assert.equal(timedOut.executablePath, slowBin);
      assert.match(timedOut.reason, /ETIMEDOUT|Chrome unavailable/i);

      const okBin = path.join(tmpDir, 'fake-chrome-ok.sh');
      writeFileSync(okBin, '#!/bin/sh\necho "<html><body>ok</body></html>"\n', 'utf8');
      chmodSync(okBin, 0o755);

      const okRes = probeChrome({ executablePath: okBin, timeoutMs: 2000 });
      assert.equal(okRes.available, true);
      assert.equal(okRes.executablePath, okBin);
      assert.equal(okRes.reason, 'ok');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('exposes chrome-cdp helpers and evaluates measureAnatomicalRubric with zero false positives on healthy exercises', () => {
    assert.equal(typeof launchChromeCdpSession, 'function');
    assert.equal(typeof runBrowserWebGLAudit, 'function');

    const healthyIds = [
      'march-reach',
      'bodyweight-squat',
      'strict-pull-up',
      'bench-dragon-flag',
      'skater-step',
      'skater-bound',
      'split-squat',
      'childs-pose',
      'hip-flexor-stretch',
      'dead-bug',
      'tuck-hollow-hold',
      'bulgarian-split-squat',
      'nordic-hamstring',
      'jump-lunge',
      'jump-squat',
      'explosive-pull-up',
    ];
    for (const id of healthyIds) {
      const r = measureAnatomicalRubric(id);
      assert.ok(r && !r.fingers && r.motionAtFinite, `missing rubric for ${id}`);
      assert.ok(r.worstNegSin >= -0.12, `false positive backward knee on ${id}: ${r.worstNegSin}`);
      assert.ok(r.maxLateralSplay <= 10.0, `false positive splay on ${id}: ${r.maxLateralSplay}`);
      assert.ok(r.minShoulderChirality >= 0.3, `false positive chirality on ${id}: ${r.minShoulderChirality}`);
      assert.ok(r.minArmCrossDot >= -20, `false positive crossed arms on ${id}: ${r.minArmCrossDot}`);
      assert.ok(r.minLegCrossDot >= -15, `false positive crossed legs on ${id}: ${r.minLegCrossDot}`);
    }
  });
});
