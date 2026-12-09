import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_MUSCLE_IDS,
  DIFFICULTY_SNAP_LANDMARKS,
  LITERATURE_CITATIONS,
  MUSCLE_TAXONOMY,
  SCIENTIFIC_METHODS_REGISTRY,
  clampDifficultyScalePct,
  computeConcurrentInterference,
  computeDifficultyScaleAdjustment,
  computeMultiSystemLoadModel,
  computeMuscleVolumeAndRecovery,
  difficultyScalePctToEffortId,
  effortToDifficultyScalePct,
  estimateAthleteCapacityState,
} from './science.mjs';

const DAY_MS = 86400000;
const HOUR_MS = 3600000;

describe('Literature citations, methods registry, and muscle taxonomy', () => {
  it('verifies all method citationIds exist in LITERATURE_CITATIONS with PMID or DOI', () => {
    const citationKeys = Object.keys(LITERATURE_CITATIONS);
    assert.ok(citationKeys.length >= 15);
    for (const cit of Object.values(LITERATURE_CITATIONS)) {
      assert.ok(cit.id && cit.authors && cit.year && cit.title && cit.url);
      assert.ok(cit.pmid || cit.doi, `Citation ${cit.id} must have pmid or doi`);
    }
    for (const method of Object.values(SCIENTIFIC_METHODS_REGISTRY)) {
      assert.ok(method.id && method.name && method.domain && method.summary);
      assert.ok(Array.isArray(method.athleteTiers) && method.athleteTiers.length === 4);
      assert.ok(Array.isArray(method.citationIds) && method.citationIds.length > 0);
      for (const cId of method.citationIds) {
        assert.ok(LITERATURE_CITATIONS[cId], `Missing citation ${cId} for method ${method.id}`);
      }
    }
  });

  it('defines all 18 canonical muscles with monotonic tier MEV <= MAV <= MRV landmarks', () => {
    const expected = [
      'finger_flexors',
      'forearm_extensors_pronators',
      'lats_teres',
      'upper_back_scapular',
      'biceps_brachialis',
      'pecs',
      'anterior_delts',
      'lateral_posterior_delts',
      'triceps',
      'core_anterior',
      'core_obliques',
      'lower_back_erectors',
      'glutes',
      'quads',
      'hamstrings',
      'hip_flexors_adductors',
      'calves_achilles',
      'tibialis_foot',
    ];
    assert.deepEqual([...CANONICAL_MUSCLE_IDS].sort(), [...expected].sort());
    for (const mId of expected) {
      const m = MUSCLE_TAXONOMY[mId];
      assert.ok(m.label && ['upper', 'lower', 'core'].includes(m.region));
      assert.ok(m.recoveryHours >= 24 && m.recoveryHours <= 72);
      for (const tier of ['foundation', 'intermediate', 'advanced', 'elite']) {
        assert.ok(m.mev[tier] <= m.mav[tier][0], `${mId} ${tier} mev <= mav[0]`);
        assert.ok(m.mav[tier][0] <= m.mav[tier][1], `${mId} ${tier} mav[0] <= mav[1]`);
        assert.ok(m.mav[tier][1] <= m.mrv[tier], `${mId} ${tier} mav[1] <= mrv`);
      }
    }
  });
});

