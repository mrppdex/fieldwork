import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BODY_ZONES,
  DEFAULT_CHECKIN,
  EXERCISE_PROFILES,
  EXPERIENCE_TIERS,
  MESOCYCLE_PHASES,
  MOVEMENT_PATTERNS,
  SCHEMA_VERSION,
  TRAINING_GOALS,
  buildAdaptiveSession,
  computeAnalytics,
  computeDashboardStats,
  computeReadiness,
  createDefaultProfile,
  evaluateSetAutoregulation,
  exportBackup,
  generateMesocycle,
  getHoldStats,
  hasEquipmentFor,
  importBackup,
  materializePlannedMicrocycle,
  migrateState,
  parseSetsAndTargetsFromDose,
  recordCompletedSession,
} from './adaptive.mjs';
import { getExerciseById, getExerciseCatalog, getExercisePrescription } from './engine.mjs';
import { MOCAP_EXERCISES as __MOCAP } from './mocap-exercises.mjs';
const __EXTRA_IDS = Object.keys(__MOCAP);
const __EXTRA = __EXTRA_IDS.length;


const motionIds = readFileSync(new URL('./motion-ids.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map(line => line.split(' — ')[0]);

test('every motion-ids.txt exercise is profiled and all swap/regression/progression targets are valid and non-aggravating', () => {
  const catalogIds = getExerciseCatalog().map(e => e.id).sort();
  assert.deepEqual(catalogIds, [...motionIds, ...__EXTRA_IDS].sort());
  assert.equal(catalogIds.length, 150 + __EXTRA);

  const profileIds = Object.keys(EXERCISE_PROFILES).sort();
  assert.deepEqual(profileIds, [...motionIds, ...__EXTRA_IDS].sort());

  const validSet = new Set([...motionIds, ...__EXTRA_IDS]);
  const validPatterns = new Set(MOVEMENT_PATTERNS.map(p => p.id));
  const validZones = new Set(BODY_ZONES.map(z => z.id));

  for (const [id, prof] of Object.entries(EXERCISE_PROFILES)) {
    assert.ok(validPatterns.has(prof.pattern), `invalid pattern ${prof.pattern} on ${id}`);
    assert.ok(Array.isArray(prof.stressZones));
    for (const z of prof.stressZones) assert.ok(validZones.has(z), `invalid stressZone ${z} on ${id}`);
    assert.ok(['reps', 'seconds', 'kg_hang'].includes(prof.unit), `invalid unit on ${id}`);
    if (prof.unit === 'reps') {
      assert.ok(Number.isFinite(prof.defaultReps) && prof.defaultHoldSec == null, `unit/default mismatch on ${id}`);
    } else {
      assert.ok(Number.isFinite(prof.defaultHoldSec) && prof.defaultReps == null, `unit/default mismatch on ${id}`);
      if (prof.unit === 'kg_hang') assert.ok(prof.pctOfMax >= 0.5 && prof.pctOfMax <= 1.0, `invalid pctOfMax on ${id}`);
    }
    for (const r of prof.regressions) {
      assert.ok(validSet.has(r), `invalid regression ${r} on ${id}`);
      assert.notEqual(r, id, `self-loop regression on ${id}`);
    }
    for (const p of prof.progressions) {
      assert.ok(validSet.has(p), `invalid progression ${p} on ${id}`);
      assert.notEqual(p, id, `self-loop progression on ${id}`);
    }
    for (const [zone, swapId] of Object.entries(prof.jointFriendlySwaps)) {
      assert.ok(validZones.has(zone), `invalid zone ${zone} on ${id}`);
      assert.ok(validSet.has(swapId), `invalid swap ${swapId} on ${id}`);
      assert.notEqual(swapId, id, `self-loop swap on ${id}`);
      assert.ok(
        !EXERCISE_PROFILES[swapId].stressZones.includes(zone),
        `jointFriendlySwaps.${zone} on ${id} points to ${swapId} which also stresses ${zone}`,
      );
    }
  }

  assert.ok(EXERCISE_PROFILES['burpee'].regressions.includes('step-back-burpee'));
  assert.ok(EXERCISE_PROFILES['bm-density-hang'].regressions.includes('board-hang'));
  assert.ok(EXERCISE_PROFILES['pistol-squat'].regressions.includes('bulgarian-split-squat'));
  assert.ok(EXERCISE_PROFILES['mountain-climber-sprint'].regressions.includes('slow-mountain-climber'));

  // Full-graph DFS acyclicity verification across all 94 profiles for both regressions and progressions
  for (const field of ['regressions', 'progressions']) {
    const color = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = visited
    const dfs = (id, path) => {
      const state = color.get(id) || 0;
      assert.notEqual(state, 1, `cycle detected in ${field}: ${[...path, id].join(' -> ')}`);
      if (state === 2) return;
      color.set(id, 1);
      for (const nextId of EXERCISE_PROFILES[id][field]) {
        dfs(nextId, [...path, id]);
      }
      color.set(id, 2);
    };
    for (const id of Object.keys(EXERCISE_PROFILES)) dfs(id, []);
  }
});

test('migrateState safely upgrades legacy fieldwork.setup and fieldwork.sessions and supports JSON backup roundtrip', () => {
  const legacySetup = {
    plan: 'climb',
    minutes: 45,
    gear: ['bm1000', 'bar', 'unknown-item'],
    effort: 'advanced',
    handstandStage: 'wall',
    fingerWorkout: 'b',
  };
  const now = Date.now();
  const legacySessions = [
    { plan: 'climb', seconds: 2400, date: now - 3 * 86400000 },
    { plan: 'invalid-plan', seconds: 1000, date: now },
    { plan: 'run', seconds: -5, date: now },
    { plan: 'climb', seconds: 2400, date: now - 3 * 86400000 }, // duplicate
  ];

  const migrated = migrateState({ setup: legacySetup, sessions: legacySessions });
  assert.equal(migrated.version, SCHEMA_VERSION);
  assert.equal(migrated.profile.primaryPlan, 'climb');
  assert.equal(migrated.profile.sessionMinutes, 45);
  assert.deepEqual(migrated.profile.equipment, ['bm1000', 'bar']);
  assert.equal(migrated.profile.experience, 'advanced');
  assert.equal(migrated.sessions.length, 1);
  assert.equal(migrated.mesocycle.weeks.length, 5);

  const json = exportBackup(migrated);
  const restored = importBackup(json);
  assert.equal(restored.ok, true);
  assert.equal(restored.state.profile.primaryPlan, 'climb');
  assert.equal(restored.state.sessions.length, 1);

  const bad = importBackup('{not valid json');
  assert.equal(bad.ok, false);
  assert.ok(bad.error);
});

test('generateMesocycle builds a 5-week wave and enforces Beastmaker 2x/week + 48h spacing', () => {
  const profile = createDefaultProfile({
    plan: 'fingers',
    secondaryPlans: ['climb', 'cali'],
    goal: 'strength',
    experience: 'intermediate',
    weeklyFrequency: 5,
    sessionMinutes: 40,
    equipment: ['bm1000', 'bar', 'pinch'],
  });
  const meso = generateMesocycle(profile);
  assert.equal(meso.weeks.length, 5);
  assert.deepEqual(
    meso.weeks.map(w => w.phase),
    ['accumulation', 'accumulation', 'intensification', 'peak', 'deload'],
  );

  for (const week of meso.weeks) {
    assert.equal(week.days.length, 7);
    const active = week.days.filter(d => !d.isRest);
    assert.equal(active.length, 5);
    const fingerDays = active.filter(d => d.planId === 'fingers');
    assert.ok(fingerDays.length <= 2, `week ${week.week} exceeded 2 finger sessions`);
    for (let i = 1; i < fingerDays.length; i++) {
      assert.ok(fingerDays[i].dayIndex - fingerDays[i - 1].dayIndex >= 2, 'finger sessions must not be back-to-back');
    }
  }
});

test('computeReadiness scores 0-100, flags cumulative fatigue, and enforces Beastmaker 2x/week guardrail', () => {
  const now = Date.now();
  const profile = createDefaultProfile({ plan: 'fingers', equipment: ['bm1000'] });

  const primed = computeReadiness({ sleep: 5, energy: 5, motivation: 5, soreness: {} }, profile, [], now);
  assert.ok(primed.score >= 85);
  assert.equal(primed.band, 'primed');
  assert.equal(primed.fingerGuardrail.blocked, false);

  const fatiguedSessions = [
    { plan: 'fingers', seconds: 2400, date: now - 4 * 86400000, sessionRpe: 9, fatigue: 4 },
    { plan: 'fingers', seconds: 2400, date: now - 2 * 86400000, sessionRpe: 9, fatigue: 5 },
  ];
  const tired = computeReadiness(
    { sleep: 2, energy: 2, motivation: 3, soreness: { fingers: 3, shoulders: 2 } },
    profile,
    fatiguedSessions,
    now,
  );
  assert.ok(tired.score < 45);
  assert.ok(['caution', 'recover'].includes(tired.band));
  assert.equal(tired.fatigueAlert.triggered, true);
  assert.equal(tired.fingerGuardrail.blocked, true);
  assert.equal(tired.fingerGuardrail.sessionsLast7Days, 2);
});

test('buildAdaptiveSession live-swaps aggravating exercises on soreness, respects tendon guardrail, and keeps valid motion IDs', () => {
  const now = Date.now();
  const profile = createDefaultProfile({
    plan: 'cali',
    equipment: ['bar', 'band'],
    experience: 'intermediate',
    benchmarks: { bodyweightKg: 72, maxHang10sAddedKg: 14 },
  });

  // Severe knee and wrist soreness should swap squats/push-ups to joint-friendly valid motion IDs
  const soreSession = buildAdaptiveSession({
    profile,
    checkIn: { sleep: 3, energy: 3, motivation: 4, soreness: { knees: 3, wrists: 3 } },
    planId: 'cali',
    minutes: 35,
    now,
  });

  assert.equal(soreSession.blocks.length, 3);
  const mainExercises = soreSession.blocks[1].exercises;
  assert.ok(mainExercises.some(e => e.swapped && e.swapReason));
  for (const blk of soreSession.blocks) {
    for (const ex of blk.exercises) {
      assert.ok(getExerciseById(ex.id), `exercise ${ex.id} must exist in motion catalog`);
    }
  }
  assert.ok(soreSession.adaptations.some(a => a.type === 'swap'));
  assert.ok(soreSession.adaptations.some(a => a.type === 'soreness'));

  // Beastmaker guardrail replaces heavy hangs when 2 finger sessions already occurred in 7 days
  const fingerProfile = createDefaultProfile({
    plan: 'fingers',
    equipment: ['bm1000', 'pinch', 'band'],
    benchmarks: { bodyweightKg: 70, maxHang10sAddedKg: 15 },
  });
  const recentFingers = [
    { plan: 'fingers', seconds: 2400, date: now - 5 * 86400000, sessionRpe: 8 },
    { plan: 'fingers', seconds: 2400, date: now - 2 * 86400000, sessionRpe: 8 },
  ];
  const guarded = buildAdaptiveSession({
    profile: fingerProfile,
    checkIn: DEFAULT_CHECKIN,
    history: recentFingers,
    planId: 'fingers',
    minutes: 40,
    now,
  });
  assert.ok(guarded.adaptations.some(a => a.type === 'tendon_guardrail'));
  assert.ok(guarded.blocks[1].exercises.some(e => e.deltas.includes('Tendon guardrail')));

  // Fresh Beastmaker session computes prescribed hang load from 10s max benchmark and climbingGrade
  const freshFinger = buildAdaptiveSession({
    profile: { ...fingerProfile, climbingGrade: '8a' },
    checkIn: DEFAULT_CHECKIN,
    history: [],
    planId: 'fingers',
    minutes: 45,
    fingerWorkoutId: 'a',
    now,
  });
  assert.equal(freshFinger.climbingGrade, '8a');
  const maxHang = freshFinger.blocks[1].exercises.find(e => e.id === 'bm-max-hang');
  assert.ok(maxHang);
  assert.ok(Number.isFinite(maxHang.targetLoadKg));
  assert.ok(maxHang.boardHoldKey && maxHang.gripType && maxHang.holdName);
});

test('evaluateSetAutoregulation responds to pain, RPE spikes, and easy sets', () => {
  const ex = { id: 'push-up', targetReps: 10, targetRpe: 8, targetRir: 2, restSec: 60 };

  const pain = evaluateSetAutoregulation(ex, [{ reps: 4, rpe: 6, quality: 'pain' }]);
  assert.equal(pain.status, 'stop_pain');

  const spiked = evaluateSetAutoregulation(ex, [{ reps: 8, rpe: 9.5, quality: 'grind' }]);
  assert.equal(spiked.status, 'ease_off');
  assert.equal(spiked.nextSetTarget.reps, 9);
  assert.equal(spiked.nextSetTarget.restSec, 90);

  const easy = evaluateSetAutoregulation(ex, [{ reps: 10, rpe: 6, quality: 'clean' }]);
  assert.equal(easy.status, 'push');
  assert.equal(easy.nextSetTarget.reps, 11);

  const onTrack = evaluateSetAutoregulation(ex, [{ reps: 10, rpe: 8, quality: 'clean' }]);
  assert.equal(onTrack.status, 'on_track');
});

test('recordCompletedSession updates progression, detects PRs, triggers auto-deload, and feeds next session + analytics', () => {
  const now = Date.now();
  let state = migrateState({
    setup: { plan: 'cali', minutes: 35, gear: ['bar', 'band'], effort: 'hard' },
    sessions: [],
  });

  // Session 1: clean, low RPE -> should progress push-up and strict-pull-up next time
  const res1 = recordCompletedSession(state, {
    plan: 'cali',
    seconds: 2100,
    date: now - 3 * 86400000,
    readiness: { score: 84, band: 'primed', soreness: {} },
    sessionRpe: 6.5,
    fatigue: 2,
    pump: 3,
    sorenessTags: ['shoulders'],
    notes: 'Felt snappy',
    exercises: [
      {
        id: 'strict-pull-up',
        name: 'Strict pull-up',
        sets: [
          { reps: 8, rpe: 7, quality: 'clean' },
          { reps: 8, rpe: 7, quality: 'clean' },
        ],
      },
      {
        id: 'tempo-push-up',
        name: 'Tempo push-up',
        sets: [
          { reps: 9, rpe: 6.5, quality: 'clean' },
          { reps: 9, rpe: 7, quality: 'clean' },
        ],
      },
    ],
  });
  state = res1.state;
  assert.equal(state.sessions.length, 1);
  assert.equal(res1.autoDeloadTriggered, false);
  assert.ok(res1.nextSessionChanges.some(c => c.exerciseId === 'strict-pull-up' && c.direction === 'up'));
  assert.equal(state.exerciseState['strict-pull-up'].repAdjustment, 1);

  // Verify NEXT session actually reflects the +1 rep progression!
  const nextSession = buildAdaptiveSession({
    profile: state.profile,
    mesocycle: state.mesocycle,
    checkIn: DEFAULT_CHECKIN,
    history: state.sessions,
    exerciseState: state.exerciseState,
    planId: 'cali',
    minutes: 35,
    now,
  });
  const nextPull = nextSession.blocks[1].exercises.find(e => e.id === 'strict-pull-up');
  assert.ok(nextPull);
  assert.ok(nextPull.deltas.some(d => /\+\d+ rep/.test(d)));

  // Session 2: higher reps -> PR detected! Plus high RPE
  const res2 = recordCompletedSession(state, {
    plan: 'cali',
    seconds: 2200,
    date: now - 2 * 86400000,
    readiness: { score: 70, band: 'ready', soreness: {} },
    sessionRpe: 9.5,
    fatigue: 5,
    exercises: [
      {
        id: 'strict-pull-up',
        name: 'Strict pull-up',
        sets: [{ reps: 10, rpe: 9.5, quality: 'grind' }],
      },
    ],
  });
  state = res2.state;
  assert.equal(res2.newPRs.length, 1);
  assert.equal(res2.newPRs[0].exerciseId, 'strict-pull-up');
  assert.equal(res2.newPRs[0].value, 10);

  // Session 3: second consecutive high-RPE session -> auto-deload triggered
  const res3 = recordCompletedSession(state, {
    plan: 'cali',
    seconds: 2000,
    date: now - 1 * 86400000,
    readiness: { score: 52, band: 'caution', soreness: {} },
    sessionRpe: 9.2,
    fatigue: 4,
    exercises: [
      {
        id: 'tempo-push-up',
        name: 'Tempo push-up',
        sets: [{ reps: 8, rpe: 9.5, quality: 'grind' }],
      },
    ],
  });
  state = res3.state;
  assert.equal(res3.autoDeloadTriggered, true);
  assert.ok(res3.nextSessionChanges.some(c => c.direction === 'deload'));

  // Analytics reflect all 3 sessions, PR wall, trends, and recovery status
  const analytics = computeAnalytics(state, now);
  assert.equal(analytics.summary.totalSessions, 3);
  assert.ok(analytics.summary.totalMinutes > 0);
  assert.equal(analytics.strengthTrend.length, 3);
  assert.equal(analytics.weeklyVolume.length, 8);
  assert.equal(analytics.readinessCorrelation.length, 3);
  assert.ok(analytics.prWall.some(pr => pr.exerciseId === 'strict-pull-up' && pr.value === 10));
  assert.ok(analytics.patternBalance.length > 0);
  assert.ok(['fresh', 'recovering', 'fatigued'].includes(analytics.recoveryStatus.overall));
});

test('constants export complete metadata for UI rendering', () => {
  assert.equal(TRAINING_GOALS.length, 4);
  assert.equal(EXPERIENCE_TIERS.length, 3);
  assert.equal(BODY_ZONES.length, 9);
  assert.equal(Object.keys(MESOCYCLE_PHASES).length, 4);
});

test('computeAnalytics gripProfile and getHoldStats seed from grade and update dynamically from sessions', () => {
  const now = Date.now();
  let state = migrateState({
    setup: { plan: 'fingers', climbingGrade: '7b', gear: ['bm2000', 'pinch'], benchmarks: { bodyweightKg: 70, maxHang10sAddedKg: 20 } },
    sessions: [],
  });

  // Day-1 seeded gripProfile
  const seeded = computeAnalytics(state, now).gripProfile;
  assert.equal(seeded.axes.length, 5);
  assert.deepEqual(seeded.axes.map(a => a.id), ['half_crimp', 'open_drag', 'sloper', 'pocket_2f', 'pinch']);
  for (const axis of seeded.axes) {
    assert.ok(axis.score >= 15 && axis.score <= 100);
    assert.equal(axis.sessions, 0);
  }

  // Empty hold stats still return matching exercises for the Hold Inspector
  const emptyHold = getHoldStats(state, 'sloper-45');
  assert.equal(emptyHold.holdKey, 'sloper-45');
  assert.equal(emptyHold.sessions, 0);
  assert.equal(emptyHold.bestLoadKg, null);
  assert.ok(emptyHold.matchingExercises.some(e => e.id === 'bm-sloper-hang'));

  // Log a multi-hold Beastmaker session and verify gripProfile & getHoldStats update
  const recorded = recordCompletedSession(state, {
    plan: 'fingers',
    seconds: 2400,
    date: now - 3600000,
    sessionRpe: 8,
    exercises: [
      { id: 'bm-max-hang', name: 'Beastmaker max hang', sets: [{ holdSec: 10, loadKg: 24, rpe: 8.5, quality: 'clean' }] },
      { id: 'bm-sloper-hang', name: 'Sloper compression hang', sets: [{ holdSec: 10, loadKg: 10, rpe: 7.5, quality: 'clean' }] },
      { id: 'bm-front2-pocket', name: 'Front-two pocket hang', sets: [{ holdSec: 10, loadKg: 8, rpe: 8, quality: 'clean' }] },
    ],
  });
  state = recorded.state;

  const updated = computeAnalytics(state, now).gripProfile;
  const sloperAfter = updated.axes.find(a => a.id === 'sloper');
  const sloperBefore = seeded.axes.find(a => a.id === 'sloper');
  assert.equal(sloperAfter.sessions, 1);
  assert.equal(sloperAfter.bestLoadKg, 10);
  assert.ok(sloperAfter.score > sloperBefore.score);

  const edgeStats = getHoldStats(state, 'large-edge');
  assert.equal(edgeStats.sessions, 1);
  assert.equal(edgeStats.bestLoadKg, 24);
  assert.equal(edgeStats.lastRpe, 8.5);
  assert.ok(edgeStats.lastDate > 0);
  assert.ok(edgeStats.matchingExercises.some(e => e.id === 'bm-max-hang'));

  // bm-density-hang updates deep-edge hold stats and half_crimp gripProfile
  const densityRec = recordCompletedSession(state, {
    plan: 'fingers',
    fingerWorkoutId: 'f',
    seconds: 2100,
    date: now - 1800000,
    sessionRpe: 7.5,
    exercises: [
      { id: 'bm-density-hang', name: 'Beastmaker density hang', sets: [{ holdSec: 25, loadKg: 12, rpe: 7.5, quality: 'clean' }] },
    ],
  });
  const deepStats = getHoldStats(densityRec.state, 'deep-edge');
  assert.equal(deepStats.sessions, 2);
  assert.equal(deepStats.bestLoadKg, 24);
  assert.ok(deepStats.matchingExercises.some(e => e.id === 'bm-density-hang'));
});

test('bodyweightKg propagation, guardrail non-bypass, stale-field clearing, intervals scaling, and finger-before-conditioning', () => {
  const now = Date.now();
  const profile60 = createDefaultProfile({
    plan: 'fingers',
    equipment: ['bm2000', 'bar', 'pinch', 'band'],
    climbingGrade: '7b',
    benchmarks: { bodyweightKg: 60, maxHang10sAddedKg: 0 },
  });
  const profile85 = createDefaultProfile({
    ...profile60,
    benchmarks: { bodyweightKg: 85, maxHang10sAddedKg: 0 },
  });

  const sess60 = buildAdaptiveSession({ profile: profile60, planId: 'fingers', minutes: 45, fingerWorkoutId: 'f', climbingGrade: '7b', now });
  const sess85 = buildAdaptiveSession({ profile: profile85, planId: 'fingers', minutes: 45, fingerWorkoutId: 'f', climbingGrade: '7b', now });
  const hang60 = sess60.blocks[1].exercises.find(e => e.id === 'bm-density-hang');
  const hang85 = sess85.blocks[1].exercises.find(e => e.id === 'bm-density-hang');
  assert.ok(hang60 && hang85);
  assert.notEqual(hang60.recommendedLoadKg, hang85.recommendedLoadKg);

  // Tendon guardrail: 24h ago blocks, 40h ago allows; climb heavy hangs count toward 7d cap
  const r24 = computeReadiness(DEFAULT_CHECKIN, profile60, [{ plan: 'climb', seconds: 2400, date: now - 24 * 3600000, exercises: [{ id: 'bm-max-hang', sets: [] }] }], now);
  assert.equal(r24.fingerGuardrail.blocked, true);
  assert.equal(r24.fingerGuardrail.sessionsLast7Days, 1);
  const r40 = computeReadiness(DEFAULT_CHECKIN, profile60, [{ plan: 'climb', seconds: 2400, date: now - 40 * 3600000, exercises: [{ id: 'bm-max-hang', sets: [] }] }], now);
  assert.equal(r40.fingerGuardrail.blocked, false);

  // Manual swap into bm-max-hang MUST NOT bypass tendon guardrail when blocked
  const recent2 = [
    { plan: 'fingers', seconds: 2400, date: now - 5 * 86400000 },
    { plan: 'fingers', seconds: 2400, date: now - 2 * 86400000 },
  ];
  const blockedManual = buildAdaptiveSession({
    profile: profile60,
    history: recent2,
    planId: 'climb',
    minutes: 45,
    manualSwaps: { 'bm-max-hang': 'bm-density-hang' },
    now,
  });
  const firstMain = blockedManual.blocks[1].exercises[0];
  assert.equal(firstMain.id, 'band-row');
  assert.ok(firstMain.deltas.includes('Tendon guardrail'));
  // Stale Beastmaker hold fields must be stripped when swapped to band-row
  assert.equal(firstMain.boardHoldKey, undefined);
  assert.equal(firstMain.holdName, undefined);
  assert.equal(firstMain.edgeMm, undefined);

  // Swapping hang -> another hang refreshes hold metadata cleanly
  const hangSwap = buildAdaptiveSession({
    profile: profile60,
    planId: 'fingers',
    minutes: 45,
    fingerWorkoutId: 'a',
    manualSwaps: { 'bm-max-hang': 'bm-density-hang' },
    now,
  });
  assert.equal(hangSwap.blocks[1].exercises[0].id, 'bm-ramp-hang');
  const swappedHang = hangSwap.blocks[1].exercises.find(e => e.originalId === 'bm-max-hang');
  assert.equal(swappedHang.id, 'bm-density-hang');
  assert.equal(swappedHang.boardHoldKey, 'deep-edge');

  // Repeaters keep 7s/3s intervals while deload scales sets and targetRounds
  const deloadMeso = generateMesocycle(profile60, [], now);
  deloadMeso.currentWeek = 5;
  const deloadClimb = buildAdaptiveSession({
    profile: profile60,
    mesocycle: deloadMeso,
    planId: 'climb',
    climbFocus: 'full',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 45,
    now,
  });
  const rep = deloadClimb.blocks[1].exercises.find(e => e.id === 'bm-repeaters');
  assert.ok(rep && rep.intervals.mode === 'repeater');
  assert.equal(rep.intervals.workSec, 7);
  assert.equal(rep.intervals.restSec, 3);
  assert.ok(deloadClimb.blocks[1].targetRounds <= 3);

  // Post-swap finger-before-conditioning ordering invariant
  const postSwapOrder = buildAdaptiveSession({
    profile: profile60,
    planId: 'climb',
    climbFocus: 'full',
    variantId: 'conditioning',
    effortId: 'standard',
    minutes: 45,
    manualSwaps: { 'hanging-knee-to-bar': 'bm-density-hang' },
    now,
  });
  const mainEx = postSwapOrder.blocks[1].exercises;
  const firstCond = mainEx.findIndex(e => e.pattern === 'conditioning');
  assert.ok(firstCond !== -1);
  assert.ok(mainEx.slice(0, firstCond).some(e => e.id === 'bm-density-hang'));
  assert.ok(!mainEx.slice(firstCond + 1).some(e => e.pattern === 'grip'));
});

test('session demand, EMOM/Tabata autoregulation, For-Time & AMRAP benchmark PRs, and sweatSummary backup roundtrip', () => {
  const now = Date.now();
  const profile = createDefaultProfile({ plan: 'cali', equipment: ['bar', 'band'], experience: 'advanced' });

  const easySess = buildAdaptiveSession({ profile, planId: 'cali', variantId: 'classic', effortId: 'easy', minutes: 35, now });
  const condSess = buildAdaptiveSession({ profile, planId: 'cali', variantId: 'conditioning', effortId: 'advanced', minutes: 45, now });
  assert.ok(condSess.demand.sweatScore > easySess.demand.sweatScore);
  assert.ok(condSess.demand.workToRestRatio > easySess.demand.workToRestRatio);

  // EMOM / Tabata autoregulation keeps restSec fixed on ease_off
  const emomEx = { id: 'burpee', targetReps: 10, targetRpe: 8, targetRir: 2, restSec: 20, intervals: { mode: 'emom', workSec: 40, restSec: 20 } };
  const eased = evaluateSetAutoregulation(emomEx, [{ reps: 8, rpe: 9.5, quality: 'grind' }]);
  assert.equal(eased.status, 'ease_off');
  assert.equal(eased.nextSetTarget.restSec, 20);
  assert.equal(eased.nextSetTarget.reps, 9);

  // For-Time benchmark PR (lower finishSeconds wins) and AMRAP PR (higher rounds+reps wins)
  let state = migrateState({ setup: { plan: 'cali', gear: ['bar'] }, sessions: [] });
  state = recordCompletedSession(state, {
    plan: 'cali',
    variantId: 'conditioning',
    format: 'circuit',
    benchmarkId: 'ares-lite',
    benchmarkName: 'Ares Lite',
    targetRounds: 4,
    roundsCompleted: 4,
    finishSeconds: 780,
    seconds: 1800,
    date: now - 4 * 86400000,
    sessionRpe: 8,
    pump: 4,
    exercises: [{ id: 'burpee', sets: [{ reps: 12, rpe: 8, quality: 'clean' }] }],
  }).state;

  const faster = recordCompletedSession(state, {
    plan: 'cali',
    variantId: 'conditioning',
    format: 'circuit',
    benchmarkId: 'ares-lite',
    benchmarkName: 'Ares Lite',
    targetRounds: 4,
    roundsCompleted: 4,
    finishSeconds: 710,
    seconds: 1800,
    date: now - 2 * 86400000,
    sessionRpe: 8.5,
    pump: 4,
    exercises: [{ id: 'burpee', sets: [{ reps: 12, rpe: 8.5, quality: 'clean' }] }],
  });
  state = faster.state;
  assert.ok(faster.newPRs.some(p => p.metric === 'finishSec' && p.value === 710));

  const slower = recordCompletedSession(state, {
    plan: 'cali',
    variantId: 'conditioning',
    format: 'circuit',
    benchmarkId: 'ares-lite',
    benchmarkName: 'Ares Lite',
    targetRounds: 4,
    roundsCompleted: 4,
    finishSeconds: 750,
    seconds: 1800,
    date: now - 1 * 86400000,
    sessionRpe: 8,
    exercises: [{ id: 'burpee', sets: [{ reps: 12, rpe: 8, quality: 'clean' }] }],
  });
  state = slower.state;
  assert.ok(!slower.newPRs.some(p => p.metric === 'finishSec'));

  // AMRAP PRs
  state = recordCompletedSession(state, {
    plan: 'cali',
    variantId: 'conditioning',
    format: 'amrap',
    benchmarkId: 'kronos-gauntlet',
    benchmarkName: 'Kronos Gauntlet',
    roundsCompleted: 5,
    extraReps: 8,
    seconds: 1800,
    date: now - 3600000,
    sessionRpe: 9,
    pump: 5,
    exercises: [{ id: 'sprawl-jump', sets: [{ reps: 14, rpe: 9, quality: 'clean' }] }],
  }).state;
  const amrapBeat = recordCompletedSession(state, {
    plan: 'cali',
    variantId: 'conditioning',
    format: 'amrap',
    benchmarkId: 'kronos-gauntlet',
    benchmarkName: 'Kronos Gauntlet',
    roundsCompleted: 6,
    extraReps: 2,
    seconds: 1800,
    date: now - 1800000,
    sessionRpe: 9,
    pump: 5,
    exercises: [{ id: 'sprawl-jump', sets: [{ reps: 14, rpe: 9, quality: 'clean' }] }],
  });
  state = amrapBeat.state;
  assert.ok(amrapBeat.newPRs.some(p => p.metric === 'amrap_score' && p.value === 6002));

  // Analytics sweatSummary & backup roundtrip preserve benchmark/conditioning metadata
  const analytics = computeAnalytics(state, now);
  assert.ok(analytics.sweatSummary.avgSweatScore > 0);
  assert.ok(analytics.sweatSummary.peakSweatScore >= analytics.sweatSummary.avgSweatScore);
  assert.equal(analytics.sweatSummary.conditioningSessions7d, 5);
  assert.equal(analytics.sweatSummary.benchmarkPRs.length, 2);

  const restored = importBackup(exportBackup(state));
  assert.equal(restored.ok, true);
  assert.equal(restored.state.sessions[0].finishSeconds, 780);
  assert.equal(restored.state.sessions[0].benchmarkName, 'Ares Lite');
  assert.ok(restored.state.sessions[0].sweatScore > 0);
});

test('intervals.reps preservation, accurate per-side targetHoldSec & adaptedDose, 94-exercise swap bothSides parity, and bm-repeaters swap', () => {
  const now = Date.now();

  // 1. intervals.reps stays sub-interval count (1 for emom/circuit/standard, 6 for repeater), never overwritten by targetReps
  const emomSess = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['bar'] },
    planId: 'cali',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 45,
    now,
  });
  for (const ex of emomSess.blocks[1].exercises) {
    assert.equal(ex.intervals.mode, 'emom');
    assert.equal(ex.intervals.reps, 1, `emom intervals.reps must be 1 on ${ex.id}`);
  }
  const circuitSess = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['bar'] },
    planId: 'cali',
    variantId: 'conditioning',
    effortId: 'standard',
    minutes: 45,
    now,
  });
  for (const ex of circuitSess.blocks[1].exercises) {
    assert.equal(ex.intervals.reps, 1, `circuit intervals.reps must be 1 on ${ex.id}`);
  }

  // 2. targetHoldSec parses per-side / per-bout hold duration (not combined slot workSec) and preserves "per side"
  const cautionCheckIn = { sleep: 2, energy: 2, motivation: 3, soreness: {} };
  const runEasy = buildAdaptiveSession({
    profile: { primaryPlan: 'run', experience: 'beginner' },
    checkIn: cautionCheckIn,
    planId: 'run',
    minutes: 45,
    variantId: 'classic',
    now,
  });
  const sidePlank = runEasy.blocks[1].exercises.find(e => e.id === 'side-plank');
  assert.ok(sidePlank);
  assert.equal(sidePlank.targetHoldSec, 10);
  assert.match(sidePlank.dose, /10 s hold per side/i);
  const revLunge = runEasy.blocks[1].exercises.find(e => e.id === 'reverse-lunge');
  assert.ok(revLunge && revLunge.bothSides === true);
  assert.match(revLunge.dose, /per side/i);

  const runStd = buildAdaptiveSession({
    profile: { primaryPlan: 'run', experience: 'advanced' },
    checkIn: cautionCheckIn,
    planId: 'run',
    minutes: 45,
    variantId: 'classic',
    now,
  });
  const copePlank = runStd.blocks[1].exercises.find(e => e.id === 'copenhagen-plank');
  assert.ok(copePlank);
  assert.equal(copePlank.targetHoldSec, 17);
  assert.match(copePlank.dose, /17 s hold per side/i);

  const climbEasy = buildAdaptiveSession({
    profile: { primaryPlan: 'climb', equipment: ['bm1000', 'pinch'], experience: 'beginner' },
    checkIn: cautionCheckIn,
    planId: 'climb',
    minutes: 45,
    variantId: 'classic',
    now,
  });
  const platePinch = climbEasy.blocks[1].exercises.find(e => e.id === 'plate-pinch');
  assert.ok(platePinch);
  assert.equal(platePinch.targetHoldSec, 9);
  assert.match(platePinch.dose, /per side/i);

  const caliCondEasy = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', experience: 'beginner' },
    checkIn: cautionCheckIn,
    planId: 'cali',
    minutes: 45,
    variantId: 'conditioning',
    now,
  });
  const jacks = caliCondEasy.blocks[1].exercises.find(e => e.id === 'jumping-jack');
  assert.ok(jacks);
  assert.equal(jacks.targetHoldSec, 10);

  // 3. All 94 exercises preserve canonical bothSides & intervals.perSide through manualSwaps
  const fullCatalog = getExerciseCatalog();
  for (const item of fullCatalog) {
    const sess = buildAdaptiveSession({
      profile: { primaryPlan: 'cali', equipment: ['bm1000', 'bar', 'pinch', 'band'] },
      planId: 'cali',
      minutes: 35,
      variantId: 'classic',
      effortId: 'standard',
      manualSwaps: { 'bodyweight-squat': item.id },
      now,
    });
    const swapped = sess.blocks[1].exercises.find(e => e.id === item.id);
    assert.ok(swapped, `swap to ${item.id} missing`);
    assert.equal(swapped.bothSides, item.bothSides, `bothSides mismatch on swap to ${item.id}`);
    assert.equal(swapped.intervals.perSide, item.bothSides, `intervals.perSide mismatch on swap to ${item.id}`);
    if (item.bothSides) {
      assert.match(swapped.dose, /per side/i, `missing per side in adapted dose for ${item.id}`);
    }
  }

  // 4. Swapping into bm-repeaters initializes 7:3 repeater intervals & dose; swapping into bm-density-hang updates targetHoldSec
  const repSwap = buildAdaptiveSession({
    profile: { primaryPlan: 'fingers', equipment: ['bm1000', 'pinch'] },
    planId: 'fingers',
    minutes: 45,
    fingerWorkoutId: 'a',
    manualSwaps: { 'bm-3f-drag': 'bm-repeaters', 'bm-max-hang': 'bm-density-hang' },
    now,
  });
  const repEx = repSwap.blocks[1].exercises.find(e => e.id === 'bm-repeaters');
  assert.ok(repEx);
  assert.equal(repEx.intervals.mode, 'repeater');
  assert.equal(repEx.intervals.workSec, 7);
  assert.equal(repEx.intervals.restSec, 3);
  assert.equal(repEx.intervals.reps, 6);
  assert.equal(repEx.targetHoldSec, 60);
  assert.match(repEx.dose, /6 reps of 7 s on \/ 3 s off/);

  const densEx = repSwap.blocks[1].exercises.find(e => e.id === 'bm-density-hang');
  assert.ok(densEx);
  assert.equal(densEx.targetHoldSec, 25);
  assert.equal(densEx.intervals.workSec, 25);
});

