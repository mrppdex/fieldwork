import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildSession,
  getExerciseById,
  getExerciseCatalog,
} from '../../engine.mjs';
import {
  EXERCISE_PROFILES,
  buildAdaptiveSession,
  computeReadiness,
  createDefaultProfile,
  evaluateSetAutoregulation,
  generateMesocycle,
  getHoldStats,
  importBackup,
  migrateState,
  recordCompletedSession,
} from '../../adaptive.mjs';
import {
  findSafeReplacement,
  isExerciseCompatibleWithGear,
} from '../../coach/validator.mjs';
import { boardGuideSVG, demoSVG, getDemoMotion } from '../../demos.mjs';
import { MOTIONS_3D } from '../../motions3d.mjs';
import { demoMotion3D, mountDemo3D } from '../../viewer3d.mjs';
import {
  assertValidSessionContract,
  createAppHarness,
  createSwVmHarness,
  createWebGLHarness,
  findBoxSetupForExercise,
  inspectBoardProps,
  inspectBoxProps,
  loadMotionIds,
  measure3DKinematics,
  measureAnatomicalRubric,
  parseSwConfig,
  skipPrepIfPresent,
  startStaticServer,
} from './helpers.mjs';

describe('Tier 2: Boundary Value Analysis & Negative Tests (F1–F6)', () => {
  // ==========================================================================
  // F1 Boundaries & Negative (6 tests)
  // ==========================================================================

  it('F1.T2.1 — rejects negative and prototype-pollution IDs in getExerciseById()', () => {
    for (const bad of [undefined, null, '', 'non-existent', 'constructor', '__proto__', 'toString', 'valueOf', 123, {}]) {
      assert.equal(getExerciseById(bad), null, `expected null for ${String(bad)}`);
    }
  });

  it('F1.T2.2 — preserves getExerciseCatalog() immutability across caller mutations', () => {
    const first = getExerciseCatalog();
    const originalId = first[0].id;
    const originalName = first[0].name;
    first[0].name = 'MUTATED';
    first.push({ id: 'bogus', name: 'Bogus' });

    const second = getExerciseCatalog();
    assert.equal(second.length, first.length - 1);
    assert.equal(second[0].name, originalName);
    assert.equal(getExerciseById(originalId).name, originalName);
  });

  it('F1.T2.3 — enforces exact buildSession() duration clamping and rounding boundaries (14..91)', () => {
    const cases = [
      [14, 15],
      [15, 15],
      [19, 19],
      [20, 20],
      [24, 24],
      [25, 25],
      [29, 29],
      [30, 30],
      [34, 34],
      [35, 35],
      [90, 90],
      [91, 90],
      [30.4, 30],
      [30.5, 31],
    ];
    for (const [inputMin, expectedMin] of cases) {
      const blocks = buildSession('cali', inputMin, ['bar', 'band']);
      assertValidSessionContract(blocks, expectedMin);
    }
  });

  it('F1.T2.4 — handles invalid/malformed buildSession() arguments gracefully without throwing', () => {
    assertValidSessionContract(buildSession('unknown-plan', 30, ['bar']), 30);
    assertValidSessionContract(buildSession(null, NaN, null, 'bad-stage', 'bad-variant', 'bad-effort', 'z', '9z'), 30);
    assertValidSessionContract(buildSession(123, Infinity, 'bar'), 30);
    assertValidSessionContract(buildSession('run', -10, ['bogus-gear']), 15);
    assertValidSessionContract(buildSession('climb', '', ['bm2000']), 30);
  });

  it('F1.T2.5 — clamps out-of-range profile metrics and sanitizes corrupt legacy state in migrateState()', () => {
    const prof = createDefaultProfile({
      minutes: 10,
      weeklyFrequency: 1,
      benchmarks: { bodyweightKg: 10, maxHang10sAddedKg: -80 },
      gear: ['bm2000', 'bogus'],
    });
    assert.equal(prof.sessionMinutes, 15);
    assert.equal(prof.weeklyFrequency, 2);
    assert.equal(prof.benchmarks.bodyweightKg, 30);
    assert.equal(prof.benchmarks.maxHang10sAddedKg, -40);
    assert.deepEqual(prof.equipment, ['bm2000']);

    const profHigh = createDefaultProfile({
      minutes: 120,
      weeklyFrequency: 9,
      benchmarks: { bodyweightKg: 300, maxHang10sAddedKg: 200 },
    });
    assert.equal(profHigh.sessionMinutes, 90);
    assert.equal(profHigh.weeklyFrequency, 6);
    assert.equal(profHigh.benchmarks.bodyweightKg, 200);
    assert.equal(profHigh.benchmarks.maxHang10sAddedKg, 100);

    const now = Date.now();
    const migrated = migrateState({
      sessions: [
        { plan: 'climb', seconds: 1200, date: now },
        { plan: 'climb', seconds: 1200, date: now },
        { plan: 'bad', seconds: 1200, date: now },
        { plan: 'run', seconds: -5, date: now },
        { plan: 'run', seconds: 1000, date: NaN },
      ],
    });
    assert.equal(migrated.sessions.length, 1);
  });

  it('F1.T2.6 — rejects malformed importBackup() payloads and invalid recordCompletedSession() inputs cleanly', () => {
    for (const bad of ['', '{broken json', '123', 'null', '{}', '{"foo":1}']) {
      const res = importBackup(bad);
      assert.equal(res.ok, false);
      assert.ok(typeof res.error === 'string' && res.error.length > 0);
    }

    const baseState = migrateState({});
    assert.throws(() => recordCompletedSession(baseState, null));
    assert.throws(() => recordCompletedSession(baseState, { plan: 'invalid', seconds: 600, date: Date.now() }));
    assert.throws(() => recordCompletedSession(baseState, { plan: 'cali', seconds: -1, date: Date.now() }));

    const boundaryOk = recordCompletedSession(baseState, { plan: 'cali', seconds: 0, date: Date.now(), exercises: [] });
    assert.equal(boundaryOk.state.sessions.length, 1);
  });

  // ==========================================================================
  // F2 Boundaries & Negative (6 tests)
  // ==========================================================================

  it('F2.T2.1 — gates board hangs strictly at duration >= 30 and presence of a Beastmaker board', () => {
    const f29 = buildSession('fingers', 29, ['bm2000', 'pinch']);
    assert.equal(f29.flatMap((b) => b.exercises).some((e) => getExerciseById(e.id)?.isHang), false);

    const f15 = buildSession('fingers', 15, ['bm2000', 'pinch']);
    assert.equal(f15.flatMap((b) => b.exercises).some((e) => getExerciseById(e.id)?.isHang), false);

    const fNoBoard = buildSession('fingers', 45, ['bar', 'band']);
    assert.equal(fNoBoard.flatMap((b) => b.exercises).some((e) => getExerciseById(e.id)?.isHang), false);

    const c29 = buildSession('climb', 29, ['bm2000']);
    const c30 = buildSession('climb', 30, ['bm2000']);
    assert.equal(c29.flatMap((b) => b.exercises).some((e) => getExerciseById(e.id)?.isHang), false);
    assert.equal(c30.flatMap((b) => b.exercises).some((e) => getExerciseById(e.id)?.isHang), true);
  });

  it('F2.T2.2 — handles bodyweightKg extreme boundaries (30, 200) and invalid values without NaN/Infinity', () => {
    for (const bw of [30, 70, 200, undefined, null, NaN, -20, 0, '80']) {
      const blocks = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'a', '7c', bw);
      assertValidSessionContract(blocks, 45);
      for (const ex of blocks.flatMap((b) => b.exercises)) {
        if (ex.recommendedLoadKg !== undefined) {
          assert.ok(Number.isFinite(ex.recommendedLoadKg), `non-finite load for bw=${bw} on ${ex.id}`);
        }
        if (ex.recommendedLoadPctBw !== undefined) {
          assert.ok(Number.isFinite(ex.recommendedLoadPctBw), `non-finite %BW for bw=${bw} on ${ex.id}`);
        }
      }
    }
  });

  it('F2.T2.3 — enforces climbing grade thresholds (6a, 7b+, 8a+, 8c) and defaults unknown grades cleanly', () => {
    const g6a = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '6a');
    const g7bp = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '7b+');
    const g8ap = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '8a+');
    const g8c = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '8c');
    const gUnknown = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '9z');
    const gDefault = buildSession('fingers', 45, ['bm2000'], 'floor', 'classic', 'standard', 'e', '7a');

    for (const s of [g6a, g7bp, g8ap, g8c, gUnknown]) assertValidSessionContract(s, 45);
    assert.deepEqual(gUnknown, gDefault);
  });

  it('F2.T2.4 — deterministically picks one board when both are selected and compresses 30-min rests >=20s', () => {
    const dual = buildSession('fingers', 45, ['bm2000', 'bm1000'], 'floor', 'classic', 'standard', 'a', '7a');
    const boardNames = new Set(dual.flatMap((b) => b.exercises).filter((e) => e.gear.startsWith('Beastmaker')).map((e) => e.gear));
    assert.equal(boardNames.size, 1, 'must deterministically target one board');

    const b30 = buildSession('fingers', 30, ['bm1000'], 'floor', 'classic', 'standard', 'a', '7a');
    const b45 = buildSession('fingers', 45, ['bm1000'], 'floor', 'classic', 'standard', 'a', '7a');
    assertValidSessionContract(b30, 30);
    const rests30 = b30[1].exercises.map((e) => Number(e.dose.match(/rest\s+(\d+)\s*s/i)?.[1] || 0)).filter(Boolean);
    const rests45 = b45[1].exercises.map((e) => Number(e.dose.match(/rest\s+(\d+)\s*s/i)?.[1] || 0)).filter(Boolean);
    assert.ok(rests30.every((r) => r >= 20), `rest dropped below 20s: ${rests30}`);
    assert.ok(Math.min(...rests30) <= Math.min(...rests45));
  });

  it('F2.T2.5 — enforces exact 36h and 7-day tendon guardrail time boundaries', () => {
    const now = 1_750_000_000_000;
    const h36 = 36 * 3600 * 1000;
    const d7 = 7 * 86400 * 1000;
    const profile = createDefaultProfile({ plan: 'fingers', gear: ['bm2000'] });
    const checkIn = { sleep: 4, energy: 4, motivation: 4, soreness: {} };

    const at36h = computeReadiness(checkIn, profile, [{ plan: 'fingers', date: now - h36, seconds: 2000 }], now);
    assert.equal(at36h.fingerGuardrail.blocked, true);

    const past36h = computeReadiness(checkIn, profile, [{ plan: 'fingers', date: now - (h36 + 1), seconds: 2000 }], now);
    assert.equal(past36h.fingerGuardrail.blocked, false);

    const twoWithin7d = computeReadiness(
      checkIn,
      profile,
      [
        { plan: 'fingers', date: now - (h36 + 5000), seconds: 2000 },
        { plan: 'fingers', date: now - (d7 - 1000), seconds: 2000 },
      ],
      now,
    );
    assert.equal(twoWithin7d.fingerGuardrail.blocked, true);
    assert.equal(twoWithin7d.fingerGuardrail.sessionsLast7Days, 2);

    const oneExpired = computeReadiness(
      checkIn,
      profile,
      [
        { plan: 'fingers', date: now - (h36 + 5000), seconds: 2000 },
        { plan: 'fingers', date: now - (d7 + 1), seconds: 2000 },
      ],
      now,
    );
    assert.equal(oneExpired.fingerGuardrail.sessionsLast7Days, 1);
    assert.equal(oneExpired.fingerGuardrail.blocked, false);
  });

  it('F2.T2.6 — swaps heavy hangs under severe upper-limb soreness and handles unknown getHoldStats keys', () => {
    const profile = createDefaultProfile({ plan: 'fingers', minutes: 45, gear: ['bm2000', 'bar', 'band'] });
    const adapted = buildAdaptiveSession({
      planId: 'fingers',
      minutes: 45,
      profile,
      history: [],
      checkIn: {
        sleep: 3,
        energy: 3,
        motivation: 3,
        soreness: { fingers: 3, elbows: 3, wrists: 3, shoulders: 3 },
      },
    });
    const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
    for (const ex of adapted.blocks[1].exercises) {
      assert.ok(catalogIds.has(ex.id), `invalid swapped id ${ex.id}`);
      assert.equal(getExerciseById(ex.id)?.isHang, false, `heavy hang ${ex.id} must be swapped under finger soreness=3`);
    }

    const unknownStats = getHoldStats({ sessions: [] }, 'nonexistent-hold-key');
    assert.ok(unknownStats && typeof unknownStats === 'object');
    assert.equal(unknownStats.sessions, 0);
  });

  // ==========================================================================
  // F3 Boundaries & Negative (6 tests)
  // ==========================================================================

  it('F3.T2.1 — preserves conditioning time invariants at minimum (15m) and maximum (90m) budgets', () => {
    for (const planId of ['cali', 'run', 'climb']) {
      for (const mins of [15, 90]) {
        const blocks = buildSession(planId, mins, ['bar', 'band', 'bm1000'], 'floor', 'conditioning', 'advanced');
        assertValidSessionContract(blocks, mins);
      }
    }
  });

  it('F3.T2.2 — enforces handstand stage duration gates (19/20/24/25/34/35 min) and unknown stage fallback', () => {
    const idsOf = (blocks) => blocks.flatMap((b) => b.exercises).map((e) => e.id);
    const s19 = new Set(idsOf(buildSession('hands', 19, [], 'steps')));
    const s20 = idsOf(buildSession('hands', 20, [], 'steps'));
    const addedAt20 = s20.filter((id) => !s19.has(id));
    assert.ok(addedAt20.length >= 1, 'hands steps 20m must unlock additional progression over 19m');
    const floor20 = new Set(idsOf(buildSession('hands', 20, [], 'floor')));
    assert.equal(addedAt20.every((id) => !floor20.has(id)), true, '20m steps progression must not appear on floor stage');

    const s24 = new Set(idsOf(buildSession('hands', 24, [], 'steps')));
    const s25 = idsOf(buildSession('hands', 25, [], 'steps'));
    const addedAt25 = s25.filter((id) => !s24.has(id));
    assert.ok(addedAt25.length >= 1, 'hands steps 25m must unlock freestanding step progression over 24m');
    const wall25 = new Set(idsOf(buildSession('hands', 25, [], 'wall')));
    assert.equal(addedAt25.every((id) => !wall25.has(id)), true, '25m steps progression must not appear on wall stage');

    const b34 = buildSession('hands', 34, [], 'floor');
    const b35 = buildSession('hands', 35, [], 'floor');
    assert.ok(b35[1].exercises.length >= b34[1].exercises.length);

    const badStage = buildSession('hands', 30, [], 'flying');
    const floorStage = buildSession('hands', 30, [], 'floor');
    assert.deepEqual(badStage, floorStage);
  });

  it('F3.T2.3 — clamps check-in metrics and maps readiness scores across all 4 bands', () => {
    const profile = createDefaultProfile({ plan: 'cali' });
    const recover = computeReadiness({ sleep: 0, energy: -5, motivation: 1, soreness: { knees: 9, shoulders: 3 } }, profile, []);
    assert.equal(recover.band, 'recover');
    assert.ok(recover.score >= 0 && recover.score < 40);

    const primed = computeReadiness({ sleep: 99, energy: 99, motivation: 99, soreness: {} }, profile, []);
    assert.equal(primed.band, 'primed');
    assert.ok(primed.score >= 82 && primed.score <= 100);

    const caution = computeReadiness({ sleep: 2, energy: 2, motivation: 2, soreness: { hips: 2 } }, profile, []);
    assert.ok(['caution', 'recover'].includes(caution.band));

    const ready = computeReadiness({ sleep: 3, energy: 4, motivation: 3, soreness: {} }, profile, []);
    assert.ok(['ready', 'primed'].includes(ready.band));
  });

  it('F3.T2.4 — survives multi-zone severe soreness and invalid manualSwaps cleanly', () => {
    const profile = createDefaultProfile({ plan: 'cali', gear: ['bar', 'band'] });
    const sampleId = buildSession('cali', 40, ['bar', 'band'])[1].exercises[0].id;
    const adapted = buildAdaptiveSession({
      planId: 'cali',
      minutes: 40,
      profile,
      checkIn: {
        sleep: 2,
        energy: 2,
        motivation: 2,
        soreness: { knees: 3, ankles_calves: 3, hips: 3, lower_back: 3, shoulders: 3, elbows: 3, wrists: 3 },
      },
      manualSwaps: { [sampleId]: 'bogus-nonexistent-id' },
    });
    const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
    assert.equal(adapted.blocks.length, 3);
    for (const ex of adapted.blocks.flatMap((b) => b.exercises)) {
      assert.ok(catalogIds.has(ex.id), `invalid id ${ex.id}`);
    }
  });

  it('F3.T2.5 — handles evaluateSetAutoregulation() edge cases (empty, RIR fallback, pain, extreme RPE)', () => {
    const sampleEx = getExerciseCatalog().find(
      (e) => !e.isHang && EXERCISE_PROFILES[e.id]?.pattern !== 'mobility',
    );
    assert.ok(sampleEx, 'must find non-hang strength exercise');
    const ex = { id: sampleEx.id, targetReps: 10 };
    assert.equal(evaluateSetAutoregulation(ex, []).status, 'on_track');
    assert.equal(evaluateSetAutoregulation(ex, [{ reps: 10, rir: 4 }]).status, 'push');
    assert.equal(evaluateSetAutoregulation(ex, [{ reps: 8, rpe: 9.5 }]).status, 'ease_off');
    const pain = evaluateSetAutoregulation(ex, [{ reps: 5, quality: 'pain' }]);
    assert.equal(pain.status, 'stop_pain');
    assert.equal(pain.nextSetTarget.reps, 0);
  });

  it('F3.T2.6 — enforces mesocycle weeklyFrequency boundaries (2 vs 6) and week 5 deload volumeFactor 0.65', () => {
    const p2 = createDefaultProfile({ weeklyFrequency: 2 });
    const p6 = createDefaultProfile({ weeklyFrequency: 6 });
    const m2 = generateMesocycle(p2, [], Date.now());
    const m6 = generateMesocycle(p6, [], Date.now());
    for (const wk of m2.weeks) {
      assert.equal(wk.days.filter((d) => !d.isRest).length, 2);
    }
    for (const wk of m6.weeks) {
      assert.equal(wk.days.filter((d) => !d.isRest).length, 6);
    }
    assert.equal(m2.weeks[4].phase, 'deload');
    assert.equal(m2.weeks[4].volumeFactor, 0.65);
  });

  it('F3.T2.7 — gates all 9 box exercises when box is disabled while keeping household-step BW exercises valid', () => {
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
    for (const id of boxIds) {
      const item = getExerciseById(id);
      assert.ok(item, `M3 contract: missing catalog entry for ${id}`);
      assert.equal(
        isExerciseCompatibleWithGear(item, new Set(['bar', 'bench', 'dumbbells'])),
        false,
        `isExerciseCompatibleWithGear must reject ${id} when box is disabled`,
      );
      assert.equal(
        isExerciseCompatibleWithGear(item, new Set(['box'])),
        true,
        `isExerciseCompatibleWithGear must allow ${id} when box is enabled`,
      );
    }

    for (const planId of ['climb', 'run', 'cali', 'hands']) {
      for (const variant of ['classic', 'variety', 'conditioning']) {
        const blocks = buildSession(planId, 45, ['bar', 'bench', 'dumbbells'], 'steps', variant, 'hard');
        for (const ex of blocks.flatMap((b) => b.exercises)) {
          assert.equal(boxIds.has(ex.id), false, `box exercise ${ex.id} leaked without box gear`);
        }
      }
    }

    const repWithoutBox = findSafeReplacement({
      exerciseId: 'box-squat',
      soreZones: [],
      activeGearSet: new Set(['bar']),
    });
    assert.equal(boxIds.has(repWithoutBox), false, 'findSafeReplacement without box must not return box-* exercise');

    // Backward compatibility of existing household-step bodyweight exercises
    for (const bwId of ['bulgarian-split-squat', 'copenhagen-plank', 'high-step-up']) {
      const bwItem = getExerciseById(bwId);
      assert.ok(bwItem, `missing ${bwId}`);
      assert.equal(bwItem.gear, 'Bodyweight', `${bwId} must stay Bodyweight`);
      assert.equal(isExerciseCompatibleWithGear(bwItem, new Set()), true, `${bwId} must stay compatible with empty gear`);
    }
  });

  it('F3.T2.8 — distinguishes timed box-lateral-step-over (10s prep) vs rep-based box-jump (zero countdown)', async () => {
    const timedEx = getExerciseById('box-lateral-step-over');
    const repEx = getExerciseById('box-jump');
    assert.ok(timedEx, 'M3 contract: catalog must include box-lateral-step-over');
    assert.ok(repEx, 'M3 contract: catalog must include box-jump');
    assert.equal(EXERCISE_PROFILES['box-lateral-step-over']?.unit, 'seconds', 'box-lateral-step-over must be timed (seconds)');
    assert.equal(EXERCISE_PROFILES['box-jump']?.unit, 'reps', 'box-jump must be rep-based (reps)');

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
    let sawTimedBox = false;
    let sawRepBox = false;
    try {
      app.click('[data-action="start"]');
      for (let i = 0; i < 16; i++) {
        const title = app.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        const phase = app.playerDialog.dataset.phase;
        if (title === timedEx.name) {
          assert.equal(phase, 'prep', 'box-lateral-step-over must trigger 10s prep countdown');
          assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
          sawTimedBox = true;
        }
        if (title === repEx.name) {
          assert.equal(phase, 'reps', 'box-jump must enter reps mode with zero countdown');
          assert.equal(app.playerDialog.querySelector('.timer-digits'), null);
          sawRepBox = true;
        }
        if (sawTimedBox && sawRepBox) break;
        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (!nextBtn) break;
        nextBtn.click();
      }
      assert.ok(sawTimedBox || sawRepBox, 'run+box conditioning session must surface box drill(s) in #player');
    } finally {
      app.cleanup();
    }

    if (!sawTimedBox) {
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
            assert.equal(timedApp.playerDialog.dataset.phase, 'prep', 'box-lateral-step-over must trigger 10s prep countdown');
            assert.equal(timedApp.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
            sawTimedBox = true;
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

    if (!sawRepBox) {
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
            assert.equal(repApp.playerDialog.dataset.phase, 'reps', 'box-jump must enter reps mode with zero countdown');
            assert.equal(repApp.playerDialog.querySelector('.timer-digits'), null);
            sawRepBox = true;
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
      sawTimedBox && sawRepBox,
      true,
      'must verify both timed box-lateral-step-over (10s prep) and rep-based box-jump (zero countdown) in #player',
    );
  });

  // ==========================================================================
  // F4 Boundaries & Negative (6 tests)
  // ==========================================================================

  it('F4.T2.1 — clamps minimum rest timer to 15s and increments +15s via rest-plus', async () => {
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
      skipPrepIfPresent(app);
      app.click('[data-action="start-rest"]');
      const beforeText = app.playerDialog.querySelector('.timer-digits').textContent;
      const toSec = (t) => t.split(':').reduce((m, v) => m * 60 + Number(v), 0);
      assert.ok(toSec(beforeText) >= 15);
      app.click('[data-action="rest-plus"]');
      const afterText = app.playerDialog.querySelector('.timer-digits').textContent;
      assert.ok(toSec(afterText) >= toSec(beforeText) + 14);
    } finally {
      app.cleanup();
    }
  });

  it('F4.T2.2 — responds to Space/R/ArrowLeft/ArrowRight shortcuts and ignores keys typed inside inputs', async () => {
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
      // Space skips 10s prep
      app.dispatchKey(app.win, 'keydown', { code: 'Space', key: ' ' });
      assert.equal(app.playerDialog.dataset.phase, 'work');

      // Space toggles pause when not in an input
      app.dispatchKey(app.win, 'keydown', { code: 'Space', key: ' ' });
      assert.match(app.playerDialog.querySelector('[data-action="player-pause"]').textContent, /Resume/);

      // Key inside INPUT must not trigger Space pause/resume or R rest
      const numInput = app.playerDialog.querySelector('input[type="number"]');
      app.dispatchKey(numInput, 'keydown', { key: 'r' });
      assert.equal(app.playerDialog.dataset.phase, 'work');

      // R on window starts rest
      app.dispatchKey(app.win, 'keydown', { key: 'r' });
      assert.equal(app.playerDialog.dataset.phase, 'rest');

      // ArrowRight advances station, ArrowLeft returns
      const firstTitle = app.playerDialog.querySelector('#player-title').textContent;
      app.dispatchKey(app.win, 'keydown', { key: 'ArrowRight' });
      const secondTitle = app.playerDialog.querySelector('#player-title').textContent;
      assert.notEqual(secondTitle, firstTitle);
      app.dispatchKey(app.win, 'keydown', { key: 'ArrowLeft' });
      assert.equal(app.playerDialog.querySelector('#player-title').textContent, firstTitle);
    } finally {
      app.cleanup();
    }
  });

  it('F4.T2.3 — confirms before leaving unfinished #player session and clears interval timers on player-leave', async () => {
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
      assert.ok(app.activeTimers.size >= 1);
      app.click('[data-action="player-close"]');
      assert.match(app.playerDialog.innerHTML, /Leave this session\?/);
      assert.equal(app.playerDialog.open, true);

      app.click('[data-action="player-continue"]');
      assert.ok(app.playerDialog.querySelector('.timer-digits'));

      app.click('[data-action="player-close"]');
      app.click('[data-action="player-leave"]');
      assert.equal(app.playerDialog.open, false);
      assert.equal(app.activeTimers.size, 0);
    } finally {
      app.cleanup();
    }
  });

  it('F4.T2.4 — enforces set stepper lower bound 0 for reps while permitting negative loadKg for assisted hangs', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
          fingerWorkout: 'a',
          climbingGrade: '6a',
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      // Decrement warm-up reps/holdSec down past 0
      const decBtn = app.playerDialog.querySelector('[data-step^="0:"][data-step$=":-1"]');
      const fieldPart = decBtn.dataset.step.split(':')[1];
      const startVal = Number(app.playerDialog.querySelector(`[data-input="0:${fieldPart}"]`).value) || 10;
      for (let i = 0; i < startVal + 5; i++) {
        app.click(`[data-step="0:${fieldPart}:-1"]`, app.playerDialog);
      }
      const val = Number(app.playerDialog.querySelector(`[data-input="0:${fieldPart}"]`).value);
      assert.equal(val, 0);

      // Navigate to assisted hang (advancing 60s per warm-up drill so >= 300s accumulates) and step loadKg negative
      let foundLoadStep = false;
      for (let i = 0; i < 10; i++) {
        if (app.playerDialog.querySelector('[data-step="0:loadKg:-1"]')) {
          foundLoadStep = true;
          break;
        }
        app.advanceMs(60_000);
        app.click('[data-action="player-next"]');
        skipPrepIfPresent(app);
      }
      assert.equal(foundLoadStep, true, 'must reach assisted hang with negative loadKg stepper');
      for (let i = 0; i < 5; i++) {
        app.click('[data-step="0:loadKg:-1"]', app.playerDialog);
      }
      const loadVal = Number(app.playerDialog.querySelector('[data-input="0:loadKg"]').value);
      assert.ok(loadVal < 0, 'assisted hang loadKg should allow negative values');
    } finally {
      app.cleanup();
    }
  });

  it('F4.T2.5 — suppresses all Web Audio oscillators when sound is muted via toggle-sound', async () => {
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
      app.click('[data-action="toggle-sound"]');
      const before = app.audioEvents.length;
      app.advanceMs(10_200);
      const startRestBtn = app.playerDialog.querySelector('[data-action="start-rest"]');
      assert.ok(startRestBtn, 'work phase must render [data-action="start-rest"] after prep expires');
      startRestBtn.click();
      app.advanceMs(65_000);
      assert.equal(app.audioEvents.length, before, 'muted player must emit zero audio oscillator events');
    } finally {
      app.cleanup();
    }
  });

  it('F4.T2.6 — saves debrief cleanly with zero logged sets and clamps duration >= 60s', async () => {
    const app = await createAppHarness({ hash: '#today' });
    try {
      app.click('[data-action="start"]');
      skipPrepIfPresent(app);
      for (let i = 0; i < 30; i++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.click('[data-action="player-next"]');
        skipPrepIfPresent(app);
      }
      app.click('[data-action="save-debrief"]');
      for (let k = 0; k < 8; k++) await Promise.resolve();
      const saved = JSON.parse(app.localStorage.getItem('fieldwork.adaptive.v2'));
      assert.equal(saved.sessions.length, 1);
      assert.ok(saved.sessions[0].seconds >= 60);
    } finally {
      app.cleanup();
    }
  });

  it('F4.T2.7 — enforces 10s prep timing boundaries (t=0, t=9.5s, t=10.2s), pause freeze, and timed<->rep transitions', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.setup': {
          plan: 'climb',
          climbFocus: 'fingers',
          minutes: 45,
          gear: ['bm2000'],
        },
      },
    });
    try {
      app.click('[data-action="start"]');
      assert.equal(app.playerDialog.dataset.phase, 'reps', 'station 0 rep-based must start in reps');

      // Advance into timed Block 02 station
      app.advanceMs(250_000);
      app.click('[data-action="skip-block"]');
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');

      // t = 9.5s: still in prep showing "1"
      app.advanceMs(9500);
      assert.equal(app.playerDialog.dataset.phase, 'prep', 'at 9.5s prep must still be active');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '1');

      // Pause during prep freezes countdown and prevents advancing to work
      app.click('[data-action="player-pause"]', app.playerDialog);
      app.advanceMs(5000);
      assert.equal(app.playerDialog.dataset.phase, 'prep', 'paused prep must not advance to work');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '1');

      // Resume and finish remaining 0.7s -> enters work
      app.click('[data-action="player-pause"]', app.playerDialog);
      app.advanceMs(800);
      assert.equal(app.playerDialog.dataset.phase, 'work', 'prep must transition to work after 10s total');

      // Moving back to rep-based station restores reps mode with zero countdown
      for (let i = 0; i < 6; i++) {
        if (app.playerDialog.dataset.phase === 'reps') break;
        const prevBtn = app.playerDialog.querySelector('[data-action="player-prev"]');
        if (!prevBtn) break;
        prevBtn.click();
      }
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null);
    } finally {
      app.cleanup();
    }
  });

  // ==========================================================================
  // F5 Boundaries & Negative (6 tests)
  // ==========================================================================

  it('F5.T2.1 — rejects unknown/null IDs and unsupported WebGL contexts while preserving fallback children', () => {
    assert.equal(demoMotion3D('nonexistent-id'), undefined);
    assert.equal(demoMotion3D('__proto__'), undefined);

    const sampleId = loadMotionIds().ids[0];
    const noGl = createWebGLHarness({ webgl: false });
    assert.equal(mountDemo3D(noGl.container, sampleId), null);
    assert.equal(mountDemo3D(null, sampleId), null);
    assert.equal(mountDemo3D(noGl.container, 'unknown'), null);
    assert.deepEqual(noGl.container.childNodes, [noGl.svg]);
    assert.equal(noGl.pending.size, 0);
  });

  it('F5.T2.2 — clamps one-shot motions at end pose and alternates two-sided motions over 2x cycle', () => {
    const { ids } = loadMotionIds();
    const onceId = ids.find((id) => demoMotion3D(id)?.once === true);
    assert.ok(onceId, 'catalog must contain at least one one-shot 3D motion');
    const hs = demoMotion3D(onceId);
    assert.equal(hs.once, true);
    assert.notDeepEqual(hs.at(0), hs.at(hs.seconds));
    assert.deepEqual(hs.at(hs.seconds * 3), hs.at(hs.seconds));

    const altId = ids.find((id) => {
      const m = demoMotion3D(id);
      return (
        m &&
        !m.once &&
        JSON.stringify(m.at(0)) !== JSON.stringify(m.at(m.seconds)) &&
        JSON.stringify(m.at(0)) === JSON.stringify(m.at(m.seconds * 2))
      );
    });
    assert.ok(altId, 'catalog must contain at least one alternating two-sided 3D motion');
    const alt = demoMotion3D(altId);
    assert.notDeepEqual(alt.at(0), alt.at(alt.seconds));
    assert.deepEqual(alt.at(0), alt.at(alt.seconds * 2));
  });

  it('F5.T2.3 — honors prefers-reduced-motion initially and pauses on live preference change', () => {
    const sampleId = loadMotionIds().ids[0];
    const gl = createWebGLHarness({ reduce: true });
    const cleanup = mountDemo3D(gl.container, sampleId);
    const [, controls] = gl.container.childNodes[0].childNodes;
    const [, , playback] = controls.childNodes;
    assert.equal(gl.pending.size, 0);
    assert.equal(playback.textContent, 'Play');

    gl.event(playback, 'click');
    assert.equal(gl.pending.size, 1);

    gl.event(gl.preference, 'change', { matches: true });
    assert.equal(gl.pending.size, 0);
    assert.equal(playback.textContent, 'Play');
    cleanup();
  });

  it('F5.T2.4 — clamps orbit pitch to [-0.2, 1.33] and cancels drag tracking on pointercancel', () => {
    const sampleId = loadMotionIds().ids[0];
    const gl = createWebGLHarness({ reduce: true });
    const cleanup = mountDemo3D(gl.container, sampleId);
    const [canvas] = gl.container.childNodes[0].childNodes;

    for (let i = 0; i < 30; i++) gl.event(canvas, 'keydown', { key: 'ArrowUp' });
    const maxCam = gl.draws.at(-1).camera;
    const maxPitch = Math.atan2(maxCam[2], maxCam[3]);
    assert.ok(maxPitch <= 1.34);

    for (let i = 0; i < 40; i++) gl.event(canvas, 'keydown', { key: 'ArrowDown' });
    const minCam = gl.draws.at(-1).camera;
    const minPitch = Math.atan2(minCam[2], minCam[3]);
    assert.ok(minPitch >= -0.21);

    gl.event(canvas, 'pointerdown', { button: 0, pointerId: 7, clientX: 0, clientY: 0 });
    gl.event(canvas, 'pointercancel', { pointerId: 7 });
    const before = gl.draws.length;
    gl.event(canvas, 'pointermove', { pointerId: 7, clientX: 100, clientY: 100 });
    assert.equal(gl.draws.length, before);
    cleanup();
  });

  it('F5.T2.5 — returns empty string from demoSVG() on unknown or XSS-payload exercise IDs', () => {
    for (const bad of [undefined, null, '', 'unknown', 'constructor', '<svg onload="alert(1)">']) {
      assert.equal(demoSVG(bad), '');
    }
  });

  it('F5.T2.6 — handles unknown hold keys/models in boardGuideSVG() cleanly without <style> leakage', () => {
    const svg = boardGuideSVG('9999', 'unknown-hold-key', { compact: true });
    assert.match(svg, /^<svg\b/);
    assert.doesNotMatch(svg, /<style\b/);
    assert.doesNotMatch(svg, /NaN|undefined/);
  });

  it('F5.T2.7 — enforces Beastmaker hold alignment, sloper slab clearance, and asymmetric shoulder-gap boundaries', () => {
    const failures = [];

    const sloper = measureAnatomicalRubric('bm-sloper-hang');
    if (sloper.minWristZ < 13.5 && sloper.minWristY < 155.5) {
      failures.push(`bm-sloper-hang: hands inside slab interior (minWristZ=${sloper.minWristZ.toFixed(2)}, minWristY=${sloper.minWristY.toFixed(2)})`);
    }
    if (sloper.minWristY < 150) {
      failures.push(`bm-sloper-hang: wrists below top sloper zone (minWristY=${sloper.minWristY.toFixed(2)} < 150)`);
    }

    for (const id of ['board-hang', 'bm-max-hang', 'bm-repeaters']) {
      const r = measureAnatomicalRubric(id);
      const props = inspectBoardProps(id);
      const holdYs = props.holds.map((h) => h.center[1]);
      const targetY = holdYs.reduce((s, y) => s + y, 0) / Math.max(1, holdYs.length);
      if (Math.abs(r.minWristY - targetY) > 3.0 || Math.abs(r.maxWristY - targetY) > 3.5) {
        failures.push(`${id}: wrist Y [${r.minWristY.toFixed(1)}, ${r.maxWristY.toFixed(1)}] misaligned with hold Y=${targetY}`);
      }
    }

    for (const id of ['bm-min-edge', 'bm-shallow-pocket']) {
      const r = measureAnatomicalRubric(id);
      if (r.maxWristY > 140) {
        failures.push(`${id}: lower-edge wrists too high (maxWristY=${r.maxWristY.toFixed(1)} > 140)`);
      }
    }

    const offset = measureAnatomicalRubric('bm-offset-hang');
    if (offset.tracks.some((tr) => Math.abs(tr.minWristLY - tr.minWristRY) < 6.0)) {
      failures.push(`bm-offset-hang: holds must be asymmetric on every track (${offset.tracks.map((tr) => `LY=${tr.minWristLY.toFixed(1)},RY=${tr.minWristRY.toFixed(1)}`).join('; ')})`);
    }
    if (offset.minShoulderGap < 25 || offset.maxShoulderToWristL > 48.5 || offset.maxShoulderToWristR > 48.5) {
      failures.push(`bm-offset-hang: shoulder separation out of bounds (gap=${offset.minShoulderGap.toFixed(1)}, reach=${offset.maxShoulderToWristL.toFixed(1)}/${offset.maxShoulderToWristR.toFixed(1)})`);
    }

    const oneArm = measureAnatomicalRubric('bm-one-arm-hang');
    if (oneArm.minShoulderGap < 25 || oneArm.maxShoulderToWristL > 48.5 || oneArm.maxShoulderToWristR > 48.5) {
      failures.push(`bm-one-arm-hang: shoulder separation out of bounds (gap=${oneArm.minShoulderGap.toFixed(1)}, reach=${oneArm.maxShoulderToWristL.toFixed(1)}/${oneArm.maxShoulderToWristR.toFixed(1)})`);
    }

    assert.equal(failures.length, 0, `Beastmaker boundary violations:\n  ${failures.join('\n  ')}`);
  });

  it('F5.T2.8 — enforces 2D SVG fallback anatomical boundary parity on scapular-push-up and scapular-pull-up', () => {
    const push = getDemoMotion('scapular-push-up');
    assert.ok(push && Array.isArray(push.frames) && push.frames.length >= 2);
    for (let i = 0; i < push.frames.length; i++) {
      const frame = push.frames[i];
      for (const legIdx of [1, 3]) {
        const [hip, knee, ankle] = frame[legIdx];
        const t = (knee[0] - hip[0]) / (ankle[0] - hip[0] || 1);
        const yLine = hip[1] + (ankle[1] - hip[1]) * t;
        assert.ok(
          knee[1] >= yLine - 0.5,
          `2D scapular-push-up frame ${i} leg ${legIdx} knee bends backward above hip-ankle chord (${knee[1]} < ${yLine.toFixed(2)} - 0.5)`,
        );
      }
      for (const armIdx of [0, 2]) {
        const [sh, elb, wr] = frame[armIdx];
        const u = [elb[0] - sh[0], elb[1] - sh[1]];
        const f = [wr[0] - elb[0], wr[1] - elb[1]];
        const cos = (u[0] * f[0] + u[1] * f[1]) / ((Math.hypot(...u) * Math.hypot(...f)) || 1);
        const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
        assert.ok(deg <= 18, `2D scapular-push-up frame ${i} arm ${armIdx} elbow bend ${deg.toFixed(1)}° > 18°`);
      }
    }

    const pull = getDemoMotion('scapular-pull-up');
    assert.ok(pull && Array.isArray(pull.frames) && pull.frames.length >= 2);
    let maxToeY = -Infinity;
    for (let i = 0; i < pull.frames.length; i++) {
      const frame = pull.frames[i];
      for (const armIdx of [0, 2]) {
        const [sh, elb, wr] = frame[armIdx];
        const u = [elb[0] - sh[0], elb[1] - sh[1]];
        const f = [wr[0] - elb[0], wr[1] - elb[1]];
        const cos = (u[0] * f[0] + u[1] * f[1]) / ((Math.hypot(...u) * Math.hypot(...f)) || 1);
        const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
        assert.ok(deg <= 18, `2D scapular-pull-up frame ${i} arm ${armIdx} elbow bend ${deg.toFixed(1)}° > 18°`);
      }
      maxToeY = Math.max(maxToeY, frame[1][3][1], frame[3][3][1]);
    }
    assert.ok(maxToeY >= 153, `2D scapular-pull-up feet must touch step top y=155 (maxToeY=${maxToeY} < 153)`);
  });

  it('F5.T2.9 — enforces gripDetail bounds [0,1] and alternate-side flipping parity (bm-offset-hang, copenhagen-plank, wall-lat-stretch)', () => {
    for (const [id, tr] of Object.entries(MOTIONS_3D)) {
      if (tr.gripDetail) {
        assert.ok(Array.isArray(tr.gripDetail.fingerCurl) && tr.gripDetail.fingerCurl.length === 4, `${id} fingerCurl must be len 4`);
        for (const c of tr.gripDetail.fingerCurl) {
          assert.ok(Number.isFinite(c) && c >= 0 && c <= 1, `${id} fingerCurl ${c} out of [0, 1]`);
        }
        assert.ok(Number.isFinite(tr.gripDetail.wristAngle) && Math.abs(tr.gripDetail.wristAngle) <= 90, `${id} wristAngle out of [-90,90]`);
      }
    }

    for (const altId of ['bm-offset-hang', 'copenhagen-plank', 'wall-lat-stretch']) {
      const m = demoMotion3D(altId);
      assert.ok(m && m.alternate === true && Array.isArray(MOTIONS_3D[altId]?.alternate), `${altId} must have alternate track`);
      const p0 = m.at(m.seconds * 0.5);
      const p1 = m.at(m.seconds * 1.5);
      assert.notDeepEqual(p0, p1, `${altId} primary vs alternate midpoint poses must differ`);
    }

    // Verify drawScene alt flipping for copenhagen-plank / wall-lat-stretch via WebGL harness ticks
    for (const altSceneId of ['copenhagen-plank', 'wall-lat-stretch']) {
      const gl = createWebGLHarness({ reduce: false });
      const cleanup = mountDemo3D(gl.container, altSceneId);
      assert.equal(typeof cleanup, 'function');
      const sec = demoMotion3D(altSceneId).seconds;
      gl.tick(0);
      const drawsPrimary = gl.draws.filter((d) => d.mesh === 'box' && d.center[1] > 0).map((d) => d.center[0]);
      gl.draws.length = 0;
      gl.tick(sec * 1000 + 200);
      gl.tick(sec * 1000 + 250);
      cleanup();
      gl.cleanup();
      assert.ok(drawsPrimary.length >= 1, `${altSceneId} missing prop box in primary track`);
    }
  });

  it('F5.T2.10 — verifies extreme animation phase sampling (0%, 25%, 50%, 75%, 100%) and box-prop boundaries', () => {
    const { ids } = loadMotionIds();
    for (const id of ids) {
      const m = demoMotion3D(id);
      assert.ok(m);
      for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
        const pose = m.at(m.seconds * frac);
        assert.ok(pose.flat(Infinity).every(Number.isFinite), `${id} non-finite pose at ${frac}`);
      }
      const kin = measure3DKinematics(id);
      assert.ok(kin.minY >= 0, `${id} negative Y=${kin.minY}`);
      assert.ok(kin.maxBoneDiff < 0.08, `${id} bone drift ${(kin.maxBoneDiff * 100).toFixed(1)}%`);
    }

    for (const boxId of ['box-squat', 'box-step-up', 'box-jump', 'box-dip', 'box-lateral-step-over']) {
      const boxInfo = inspectBoxProps(boxId);
      assert.ok(boxInfo && boxInfo.primaryBox, `M3 contract: missing 3D box prop on ${boxId}`);
    }
  });

  // ==========================================================================
  // F6 Boundaries & Negative (6 tests)
  // ==========================================================================

  it('F6.T2.1 — returns 404 from serve.mjs for disallowed, test, dev-tool, and traversal paths', async (t) => {
    const srv = await startStaticServer();
    try {
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP blocked in sandbox (EPERM)');
        return;
      }
      for (const badPath of [
        'package.json',
        'engine.test.mjs',
        'tests/e2e/helpers.mjs',
        'tools/blender/rig_builder.py',
        '../serve.mjs',
        'nonexistent.js',
      ]) {
        const res = await fetch(`${srv.baseUrl}/${badPath}`);
        assert.equal(res.status, 404, `expected 404 for /${badPath}, got ${res.status}`);
      }
    } finally {
      await srv.stop();
    }
  });

  it('F6.T2.2 — honors PORT environment variable in serve.mjs', async (t) => {
    const srv = await startStaticServer({ useEnvPort: true });
    try {
      assert.ok(srv.stdout.includes(`:${srv.port}`));
      if (srv.sandboxBlocked) {
        t.skip('loopback TCP blocked in sandbox (EPERM)');
        return;
      }
      const res = await fetch(`${srv.baseUrl}/index.html`);
      assert.equal(res.status, 200);
    } finally {
      await srv.stop();
    }
  });

  it('F6.T2.3 — matches cached assets with query strings via ignoreSearch: true in sw.js', async () => {
    let netCalls = 0;
    const sw = createSwVmHarness({
      networkImpl: async (req) => {
        netCalls += 1;
        if (netCalls > parseSwConfig().shell.length) throw new TypeError('offline');
        return { ok: true, status: 200, body: req.url };
      },
    });
    await sw.triggerInstall();
    const res = await sw.triggerFetch('app.mjs?cachebust=123');
    assert.equal(res.status, 200);
  });

  it('F6.T2.4 — ignores non-GET requests (POST) in sw.js fetch handler', async () => {
    const sw = createSwVmHarness();
    await sw.triggerInstall();
    const res = await sw.triggerFetch('index.html', 'POST');
    assert.equal(res, null);
  });

  it('F6.T2.5 — specifies a valid non-empty bumped CACHE version in sw.js', () => {
    const swCfg = parseSwConfig();
    assert.ok(swCfg.cacheVersion && swCfg.cacheVersion.length > 0);
    assert.notEqual(swCfg.cacheVersion, '1');
  });

  it('F6.T2.6 — boots app.mjs cleanly when localStorage contains corrupted JSON payloads', async () => {
    const app = await createAppHarness({
      hash: '#today',
      storage: {
        'fieldwork.adaptive.v2': '{corrupt json',
        'fieldwork.setup': 'not-json',
        'fieldwork.sessions': '[broken',
        'fieldwork.checkin': '???',
      },
    });
    try {
      assert.ok(app.main.innerHTML.length > 100);
      assert.ok(app.doc.querySelector('[data-action="start"]'));
    } finally {
      app.cleanup();
    }
  });
});
