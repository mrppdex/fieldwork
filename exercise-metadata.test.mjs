import test from 'node:test';
import assert from 'node:assert/strict';

import { getExerciseCatalog } from './engine.mjs';
import { EXERCISE_PROFILES } from './adaptive.mjs';
import {
  CANONICAL_MUSCLES,
  EXERCISE_TIERS,
  BODY_REGIONS,
  PRIMARY_STIMULI,
  EXERCISE_METADATA,
  getExerciseMetadata,
  enrichExerciseWithMetadata,
  resolveProgressionStep,
  validateExerciseMetadataEntry,
} from './exercise-metadata.mjs';
import { MOCAP_EXERCISES as __MOCAP } from './mocap-exercises.mjs';
const __EXTRA_IDS = Object.keys(__MOCAP);
const __EXTRA = __EXTRA_IDS.length;


const CANONICAL_MUSCLE_SET = new Set(CANONICAL_MUSCLES);
const TIER_SET = new Set(EXERCISE_TIERS);
const REGION_SET = new Set(BODY_REGIONS);
const STIMULUS_SET = new Set(PRIMARY_STIMULI);

test('150/150 exercise coverage matches getExerciseCatalog() and EXERCISE_PROFILES', () => {
  const catalogIds = getExerciseCatalog().map(ex => ex.id);
  const profileIds = Object.keys(EXERCISE_PROFILES);
  const metaIds = Object.keys(EXERCISE_METADATA);

  assert.equal(catalogIds.length, 150 + __EXTRA);
  assert.equal(profileIds.length, 150 + __EXTRA);
  assert.equal(metaIds.length, 150 + __EXTRA);

  assert.deepEqual(
    catalogIds.filter(id => !Object.hasOwn(EXERCISE_METADATA, id)),
    [],
    'Every catalog exercise must have metadata',
  );
  assert.deepEqual(
    profileIds.filter(id => !Object.hasOwn(EXERCISE_METADATA, id)),
    [],
    'Every EXERCISE_PROFILES entry must have metadata',
  );
  assert.deepEqual(
    metaIds.filter(id => !Object.hasOwn(EXERCISE_PROFILES, id)),
    [],
    'No orphan metadata entries',
  );
});

test('all 150 metadata entries satisfy schema, canonical muscle IDs, stimulus enums, and doseEnvelope', () => {
  for (const [id, meta] of Object.entries(EXERCISE_METADATA)) {
    assert.equal(validateExerciseMetadataEntry(meta), true, `Schema validation failed for ${id}`);
    assert.equal(TIER_SET.has(meta.tier), true, `Invalid tier for ${id}`);
    assert.equal(REGION_SET.has(meta.bodyRegion), true, `Invalid bodyRegion for ${id}`);
    assert.equal(STIMULUS_SET.has(meta.primaryStimulus), true, `Invalid primaryStimulus for ${id}`);
    assert.ok(meta.primaryMuscles.length >= 1, `Empty primaryMuscles for ${id}`);
    for (const m of meta.primaryMuscles) {
      assert.equal(CANONICAL_MUSCLE_SET.has(m), true, `Invalid primary muscle ${m} on ${id}`);
    }
    for (const m of meta.secondaryMuscles) {
      assert.equal(CANONICAL_MUSCLE_SET.has(m), true, `Invalid secondary muscle ${m} on ${id}`);
      assert.equal(
        meta.primaryMuscles.includes(m),
        false,
        `Muscle ${m} appears in both primary and secondary for ${id}`,
      );
    }
    assert.equal(
      meta.doseEnvelope.unit,
      EXERCISE_PROFILES[id].unit,
      `doseEnvelope.unit mismatch for ${id}`,
    );
  }
});

test('difficulty is monotonic across all regressions -> progressions in EXERCISE_PROFILES', () => {
  for (const [id, prof] of Object.entries(EXERCISE_PROFILES)) {
    const d = EXERCISE_METADATA[id].difficulty;
    for (const regId of prof.regressions || []) {
      const regDiff = EXERCISE_METADATA[regId].difficulty;
      assert.ok(
        regDiff <= d,
        `Regression monotonicity violated: ${regId} (${regDiff}) -> ${id} (${d})`,
      );
    }
    for (const progId of prof.progressions || []) {
      const progDiff = EXERCISE_METADATA[progId].difficulty;
      assert.ok(
        d <= progDiff,
        `Progression monotonicity violated: ${id} (${d}) -> ${progId} (${progDiff})`,
      );
    }
  }
});