test('post-swap tendon guardrail across all plans, warm-up bm-ramp-hang guard, circuit grip dedup/order, and dose rest sync', () => {
  const now = Date.now();
  const hist2x = [
    { plan: 'fingers', seconds: 2400, date: now - 5 * 86400000 },
    { plan: 'fingers', seconds: 2400, date: now - 2 * 86400000 },
  ];

  // 1. Tendon guardrail blocks manualSwaps into HEAVY_FINGER_IDS on non-climb/non-fingers plans (e.g. cali)
  const caliBlocked = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['bm1000', 'bar', 'band'] },
    history: hist2x,
    planId: 'cali',
    effortId: 'standard',
    minutes: 35,
    manualSwaps: { 'push-up': 'bm-max-hang' },
    now,
  });
  assert.ok(!caliBlocked.blocks[1].exercises.some(e => e.id === 'bm-max-hang'));
  assert.ok(caliBlocked.blocks[1].exercises.some(e => e.deltas.includes('Tendon guardrail')));
  assert.ok(caliBlocked.adaptations.some(a => a.type === 'tendon_guardrail'));

  // 2. bm-ramp-hang (at start of Main block) is replaced when soreness.fingers >= 2 OR fingerGuardrail.blocked
  const soreWarm = buildAdaptiveSession({
    profile: { primaryPlan: 'climb', equipment: ['bm1000', 'bar'] },
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { fingers: 2 } },
    planId: 'climb',
    minutes: 45,
    now,
  });
  assert.ok(!soreWarm.blocks[0].exercises.some(e => e.id === 'bm-ramp-hang'));
  assert.ok(!soreWarm.blocks[1].exercises.some(e => e.id === 'bm-ramp-hang'));

  const guardWarm = buildAdaptiveSession({
    profile: { primaryPlan: 'fingers', equipment: ['bm1000'] },
    history: hist2x,
    planId: 'fingers',
    minutes: 45,
    now,
  });
  assert.ok(!guardWarm.blocks[0].exercises.some(e => e.id === 'bm-ramp-hang'));
  assert.ok(!guardWarm.blocks[1].exercises.some(e => e.id === 'bm-ramp-hang'));

  // 3. Circuit manualSwaps into grip deduplicate rounds and order ahead of ALL non-grip exercises even when firstCondIdx === -1
  const climbCondSwap = buildAdaptiveSession({
    profile: { primaryPlan: 'climb', equipment: ['bm1000', 'bar', 'pinch'] },
    planId: 'climb',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 45,
    manualSwaps: { 'sprawl-jump': 'pinch-lift', 'mountain-climber-sprint': 'bm-min-edge' },
    now,
  });
  const climbMain = climbCondSwap.blocks[1].exercises;
  assert.equal(climbMain.filter(e => e.id === 'pinch-lift').length, 1);
  assert.equal(climbMain.filter(e => e.id === 'bm-min-edge').length, 1);
  for (const id of ['pinch-lift', 'bm-min-edge']) {
    const ex = climbMain.find(e => e.id === id);
    assert.equal(ex.round, undefined);
    assert.equal(ex.superset, undefined);
    assert.equal(ex.rounds, undefined);
  }
  const firstNonGripClimb = climbMain.findIndex(e => e.pattern !== 'grip');
  assert.ok(firstNonGripClimb > 0);
  assert.ok(!climbMain.slice(firstNonGripClimb).some(e => e.pattern === 'grip'));

  const caliCircuitSwap = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['bm1000', 'bar'] },
    planId: 'cali',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 45,
    manualSwaps: { 'v-up': 'bm-min-edge' },
    now,
  });
  const caliMain = caliCircuitSwap.blocks[1].exercises;
  assert.equal(caliMain.filter(e => e.id === 'bm-min-edge').length, 1);
  assert.equal(caliMain[0].id, 'bm-min-edge');
  assert.equal(caliMain[0].round, undefined);
  assert.ok(caliMain[0].targetSets >= 3);

  // 4. dose rest text stays synced with goalMeta.restScale-adjusted restSec even when no other deltas exist
  const climbGoalSync = buildAdaptiveSession({
    profile: { primaryPlan: 'climb', equipment: ['bm1000', 'bar', 'pinch'], goal: 'strength' },
    planId: 'climb',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 45,
    now,
  });
  const bmRep = climbGoalSync.blocks[1].exercises.find(e => e.id === 'bm-repeaters');
  const pinchHold = climbGoalSync.blocks[1].exercises.find(e => e.id === 'pinch-hold');
  assert.ok(bmRep && bmRep.restSec === 140 && bmRep.intervals.setRestSec === 140);
  assert.ok(bmRep.dose.includes(`Rest ${bmRep.restSec} s`), bmRep.dose);
  assert.ok(pinchHold && pinchHold.restSec === 140 && pinchHold.intervals.setRestSec === 140);
  assert.ok(pinchHold.dose.includes(`Rest ${pinchHold.restSec} s`), pinchHold.dose);
});