describe('computeMultiSystemLoadModel', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');

  it('returns under status and zero strain for empty history', () => {
    const model = computeMultiSystemLoadModel([], now, []);
    assert.equal(model.muscular.status, 'under');
    assert.equal(model.cns.status, 'under');
    assert.equal(model.tendon.status, 'under');
    assert.equal(model.foster.strain, 0);
  });

  it('tracks optimal steady load vs acute spike and high monotony', () => {
    const steadySessions = [];
    for (let d = 27; d >= 0; d -= 1) {
      if (d % 2 === 0) {
        steadySessions.push({
          date: now - d * DAY_MS,
          seconds: 3000,
          sessionRpe: 7,
          plan: 'strength',
        });
      }
    }
    const steady = computeMultiSystemLoadModel(steadySessions, now, []);
    assert.equal(steady.muscular.status, 'optimal');
    assert.ok(steady.muscular.ewmaAcwr >= 0.8 && steady.muscular.ewmaAcwr <= 1.3);

    const spikeSessions = [
      ...steadySessions,
      { date: now - 2 * DAY_MS, seconds: 5400, sessionRpe: 9.5, plan: 'climb', fingerWorkoutId: 'max-hang' },
      { date: now - 1 * DAY_MS, seconds: 5400, sessionRpe: 9.5, plan: 'climb', fingerWorkoutId: 'max-hang' },
      { date: now - 4 * HOUR_MS, seconds: 5400, sessionRpe: 9.5, plan: 'climb', fingerWorkoutId: 'max-hang' },
    ];
    const spiked = computeMultiSystemLoadModel(spikeSessions, now, []);
    assert.equal(spiked.tendon.status, 'spike');
    assert.ok(spiked.tendon.ewmaAcwr > 1.5);

    const monotonous = [];
    for (let d = 6; d >= 0; d -= 1) {
      monotonous.push({ date: now - d * DAY_MS, seconds: 3600, sessionRpe: 8 });
    }
    const monoModel = computeMultiSystemLoadModel(monotonous, now, []);
    assert.ok(monoModel.foster.monotony > 2.0);
    assert.equal(monoModel.foster.highMonotonyRisk, true);
  });

  it('incorporates crossAppRuns into tendon and muscular systems', () => {
    const runs = [
      { occurred_at: new Date(now - 1 * DAY_MS).toISOString(), duration_min: 90, rpe: 8.5, lower_body_load: 85 },
    ];
    const withRuns = computeMultiSystemLoadModel([], now, runs);
    assert.ok(withRuns.tendon.atl > 0);
    assert.ok(withRuns.muscular.atl > 0);
  });
});

describe('computeMuscleVolumeAndRecovery', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const metaLookup = {
    'pull-up': {
      primaryMuscles: ['lats_teres'],
      secondaryMuscles: ['biceps_brachialis', 'upper_back_scapular'],
      recoveryHours: 48,
    },
    'rdl': {
      primaryMuscles: ['hamstrings', 'glutes'],
      secondaryMuscles: ['lower_back_erectors'],
      recoveryHours: 72,
    },
  };

  it('counts 1.0 primary and 0.5 secondary fractional sets weighted by RIR', () => {
    const sessions = [
      {
        date: now - 24 * HOUR_MS,
        sessionRpe: 8,
        exercises: [
          {
            id: 'pull-up',
            sets: [
              { reps: 8, rir: 2, completed: true }, // 1.0
              { reps: 8, rir: 2, completed: true }, // 1.0
              { reps: 8, rir: 6, completed: true }, // 0.5
              { reps: 8, rir: 1, completed: false }, // skipped
            ],
          },
        ],
      },
    ];
    const planned = [{ exercises: [{ id: 'pull-up', targetSets: 4 }] }];
    const vol = computeMuscleVolumeAndRecovery(sessions, planned, 'intermediate', metaLookup, now);

    assert.equal(vol.lats_teres.completedSets, 2.5);
    assert.equal(vol.biceps_brachialis.completedSets, 1.25);
    assert.equal(vol.lats_teres.plannedSets, 4);
    assert.equal(vol.lats_teres.band, 'below_mev');
    assert.equal(vol.lats_teres.recoveryPct, 50);
    assert.equal(vol.pecs.recoveryPct, 100);
  });
});

describe('estimateAthleteCapacityState', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');

  it('tracks lift e1RM and fingerboard critical force via 1D Kalman filter', () => {
    const profile = { benchmarks: { bodyweightKg: 75, maxHang10sAddedKg: 25 } };
    const sessions = [
      {
        date: now - 20 * DAY_MS,
        exercises: [
          { id: 'back-squat', sets: [{ loadKg: 100, reps: 5, rir: 2 }] },
          { id: 'max-hang-20mm', edgeMm: 20, sets: [{ addedKg: 25, holdSec: 10 }] },
        ],
      },
      {
        date: now - 2 * DAY_MS,
        exercises: [
          { id: 'back-squat', sets: [{ loadKg: 110, reps: 5, rir: 1 }] },
          { id: 'max-hang-20mm', edgeMm: 20, sets: [{ addedKg: 30, holdSec: 10 }] },
        ],
      },
    ];

    const state = estimateAthleteCapacityState(sessions, profile, now);
    assert.ok(state.lifts['back-squat'].e1rmKg > 116);
    assert.ok(state.lifts['back-squat'].trend28dKg > 0);
    assert.ok(state.lifts['back-squat'].sd > 0);
    assert.ok(state.finger.maxHang20mmPctBw > 133);
    assert.ok(state.finger.criticalForcePctBw > 55);
    assert.ok(state.finger.wPrimeJ > 0);
    assert.ok(state.finger.trend28dPct > 0);
  });
});

