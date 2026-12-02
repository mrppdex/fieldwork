import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  buildSession,
  climbingGrades,
  effortLevels,
  equipment,
  fingerWorkouts,
  getExerciseById,
  getExerciseCatalog,
  plans,
  sessionVariants,
} from '../../engine.mjs';
import {
  BODY_ZONES,
  EXERCISE_PROFILES,
  EXPERIENCE_TIERS,
  MESOCYCLE_PHASES,
  MOVEMENT_PATTERNS,
  TRAINING_GOALS,
  buildAdaptiveSession,
  computeReadiness,
  evaluateSetAutoregulation,
  generateMesocycle,
  getHoldStats,
  recordCompletedSession,
} from '../../adaptive.mjs';
import { boardGuideSVG, demoSVG } from '../../demos.mjs';
import { demoMotion3D, mountDemo3D } from '../../viewer3d.mjs';
import {
  PROJECT_ROOT,
  advanceToTimedStation,
  assertValidSessionContract,
  collectReachableSessionIds,
  computeWorkDensity,
  createAppHarness,
  createSwVmHarness,
  createWebGLHarness,
  extractStaticImportGraph,
  extractTrackJoints,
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
  probeChrome,
  readRepeaterUiState,
  skipPrepIfPresent,
  startStaticServer,
  verifyMixamoRigCatalog,
} from './helpers.mjs';
import { runBrowserWebGLAudit } from './chrome-cdp.mjs';