test('getHoldStats, recordCompletedSession, and computeAnalytics handle prototype-property keys and nullish/empty inputs safely', () => {
  const now = Date.now();
  const badKeys = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', null, undefined, ''];
  const baseState = migrateState({
    setup: { plan: 'fingers', gear: ['bm1000', 'bar'] },
    sessions: [],
  });

  for (const key of badKeys) {
    const holdStats = getHoldStats(baseState, key);
    assert.equal(holdStats.sessions, 0);
    assert.ok(Array.isArray(holdStats.matchingExercises));
  }

  let state = baseState;
  for (const [i, key] of badKeys.entries()) {
    const rec = recordCompletedSession(state, {
      plan: 'cali',
      seconds: 900,
      date: now - (i + 1) * 3600000,
      phase: key,
      sorenessTags: [key],
      exercises: [
        {
          id: key,
          pattern: key,
          sets: [{ reps: 5, holdSec: 10, loadKg: 5, rpe: 7, quality: 'clean' }],
        },
      ],
    });
    state = rec.state;
    assert.equal(Object.getPrototypeOf(state.prs), Object.prototype);
    assert.equal(Object.getPrototypeOf(state.exerciseState), Object.prototype);
  }

  const analytics = computeAnalytics(state, now);
  assert.equal(analytics.summary.totalSessions, badKeys.length);
  assert.ok(Array.isArray(analytics.patternBalance));
  assert.ok(analytics.recoveryStatus && analytics.recoveryStatus.zoneFatigue);
  assert.equal(({}).polluted, undefined);
});

