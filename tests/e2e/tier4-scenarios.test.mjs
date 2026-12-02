import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  buildSession,
  equipment,
  getExerciseById,
  getExerciseCatalog,
} from '../../engine.mjs';
import {
  EXERCISE_PROFILES,
  buildAdaptiveSession,
  computeAnalytics,
  computeReadiness,
  createDefaultProfile,
  exportBackup,
  generateMesocycle,
  importBackup,
  migrateState,
  recordCompletedSession,
} from '../../adaptive.mjs';
import { demoSVG } from '../../demos.mjs';
import { demoMotion3D, mountDemo3D } from '../../viewer3d.mjs';
import {
  E2E_ROOT,
  PROJECT_ROOT,
  assertValidSessionContract,
  computeWorkDensity,
  createAppHarness,
  createSwVmHarness,
  createWebGLHarness,
  loadManifest,
  loadMotionIds,
  loadPackageJson,
  measure3DKinematics,
  parseServeConfig,
  parseSwConfig,
  probeChrome,
  readRepeaterUiState,
  runChromeSmoke,
  skipPrepIfPresent,
  startStaticServer,
} from './helpers.mjs';
import { launchChromeCdpSession, runBrowserInteractiveWorkflowAudit, runBrowserWebGLAudit } from './chrome-cdp.mjs';