describe('Tier 1: Isolated Feature Coverage (F1–F6)', () => {
  // ==========================================================================
  // F1: Exercise Catalog & Metadata Integrity (6 tests)
  // ==========================================================================

  it('F1.T1.1 — syncs motion-ids.txt, getExerciseCatalog(), and EXERCISE_PROFILES 1:1', () => {
    const { ids, entries } = loadMotionIds();
    assert.ok(ids.length >= 60);
    assert.equal(new Set(ids).size, ids.length, 'motion-ids.txt must have zero duplicates');
    for (const entry of entries) {
      assert.match(entry.id, /^[a-z0-9-]+$/, `invalid kebab-case id: ${entry.id}`);
      assert.ok(entry.description.length >= 10, `missing description for ${entry.id}`);
    }

    const sortedMotion = [...ids].sort();
    const sortedCatalog = getExerciseCatalog().map((e) => e.id).sort();
    const sortedProfiles = Object.keys(EXERCISE_PROFILES).sort();
    assert.deepEqual(sortedCatalog, sortedMotion);
    assert.deepEqual(sortedProfiles, sortedMotion);
  });

  it('F1.T1.2 — enforces complete catalog metadata and getExerciseById() lookup contract', () => {
    const catalog = getExerciseCatalog();
    assert.ok(catalog.length > 0);
    for (const ex of catalog) {
      assert.ok(typeof ex.id === 'string' && ex.id.length > 0);
      assert.ok(typeof ex.name === 'string' && ex.name.length > 0, `missing name on ${ex.id}`);
      assert.ok(typeof ex.cue === 'string' && ex.cue.length > 5, `missing cue on ${ex.id}`);
      assert.ok(typeof ex.gear === 'string' && ex.gear.length > 0, `missing gear on ${ex.id}`);
      assert.equal(typeof ex.isHang, 'boolean');
      assert.equal(typeof ex.isProgression, 'boolean');

      const single = getExerciseById(ex.id);
      assert.deepEqual(single, ex);
    }
    assert.equal(getExerciseById('definitely-missing-exercise-id'), null);
  });

  it('F1.T1.3 — validates EXERCISE_PROFILES schema and acyclic/valid swap graph targets', () => {
    const validIds = new Set(loadMotionIds().ids);
    const validPatterns = new Set(MOVEMENT_PATTERNS.map((p) => p.id));
    const validZones = new Set(BODY_ZONES.map((z) => z.id));
    const validUnits = new Set(['reps', 'seconds', 'kg_hang']);

    for (const [id, prof] of Object.entries(EXERCISE_PROFILES)) {
      assert.ok(validPatterns.has(prof.pattern), `invalid pattern ${prof.pattern} on ${id}`);
      assert.ok(Array.isArray(prof.stressZones), `missing stressZones array on ${id}`);
      if (prof.pattern !== 'mobility') {
        assert.ok(prof.stressZones.length > 0, `missing stressZones on ${id}`);
      }
      for (const z of prof.stressZones) {
        assert.ok(validZones.has(z), `invalid stressZone ${z} on ${id}`);
      }
      assert.ok(validUnits.has(prof.unit), `invalid unit ${prof.unit} on ${id}`);
      if (prof.unit === 'reps') {
        assert.ok(Number.isFinite(prof.defaultReps) && prof.defaultReps > 0, `missing defaultReps on ${id}`);
      } else {
        assert.ok(Number.isFinite(prof.defaultHoldSec) && prof.defaultHoldSec > 0, `missing defaultHoldSec on ${id}`);
      }
      for (const r of prof.regressions) {
        assert.ok(validIds.has(r) && r !== id, `invalid regression ${r} on ${id}`);
      }
      for (const p of prof.progressions) {
        assert.ok(validIds.has(p) && p !== id, `invalid progression ${p} on ${id}`);
      }
      for (const [zone, swapId] of Object.entries(prof.jointFriendlySwaps)) {
        assert.ok(validZones.has(zone), `invalid swap zone ${zone} on ${id}`);
        assert.ok(validIds.has(swapId) && swapId !== id, `invalid swap target ${swapId} on ${id}`);
      }
    }

    for (const field of ['regressions', 'progressions']) {
      const visitState = new Map();
      const stack = [];
      const dfs = (node) => {
        visitState.set(node, 1);
        stack.push(node);
        for (const next of EXERCISE_PROFILES[node]?.[field] || []) {
          const st = visitState.get(next) || 0;
          if (st === 1) {
            const cycleStart = stack.indexOf(next);
            const cycle = [...stack.slice(cycleStart), next].join(' -> ');
            assert.fail(`cycle detected in EXERCISE_PROFILES.${field}: ${cycle}`);
          }
          if (st === 0) dfs(next);
        }
        stack.pop();
        visitState.set(node, 2);
      };
      for (const id of Object.keys(EXERCISE_PROFILES)) {
        if ((visitState.get(id) || 0) === 0) dfs(id);
      }
    }
  });

  it('F1.T1.4 — ensures 100% of active motion-ids.txt exercises are reachable via buildSession()', () => {
    const { ids } = loadMotionIds();
    const { seen, invalidIds } = collectReachableSessionIds();
    assert.deepEqual(invalidIds, [], 'buildSession emitted unknown IDs');
    const regressionOnly = new Set(['march-reach', 'good-morning']);
    const unreachable = ids.filter((id) => !seen.has(id) && !regressionOnly.has(id));
    assert.deepEqual(unreachable, [], `orphaned/unreachable exercises: ${unreachable.join(', ')}`);
  });

  it('F1.T1.5 — validates exported domain metadata tables (plans, grades, workouts, variants, efforts, phases, box)', () => {
    assert.equal(plans.length, 4);
    assert.deepEqual(
      plans.map((p) => p.id),
      ['climb', 'run', 'cali', 'hands'],
    );
    for (const p of plans) {
      assert.ok(p.id && p.name && p.category && p.description && p.focus && p.level);
    }

    assert.equal(climbingGrades.length, 17);
    assert.equal(climbingGrades[0].id, '6a');
    assert.equal(climbingGrades.at(-1).id, '8c');
    for (let i = 1; i < climbingGrades.length; i++) {
      assert.ok(climbingGrades[i].maxHangPctBw > climbingGrades[i - 1].maxHangPctBw);
      assert.ok(climbingGrades[i].defaultEdgeMm <= climbingGrades[i - 1].defaultEdgeMm);
    }

    assert.ok(fingerWorkouts.length >= 5);
    assert.equal(sessionVariants.length, 3);
    assert.equal(effortLevels.length, 4);
    const boxEq = equipment.find((e) => e.id === 'box');
    assert.ok(boxEq, 'M3 contract: equipment must include id="box"');
    assert.equal(equipment.length, 12);
    assert.ok(TRAINING_GOALS.length >= 3);
    assert.ok(EXPERIENCE_TIERS.length >= 3);
    assert.ok(BODY_ZONES.length >= 8);
    assert.ok(Object.keys(MESOCYCLE_PHASES).length >= 4);
  });

  it('F1.T1.6 — cross-references every emitted boardHoldKey with getHoldStats() and valid catalog IDs', () => {
    const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
    const emittedKeys = new Set();
    for (const fw of fingerWorkouts) {
      for (const board of ['bm1000', 'bm2000']) {
        for (const grade of ['6a', '7b', '8c']) {
          const blocks = buildSession('climb', 45, [board, 'pinch'], 'floor', 'classic', 'standard', fw.id, grade, 70, undefined, 'fingers');
          for (const ex of blocks.flatMap((b) => b.exercises)) {
            if (ex.boardHoldKey) emittedKeys.add(ex.boardHoldKey);
          }
        }
      }
    }
    assert.ok(emittedKeys.size >= 5);
    for (const key of emittedKeys) {
      const stats = getHoldStats({ sessions: [] }, key);
      assert.ok(stats && Array.isArray(stats.matchingExercises) && stats.matchingExercises.length >= 1, `missing hold stats for ${key}`);
      for (const match of stats.matchingExercises) {
        const id = typeof match === 'string' ? match : match?.id;
        assert.ok(catalogIds.has(id), `getHoldStats(${key}) referenced unknown id ${String(match)}`);
      }
    }
  });

  // ==========================================================================
  // F2: Grippy-Style Beastmaker Fingerboard Protocols (6 tests)
  // ==========================================================================

  it('F2.T1.1 — delivers multi-hold diversity and full metadata across all fingerWorkouts and both boards', () => {
    const sigs = new Set();
    for (const board of ['bm1000', 'bm2000']) {
      const boardLabel = board === 'bm1000' ? 'BM1000' : 'BM2000';
      for (const fw of fingerWorkouts) {
        const blocks = buildSession('fingers', 45, [board, 'pinch'], 'floor', 'classic', 'standard', fw.id, '7b');
        assertValidSessionContract(blocks, 45);
        const mainHangs = blocks[1].exercises.filter((e) => e.boardHoldKey);
        assert.ok(mainHangs.length >= 3, `${board}/${fw.id} should prescribe >=3 board drills`);
        const holdKeys = new Set(mainHangs.map((e) => e.boardHoldKey));
        assert.ok(holdKeys.size >= 3, `${board}/${fw.id} holdKeys=${[...holdKeys]}`);
        for (const h of mainHangs) {
          assert.ok(h.gripType && h.holdName && h.gradeRange);
          assert.ok(h.holdName.includes(boardLabel) || h.holdName.toLowerCase().includes('beastmaker'), h.holdName);
          assert.ok(h.edgeMm === null || (Number.isFinite(h.edgeMm) && h.edgeMm > 0));
          assert.ok(Number.isFinite(h.intensityPct) && h.intensityPct > 0);
          assert.ok(Number.isFinite(h.recommendedLoadPctBw));
          assert.ok(Number.isFinite(h.recommendedLoadKg));
        }
        sigs.add(`${board}:${mainHangs.map((e) => e.id).join(',')}`);
      }
    }
    assert.ok(sigs.size >= 8, 'workouts a-e across boards should yield distinct hang sequences');
  });

  it('F2.T1.2 — scales recommendedLoadKg proportionally via bodyweightKg (9th arg) with 70kg backward compatibility', () => {
    const base8 = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7c');
    const explicit70 = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7c', 70);
    assert.deepEqual(explicit70, base8, '8-arg buildSession must match 9-arg with bodyweightKg=70');

    const light = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7c', 55);
    const heavy = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7c', 90);

    const lightHangs = light.flatMap((b) => b.exercises).filter((e) => Number.isFinite(e.recommendedLoadKg));
    const heavyHangs = heavy.flatMap((b) => b.exercises).filter((e) => Number.isFinite(e.recommendedLoadKg));
    assert.equal(lightHangs.length, heavyHangs.length);
    assert.ok(lightHangs.length >= 2);

    let sawPositiveScale = false;
    let sawAssistedScale = false;
    for (let i = 0; i < lightHangs.length; i++) {
      const l = lightHangs[i];
      const h = heavyHangs[i];
      assert.equal(h.recommendedLoadPctBw, l.recommendedLoadPctBw, `%BW target should stay constant on ${l.id}`);
      if (l.recommendedLoadPctBw > 0) {
        assert.ok(h.recommendedLoadKg > l.recommendedLoadKg, `positive load must scale with BW on ${l.id}`);
        sawPositiveScale = true;
      } else if (l.recommendedLoadPctBw < 0) {
        assert.ok(h.recommendedLoadKg < l.recommendedLoadKg, `assisted load must scale with BW on ${l.id}`);
        sawAssistedScale = true;
      }
    }
    assert.ok(sawPositiveScale && sawAssistedScale, 'must verify scaling on both added-load and assisted hangs');
  });

  it('F2.T1.3 — prescribes Grippy 7:3 repeaters with Contract #2 structured intervals metadata', () => {
    const blocks = buildSession('fingers', 45, ['bm2000', 'pinch'], 'floor', 'classic', 'standard', 'd', '7b', 70);
    assertValidSessionContract(blocks, 45);
    const main = blocks[1].exercises;
    const repeaters = main.filter((e) => e.intervals?.mode === 'repeater' || /7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(e.dose));
    assert.ok(repeaters.length >= 2, 'workout d must contain multiple 7:3 repeater stations');
    for (const r of repeaters) {
      assert.match(r.dose, /7\s*s\s*on\s*\/\s*3\s*s\s*off/i);
      assert.ok(r.intervals, `missing structured intervals on ${r.id}`);
      assert.equal(r.intervals.mode, 'repeater');
      assert.equal(r.intervals.workSec, 7);
      assert.equal(r.intervals.restSec, 3);
      assert.ok(r.intervals.reps >= 4);
      assert.ok(r.intervals.sets >= 2);
      assert.ok(r.intervals.setRestSec >= 60);
      assert.ok(r.intervals.sets * r.intervals.reps * (r.intervals.workSec + r.intervals.restSec) <= r.seconds);
    }
    for (const ex of main) {
      assert.match(ex.dose, /rest\s+\d+\s*s/i);
    }
  });

  it('F2.T1.4 — calibrates load, edge depth, and advanced hold protocols across grades 6a -> 7b -> 8c', () => {
    const s6a = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '6a', 70);
    const s7b = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7b', 70);
    const s8c = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '8c', 70);

    const maxHang = (s) => s[1].exercises.find((e) => e.id !== 'bm-ramp-hang' && e.boardHoldKey && e.recommendedLoadPctBw !== undefined);
    const h6a = maxHang(s6a);
    const h7b = maxHang(s7b);
    const h8c = maxHang(s8c);
    assert.ok(h6a && h7b && h8c);
    assert.ok(h7b.recommendedLoadPctBw > h6a.recommendedLoadPctBw);
    assert.ok(h8c.recommendedLoadPctBw > h7b.recommendedLoadPctBw);

    const e6aIds = s6a[1].exercises.map((e) => e.id);
    const e8cIds = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '8c', 70)[1].exercises.map((e) => e.id);
    const e6aEIds = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '6a', 70)[1].exercises.map((e) => e.id);
    assert.notDeepEqual(e8cIds, e6aEIds, 'elite grade 8c should unlock advanced recruitment/one-arm/mono protocols');
    assert.ok(e6aIds.length >= 2);
  });

  it('F2.T1.5 — enforces 5-6 min active warm-up and ramp hang + finger-before-conditioning order', () => {
    const fingers = buildSession('fingers', 45, ['bm1000'], 'floor', 'classic', 'standard', 'a', '7a');
    assert.ok(fingers[0].seconds >= 300 && fingers[0].seconds <= 360, 'fingers warm-up must be 300-360s');
    const firstMain = fingers[1].exercises[0];
    assert.equal(firstMain.id, 'bm-ramp-hang', `fingers main block must start with bm-ramp-hang, got ${firstMain.id}`);

    const climb = buildSession('climb', 45, ['bm2000', 'bar', 'pinch'], 'floor', 'conditioning', 'hard', 'a', '7a');
    assert.ok(climb[0].seconds >= 300 && climb[0].seconds <= 360, 'climb board warm-up must be 300-360s');
    const main = climb[1].exercises;
    const firstHangIdx = main.findIndex((e) => getExerciseById(e.id)?.isHang);
    assert.ok(firstHangIdx >= 0, 'climb >=30m with board must include board hang');
    assert.equal(firstHangIdx, 0, 'finger hang must precede pulling/conditioning fatigue in climb main block');
  });

  it('F2.T1.6 — enforces tendon guardrails in 5-week mesocycle and buildAdaptiveSession()', () => {
    const profile = {
      primaryPlan: 'fingers',
      sessionMinutes: 45,
      weeklyFrequency: 5,
      equipment: ['bm2000', 'bar', 'band'],
      climbingGrade: '7b',
      benchmarks: { bodyweightKg: 72, maxHang10sAddedKg: 10 },
      constraints: {},
    };
    const meso = generateMesocycle(profile, [], Date.now());
    assert.equal(meso.weeks.length, 5);
    for (const wk of meso.weeks) {
      const fingerDays = wk.days.filter((d) => !d.isRest && d.planId === 'fingers');
      assert.ok(fingerDays.length <= 2, `week ${wk.week} has ${fingerDays.length} finger days (>2)`);
      if (fingerDays.length === 2) {
        assert.ok(fingerDays[1].dayIndex - fingerDays[0].dayIndex >= 2, 'finger days must be >=48h apart');
      }
    }

    const now = Date.now();
    const recentHistory = [
      { plan: 'fingers', date: now - 12 * 3600 * 1000, seconds: 2400 },
    ];
    const readiness = computeReadiness({ sleep: 4, energy: 4, motivation: 4, soreness: {} }, profile, recentHistory, now);
    assert.equal(readiness.fingerGuardrail.blocked, true);

    const adapted = buildAdaptiveSession({
      planId: 'fingers',
      minutes: 45,
      profile,
      history: recentHistory,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      now,
    });
    const hasMainHeavyHang = adapted.blocks[1].exercises.some((e) => getExerciseById(e.id)?.isHang);
    assert.equal(hasMainHeavyHang, false, 'tendon guardrail must remove heavy hangs in main block within 36h');
    assert.ok(adapted.adaptations.some((a) => a.type === 'tendon_guardrail'));
  });

  // ==========================================================================
  // F3: Freeletics-Style Strength, Conditioning & Running Support (6 tests)
  // ==========================================================================

  it('F3.T1.1 — produces distinct classic, variety, and conditioning routines across climb, run, cali', () => {
    for (const planId of ['climb', 'run', 'cali']) {
      const classic = buildSession(planId, 40, ['bar', 'band', 'pinch', 'bm1000'], 'floor', 'classic', 'standard');
      const variety = buildSession(planId, 40, ['bar', 'band', 'pinch', 'bm1000'], 'floor', 'variety', 'standard');
      const cond = buildSession(planId, 40, ['bar', 'band', 'pinch', 'bm1000'], 'floor', 'conditioning', 'standard');

      assertValidSessionContract(classic, 40);
      assertValidSessionContract(variety, 40);
      assertValidSessionContract(cond, 40);

      const sig = (s) => s[1].exercises.map((e) => e.id).join(',');
      assert.notEqual(sig(classic), sig(variety), `${planId} classic vs variety must differ`);
      assert.notEqual(sig(classic), sig(cond), `${planId} classic vs conditioning must differ`);
      assert.notEqual(sig(variety), sig(cond), `${planId} variety vs conditioning must differ`);
    }
  });

  it('F3.T1.2 — escalates exercise difficulty and/or target volume across easy < standard < hard < advanced', () => {
    for (const planId of ['cali', 'climb', 'run']) {
      const easy = buildSession(planId, 40, ['bar', 'band'], 'floor', 'classic', 'easy');
      const std = buildSession(planId, 40, ['bar', 'band'], 'floor', 'classic', 'standard');
      const hard = buildSession(planId, 40, ['bar', 'band'], 'floor', 'classic', 'hard');
      const adv = buildSession(planId, 40, ['bar', 'band'], 'floor', 'classic', 'advanced');

      assertValidSessionContract(easy, 40);
      assertValidSessionContract(std, 40);
      assertValidSessionContract(hard, 40);
      assertValidSessionContract(adv, 40);

      const minReserve = (blocks) => {
        const reserves = blocks[1].exercises
          .map((ex) => ex.dose.match(/leave at least (\d+)/i)?.[1])
          .filter(Boolean)
          .map(Number);
        return reserves.length > 0 ? Math.min(...reserves) : null;
      };
      const ids = (blocks) => blocks[1].exercises.map((e) => e.id).join(',');

      const easyRir = minReserve(easy);
      const hardRir = minReserve(hard);
      const advRir = minReserve(adv);
      assert.ok(easyRir !== null && hardRir !== null && advRir !== null, `${planId} must expose RIR targets`);
      assert.ok(hardRir <= easyRir, `${planId} hard RIR must <= easy RIR`);
      assert.ok(advRir <= hardRir, `${planId} advanced RIR must <= hard RIR`);
      assert.notEqual(ids(hard), ids(easy), `${planId} hard must upgrade movements/structure over easy`);
      assert.ok(
        ids(adv) !== ids(hard) || advRir < hardRir,
        `${planId} advanced must upgrade movements or reduce RIR below hard`,
      );
    }
  });

  it('F3.T1.3 — delivers Freeletics-style conditioning formats and sustained sweat demand (>=0.45 work density)', () => {
    const validCondFormats = new Set(['circuit', 'emom', 'amrap', 'superset', 'tabata']);
    const validCondModes = new Set(['circuit', 'emom', 'amrap', 'tabata']);

    for (const planId of ['cali', 'run', 'climb']) {
      const blocks = buildSession(planId, 40, ['bar', 'band', 'bm1000'], 'floor', 'conditioning', 'hard', 'a', '7a', 72);
      assertValidSessionContract(blocks, 40);
      const main = blocks[1];
      const hasFormat = validCondFormats.has(main.format);
      const hasStructuredIntervals = main.exercises.some((e) => validCondModes.has(e.intervals?.mode));
      assert.ok(hasFormat && hasStructuredIntervals, `${planId} conditioning must specify structured format and conditioning intervals`);
      const missingIntervals = main.exercises.filter((e) => !e.intervals || !Number.isFinite(e.intervals.workSec));
      assert.deepEqual(
        missingIntervals.map((e) => e.id),
        [],
        `${planId} conditioning main-block stations must carry structured intervals`,
      );

      const noMobilityFiller = main.exercises.every((e) => EXERCISE_PROFILES[e.id]?.pattern !== 'mobility');
      assert.ok(noMobilityFiller, `${planId} conditioning main block must not pad with mobility filler`);

      const density = computeWorkDensity(main);
      assert.ok(density.ratio >= 0.45, `${planId} conditioning active work ratio ${density.ratio.toFixed(2)} < 0.45`);
      assert.ok(main.exercises.length >= 4, `${planId} conditioning should sustain multi-station/multi-round work`);
    }
  });

  it('F3.T1.4 — covers running biomechanical patterns (squat, hinge, calf_ankle, core) with bothSides flags', () => {
    const alternatingBilateral = new Set(['skater-step', 'skater-bound', 'jump-lunge']);
    for (const variant of ['classic', 'variety', 'conditioning']) {
      const blocks = buildSession('run', 40, [], 'floor', variant, 'hard');
      assertValidSessionContract(blocks, 40);
      const mainPatterns = new Set(blocks[1].exercises.map((e) => EXERCISE_PROFILES[e.id]?.pattern));
      assert.ok(mainPatterns.has('squat') || mainPatterns.has('conditioning'), `${variant} missing knee/plyo`);
      assert.ok(mainPatterns.has('hinge'), `${variant} missing hinge`);
      assert.ok(mainPatterns.has('calf_ankle'), `${variant} missing calf_ankle`);
      assert.ok(mainPatterns.has('core'), `${variant} missing core`);

      const unilateral = blocks[1].exercises.filter(
        (e) => /single-leg|lunge|skater|side-|split-squat|copenhagen/i.test(e.id) && !alternatingBilateral.has(e.id),
      );
      assert.ok(unilateral.length >= 2, `${variant} must include >=2 true unilateral per-side exercises`);
      for (const u of unilateral) {
        assert.equal(u.bothSides, true, `${u.id} must mark bothSides: true`);
      }
    }
  });

  it('F3.T1.5 — adapts exercise gear to bodyweight fallback vs bar/band equipment', () => {
    for (const planId of ['cali', 'climb', 'run', 'hands']) {
      const bwOnly = buildSession(planId, 35, [], 'floor', 'classic', 'standard');
      assertValidSessionContract(bwOnly, 35, ['Bodyweight', 'Clear wall']);
    }
    const withBar = buildSession('cali', 35, ['bar'], 'floor', 'classic', 'hard');
    assert.ok(withBar[1].exercises.some((e) => e.gear === 'Pull-up bar'));
    const withBand = buildSession('climb', 35, ['band'], 'floor', 'classic', 'standard');
    assert.ok(withBand[1].exercises.some((e) => e.gear === 'Resistance band'));
  });

  it('F3.T1.6 — executes adaptive autoregulation, PR detection, and 2-session auto-deload loop', () => {
    assert.equal(evaluateSetAutoregulation({ targetReps: 8 }, [{ reps: 8, rpe: 6, quality: 'clean' }]).status, 'push');
    assert.equal(evaluateSetAutoregulation({ targetReps: 8 }, [{ reps: 8, rpe: 8, quality: 'clean' }]).status, 'on_track');
    assert.equal(evaluateSetAutoregulation({ targetReps: 8 }, [{ reps: 6, rpe: 9.5, quality: 'grind' }]).status, 'ease_off');
    assert.equal(evaluateSetAutoregulation({ targetReps: 8 }, [{ reps: 4, rpe: 10, quality: 'pain' }]).status, 'stop_pain');

    const sampleRepEx = buildSession('cali', 35, [], 'floor', 'classic', 'standard')[1].exercises.find(
      (e) => EXERCISE_PROFILES[e.id]?.unit === 'reps',
    ) || getExerciseCatalog().find((e) => EXERCISE_PROFILES[e.id]?.unit === 'reps');
    assert.ok(sampleRepEx, 'need a rep-based exercise for autoregulation test');
    const samplePattern = EXERCISE_PROFILES[sampleRepEx.id].pattern;

    const now = Date.now();
    const state0 = { profile: { primaryPlan: 'cali', benchmarks: { bodyweightKg: 70 } }, sessions: [], exerciseState: {}, prs: {} };
    const r1 = recordCompletedSession(state0, {
      plan: 'cali',
      date: now - 86400000,
      seconds: 1800,
      sessionRpe: 9.5,
      fatigue: 5,
      exercises: [{ id: sampleRepEx.id, name: sampleRepEx.name, pattern: samplePattern, sets: [{ reps: 15, rpe: 9.5, quality: 'grind' }] }],
    });
    assert.ok(Object.keys(r1.state.prs || {}).length >= 1);
    assert.equal(r1.autoDeloadTriggered, false);

    const r2 = recordCompletedSession(r1.state, {
      plan: 'cali',
      date: now,
      seconds: 1800,
      sessionRpe: 9,
      fatigue: 4,
      exercises: [{ id: sampleRepEx.id, name: sampleRepEx.name, pattern: samplePattern, sets: [{ reps: 16, rpe: 9, quality: 'grind' }] }],
    });
    assert.ok(r2.newPRs.length >= 1);
    assert.equal(r2.autoDeloadTriggered, true);
    assert.ok(r2.state.exerciseState[sampleRepEx.id]);
  });

  it('F3.T1.7 — exposes toggleable 40×50×60 cm box equipment across engine and UI drawers/forms/prompt', async () => {
    const boxEq = equipment.find((e) => e.id === 'box');
    assert.ok(boxEq, 'M3 contract: equipment must include id="box"');
    assert.match(boxEq.name, /40.*50.*60\s*cm/i);

    const app = await createAppHarness({ hash: '#today', withEquipPrompt: true });
    try {
      app.click('[data-action="toggle-customize"]');
      const drawerBox = app.main.querySelector('[data-gear="box"]');
      assert.ok(drawerBox, 'M3 contract: #customize-drawer must expose [data-gear="box"]');
      const before = drawerBox.getAttribute('aria-pressed');
      drawerBox.click();
      const after = app.main.querySelector('[data-gear="box"]')?.getAttribute('aria-pressed');
      assert.notEqual(after, before, '[data-gear="box"] must toggle aria-pressed');

      app.click('[data-action="start"]');
      assert.equal(app.equipPromptDialog.open, true);
      const promptBox = app.equipPromptDialog.querySelector('[data-prompt-gear="box"]');
      assert.ok(promptBox, 'M3 contract: #equip-prompt must expose [data-prompt-gear="box"]');
      app.click('[data-action="close-equip-prompt"]', app.equipPromptDialog);

      app.win.location.hash = '#program';
      const progBox = app.main.querySelector('#program-profile-form input[name="equipment"][value="box"]');
      assert.ok(progBox, 'M3 contract: #program-profile-form must include equipment checkbox value="box"');
    } finally {
      app.cleanup();
    }
  });

  it('F3.T1.8 — provides balanced 9-exercise 40×50×60 cm box set across catalog, profiles, 2D SVG, and 3D heights', () => {
    const expectedBoxes = [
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
    for (const [id, heightCm] of expectedBoxes) {
      const cat = getExerciseById(id);
      assert.ok(cat, `M3 contract: catalog missing ${id}`);
      assert.ok(EXERCISE_PROFILES[id], `M3 contract: EXERCISE_PROFILES missing ${id}`);
      const svg = demoSVG(id);
      assert.match(svg, new RegExp(`data-exercise-demo="${id}"`), `M3 contract: demoSVG missing ${id}`);
      const m = demoMotion3D(id);
      assert.ok(m, `M3 contract: demoMotion3D/MOTIONS_3D missing ${id}`);

      const boxInfo = inspectBoxProps(id);
      assert.ok(boxInfo && boxInfo.primaryBox, `M3 contract: 3D scene missing box prop for ${id}`);
      assert.ok(Math.abs(boxInfo.primaryBox.yMin - 0) <= 0.6, `${id} box yMin=${boxInfo.primaryBox.yMin} !== 0`);
      const expectedTopU = heightCm * 0.8;
      assert.ok(
        Math.abs(boxInfo.primaryBox.yMax - expectedTopU) <= 0.6,
        `${id} box yMax=${boxInfo.primaryBox.yMax} !== ${expectedTopU} (${heightCm}cm)`,
      );
      const sortedCm = [...boxInfo.primaryBox.dimsCm].sort((a, b) => a - b);
      assert.deepEqual(sortedCm, [40, 50, 60], `${id} box dimensions ${sortedCm} !== [40, 50, 60] cm`);
    }
  });

  // ==========================================================================
  // F4: Action Mode Live Player & Audio/Interval Engine (6 tests)
  // ==========================================================================

  it('F4.T1.1 — enters reps mode directly on rep-based stations and transitions timed stations through 10s prep -> work -> rest -> done', async () => {
    const repApp = await createAppHarness({ hash: '#today' });
    try {
      repApp.click('[data-action="start"]');
      assert.equal(repApp.playerDialog.open, true);
      assert.equal(repApp.playerDialog.dataset.phase, 'reps');
      assert.ok(repApp.playerDialog.querySelector('.rep-target-panel'), 'rep-based station must render .rep-target-panel');
      assert.equal(repApp.playerDialog.querySelector('.timer-digits'), null, 'rep-based station must have no timer countdown');
      assert.equal(repApp.playerDialog.querySelector('[data-action="skip-prep"]'), null);
    } finally {
      repApp.cleanup();
    }

    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          includedBlocks: [false, true, false],
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      assert.equal(app.playerDialog.open, true);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-phase').textContent, 'GET READY');
      assert.equal(app.playerDialog.querySelector('.timer-digits').textContent.trim(), '10');
      assert.equal(app.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep');

      app.advanceMs(10_200);
      assert.equal(app.playerDialog.dataset.phase, 'work');
      assert.match(app.playerDialog.querySelector('.timer-phase').textContent, /WORK|HANG/);

      const startRestBtn = app.playerDialog.querySelector('[data-action="start-rest"]');
      assert.ok(startRestBtn, 'work phase must render [data-action="start-rest"] after prep expires');
      startRestBtn.click();
      assert.equal(app.playerDialog.dataset.phase, 'rest');
      assert.equal(app.playerDialog.querySelector('.timer-phase').textContent, 'REST');

      app.click('[data-action="rest-skip"]');
      assert.equal(app.playerDialog.dataset.phase, 'work');

      // Advance to the final station so completing all intervals transitions to 'done' (COMPLETE)
      for (let i = 0; i < 15; i++) {
        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (!nextBtn || /Finish/i.test(nextBtn.textContent)) break;
        nextBtn.click();
      }
      skipPrepIfPresent(app);
      for (let k = 0; k < 60 && app.playerDialog.dataset.phase !== 'done'; k++) {
        app.advanceMs(30_000);
      }
      assert.equal(app.playerDialog.dataset.phase, 'done');
      assert.equal(app.playerDialog.querySelector('.timer-phase').textContent, 'COMPLETE');
    } finally {
      app.cleanup();
    }
  });

  it('F4.T1.2 — emits Web Audio chimes (tick 520Hz, go 880Hz, rest, complete) across 10s prep & work timer events', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          includedBlocks: [false, true, false],
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      app.advanceMs(10_200);
      const freqs = app.audioEvents.map((e) => e.freq);
      assert.ok(freqs.includes(520), `expected prep tick 520Hz, got ${freqs}`);
      assert.ok(freqs.includes(880), `expected go chime 880Hz, got ${freqs}`);

      const countBeforeRest = app.audioEvents.length;
      const startRestBtn = app.playerDialog.querySelector('[data-action="start-rest"]');
      assert.ok(startRestBtn, 'work phase must render [data-action="start-rest"] after prep expires');
      startRestBtn.click();
      const restDigits = app.playerDialog.querySelector('.timer-digits')?.textContent || '1:00';
      const restMs = (restDigits.split(':').reduce((m, v) => m * 60 + Number(v), 0) + 2) * 1000;
      app.advanceMs(restMs);
      const restFreqs = app.audioEvents.slice(countBeforeRest).map((e) => e.freq);
      assert.ok(restFreqs.some((f) => Math.abs(f - 523.25) < 1), `expected rest chime 523.25Hz, got ${restFreqs}`);

      const skipRest = app.playerDialog.querySelector('[data-action="rest-skip"]');
      if (skipRest) skipRest.click();
      else if (/Resume/i.test(app.playerDialog.querySelector('[data-action="player-pause"]')?.textContent || '')) {
        app.click('[data-action="player-pause"]', app.playerDialog);
      }
      // Advance to the final station so completion emits the complete chime (587.33Hz + 880Hz)
      for (let i = 0; i < 15; i++) {
        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (!nextBtn || /Finish/i.test(nextBtn.textContent)) break;
        nextBtn.click();
      }
      skipPrepIfPresent(app);
      const countBeforeComplete = app.audioEvents.length;
      for (let k = 0; k < 60 && app.playerDialog.dataset.phase !== 'done'; k++) {
        app.advanceMs(30_000);
      }
      assert.equal(app.playerDialog.dataset.phase, 'done');
      const completeFreqs = app.audioEvents.slice(countBeforeComplete).map((e) => e.freq);
      assert.ok(
        completeFreqs.some((f) => Math.abs(f - 587.33) < 1) && completeFreqs.includes(880),
        `expected complete chime (587.33Hz + 880Hz), got ${completeFreqs}`,
      );
    } finally {
      app.cleanup();
    }
  });

  it('F4.T1.3 — keeps timerRingSVG stroke-dasharray and updateTimerUI stroke-dashoffset circumference synchronized', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          includedBlocks: [false, true, true],
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep');
      app.advanceMs(10_200); // enter work phase
      const arc = app.playerDialog.querySelector('.timer-arc');
      assert.ok(arc, 'missing .timer-arc SVG element');
      const dashArray = Number(arc.getAttribute('stroke-dasharray'));
      assert.ok(Number.isFinite(dashArray) && dashArray > 400);

      const clockText = app.playerDialog.querySelector('.timer-digits').textContent;
      const [mm, ss] = clockText.split(':').map(Number);
      const totalSec = mm * 60 + ss;
      const halfMs = Math.floor(totalSec / 2) * 1000;
      app.advanceMs(halfMs);

      const remText = app.playerDialog.querySelector('.timer-digits').textContent;
      const [rm, rs] = remText.split(':').map(Number);
      const remSec = rm * 60 + rs;
      const expectedOffset = dashArray * (1 - remSec / totalSec);
      const actualOffset = Number(arc.getAttribute('stroke-dashoffset'));
      assert.ok(
        Math.abs(actualOffset - expectedOffset) <= 1.5,
        `timerRingSVG circumference mismatch: dasharray=${dashArray}, actualOffset=${actualOffset}, expectedOffset=${expectedOffset.toFixed(2)}`,
      );
    } finally {
      app.cleanup();
    }
  });

  it('F4.T1.4 — executes automated intra-set structured intervals (7:3 repeater & EMOM/circuit sub-phases) in #player', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          fingerWorkout: 'd',
          climbingGrade: '7b',
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);

      // Advance through warm-up stations (>= 600s) so the Beastmaker repeater station isn't safety-skipped
      let reachedRepeater = false;
      for (let step = 0; step < 10; step++) {
        const doseText = app.playerDialog.textContent;
        if (app.playerDialog.querySelector('.finger-specs') && /7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(doseText)) {
          reachedRepeater = true;
          break;
        }
        app.advanceMs(250_000);
        app.click('[data-action="player-next"]');
      }
      assert.equal(reachedRepeater, true, 'must reach 7:3 repeater station in Action Mode');
      skipPrepIfPresent(app);

      const audioBefore = app.audioEvents.length;
      const uiAt0 = readRepeaterUiState(app.playerDialog);
      assert.doesNotMatch(uiAt0.statusText, /\b(off|rest|recover)\b/i, `unexpected off/rest at t=0: ${uiAt0.statusText}`);

      app.advanceMs(7200); // 7s hang -> 3s off transition
      const uiAfterHang = readRepeaterUiState(app.playerDialog);
      assert.notEqual(uiAfterHang.statusText, uiAt0.statusText, 'repeater sub-phase UI must change after 7s hang');
      assert.match(uiAfterHang.statusText, /\b(off|rest|recover|relax)\b/i, `expected off/rest sub-phase at 7.2s, got: ${uiAfterHang.statusText}`);

      app.advanceMs(3200); // 3s off -> next 7s hang rep
      const uiNextRep = readRepeaterUiState(app.playerDialog);
      assert.notEqual(uiNextRep.statusText, uiAfterHang.statusText, 'repeater sub-phase UI must change back to rep 2 hang');
      assert.match(uiNextRep.statusText, /\b(hang|work|pull|rep\s*2|2\s*\/)\b/i, `expected rep 2 hang sub-phase at 10.4s, got: ${uiNextRep.statusText}`);
      assert.ok(app.audioEvents.length > audioBefore, 'intra-set interval transitions must emit Web Audio cues');
    } finally {
      app.cleanup();
    }

    // Also verify non-repeater structured intervals (EMOM / circuit / AMRAP) sub-phase work -> rest transition
    const condPlan = buildSession('cali', 35, ['bar', 'band'], 'floor', 'conditioning', 'hard');
    const condStation = condPlan[1].exercises.find((e) => ['emom', 'amrap', 'circuit', 'tabata'].includes(e.intervals?.mode));
    assert.ok(condStation, 'cali conditioning hard must emit non-repeater interval station');

    const condApp = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'cali',
          minutes: 35,
          gear: ['bar', 'band'],
          sessionVariant: 'conditioning',
          effort: 'hard',
        },
      },
    });
    try {
      condApp.click('[data-action="start"]');
      skipPrepIfPresent(condApp);
      let reachedCond = false;
      for (let step = 0; step < 12; step++) {
        const micro = condApp.playerDialog.querySelector('.player-top .micro')?.textContent || '';
        const title = condApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        if (/Block 02/i.test(micro) && title === condStation.name) {
          reachedCond = true;
          break;
        }
        condApp.click('[data-action="player-next"]');
      }
      assert.equal(reachedCond, true, 'must reach conditioning Block 02 station');
      assert.equal(condApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), condStation.name);
      skipPrepIfPresent(condApp);
      const condAudioBefore = condApp.audioEvents.length;
      const condAt0 = readRepeaterUiState(condApp.playerDialog);
      condApp.advanceMs((condStation.intervals.workSec + 0.5) * 1000);
      const condAfterWork = readRepeaterUiState(condApp.playerDialog);
      assert.notEqual(condAfterWork.statusText, condAt0.statusText, 'conditioning station must transition sub-phase after workSec');
      assert.match(condAfterWork.statusText, /\b(off|rest|recover)\b/i, `expected rest/off after EMOM workSec, got: ${condAfterWork.statusText}`);
      assert.ok(condApp.audioEvents.length > condAudioBefore, 'conditioning interval transition must emit audio cue');
    } finally {
      condApp.cleanup();
    }
  });

  it('F4.T1.5 — enforces Beastmaker 10-minute warm-up safety skip gate in Action Mode', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          minutes: 45,
          gear: ['bm2000', 'bar'],
          effort: 'standard',
          climbingGrade: '7a',
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      // Advance through warm-up stations quickly (< 300s total accumulated) into Block 02 Beastmaker station
      for (let i = 0; i < 15; i++) {
        app.advanceMs(5000);
        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (!nextBtn) break;
        nextBtn.click();
        skipPrepIfPresent(app);
        if (/Warm-up skipped|Board hangs skipped/i.test(app.playerDialog.innerHTML)) break;
      }
      assert.match(app.playerDialog.innerHTML, /Warm-up skipped|Board hangs skipped/i);
    } finally {
      app.cleanup();
    }
  });

  it('F4.T1.6 — logs sets with autoregulation, saves debrief PRs, and persists state to localStorage', async () => {
    const app = await createAppHarness({ hash: '#today' });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      app.advanceMs(2000);
      app.click('[data-log-set="0"]');
      assert.ok(app.playerDialog.querySelector('.autoreg-alert[data-status]'));

      for (let i = 0; i < 100; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.advanceMs(2000);
        app.click('[data-action="player-next"]');
        skipPrepIfPresent(app);
      }
      assert.ok(app.playerDialog.querySelector('[data-action="save-debrief"]'));
      app.click('[data-action="save-debrief"]');
      for (let k = 0; k < 8; k++) await Promise.resolve();

      assert.ok(app.playerDialog.querySelector('.adaptation-diff'));
      assert.match(app.playerDialog.innerHTML, /Session complete/i);
      const savedAdaptive = JSON.parse(app.localStorage.getItem('fieldwork.adaptive.v2'));
      assert.equal(savedAdaptive.sessions.length, 1);
    } finally {
      app.cleanup();
    }
  });

  it('F4.T1.7 — triggers 10s prep across all 7 timed-entry transitions while keeping rep-based drills free of countdowns', async () => {
    const assertTenSecPrep = (app, label) => {
      assert.equal(app.playerDialog.dataset.phase, 'prep', `${label}: expected dataset.phase === 'prep'`);
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10', `${label}: expected 10s prep digits`);
      assert.equal(app.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep', `${label}: expected prep ring mode`);
      const hud = app.playerDialog.querySelector('#player-interval-hud')?.textContent || '';
      const phaseTxt = app.playerDialog.querySelector('.timer-phase')?.textContent || '';
      assert.match(`${hud} ${phaseTxt}`, /GET READY|assume position|prepare|ready/i, `${label}: expected prep HUD cue`);
    };

    // Transitions 1, 2, 3, 6, 7 in a timed Block 02 session
    let savedDraft = null;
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
      // (1) startLiveSession
      app.click('[data-action="start"]');
      assertTenSecPrep(app, '1. startLiveSession');

      // (7) interval-reset from work
      app.click('[data-action="skip-prep"]', app.playerDialog);
      assert.equal(app.playerDialog.dataset.phase, 'work');
      const resetBtn = app.playerDialog.querySelector('[data-action="interval-reset"]');
      assert.ok(resetBtn, '7. timed interval station in work phase must render [data-action="interval-reset"]');
      resetBtn.click();
      assertTenSecPrep(app, '7. interval-reset');

      // (3) advancePlayerStation (+1 & -1)
      app.click('[data-action="player-next"]', app.playerDialog);
      assertTenSecPrep(app, '3a. player-next');
      app.click('[data-action="player-prev"]', app.playerDialog);
      assertTenSecPrep(app, '3b. player-prev');

      // (2) ready -> start-station (via completing all intervals of bm-ramp-hang into restAdvanceAfter -> rest-skip -> ready)
      app.click('[data-action="skip-prep"]', app.playerDialog);
      for (let k = 0; k < 30 && app.playerDialog.dataset.phase === 'work'; k++) {
        app.advanceMs(10_000);
      }
      if (app.playerDialog.dataset.phase === 'rest') {
        app.click('[data-action="rest-skip"]', app.playerDialog);
      }
      assert.equal(
        app.playerDialog.dataset.phase,
        'ready',
        '2. completing timed station must enter ready phase before next station',
      );
      app.click('[data-action="start-station"]', app.playerDialog);
      assertTenSecPrep(app, '2. ready -> start-station');

      // (6) manual viewer swap onto timed station
      const swapBtn = app.playerDialog.querySelector('[data-action="player-swap"]');
      assert.ok(swapBtn, '6. timed station must render [data-action="player-swap"]');
      swapBtn.click();
      const swapBtns = app.viewerDialog.querySelectorAll('[data-apply-swap]');
      const timedSwap = swapBtns.find((b) => {
        const tid = b.dataset.applySwap.split(':')[1];
        return tid !== '__reset__' && EXERCISE_PROFILES[tid]?.unit !== 'reps';
      });
      assert.ok(timedSwap, '6. swap modal must offer at least one timed alternative');
      timedSwap.click();
      assertTenSecPrep(app, '6. manual viewer swap');

      // Log set 0 on current timed station so savePlayerDraft() persists fieldwork.activeDraft
      const logSetBtn = app.playerDialog.querySelector('[data-log-set="0"]');
      assert.ok(logSetBtn, '5. timed station must render [data-log-set="0"] to persist activeDraft');
      logSetBtn.click();
      savedDraft = app.localStorage.getItem('fieldwork.activeDraft');
      assert.ok(savedDraft, '5. logging a set must persist fieldwork.activeDraft');
    } finally {
      app.cleanup();
    }

    // (4) skip-block from rep-based Block 01 -> timed Block 02, plus rep-based zero countdown verification
    const fullApp = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          fingerWorkout: 'd',
        },
      },
    });
    try {
      fullApp.click('[data-action="start"]');
      assert.equal(fullApp.playerDialog.dataset.phase, 'reps');
      assert.equal(fullApp.playerDialog.querySelector('.timer-digits'), null);
      fullApp.advanceMs(250_000);
      fullApp.click('[data-action="skip-block"]', fullApp.playerDialog);
      assertTenSecPrep(fullApp, '4. skip-block into timed Block 02');
    } finally {
      fullApp.cleanup();
    }

    // (5) resumeSessionFromDraft -> start-station
    assert.ok(savedDraft, '5. expected persisted fieldwork.activeDraft');
    const resumeApp = await createAppHarness({
      hash: '#today',
      storage: { 'fieldwork.activeDraft': savedDraft },
    });
    try {
      resumeApp.click('[data-action="resume-draft"]');
      assert.equal(resumeApp.playerDialog.dataset.phase, 'ready');
      resumeApp.click('[data-action="start-station"]', resumeApp.playerDialog);
      assertTenSecPrep(resumeApp, '5. resumeSessionFromDraft -> start-station');
    } finally {
      resumeApp.cleanup();
    }
  });

  // ==========================================================================
  // F5: Headless Blender 3D Animations & WebGL Viewer (6 tests)
  // ==========================================================================

  it('F5.T1.1 — verifies headless Blender pipeline artifacts (tools/blender/) and motions3d.mjs 100% coverage', async () => {
    const blenderDir = path.join(PROJECT_ROOT, 'tools', 'blender');
    assert.equal(existsSync(blenderDir), true, 'tools/blender/ directory must exist');
    const pyFiles = readdirSync(blenderDir).filter((f) => f.endsWith('.py'));
    assert.ok(pyFiles.length >= 2, 'tools/blender/ must contain Python rig/motion/export scripts');

    const rendersDir = path.join(blenderDir, 'renders');
    assert.equal(existsSync(rendersDir), true, 'tools/blender/renders/ verification directory must exist');
    const renderPngs = readdirSync(rendersDir).filter((f) => f.endsWith('.png'));
    assert.ok(renderPngs.length >= 1, 'tools/blender/renders/ must include rendered verification PNG frames');

    const motionsPath = path.join(PROJECT_ROOT, 'motions3d.mjs');
    assert.equal(existsSync(motionsPath), true, 'motions3d.mjs must exist');
    const mod = await import(pathToFileURL(motionsPath).href);
    assert.ok(typeof mod.MOTIONS_3D_VERSION === 'string' && mod.MOTIONS_3D_VERSION.length > 0);
    assert.ok(mod.MOTIONS_3D && typeof mod.MOTIONS_3D === 'object');

    const validViews = new Set(['side', 'front', 'oblique', 'back', 'hand']);
    const validSurfaces = new Set(['floor', 'bar', 'board', 'wall', 'box', 'none']);

    const { ids } = loadMotionIds();
    for (const id of ids) {
      const track = mod.MOTIONS_3D[id];
      assert.ok(track, `MOTIONS_3D missing active exercise ${id}`);
      assert.ok(typeof track.label === 'string' && track.label.length > 0, `invalid label on ${id}`);
      assert.equal(typeof track.once, 'boolean', `missing boolean once on ${id}`);
      assert.ok(validViews.has(track.view), `invalid view ${track.view} on ${id}`);
      assert.ok(validSurfaces.has(track.surface), `invalid surface ${track.surface} on ${id}`);
      assert.ok(Array.isArray(track.times) && track.times.length >= 2, `invalid times on ${id}`);
      assert.equal(track.times[0], 0, `times[0] must be 0 on ${id}`);
      assert.equal(track.times.at(-1), 1, `times.at(-1) must be 1 on ${id}`);
      assert.ok(Array.isArray(track.frames) && track.frames.length === track.times.length, `frame/time mismatch on ${id}`);
      assert.ok(Number.isFinite(track.seconds) && track.seconds > 0, `invalid seconds on ${id}`);

      if (track.view !== 'hand') {
        for (const frame of track.frames) {
          const joints = extractTrackJoints(frame);
          assert.equal(joints.length, 17, `Contract #3 requires 17-joint frames on ${id}`);
          assert.ok(
            joints.every((j) => Array.isArray(j) && j.length === 3 && j.every(Number.isFinite)),
            `non-finite joint tuple on ${id}`,
          );
        }
      }

      if (id === 'board-hang' || id.startsWith('bm-') || id.includes('pinch')) {
        assert.ok(track.gripDetail && typeof track.gripDetail === 'object', `missing gripDetail on ${id}`);
        assert.ok(typeof track.gripDetail.holdType === 'string' && track.gripDetail.holdType.length > 0, `missing gripDetail.holdType on ${id}`);
        assert.ok(
          Array.isArray(track.gripDetail.fingerCurl) &&
            track.gripDetail.fingerCurl.length === 4 &&
            track.gripDetail.fingerCurl.every(Number.isFinite),
          `invalid gripDetail.fingerCurl on ${id}`,
        );
        assert.ok(track.gripDetail.thumbPos !== undefined, `missing gripDetail.thumbPos on ${id}`);
        assert.ok(Number.isFinite(track.gripDetail.wristAngle), `invalid gripDetail.wristAngle on ${id}`);
      }

      // Verify viewer3d.mjs demoMotion3D(id) consumes MOTIONS_3D[id] natively
      const m = demoMotion3D(id);
      assert.ok(m, `demoMotion3D missing ${id}`);
      assert.equal(m.label, track.label, `demoMotion3D label mismatch on ${id}`);
      assert.equal(m.seconds, track.seconds, `demoMotion3D seconds mismatch on ${id}`);
      assert.equal(m.once, track.once, `demoMotion3D once mismatch on ${id}`);
      if (track.gripDetail) {
        assert.deepEqual(m.gripDetail, track.gripDetail, `demoMotion3D gripDetail mismatch on ${id}`);
      }
      if (!m.fingers && track.view !== 'hand') {
        const joints0 = extractTrackJoints(track.frames[0]);
        const pose0 = m.at(0);
        for (let axis = 0; axis < 3; axis++) {
          assert.ok(Math.abs(pose0[0][0][axis] - joints0[0][axis]) < 1e-2, `demoMotion3D shoulderL mismatch on ${id}`);
          assert.ok(Math.abs(pose0[1][0][axis] - joints0[6][axis]) < 1e-2, `demoMotion3D hipL mismatch on ${id}`);
        }
        const midIdx = Math.max(1, Math.floor(track.times.length / 2));
        const jointsMid = extractTrackJoints(track.frames[midIdx]);
        const poseMid = m.at(track.times[midIdx] * track.seconds);
        for (let axis = 0; axis < 3; axis++) {
          assert.ok(Math.abs(poseMid[0][0][axis] - jointsMid[0][axis]) < 1e-2, `demoMotion3D mid shoulderL mismatch on ${id}`);
          assert.ok(Math.abs(poseMid[1][0][axis] - jointsMid[6][axis]) < 1e-2, `demoMotion3D mid hipL mismatch on ${id}`);
          assert.ok(Math.abs(poseMid[2][0][axis] - jointsMid[3][axis]) < 1e-2, `demoMotion3D mid shoulderR mismatch on ${id}`);
          assert.ok(Math.abs(poseMid[3][0][axis] - jointsMid[10][axis]) < 1e-2, `demoMotion3D mid hipR mismatch on ${id}`);
        }
        const prevIdx = midIdx - 1;
        const tBlend = (track.times[prevIdx] + track.times[midIdx]) / 2;
        const jointsPrev = extractTrackJoints(track.frames[prevIdx]);
        const poseBlend = m.at(tBlend * track.seconds);
        for (let axis = 0; axis < 3; axis++) {
          const expShoulderL = (jointsPrev[0][axis] + jointsMid[0][axis]) / 2;
          const expHipL = (jointsPrev[6][axis] + jointsMid[6][axis]) / 2;
          assert.ok(Math.abs(poseBlend[0][0][axis] - expShoulderL) < 1e-2, `demoMotion3D blend shoulderL mismatch on ${id}`);
          assert.ok(Math.abs(poseBlend[1][0][axis] - expHipL) < 1e-2, `demoMotion3D blend hipL mismatch on ${id}`);
        }
      }
    }
  });

  it('F5.T1.2 — enforces finite, non-planar, grounded 3D motion and constant bone lengths (<8% drift) for all active IDs', () => {
    const { ids } = loadMotionIds();
    for (const id of ids) {
      const kin = measure3DKinematics(id);
      assert.ok(kin, `demoMotion3D missing for ${id}`);
      assert.equal(kin.allFinite, true, `non-finite joint coordinates in ${id}`);
      assert.ok(kin.distinctPoses > 1, `static pose in ${id}`);
      assert.equal(kin.hasVolume, true, `planar/degenerate 3D pose in ${id}`);
      assert.ok(kin.minY >= 0, `below-floor joint penetration (minY=${kin.minY}) in ${id}`);
      if (!kin.motion.fingers) {
        assert.ok(
          kin.maxBoneDiff < 0.08,
          `limb/torso bone length distortion ${(kin.maxBoneDiff * 100).toFixed(1)}% >= 8% in ${id}`,
        );
      } else {
        assert.ok(
          kin.maxBoneDiff < 0.08,
          `finger segment distortion ${(kin.maxBoneDiff * 100).toFixed(1)}% in ${id}`,
        );
      }
    }

    // Verify all bar exercises keep wrists attached <= 1.5u to bar grips across all cycle samples
    const barIds = [
      'scapular-pull-up', 'strict-pull-up', 'recruitment-pull', 'lock-off-pull-up',
      'frenchies', 'hanging-knee-to-bar', 'bar-dip', 'archer-pull-up', 'explosive-pull-up',
    ];
    for (const barId of barIds) {
      const m = demoMotion3D(barId);
      const start = m.at(0);
      const gripL = start[0][2];
      const gripR = start[2][2];
      const barY = barId === 'bar-dip' ? 100 : 145;
      assert.ok(Math.abs(gripL[1] - barY) <= 1.5 && Math.abs(gripR[1] - barY) <= 1.5, `${barId} start wrists off bar`);
      const totalSpan = barId === 'archer-pull-up' ? m.seconds * 2 : m.seconds;
      for (let i = 0; i <= 40; i++) {
        const p = m.at((totalSpan * i) / 40);
        const dL = Math.hypot(p[0][2][0] - gripL[0], p[0][2][1] - gripL[1], p[0][2][2] - gripL[2]);
        const dR = Math.hypot(p[2][2][0] - gripR[0], p[2][2][1] - gripR[1], p[2][2][2] - gripR[2]);
        assert.ok(dL <= 1.5 && dR <= 1.5, `${barId} sample ${i} wrist drift dL=${dL.toFixed(2)}, dR=${dR.toFixed(2)} > 1.5`);
      }
    }
  });

  it('F5.T1.3 — ensures non-assisted Beastmaker hangs stay genuinely off the floor with distinct motion vectors', () => {
    const { ids } = loadMotionIds();
    const warmupHangIds = new Set(
      buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7a')[0]
        .exercises.filter((e) => getExerciseById(e.id)?.isHang)
        .map((e) => e.id),
    );
    const easyHangIds = new Set(
      buildSession('climb', 45, ['bm2000'], 'floor', 'classic', 'easy', 'a', '6a')[1]
        .exercises.filter((e) => getExerciseById(e.id)?.isHang)
        .map((e) => e.id),
    );
    const assisted = new Set(['bm-ramp-hang', 'board-hang', ...warmupHangIds, ...easyHangIds]);
    const bmTrueHangs = ids.filter((id) => id.startsWith('bm-') && !assisted.has(id));
    assert.ok(bmTrueHangs.length >= 10);

    const signatures = new Set();
    for (const id of bmTrueHangs) {
      const kin = measure3DKinematics(id);
      assert.ok(kin.minToeY > 8, `${id} feet touch floor (minToeY=${kin.minToeY})`);
      signatures.add(JSON.stringify(kin.poses.map((p) => p.slice(0, 4))));
    }
    assert.ok(signatures.size >= bmTrueHangs.length - 1, 'Beastmaker hangs should show distinct 3D kinematics');
  });

  it('F5.T1.4 — renders accurate 3D equipment props across boards, bars, walls, and all pinch drills', () => {
    const { ids } = loadMotionIds();
    const catalog = getExerciseCatalog();
    const bmIds = ids.filter((id) => getExerciseById(id)?.isHang);
    const pinchIds = ids.filter((id) => id.includes('pinch'));
    const barEx = catalog.find((e) => e.gear === 'Pull-up bar');
    const wallEx = catalog.find((e) => e.gear === 'Clear wall');
    assert.ok(bmIds.length >= 10 && pinchIds.length >= 1 && barEx && wallEx);

    for (const id of bmIds) {
      const gl = createWebGLHarness({ reduce: true });
      const cleanup = mountDemo3D(gl.container, id);
      assert.equal(typeof cleanup, 'function');
      const hasBoard = gl.draws.some(
        (d) =>
          d.mesh === 'box' &&
          d.center[1] > 100 &&
          d.radii[0] >= 35 &&
          d.radii[0] <= 65 &&
          d.radii[1] >= 6 &&
          d.radii[1] <= 18,
      );
      assert.equal(hasBoard, true, `missing 3D Beastmaker board on ${id}`);
      cleanup();
    }

    for (const id of pinchIds) {
      const gl = createWebGLHarness({ reduce: true });
      const cleanup = mountDemo3D(gl.container, id);
      assert.equal(typeof cleanup, 'function');
      const hasPinchBlock = gl.draws.some(
        (d) =>
          d.mesh === 'box' &&
          d.center[1] > 5 &&
          Math.max(...d.radii) <= 15 &&
          Math.min(...d.radii) >= 1.5,
      );
      assert.equal(hasPinchBlock, true, `missing 3D pinch block prop on ${id}`);
      cleanup();
    }

    const barGl = createWebGLHarness({ reduce: true });
    const barCleanup = mountDemo3D(barGl.container, barEx.id);
    assert.ok(
      barGl.draws.some((d) => d.mesh === 'box' && d.radii[1] >= 45 && d.center[1] >= 50),
      `missing pull-up bar prop on ${barEx.id}`,
    );
    barCleanup();

    const wallGl = createWebGLHarness({ reduce: true });
    const wallCleanup = mountDemo3D(wallGl.container, wallEx.id);
    assert.ok(
      wallGl.draws.some(
        (d) =>
          d.mesh === 'box' &&
          d.radii[1] >= 50 &&
          Math.min(d.radii[0], d.radii[2]) <= 10 &&
          Math.max(d.radii[0], d.radii[2]) >= 25,
      ),
      `missing wall prop on ${wallEx.id}`,
    );
    wallCleanup();
  });

  it('F5.T1.5 — mounts WebGL scene with interactive orbit, reset, drag, playback, and clean disposal', () => {
    const sampleId = loadMotionIds().ids[0];
    const gl = createWebGLHarness({ reduce: false });
    const cleanup = mountDemo3D(gl.container, sampleId);
    assert.equal(typeof cleanup, 'function');
    const [canvas, controls] = gl.container.childNodes[0].childNodes;
    const [, reset, playback] = controls.childNodes;
    const initialCam = gl.draws.at(-1).camera;

    assert.equal(gl.event(canvas, 'keydown', { key: 'ArrowLeft' }), false);
    assert.notDeepEqual(gl.draws.at(-1).camera, initialCam);

    gl.event(reset, 'click');
    assert.deepEqual(gl.draws.at(-1).camera, initialCam);

    const beforeTick = gl.draws.length;
    gl.tick(100);
    gl.tick(200);
    assert.ok(gl.draws.length > beforeTick);

    gl.event(playback, 'click');
    assert.equal(playback.textContent, 'Play');
    assert.equal(gl.pending.size, 0);

    cleanup();
    assert.equal(gl.pending.size, 0);
  });

  it('F5.T1.6 — preserves 2D SVG parity (demoSVG + boardGuideSVG) and restores fallback on webglcontextlost', () => {
    const { ids } = loadMotionIds();
    for (const id of ids) {
      const svg = demoSVG(id);
      assert.match(svg, /<g data-demo-still="">/);
      assert.match(svg, /<g data-demo-motion="">/);
      assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    }

    const b1 = boardGuideSVG('1000', 'large-edge', { interactive: true });
    const b2 = boardGuideSVG('2000', 'sloper-45', { interactive: true });
    assert.match(b1, /data-board-model="1000"/);
    assert.match(b2, /data-board-model="2000"/);
    assert.match(b1, /bm-hold-hit/);

    const gl = createWebGLHarness();
    mountDemo3D(gl.container, ids[0]);
    gl.event(gl.container.childNodes[0].childNodes[0], 'webglcontextlost');
    assert.deepEqual(gl.container.childNodes, [gl.svg]);
    assert.equal(gl.pending.size, 0);
  });

  it('F5.T1.7 — Named Defect 1: enforces anatomical knee flexion, sagittal alignment, and floor hand clearance in push-ups, planks, burpees & climbers', () => {
    const pushPlankIds = [
      'scapular-push-up',
      'push-up',
      'tempo-push-up',
      'archer-push-up',
      'pseudo-planche-push-up',
      'forearm-plank',
      'hardstyle-plank',
      'burpee',
      'sprawl-jump',
      'step-back-burpee',
      'slow-mountain-climber',
      'mountain-climber-sprint',
    ];
    const failures = [];
    for (const id of pushPlankIds) {
      const r = measureAnatomicalRubric(id);
      assert.ok(r && !r.fingers, `missing 3D rubric for ${id}`);
      if (r.worstNegSin < -0.12) {
        failures.push(`${id}: backward knee hyperextension (worstNegSin=${r.worstNegSin.toFixed(3)}, deg=${r.worstHyperextDeg.toFixed(1)}°)`);
      }
      if (r.maxStraightLegSplay > 6.0) {
        failures.push(`${id}: straight-leg lateral knee splay ${r.maxStraightLegSplay.toFixed(2)}u > 6.0u`);
      }
      if (r.maxLateralSplay > 10.0) {
        failures.push(`${id}: dynamic lateral knee splay ${r.maxLateralSplay.toFixed(2)}u > 10.0u`);
      }
      if (r.minHandY > 5.5) {
        failures.push(`${id}: hands fail to ground on mat (minHandY=${r.minHandY.toFixed(2)} > 5.5)`);
      }
      if (r.minWristY < 3.5) {
        failures.push(`${id}: floor hand clipping (minWristY=${r.minWristY.toFixed(2)} < 3.5)`);
      }
    }

    const scap = measureAnatomicalRubric('scapular-push-up');
    if (scap.maxElbow > 18) {
      failures.push(`scapular-push-up: elbows must stay straight (maxElbow=${scap.maxElbow.toFixed(1)}° > 18°)`);
    }
    if (scap.chestExcursion < 3.0) {
      failures.push(`scapular-push-up: insufficient scapular chest excursion (${scap.chestExcursion.toFixed(2)}u < 3.0u)`);
    }

    assert.equal(failures.length, 0, `Named Defect 1 violations:\n  ${failures.join('\n  ')}`);
  });

  it('F5.T1.8 — Named Defect 2: positions all 16 Beastmaker exercises on +Z front side facing unobstructed holds', () => {
    const { ids } = loadMotionIds();
    const bmIds = ids.filter((id) => id === 'board-hang' || id.startsWith('bm-'));
    assert.equal(bmIds.length, 16, `expected 16 Beastmaker IDs, got ${bmIds.length}`);

    const failures = [];
    for (const id of bmIds) {
      const r = measureAnatomicalRubric(id);
      assert.ok(r && !r.fingers, `missing 3D rubric for ${id}`);
      if (r.minPelvisZ <= 14.2) failures.push(`${id}: pelvis behind/inside board (minPelvisZ=${r.minPelvisZ.toFixed(2)} <= 14.2)`);
      if (r.minChestZ <= 14.2) failures.push(`${id}: chest behind/inside board (minChestZ=${r.minChestZ.toFixed(2)} <= 14.2)`);
      if (r.minHeadZ <= 14.2) failures.push(`${id}: head behind/inside board (minHeadZ=${r.minHeadZ.toFixed(2)} <= 14.2)`);
      if (r.maxCfZ > -0.5) failures.push(`${id}: not facing -Z board holds (maxCfZ=${r.maxCfZ.toFixed(2)} > -0.5)`);
      if (r.minShoulderChirality < 0.3) failures.push(`${id}: inverted L/R shoulder chirality (${r.minShoulderChirality.toFixed(2)} < 0.3)`);
      if (r.minArmCrossDot < -20) failures.push(`${id}: crossed arms (${r.minArmCrossDot.toFixed(1)} < -20)`);

      if (id === 'bm-one-arm-hang') {
        const allTracksGripOneArm = r.tracks.every((tr) => {
          const leftGrips = tr.minWristZL >= 12.5 && tr.maxWristZL <= 16.5 && tr.minWristLY >= 138;
          const rightGrips = tr.minWristZR >= 12.5 && tr.maxWristZR <= 16.5 && tr.minWristRY >= 138;
          return leftGrips || rightGrips;
        });
        if (!allTracksGripOneArm) {
          failures.push(`${id}: working wrist off front hold on track (tracks=${JSON.stringify(r.tracks.map((tr) => ({ lZ: [tr.minWristZL, tr.maxWristZL], rZ: [tr.minWristZR, tr.maxWristZR], lY: tr.minWristLY, rY: tr.minWristRY })))})`);
        }
      } else if (r.minWristZ < 12.5 || r.maxWristZ > 16.5) {
        failures.push(`${id}: wrists outside front hold Z [12.5, 16.5] (got [${r.minWristZ.toFixed(2)}, ${r.maxWristZ.toFixed(2)}])`);
      }

      const props = inspectBoardProps(id);
      assert.ok(props && props.slab && props.rail, `missing Beastmaker slab/rail on ${id}`);
      if (props.slabFrontZ > 14.25) failures.push(`${id}: slabFrontZ=${props.slabFrontZ} > 14.25`);
      if (props.railMaxZ > 14.0) failures.push(`${id}: lower rail occludes holds (railMaxZ=${props.railMaxZ.toFixed(2)} > 14.0)`);
      if (props.holds.length < 1 || props.curlIndicators.length < 4) {
        failures.push(`${id}: missing holds (${props.holds.length}) or curlIndicators (${props.curlIndicators.length})`);
      }

      if (id === 'board-hang' || id === 'bm-ramp-hang') {
        if (r.minFootY > 5) failures.push(`${id}: assisted hang must keep feet on floor (minFootY=${r.minFootY.toFixed(2)} > 5)`);
      } else if (r.minFootY <= 5) {
        failures.push(`${id}: unassisted hang touches floor (minFootY=${r.minFootY.toFixed(2)} <= 5)`);
      }
    }

    const ramp = measureAnatomicalRubric('bm-ramp-hang');
    if (ramp.chestExcursion < 4.0 && ramp.pelvisExcursion < 3.0) {
      failures.push(`bm-ramp-hang: insufficient progressive engagement (chest=${ramp.chestExcursion.toFixed(2)}, pelvis=${ramp.pelvisExcursion.toFixed(2)})`);
    }

    assert.equal(failures.length, 0, `Named Defect 2 violations:\n  ${failures.join('\n  ')}`);
  });

  it('F5.T1.9 — Full-Catalog 3-Point Rubric: joint ranges, apparatus/floor contact, and exercise cue fidelity', () => {
    const { ids } = loadMotionIds();
    assert.equal(ids.length, getExerciseCatalog().length);
    assert.ok(ids.length >= 141);
    const failures = [];

    const headClearIds = new Set([
      'wall-hspu', 'pike-push-up', 'push-up', 'tempo-push-up',
      'archer-push-up', 'pseudo-planche-push-up', 'burpee',
    ]);
    const strictSagittalPlankIds = new Set([
      'prone-w-pull', 'prone-t-raise', 'scapular-push-up', 'push-up',
      'tempo-push-up', 'pseudo-planche-push-up', 'forearm-plank', 'hardstyle-plank',
      'slow-mountain-climber', 'mountain-climber-sprint',
    ]);
    const ankleSinExemptIds = new Set(['wall-handstand', '90-to-90']);
    const elbowSignIds = new Set([
      'push-up', 'tempo-push-up', 'pseudo-planche-push-up', 'archer-push-up', 'scapular-push-up',
      'pike-push-up', 'pike-shoulder-tap', 'forearm-plank', 'hardstyle-plank', 'bench-dip',
      'db-bench-press', 'db-incline-press', 'db-floor-press', 'db-row', 'db-chest-supported-row',
      'kb-row', 'band-row', 'pulley-cable-row', 'pulley-lat-pulldown', 'strict-pull-up',
      'chin-up', 'lock-off-pull-up', 'frenchies', 'explosive-pull-up', 'bodyweight-squat', 'jump-squat',
    ]);
    const elbowUpIds = new Set([
      'push-up', 'tempo-push-up', 'pseudo-planche-push-up',
      'forearm-plank', 'hardstyle-plank', 'db-bench-press', 'db-incline-press', 'db-floor-press',
    ]);
    const propDistIds = new Set([
      'pinch-lift', 'pinch-hold', 'plate-pinch', 'plate-sit-up', 'dumbbell-crunch',
    ]);

    for (const id of ids) {
      const r = measureAnatomicalRubric(id);
      assert.ok(r, `missing rubric evaluation for ${id}`);
      if (r.fingers) continue;

      // Point 1: Anatomical Joint Ranges
      if (!r.motionAtFinite) failures.push(`${id}: non-finite demoMotion3D.at() output`);
      if (r.worstNegSin < -0.12) {
        failures.push(`${id}: backward knee bend (worstNegSin=${r.worstNegSin.toFixed(3)}, deg=${r.worstHyperextDeg.toFixed(1)}°)`);
      }
      if (r.minAnkleDeg < 38) {
        failures.push(`${id}: collapsed ankle angle (minAnkleDeg=${r.minAnkleDeg.toFixed(1)}° < 38°)`);
      }
      if (!ankleSinExemptIds.has(id) && r.maxAnkleSin > 0.25) {
        failures.push(`${id}: inverted foot orientation (maxAnkleSin=${r.maxAnkleSin.toFixed(3)} > 0.25)`);
      }
      if (r.minTorsoLen < 38 || r.maxTorsoLen > 48) {
        failures.push(`${id}: abnormal torso length ([${r.minTorsoLen.toFixed(2)}, ${r.maxTorsoLen.toFixed(2)}] outside [38, 48])`);
      }
      if (Math.max(r.maxShoulderToWristL, r.maxShoulderToWristR) > 52) {
        failures.push(`${id}: arm reach exceeds 52u (L=${r.maxShoulderToWristL.toFixed(2)}, R=${r.maxShoulderToWristR.toFixed(2)})`);
      }
      if (elbowSignIds.has(id) && r.maxElbowSinLat > 0.15) {
        failures.push(`${id}: inverted elbow hinge (maxElbowSinLat=${r.maxElbowSinLat.toFixed(3)} > 0.15)`);
      }
      if (elbowUpIds.has(id) && r.maxElbowBendUp > 0.0) {
        failures.push(`${id}: elbow bends upward toward head (maxElbowBendUp=${r.maxElbowBendUp.toFixed(3)} > 0.0)`);
      }
      if (propDistIds.has(id) && r.maxWristToPropDist > 11.5) {
        failures.push(`${id}: wrist detached from prop (maxWristToPropDist=${r.maxWristToPropDist.toFixed(2)} > 11.5)`);
      }
      if (id === 'pulley-lat-pulldown' && (r.maxWristY < 120 || r.maxWristY > 145 || r.midWristZMax > 18 || r.midWristZMin < 4)) {
        failures.push(`${id}: pulley lat bar wrists out of bounds (maxWristY=${r.maxWristY.toFixed(2)}, midWristZ=[${r.midWristZMin.toFixed(2)}, ${r.midWristZMax.toFixed(2)}])`);
      }
      if (id === 'pulley-cable-row' && (r.minWristY < 36 || r.maxWristY > 54 || Math.abs(r.midWristZMin) > 3 || Math.abs(r.midWristZMax) > 3)) {
        failures.push(`${id}: pulley cable row wrists out of bounds (wristY=[${r.minWristY.toFixed(2)}, ${r.maxWristY.toFixed(2)}], midWristZ=[${r.midWristZMin.toFixed(2)}, ${r.midWristZMax.toFixed(2)}])`);
      }
      if (r.maxLateralSplay > 10.0) {
        failures.push(`${id}: lateral knee splay ${r.maxLateralSplay.toFixed(2)}u > 10.0u`);
      }
      if (strictSagittalPlankIds.has(id) && r.maxStraightLegSplay > 6.0) {
        failures.push(`${id}: sagittal straight-leg knee splay ${r.maxStraightLegSplay.toFixed(2)}u > 6.0u`);
      }
      if (r.minShoulderChirality < 0.3) {
        failures.push(`${id}: shoulder chirality ${r.minShoulderChirality.toFixed(2)} < 0.3`);
      }
      if (id !== 'pike-shoulder-tap' && r.minArmCrossDot < -20) {
        failures.push(`${id}: crossed arms ${r.minArmCrossDot.toFixed(1)} < -20`);
      }
      if (r.minLegCrossDot < -15) {
        failures.push(`${id}: crossed legs ${r.minLegCrossDot.toFixed(1)} < -15`);
      }
      if (headClearIds.has(id) && r.minHeadY < 11.0) {
        failures.push(`${id}: head clips floor (minHeadY=${r.minHeadY.toFixed(2)} < 11.0)`);
      }
    }

    // Point 2: Apparatus & Floor Contact
    for (const pid of ['pike-push-up', 'pike-shoulder-tap']) {
      const r = measureAnatomicalRubric(pid);
      if (r.minHandY > 8.0 || r.minFootY > 8.0) {
        failures.push(`${pid}: must ground hands & feet (minHandY=${r.minHandY.toFixed(2)}, minFootY=${r.minFootY.toFixed(2)})`);
      }
    }
    {
      const whs = measureAnatomicalRubric('wall-handstand');
      if (whs.maxX > 48.5) failures.push(`wall-handstand: wall penetration maxX=${whs.maxX.toFixed(2)} > 48.5`);
      if (whs.maxInvertedKneeFlexFirstHalf > 20) failures.push(`wall-handstand: inverted knees bent (${whs.maxInvertedKneeFlexFirstHalf.toFixed(1)}° > 20°)`);

      const whspu = measureAnatomicalRubric('wall-hspu');
      if (whspu.maxX > 48.5) failures.push(`wall-hspu: wall penetration maxX=${whspu.maxX.toFixed(2)} > 48.5`);
      if (whspu.maxInvertedKneeFlex > 20) failures.push(`wall-hspu: inverted knees bent (${whspu.maxInvertedKneeFlex.toFixed(1)}° > 20°)`);

      const wshift = measureAnatomicalRubric('wall-handstand-shift');
      if (wshift.minZ < -25.5) failures.push(`wall-handstand-shift: back wall penetration minZ=${wshift.minZ.toFixed(2)} < -25.5`);
      if (wshift.maxInvertedKneeFlex > 25) failures.push(`wall-handstand-shift: inverted knees bent (${wshift.maxInvertedKneeFlex.toFixed(1)}° > 25°)`);
    }
    {
      const spu = measureAnatomicalRubric('scapular-pull-up');
      if (spu.minFootY < 18.0 || spu.minFootY > 22.0) {
        failures.push(`scapular-pull-up: feet must rest on step box y~19 (minFootY=${spu.minFootY.toFixed(2)})`);
      }
      if (spu.maxElbow > 18) failures.push(`scapular-pull-up: elbows must stay straight (maxElbow=${spu.maxElbow.toFixed(1)}° > 18°)`);
      if (spu.chestExcursion < 3.0) failures.push(`scapular-pull-up: chest excursion ${spu.chestExcursion.toFixed(2)}u < 3.0u`);
    }
    {
      const dip = measureAnatomicalRubric('bar-dip');
      if (Math.max(Math.abs(dip.minPelvisX), Math.abs(dip.maxPelvisX), Math.abs(dip.minChestX), Math.abs(dip.maxChestX)) > 6) {
        failures.push(`bar-dip: torso not centered between parallel bars (pelvisX=[${dip.minPelvisX.toFixed(2)}, ${dip.maxPelvisX.toFixed(2)}], chestX=[${dip.minChestX.toFixed(2)}, ${dip.maxChestX.toFixed(2)}])`);
      }
      if (dip.minWristX > -20 || dip.maxWristX < 20) {
        failures.push(`bar-dip: hands not on left/right parallel bars (wristX=[${dip.minWristX.toFixed(2)}, ${dip.maxWristX.toFixed(2)}])`);
      }
      if (dip.minShMinusElbY >= 0) failures.push(`bar-dip: shoulders must drop below elbows at bottom (minShMinusElbY=${dip.minShMinusElbY.toFixed(2)})`);
      if (dip.minElbow > 18) failures.push(`bar-dip: top lockout elbow flex ${dip.minElbow.toFixed(1)}° > 18°`);
    }
    {
      const cop = measureAnatomicalRubric('copenhagen-plank');
      if (cop.maxKneeFlex > 25) failures.push(`copenhagen-plank: straight-leg plank knees bent (${cop.maxKneeFlex.toFixed(1)}° > 25°)`);
      if (cop.maxFootY < 27.5) failures.push(`copenhagen-plank: top foot not on step box (maxFootY=${cop.maxFootY.toFixed(2)} < 27.5)`);
    }
    {
      const ob = measureAnatomicalRubric('open-book');
      if (ob.openBookKneeDeltaZ < 4.0) failures.push(`open-book: knees must bend forward +Z (deltaZ=${ob.openBookKneeDeltaZ.toFixed(2)} < 4.0)`);
      if (ob.openBookAnkleDeltaZ > -2.0) failures.push(`open-book: ankles must tuck behind knees -Z (deltaZ=${ob.openBookAnkleDeltaZ.toFixed(2)} > -2.0)`);
    }

    // Point 3: Cue Fidelity
    {
      const hkb = measureAnatomicalRubric('hanging-knee-to-bar');
      if (hkb.maxKneeY < 115) failures.push(`hanging-knee-to-bar: knees must raise toward bar (maxKneeY=${hkb.maxKneeY.toFixed(2)} < 115)`);

      for (const aid of ['archer-pull-up', 'archer-push-up']) {
        const ar = measureAnatomicalRubric(aid);
        if (ar.minOffArmElbowAtPeak > 20) {
          failures.push(`${aid}: off-arm must stay straight at peak (${ar.minOffArmElbowAtPeak.toFixed(1)}° > 20°)`);
        }
      }

      const vup = measureAnatomicalRubric('v-up');
      if (vup.maxKneeFlex > 20) failures.push(`v-up: legs must stay straight (maxKneeFlex=${vup.maxKneeFlex.toFixed(1)}° > 20°)`);
      if (vup.minPeakWristToToeDist > 18) failures.push(`v-up: wrists must reach toes at peak (dist=${vup.minPeakWristToToeDist.toFixed(1)} > 18)`);

      const lsit = measureAnatomicalRubric('l-sit-hold');
      if (lsit.minWristY > 6.0) failures.push(`l-sit-hold: palms must stay grounded (minWristY=${lsit.minWristY.toFixed(2)} > 6.0)`);
      if (lsit.maxKneeFlex > 20) failures.push(`l-sit-hold: legs must stay straight (maxKneeFlex=${lsit.maxKneeFlex.toFixed(1)}° > 20°)`);
      if (lsit.minFootY < 8.0) failures.push(`l-sit-hold: feet must lift off mat (minFootY=${lsit.minFootY.toFixed(2)} < 8.0)`);
    }

    assert.equal(failures.length, 0, `Full-Catalog 3-Point Rubric violations (${failures.length}):\n  ${failures.join('\n  ')}`);
  });

  it('F5.T1.10 — M1 Bench Pad Surface Clearances & Angle Alignment across all 8 bench exercises', () => {
    const benchSupineProne = [
      'db-bench-press',
      'db-incline-press',
      'db-chest-supported-row',
      'bench-dragon-flag',
      'bench-reverse-crunch',
      'decline-bench-crunch',
    ];
    const angledBenches = new Set([
      'db-incline-press',
      'db-chest-supported-row',
      'bench-reverse-crunch',
      'decline-bench-crunch',
    ]);
    const failures = [];

    for (const id of benchSupineProne) {
      const cl = measureApparatusClearance(id);
      assert.ok(cl && cl.padCount >= 1 && cl.padBasisFinite, `missing/invalid bench pad geometry on ${id}`);
      if (cl.pelvisPadSamples === 0 || !Number.isFinite(cl.minPelvisClearance) || cl.minPelvisClearance < 8.5) {
        failures.push(`${id}: pelvis sinks or misses bench pad (samples=${cl.pelvisPadSamples}, minPelvisClearance=${cl.minPelvisClearance.toFixed(2)}u < 8.5u)`);
      }
      const minChestReq = id === 'bench-dragon-flag' ? 6.0 : 8.5;
      if (cl.chestPadSamples === 0 || !Number.isFinite(cl.minChestClearance) || cl.minChestClearance < minChestReq) {
        failures.push(`${id}: chest sinks or misses bench pad (samples=${cl.chestPadSamples}, minChestClearance=${cl.minChestClearance.toFixed(2)}u < ${minChestReq}u)`);
      }
      if (angledBenches.has(id) && (!Number.isFinite(cl.maxPadSpineSlopeCos) || cl.maxPadSpineSlopeCos < 0.85)) {
        failures.push(`${id}: bench pad slope misaligned with torso (cos=${cl.maxPadSpineSlopeCos.toFixed(2)} < 0.85)`);
      }
      if (
        (id === 'bench-dragon-flag' || id === 'bench-reverse-crunch') &&
        (cl.wristPadSamples === 0 || !Number.isFinite(cl.minWristOverPad) || cl.minWristOverPad < -4.0 || cl.maxWristOverPad > 3.0)
      ) {
        failures.push(`${id}: braced wrists detached from bench pad (samples=${cl.wristPadSamples}, [${cl.minWristOverPad.toFixed(2)}, ${cl.maxWristOverPad.toFixed(2)}])`);
      }
    }

    const thrust = measureApparatusClearance('bench-hip-thrust');
    assert.ok(thrust && thrust.padCount >= 1 && thrust.padBasisFinite, 'missing/invalid bench pad geometry on bench-hip-thrust');
    if (thrust.chestPadSamples === 0 || !Number.isFinite(thrust.minChestClearance) || thrust.minChestClearance < 8.5) {
      failures.push(`bench-hip-thrust: upper back sinks or misses bench pad (samples=${thrust.chestPadSamples}, minChestClearance=${thrust.minChestClearance.toFixed(2)}u < 8.5u)`);
    }
    if (thrust.wristPadSamples === 0 || !Number.isFinite(thrust.minWristOverPad) || thrust.minWristOverPad < 0.0 || thrust.maxWristOverPad > 6.0) {
      failures.push(`bench-hip-thrust: wrists detached from bench top edge (samples=${thrust.wristPadSamples}, [${thrust.minWristOverPad.toFixed(2)}, ${thrust.maxWristOverPad.toFixed(2)}])`);
    }

    const dip = measureApparatusClearance('bench-dip');
    assert.ok(dip && dip.padCount >= 1 && dip.padBasisFinite, 'missing/invalid bench pad geometry on bench-dip');
    if (dip.wristPadSamples === 0 || !Number.isFinite(dip.minWristOverPad) || dip.minWristOverPad < -1.0 || dip.maxWristOverPad > 7.5) {
      failures.push(`bench-dip: wrists misaligned with bench top edge (samples=${dip.wristPadSamples}, [${dip.minWristOverPad.toFixed(2)}, ${dip.maxWristOverPad.toFixed(2)}])`);
    }

    assert.equal(failures.length, 0, `M1 Bench Clearance violations:\n  ${failures.join('\n  ')}`);
  });

  it('F5.T1.11 — M1 Prop Rendering across kettlebell, dumbbell, plate, pulley, band, and pinch exercises', () => {
    const propExerciseIds = [
      'band-row',
      'pinch-lift',
      'plate-sit-up',
      'dumbbell-crunch',
      'kb-swing',
      'kb-goblet-squat',
      'kb-row',
      'db-split-squat',
      'db-row',
      'db-floor-press',
      'plate-goblet-squat',
      'plate-halo',
      'pulley-lat-pulldown',
      'pulley-cable-row',
    ];
    const missing = [];
    for (const id of propExerciseIds) {
      const gl = createWebGLHarness({ reduce: true });
      const cleanup = mountDemo3D(gl.container, id);
      assert.equal(typeof cleanup, 'function', `mountDemo3D failed on ${id}`);
      const propBoxes = gl.draws.filter((d) => d.mesh === 'box' && d.center[1] > 0);
      const sphereCount = gl.draws.filter((d) => d.mesh === 'sphere').length;
      cleanup();
      gl.cleanup();
      if (propBoxes.length === 0 && sphereCount <= 28) {
        missing.push(id);
      }
    }
    assert.deepEqual(missing, [], `M1 prop rendering missing in drawScene for: ${missing.join(', ')}`);
  });

  it('F5.T1.12 — Real Chrome CDP WebGL2 inspection across gripped, bench, and limb-articulated exercises', async (t) => {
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
      const sampleIds = [
        'bm-max-hang',
        'strict-pull-up',
        'pinch-lift',
        'db-bench-press',
        'db-incline-press',
        'push-up',
        'scapular-push-up',
      ];
      const audit = await runBrowserWebGLAudit({
        baseUrl: srv.baseUrl,
        ids: sampleIds,
        virtualRaf: true,
      });
      assert.equal(audit.failures.length, 0, `Chrome CDP WebGL2 failures: ${JSON.stringify(audit.failures)}`);
      assert.equal(audit.errors.length, 0, `Chrome CDP console/runtime errors: ${JSON.stringify(audit.errors)}`);
      assert.equal(audit.passed, sampleIds.length);
    } finally {
      await srv.stop();
    }
  });

  it('F5.T1.13 — verifies Mixamo GLB rig alignment, finger curl direction, surface clearance, and active grip contact across all catalog exercises', async () => {
    const { ids } = loadMotionIds();
    const res = await verifyMixamoRigCatalog(ids);
    assert.ok(res.checked >= 141);
    assert.equal(res.failures.length, 0, `Mixamo GLB rig violations (${res.failures.length}):\n  ${res.failures.slice(0, 20).join('\n  ')}`);
  });

  // ==========================================================================
  // F6: Zero-Dependency Offline PWA & Static Server (6 tests)
  // ==========================================================================

  it('F6.T1.1 — enforces zero external npm dependencies and direct no-build-step scripts in package.json', () => {
    const pkg = loadPackageJson();
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.scripts?.start, 'node serve.mjs');
    assert.equal(pkg.scripts?.test, 'node --test *.test.mjs');
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);
  });

  it('F6.T1.2 — keeps runtime import graph, serve.mjs allowlist, and sw.js precache shell in 100% parity', () => {
    const runtimeAssets = extractStaticImportGraph('index.html');
    const serveCfg = parseServeConfig();
    const swCfg = parseSwConfig();
    const swSet = new Set(swCfg.shell.map((p) => (p === './' ? 'index.html' : p)));

    for (const asset of runtimeAssets) {
      assert.ok(serveCfg.files.has(asset), `serve.mjs missing runtime asset: ${asset}`);
      if (asset !== 'sw.js') {
        assert.ok(swSet.has(asset), `sw.js shell missing runtime asset: ${asset}`);
      }
    }
    assert.ok(serveCfg.files.has('sw.js'), 'serve.mjs must serve sw.js');
    assert.ok(serveCfg.files.has('motions3d.mjs'), 'serve.mjs must serve motions3d.mjs');
    assert.ok(swSet.has('motions3d.mjs'), 'sw.js must precache motions3d.mjs');
    for (const asset of swSet) {
      assert.ok(serveCfg.files.has(asset), `serve.mjs missing sw.js shell asset: ${asset}`);
    }
    for (const asset of serveCfg.files) {
      if (asset !== 'sw.js') {
        assert.ok(swSet.has(asset), `sw.js shell missing serve.mjs asset: ${asset}`);
      }
    }

    for (const entry of [...serveCfg.files, ...swSet]) {
      assert.equal(entry.startsWith('tools/'), false, `dev tool ${entry} must not be in PWA shell/allowlist`);
      assert.equal(entry.startsWith('tests/'), false, `test file ${entry} must not be in PWA shell/allowlist`);
    }
  });

  it('F6.T1.3 — serves index.html, all sw.js shell assets, and manifest icons with 200 OK and exact MIME types', async (t) => {
    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP blocked in sandbox (EPERM)');
        return;
      }
      const serveCfg = parseServeConfig();
      const swCfg = parseSwConfig();
      const manifest = loadManifest();
      const paths = new Set([
        ...swCfg.shell.map((p) => (p === './' ? '' : p)),
        ...manifest.icons.map((ic) => ic.src),
      ]);

      for (const rel of paths) {
        const res = await fetch(`${srv.baseUrl}/${rel}`);
        assert.equal(res.status, 200, `expected 200 for /${rel}, got ${res.status}`);
        assert.equal(res.headers.get('cache-control'), 'no-cache');
        const ext = rel === '' ? '.html' : path.extname(rel);
        const expectedMime = serveCfg.mime[ext];
        assert.ok(res.headers.get('content-type')?.includes(expectedMime), `bad MIME on /${rel}`);
        const buf = await res.arrayBuffer();
        assert.ok(buf.byteLength > 0, `empty body on /${rel}`);
      }
    } finally {
      await srv.stop();
    }
  });

  it('F6.T1.4 — validates manifest.webmanifest and index.html PWA shell structure without external CDNs', () => {
    const manifest = loadManifest();
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.scope, './');
    assert.equal(manifest.display, 'standalone');
    assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && existsSync(path.join(PROJECT_ROOT, i.src))));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && existsSync(path.join(PROJECT_ROOT, i.src))));

    const html = readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8');
    assert.match(html, /<link\s+rel="manifest"\s+href="manifest\.webmanifest"/);
    assert.match(html, /<script\s+type="module"\s+src="app\.mjs"/);
    for (const id of ['main', 'player', 'viewer', 'cmdk', 'notice']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
    assert.doesNotMatch(html, /https?:\/\//i, 'index.html must not load external CDN resources');
  });

  it('F6.T1.5 — precaches all shell assets on sw.js install and prunes stale caches on activate', async () => {
    const swCfg = parseSwConfig();
    const staleKey = 'fieldwork:http://127.0.0.1:5173/:1';
    const foreignKey = 'other-app:v1';
    const sw = createSwVmHarness({
      initialCaches: {
        [staleKey]: { 'http://127.0.0.1:5173/index.html': { status: 200 } },
        [foreignKey]: { 'http://127.0.0.1:5173/other.js': { status: 200 } },
      },
    });

    await sw.triggerInstall();
    const activeCacheName = `fieldwork:http://127.0.0.1:5173/:${swCfg.cacheVersion}`;
    assert.ok(sw.cacheStore.has(activeCacheName), 'sw install must open versioned cache');
    assert.equal(sw.cacheStore.get(activeCacheName).size, swCfg.shell.length);

    await sw.triggerActivate();
    assert.equal(sw.cacheStore.has(staleKey), false, 'sw activate must delete stale fieldwork cache');
    assert.equal(sw.cacheStore.has(foreignKey), true, 'sw activate must not delete unrelated origin cache');
  });

  it('F6.T1.6 — serves cached PWA assets offline via sw.js cache-first fetch handler when network fails', async () => {
    let networkCalled = 0;
    const sw = createSwVmHarness({
      networkImpl: async (req) => {
        networkCalled += 1;
        if (networkCalled > parseSwConfig().shell.length) {
          throw new TypeError('Network offline');
        }
        const rel = new URL(req.url).pathname.slice(1) || 'index.html';
        return { ok: true, status: 200, body: `cached:${rel}` };
      },
    });
    await sw.triggerInstall();

    const offlineIndex = await sw.triggerFetch('index.html');
    const offlineApp = await sw.triggerFetch('app.mjs');
    assert.equal(offlineIndex.status, 200);
    assert.equal(offlineApp.status, 200);
    assert.equal(offlineApp.body, 'cached:app.mjs');
  });
});