describe('computeConcurrentInterference', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');

  it('flags incoming run interference and outgoing heavy eccentric leg caution', () => {
    const crossApp = {
      peerLoad: [
        {
          source_app: 'biegatak',
          occurred_at: new Date(now - 5 * HOUR_MS).toISOString(),
          distance_km: 18,
          elevation_gain_m: 450,
          rpe: 8.5,
          lower_body_load: 82,
        },
      ],
    };
    const sessions = [
      {
        date: now - 8 * HOUR_MS,
        plan: 'run',
        sessionRpe: 8.5,
        exercises: [{ id: 'bulgarian-split-squat' }],
      },
    ];
    const res = computeConcurrentInterference(sessions, crossApp, now);
    assert.ok(res.incomingRunInterferenceScore >= 75);
    assert.ok(res.outgoingRunCautionScore >= 70);
    assert.equal(res.hoursSinceHardRun, 5);
    assert.equal(res.hoursSinceHeavyEccentricLegs, 8);
    assert.ok(res.recommendedLowerBodyScale < 1.0);
  });

  it('returns zero interference when fresh', () => {
    const res = computeConcurrentInterference([], null, now);
    assert.equal(res.incomingRunInterferenceScore, 0);
    assert.equal(res.outgoingRunCautionScore, 0);
    assert.equal(res.recommendedLowerBodyScale, 1.0);
  });
});

describe('Difficulty scale landmarks and adjustments', () => {
  it('clamps to -50..+50 step 5 and maps landmarks cleanly', () => {
    assert.equal(DIFFICULTY_SNAP_LANDMARKS.length, 4);
    assert.equal(clampDifficultyScalePct(72), 50);
    assert.equal(clampDifficultyScalePct(-63), -50);
    assert.equal(clampDifficultyScalePct(17), 15);
    assert.equal(clampDifficultyScalePct(-2), 0);

    assert.equal(effortToDifficultyScalePct('easy'), -35);
    assert.equal(effortToDifficultyScalePct('standard'), 0);
    assert.equal(effortToDifficultyScalePct('hard'), 20);
    assert.equal(effortToDifficultyScalePct('advanced'), 40);

    assert.equal(difficultyScalePctToEffortId(-35), 'easy');
    assert.equal(difficultyScalePctToEffortId(0), 'standard');
    assert.equal(difficultyScalePctToEffortId(20), 'hard');
    assert.equal(difficultyScalePctToEffortId(40), 'advanced');
  });

  it('applies tendon/CNS spike guardrail when scaling upward', () => {
    const normal = computeDifficultyScaleAdjustment(40, { goal: 'hypertrophy' });
    assert.equal(normal.effectiveEffortId, 'advanced');
    assert.ok(normal.rirDelta < 0);
    assert.ok(normal.rpeDelta > 0);
    assert.ok(normal.loadMultiplier > 1.05);
    assert.equal(normal.progressionStepDelta, 1);
    assert.equal(normal.guardrailWarning, null);

    const guarded = computeDifficultyScaleAdjustment(40, {
      goal: 'hypertrophy',
      systemLoads: { tendon: { status: 'spike' }, cns: { status: 'optimal' } },
    });
    assert.ok(guarded.guardrailWarning);
    assert.ok(guarded.loadMultiplier <= 1.02);
    assert.ok(guarded.setMultiplier <= 1.0);
    assert.equal(guarded.progressionStepDelta, 0);
  });
});