describe('Tier 4: Realistic End-to-End Application Workload Scenarios', () => {
  it('Scenario 1 — Climber Beastmaker Repeater Session (7:3 repeaters, bw=64, Action Mode, 3D grip)', async () => {
    const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
    const blocks = buildSession('fingers', 45, ['bm2000', 'pinch'], 'floor', 'classic', 'standard', 'd', '7b+', 64);
    assertValidSessionContract(blocks, 45);
    const main = blocks[1].exercises;
    const holdKeys = new Set(main.map((e) => e.boardHoldKey).filter(Boolean));
    assert.ok(holdKeys.size >= 4, 'repeater workout should rotate >=4 distinct holds');

    const repeaters = main.filter((e) => e.intervals?.mode === 'repeater');
    assert.ok(repeaters.length >= 2);
    for (const r of repeaters) {
      assert.equal(r.intervals.workSec, 7);
      assert.equal(r.intervals.restSec, 3);
      assert.ok(catalogIds.has(r.id));
      const kin = measure3DKinematics(r.id);
      assert.ok(kin && kin.allFinite && kin.minToeY > 8);
    }

    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000', 'pinch'],
          fingerWorkout: 'd',
          climbingGrade: '7b+',
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      let reachedRepeater = false;
      for (let i = 0; i < 12; i++) {
        if (
          app.playerDialog.querySelector('.finger-specs') &&
          /7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(app.playerDialog.textContent)
        ) {
          reachedRepeater = true;
          break;
        }
        app.advanceMs(250_000);
        app.click('[data-action="player-next"]');
      }
      assert.equal(reachedRepeater, true, 'Scenario 1 must reach 7:3 repeater station');
      skipPrepIfPresent(app);
      assert.ok(app.playerDialog.querySelector('#player-board'));

      const audioBefore = app.audioEvents.length;
      const uiAt0 = readRepeaterUiState(app.playerDialog);
      assert.doesNotMatch(uiAt0.statusText, /\b(off|rest|recover)\b/i, `unexpected off/rest at t=0: ${uiAt0.statusText}`);

      app.advanceMs(7200);
      const uiAfterHang = readRepeaterUiState(app.playerDialog);
      assert.notEqual(uiAfterHang.statusText, uiAt0.statusText, 'Scenario 1 must update repeater sub-phase UI at 7.2s');
      assert.match(uiAfterHang.statusText, /\b(off|rest|recover|relax)\b/i, `expected off/rest sub-phase at 7.2s, got: ${uiAfterHang.statusText}`);

      app.advanceMs(3200);
      const uiNextRep = readRepeaterUiState(app.playerDialog);
      assert.notEqual(uiNextRep.statusText, uiAfterHang.statusText, 'Scenario 1 must transition to rep 2 hang at 10.4s');
      assert.match(uiNextRep.statusText, /\b(hang|work|pull|rep\s*2|2\s*\/)\b/i, `expected rep 2 hang at 10.4s, got: ${uiNextRep.statusText}`);
      assert.ok(app.audioEvents.length > audioBefore, 'Scenario 1 repeater transitions must emit Web Audio cues');
    } finally {
      app.cleanup();
    }
  });

  it('Scenario 2 — Climber Full Climbing Strength + Fingerboard Session (safety ordering, conditioning, debrief PR)', async () => {
    const profile = createDefaultProfile({
      plan: 'climb',
      minutes: 45,
      equipment: ['bm1000', 'bar', 'pinch'],
      climbingGrade: '7a',
      bodyweightKg: 78,
    });
    const adapted = buildAdaptiveSession({
      planId: 'climb',
      minutes: 45,
      variantId: 'conditioning',
      effortId: 'hard',
      profile,
      history: [],
      checkIn: { sleep: 5, energy: 4, motivation: 5, soreness: {} },
    });
    assertValidSessionContract(adapted.blocks, 45);
    assert.ok(adapted.blocks[0].seconds >= 300 && adapted.blocks[0].seconds <= 360, 'climb board warm-up must be 300-360s');
    assert.equal(getExerciseById(adapted.blocks[1].exercises[0].id)?.isHang, true, 'finger hang must precede conditioning fatigue');

    const density = computeWorkDensity(adapted.blocks[1]);
    assert.ok(density.ratio >= 0.45);

    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          minutes: 45,
          gear: ['bm1000', 'bar', 'pinch'],
          sessionVariant: 'conditioning',
          effort: 'hard',
          climbingGrade: '7a',
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      const hangCatalogNames = new Set(getExerciseCatalog().filter((ex) => ex.isHang).map((ex) => ex.name));
      let reachedHang = false;
      for (let i = 0; i < 10; i++) {
        const blockLabel = app.playerDialog.querySelector('.player-top .micro')?.textContent || '';
        const title = app.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        if (
          /Block 02/i.test(blockLabel) &&
          app.playerDialog.querySelector('.finger-specs') &&
          app.playerDialog.querySelector('#player-board') &&
          hangCatalogNames.has(title)
        ) {
          reachedHang = true;
          break;
        }
        app.advanceMs(210_000);
        app.click('[data-action="player-next"]');
      }
      assert.equal(reachedHang, true, 'Scenario 2 must reach main-block Beastmaker hang (not warm-up)');
      skipPrepIfPresent(app);
      app.click('[data-log-set="0"]');
      for (let i = 0; i < 100; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.advanceMs(5000);
        app.click('[data-action="player-next"]');
        skipPrepIfPresent(app);
      }
      app.click('[data-action="save-debrief"]');
      for (let k = 0; k < 8; k++) await Promise.resolve();
      const saved = JSON.parse(app.localStorage.getItem('fieldwork.adaptive.v2'));
      assert.equal(saved.sessions.length, 1);
      assert.ok(Object.keys(saved.prs || {}).length >= 1);
    } finally {
      app.cleanup();
    }
  });

  it('Scenario 3 — Runner Demanding Unilateral & Plyo Conditioning with Knee-Soreness Swap & 3D Bounds', () => {
    const profile = createDefaultProfile({ plan: 'run', minutes: 40, equipment: [] });
    const fresh = buildAdaptiveSession({
      planId: 'run',
      minutes: 40,
      variantId: 'conditioning',
      effortId: 'hard',
      profile,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    assertValidSessionContract(fresh.blocks, 40, ['Bodyweight', 'Clear wall']);
    const patterns = new Set(fresh.blocks[1].exercises.map((e) => EXERCISE_PROFILES[e.id]?.pattern));
    assert.ok(patterns.has('hinge') && patterns.has('calf_ankle') && patterns.has('core'));
    const density = computeWorkDensity(fresh.blocks[1]);
    assert.ok(density.ratio >= 0.45);

    for (const ex of fresh.blocks[1].exercises) {
      const kin = measure3DKinematics(ex.id);
      assert.ok(kin && kin.allFinite && kin.minY >= 0 && kin.maxBoneDiff < 0.08, `3D kinematics failed on ${ex.id}`);
    }

    const kneeSore = buildAdaptiveSession({
      planId: 'run',
      minutes: 40,
      variantId: 'conditioning',
      effortId: 'hard',
      profile,
      checkIn: { sleep: 3, energy: 3, motivation: 3, soreness: { knees: 3 } },
    });
    assertValidSessionContract(kneeSore.blocks, 40);
    assert.ok(kneeSore.adaptations.some((a) => a.type === 'joint_swap' || a.type === 'soreness'));
  });

  it('Scenario 4 — Freeletics-Style Calisthenics Sweat Benchmark Circuit (#player + benchmark PR + #progress)', async () => {
    const blocks = buildSession('cali', 35, ['bar', 'band'], 'floor', 'conditioning', 'advanced', 'a', '7a', 75);
    assertValidSessionContract(blocks, 35);
    const main = blocks[1];
    assert.ok(
      ['circuit', 'emom', 'amrap', 'tabata', 'superset'].includes(main.format) ||
        main.exercises.some((e) => ['circuit', 'emom', 'amrap', 'tabata'].includes(e.intervals?.mode)),
      'calisthenics conditioning must expose Freeletics circuit/EMOM/AMRAP format',
    );
    assert.ok(computeWorkDensity(main).ratio >= 0.45);

    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'cali',
          minutes: 35,
          gear: ['bar', 'band'],
          sessionVariant: 'conditioning',
          effort: 'advanced',
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      app.advanceMs(15_000);
      app.click('[data-log-set="0"]');
      for (let i = 0; i < 100; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.advanceMs(15_000);
        app.click('[data-action="player-next"]');
        skipPrepIfPresent(app);
      }
      app.click('[data-action="save-debrief"]');
      for (let k = 0; k < 8; k++) await Promise.resolve();
      app.click('[data-action="player-finish-progress"]');
      assert.equal(app.win.location.hash, '#progress');
      assert.match(app.main.innerHTML, /Progress/i);
    } finally {
      app.cleanup();
    }
  });

  it('Scenario 5 — Multi-Week Adaptive Tendon Guardrail, Auto-Deload & Backup/Restore Lifecycle', () => {
    const now = Date.now();
    let state = migrateState({
      setup: { plan: 'fingers', minutes: 45, gear: ['bm2000', 'bar', 'band'], effort: 'hard', climbingGrade: '7b' },
      sessions: [],
    });
    state.mesocycle = generateMesocycle(state.profile, state.sessions, now);
    assert.equal(state.mesocycle.weeks.length, 5);

    const sampleHang = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7b')[1]
      .exercises.find((e) => getExerciseById(e.id)?.isHang);
    assert.ok(sampleHang, 'must find main-block Beastmaker hang exercise');

    // Log 2 heavy high-RPE finger sessions within 7 days
    const r1 = recordCompletedSession(state, {
      plan: 'fingers',
      date: now - 4 * 86400000,
      seconds: 2400,
      sessionRpe: 9,
      fatigue: 4,
      exercises: [{ id: sampleHang.id, name: sampleHang.name, pattern: EXERCISE_PROFILES[sampleHang.id].pattern, sets: [{ holdSec: 10, loadKg: 15, rpe: 9 }] }],
    });
    const r2 = recordCompletedSession(r1.state, {
      plan: 'fingers',
      date: now - 2 * 86400000,
      seconds: 2400,
      sessionRpe: 9.5,
      fatigue: 5,
      exercises: [{ id: sampleHang.id, name: sampleHang.name, pattern: EXERCISE_PROFILES[sampleHang.id].pattern, sets: [{ holdSec: 10, loadKg: 15, rpe: 9.5 }] }],
    });
    assert.equal(r2.autoDeloadTriggered, true);
    state = r2.state;

    const readiness = computeReadiness({ sleep: 4, energy: 4, motivation: 4, soreness: {} }, state.profile, state.sessions, now);
    assert.equal(readiness.fingerGuardrail.blocked, true);

    const adapted = buildAdaptiveSession({
      planId: 'fingers',
      minutes: 45,
      profile: state.profile,
      history: state.sessions,
      exerciseState: state.exerciseState,
      mesocycle: state.mesocycle,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      now,
    });
    assert.equal(adapted.blocks[1].exercises.some((e) => getExerciseById(e.id)?.isHang), false);

    const backup = exportBackup(state);
    const restored = importBackup(backup);
    assert.equal(restored.ok, true);
    assert.equal(restored.state.sessions.length, 2);
    assert.equal(computeAnalytics(restored.state, now).summary.totalSessions, 2);
  });

  it('Scenario 6 — Headless Blender 3D Pipeline & Live Viewer Playback Across All Active Exercises', async () => {
    const blenderDir = path.join(PROJECT_ROOT, 'tools', 'blender');
    assert.equal(existsSync(blenderDir), true, 'tools/blender/ required');
    assert.ok(readdirSync(blenderDir).some((f) => f.endsWith('.py')), 'Blender Python scripts required');
    assert.equal(existsSync(path.join(PROJECT_ROOT, 'motions3d.mjs')), true, 'motions3d.mjs required');

    const motions = await import(pathToFileURL(path.join(PROJECT_ROOT, 'motions3d.mjs')).href);
    const { ids } = loadMotionIds();

    for (const id of ids) {
      assert.ok(motions.MOTIONS_3D[id], `MOTIONS_3D missing ${id}`);
      const kin = measure3DKinematics(id);
      assert.ok(kin.allFinite && kin.hasVolume && kin.distinctPoses > 1 && kin.minY >= 0);
      if (!kin.motion.fingers) {
        assert.ok(kin.maxBoneDiff < 0.08, `bone drift ${(kin.maxBoneDiff * 100).toFixed(1)}% on ${id}`);
      } else {
        assert.ok(kin.maxBoneDiff < 0.08, `finger drift ${(kin.maxBoneDiff * 100).toFixed(1)}% on ${id}`);
      }
      const gl = createWebGLHarness({ reduce: false });
      const cleanup = mountDemo3D(gl.container, id);
      assert.equal(typeof cleanup, 'function');
      gl.tick(100);
      gl.tick(300);
      assert.ok(gl.draws.length > 0);
      cleanup();

      const svg = demoSVG(id);
      assert.match(svg, /<g data-demo-still="">/);
    }
  });

  it('Scenario 7 — Offline Gym PWA End-to-End Lifecycle (Zero-Dep, HTTP, SW Offline, Manifest & Optional Chrome)', async (t) => {
    const pkg = loadPackageJson();
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);

    const manifest = loadManifest();
    assert.equal(manifest.display, 'standalone');
    const serveCfg = parseServeConfig();
    const swCfg = parseSwConfig();
    assert.ok(serveCfg.files.has('motions3d.mjs'));
    assert.ok(swCfg.shell.includes('motions3d.mjs'));

    let offline = false;
    const sw = createSwVmHarness({
      networkImpl: async (req) => {
        if (offline) throw new TypeError('Offline');
        const rel = new URL(req.url).pathname.slice(1) || 'index.html';
        return { ok: true, status: 200, body: `cached:${rel}` };
      },
    });
    await sw.triggerInstall();
    await sw.triggerActivate();
    offline = true;
    for (const item of swCfg.shell) {
      const resp = await sw.triggerFetch(item === './' ? 'index.html' : item);
      assert.equal(resp.status, 200, `offline cache miss for ${item}`);
      assert.ok(String(resp.body).startsWith('cached:'), `expected cached body for ${item}`);
    }

    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP & headless Chrome blocked in sandbox (EPERM)');
        return;
      }
      const idx = await fetch(`${srv.baseUrl}/index.html`);
      assert.equal(idx.status, 200);
      const postRes = await fetch(`${srv.baseUrl}/index.html`, { method: 'POST' });
      assert.equal(postRes.status, 405);
      const headRes = await fetch(`${srv.baseUrl}/index.html`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      const chromeRes = runChromeSmoke(`${srv.baseUrl}/index.html`);
      if (!chromeRes.skipped) {
        assert.equal(chromeRes.ok, true, `Chrome smoke failed: ${chromeRes.stderr}`);
        assert.match(chromeRes.dom, /cockpit-shell|data-readiness-band/i);
      }
    } finally {
      await srv.stop();
    }
  });

  it('Scenario 8 — Chrome CDP Real-Browser WebGL2 Multi-Angle Audit across Gripped, Bench, Limb & Box Exercises', async (t) => {
    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP & headless Chrome blocked in sandbox (EPERM)');
        return;
      }
      const chrome = probeChrome();
      if (!chrome.available) {
        t.skip(`Chrome unavailable: ${chrome.reason}`);
        return;
      }

      const { ids } = loadMotionIds();
      const repBaseIds = [
        'bm-max-hang',
        'strict-pull-up',
        'pinch-lift',
        'kb-swing',
        'db-bench-press',
        'db-incline-press',
        'decline-bench-crunch',
        'bench-hip-thrust',
        'push-up',
        'scapular-push-up',
        'bulgarian-split-squat',
        'forearm-release',
        '90-to-90',
        'handstand-step',
      ];
      const boxAuditIds = ['box-squat', 'box-dip', 'box-jump', 'box-lateral-step-over'];
      const auditIds = process.env.FIELDWORK_CDP_FULL === '1' ? ids : repBaseIds;
      const captureIds = ['scapular-push-up', 'push-up', 'bm-max-hang', 'db-bench-press', 'bar-dip'];

      const audit = await runBrowserWebGLAudit({
        baseUrl: srv.baseUrl,
        ids: auditIds,
        virtualRaf: true,
      });

      assert.ok(audit.libraryCount >= 120, `expected >= 120 #library cards, got ${audit.libraryCount}`);
      assert.equal(audit.total, auditIds.length);
      assert.equal(audit.failures.length, 0, `WebGL failures: ${JSON.stringify(audit.failures)}`);
      assert.equal(audit.errors.length, 0, `Browser JS/console errors: ${JSON.stringify(audit.errors)}`);
      assert.equal(audit.passed, auditIds.length);

      const capDir = path.join(E2E_ROOT, `.tmp-cdp-captures-${process.pid}`);
      mkdirSync(capDir, { recursive: true });
      try {
        const capAudit = await runBrowserWebGLAudit({
          baseUrl: srv.baseUrl,
          ids: captureIds,
          outDir: capDir,
          frames: [0, 0.35, 0.7],
          orbitSteps: 2,
          virtualRaf: true,
        });
        assert.equal(capAudit.failures.length, 0, `Multi-angle capture failures: ${JSON.stringify(capAudit.failures)}`);
        assert.equal(capAudit.errors.length, 0, `Multi-angle capture errors: ${JSON.stringify(capAudit.errors)}`);
        for (const cid of captureIds) {
          const files = capAudit.captures[cid] || [];
          assert.equal(files.length, 4, `expected 3 frames + 1 oblique PNG for ${cid}`);
          const byteSizes = new Set();
          for (const f of files) {
            assert.ok(f.bytes > 1000, `PNG too small for ${cid}: ${f.outPath}`);
            const buf = readFileSync(f.outPath);
            assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `invalid PNG header on ${f.outPath}`);
            byteSizes.add(buf.byteLength);
          }
          assert.ok(byteSizes.size >= 2, `expected distinct frame/angle PNGs for ${cid}`);
        }
      } finally {
        rmSync(capDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }

      // Verify M3 box exercises render cleanly in real Chrome WebGL2
      const boxAudit = await runBrowserWebGLAudit({
        baseUrl: srv.baseUrl,
        ids: boxAuditIds,
        virtualRaf: true,
      });
      assert.equal(boxAudit.failures.length, 0, `M3 Box WebGL2 failures: ${JSON.stringify(boxAudit.failures)}`);
      assert.equal(boxAudit.errors.length, 0, `M3 Box console errors: ${JSON.stringify(boxAudit.errors)}`);
      assert.equal(boxAudit.passed, boxAuditIds.length);

      // Verify forearm-release mounts active WebGL2 (no SVG fallback) with zero per-frame createBuffer leaks
      const frSession = await launchChromeCdpSession({ baseUrl: srv.baseUrl, virtualRaf: true });
      try {
        await frSession.openLibraryAndListExercises();
        await frSession.evalExpr(`(() => {
          window.__fwCreateBufCalls = 0;
          const orig = WebGL2RenderingContext.prototype.createBuffer;
          WebGL2RenderingContext.prototype.createBuffer = function (...a) {
            window.__fwCreateBufCalls += 1;
            return orig.apply(this, a);
          };
        })()`);
        await frSession.openExerciseInViewer('forearm-release');
        const frCheck = await frSession.verifyActiveWebGLCanvas();
        assert.equal(frCheck.ok, true, `forearm-release WebGL2 check failed: ${JSON.stringify(frCheck)}`);
        const hasGl2 = await frSession.evalExpr(`Boolean(document.querySelector('#viewer canvas.demo3d-canvas')?.getContext('webgl2'))`);
        assert.equal(hasGl2, true, 'forearm-release must render in WebGL2');
        await frSession.evalExpr(`window.__fwStepToMs(500, 50)`);
        const bufsBefore = await frSession.evalExpr(`window.__fwCreateBufCalls`);
        await frSession.evalExpr(`window.__fwStepToMs(2500, 50)`);
        const bufsAfter = await frSession.evalExpr(`window.__fwCreateBufCalls`);
        assert.equal(bufsAfter, bufsBefore, `forearm-release leaked WebGL2 buffers per frame (${bufsBefore} -> ${bufsAfter})`);
        await frSession.closeViewer();
      } finally {
        await frSession.close();
      }
    } finally {
      await srv.stop();
    }
  });

  it('Scenario 9 — Real Browser Chrome CDP Interactive Workflows, 10s Prep, WEBGL_lose_context, Alternate & Mobile 390×844', async (t) => {
    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP & headless Chrome blocked in sandbox (EPERM)');
        return;
      }
      const chrome = probeChrome();
      if (!chrome.available) {
        t.skip(`Chrome unavailable: ${chrome.reason}`);
        return;
      }

      const wf = await runBrowserInteractiveWorkflowAudit({ baseUrl: srv.baseUrl });
      assert.equal(wf.errors.length, 0, `Browser JS/console errors: ${JSON.stringify(wf.errors)}`);
      assert.equal(wf.todayStage.ok, true);
      assert.equal(wf.todayStationSwitch.ok, true);
      assert.equal(wf.boxToggle.present, true, 'Scenario 9 must find [data-gear="box"]');
      assert.equal(wf.boxToggle.ok, true);
      assert.equal(wf.boardHoldClick.ok, true);
      assert.equal(wf.playerWorkflow.ok, true);
      assert.equal(wf.playerWorkflow.sawPrepTen, true);
      assert.equal(wf.contextLostRecovery.ok, true);
      assert.equal(wf.bmOffsetAlternate.ok, true);
      assert.equal(wf.mobileViewport.ok, true);
    } finally {
      await srv.stop();
    }
  });

  it('Scenario 10 — End-to-End 40×50×60 cm Box + AI Coach + Rep/10s-Prep Action Mode -> Debrief -> #progress Journey', async () => {
    const boxEq = equipment.find((e) => e.id === 'box');
    assert.ok(boxEq, 'M3 contract: equipment must include id="box"');

    const boxIds = new Set([
      'box-squat',
      'box-step-up',
      'box-bulgarian-split-squat',
      'box-incline-push-up',
      'box-decline-push-up',
      'box-dip',
      'box-jump',
      'box-depth-drop',
      'box-lateral-step-over',
    ]);
    const boxNames = new Set([...boxIds].map((id) => getExerciseById(id)?.name).filter(Boolean));
    assert.equal(boxNames.size, 9, 'M3 contract: all 9 box exercises must exist in catalog');

    const app = await createAppHarness({ hash: '#today', withEquipPrompt: true });
    try {
      app.click('[data-action="toggle-customize"]');
      const boxPill = app.main.querySelector('[data-gear="box"]');
      assert.ok(boxPill, 'M3 contract: missing [data-gear="box"] in #customize-drawer');
      if (boxPill.getAttribute('aria-pressed') !== 'true') boxPill.click();

      const coachForm = app.main.querySelector('form[data-coach-form="home"]');
      const coachInput = app.main.querySelector('#coach-input');
      assert.ok(coachForm && coachInput, 'missing Home Coach form');
      coachInput.value = 'Build a 30 min workout using my 40x50x60 plyo box';
      coachForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let k = 0; k < 6; k++) await Promise.resolve();

      const todayTitles = [...app.main.querySelectorAll('.metro-node b')].map((el) => el.textContent.trim());
      assert.ok(
        todayTitles.some((t) => boxNames.has(t)),
        `Scenario 10 Coach workout must include at least one box exercise on #today; got ${todayTitles.join(', ')}`,
      );

      app.click('[data-action="start"]');
      assert.equal(app.equipPromptDialog.open, true);
      assert.ok(app.equipPromptDialog.querySelector('[data-prompt-gear="box"]'));
      app.click('[data-action="confirm-start"]', app.equipPromptDialog);
      assert.equal(app.playerDialog.open, true);

      let sawRepStation = false;
      let sawTimedTenPrep = false;
      let sawBoxStation = false;
      let usedPlayerCoach = false;

      for (let i = 0; i < 20; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        const phase = app.playerDialog.dataset.phase;
        const title = app.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        const isBox = boxNames.has(title);
        if (isBox) sawBoxStation = true;

        if (phase === 'reps') {
          sawRepStation = true;
          assert.equal(app.playerDialog.querySelector('.timer-digits'), null);
          const logBtn = app.playerDialog.querySelector('[data-action="log-active-set"]');
          if (logBtn) logBtn.click();
          if (app.playerDialog.dataset.phase === 'rest') {
            app.click('[data-action="rest-skip"]', app.playerDialog);
          }
        } else if (phase === 'prep') {
          if (app.playerDialog.querySelector('.timer-digits')?.textContent?.trim() === '10') {
            sawTimedTenPrep = true;
          }
          app.advanceMs(10_200);
          assert.equal(app.playerDialog.dataset.phase, 'work');
          if (isBox) {
            const logSetBtn = app.playerDialog.querySelector('[data-log-set="0"]');
            assert.ok(logSetBtn, 'timed box station must render [data-log-set="0"]');
            logSetBtn.click();
            if (app.playerDialog.dataset.phase === 'rest') {
              app.click('[data-action="rest-skip"]', app.playerDialog);
            }
          }
        }

        if (!usedPlayerCoach && i >= 1 && title && !isBox) {
          app.click('[data-action="toggle-player-coach"]', app.playerDialog);
          const chip = app.playerDialog.querySelector('[data-player-coach-prompt]');
          if (chip) {
            chip.click();
            for (let k = 0; k < 6; k++) await Promise.resolve();
            usedPlayerCoach = true;
          }
        }

        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (!nextBtn) break;
        nextBtn.click();
      }

      assert.equal(sawRepStation, true, 'Scenario 10 must exercise rep-based zero-countdown station');
      assert.equal(sawTimedTenPrep, true, 'Scenario 10 must exercise 10s timed prep station');
      assert.equal(sawBoxStation, true, 'Scenario 10 must execute at least one box-* exercise in #player');
      assert.equal(usedPlayerCoach, true, 'Scenario 10 must exercise mid-session Player Coach');

      if (!app.playerDialog.querySelector('[data-action="save-debrief"]')) {
        app.click('[data-action="skip-block"]', app.playerDialog);
      }
      assert.ok(app.playerDialog.querySelector('[data-action="save-debrief"]'));
      app.click('[data-action="save-debrief"]', app.playerDialog);
      for (let k = 0; k < 8; k++) await Promise.resolve();
      app.click('[data-action="player-finish-progress"]', app.playerDialog);
      assert.equal(app.win.location.hash, '#progress');
      const saved = JSON.parse(app.localStorage.getItem('fieldwork.adaptive.v2'));
      assert.equal(saved.sessions.length, 1);
      assert.ok(
        saved.sessions[0].exercises.some((ex) => boxIds.has(ex.id)),
        `Scenario 10 saved.sessions[0] must record at least one executed box-* exercise; got ${saved.sessions[0].exercises.map((e) => e.id).join(', ')}`,
      );
    } finally {
      app.cleanup();
    }
  });
});