test('getExerciseMetadata safely handles valid, unknown, and prototype keys', () => {
  const pushUp = getExerciseMetadata('push-up');
  assert.ok(pushUp);
  assert.equal(pushUp.difficulty, 5);
  assert.equal(getExerciseMetadata('non-existent-drill'), null);
  assert.equal(getExerciseMetadata('toString'), null);
  assert.equal(getExerciseMetadata(null), null);
});

test('enrichExerciseWithMetadata merges metadata and profile without clobbering ex properties', () => {
  const ex = { id: 'strict-pull-up', name: 'Strict pull-up', sets: 4, unit: 'reps' };
  const enriched = enrichExerciseWithMetadata(ex, EXERCISE_PROFILES['strict-pull-up']);
  assert.equal(enriched.id, 'strict-pull-up');
  assert.equal(enriched.sets, 4);
  assert.equal(enriched.pattern, 'pull');
  assert.equal(enriched.difficulty, EXERCISE_METADATA['strict-pull-up'].difficulty);
  assert.deepEqual(enriched.primaryMuscles, ['lats_teres', 'upper_back_scapular']);
  assert.equal(enriched.metadata, EXERCISE_METADATA['strict-pull-up']);
});

test('resolveProgressionStep traverses ladders monotonically by difficulty and respects equipmentIds', () => {
  // With pull-up bar, scapular-pull-up -> strict-pull-up -> lock-off-pull-up
  const withBar = resolveProgressionStep('scapular-pull-up', 2, {
    equipmentIds: ['bar'],
    profiles: EXERCISE_PROFILES,
  });
  assert.equal(withBar.exerciseId, 'lock-off-pull-up');
  assert.equal(withBar.stepsTaken, 2);
  assert.deepEqual(withBar.path, ['scapular-pull-up', 'strict-pull-up', 'lock-off-pull-up']);
  assert.ok(withBar.difficulty > EXERCISE_METADATA['scapular-pull-up'].difficulty);

  // Without pull-up bar, scapular-pull-up cannot progress to strict-pull-up
  const withoutBar = resolveProgressionStep('scapular-pull-up', 1, {
    equipmentIds: [],
    profiles: EXERCISE_PROFILES,
  });
  assert.equal(withoutBar.exerciseId, 'scapular-pull-up');
  assert.equal(withoutBar.stepsTaken, 0);

  // Step 0 is a no-op
  const zeroStep = resolveProgressionStep('push-up', 0, {
    equipmentIds: [],
    profiles: EXERCISE_PROFILES,
  });
  assert.equal(zeroStep.exerciseId, 'push-up');
  assert.equal(zeroStep.stepsTaken, 0);
});

test('resolveProgressionStep respects fingerBlocked and soreness constraints', () => {
  // When fingerBlocked is true, bm-ramp-hang cannot progress to bm-density-hang or bm-max-hang
  const blockedProg = resolveProgressionStep('bm-ramp-hang', 1, {
    equipmentIds: ['bm1000'],
    fingerBlocked: true,
    profiles: EXERCISE_PROFILES,
  });
  assert.equal(blockedProg.exerciseId, 'bm-ramp-hang');
  assert.equal(blockedProg.stepsTaken, 0);

  // When fingerBlocked is true, regressing from bm-density-hang skips board-hang (heavy finger) and lands on bm-ramp-hang -> forearm-release
  const blockedReg = resolveProgressionStep('bm-density-hang', -2, {
    equipmentIds: ['bm1000'],
    fingerBlocked: true,
    profiles: EXERCISE_PROFILES,
  });
  assert.equal(blockedReg.exerciseId, 'forearm-release');
  assert.equal(blockedReg.stepsTaken, -2);
  assert.deepEqual(blockedReg.path, ['bm-density-hang', 'bm-ramp-hang', 'forearm-release']);

  // Soreness >= 2 on knees blocks progressing from bodyweight-squat onto knee-stressing progressions
  const soreKnees = resolveProgressionStep('bodyweight-squat', 1, {
    equipmentIds: [],
    soreness: { knees: 2 },
    profiles: EXERCISE_PROFILES,
  });
  assert.equal(soreKnees.exerciseId, 'bodyweight-squat');
  assert.equal(soreKnees.stepsTaken, 0);

  // Also works when profiles argument is omitted (uses embedded fallback ladders)
  const fallback = resolveProgressionStep('push-up', 1, { equipmentIds: [] });
  assert.ok(['tempo-push-up', 'pike-push-up'].includes(fallback.exerciseId));
  assert.equal(fallback.stepsTaken, 1);
});