test('buildAdaptiveSession, importBackup/migrateState, recordCompletedSession, and computeAnalytics handle malformed mesocycle.weeks, history, and prs safely', () => {
  const now = Date.now();

  // 1. Empty, null-element, and partial-object mesocycle.weeks in buildAdaptiveSession
  for (const badMeso of [
    { currentWeek: 1, weeks: [] },
    { currentWeek: 1, weeks: [null] },
    { currentWeek: 99, weeks: [{}] },
  ]) {
    const sess = buildAdaptiveSession({ mesocycle: badMeso, now });
    assert.equal(sess.blocks.length, 3);
    assert.ok(sess.phase && typeof sess.phase.id === 'string');
    assert.ok(Number.isFinite(sess.weekNumber) && sess.weekNumber >= 1);
  }

  // 2. Malformed 5-element mesocycle.weeks in importBackup / migrateState -> regenerated, usable by buildAdaptiveSession & recordCompletedSession
  for (const badWeeks of [
    [null, null, null, null, null],
    [{}, {}, {}, {}, {}],
  ]) {
    const imp = importBackup(JSON.stringify({
      profile: { primaryPlan: 'climb' },
      mesocycle: { currentWeek: 1, weeks: badWeeks },
    }));
    assert.equal(imp.ok, true);
    assert.equal(imp.state.mesocycle.weeks.length, 5);
    assert.ok(imp.state.mesocycle.weeks.every(w => w && typeof w === 'object' && Array.isArray(w.days)));

    const sess = buildAdaptiveSession({ profile: imp.state.profile, mesocycle: imp.state.mesocycle, now });
    assert.equal(sess.blocks.length, 3);

    const rec = recordCompletedSession(imp.state, {
      plan: 'climb',
      seconds: 1200,
      date: now,
      exercises: [{ id: 'push-up', sets: [{ reps: 10, rpe: 7, quality: 'clean' }] }],
    });
    assert.equal(rec.state.sessions.length, 1);
  }

  // 3. Corrupt history entries in buildAdaptiveSession (getPreviousBest & isFingerSession)
  const corruptHistorySess = buildAdaptiveSession({
    profile: null,
    checkIn: null,
    history: [
      null,
      undefined,
      'bad',
      { date: NaN, exercises: null },
      { date: now - 3600000, exercises: [null, { id: 'push-up', sets: [null] }] },
    ],
    now,
  });
  assert.equal(corruptHistorySess.blocks.length, 3);

  // 4. Malformed & __proto__-keyed prs in JSON backup + corrupt session exercises/sets in computeAnalytics
  const craftedBackup = JSON.stringify({
    profile: { primaryPlan: 'cali' },
    sessions: [
      {
        plan: 'cali',
        seconds: 900,
        date: now - 7200000,
        readiness: { score: 80 },
        exercises: [null, { id: 'push-up', sets: [null, { reps: 12, loadKg: 0, rpe: 7, quality: 'clean' }] }],
      },
    ],
    prs: JSON.parse('{"__proto__":{"polluted":true},"badNull":null,"badNum":42,"badArr":[1],"push-up":{"exerciseId":"push-up","value":12,"date":1700000000000}}'),
    exerciseState: JSON.parse('{"__proto__":{"polluted":true},"badStr":"x"}'),
  });
  const impPrs = importBackup(craftedBackup);
  assert.equal(impPrs.ok, true);
  assert.equal(Object.hasOwn(impPrs.state.prs, '__proto__'), false);
  assert.equal(Object.hasOwn(impPrs.state.prs, 'badNull'), false);
  assert.equal(Object.hasOwn(impPrs.state.prs, 'badNum'), false);
  assert.equal(Object.hasOwn(impPrs.state.prs, 'badArr'), false);
  assert.equal(impPrs.state.prs['push-up'].value, 12);
  assert.equal(Object.hasOwn(impPrs.state.exerciseState, '__proto__'), false);
  assert.equal(({}).polluted, undefined);

  // Also test computeAnalytics when non-object prs are present directly
  const analytics = computeAnalytics({
    ...impPrs.state,
    prs: { ...impPrs.state.prs, directNull: null, directNum: 7 },
  }, now);
  assert.equal(analytics.prWall.length, 1);
  assert.equal(analytics.prWall[0].exerciseId, 'push-up');
  assert.equal(analytics.summary.totalSessions, 1);
  assert.equal(({}).polluted, undefined);
});

test('partial mesocycle weekNumber clamping, corrupt exerciseState sanitization, and evaluateSetAutoregulation null guards', () => {
  const now = Date.now();
  const cautionCheckIn = { sleep: 2, energy: 2, motivation: 2, soreness: {} };

  // 1. Partial/corrupt mesocycle.weeks & currentWeek:'abc' on planId:'fingers' must never emit NaN hang loads or weekNumber < 1
  for (const partialMeso of [
    { currentWeek: 'abc', weeks: [{ phase: 'accumulation', days: [] }] },
    { currentWeek: 'abc', weeks: [{}] },
    { currentWeek: 1, weeks: [{ week: 0 }] },
    { currentWeek: 1, weeks: [{ week: null }] },
    { currentWeek: -3, weeks: [{ week: -2 }] },
  ]) {
    const sess = buildAdaptiveSession({
      profile: { primaryPlan: 'fingers', equipment: ['bm1000'] },
      mesocycle: partialMeso,
      checkIn: cautionCheckIn,
      planId: 'fingers',
      now,
    });
    assert.ok(Number.isFinite(sess.weekNumber) && sess.weekNumber >= 1);
    for (const ex of sess.blocks[1].exercises) {
      if (ex.recommendedLoadKg !== undefined) {
        assert.ok(Number.isFinite(ex.recommendedLoadKg), `recommendedLoadKg finite on ${ex.id}`);
      }
      if (ex.recommendedLoadPctBw !== undefined) {
        assert.ok(Number.isFinite(ex.recommendedLoadPctBw), `recommendedLoadPctBw finite on ${ex.id}`);
      }
      assert.ok(!ex.dose.includes('NaN'), `dose must not include NaN on ${ex.id}: ${ex.dose}`);
    }
  }

  // 2. Corrupt exerciseState adjustments in JSON backup sanitize cleanly and never poison reps/loads/doses with NaN
  const corruptBackup = importBackup(JSON.stringify({
    profile: { primaryPlan: 'cali', equipment: ['bm1000', 'bar'] },
    exerciseState: {
      'push-up': { repAdjustment: 'bad' },
      'bm-max-hang': { loadAdjustmentKg: 'bad', lastLoadKg: 'nope' },
      'hollow-hold': { holdAdjustmentSec: 'bad' },
    },
  }));
  assert.equal(corruptBackup.ok, true);
  assert.equal(corruptBackup.state.exerciseState['push-up'].repAdjustment, 0);
  assert.equal(corruptBackup.state.exerciseState['bm-max-hang'].loadAdjustmentKg, 0);
  assert.equal(corruptBackup.state.exerciseState['bm-max-hang'].lastLoadKg, null);

  const caliSess = buildAdaptiveSession({
    profile: corruptBackup.state.profile,
    mesocycle: corruptBackup.state.mesocycle,
    exerciseState: {
      'push-up': { repAdjustment: 'bad', lastLoadKg: 'nope', loadAdjustmentKg: 'bad' },
      'hollow-hold': { holdAdjustmentSec: 'bad' },
    },
    planId: 'cali',
    variantId: 'classic',
    effortId: 'standard',
    now,
  });
  const pushUp = caliSess.blocks[1].exercises.find(e => e.id === 'push-up');
  assert.ok(pushUp);
  assert.ok(Number.isFinite(pushUp.targetReps));
  assert.ok(!pushUp.dose.includes('NaN'), pushUp.dose);

  const fingerSess = buildAdaptiveSession({
    profile: { primaryPlan: 'fingers', equipment: ['bm1000'] },
    mesocycle: corruptBackup.state.mesocycle,
    exerciseState: {
      'bm-max-hang': { loadAdjustmentKg: 'bad', lastLoadKg: 'nope' },
    },
    planId: 'fingers',
    now,
  });
  const maxHang = fingerSess.blocks[1].exercises.find(e => e.id === 'bm-max-hang');
  assert.ok(maxHang);
  assert.ok(Number.isFinite(maxHang.recommendedLoadKg));
  assert.ok(!maxHang.dose.includes('NaN'), maxHang.dose);

  // 3. recordCompletedSession normalizes non-numeric currentWeek
  const recBadWeek = recordCompletedSession(
    { ...corruptBackup.state, mesocycle: { ...corruptBackup.state.mesocycle, currentWeek: 'abc' } },
    { plan: 'cali', seconds: 1200, date: now, exercises: [{ id: 'push-up', sets: [{ reps: 10, rpe: 7, quality: 'clean' }] }] },
  );
  assert.ok(Number.isFinite(recBadWeek.state.mesocycle.currentWeek));
  assert.ok(recBadWeek.state.mesocycle.currentWeek >= 1 && recBadWeek.state.mesocycle.currentWeek <= 5);

  // 4. evaluateSetAutoregulation null/object guards
  const nullEx = evaluateSetAutoregulation(null, []);
  assert.equal(nullEx.status, 'on_track');
  const nullSet = evaluateSetAutoregulation({ targetRpe: 8 }, [null]);
  assert.equal(nullSet.status, 'on_track');
  const nullBoth = evaluateSetAutoregulation(null, [null, { reps: 6, rpe: 9.5, quality: 'grind' }]);
  assert.equal(nullBoth.status, 'ease_off');
});

