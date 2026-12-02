import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  buildSession,
  effortLevels,
  equipment,
  fingerWorkouts,
  getExerciseById,
  getExerciseCatalog,
  getFingerHoldMeta,
  sessionVariants,
} from '../../engine.mjs';
import {
  EXERCISE_PROFILES,
  buildAdaptiveSession,
  computeAnalytics,
  createDefaultProfile,
  getHoldStats,
  migrateState,
} from '../../adaptive.mjs';
import { runCoachTurn } from '../../coach/harness.mjs';
import {
  ensureRequestedEquipmentInSession,
  isExerciseCompatibleWithGear,
  validateAndRepairTailoring,
} from '../../coach/validator.mjs';
import { boardGuideSVG, demoSVG } from '../../demos.mjs';
import { MOTIONS_3D } from '../../motions3d.mjs';
import { demoMotion3D, mountDemo3D } from '../../viewer3d.mjs';
import {
  PROJECT_ROOT,
  assertValidSessionContract,
  createAppHarness,
  createSwVmHarness,
  createWebGLHarness,
  extractStaticImportGraph,
  findBoxSetupForExercise,
  inspectBoardProps,
  inspectBoxProps,
  loadManifest,
  loadMotionIds,
  loadPackageJson,
  measure3DKinematics,
  measureAnatomicalRubric,
  measureApparatusClearance,
  parseServeConfig,
  parseSwConfig,
  readRepeaterUiState,
  skipPrepIfPresent,
  startStaticServer,
} from './helpers.mjs';