test('all 10 mocap exercises pass metadata validation and resolveProgressionStep without profiles', () => {
  for (const [id, ex] of Object.entries(__MOCAP)) {
    const meta = getExerciseMetadata(id);
    assert.ok(meta, `Missing metadata for ${id}`);
    assert.equal(validateExerciseMetadataEntry(meta), true, `Invalid metadata for ${id}`);
    assert.equal(meta.doseEnvelope.unit, ex.profile.unit, `Unit mismatch for ${id}`);
  }

  // Test INTERNAL_LADDERS & INTERNAL_GEAR_MAP when profiles argument is omitted
  assert.equal(resolveProgressionStep('tibialis-raise', 1, { equipmentIds: [] }).exerciseId, 'calf-raise');
  assert.equal(resolveProgressionStep('tibialis-raise', -1, { equipmentIds: [] }).exerciseId, 'ankle-rock');
  assert.equal(resolveProgressionStep('bent-knee-soleus-hold', 1, { equipmentIds: [] }).exerciseId, 'single-leg-calf-hold');
  assert.equal(resolveProgressionStep('bent-knee-soleus-hold', -1, { equipmentIds: [] }).exerciseId, 'bent-knee-calf-raise');
  assert.equal(resolveProgressionStep('single-leg-calf-hold', -1, { equipmentIds: [] }).exerciseId, 'bent-knee-soleus-hold');
  assert.equal(resolveProgressionStep('pallof-press', 1, { equipmentIds: ['band'] }).exerciseId, 'hardstyle-plank');
  assert.equal(resolveProgressionStep('pallof-press', -1, { equipmentIds: [] }).exerciseId, 'dead-bug');
  assert.equal(resolveProgressionStep('banded-glute-bridge', 1, { equipmentIds: ['band'] }).exerciseId, 'single-leg-bridge');
  assert.equal(resolveProgressionStep('banded-glute-bridge', -1, { equipmentIds: [] }).exerciseId, 'side-lying-hip-abduction');
  assert.equal(resolveProgressionStep('prone-y-raise', -1, { equipmentIds: [] }).exerciseId, 'prone-t-raise');
  assert.equal(resolveProgressionStep('band-external-rotation', 1, { equipmentIds: [] }).exerciseId, 'prone-y-raise');
  assert.equal(resolveProgressionStep('band-external-rotation', -1, { equipmentIds: [] }).exerciseId, 'prone-t-raise');
  assert.equal(resolveProgressionStep('banded-monster-walk', 1, { equipmentIds: [] }).exerciseId, 'skater-step');
  assert.equal(resolveProgressionStep('banded-monster-walk', -1, { equipmentIds: [] }).exerciseId, 'side-lying-hip-abduction');
  assert.equal(resolveProgressionStep('alternate-leg-bound', -1, { equipmentIds: [] }).exerciseId, 'skater-bound');
  assert.equal(resolveProgressionStep('wrist-extensor-curl', -1, { equipmentIds: [] }).exerciseId, 'wrist-rock');

  // Verify INTERNAL_GEAR_MAP gates band/dumbbell exercises without profiles when gear is missing
  // (e.g. single-leg-calf-hold can still regress to bent-knee-soleus-hold because 'Clear wall' is always available)
  assert.equal(resolveProgressionStep('single-leg-calf-hold', -1, { equipmentIds: [] }).stepsTaken, -1);
});
