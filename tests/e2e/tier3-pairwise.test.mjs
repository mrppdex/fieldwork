import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  buildSession,
  effortLevels,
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
} from '../../adaptive.mjs';
import { boardGuideSVG, demoSVG } from '../../demos.mjs';
import { demoMotion3D, mountDemo3D } from '../../viewer3d.mjs';
import {
  PROJECT_ROOT,
  assertValidSessionContract,
  createAppHarness,
  createSwVmHarness,
  createWebGLHarness,
  extractStaticImportGraph,
  inspectBoardProps,
  loadMotionIds,
  measure3DKinematics,
  measureAnatomicalRubric,
  parseServeConfig,
  parseSwConfig,
  readRepeaterUiState,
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

  it('Pair (F1, F4) — #library UI exposes active catalog exercises and opens #viewer demo modal cleanly', async () => {
    const { ids } = loadMotionIds();
    const app = await createAppHarness({ hash: '#library' });
    try {
      const cards = app.main.querySelectorAll('.exercise-card[data-exercise-id]');
      assert.ok(cards.length >= ids.length - 2, `expected >= ${ids.length - 2} library cards, got ${cards.length}`);
      const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
      for (const card of cards) {
        assert.ok(catalogIds.has(card.dataset.exerciseId), `unknown card exercise ${card.dataset.exerciseId}`);
      }
      cards[0].click();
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
          plan: 'fingers',
          minutes: 45,
          gear: ['bm2000', 'pinch'],
          fingerWorkout: 'd',
          climbingGrade: '7b',
        },
      },
    });
    try {
      assert.ok(app.main.querySelector('#stage-board'));
      app.click('[data-action="start"]');
      app.click('[data-action="skip-prep"]');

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
      app.click('[data-action="skip-prep"]');
      app.advanceMs(5000);
      app.click('[data-log-set="0"]');
      for (let i = 0; i < 100; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.advanceMs(15_000);
        app.click('[data-action="player-next"]');
      }
      app.click('[data-action="save-debrief"]');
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
      app.click('[data-action="skip-prep"]');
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
      app1.click('[data-action="skip-prep"]');
      app1.advanceMs(3000);
      app1.click('[data-log-set="0"]');
      for (let i = 0; i < 100; i++) {
        if (app1.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app1.click('[data-action="player-next"]');
      }
      app1.click('[data-action="save-debrief"]');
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
        .find((m) => /Completed sessions/i.test(m.textContent));
      assert.ok(completedMetric, '#progress must render Completed sessions metric card');
      assert.equal(completedMetric.querySelector('strong')?.textContent?.trim(), '1');
      assert.equal(app2.main.querySelectorAll('.recent').length, 1, '#progress must render 1 session history entry');
      const historyHead = app2.main
        .querySelectorAll('.panel-head')
        .find((h) => /Session history/i.test(h.textContent));
      assert.equal(historyHead?.querySelector('.micro')?.textContent?.trim(), '1 logged');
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
});