describe('Tier 3: Pairwise Cross-Feature Combinations (All 15 Pairs across F1–F6)', () => {
  it('Pair (F1, F2) — every active isHang catalog exercise maps to kg_hang profile, finger stress, holdMeta, and holdStats', () => {
    const { ids } = loadMotionIds();
    const hangCatalog = getExerciseCatalog().filter((e) => e.isHang);
    assert.ok(hangCatalog.length >= 10);

    const reachedHangs = new Map();
    for (const fw of fingerWorkouts) {
      for (const board of ['bm1000', 'bm2000']) {
        for (const grade of ['6a', '7b+', '8c']) {
          const blocks = buildSession('fingers', 45, [board, 'pinch'], 'floor', 'classic', 'standard', fw.id, grade, 72);
          for (const ex of blocks.flatMap((b) => b.exercises)) {
            if (getExerciseById(ex.id)?.isHang) reachedHangs.set(ex.id, ex);
          }
          for (const effort of ['easy', 'standard', 'hard']) {
            const climbBlocks = buildSession('climb', 45, [board], 'floor', 'classic', effort, fw.id, grade, 72);
            for (const ex of climbBlocks.flatMap((b) => b.exercises)) {
              if (getExerciseById(ex.id)?.isHang) reachedHangs.set(ex.id, ex);
            }
          }
        }
      }
    }

    for (const ex of hangCatalog) {
      assert.ok(ids.includes(ex.id));
      const prof = EXERCISE_PROFILES[ex.id];
      assert.equal(prof.unit, 'kg_hang', `${ex.id} must have kg_hang unit`);
      assert.ok(prof.stressZones.includes('fingers'), `${ex.id} must stress fingers`);
      const sample = reachedHangs.get(ex.id);
      assert.ok(sample, `hang ${ex.id} unreachable across fingerWorkouts/grades`);
      assert.ok(sample.boardHoldKey && sample.holdName, `missing hold metadata on ${ex.id}`);
      const stats = getHoldStats({ sessions: [] }, sample.boardHoldKey);
      assert.ok(
        stats.matchingExercises.some((m) => (typeof m === 'string' ? m : m?.id) === ex.id),
        `getHoldStats(${sample.boardHoldKey}) missing ${ex.id}`,
      );
    }
  });

  it('Pair (F1, F3) — all climb/run/cali/hands variants, efforts, and adaptive swaps stay within catalog & EXERCISE_PROFILES', () => {
    const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
    const profile = createDefaultProfile({ plan: 'cali', equipment: ['bar', 'band', 'pinch', 'bm1000'] });

    for (const planId of ['climb', 'run', 'cali', 'hands']) {
      for (const v of sessionVariants) {
        for (const ef of effortLevels) {
          const s = buildSession(planId, 40, ['bar', 'band', 'pinch', 'bm1000'], 'steps', v.id, ef.id, 'a', '7a', 70);
          assertValidSessionContract(s, 40);
          const adapted = buildAdaptiveSession({
            planId,
            minutes: 40,
            variantId: v.id,
            effortId: ef.id,
            profile,
            checkIn: { sleep: 3, energy: 3, motivation: 3, soreness: { knees: 2, shoulders: 2 } },
          });
          for (const ex of adapted.blocks.flatMap((b) => b.exercises)) {
            assert.ok(catalogIds.has(ex.id) && EXERCISE_PROFILES[ex.id], `missing catalog/profile for ${ex.id}`);
          }
        }
      }
    }
  });

  it('Pair (F1, F4) — #library UI exposes catalog exercises, search/filter parity, and opens #viewer demo modal cleanly', async () => {
    const app = await createAppHarness({ hash: '#library' });
    try {
      const cards = app.main.querySelectorAll('.exercise-card[data-exercise-id]');
      assert.ok(cards.length >= 120, `expected >= 120 library cards, got ${cards.length}`);
      const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
      for (const card of cards) {
        assert.ok(catalogIds.has(card.dataset.exerciseId), `unknown card exercise ${card.dataset.exerciseId}`);
      }
      const search = app.main.querySelector('#search');
      assert.ok(search, 'missing #search input in #library');
      search.value = 'push-up';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      const filtered = app.main.querySelectorAll('.exercise-card[data-exercise-id]');
      assert.ok(filtered.length >= 1 && filtered.length < cards.length, 'library search must narrow exercise cards');

      filtered[0].click();
      assert.equal(app.viewerDialog.open, true);
      assert.ok(app.viewerDialog.querySelector('#dialog-title').textContent.length > 0);
    } finally {
      app.cleanup();
    }
  });

  it('Pair (F1, F5) — every motion-ids.txt exercise has both valid 3D motion/MOTIONS_3D and 2D SVG parity', async () => {
    const { ids } = loadMotionIds();
    const motionsMod = await import(pathToFileURL(path.join(PROJECT_ROOT, 'motions3d.mjs')).href).catch(() => null);
    assert.ok(motionsMod && motionsMod.MOTIONS_3D, 'motions3d.mjs must exist for F1/F5 parity');

    for (const id of ids) {
      assert.ok(motionsMod.MOTIONS_3D[id], `MOTIONS_3D missing ${id}`);
      const m = demoMotion3D(id);
      assert.ok(m && typeof m.at === 'function');
      const svg = demoSVG(id);
      assert.match(svg, new RegExp(`data-exercise-demo="${id}"`));
    }
  });

  it('Pair (F1, F6) — runtime catalog/engine modules and assets are served by serve.mjs and precached in sw.js', () => {
    const graph = extractStaticImportGraph('index.html');
    const serveCfg = parseServeConfig();
    const swSet = new Set(parseSwConfig().shell.map((p) => (p === './' ? 'index.html' : p)));

    for (const mod of ['engine.mjs', 'adaptive.mjs', 'app.mjs', 'demos.mjs', 'viewer3d.mjs', 'motions3d.mjs']) {
      assert.ok(graph.has(mod) || mod === 'motions3d.mjs');
      assert.ok(serveCfg.files.has(mod), `serve.mjs missing ${mod}`);
      assert.ok(swSet.has(mod), `sw.js missing ${mod}`);
    }
  });

  it('Pair (F2, F3) — combined climb+board conditioning orders fingers first, and tendon guardrail preserves conditioning', () => {
    const profile = createDefaultProfile({
      plan: 'climb',
      minutes: 45,
      equipment: ['bm2000', 'bar', 'pinch'],
      climbingGrade: '7c',
      bodyweightKg: 75,
    });
    const fresh = buildAdaptiveSession({
      planId: 'climb',
      minutes: 45,
      variantId: 'conditioning',
      effortId: 'hard',
      profile,
      history: [],
      checkIn: { sleep: 5, energy: 5, motivation: 5, soreness: {} },
    });
    const mainFresh = fresh.blocks[1].exercises;
    assert.equal(getExerciseById(mainFresh[0].id)?.isHang, true, 'first climb main exercise must be a fingerboard hang');
    assert.ok(mainFresh.length >= 4);

    const guarded = buildAdaptiveSession({
      planId: 'climb',
      minutes: 45,
      variantId: 'conditioning',
      effortId: 'hard',
      profile,
      history: [{ plan: 'fingers', date: Date.now() - 6 * 3600 * 1000, seconds: 2400 }],
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    const mainGuarded = guarded.blocks[1].exercises;
    assert.equal(mainGuarded.some((e) => getExerciseById(e.id)?.isHang), false);
    assert.ok(mainGuarded.length >= 3, 'conditioning block must stay intact after tendon swap');
  });

  it('Pair (F2, F4) — Grippy 7:3 repeater session renders board guide + finger specs and executes 7:3 intervals in #player', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000', 'pinch'],
          fingerWorkout: 'd',
          climbingGrade: '7b',
        },
      },
    });
    try {
      app.click('[data-action="toggle-customize"]');
      assert.ok(app.main.querySelector('#stage-board'));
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
      assert.equal(reachedRepeater, true, 'must reach 7:3 repeater station with .finger-specs');
      skipPrepIfPresent(app);
      assert.ok(app.playerDialog.querySelector('#player-board'), '#player must show Beastmaker board SVG');
      assert.ok(app.playerDialog.querySelector('.finger-specs'), '#player must show fingerSpecsMarkup');

      const audioBefore = app.audioEvents.length;
      const uiAt0 = readRepeaterUiState(app.playerDialog);
      assert.doesNotMatch(uiAt0.statusText, /\b(off|rest|recover)\b/i, `unexpected off/rest at t=0: ${uiAt0.statusText}`);

      app.advanceMs(7200);
      const uiAfterHang = readRepeaterUiState(app.playerDialog);
      assert.notEqual(uiAfterHang.statusText, uiAt0.statusText, '#player must update repeater sub-phase UI on 7s->3s');
      assert.match(uiAfterHang.statusText, /\b(off|rest|recover|relax)\b/i, `expected off/rest sub-phase at 7.2s, got: ${uiAfterHang.statusText}`);

      app.advanceMs(3200);
      const uiNextRep = readRepeaterUiState(app.playerDialog);
      assert.notEqual(uiNextRep.statusText, uiAfterHang.statusText, '#player must update repeater sub-phase UI on 3s->rep 2');
      assert.match(uiNextRep.statusText, /\b(hang|work|pull|rep\s*2|2\s*\/)\b/i, `expected rep 2 hang sub-phase at 10.4s, got: ${uiNextRep.statusText}`);
      assert.ok(app.audioEvents.length > audioBefore, '7:3 repeater transitions must emit Web Audio cues');
    } finally {
      app.cleanup();
    }
  });

  it('Pair (F2, F5) — every active Beastmaker hang highlights distinct holds in boardGuideSVG and renders 3D board off-floor', () => {
    const { ids } = loadMotionIds();
    const warmupHangIds = new Set(
      buildSession('fingers', 45, ['bm2000'])[0]
        .exercises.filter((e) => getExerciseById(e.id)?.isHang)
        .map((e) => e.id),
    );
    const assistedHangs = new Set(['bm-ramp-hang', 'board-hang', ...warmupHangIds]);
    const bmIds = ids.filter((id) => id.startsWith('bm-') && !assistedHangs.has(id));
    for (const id of bmIds) {
      const guide = boardGuideSVG('2000', id);
      assert.match(guide, /data-hold-role="primary"/, `missing primary highlight for ${id}`);
      const kin = measure3DKinematics(id);
      assert.ok(kin.minToeY > 8, `${id} should hang off-floor`);
      const gl = createWebGLHarness({ reduce: true });
      const cleanup = mountDemo3D(gl.container, id);
      assert.ok(
        gl.draws.some(
          (d) =>
            d.mesh === 'box' &&
            d.center[1] > 100 &&
            d.radii[0] >= 35 &&
            d.radii[0] <= 65 &&
            d.radii[1] >= 6 &&
            d.radii[1] <= 18,
        ),
        `missing 3D Beastmaker board geometry on ${id}`,
      );
      cleanup();
    }
  });

  it('Pair (F2, F5).2 — Beastmaker hold-zone metadata matches 3D hold/wrist heights, and all alternate tracks pass the anatomical rubric', () => {
    const { ids } = loadMotionIds();
    const hangIds = ids.filter((id) => getExerciseById(id)?.isHang);
    assert.equal(hangIds.length, 16);

    const failures = [];
    for (const id of hangIds) {
      const meta = getFingerHoldMeta(id, 'Beastmaker 2000', '7b', 70);
      assert.ok(meta, `getFingerHoldMeta missing ${id}`);
      const props = inspectBoardProps(id);
      const r = measureAnatomicalRubric(id);
      const holdYs = props.holds.map((h) => h.center[1]);
      const holdXs = props.holds.map((h) => h.center[0]);

      if (meta.boardHoldKey.includes('sloper')) {
        if (Math.max(...holdYs) < 150 || r.maxWristY < 150) {
          failures.push(`${id}: sloper holdKey ${meta.boardHoldKey} must use top sloper zone (holdYs=${holdYs}, wristY=${r.maxWristY.toFixed(1)})`);
        }
      } else if (id === 'bm-min-edge' || id === 'bm-shallow-pocket') {
        if (Math.min(...holdYs) > 138 || r.minWristY > 138) {
          failures.push(`${id}: low-edge holdKey ${meta.boardHoldKey} must use lower rail holds (holdYs=${holdYs}, wristY=${r.minWristY.toFixed(1)})`);
        }
      } else if (id === 'bm-center-edge' || id === 'bm-one-arm-hang') {
        if (holdXs.some((x) => Math.abs(x) > 5)) {
          failures.push(`${id}: center holdKey ${meta.boardHoldKey} must highlight center hold (holdXs=${holdXs})`);
        }
      }
      if (r.minPelvisZ <= 14.2 || r.maxCfZ > -0.5) {
        failures.push(`${id}: Beastmaker front-side orientation missing (minPelvisZ=${r.minPelvisZ.toFixed(1)}, maxCfZ=${r.maxCfZ.toFixed(2)})`);
      }
    }

    for (const id of ids) {
      const r = measureAnatomicalRubric(id);
      if (!r || r.fingers || !r.hasAlternate) continue;
      for (let ti = 0; ti < r.tracks.length; ti++) {
        const tr = r.tracks[ti];
        if (!tr.motionAtFinite) failures.push(`${id} track=${ti}: non-finite motion.at()`);
        if (tr.worstNegSin < -0.12) {
          failures.push(`${id} track=${ti}: backward knee bend (worstNegSin=${tr.worstNegSin.toFixed(3)}, deg=${tr.worstHyperextDeg.toFixed(1)}°)`);
        }
        if (tr.maxLateralSplay > 10.0) {
          failures.push(`${id} track=${ti}: lateral knee splay ${tr.maxLateralSplay.toFixed(2)}u > 10.0u`);
        }
        if (tr.minShoulderChirality < 0.3) {
          failures.push(`${id} track=${ti}: shoulder chirality ${tr.minShoulderChirality.toFixed(2)} < 0.3`);
        }
      }
    }

    assert.equal(failures.length, 0, `Pair (F2, F5).2 violations:\n  ${failures.join('\n  ')}`);
  });

  it('Pair (F2, F6) — Beastmaker SVGs and license asset are served by serve.mjs and precached in sw.js', async (t) => {
    const bmAssets = ['art/beastmaker-1000.svg', 'art/beastmaker-2000.svg', 'art/fingers.svg', 'art/board-art-license.txt'];
    const swSet = new Set(parseSwConfig().shell);
    for (const asset of bmAssets) assert.ok(swSet.has(asset), `sw.js missing ${asset}`);

    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP blocked in sandbox (EPERM)');
        return;
      }
      for (const asset of bmAssets) {
        const res = await fetch(`${srv.baseUrl}/${asset}`);
        assert.equal(res.status, 200);
      }
    } finally {
      await srv.stop();
    }
  });

  it('Pair (F3, F4) — Freeletics conditioning workout runs through #player stations and records benchmark/PR analytics', async () => {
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
      app.advanceMs(5000);
      app.click('[data-log-set="0"]');
      for (let i = 0; i < 100; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.advanceMs(15_000);
        app.click('[data-action="player-next"]');
        skipPrepIfPresent(app);
      }
      app.click('[data-action="save-debrief"]');
      for (let k = 0; k < 8; k++) await Promise.resolve();
      const saved = JSON.parse(app.localStorage.getItem('fieldwork.adaptive.v2'));
      const analytics = computeAnalytics(saved);
      assert.equal(analytics.summary.totalSessions, 1);
      assert.ok(Object.keys(saved.prs || {}).length >= 1 || Object.keys(saved.exerciseState || {}).length >= 1);
    } finally {
      app.cleanup();
    }
  });

  it('Pair (F3, F5) — demanding S&C and running exercises pass 3D kinematic coherence and mount in #stage-3d', () => {
    const blocks = [
      ...buildSession('run', 40, [], 'floor', 'conditioning', 'hard')[1].exercises,
      ...buildSession('cali', 35, ['bar', 'band'], 'floor', 'conditioning', 'advanced')[1].exercises,
    ];
    for (const ex of blocks) {
      const kin = measure3DKinematics(ex.id);
      assert.ok(kin && kin.allFinite && kin.hasVolume && kin.minY >= 0, `bad 3D pose on ${ex.id}`);
      if (!kin.motion.fingers) {
        assert.ok(kin.maxBoneDiff < 0.08, `bone drift ${(kin.maxBoneDiff * 100).toFixed(1)}% on ${ex.id}`);
      } else {
        assert.ok(kin.maxBoneDiff < 0.08, `finger drift ${(kin.maxBoneDiff * 100).toFixed(1)}% on ${ex.id}`);
      }
    }
  });

  it('Pair (F3, F6) — plan artwork and conditioning engine modules serve offline via sw.js cache-first', async () => {
    let offline = false;
    const sw = createSwVmHarness({
      networkImpl: async (req) => {
        if (offline) throw new TypeError('Offline');
        const rel = new URL(req.url).pathname.slice(1) || 'index.html';
        return { ok: true, status: 200, body: `cached:${rel}` };
      },
    });
    await sw.triggerInstall();
    offline = true;
    for (const asset of ['art/climb.svg', 'art/run.svg', 'art/cali.svg', 'art/hands.svg', 'engine.mjs', 'adaptive.mjs']) {
      const resp = await sw.triggerFetch(asset);
      assert.equal(resp.status, 200, `offline fetch failed for ${asset}`);
      assert.equal(resp.body, `cached:${asset}`);
    }
  });

  it('Pair (F4, F5) — #player mounts #player-3d canvas, cleans up on station advance, and restores SVG on context loss', async () => {
    const app = await createAppHarness({ hash: '#today' });
    try {
      app.click('[data-action="start"]');
      const stage1 = app.playerDialog.querySelector('#player-3d');
      assert.ok(stage1 && stage1.querySelector('svg'));
      skipPrepIfPresent(app);
      app.click('[data-action="player-next"]');
      const stage2 = app.playerDialog.querySelector('#player-3d');
      assert.ok(stage2 && stage2.querySelector('svg'));
    } finally {
      app.cleanup();
    }

    const sampleId = loadMotionIds().ids[0];
    const gl = createWebGLHarness();
    mountDemo3D(gl.container, sampleId);
    gl.event(gl.container.childNodes[0].childNodes[0], 'webglcontextlost');
    assert.deepEqual(gl.container.childNodes, [gl.svg]);
  });

  it('Pair (F4, F6) — app.mjs registers ./sw.js when supported and persists offline session logs across reload', async () => {
    const app1 = await createAppHarness({ hash: '#today', withServiceWorker: true });
    let persistedSnapshot;
    try {
      assert.ok(app1.swRegistrations.includes('./sw.js'));
      app1.click('[data-action="start"]');
      skipPrepIfPresent(app1);
      app1.advanceMs(3000);
      app1.click('[data-log-set="0"]');
      for (let i = 0; i < 100; i++) {
        if (app1.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app1.click('[data-action="player-next"]');
        skipPrepIfPresent(app1);
      }
      app1.click('[data-action="save-debrief"]');
      for (let k = 0; k < 8; k++) await Promise.resolve();
      persistedSnapshot = Object.fromEntries(app1.store.entries());
    } finally {
      app1.cleanup();
    }

    const app2 = await createAppHarness({ hash: '#progress', storage: persistedSnapshot });
    try {
      const saved = JSON.parse(app2.localStorage.getItem('fieldwork.adaptive.v2'));
      assert.equal(saved.sessions.length, 1, 'persisted adaptive state must retain 1 session');

      const completedMetric = app2.main
        .querySelectorAll('.metric')
        .find((m) => /Workouts\s*\(|Completed sessions/i.test(m.textContent));
      assert.ok(completedMetric, '#progress must render Workouts metric card');
      assert.equal(completedMetric.querySelector('strong')?.textContent?.trim(), '1');
      assert.equal(app2.main.querySelectorAll('.recent').length, 1, '#progress must render 1 session history entry');
      const historyHead = app2.main
        .querySelectorAll('.panel-head')
        .find((h) => /Session history/i.test(h.textContent));
      assert.match(historyHead?.querySelector('.micro')?.textContent?.trim() || '', /^1\s+(shown|logged)$/i);
      assert.doesNotMatch(app2.main.textContent, /No completed sessions yet/i);
    } finally {
      app2.cleanup();
    }
  });

  it('Pair (F5, F6) — motions3d.mjs is served & precached while dev-only tools/blender/* is excluded and 404s', async (t) => {
    const serveCfg = parseServeConfig();
    const swCfg = parseSwConfig();
    assert.ok(serveCfg.files.has('motions3d.mjs'));
    assert.ok(swCfg.shell.includes('motions3d.mjs'));
    assert.equal([...serveCfg.files].some((f) => f.includes('blender')), false);
    assert.equal(swCfg.shell.some((f) => f.includes('blender')), false);

    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP blocked in sandbox (EPERM)');
        return;
      }
      const resOk = await fetch(`${srv.baseUrl}/motions3d.mjs`);
      assert.equal(resOk.status, 200);
      assert.ok(resOk.headers.get('content-type')?.includes('text/javascript'));
      const res404 = await fetch(`${srv.baseUrl}/tools/blender/rig_builder.py`);
      assert.equal(res404.status, 404);
    } finally {
      await srv.stop();
    }
  });

  // ==========================================================================
  // M1–M3 Pairwise Combinations (6 new suites, total >= 18)
  // ==========================================================================

  it('Pair (Box, Engine/Coach) — box gear gates buildSession, adaptive, and Coach ensureRequestedEquipmentInSession', async () => {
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

    const noBoxProfile = createDefaultProfile({ plan: 'cali', equipment: ['bar', 'bench'] });
    const noBoxAdaptive = buildAdaptiveSession({
      planId: 'cali',
      minutes: 40,
      profile: noBoxProfile,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    for (const ex of noBoxAdaptive.blocks.flatMap((b) => b.exercises)) {
      assert.equal(boxIds.has(ex.id), false, `box exercise ${ex.id} emitted when box disabled`);
    }
    for (const bwId of ['bulgarian-split-squat', 'copenhagen-plank', 'high-step-up']) {
      assert.equal(isExerciseCompatibleWithGear(getExerciseById(bwId), new Set()), true);
    }

    const withBoxProfile = createDefaultProfile({ plan: 'cali', equipment: ['box'] });
    const boxBlocks = buildSession('cali', 40, ['box'], 'floor', 'classic', 'standard');
    assertValidSessionContract(boxBlocks, 40);
    assert.ok(
      boxBlocks[1].exercises.some((e) => boxIds.has(e.id)),
      'buildSession(cali, box) must emit box exercise(s)',
    );

    const coachTurn = await runCoachTurn({
      userMessage: 'Use my 40x50x60 plyo box for a 30 min workout',
      surface: 'home',
      runtimeCtx: {
        state: migrateState({ profile: withBoxProfile }),
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: 'cali', minutes: 30, variantId: 'classic', effortId: 'standard' },
        gearMode: 'bodyweight',
        equipmentIds: [],
      },
    });
    assert.ok(coachTurn.equipmentIds?.includes('box'), 'Coach must enable box equipmentId from prompt');
    const allCoachIds = coachTurn.session?.blocks?.flatMap((b) => b.exercises.map((e) => e.id)) || [];
    assert.ok(
      allCoachIds.some((id) => boxIds.has(id)),
      `Coach session must include box exercise when requested (got ${allCoachIds.join(', ')})`,
    );
    const repaired = validateAndRepairTailoring({
      proposedConfig: { planId: 'run', minutes: 30, gearMode: 'equipment', equipmentIds: ['box'] },
      state: migrateState({ profile: withBoxProfile }),
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    const ensured = ensureRequestedEquipmentInSession({
      session: repaired.session,
      mustIncludeGear: ['box'],
      activeGearSet: new Set(['box']),
    });
    assert.ok(
      ensured.session.blocks[1].exercises.some((e) => boxIds.has(e.id)),
      'ensureRequestedEquipmentInSession must include box drill when mustIncludeGear=["box"]',
    );
  });

  it('Pair (Box, UI Toggles) — #customize-drawer, #equip-prompt, and #program-profile-form persist box gear', async () => {
    const boxEq = equipment.find((e) => e.id === 'box');
    assert.ok(boxEq, 'M3 contract: equipment must include id="box"');

    const app = await createAppHarness({ hash: '#today', withEquipPrompt: true });
    try {
      app.click('[data-action="toggle-customize"]');
      const drawerBtn = app.main.querySelector('[data-gear="box"]');
      assert.ok(drawerBtn, 'missing [data-gear="box"] in #customize-drawer');
      drawerBtn.click();
      const setupAfter = JSON.parse(app.localStorage.getItem('fieldwork.setup'));
      assert.ok(setupAfter.gear.includes('box'), 'fieldwork.setup must persist box');

      app.click('[data-action="start"]');
      assert.equal(app.equipPromptDialog.open, true);
      const promptBtn = app.equipPromptDialog.querySelector('[data-prompt-gear="box"]');
      assert.ok(promptBtn, 'missing [data-prompt-gear="box"] in #equip-prompt');
      promptBtn.click();
      app.click('[data-action="confirm-start"]', app.equipPromptDialog);
      assert.equal(app.playerDialog.open, true);
      app.click('[data-action="player-close"]', app.playerDialog);
      app.click('[data-action="player-leave"]', app.playerDialog);

      app.win.location.hash = '#program';
      const boxCheckbox = app.main.querySelector('#program-profile-form input[name="equipment"][value="box"]');
      assert.ok(boxCheckbox, 'missing box checkbox in #program-profile-form');
      boxCheckbox.checked = true;
      app.main.querySelector('#program-profile-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      const adaptiveAfter = JSON.parse(app.localStorage.getItem('fieldwork.adaptive.v2'));
      assert.equal(adaptiveAfter.profile.calibrated, true, 'profile save must calibrate profile');
      assert.ok(adaptiveAfter.profile.equipment.includes('box'), 'profile save must persist box in equipment');
    } finally {
      app.cleanup();
    }
  });

  it('Pair (10s Prep, Timed vs Rep Box Drills) — box-lateral-step-over uses 10s prep while box-jump stays rep-based', async () => {
    const timedEx = getExerciseById('box-lateral-step-over');
    const repEx = getExerciseById('box-jump');
    assert.ok(timedEx && repEx, 'M3 contract: catalog must include box-lateral-step-over and box-jump');

    const verifyTimedBox = (playerApp) => {
      assert.equal(playerApp.playerDialog.dataset.phase, 'prep');
      assert.equal(playerApp.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
      assert.equal(playerApp.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep');
      playerApp.advanceMs(9500);
      assert.equal(playerApp.playerDialog.dataset.phase, 'prep');
      assert.equal(playerApp.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '1');
      const beforeGo = playerApp.audioEvents.length;
      playerApp.advanceMs(800);
      assert.equal(playerApp.playerDialog.dataset.phase, 'work');
      assert.ok(playerApp.audioEvents.slice(beforeGo).some((e) => e.freq === 880), 'expected 880Hz chime on prep->work');
    };
    const verifyRepBox = (playerApp) => {
      assert.equal(playerApp.playerDialog.dataset.phase, 'reps');
      assert.ok(playerApp.playerDialog.querySelector('.rep-target-panel'));
      assert.equal(playerApp.playerDialog.querySelector('.timer-digits'), null);
    };

    let testedTimed = false;
    let testedRep = false;
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'run',
          minutes: 45,
          gear: ['box'],
          sessionVariant: 'conditioning',
          effort: 'hard',
          includedBlocks: [false, true, true],
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      for (let i = 0; i < 16; i++) {
        const title = app.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        if (title === timedEx.name && !testedTimed) {
          verifyTimedBox(app);
          testedTimed = true;
        }
        if (title === repEx.name && !testedRep) {
          verifyRepBox(app);
          testedRep = true;
        }
        if (testedTimed && testedRep) break;
        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (!nextBtn) break;
        nextBtn.click();
      }
      assert.ok(testedTimed || testedRep, 'run+box conditioning must include timed or rep box drill');
    } finally {
      app.cleanup();
    }

    if (!testedTimed) {
      const cfg = findBoxSetupForExercise('box-lateral-step-over');
      assert.ok(cfg, 'M3 contract: box-lateral-step-over must be reachable via buildSession with box gear');
      const timedApp = await createAppHarness({
        hash: '#today',
        storage: {
          'fieldwork.setup': {
            ...cfg,
            gear: ['box'],
            includedBlocks: [cfg.bIdx === 0, cfg.bIdx === 1, cfg.bIdx === 2],
          },
        },
      });
      try {
        timedApp.click('[data-action="start"]');
        for (let i = 0; i < 16; i++) {
          const title = timedApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
          if (title === timedEx.name) {
            verifyTimedBox(timedApp);
            testedTimed = true;
            break;
          }
          const nextBtn = timedApp.playerDialog.querySelector('[data-action="player-next"]');
          if (!nextBtn) break;
          nextBtn.click();
        }
      } finally {
        timedApp.cleanup();
      }
    }

    if (!testedRep) {
      const cfg = findBoxSetupForExercise('box-jump');
      assert.ok(cfg, 'M3 contract: box-jump must be reachable via buildSession with box gear');
      const repApp = await createAppHarness({
        hash: '#today',
        storage: {
          'fieldwork.setup': {
            ...cfg,
            gear: ['box'],
            includedBlocks: [cfg.bIdx === 0, cfg.bIdx === 1, cfg.bIdx === 2],
          },
        },
      });
      try {
        repApp.click('[data-action="start"]');
        for (let i = 0; i < 16; i++) {
          const title = repApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
          if (title === repEx.name) {
            verifyRepBox(repApp);
            testedRep = true;
            break;
          }
          const nextBtn = repApp.playerDialog.querySelector('[data-action="player-next"]');
          if (!nextBtn) break;
          nextBtn.click();
        }
      } finally {
        repApp.cleanup();
      }
    }

    assert.equal(
      testedTimed && testedRep,
      true,
      'must verify both timed box-lateral-step-over (10s prep + 880Hz) and rep-based box-jump (reps) in #player',
    );
  });

  it('Pair (10s Prep, Station Entry Paths) — Space skip, button skip, advance, skip-block, reset & swap preserve 10s prep contract', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          fingerWorkout: 'd',
          includedBlocks: [false, true, true],
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
      app.dispatchKey(app.win, 'keydown', { code: 'Space', key: ' ' });
      assert.equal(app.playerDialog.dataset.phase, 'work');

      app.click('[data-action="player-next"]', app.playerDialog);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
      app.click('[data-action="skip-prep"]', app.playerDialog);
      assert.equal(app.playerDialog.dataset.phase, 'work');

      const resetBtn = app.playerDialog.querySelector('[data-action="interval-reset"]');
      assert.ok(resetBtn, 'timed interval station must expose [data-action="interval-reset"]');
      resetBtn.click();
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');

      const swapBtn = app.playerDialog.querySelector('[data-action="player-swap"]');
      assert.ok(swapBtn, 'timed station must expose [data-action="player-swap"]');
      swapBtn.click();
      const timedSwap = app.viewerDialog.querySelectorAll('[data-apply-swap]').find((b) => {
        const tid = b.dataset.applySwap.split(':')[1];
        return tid !== '__reset__' && EXERCISE_PROFILES[tid]?.unit !== 'reps';
      });
      assert.ok(timedSwap, 'swap modal must offer a timed alternative');
      timedSwap.click();
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');

      const skipBlockBtn = app.playerDialog.querySelector('[data-action="skip-block"]');
      assert.ok(skipBlockBtn, 'Block 02 station must expose [data-action="skip-block"]');
      skipBlockBtn.click();
      assert.equal(app.playerDialog.dataset.phase, 'prep', 'skip-block into timed Block 03 cool-down must enter 10s prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
    } finally {
      app.cleanup();
    }
  });

  it('Pair (Box Exercises, 2D SVG & 3D 40/50/60 cm Heights) — all 9 box drills pass kinematics, rubric, and box prop orientation', () => {
    const specs = [
      ['box-squat', 40],
      ['box-step-up', 50],
      ['box-bulgarian-split-squat', 40],
      ['box-incline-push-up', 60],
      ['box-decline-push-up', 40],
      ['box-dip', 50],
      ['box-jump', 60],
      ['box-depth-drop', 50],
      ['box-lateral-step-over', 40],
    ];
    const footOnBoxIds = new Set([
      'box-step-up',
      'box-bulgarian-split-squat',
      'box-decline-push-up',
      'box-jump',
      'box-depth-drop',
      'box-lateral-step-over',
    ]);
    const handOnBoxIds = new Set(['box-incline-push-up', 'box-dip']);
    for (const [id, heightCm] of specs) {
      assert.ok(MOTIONS_3D[id], `M3 contract: MOTIONS_3D missing ${id}`);
      const svg = demoSVG(id);
      assert.match(svg, new RegExp(`data-exercise-demo="${id}"`));
      const kin = measure3DKinematics(id);
      assert.ok(kin && kin.allFinite && kin.minY >= 0 && kin.maxBoneDiff < 0.08, `3D kinematics failed on ${id}`);
      const rub = measureAnatomicalRubric(id);
      assert.ok(rub && rub.worstNegSin >= -0.12 && rub.minShoulderChirality >= 0.3, `rubric failed on ${id}`);
      const boxInfo = inspectBoxProps(id);
      assert.ok(boxInfo && boxInfo.primaryBox, `3D box prop missing on ${id}`);
      assert.ok(Math.abs(boxInfo.primaryBox.yMin - 0) <= 0.6, `${id} yMin=${boxInfo.primaryBox.yMin}`);
      assert.ok(Math.abs(boxInfo.primaryBox.yMax - heightCm * 0.8) <= 0.6, `${id} yMax=${boxInfo.primaryBox.yMax} !== ${heightCm * 0.8}`);
      const cl = measureApparatusClearance(id);
      assert.equal(cl.boxInteriorHits, 0, `${id} has ${cl.boxInteriorHits} interior box penetrations`);
      if (footOnBoxIds.has(id)) {
        assert.ok(
          cl.boxFootPadSamples > 0 && Number.isFinite(cl.minBoxFootClearance) && cl.minBoxFootClearance >= -1.5 && cl.minBoxFootClearance <= 10.0,
          `${id} foot-on-box clearance out of bounds: samples=${cl.boxFootPadSamples}, minBoxFootClearance=${cl.minBoxFootClearance}`,
        );
      }
      if (handOnBoxIds.has(id)) {
        assert.ok(
          cl.boxHandPadSamples > 0 && Number.isFinite(cl.minBoxHandClearance) && cl.minBoxHandClearance >= -1.5 && cl.minBoxHandClearance <= 10.0,
          `${id} hand-on-box clearance out of bounds: samples=${cl.boxHandPadSamples}, minBoxHandClearance=${cl.minBoxHandClearance}`,
        );
      }
      if (id === 'box-squat') {
        assert.ok(
          cl.boxPelvisPadSamples > 0 && Number.isFinite(cl.minBoxPelvisClearance) && cl.minBoxPelvisClearance >= 6.0 && cl.minBoxPelvisClearance <= 22.0,
          `${id} pelvis-to-box clearance out of bounds: samples=${cl.boxPelvisPadSamples}, minBoxPelvisClearance=${cl.minBoxPelvisClearance}`,
        );
      }
    }
  });

  it('Pair (M1 3D Quality, Bench/Props & PWA Parity) — bench clearances, prop rendering, and Three.js/GLB PWA parity align', () => {
    for (const id of ['db-bench-press', 'db-incline-press', 'db-chest-supported-row', 'decline-bench-crunch']) {
      const cl = measureApparatusClearance(id);
      assert.ok(
        cl &&
          cl.padBasisFinite &&
          cl.pelvisPadSamples > 0 &&
          cl.chestPadSamples > 0 &&
          Number.isFinite(cl.minPelvisClearance) &&
          Number.isFinite(cl.minChestClearance) &&
          cl.minPelvisClearance >= 8.5 &&
          cl.minChestClearance >= 8.5,
        `${id} bench clearance failed: ${JSON.stringify({ p: cl?.minPelvisClearance, c: cl?.minChestClearance, ps: cl?.pelvisPadSamples, cs: cl?.chestPadSamples })}`,
      );
    }
    for (const id of ['kb-swing', 'db-row', 'plate-goblet-squat', 'pulley-lat-pulldown']) {
      const gl = createWebGLHarness({ reduce: true });
      const cleanup = mountDemo3D(gl.container, id);
      const propBoxes = gl.draws.filter((d) => d.mesh === 'box' && d.center[1] > 0);
      const sphereCount = gl.draws.filter((d) => d.mesh === 'sphere').length;
      cleanup();
      gl.cleanup();
      assert.ok(propBoxes.length > 0 || sphereCount > 28, `M1 prop missing on ${id}`);
    }

    const pkg = loadPackageJson();
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);
    const graph = extractStaticImportGraph('index.html');
    const serveCfg = parseServeConfig();
    const swSet = new Set(parseSwConfig().shell.map((p) => (p === './' ? 'index.html' : p)));
    for (const asset of graph) {
      assert.ok(serveCfg.files.has(asset), `serve.mjs missing ${asset}`);
      if (asset !== 'sw.js') assert.ok(swSet.has(asset), `sw.js missing ${asset}`);
    }
    assert.ok(serveCfg.files.has('sw.js'), 'serve.mjs must serve sw.js');
    for (const asset of swSet) {
      assert.ok(serveCfg.files.has(asset), `serve.mjs missing sw.js shell asset: ${asset}`);
    }
    for (const asset of serveCfg.files) {
      if (asset !== 'sw.js') {
        assert.ok(swSet.has(asset), `sw.js missing serve.mjs asset: ${asset}`);
      }
    }
    assert.ok(loadManifest().display === 'standalone');
  });
});