test('adversarial guards: autoregulation null/NaN coercion, prototype keys & null date/seconds in recordCompletedSession, swap deduplication, and interval clock budgets', () => {
  const now = Date.now();

  // 1. evaluateSetAutoregulation rejects null/""/NaN/Infinity without coercing to 0 or leaking NaN/Infinity
  const nanEmpty = evaluateSetAutoregulation({ targetRpe: NaN, targetRir: NaN }, []);
  assert.doesNotMatch(nanEmpty.adjustment, /NaN|Infinity/);

  const nullRpeWithRir = evaluateSetAutoregulation(
    { id: 'push-up', targetReps: 10, targetRpe: 8, restSec: 60 },
    [{ reps: 8, rpe: null, rir: 2, loadKg: null }],
  );
  assert.equal(nullRpeWithRir.status, 'on_track');
  assert.doesNotMatch(nullRpeWithRir.adjustment, /RPE 0\b/);

  const emptyRpePush = evaluateSetAutoregulation(
    { id: 'push-up', targetReps: 10, targetRpe: 8, restSec: 60 },
    [{ reps: 10, rpe: '', loadKg: null }],
  );
  assert.equal(emptyRpePush.status, 'on_track');

  const nullLoadPush = evaluateSetAutoregulation(
    { id: 'push-up', targetReps: 10, targetRpe: 8, restSec: 60 },
    [{ reps: 10, rpe: 6, loadKg: null }],
  );
  assert.equal(nullLoadPush.status, 'push');
  assert.equal(nullLoadPush.nextSetTarget.loadKg, undefined);

  const infTarget = evaluateSetAutoregulation(
    { id: 'push-up', targetReps: 10, targetRpe: Infinity, restSec: Infinity },
    [{ reps: 10, rpe: 6 }],
  );
  assert.doesNotMatch(infTarget.adjustment, /Infinity|NaN/);
  assert.equal(infTarget.nextSetTarget.restSec, 60);

  // 2. recordCompletedSession rejects seconds:"" / seconds:null, defaults date:null to Date.now(), and blocks ALL Object.prototype keys
  const baseState = migrateState({ setup: { plan: 'cali', gear: ['bar', 'band'] }, sessions: [] });
  assert.throws(() => recordCompletedSession(baseState, { plan: 'cali', seconds: '', date: now }));
  assert.throws(() => recordCompletedSession(baseState, { plan: 'cali', seconds: null, date: now }));

  const recNullDate = recordCompletedSession(baseState, {
    plan: 'cali',
    seconds: 900,
    date: null,
    exercises: [{ id: 'constructor', sets: [{ reps: 10, rpe: 8 }] }],
  });
  assert.ok(recNullDate.session.date > 1_700_000_000_000, `expected recent timestamp for date:null, got ${recNullDate.session.date}`);
  for (const protoKey of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
    assert.equal(Object.hasOwn(recNullDate.state.prs, protoKey), false);
    assert.equal(Object.hasOwn(recNullDate.state.exerciseState, protoKey), false);
  }
  assert.equal(computeAnalytics(recNullDate.state, now).prWall.length, 0);

  // 3. Repeated swap deduplication under tendon guardrail & joint soreness
  const recent2 = [
    { plan: 'fingers', seconds: 2400, date: now - 5 * 86400000 },
    { plan: 'fingers', seconds: 2400, date: now - 2 * 86400000 },
  ];
  const guardedFingers = buildAdaptiveSession({
    profile: { primaryPlan: 'fingers', equipment: ['bm1000', 'band', 'pinch'] },
    history: recent2,
    planId: 'fingers',
    minutes: 45,
    fingerWorkoutId: 'a',
    now,
  });
  const guardedMainIds = guardedFingers.blocks[1].exercises.map(e => e.id);
  assert.equal(new Set(guardedMainIds).size, guardedMainIds.length, `duplicate swaps under guardrail: ${guardedMainIds}`);

  const soreFingers = buildAdaptiveSession({
    profile: { primaryPlan: 'fingers', equipment: ['bm1000', 'band', 'pinch'] },
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { fingers: 3 } },
    planId: 'fingers',
    minutes: 45,
    fingerWorkoutId: 'a',
    now,
  });
  const soreMainIds = soreFingers.blocks[1].exercises.map(e => e.id);
  assert.equal(new Set(soreMainIds).size, soreMainIds.length, `duplicate swaps under finger soreness: ${soreMainIds}`);

  const soreRunCond = buildAdaptiveSession({
    profile: { primaryPlan: 'run', equipment: ['bar', 'band'] },
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { knees: 3 } },
    planId: 'run',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 40,
    now,
  });
  const runRound1Ids = soreRunCond.blocks[1].exercises.filter(e => !e.round || e.round === 1).map(e => e.id);
  assert.equal(new Set(runRound1Ids).size, runRound1Ids.length, `duplicate swaps in run round 1: ${runRound1Ids}`);

  const soreCaliCond = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['bar', 'band'] },
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { shoulders: 3 } },
    planId: 'cali',
    variantId: 'conditioning',
    effortId: 'hard',
    minutes: 35,
    now,
  });
  const caliRound1Ids = soreCaliCond.blocks[1].exercises.filter(e => !e.round || e.round === 1).map(e => e.id);
  assert.equal(new Set(caliRound1Ids).size, caliRound1Ids.length, `duplicate swaps in cali round 1: ${caliRound1Ids}`);

  // 4. Exhaustive adaptive interval clock-budget invariant (queueDuration <= ex.seconds)
  const queueDurFor = ex => {
    const iv = ex?.intervals;
    if (!iv || iv.mode === 'standard') return 0;
    const w = Math.max(1, Number(iv.workSec) || 10);
    const r = Math.max(0, Number(iv.restSec) || 0);
    const reps = Math.max(1, Number(iv.reps) || 1);
    const sets = Math.max(1, Number(iv.sets) || 1);
    const sr = Math.max(0, Number(iv.setRestSec ?? r) || 0);
    const slot = Number(ex.seconds) || 0;
    let total = 0;
    if (iv.mode === 'repeater') {
      for (let s = 1; s <= sets; s++) {
        total += reps * w + Math.max(0, reps - 1) * r;
        total += s < sets ? sr : Math.min(sr, Math.max(0, slot - total));
      }
    } else if (iv.mode === 'hang') {
      for (let s = 1; s <= sets; s++) {
        total += iv.perSide ? (2 * w + 5) : w;
        total += s < sets ? sr : Math.min(sr, Math.max(0, slot - total));
      }
    } else if (iv.mode === 'tabata') {
      for (let s = 1; s <= sets; s++) {
        for (let rep = 1; rep <= reps; rep++) {
          total += w + (rep < reps ? r : s < sets ? sr : r);
        }
      }
    } else {
      for (let s = 1; s <= sets; s++) {
        total += w + (s < sets ? (sr || r) : (r || sr));
      }
    }
    return total;
  };

  const readinessCases = [
    { sleep: 5, energy: 5, motivation: 5, soreness: {} },
    { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    { sleep: 2, energy: 2, motivation: 3, soreness: {} },
    { sleep: 1, energy: 1, motivation: 1, soreness: {} },
  ];
  for (const planId of ['climb', 'run', 'cali', 'hands', 'fingers']) {
    for (const variantId of planId === 'fingers' ? ['classic'] : ['classic', 'variety', 'conditioning']) {
      for (const effortId of ['easy', 'standard', 'hard', 'advanced']) {
        for (const minutes of [15, 30, 45, 75]) {
          for (const goal of ['strength', 'power_endurance']) {
            for (const checkIn of readinessCases) {
              const sess = buildAdaptiveSession({
                profile: {
                  primaryPlan: planId,
                  equipment: ['bm2000', 'bar', 'band', 'pinch'],
                  goal,
                  climbingGrade: '8c',
                  handstandStage: 'steps',
                },
                planId,
                variantId,
                effortId,
                fingerWorkoutId: 'e',
                climbingGrade: '8c',
                minutes,
                checkIn,
                now,
              });
              for (const blk of sess.blocks) {
                for (const ex of blk.exercises) {
                  const qDur = queueDurFor(ex);
                  assert.ok(
                    qDur <= ex.seconds,
                    `queue overflow on ${planId}/${variantId}/${effortId}/${minutes}m/${goal}/${sess.readiness.band} ${ex.id} (${ex.intervals?.mode}): qDur=${qDur} > ex.seconds=${ex.seconds}`,
                  );
                }
              }
            }
          }
        }
      }
    }
  }
});

test('migrateState/importBackup sanitize malformed PR dates/values and reject mesocycles with null days or missing week/volumeFactor', () => {
  const before = Date.now();
  const badPrBackup = importBackup(JSON.stringify({
    profile: { primaryPlan: 'climb', gear: ['bm1000'] },
    prs: {
      'bm-max-hang': { exerciseId: 'bm-max-hang', value: 10, label: '+10 kg' },
      'push-up': { exerciseId: 'push-up', value: 20, date: 'bad', exerciseName: 123, label: null },
      'pull-invalid-val': { exerciseId: 'strict-pull-up', value: 'bad', date: before },
      'strict-pull-up': { exerciseId: 'strict-pull-up', value: 'NaN', date: before },
      'benchmark:ares-lite': { value: 650, unit: 's', date: null },
    },
  }));
  assert.equal(badPrBackup.ok, true);
  assert.ok(Number.isFinite(badPrBackup.state.prs['bm-max-hang'].date));
  assert.ok(badPrBackup.state.prs['bm-max-hang'].date >= before);
  assert.equal(badPrBackup.state.prs['bm-max-hang'].exerciseName, 'Beastmaker max hang');
  assert.equal(badPrBackup.state.prs['push-up'].date >= before, true);
  assert.equal(badPrBackup.state.prs['push-up'].exerciseName, 'Push-up');
  assert.equal(badPrBackup.state.prs['push-up'].label, '20');
  assert.equal(Object.hasOwn(badPrBackup.state.prs, 'strict-pull-up'), false);
  assert.equal(badPrBackup.state.prs['benchmark:ares-lite'].label, '650 s');
  assert.ok(Number.isFinite(badPrBackup.state.prs['benchmark:ares-lite'].date));

  const analytics = computeAnalytics(badPrBackup.state);
  assert.equal(analytics.prWall.length, 3);
  for (const pr of analytics.prWall) {
    assert.equal(typeof pr.exerciseName, 'string');
    assert.equal(typeof pr.label, 'string');
    assert.equal(Number.isNaN(new Date(pr.date).getTime()), false);
  }

  for (const badMeso of [
    { currentWeek: 1, weeks: [{ week: 1, volumeFactor: 1, days: [null] }, { week: 2, volumeFactor: 1, days: [] }, { week: 3, volumeFactor: 1, days: [] }, { week: 4, volumeFactor: 1, days: [] }, { week: 5, volumeFactor: 0.65, days: [] }] },
    { currentWeek: 1, weeks: Array.from({ length: 5 }, (_, i) => ({ week: i + 1, volumeFactor: 1, days: [{ dayIndex: 0 }] })) },
    { currentWeek: 1, weeks: Array.from({ length: 5 }, () => ({ volumeFactor: 1, days: [{ dayLabel: 'Mon' }] })) },
    { currentWeek: 1, weeks: Array.from({ length: 5 }, (_, i) => ({ week: i + 1, volumeFactor: 'bad', days: [{ dayLabel: 'Mon' }] })) },
  ]) {
    const imp = importBackup(JSON.stringify({
      profile: { primaryPlan: 'climb' },
      mesocycle: badMeso,
    }));
    assert.equal(imp.ok, true);
    assert.equal(imp.state.mesocycle.weeks.length, 5);
    for (const wk of imp.state.mesocycle.weeks) {
      assert.equal(Number.isInteger(wk.week), true);
      assert.equal(Number.isFinite(wk.volumeFactor), true);
      assert.equal(wk.days.length, 7);
      assert.ok(wk.days.every(d => d && typeof d === 'object' && typeof d.dayLabel === 'string'));
    }
  }
});

test('importBackup rejects/sanitizes mesocycle XSS/invalid fields and getHoldStats/computeGripProfile preserve loadKg: null', () => {
  const now = Date.now();
  const base = migrateState({ setup: { plan: 'climb', minutes: 40, gear: ['bm1000', 'bar'] } });

  // 1a. Mesocycle with invalid phase, non-numeric minutes, missing dayIndex, or invalid planId is rejected and regenerated
  const makeMutatedMeso = (mutator) => {
    const copy = structuredClone(base.mesocycle);
    mutator(copy);
    return copy;
  };
  for (const badMeso of [
    makeMutatedMeso(m => { m.weeks[0].phase = '</text><svg onload="alert(1)">'; }),
    makeMutatedMeso(m => { m.weeks[0].days[0].minutes = 'not-a-number'; m.weeks[0].days[0].isRest = false; }),
    makeMutatedMeso(m => { delete m.weeks[0].days[0].dayIndex; }),
    makeMutatedMeso(m => { m.weeks[0].days[0].isRest = false; m.weeks[0].days[0].planId = 'invalid-plan'; }),
  ]) {
    const imp = importBackup(JSON.stringify({ profile: base.profile, mesocycle: badMeso }));
    assert.equal(imp.ok, true);
    for (const wk of imp.state.mesocycle.weeks) {
      assert.ok(Object.hasOwn(MESOCYCLE_PHASES, wk.phase));
      assert.equal(wk.phaseName, MESOCYCLE_PHASES[wk.phase].name);
      for (const d of wk.days) {
        assert.equal(Number.isInteger(d.dayIndex), true);
        if (!d.isRest) {
          assert.ok(Number.isFinite(d.minutes) && d.minutes >= 15 && d.minutes <= 90);
        }
      }
    }
  }

  // 1b. Mesocycle with valid phase/dayIndex/planId but XSS phaseName/dayLabel and out-of-range numeric minutes is sanitized
  const sanitizeMeso = makeMutatedMeso(m => {
    m.weeks[0].phase = 'accumulation';
    m.weeks[0].phaseName = '</text><svg onload="window.__xss=1">';
    m.weeks[0].days[0].dayLabel = '<img src="x" onerror="window.__xss=2">';
    m.weeks[0].days[0].isRest = false;
    m.weeks[0].days[0].planId = 'climb';
    m.weeks[0].days[0].minutes = 180;
  });
  const sanitizedImp = importBackup(JSON.stringify({ profile: base.profile, mesocycle: sanitizeMeso }));
  assert.equal(sanitizedImp.ok, true);
  assert.equal(sanitizedImp.state.mesocycle.weeks[0].phaseName, 'Accumulation');
  assert.equal(sanitizedImp.state.mesocycle.weeks[0].days[0].dayLabel, 'Mon');
  assert.equal(sanitizedImp.state.mesocycle.weeks[0].days[0].minutes, 90);

  // 2. getHoldStats() and computeAnalytics().gripProfile must keep bestLoadKg: null when sets have loadKg: null or ""
  const nullLoadState = migrateState({
    setup: { plan: 'fingers', gear: ['bm1000', 'pinch'] },
    sessions: [
      {
        plan: 'fingers',
        seconds: 1800,
        date: now - 3600000,
        sessionRpe: 7,
        exercises: [
          { id: 'board-hang', sets: [{ holdSec: 5, loadKg: null, rpe: 6, quality: 'clean' }] },
          { id: 'bm-sloper-hang', sets: [{ holdSec: 10, loadKg: '', rpe: 7, quality: 'clean' }] },
          { id: 'pinch-hold', sets: [{ holdSec: 20, loadKg: false, rpe: 7, quality: 'clean' }] },
        ],
      },
    ],
  });
  const holdStats = getHoldStats(nullLoadState, 'large-edge');
  assert.equal(holdStats.sessions, 1);
  assert.equal(holdStats.bestLoadKg, null);

  const grip = computeAnalytics(nullLoadState, now).gripProfile;
  assert.equal(grip.axes.find(a => a.id === 'half_crimp').bestLoadKg, null);
  assert.equal(grip.axes.find(a => a.id === 'sloper').bestLoadKg, null);
  assert.equal(grip.axes.find(a => a.id === 'pinch').bestLoadKg, null);

  // Genuine 0 kg bodyweight hang must still record bestLoadKg: 0
  const zeroLoadState = migrateState({
    setup: { plan: 'fingers', gear: ['bm1000'] },
    sessions: [
      {
        plan: 'fingers',
        seconds: 1800,
        date: now - 1800000,
        sessionRpe: 7,
        exercises: [
          { id: 'bm-max-hang', sets: [{ holdSec: 10, loadKg: 0, rpe: 7, quality: 'clean' }] },
        ],
      },
    ],
  });
  assert.equal(getHoldStats(zeroLoadState, 'large-edge').bestLoadKg, 0);
  assert.equal(computeAnalytics(zeroLoadState, now).gripProfile.axes.find(a => a.id === 'half_crimp').bestLoadKg, 0);
});

test('migrateState/importBackup strip null/primitive/array elements from session.exercises and ex.sets, and circuit-to-grip swaps refit merged clock budgets', () => {
  const now = Date.now();

  // 1. Malformed session.exercises and ex.sets elements are sanitized while valid objects (including loadKg: null) survive
  const badExercises = [
    null,
    123,
    'bad',
    ['nested-array'],
    { id: 'push-up', sets: null },
    { id: 'pull-up', sets: 'invalid' },
    { id: 'bm-max-hang', sets: [null, 42, ['bad'], { holdSec: 10, loadKg: null, rpe: 7 }] },
  ];
  const migrated = migrateState({
    setup: { plan: 'climb', gear: ['bm1000'] },
    sessions: [{ plan: 'climb', seconds: 1800, date: now - 3600000, exercises: badExercises }],
  });
  assert.equal(migrated.sessions.length, 1);
  assert.deepEqual(migrated.sessions[0].exercises, [
    { id: 'push-up', sets: [] },
    { id: 'pull-up', sets: [] },
    { id: 'bm-max-hang', sets: [{ holdSec: 10, loadKg: null, rpe: 7 }] },
  ]);

  const imported = importBackup(JSON.stringify({
    profile: { primaryPlan: 'climb', gear: ['bm1000'] },
    sessions: [{ plan: 'climb', seconds: 1800, date: now - 1800000, exercises: badExercises }],
  }));
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.state.sessions[0].exercises, [
    { id: 'push-up', sets: [] },
    { id: 'pull-up', sets: [] },
    { id: 'bm-max-hang', sets: [{ holdSec: 10, loadKg: null, rpe: 7 }] },
  ]);
  const analytics = computeAnalytics(imported.state, now);
  assert.equal(analytics.summary.totalSessions, 1);
  assert.equal(analytics.gripProfile.axes.find(a => a.id === 'half_crimp').bestLoadKg, null);

  // 2. Merged circuit-to-grip swap recalculates sets, rest, dose, and intervals for the summed 245s slot
  const swappedSession = buildAdaptiveSession({
    planId: 'cali',
    variantId: 'conditioning',
    effortId: 'standard',
    minutes: 35,
    manualSwaps: { burpee: 'bm-max-hang' },
    now,
  });
  const maxHangMatches = swappedSession.blocks[1].exercises.filter(e => e.id === 'bm-max-hang');
  assert.equal(maxHangMatches.length, 1);
  const mergedHang = maxHangMatches[0];
  assert.equal(mergedHang.seconds, 245);
  assert.ok(mergedHang.targetSets >= 3, `expected >= 3 sets for 230s slot, got ${mergedHang.targetSets}`);
  assert.ok(mergedHang.restSec >= 90, `expected restSec >= 90 for merged 230s slot, got ${mergedHang.restSec}`);
  assert.equal(mergedHang.intervals.mode, 'hang');
  assert.equal(mergedHang.intervals.sets, mergedHang.targetSets);
  assert.equal(mergedHang.intervals.restSec, mergedHang.restSec);
  assert.equal(mergedHang.intervals.setRestSec, mergedHang.restSec);
  const hangBudgetUsed = mergedHang.targetSets * (mergedHang.intervals.workSec + mergedHang.restSec) - mergedHang.restSec;
  assert.ok(hangBudgetUsed <= mergedHang.seconds, `expected ${hangBudgetUsed} <= ${mergedHang.seconds}`);
  assert.match(mergedHang.dose, new RegExp(`^${mergedHang.targetSets} × ${mergedHang.intervals.workSec} s\\b`));
  assert.match(mergedHang.dose, new RegExp(`Rest ${mergedHang.restSec} s between sets`));

  // Block seconds still sum cleanly to minutes * 60
  const totalSec = swappedSession.blocks.reduce(
    (sum, b) => sum + b.exercises.reduce((s, e) => s + (e.seconds || 0), 0),
    0,
  );
  assert.equal(totalSec, 35 * 60);

  // Repeaters and per-side grip swaps from circuit rounds also refit cleanly within merged seconds
  for (const targetId of ['bm-repeaters', 'bm-one-arm-hang', 'plate-pinch']) {
    const sess = buildAdaptiveSession({
      profile: { primaryPlan: 'cali', equipment: ['bm2000', 'bar', 'band', 'pinch'] },
      planId: 'cali',
      variantId: 'conditioning',
      effortId: 'standard',
      minutes: 35,
      manualSwaps: { burpee: targetId },
      now,
    });
    const ex = sess.blocks[1].exercises.find(e => e.id === targetId);
    assert.ok(ex, `expected swapped ${targetId}`);
    assert.equal(ex.seconds, 245);
    assert.ok(ex.targetSets >= 2, `expected >= 2 sets on ${targetId}, got ${ex.targetSets}`);
  }
});

test('profile inventory defaults/roundtrip, sessionEquipment BW-only override, and discrete RPE weight progression', () => {
  const now = Date.UTC(2026, 4, 10, 9, 0, 0);
  const prof = createDefaultProfile({
    plan: 'cali',
    equipment: ['kettlebells', 'dumbbells', 'plates', 'vest', 'pulley'],
  });
  assert.deepEqual(prof.inventory.plates, [5, 5, 10, 10, 20]);
  assert.deepEqual(prof.inventory.dumbbells, [5, 10]);
  assert.deepEqual(prof.inventory.kettlebells, [6, 12, 20]);
  assert.deepEqual(prof.inventory.vest, [6, 7, 8, 9, 10]);

  const st0 = migrateState({ adaptiveState: { profile: prof } });
  const roundtrip = importBackup(exportBackup(st0));
  assert.equal(roundtrip.ok, true);
  assert.deepEqual(roundtrip.state.profile.inventory, prof.inventory);

  // sessionEquipment: [] forces bodyweight-only without mutating profile.equipment
  const bwOnly = buildAdaptiveSession({
    profile: prof,
    planId: 'cali',
    minutes: 35,
    effortId: 'standard',
    sessionEquipment: [],
    now,
  });
  assert.ok(bwOnly.blocks[1].exercises.every(e => !e.loadEquipment));
  assert.equal(prof.equipment.length, 5);

  // Kettlebell session at standard effort picks 12 kg KB, then RPE <= 7.2 steps up to 20 kg KB next session
  const kbSess = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['kettlebells'] },
    planId: 'cali',
    minutes: 35,
    effortId: 'standard',
    now,
  });
  const kbEx = kbSess.blocks[1].exercises.find(e => e.id === 'kb-goblet-squat');
  assert.ok(kbEx);
  assert.equal(kbEx.recommendedLoadKg, 12);
  assert.deepEqual(kbEx.availableLoadsKg, [6, 12, 20]);

  const recorded = recordCompletedSession(st0, {
    plan: 'cali',
    seconds: 35 * 60,
    date: now,
    exercises: [{
      id: 'kb-goblet-squat',
      name: kbEx.name,
      pattern: 'squat',
      loadEquipment: 'kettlebells',
      availableLoadsKg: [6, 12, 20],
      targetLoadKg: 12,
      sets: [
        { reps: 10, loadKg: 12, rpe: 6.5, quality: 'clean', logged: true },
        { reps: 10, loadKg: 12, rpe: 7.0, quality: 'clean', logged: true },
      ],
    }],
  });
  assert.equal(recorded.state.exerciseState['kb-goblet-squat'].loadAdjustmentKg, 8);

  const nextKbSess = buildAdaptiveSession({
    profile: { primaryPlan: 'cali', equipment: ['kettlebells'] },
    exerciseState: recorded.state.exerciseState,
    planId: 'cali',
    minutes: 35,
    effortId: 'standard',
    now: now + 48 * 3600 * 1000,
  });
  const nextKbEx = nextKbSess.blocks[1].exercises.find(e => e.id === 'kb-goblet-squat');
  assert.equal(nextKbEx.recommendedLoadKg, 20);
  assert.equal(nextKbEx.loadDisplay, '20 kg KB');
});

test('RPE 1-10 warm-up/cooldown non-escalation, unified climbFocus + legacy fingers migration, and weighted finish-adapt regression', () => {
  const now = Date.now();
  // 1. Legacy plan: 'fingers' migrates cleanly to primaryPlan: 'climb' + climbFocus: 'fingers'
  const legacyProfile = createDefaultProfile({ plan: 'fingers', equipment: ['bm1000'] });
  assert.equal(legacyProfile.primaryPlan, 'climb');
  assert.equal(legacyProfile.climbFocus, 'fingers');

  // 2. Warm-up / cooldown sets with low RPE (1-5) never trigger progressive overload bumps
  const warmupAuto = evaluateSetAutoregulation(
    { id: 'wall-slides', idx: 0, targetRpe: 3, targetReps: 8 },
    [{ reps: 8, rpe: 2, quality: 'clean' }],
  );
  assert.equal(warmupAuto.status, 'on_track');

  // 3. Weighted recordCompletedSession with dumbbells/bench + warm-up RPE 2 does not throw (regression for nextProfile.inventory)
  const state = migrateState({
    setup: {
      plan: 'climb',
      climbFocus: 'full',
      gear: ['dumbbells', 'bench'],
      inventory: { dumbbells: [8, 12, 16], kettlebells: [12], plates: [5, 10], pulley: [10, 20] },
    },
    sessions: [],
  }, now);
  const res = recordCompletedSession(state, {
    date: now,
    plan: 'climb',
    climbFocus: 'full',
    seconds: 1800,
    minutes: 30,
    effort: 'standard',
    soreness: {},
    exercises: [
      {
        id: 'wall-slides',
        blockIdx: 0,
        blockName: 'Warm-up',
        pattern: 'mobility',
        sets: [{ reps: 10, rpe: 2, quality: 'clean', logged: true }],
      },
      {
        id: 'db-bench-press',
        blockIdx: 1,
        blockName: 'Main work',
        pattern: 'push',
        loadEquipment: 'dumbbells',
        availableLoadsKg: [8, 12, 16],
        targetLoadKg: 12,
        sets: [
          { reps: 10, loadKg: 12, rpe: 5, quality: 'clean', logged: true },
          { reps: 10, loadKg: 12, rpe: 6, quality: 'clean', logged: true },
        ],
      },
    ],
  });
  assert.ok(res.state.sessions.length === 1);
  assert.equal(res.state.exerciseState['wall-slides']?.loadAdjustmentKg ?? 0, 0);
  assert.equal(res.state.exerciseState['db-bench-press'].loadAdjustmentKg, 4);
});

test('hasEquipmentFor gates box and bench exercises cleanly across buildAdaptiveSession and swap candidates', () => {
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

  const noBoxSess = buildAdaptiveSession({
    profile: createDefaultProfile({ primaryPlan: 'cali', equipment: ['bar', 'bench'] }),
    planId: 'cali',
    minutes: 40,
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { knees: 2 } },
  });
  for (const ex of noBoxSess.blocks.flatMap(b => b.exercises)) {
    assert.equal(boxIds.has(ex.id), false, `box exercise ${ex.id} leaked when box was disabled`);
    if (ex.alternatives) {
      for (const alt of [...(ex.alternatives.regressions || []), ...(ex.alternatives.progressions || []), ...(ex.alternatives.swaps || [])]) {
        assert.equal(boxIds.has(alt.id), false, `box alternative ${alt.id} leaked when box was disabled`);
      }
    }
  }

  const noBenchSess = buildAdaptiveSession({
    profile: createDefaultProfile({ primaryPlan: 'cali', equipment: ['box'] }),
    planId: 'cali',
    minutes: 40,
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
  });
  for (const ex of noBenchSess.blocks.flatMap(b => b.exercises)) {
    assert.notEqual(ex.gear, 'Training bench', `bench exercise ${ex.id} leaked when bench was disabled`);
  }
  assert.ok(
    noBenchSess.blocks[1].exercises.some(e => boxIds.has(e.id)),
    'adaptive session with box gear should include box exercise(s)',
  );
});

test('applySwappedExerciseMeta clears stale kb/vest load metadata on bodyweight swaps and attaches WEIGHTED_EXERCISE_SPECS on weighted swaps', () => {
  // 1. Knee soreness swaps kb-goblet-squat -> single-leg-bridge (bodyweight): zero stale KB load fields
  const kbToBwSess = buildAdaptiveSession({
    profile: createDefaultProfile({ primaryPlan: 'cali', equipment: ['kettlebells'], experience: 'advanced' }),
    planId: 'cali',
    minutes: 35,
    effortId: 'hard',
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { knees: 2 } },
  });
  const swappedBridge = kbToBwSess.blocks[1].exercises.find(e => e.originalId === 'kb-goblet-squat' && e.id === 'single-leg-bridge');
  assert.ok(swappedBridge, 'expected kb-goblet-squat to swap to single-leg-bridge on knee soreness');
  assert.equal(swappedBridge.gear, 'Bodyweight');
  assert.equal(swappedBridge.loadEquipment, undefined);
  assert.equal(swappedBridge.recommendedLoadKg, undefined);
  assert.equal(swappedBridge.availableLoadsKg, undefined);
  assert.equal(swappedBridge.loadDisplay, undefined);
  assert.equal(swappedBridge.loadPair, undefined);
  assert.equal(swappedBridge.loadSinglePlate, undefined);
  assert.equal(swappedBridge.vestLoaded, undefined);
  assert.equal(swappedBridge.loadRecipe, undefined);
  assert.equal(swappedBridge.targetLoadKg, null);
  assert.doesNotMatch(swappedBridge.dose, /kg\s*KB/i);

  // 2. Wrist soreness swaps vest-loaded tempo-push-up -> forearm-plank (bodyweight): zero stale vest metadata
  const vestToBwSess = buildAdaptiveSession({
    profile: createDefaultProfile({ primaryPlan: 'cali', equipment: ['vest'], experience: 'advanced' }),
    planId: 'cali',
    minutes: 35,
    effortId: 'hard',
    checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: { wrists: 2 } },
  });
  const swappedPlank = vestToBwSess.blocks[1].exercises.find(e => e.originalId === 'tempo-push-up' && e.id === 'forearm-plank');
  assert.ok(swappedPlank, 'expected vest-loaded tempo-push-up to swap to forearm-plank on wrist soreness');
  assert.equal(swappedPlank.gear, 'Bodyweight');
  assert.equal(swappedPlank.vestLoaded, undefined);
  assert.equal(swappedPlank.loadEquipment, undefined);
  assert.equal(swappedPlank.recommendedLoadKg, undefined);
  assert.equal(swappedPlank.availableLoadsKg, undefined);
  assert.equal(swappedPlank.loadDisplay, undefined);
  assert.doesNotMatch(swappedPlank.dose, /Weighted vest/i);

  // 3. Manual swap kb-goblet-squat -> db-split-squat attaches dumbbell WEIGHTED_EXERCISE_SPECS metadata
  const kbToDbSess = buildAdaptiveSession({
    profile: createDefaultProfile({
      primaryPlan: 'cali',
      equipment: ['kettlebells', 'dumbbells'],
      inventory: { kettlebells: [6, 12, 20], dumbbells: [4, 8, 12], plates: [5, 10], pulley: [10, 20], vest: [6, 8, 10] },
    }),
    planId: 'cali',
    minutes: 35,
    effortId: 'standard',
    manualSwaps: { 'kb-goblet-squat': 'db-split-squat' },
  });
  const swappedDb = kbToDbSess.blocks[1].exercises.find(e => e.originalId === 'kb-goblet-squat' && e.id === 'db-split-squat');
  assert.ok(swappedDb, 'expected manual swap to db-split-squat');
  assert.equal(swappedDb.gear, 'Dumbbells');
  assert.equal(swappedDb.loadEquipment, 'dumbbells');
  assert.equal(swappedDb.loadPair, true);
  assert.equal(swappedDb.loadSinglePlate, false);
  assert.equal(swappedDb.vestLoaded, false);
  assert.deepEqual(swappedDb.availableLoadsKg, [8, 16, 24]);
  assert.equal(swappedDb.recommendedLoadKg, 8);
  assert.equal(swappedDb.targetLoadKg, 8);
  assert.equal(swappedDb.loadDisplay, '2×4 kg DB');
  assert.match(swappedDb.dose, /^2×4 kg DB: /);
  assert.doesNotMatch(swappedDb.dose, /kg\s*KB/i);

  // 4. Swapping vest-loaded tempo-push-up -> vest-eligible push-up keeps vest ONLY when vest is active
  const vestKeepSess = buildAdaptiveSession({
    profile: createDefaultProfile({ primaryPlan: 'cali', equipment: ['vest'], experience: 'advanced' }),
    planId: 'cali',
    minutes: 35,
    effortId: 'hard',
    manualSwaps: { 'tempo-push-up': 'push-up' },
  });
  const swappedPush = vestKeepSess.blocks[1].exercises.find(e => e.originalId === 'tempo-push-up' && e.id === 'push-up');
  assert.ok(swappedPush);
  assert.equal(swappedPush.vestLoaded, true);
  assert.equal(swappedPush.loadEquipment, 'vest');
  assert.equal(swappedPush.gear, 'Weighted vest');
  assert.match(swappedPush.dose, /^Weighted vest \(\+\d+ kg vest\): /);
});

test('buildAdaptiveSession and applySwappedExerciseMeta recompute loadRecipe on positively loaded hangboard swaps', () => {
  // 1. bm-max-hang -> bm-min-edge at 8a with ['bm1000', 'plates'] populates loadRecipe
  const minEdgeSess = buildAdaptiveSession({
    profile: createDefaultProfile({
      primaryPlan: 'climb',
      climbingGrade: '8a',
      equipment: ['bm1000', 'plates'],
    }),
    planId: 'climb',
    climbFocus: 'full',
    fingerWorkoutId: 'a',
    minutes: 45,
    effortId: 'standard',
    manualSwaps: { 'bm-max-hang': 'bm-min-edge' },
  });
  const swappedMinEdge = minEdgeSess.blocks[1].exercises.find(
    e => e.originalId === 'bm-max-hang' && e.id === 'bm-min-edge',
  );
  assert.ok(swappedMinEdge, 'expected manual swap bm-max-hang -> bm-min-edge');
  assert.equal(swappedMinEdge.recommendedLoadKg, 19.5);
  assert.equal(swappedMinEdge.loadRecipe, '20 kg plate');

  // 1b. Fractional custom plate inventory propagates through buildAdaptiveSession -> applySwappedExerciseMeta
  const fractionalSess = buildAdaptiveSession({
    profile: createDefaultProfile({
      primaryPlan: 'climb',
      climbingGrade: '8a',
      equipment: ['bm1000', 'plates'],
      inventory: { plates: [2, 2.5, 5, 10, 20], dumbbells: [5, 10], kettlebells: [6, 12, 20], vest: [6, 8, 10] },
    }),
    planId: 'climb',
    climbFocus: 'full',
    fingerWorkoutId: 'a',
    minutes: 45,
    effortId: 'standard',
    manualSwaps: { 'bm-max-hang': 'bm-min-edge' },
  });
  const fractionalMinEdge = fractionalSess.blocks[1].exercises.find(
    e => e.originalId === 'bm-max-hang' && e.id === 'bm-min-edge',
  );
  assert.ok(fractionalMinEdge);
  assert.equal(fractionalMinEdge.recommendedLoadKg, 19.5);
  assert.equal(fractionalMinEdge.loadRecipe, '10 + 5 + 2.5 + 2 kg plates');

  // 2. bm-density-hang -> bm-max-hang at 7a with ['bm1000', 'plates'] populates loadRecipe
  const maxHangSess = buildAdaptiveSession({
    profile: createDefaultProfile({
      primaryPlan: 'climb',
      climbingGrade: '7a',
      equipment: ['bm1000', 'plates'],
    }),
    planId: 'climb',
    climbFocus: 'fingers',
    fingerWorkoutId: 'f',
    minutes: 45,
    effortId: 'standard',
    manualSwaps: { 'bm-density-hang': 'bm-max-hang' },
  });
  const swappedMaxHang = maxHangSess.blocks[1].exercises.find(
    e => e.originalId === 'bm-density-hang' && e.id === 'bm-max-hang',
  );
  assert.ok(swappedMaxHang, 'expected manual swap bm-density-hang -> bm-max-hang');
  assert.equal(swappedMaxHang.recommendedLoadKg, 14);
  assert.equal(swappedMaxHang.loadRecipe, '10 + 5 kg plates');

  // 3. Without plates/vest, or on bodyweight/assisted hangboard target, loadRecipe remains undefined
  const noPlatesSess = buildAdaptiveSession({
    profile: createDefaultProfile({
      primaryPlan: 'climb',
      climbingGrade: '8a',
      equipment: ['bm1000'],
    }),
    planId: 'climb',
    climbFocus: 'full',
    fingerWorkoutId: 'a',
    minutes: 45,
    effortId: 'standard',
    manualSwaps: { 'bm-max-hang': 'bm-min-edge' },
  });
  const noPlatesMinEdge = noPlatesSess.blocks[1].exercises.find(
    e => e.originalId === 'bm-max-hang' && e.id === 'bm-min-edge',
  );
  assert.ok(noPlatesMinEdge);
  assert.equal(noPlatesMinEdge.recommendedLoadKg, 19.5);
  assert.equal(noPlatesMinEdge.loadRecipe, undefined);
});

test('recordCompletedSession tracks pinch weight PRs when loadKg > 0 and falls back to holdSec otherwise', () => {
  const base = migrateState({ setup: { plan: 'climb', gear: ['bm1000', 'pinch'] } });
  const now = Date.now();

  // Hold-only pinch (loadKg: 0) records holdSec PR
  const r1 = recordCompletedSession(base, {
    plan: 'climb',
    seconds: 1200,
    sessionRpe: 7,
    date: now - 2 * 86400000,
    exercises: [
      { id: 'pinch-lift', name: 'Heavy pinch block lift', sets: [{ holdSec: 8, loadKg: 0, rpe: 7, quality: 'clean' }] },
    ],
  });
  assert.equal(r1.state.prs['pinch-lift']?.metric, 'holdSec');
  assert.equal(r1.state.prs['pinch-lift']?.label, '8 s hold');

  // Weighted pinch (15 kg) upgrades PR to loadKg
  const r2 = recordCompletedSession(r1.state, {
    plan: 'climb',
    seconds: 1200,
    sessionRpe: 7.5,
    date: now - 86400000,
    exercises: [
      { id: 'pinch-lift', name: 'Heavy pinch block lift', sets: [{ holdSec: 8, loadKg: 15, rpe: 7.5, quality: 'clean' }] },
    ],
  });
  assert.equal(r2.state.prs['pinch-lift']?.metric, 'loadKg');
  assert.equal(r2.state.prs['pinch-lift']?.value, 15);
  assert.equal(r2.state.prs['pinch-lift']?.label, '15 kg pinch');

  // Heavier pinch (17.5 kg) registers a new PR
  const r3 = recordCompletedSession(r2.state, {
    plan: 'climb',
    seconds: 1200,
    sessionRpe: 8,
    date: now,
    exercises: [
      { id: 'pinch-lift', name: 'Heavy pinch block lift', sets: [{ holdSec: 8, loadKg: 17.5, rpe: 8, quality: 'clean' }] },
    ],
  });
  assert.equal(r3.state.prs['pinch-lift']?.value, 17.5);
  assert.equal(r3.state.prs['pinch-lift']?.label, '17.5 kg pinch');
  assert.ok(r3.newPRs.some(p => p.exerciseId === 'pinch-lift' && p.value === 17.5));
});

test('EXERCISE_PROFILES carries full metadata and migrateState/backup preserve difficultyScalePct and orchestratedPlan', () => {
  for (const [id, prof] of Object.entries(EXERCISE_PROFILES)) {
    assert.ok(Number.isInteger(prof.difficulty) && prof.difficulty >= 1 && prof.difficulty <= 10, `${id} difficulty`);
    assert.ok(Array.isArray(prof.primaryMuscles) && prof.primaryMuscles.length > 0, `${id} primaryMuscles`);
    assert.ok(prof.doseEnvelope && typeof prof.doseEnvelope === 'object', `${id} doseEnvelope`);
  }

  const stateWithPlan = migrateState({
    adaptiveState: {
      profile: { primaryPlan: 'climb', difficultyScalePct: 23, equipment: ['bm1000', 'bar'] },
      orchestratedPlan: { id: 'mcp-plan-1', origin: 'coach', orchestratedBy: 'mcp', weeks: [{ week: 1, days: [{ dayIndex: 0, dayLabel: 'Mon', isRest: false, planId: 'cali', minutes: 40, variantId: 'variety' }] }] },
    },
  });
  assert.equal(stateWithPlan.profile.difficultyScalePct, 25); // clamped & stepped to 5
  assert.equal(stateWithPlan.orchestratedPlan?.id, 'mcp-plan-1');

  const backupJson = exportBackup(stateWithPlan);
  const imported = importBackup(backupJson);
  assert.equal(imported.ok, true);
  assert.equal(imported.state.profile.difficultyScalePct, 25);
  assert.equal(imported.state.orchestratedPlan?.id, 'mcp-plan-1');
});

test('buildAdaptiveSession supports difficultyScalePct (-50..+50), progression stepping, doseEnvelope clamping, and planIntelligence', () => {
  const now = Date.now();
  const baseProfile = createDefaultProfile({
    primaryPlan: 'cali',
    goal: 'strength',
    experience: 'intermediate',
    equipment: ['bar', 'dumbbells', 'kettlebells', 'vest'],
    sessionMinutes: 45,
  });

  // Backward-compatible effortId -> difficultyScalePct mapping
  const hardByEffort = buildAdaptiveSession({ profile: baseProfile, planId: 'cali', effortId: 'hard', now });
  assert.equal(hardByEffort.difficultyScalePct, 20);
  assert.equal(hardByEffort.planIntelligence.difficultyScalePct, 20);

  // Explicit difficultyScalePct +35 steps up progressions & attaches planIntelligence
  const scaledUp = buildAdaptiveSession({
    profile: baseProfile,
    planId: 'cali',
    difficultyScalePct: 35,
    now,
  });
  assert.equal(scaledUp.difficultyScalePct, 35);
  assert.equal(scaledUp.effortId, 'advanced');
  const pi = scaledUp.planIntelligence;
  assert.ok(pi && typeof pi === 'object');
  assert.equal(pi.difficultyScalePct, 35);
  assert.ok(pi.averageDifficulty > 0 && pi.peakDifficulty >= pi.averageDifficulty);
  assert.ok(Array.isArray(pi.primaryMuscles) && pi.primaryMuscles.length > 0);
  assert.ok(Array.isArray(pi.secondaryMuscles));
  assert.ok(Object.keys(pi.fractionalMuscleSets).length > 0);
  assert.ok(pi.predictedStimulusDeltaPct > 0);
  assert.ok(pi.predictedFatigueDeltaPct > 0);
  assert.ok(pi.systemLoads?.muscular && pi.systemLoads?.cns && pi.systemLoads?.tendon);
  assert.ok(pi.concurrentInterference && typeof pi.concurrentInterference.incomingRunInterferenceScore === 'number');
  assert.ok(Array.isArray(pi.methodsCited) && pi.methodsCited.length >= 3);
  assert.ok(Array.isArray(pi.guardrailWarnings));

  // Verify max_strength / max_hang drills stay within doseEnvelope (no junk volume)
  for (const ex of scaledUp.blocks[1].exercises) {
    if (ex.primaryStimulus === 'max_strength' && ex.targetReps != null) {
      assert.ok(ex.targetReps <= ex.doseEnvelope.optimalRange[1], `${ex.id} reps ${ex.targetReps} exceeded optimalRange`);
    }
    if (ex.doseEnvelope?.maxSets > 0 && !ex.round) {
      assert.ok(ex.targetSets <= ex.doseEnvelope.maxSets, `${ex.id} sets ${ex.targetSets} exceeded maxSets`);
    }
  }

  // Negative scale (-40) steps down progressions and lowers average difficulty vs +35
  const scaledDown = buildAdaptiveSession({
    profile: baseProfile,
    planId: 'cali',
    difficultyScalePct: -40,
    now,
  });
  assert.equal(scaledDown.difficultyScalePct, -40);
  assert.equal(scaledDown.effortId, 'easy');
  assert.ok(scaledDown.planIntelligence.predictedFatigueDeltaPct < 0);
  assert.ok(scaledDown.planIntelligence.averageDifficulty <= scaledUp.planIntelligence.averageDifficulty);

  // Tendon guardrail caps positive escalation when finger sessions >= 2 in 7d
  const fingerHistory = [
    { id: 'f1', plan: 'climb', climbFocus: 'fingers', seconds: 2400, date: now - 4 * 86400000, sessionRpe: 8.5, exercises: [] },
    { id: 'f2', plan: 'climb', climbFocus: 'fingers', seconds: 2400, date: now - 2 * 86400000, sessionRpe: 8.5, exercises: [] },
  ];
  const guardedUp = buildAdaptiveSession({
    profile: { ...baseProfile, primaryPlan: 'climb', climbFocus: 'fingers', equipment: ['bm1000', 'bar'] },
    planId: 'climb',
    climbFocus: 'fingers',
    difficultyScalePct: 40,
    history: fingerHistory,
    now,
  });
  assert.ok(guardedUp.planIntelligence.guardrailWarnings.length > 0);
});

test('generateMesocycle & materializePlannedMicrocycle resolve stations, muscle landmarks, citations, and sztab orchestration', () => {
  const now = Date.now();
  const profile = createDefaultProfile({
    primaryPlan: 'climb',
    secondaryPlans: ['cali'],
    equipment: ['bm1000', 'bar', 'pinch'],
    weeklyFrequency: 4,
    sessionMinutes: 40,
  });
  const meso = generateMesocycle(profile, [], now);
  assert.equal(meso.weeks.length, 5);
  assert.ok(Array.isArray(meso.periodizationCitations) && meso.periodizationCitations.length >= 2);
  for (const week of meso.weeks) {
    assert.ok(week.weeklyFractionalSets && Object.keys(week.weeklyFractionalSets).length > 0);
    assert.ok(week.volumeLandmarks && week.volumeLandmarks.lats_teres?.mev > 0);
    for (const day of week.days) {
      if (!day.isRest) {
        assert.ok(Array.isArray(day.plannedStations) && day.plannedStations.length > 0);
        assert.ok(Array.isArray(day.targetMuscles?.primary) && day.targetMuscles.primary.length > 0);
        assert.ok(Array.isArray(day.bodyRegions) && day.bodyRegions.length > 0);
        assert.ok(day.averageDifficulty > 0 && day.peakDifficulty >= day.averageDifficulty);
      }
    }
  }

  const micro = materializePlannedMicrocycle({ profile, mesocycle: meso, sessions: [] }, { weekNumber: 2, difficultyScalePct: 15, now });
  assert.equal(micro.weekNumber, 2);
  assert.equal(micro.difficultyScalePct, 15);
  assert.ok(micro.muscleVolumeStatus?.lats_teres?.mev > 0);
  assert.ok(micro.days.some(d => !d.isRest && d.plannedStations.length > 0 && d.planIntelligence));

  // Respects state.orchestratedPlan when orchestratedBy === 'sztab'
  const sztabState = {
    profile,
    mesocycle: { ...meso, orchestratedBy: 'sztab' },
    orchestratedPlan: {
      weeks: [
        {
          week: 1,
          days: [
            { dayIndex: 0, dayLabel: 'Mon', isRest: false, planId: 'run', variantId: 'variety', minutes: 35, title: 'Sztab Run Override' },
            { dayIndex: 1, dayLabel: 'Tue', isRest: true, title: 'Sztab Rest' },
          ],
        },
      ],
    },
    sessions: [],
  };
  const sztabMicro = materializePlannedMicrocycle(sztabState, { weekNumber: 1, now });
  assert.equal(sztabMicro.orchestratedBy, 'sztab');
  assert.equal(sztabMicro.days[0].planId, 'run');
  assert.equal(sztabMicro.days[0].title, 'Sztab Run Override');
  assert.equal(sztabMicro.days[1].isRest, true);
});

test('computeReadiness, computeAnalytics, and computeDashboardStats include multiSystemLoad, capacityEstimates, and muscleVolumeStatus', () => {
  const now = Date.now();
  const profile = createDefaultProfile({
    primaryPlan: 'climb',
    equipment: ['bm1000', 'bar', 'kettlebells'],
    benchmarks: { bodyweightKg: 72, maxHang10sAddedKg: 18 },
  });
  const sessions = [
    {
      id: 's1',
      plan: 'climb',
      climbFocus: 'fingers',
      seconds: 2400,
      date: now - 3 * 86400000,
      sessionRpe: 8,
      exercises: [
        { id: 'bm-max-hang', sets: [{ holdSec: 10, addedKg: 18, rpe: 8, quality: 'clean' }] },
        { id: 'strict-pull-up', sets: [{ reps: 6, loadKg: 16, rir: 2, quality: 'clean' }] },
      ],
    },
  ];

  const readiness = computeReadiness(DEFAULT_CHECKIN, profile, sessions, now);
  assert.ok(readiness.multiSystemLoad?.muscular && readiness.multiSystemLoad?.cns && readiness.multiSystemLoad?.tendon);
  assert.ok(readiness.multiSystemLoad?.foster && typeof readiness.multiSystemLoad.foster.monotony === 'number');
  assert.ok(readiness.capacityEstimates?.finger?.criticalForcePctBw > 0);
  assert.ok(readiness.capacityEstimates?.lifts?.['strict-pull-up']?.e1rmKg > 0);
  assert.ok(readiness.muscleVolumeStatus?.lats_teres?.completedSets > 0);
  assert.ok(typeof readiness.muscleVolumeStatus?.lats_teres?.recoveryPct === 'number');

  const analytics = computeAnalytics({ profile, sessions }, now);
  assert.ok(analytics.multiSystemLoad?.muscular);
  assert.ok(analytics.capacityEstimates?.finger?.criticalForcePctBw > 0);
  assert.ok(analytics.muscleVolumeStatus?.finger_flexors?.completedSets > 0);

  const dash = computeDashboardStats({ profile, sessions }, { timeframe: '30d', now });
  assert.ok(dash.multiSystemLoad?.tendon);
  assert.ok(dash.capacityEstimates?.finger?.maxHang20mmPctBw > 0);
  assert.ok(dash.muscleVolumeStatus?.lats_teres);
});

test('all 10 mocap exercises parse doses accurately and gate equipment properly', () => {
  const expectedTargets = {
    'tibialis-raise': { targetReps: 16, targetHoldSec: null },
    'single-leg-calf-hold': { targetReps: null, targetHoldSec: 30 },
    'bent-knee-soleus-hold': { targetReps: null, targetHoldSec: 38 },
    'pallof-press': { targetReps: 9, targetHoldSec: null },
    'banded-glute-bridge': { targetReps: 13, targetHoldSec: null },
    'prone-y-raise': { targetReps: 8, targetHoldSec: null },
    'band-external-rotation': { targetReps: 13, targetHoldSec: null },
    'banded-monster-walk': { targetReps: 10, targetHoldSec: null },
    'alternate-leg-bound': { targetReps: 5, targetHoldSec: null },
    'wrist-extensor-curl': { targetReps: 14, targetHoldSec: null },
  };
  const bandDrills = new Set(['pallof-press', 'banded-glute-bridge', 'band-external-rotation', 'banded-monster-walk']);

  for (const id of __EXTRA_IDS) {
    const rx = getExercisePrescription(id, 180);
    assert.ok(rx, `missing prescription for ${id}`);
    const parsed = parseSetsAndTargetsFromDose({ id, ...rx });
    assert.equal(parsed.targetReps, expectedTargets[id].targetReps, `${id} targetReps`);
    assert.equal(parsed.targetHoldSec, expectedTargets[id].targetHoldSec, `${id} targetHoldSec`);
    assert.equal(parsed.restSec, __MOCAP[id].dose.restSec, `${id} restSec`);

    if (bandDrills.has(id)) {
      assert.equal(hasEquipmentFor(id, []), false, `${id} should require band`);
      assert.equal(hasEquipmentFor(id, ['band']), true, `${id} should allow band`);
    } else if (id === 'wrist-extensor-curl') {
      assert.equal(hasEquipmentFor(id, []), false, `${id} should require dumbbells`);
      assert.equal(hasEquipmentFor(id, ['dumbbells']), true, `${id} should allow dumbbells`);
    } else {
      assert.equal(hasEquipmentFor(id, []), true, `${id} should be allowed with bodyweight/wall`);
    }
  }
});
