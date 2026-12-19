import {
  buildSession,
  climbingGrades,
  DEFAULT_EQUIPMENT_INVENTORY,
  decorateExerciseWithLoad,
  effortLevels,
  equipment,
  fingerWorkouts,
  formatLoadDisplay,
  formatPlateRecipe,
  getAvailableLoads,
  getExerciseById,
  getExerciseCatalog,
  getExercisePrescription,
  getFingerHoldMeta,
  normalizeInventory,
  plans,
  sessionVariants,
  snapLoadToInventory,
  VEST_EFFORT_LOWER,
  VEST_EFFORT_UPPER,
  VEST_LOWER_IDS,
  VEST_UPPER_IDS,
  WEIGHTED_EXERCISE_SPECS,
} from './engine.mjs';
import { MOCAP_EXERCISES } from './mocap-exercises.mjs';
import {
  getExerciseMetadata,
  enrichExerciseWithMetadata,
  resolveProgressionStep,
} from './exercise-metadata.mjs';
import {
  LITERATURE_CITATIONS,
  SCIENTIFIC_METHODS_REGISTRY,
  MUSCLE_TAXONOMY,
  CANONICAL_MUSCLE_IDS,
  computeMultiSystemLoadModel,
  computeMuscleVolumeAndRecovery,
  estimateAthleteCapacityState,
  computeConcurrentInterference,
  clampDifficultyScalePct,
  effortToDifficultyScalePct,
  difficultyScalePctToEffortId,
  computeDifficultyScaleAdjustment,
} from './science.mjs';

export { climbingGrades };
export const SCHEMA_VERSION = 2;

export const TRAINING_GOALS = [
  {
    id: 'strength',
    name: 'Max Strength',
    description: 'Prioritize force output, lower reps, longer rests, and heavier progressions.',
    repRange: [3, 8],
    rirTarget: 3,
    restScale: 1.15,
  },
  {
    id: 'hypertrophy',
    name: 'Muscle & Capacity',
    description: 'Higher volume sets with controlled tempo to build tissue resilience and muscle.',
    repRange: [8, 15],
    rirTarget: 3,
    restScale: 1.0,
  },
  {
    id: 'power_endurance',
    name: 'Strength Endurance',
    description: 'Sustain high-quality output under fatigue with shorter rests and repeaters.',
    repRange: [10, 18],
    rirTarget: 3,
    restScale: 0.9,
  },
  {
    id: 'skill',
    name: 'Skill & Control',
    description: 'High-quality neural practice with generous recovery and crisp movement standards.',
    repRange: [4, 8],
    rirTarget: 4,
    restScale: 1.1,
  },
];

export const EXPERIENCE_TIERS = [
  {
    id: 'beginner',
    name: 'Foundation',
    description: 'Building consistent movement patterns and joint tolerance.',
    defaultEffort: 'easy',
    weeklyCap: 4,
  },
  {
    id: 'intermediate',
    name: 'Intermediate',
    description: 'Comfortable with core progressions and structured waves.',
    defaultEffort: 'standard',
    weeklyCap: 5,
  },
  {
    id: 'advanced',
    name: 'Advanced',
    description: 'High training age, ready for heavy hangs, strict lifts, and autoregulation.',
    defaultEffort: 'hard',
    weeklyCap: 6,
  },
];

export const BODY_ZONES = [
  { id: 'fingers', name: 'Fingers & Pulleys', region: 'upper' },
  { id: 'wrists', name: 'Wrists & Forearms', region: 'upper' },
  { id: 'elbows', name: 'Elbows', region: 'upper' },
  { id: 'shoulders', name: 'Shoulders', region: 'upper' },
  { id: 'upper_back', name: 'Upper Back & Lats', region: 'upper' },
  { id: 'lower_back', name: 'Lower Back', region: 'core' },
  { id: 'hips', name: 'Hips & Glutes', region: 'lower' },
  { id: 'knees', name: 'Knees', region: 'lower' },
  { id: 'ankles_calves', name: 'Ankles & Calves', region: 'lower' },
];

export const MOVEMENT_PATTERNS = [
  { id: 'pull', label: 'Pulling' },
  { id: 'push', label: 'Pushing' },
  { id: 'squat', label: 'Squat / Knee' },
  { id: 'hinge', label: 'Hinge / Posterior' },
  { id: 'core', label: 'Core & Brace' },
  { id: 'grip', label: 'Fingers & Grip' },
  { id: 'calf_ankle', label: 'Calves & Ankles' },
  { id: 'balance_skill', label: 'Skill & Inversion' },
  { id: 'conditioning', label: 'Conditioning' },
  { id: 'mobility', label: 'Mobility & Prep' },
];

export const MESOCYCLE_PHASES = {
  accumulation: {
    id: 'accumulation',
    name: 'Accumulation',
    volumeFactor: 1.0,
    intensityRpeTarget: 7.0,
    rirTarget: 3,
    focusNote: 'Build work capacity and crisp technique with moderate reserve.',
  },
  intensification: {
    id: 'intensification',
    name: 'Intensification',
    volumeFactor: 0.95,
    intensityRpeTarget: 7.5,
    rirTarget: 2.5,
    focusNote: 'Push load, edge difficulty, or harder progressions while keeping form sharp.',
  },
  peak: {
    id: 'peak',
    name: 'Peak & Benchmark',
    volumeFactor: 0.85,
    intensityRpeTarget: 8.0,
    rirTarget: 2,
    focusNote: 'Express top-end strength and test benchmarks before deloading.',
  },
  deload: {
    id: 'deload',
    name: 'Deload & Tendon Recovery',
    volumeFactor: 0.65,
    intensityRpeTarget: 6.0,
    rirTarget: 4,
    focusNote: 'Trim volume by ~35% and hold loads steady so tendons and CNS supercompensate.',
  },
};

export const DEFAULT_CHECKIN = {
  sleep: 4,
  energy: 4,
  motivation: 4,
  soreness: {},
};

const HANG_DRILL_IDS = new Set([
  'board-hang',
  'bm-ramp-hang',
  'bm-max-hang',
  'bm-rfd-pull',
  'bm-density-hang',
  'bm-repeaters',
  'bm-min-edge',
  'bm-pocket',
  'bm-3f-drag',
  'bm-sloper-hang',
  'bm-front2-pocket',
  'bm-back2-pocket',
  'bm-shallow-pocket',
  'bm-center-edge',
  'bm-offset-hang',
  'bm-one-arm-hang',
  'bm-mono-hang',
]);

const HEAVY_FINGER_IDS = new Set([
  'bm-max-hang',
  'bm-rfd-pull',
  'bm-density-hang',
  'bm-repeaters',
  'bm-min-edge',
  'bm-pocket',
  'board-hang',
  'bm-3f-drag',
  'bm-sloper-hang',
  'bm-front2-pocket',
  'bm-back2-pocket',
  'bm-shallow-pocket',
  'bm-center-edge',
  'bm-offset-hang',
  'bm-one-arm-hang',
  'bm-mono-hang',
]);

// Sports-science profile for every exercise in motion-ids.txt (all 149 IDs).
export const EXERCISE_PROFILES = {
  // Warm-up / mobility
  'march-reach': { pattern: 'mobility', stressZones: ['ankles_calves'], unit: 'seconds', defaultHoldSec: 50, metabolicWeight: 0.5, regressions: [], progressions: ['step-jack'], jointFriendlySwaps: {} },
  'wrist-rock': { pattern: 'mobility', stressZones: ['wrists'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.4, regressions: ['forearm-release'], progressions: [], jointFriendlySwaps: { wrists: 'forearm-release' } },
  'scapular-push-up': { pattern: 'push', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.7, regressions: ['arm-circles'], progressions: ['push-up'], jointFriendlySwaps: { wrists: 'dead-bug', shoulders: 'dead-bug' } },
  'ankle-rock': { pattern: 'mobility', stressZones: ['ankles_calves'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.4, regressions: ['standing-knee-hug'], progressions: [], jointFriendlySwaps: {} },
  'arm-circles': { pattern: 'mobility', stressZones: ['shoulders'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 0.4, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'standing-knee-hug': { pattern: 'mobility', stressZones: ['hips'], unit: 'reps', defaultReps: 6, metabolicWeight: 0.4, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'good-morning': { pattern: 'hinge', stressZones: ['lower_back', 'hips'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.7, regressions: ['single-leg-bridge'], progressions: ['single-leg-deadlift'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },
  'step-jack': { pattern: 'conditioning', stressZones: ['shoulders', 'ankles_calves'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 1.0, regressions: ['march-reach'], progressions: ['jumping-jack', 'step-back-burpee'], jointFriendlySwaps: { shoulders: 'march-reach', ankles_calves: 'shadow-boxing' } },

  // Finger & grip drills
  'board-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 5, pctOfMax: 0.65, metabolicWeight: 0.7, gripAxis: 'half_crimp', regressions: ['forearm-release'], progressions: ['bm-density-hang', 'bm-max-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', shoulders: 'dead-bug', wrists: 'prone-w-pull' } },
  'bm-ramp-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.6, metabolicWeight: 0.6, gripAxis: 'half_crimp', regressions: ['forearm-release'], progressions: ['bm-density-hang', 'bm-max-hang'], jointFriendlySwaps: { fingers: 'forearm-release', wrists: 'forearm-release' } },
  'bm-max-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.92, metabolicWeight: 0.8, gripAxis: 'half_crimp', regressions: ['bm-density-hang', 'board-hang'], progressions: ['bm-min-edge'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-rfd-pull': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 3, pctOfMax: 0.82, metabolicWeight: 0.75, gripAxis: 'half_crimp', regressions: ['bm-density-hang', 'board-hang'], progressions: ['bm-max-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-density-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 25, pctOfMax: 0.68, metabolicWeight: 0.9, gripAxis: 'half_crimp', regressions: ['board-hang', 'bm-ramp-hang'], progressions: ['bm-repeaters', 'bm-max-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-repeaters': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 60, pctOfMax: 0.72, metabolicWeight: 1.0, gripAxis: 'half_crimp', regressions: ['bm-density-hang', 'board-hang'], progressions: ['bm-max-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-min-edge': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.85, metabolicWeight: 0.8, gripAxis: 'half_crimp', regressions: ['bm-max-hang', 'board-hang'], progressions: ['bm-one-arm-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-pocket': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.78, metabolicWeight: 0.8, gripAxis: 'pocket_2f', regressions: ['bm-front2-pocket', 'board-hang'], progressions: ['bm-shallow-pocket'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-3f-drag': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.84, metabolicWeight: 0.8, gripAxis: 'open_drag', regressions: ['board-hang'], progressions: ['bm-max-hang', 'bm-one-arm-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-sloper-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.80, metabolicWeight: 0.8, gripAxis: 'sloper', regressions: ['board-hang'], progressions: ['bm-max-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-front2-pocket': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.80, metabolicWeight: 0.8, gripAxis: 'pocket_2f', regressions: ['bm-3f-drag', 'board-hang'], progressions: ['bm-pocket', 'bm-shallow-pocket'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-back2-pocket': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.78, metabolicWeight: 0.8, gripAxis: 'pocket_2f', regressions: ['bm-front2-pocket', 'bm-3f-drag'], progressions: ['bm-shallow-pocket'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-shallow-pocket': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.75, metabolicWeight: 0.8, gripAxis: 'pocket_2f', regressions: ['bm-pocket', 'bm-front2-pocket'], progressions: ['bm-mono-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'bm-center-edge': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.88, metabolicWeight: 0.8, gripAxis: 'half_crimp', regressions: ['bm-max-hang', 'board-hang'], progressions: ['bm-min-edge', 'bm-one-arm-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-offset-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 10, pctOfMax: 0.86, metabolicWeight: 0.8, gripAxis: 'half_crimp', regressions: ['bm-max-hang'], progressions: ['bm-one-arm-hang'], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-one-arm-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'kg_hang', defaultHoldSec: 7, pctOfMax: 0.92, metabolicWeight: 0.9, gripAxis: 'half_crimp', regressions: ['bm-offset-hang', 'bm-max-hang'], progressions: [], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull', shoulders: 'dead-bug' } },
  'bm-mono-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows'], unit: 'kg_hang', defaultHoldSec: 8, pctOfMax: 0.72, metabolicWeight: 0.8, gripAxis: 'open_drag', regressions: ['bm-shallow-pocket', 'bm-pocket'], progressions: [], jointFriendlySwaps: { fingers: 'prone-w-pull', elbows: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'pinch-lift': { pattern: 'grip', stressZones: ['fingers', 'wrists'], unit: 'seconds', defaultHoldSec: 8, metabolicWeight: 0.8, gripAxis: 'pinch', regressions: ['plate-pinch'], progressions: [], jointFriendlySwaps: { fingers: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'pinch-hold': { pattern: 'grip', stressZones: ['fingers', 'wrists'], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.8, gripAxis: 'pinch', regressions: ['plate-pinch'], progressions: ['pinch-lift'], jointFriendlySwaps: { fingers: 'prone-w-pull', wrists: 'prone-w-pull' } },
  'plate-pinch': { pattern: 'grip', stressZones: ['fingers', 'wrists'], unit: 'seconds', defaultHoldSec: 10, metabolicWeight: 0.6, gripAxis: 'pinch', regressions: ['forearm-release'], progressions: ['pinch-lift'], jointFriendlySwaps: { fingers: 'prone-w-pull', wrists: 'prone-w-pull' } },

  // Pull
  'prone-w-pull': { pattern: 'pull', stressZones: ['upper_back', 'shoulders'], unit: 'reps', defaultReps: 10, metabolicWeight: 0.8, regressions: ['prone-t-raise'], progressions: ['band-row', 'scapular-pull-up'], jointFriendlySwaps: { shoulders: 'dead-bug', upper_back: 'dead-bug' } },
  'prone-t-raise': { pattern: 'pull', stressZones: ['upper_back', 'shoulders'], unit: 'reps', defaultReps: 10, metabolicWeight: 0.7, regressions: ['arm-circles'], progressions: ['prone-w-pull'], jointFriendlySwaps: { shoulders: 'dead-bug', upper_back: 'dead-bug' } },
  'band-row': { pattern: 'pull', stressZones: ['upper_back', 'elbows', 'shoulders'], unit: 'reps', defaultReps: 12, metabolicWeight: 1.0, regressions: ['prone-w-pull'], progressions: ['scapular-pull-up', 'strict-pull-up'], jointFriendlySwaps: { elbows: 'prone-w-pull', shoulders: 'dead-bug', upper_back: 'dead-bug' } },
  'scapular-pull-up': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.0, regressions: ['band-row', 'prone-w-pull'], progressions: ['strict-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'strict-pull-up': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.3, regressions: ['scapular-pull-up', 'band-row', 'prone-w-pull'], progressions: ['lock-off-pull-up', 'explosive-pull-up', 'archer-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug', wrists: 'band-row' } },
  'recruitment-pull': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.5, isExplosive: true, regressions: ['strict-pull-up', 'band-row'], progressions: ['archer-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'lock-off-pull-up': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.4, regressions: ['strict-pull-up', 'band-row'], progressions: ['frenchies', 'archer-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'frenchies': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 3, metabolicWeight: 1.6, regressions: ['lock-off-pull-up', 'strict-pull-up'], progressions: ['archer-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'explosive-pull-up': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.6, isExplosive: true, regressions: ['strict-pull-up', 'band-row'], progressions: ['recruitment-pull', 'archer-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'archer-pull-up': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 4, metabolicWeight: 1.5, regressions: ['lock-off-pull-up', 'strict-pull-up'], progressions: [], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },

  // Push
  'push-up': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.1, regressions: ['scapular-push-up'], progressions: ['tempo-push-up', 'pike-push-up'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'tempo-push-up': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.2, regressions: ['push-up', 'scapular-push-up'], progressions: ['archer-push-up', 'pseudo-planche-push-up'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'pike-push-up': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 7, metabolicWeight: 1.2, regressions: ['push-up', 'scapular-push-up'], progressions: ['wall-hspu', 'wall-handstand'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'dead-bug' } },
  'archer-push-up': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.4, regressions: ['tempo-push-up', 'push-up'], progressions: ['pseudo-planche-push-up'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'pseudo-planche-push-up': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 7, metabolicWeight: 1.5, regressions: ['archer-push-up', 'tempo-push-up'], progressions: ['wall-hspu'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'bar-dip': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.4, regressions: ['tempo-push-up', 'push-up'], progressions: ['wall-hspu'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'wall-hspu': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.5, regressions: ['pike-push-up', 'wall-handstand'], progressions: [], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'tuck-hollow-hold', elbows: 'dead-bug' } },

  // Squat / knee-dominant
  'bodyweight-squat': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.1, regressions: ['single-leg-bridge'], progressions: ['reverse-lunge', 'split-squat', 'jump-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'reverse-lunge': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.2, regressions: ['bodyweight-squat'], progressions: ['split-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'split-squat': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.3, regressions: ['reverse-lunge', 'bodyweight-squat'], progressions: ['bulgarian-split-squat', 'jump-lunge'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', ankles_calves: 'single-leg-bridge' } },
  'lateral-lunge': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.2, regressions: ['bodyweight-squat'], progressions: ['split-squat', 'skater-bound'], jointFriendlySwaps: { knees: 'side-lying-hip-abduction', hips: 'dead-bug' } },
  'bulgarian-split-squat': { pattern: 'squat', stressZones: ['knees', 'hips', 'ankles_calves'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.4, regressions: ['split-squat', 'reverse-lunge'], progressions: ['pistol-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', ankles_calves: 'single-leg-bridge' } },
  'pistol-squat': { pattern: 'squat', stressZones: ['knees', 'hips', 'ankles_calves'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.5, regressions: ['bulgarian-split-squat', 'split-squat'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', ankles_calves: 'single-leg-bridge' } },
  'jump-squat': { pattern: 'conditioning', stressZones: ['knees', 'hips', 'ankles_calves'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.8, isExplosive: true, regressions: ['bodyweight-squat', 'split-squat'], progressions: ['jump-lunge'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', ankles_calves: 'shadow-boxing' } },
  'jump-lunge': { pattern: 'conditioning', stressZones: ['knees', 'hips', 'ankles_calves'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.9, isExplosive: true, regressions: ['split-squat', 'reverse-lunge'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', ankles_calves: 'shadow-boxing' } },

  // Hinge / posterior chain
  'single-leg-bridge': { pattern: 'hinge', stressZones: ['hips'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.0, regressions: ['side-lying-hip-abduction'], progressions: ['hamstring-walkout', 'single-leg-deadlift'], jointFriendlySwaps: { hips: 'dead-bug' } },
  'single-leg-deadlift': { pattern: 'hinge', stressZones: ['hips', 'lower_back', 'ankles_calves'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.1, regressions: ['single-leg-bridge'], progressions: ['nordic-hamstring'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', ankles_calves: 'single-leg-bridge', hips: 'dead-bug' } },
  'hamstring-walkout': { pattern: 'hinge', stressZones: ['hips', 'knees'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.0, regressions: ['single-leg-bridge'], progressions: ['single-leg-deadlift', 'nordic-hamstring'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'side-lying-hip-abduction': { pattern: 'hinge', stressZones: ['hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 0.7, regressions: [], progressions: ['single-leg-bridge', 'copenhagen-plank'], jointFriendlySwaps: { hips: 'dead-bug' } },
  'nordic-hamstring': { pattern: 'hinge', stressZones: ['hips', 'knees', 'lower_back'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.3, regressions: ['hamstring-walkout', 'single-leg-deadlift'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', lower_back: 'single-leg-bridge' } },

  // Calves & ankles
  'calf-raise': { pattern: 'calf_ankle', stressZones: ['ankles_calves'], unit: 'reps', defaultReps: 10, metabolicWeight: 0.8, regressions: ['bent-knee-calf-raise'], progressions: ['pogo-hop'], jointFriendlySwaps: { ankles_calves: 'single-leg-bridge' } },
  'bent-knee-calf-raise': { pattern: 'calf_ankle', stressZones: ['ankles_calves'], unit: 'reps', defaultReps: 12, metabolicWeight: 0.8, regressions: ['ankle-rock'], progressions: ['calf-raise'], jointFriendlySwaps: { ankles_calves: 'single-leg-bridge' } },
  'single-leg-pogo': { pattern: 'calf_ankle', stressZones: ['ankles_calves', 'knees'], unit: 'seconds', defaultHoldSec: 15, metabolicWeight: 1.7, isExplosive: true, regressions: ['pogo-hop', 'calf-raise'], progressions: [], jointFriendlySwaps: { ankles_calves: 'single-leg-bridge', knees: 'single-leg-bridge' } },

  // Core
  'dead-bug': { pattern: 'core', stressZones: ['lower_back'], unit: 'reps', defaultReps: 6, metabolicWeight: 0.8, regressions: [], progressions: ['tuck-hollow-hold', 'v-up'], jointFriendlySwaps: {} },
  'bird-dog': { pattern: 'core', stressZones: ['lower_back', 'wrists'], unit: 'reps', defaultReps: 6, metabolicWeight: 0.8, regressions: ['dead-bug'], progressions: ['forearm-plank'], jointFriendlySwaps: { wrists: 'dead-bug' } },
  'side-plank': { pattern: 'core', stressZones: ['shoulders', 'lower_back'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 1.0, regressions: ['dead-bug'], progressions: ['copenhagen-plank', 'hardstyle-plank'], jointFriendlySwaps: { shoulders: 'dead-bug', lower_back: 'single-leg-bridge' } },
  'copenhagen-plank': { pattern: 'core', stressZones: ['hips', 'shoulders', 'knees'], unit: 'seconds', defaultHoldSec: 22, metabolicWeight: 1.3, regressions: ['side-plank', 'side-lying-hip-abduction'], progressions: [], jointFriendlySwaps: { hips: 'dead-bug', shoulders: 'side-lying-hip-abduction', knees: 'side-plank' } },
  'tuck-hollow-hold': { pattern: 'core', stressZones: ['lower_back'], unit: 'seconds', defaultHoldSec: 20, metabolicWeight: 1.0, regressions: ['dead-bug'], progressions: ['v-up', 'l-sit-hold', 'hardstyle-plank'], jointFriendlySwaps: { lower_back: 'single-leg-bridge' } },
  'forearm-plank': { pattern: 'core', stressZones: ['shoulders', 'lower_back'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 0.9, regressions: ['dead-bug'], progressions: ['hardstyle-plank'], jointFriendlySwaps: { shoulders: 'dead-bug', lower_back: 'single-leg-bridge' } },
  'hardstyle-plank': { pattern: 'core', stressZones: ['shoulders', 'lower_back'], unit: 'seconds', defaultHoldSec: 15, metabolicWeight: 1.2, regressions: ['forearm-plank', 'dead-bug'], progressions: ['l-sit-hold'], jointFriendlySwaps: { shoulders: 'dead-bug', lower_back: 'single-leg-bridge' } },
  'v-up': { pattern: 'core', stressZones: ['lower_back', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.4, regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['bench-dragon-flag'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },
  'l-sit-hold': { pattern: 'core', stressZones: ['wrists', 'shoulders', 'hips'], unit: 'seconds', defaultHoldSec: 15, metabolicWeight: 1.4, regressions: ['tuck-hollow-hold', 'hardstyle-plank'], progressions: ['bench-dragon-flag'], jointFriendlySwaps: { wrists: 'tuck-hollow-hold', shoulders: 'tuck-hollow-hold', hips: 'dead-bug' } },
  'hanging-knee-to-bar': { pattern: 'core', stressZones: ['fingers', 'shoulders', 'lower_back'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.3, regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['bench-dragon-flag'], jointFriendlySwaps: { fingers: 'tuck-hollow-hold', shoulders: 'tuck-hollow-hold', lower_back: 'single-leg-bridge' } },

  // Handstand / balance skill
  'bear-weight-shift': { pattern: 'balance_skill', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.0, regressions: ['wrist-rock'], progressions: ['pike-shoulder-tap'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug' } },
  'pike-shoulder-tap': { pattern: 'balance_skill', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.1, regressions: ['bear-weight-shift'], progressions: ['wall-handstand'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug' } },
  'wall-handstand': { pattern: 'balance_skill', stressZones: ['wrists', 'shoulders'], unit: 'seconds', defaultHoldSec: 10, metabolicWeight: 1.2, regressions: ['pike-shoulder-tap', 'bear-weight-shift'], progressions: ['wall-handstand-shift', 'wall-hspu'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'tuck-hollow-hold' } },
  'wall-handstand-shift': { pattern: 'balance_skill', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 3, metabolicWeight: 1.2, regressions: ['wall-handstand', 'pike-shoulder-tap'], progressions: ['handstand-step'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'tuck-hollow-hold' } },
  'handstand-step': { pattern: 'balance_skill', stressZones: ['wrists', 'shoulders'], unit: 'seconds', defaultHoldSec: 10, metabolicWeight: 1.3, regressions: ['wall-handstand-shift', 'wall-handstand'], progressions: [], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'tuck-hollow-hold' } },

  // Conditioning
  'slow-mountain-climber': { pattern: 'conditioning', stressZones: ['wrists', 'shoulders'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 1.4, regressions: ['dead-bug'], progressions: ['mountain-climber-sprint', 'step-back-burpee'], jointFriendlySwaps: { wrists: 'standing-cross-crunch', shoulders: 'standing-cross-crunch' } },
  'mountain-climber-sprint': { pattern: 'conditioning', stressZones: ['wrists', 'shoulders', 'hips'], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 2.0, isExplosive: true, regressions: ['slow-mountain-climber', 'dead-bug'], progressions: [], jointFriendlySwaps: { wrists: 'high-knee-sprint', shoulders: 'high-knee-sprint', hips: 'shadow-boxing' } },
  'skater-step': { pattern: 'conditioning', stressZones: ['knees', 'ankles_calves'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 1.4, regressions: ['step-jack'], progressions: ['skater-bound', 'pogo-hop'], jointFriendlySwaps: { knees: 'shadow-boxing', ankles_calves: 'shadow-boxing' } },
  'skater-bound': { pattern: 'conditioning', stressZones: ['knees', 'ankles_calves', 'hips'], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 1.9, isExplosive: true, regressions: ['skater-step', 'step-jack'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', ankles_calves: 'shadow-boxing', hips: 'shadow-boxing' } },
  'pogo-hop': { pattern: 'conditioning', stressZones: ['ankles_calves', 'knees'], unit: 'seconds', defaultHoldSec: 15, metabolicWeight: 1.5, isExplosive: true, regressions: ['calf-raise', 'step-jack'], progressions: ['single-leg-pogo'], jointFriendlySwaps: { ankles_calves: 'shadow-boxing', knees: 'shadow-boxing' } },
  'high-knee-sprint': { pattern: 'conditioning', stressZones: ['ankles_calves', 'knees', 'hips'], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 2.0, isExplosive: true, regressions: ['jumping-jack', 'step-jack'], progressions: [], jointFriendlySwaps: { ankles_calves: 'shadow-boxing', knees: 'shadow-boxing', hips: 'shadow-boxing' } },
  'step-back-burpee': { pattern: 'conditioning', stressZones: ['wrists', 'knees', 'lower_back'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.6, regressions: ['step-jack'], progressions: ['burpee'], jointFriendlySwaps: { wrists: 'step-jack', knees: 'shadow-boxing', lower_back: 'standing-cross-crunch' } },
  'burpee': { pattern: 'conditioning', stressZones: ['wrists', 'shoulders', 'knees', 'lower_back'], unit: 'reps', defaultReps: 10, metabolicWeight: 2.2, isExplosive: true, regressions: ['step-back-burpee', 'step-jack'], progressions: ['sprawl-jump'], jointFriendlySwaps: { wrists: 'high-knee-sprint', shoulders: 'skater-step', knees: 'shadow-boxing', lower_back: 'standing-cross-crunch' } },
  'sprawl-jump': { pattern: 'conditioning', stressZones: ['wrists', 'shoulders', 'knees', 'ankles_calves'], unit: 'reps', defaultReps: 10, metabolicWeight: 2.1, isExplosive: true, regressions: ['step-back-burpee', 'jump-squat'], progressions: [], jointFriendlySwaps: { wrists: 'jump-squat', shoulders: 'skater-step', knees: 'shadow-boxing', ankles_calves: 'shadow-boxing' } },
  'jumping-jack': { pattern: 'conditioning', stressZones: ['ankles_calves', 'knees', 'shoulders'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 1.7, regressions: ['step-jack'], progressions: ['high-knee-sprint'], jointFriendlySwaps: { ankles_calves: 'shadow-boxing', knees: 'shadow-boxing', shoulders: 'standing-cross-crunch' } },
  'shadow-boxing': { pattern: 'conditioning', stressZones: ['shoulders'], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 1.4, regressions: ['march-reach'], progressions: [], jointFriendlySwaps: { shoulders: 'standing-cross-crunch' } },
  'standing-cross-crunch': { pattern: 'conditioning', stressZones: ['hips'], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 1.2, regressions: ['march-reach'], progressions: [], jointFriendlySwaps: {} },

  // Cool-down / recovery
  'childs-pose': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 40, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'hip-flexor-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'forearm-release': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'open-book': { pattern: 'mobility', stressZones: [], unit: 'reps', defaultReps: 4, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'supine-hamstring-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 20, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'kneeling-lat-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 35, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },

  // Screenshot additions (20 exercises)
  'scorpions': { pattern: 'mobility', stressZones: ['lower_back', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 0.5, regressions: ['open-book'], progressions: [], jointFriendlySwaps: { lower_back: 'open-book', hips: 'open-book' } },
  'inchworm-push-up': { pattern: 'mobility', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 7, metabolicWeight: 0.9, regressions: ['scapular-push-up'], progressions: ['push-up'], jointFriendlySwaps: { wrists: 'good-morning', shoulders: 'good-morning' } },
  'assisted-stand-up': { pattern: 'mobility', stressZones: ['knees', 'hips', 'wrists'], unit: 'reps', defaultReps: 9, metabolicWeight: 0.7, regressions: ['bodyweight-squat'], progressions: [], jointFriendlySwaps: { knees: 'good-morning', hips: 'march-reach', wrists: 'bodyweight-squat' } },
  'table-twist': { pattern: 'mobility', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.6, regressions: ['open-book'], progressions: [], jointFriendlySwaps: { wrists: 'open-book', shoulders: 'open-book' } },
  'ground-superman': { pattern: 'mobility', stressZones: ['lower_back', 'shoulders'], unit: 'reps', defaultReps: 9, metabolicWeight: 0.6, regressions: ['prone-t-raise'], progressions: ['prone-w-pull'], jointFriendlySwaps: { lower_back: 'prone-t-raise', shoulders: 'dead-bug' } },
  'supine-side-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'cobra-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'worlds-greatest-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.4, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'forearm-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'calf-roll': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'wall-lat-stretch': { pattern: 'mobility', stressZones: [], unit: 'seconds', defaultHoldSec: 30, metabolicWeight: 0.3, regressions: [], progressions: [], jointFriendlySwaps: {} },
  'cat-cow': { pattern: 'mobility', stressZones: ['wrists'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.4, regressions: ['open-book'], progressions: [], jointFriendlySwaps: { wrists: 'open-book' } },
  'down-dog-to-cobra': { pattern: 'mobility', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 10, metabolicWeight: 0.6, regressions: ['cat-cow'], progressions: ['pike-push-up'], jointFriendlySwaps: { wrists: 'cobra-stretch', shoulders: 'hip-flexor-stretch' } },
  'lunge-and-reach': { pattern: 'mobility', stressZones: ['hips', 'wrists'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.6, regressions: ['worlds-greatest-stretch'], progressions: [], jointFriendlySwaps: { hips: 'arm-circles', wrists: 'standing-knee-hug' } },
  'bicycle-crunch': { pattern: 'core', stressZones: ['lower_back', 'hips'], unit: 'reps', defaultReps: 14, metabolicWeight: 1.2, regressions: ['dead-bug'], progressions: ['v-up'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'tuck-hollow-hold' } },
  'chin-up': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.3, regressions: ['scapular-pull-up', 'band-row'], progressions: ['strict-pull-up', 'lock-off-pull-up'], jointFriendlySwaps: { fingers: 'band-row', elbows: 'prone-w-pull', shoulders: 'dead-bug', wrists: 'band-row' } },
  'dumbbell-crunch': { pattern: 'core', stressZones: ['lower_back'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.0, loadEquipment: 'dumbbells', regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['plate-sit-up'], jointFriendlySwaps: { lower_back: 'single-leg-bridge' } },
  'alternating-one-arm-hang': { pattern: 'grip', stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.1, gripAxis: 'half_crimp', regressions: ['scapular-pull-up'], progressions: ['strict-pull-up'], jointFriendlySwaps: { fingers: 'band-row', wrists: 'prone-w-pull', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'plate-sit-up': { pattern: 'core', stressZones: ['lower_back', 'shoulders'], unit: 'reps', defaultReps: 12, metabolicWeight: 1.2, loadEquipment: 'plates', regressions: ['dumbbell-crunch', 'tuck-hollow-hold'], progressions: ['v-up'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', shoulders: 'tuck-hollow-hold' } },
  'squat-reverse-lunge': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.3, regressions: ['bodyweight-squat', 'reverse-lunge'], progressions: ['split-squat', 'jump-lunge'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },

  // Active warm-ups & weighted/pulley drills (13)
  'diving-push-up': { pattern: 'mobility', stressZones: ['wrists', 'shoulders'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.8, regressions: ['down-dog-to-cobra'], progressions: ['push-up'], jointFriendlySwaps: { wrists: 'cobra-stretch', shoulders: 'cat-cow' } },
  '90-to-90': { pattern: 'mobility', stressZones: ['hips'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.4, regressions: ['open-book'], progressions: [], jointFriendlySwaps: { hips: 'open-book' } },
  'kb-swing': { pattern: 'hinge', stressZones: ['hips', 'lower_back'], unit: 'reps', defaultReps: 12, metabolicWeight: 1.7, isExplosive: true, loadEquipment: 'kettlebells', regressions: ['kb-rdl', 'single-leg-bridge'], progressions: [], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },
  'kb-goblet-squat': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.4, loadEquipment: 'kettlebells', regressions: ['bodyweight-squat'], progressions: ['db-split-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'kb-rdl': { pattern: 'hinge', stressZones: ['hips', 'lower_back'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.3, loadEquipment: 'kettlebells', regressions: ['single-leg-bridge'], progressions: ['kb-swing'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },
  'kb-row': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.2, loadEquipment: 'kettlebells', regressions: ['prone-w-pull'], progressions: [], jointFriendlySwaps: { elbows: 'prone-w-pull', shoulders: 'dead-bug', upper_back: 'dead-bug' } },
  'db-split-squat': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.4, loadEquipment: 'dumbbells', regressions: ['split-squat', 'reverse-lunge'], progressions: ['bulgarian-split-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'db-row': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows', 'lower_back'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.3, loadEquipment: 'dumbbells', regressions: ['prone-w-pull'], progressions: [], jointFriendlySwaps: { lower_back: 'prone-w-pull', elbows: 'prone-w-pull', shoulders: 'dead-bug' } },
  'db-floor-press': { pattern: 'push', stressZones: ['shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, loadEquipment: 'dumbbells', regressions: ['push-up'], progressions: [], jointFriendlySwaps: { shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'plate-goblet-squat': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.3, loadEquipment: 'plates', regressions: ['bodyweight-squat'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'plate-halo': { pattern: 'mobility', stressZones: ['shoulders'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.9, loadEquipment: 'plates', regressions: ['arm-circles'], progressions: [], jointFriendlySwaps: { shoulders: 'dead-bug' } },
  'pulley-lat-pulldown': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.3, loadEquipment: 'pulley', regressions: ['band-row', 'prone-w-pull'], progressions: ['strict-pull-up'], jointFriendlySwaps: { elbows: 'prone-w-pull', shoulders: 'dead-bug', upper_back: 'dead-bug' } },
  'pulley-cable-row': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, loadEquipment: 'pulley', regressions: ['band-row', 'prone-w-pull'], progressions: ['pulley-lat-pulldown'], jointFriendlySwaps: { elbows: 'prone-w-pull', shoulders: 'dead-bug', upper_back: 'dead-bug' } },

  // Climbing core & doc-inspired drills (6)
  'wall-slides': { pattern: 'mobility', stressZones: ['shoulders'], unit: 'reps', defaultReps: 8, metabolicWeight: 0.4, regressions: ['arm-circles'], progressions: [], jointFriendlySwaps: { shoulders: 'cat-cow' } },
  'hollow-body-hold': { pattern: 'core', stressZones: ['lower_back'], unit: 'seconds', defaultHoldSec: 20, metabolicWeight: 1.1, regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['v-up', 'bench-dragon-flag'], jointFriendlySwaps: { lower_back: 'single-leg-bridge' } },
  'plank-shoulder-tap': { pattern: 'core', stressZones: ['wrists', 'shoulders', 'lower_back'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.0, regressions: ['bear-weight-shift', 'dead-bug'], progressions: ['bear-hover-switch'], jointFriendlySwaps: { wrists: 'dead-bug', shoulders: 'dead-bug', lower_back: 'single-leg-bridge' } },
  'bear-hover-switch': { pattern: 'core', stressZones: ['wrists', 'shoulders', 'hips'], unit: 'reps', defaultReps: 4, metabolicWeight: 1.2, regressions: ['bear-weight-shift', 'dead-bug'], progressions: [], jointFriendlySwaps: { wrists: 'dead-bug', shoulders: 'dead-bug', hips: 'dead-bug' } },
  'high-step-up': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.2, regressions: ['reverse-lunge', 'bodyweight-squat'], progressions: ['bulgarian-split-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'hip-compression': { pattern: 'core', stressZones: ['hips', 'lower_back'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.0, regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['v-up', 'l-sit-hold'], jointFriendlySwaps: { hips: 'dead-bug', lower_back: 'single-leg-bridge' } },

  // Adjustable training bench & bench core drills (8)
  'db-bench-press': { pattern: 'push', stressZones: ['shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, loadEquipment: 'dumbbells', regressions: ['db-floor-press', 'push-up'], progressions: ['db-incline-press'], jointFriendlySwaps: { shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'db-incline-press': { pattern: 'push', stressZones: ['shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, loadEquipment: 'dumbbells', regressions: ['db-bench-press', 'push-up'], progressions: [], jointFriendlySwaps: { shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'db-chest-supported-row': { pattern: 'pull', stressZones: ['upper_back', 'shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, loadEquipment: 'dumbbells', regressions: ['db-row', 'prone-w-pull'], progressions: [], jointFriendlySwaps: { elbows: 'prone-w-pull', shoulders: 'dead-bug', upper_back: 'dead-bug' } },
  'bench-dip': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.1, regressions: ['push-up'], progressions: ['bar-dip'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'bench-hip-thrust': { pattern: 'hinge', stressZones: ['hips', 'lower_back'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, regressions: ['single-leg-bridge'], progressions: [], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },
  'bench-dragon-flag': { pattern: 'core', stressZones: ['lower_back', 'shoulders', 'hips'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.5, regressions: ['v-up', 'hollow-body-hold'], progressions: [], jointFriendlySwaps: { lower_back: 'single-leg-bridge', shoulders: 'hollow-body-hold', hips: 'dead-bug' } },
  'bench-reverse-crunch': { pattern: 'core', stressZones: ['lower_back', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['bench-dragon-flag'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },
  'decline-bench-crunch': { pattern: 'core', stressZones: ['lower_back', 'hips'], unit: 'reps', defaultReps: 12, metabolicWeight: 1.2, regressions: ['hollow-body-hold', 'dead-bug'], progressions: ['bench-dragon-flag'], jointFriendlySwaps: { lower_back: 'single-leg-bridge', hips: 'dead-bug' } },

  // 40×50×60 cm plyo box drills (9)
  'box-squat': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, regressions: ['bodyweight-squat'], progressions: ['box-step-up'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'box-step-up': { pattern: 'squat', stressZones: ['knees', 'hips'], unit: 'reps', defaultReps: 7, metabolicWeight: 1.3, regressions: ['box-squat', 'high-step-up'], progressions: ['box-bulgarian-split-squat'], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug' } },
  'box-bulgarian-split-squat': { pattern: 'squat', stressZones: ['knees', 'hips', 'ankles_calves'], unit: 'reps', defaultReps: 8, metabolicWeight: 1.4, regressions: ['split-squat', 'box-step-up'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', hips: 'dead-bug', ankles_calves: 'single-leg-bridge' } },
  'box-incline-push-up': { pattern: 'push', stressZones: ['wrists', 'shoulders', 'elbows'], unit: 'reps', defaultReps: 12, metabolicWeight: 1.0, regressions: [], progressions: ['push-up', 'box-decline-push-up'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'box-decline-push-up': { pattern: 'push', stressZones: ['wrists', 'shoulders', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.3, regressions: ['push-up', 'box-incline-push-up'], progressions: ['pike-push-up'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'box-dip': { pattern: 'push', stressZones: ['shoulders', 'wrists', 'elbows'], unit: 'reps', defaultReps: 10, metabolicWeight: 1.2, regressions: ['box-incline-push-up', 'push-up'], progressions: ['bar-dip'], jointFriendlySwaps: { wrists: 'forearm-plank', shoulders: 'dead-bug', elbows: 'forearm-plank' } },
  'box-jump': { pattern: 'conditioning', stressZones: ['knees', 'ankles_calves', 'hips'], unit: 'reps', defaultReps: 6, metabolicWeight: 1.7, isExplosive: true, regressions: ['box-step-up', 'jump-squat'], progressions: [], jointFriendlySwaps: { knees: 'single-leg-bridge', ankles_calves: 'dead-bug', hips: 'dead-bug' } },
  'box-depth-drop': { pattern: 'conditioning', stressZones: ['knees', 'ankles_calves', 'hips'], unit: 'reps', defaultReps: 5, metabolicWeight: 1.5, isExplosive: true, regressions: ['box-step-up', 'calf-raise'], progressions: ['box-jump'], jointFriendlySwaps: { knees: 'single-leg-bridge', ankles_calves: 'dead-bug', hips: 'dead-bug' } },
  'box-lateral-step-over': { pattern: 'conditioning', stressZones: ['knees', 'ankles_calves', 'hips'], unit: 'seconds', defaultHoldSec: 25, metabolicWeight: 1.6, isExplosive: true, regressions: ['box-step-up', 'skater-step'], progressions: [], jointFriendlySwaps: { knees: 'shadow-boxing', ankles_calves: 'shadow-boxing', hips: 'shadow-boxing' } },
};

for (const [id, ex] of Object.entries(MOCAP_EXERCISES)) {
  if (ex?.profile && !Object.hasOwn(EXERCISE_PROFILES, id)) {
    EXERCISE_PROFILES[id] = ex.profile;
  }
}

for (const id of Object.keys(EXERCISE_PROFILES)) {
  const meta = getExerciseMetadata(id);
  if (meta) {
    EXERCISE_PROFILES[id] = {
      ...meta,
      ...EXERCISE_PROFILES[id],
      metadata: meta,
    };
  }
}

const VALID_PLAN_IDS = new Set(plans.map(p => p.id));
const VALID_EQUIP_IDS = new Set(equipment.map(e => e.id));
const VALID_GOAL_IDS = new Set(TRAINING_GOALS.map(g => g.id));
const VALID_EXP_IDS = new Set(EXPERIENCE_TIERS.map(e => e.id));
const VALID_ZONE_IDS = new Set(BODY_ZONES.map(z => z.id));
const VALID_VARIANT_IDS = new Set(sessionVariants.map(v => v.id));
const VALID_EFFORT_IDS = new Set(effortLevels.map(e => e.id));
const VALID_FINGER_IDS = new Set(fingerWorkouts.map(w => w.id));
const VALID_GRADE_IDS = new Set(climbingGrades.map(g => g.id));
const EFFORT_ORDER = ['easy', 'standard', 'hard', 'advanced'];

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_MS = 24 * 60 * 60 * 1000;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

const own = (obj, key) => (
  obj != null &&
  typeof key === 'string' &&
  !(key in Object.prototype) &&
  Object.hasOwn(obj, key)
    ? obj[key]
    : undefined
);

const getExerciseProfile = (id) => own(EXERCISE_PROFILES, id) ?? own(MOCAP_EXERCISES, id)?.profile;

function roundHalf(n) {
  return Math.round(n * 2) / 2;
}

function finiteNum(val, fallback = 0) {
  if (val == null || typeof val === 'boolean' || typeof val === 'object') return fallback;
  if (typeof val === 'string' && val.trim() === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function mapExperienceToScienceTier(experience, climbingGrade) {
  const gradeTier = climbingGrades.find(g => g.id === climbingGrade)?.tier;
  if (gradeTier === 'elite') return 'elite';
  if (experience === 'beginner') return 'foundation';
  if (experience === 'advanced') return 'advanced';
  return 'intermediate';
}

function extractCrossAppRuns(crossAppContext) {
  if (!crossAppContext || typeof crossAppContext !== 'object') return [];
  if (Array.isArray(crossAppContext.peerLoad)) return crossAppContext.peerLoad;
  if (Array.isArray(crossAppContext.recentLoad)) {
    return crossAppContext.recentLoad.filter(e => (e?.source_app ?? e?.sourceApp) === 'biegatak');
  }
  return [];
}

function resolveMethodsCited(methodIds = []) {
  const uniqueIds = [...new Set(methodIds.filter(id => own(SCIENTIFIC_METHODS_REGISTRY, id)))];
  return uniqueIds.map(id => {
    const method = SCIENTIFIC_METHODS_REGISTRY[id];
    const citations = (method.citationIds || [])
      .map(cid => own(LITERATURE_CITATIONS, cid))
      .filter(Boolean);
    return {
      ...method,
      citations,
    };
  });
}

function estimateE1RM(weightKg, reps) {
  if (!Number.isFinite(weightKg) || weightKg <= 0) return 0;
  const r = clamp(Number(reps) || 1, 1, 30);
  if (r === 1) return roundHalf(weightKg);
  return roundHalf(weightKg * (1 + r / 30));
}

export function hasEquipmentFor(exerciseId, equipmentIds) {
  const item = getExerciseById(exerciseId);
  if (!item) return false;
  const gear = new Set(Array.isArray(equipmentIds) ? equipmentIds : []);
  if (item.gear === 'Bodyweight' || item.gear === 'Clear wall') return true;
  if (item.gear === 'Pull-up bar') return gear.has('bar');
  if (item.gear === 'Resistance band') return gear.has('band');
  if (item.gear === 'Pinch block') return gear.has('pinch');
  if (item.gear === 'Weight plates') return gear.has('plates');
  if (item.gear === 'Dumbbells') return gear.has('dumbbells');
  if (item.gear === 'Kettlebells') return gear.has('kettlebells');
  if (item.gear === 'Weighted vest') return gear.has('vest');
  if (item.gear === 'Pulley + bar') return gear.has('pulley');
  if (item.gear === 'Training bench') return gear.has('bench');
  if (item.gear.startsWith('Plyo box')) return gear.has('box');
  if (item.isHang || item.gear.startsWith('Beastmaker')) return gear.has('bm1000') || gear.has('bm2000');
  return true;
}

const VALID_FORMAT_IDS = new Set(['standard', 'superset', 'circuit', 'emom', 'amrap', 'tabata']);

export function parseSetsAndTargetsFromDose(exercise) {
  const profile = getExerciseProfile(exercise?.id) ?? {
    pattern: 'mobility',
    unit: 'reps',
    defaultReps: 8,
    defaultHoldSec: 20,
  };
  const dose = exercise.dose || '';
  const iv = exercise.intervals && typeof exercise.intervals === 'object' ? exercise.intervals : null;
  const setsMatch = dose.match(/^(\d+)\s*(?:sets?|rounds?)?\s*×/i);
  const restMatch = dose.match(/Rest\s+(\d+)\s*s/i);
  const restSec = iv
    ? (Number(iv.mode === 'repeater' ? iv.setRestSec : (iv.setRestSec ?? iv.restSec)) || (restMatch ? Number(restMatch[1]) : 60))
    : (restMatch ? Number(restMatch[1]) : 60);
  let targetSets = iv && Number.isFinite(Number(iv.sets)) && Number(iv.sets) > 0
    ? Number(iv.sets)
    : (setsMatch ? Number(setsMatch[1]) : (exercise.rounds || 1));
  if (exercise.round && exercise.rounds) {
    targetSets = 1; // superset / circuit step represents 1 round
  }

  let targetReps = null;
  let targetHoldSec = null;

  if (profile.unit === 'reps') {
    const upTo = dose.match(/up to\s+(\d+)\s+/i);
    const range = dose.match(/(\d+)[–-](\d+)\s+/);
    const exactReps = !/\breps of \d+\s*s\s+on/i.test(dose)
      ? dose.match(/(?:×\s*|^)(\d+)\s+(?:[a-z-]+\s+){0,2}reps?\b/i)
      : null;
    if (upTo) targetReps = Number(upTo[1]);
    else if (range) targetReps = Math.round((Number(range[1]) + Number(range[2])) / 2);
    else if (exactReps) targetReps = Number(exactReps[1]);
    else targetReps = profile.defaultReps ?? 8;
  } else if (profile.unit === 'kg_hang') {
    if (iv && iv.mode === 'repeater') {
      targetHoldSec = Math.max(10, (Number(iv.reps) || 6) * ((Number(iv.workSec) || 7) + (Number(iv.restSec) || 3)));
    } else if (iv && iv.mode === 'hang') {
      targetHoldSec = Number(iv.workSec) || profile.defaultHoldSec || 10;
    } else {
      const upToSec = dose.match(/up to\s+(\d+)\s*s\b/i);
      const rangeSec = dose.match(/(\d+)[–-](\d+)\s*s\b/i);
      const exactSec = dose.match(/(?:×\s*|^)(\d+)\s*s\b/i);
      if (upToSec) targetHoldSec = Number(upToSec[1]);
      else if (rangeSec) targetHoldSec = Math.round((Number(rangeSec[1]) + Number(rangeSec[2])) / 2);
      else if (exactSec) targetHoldSec = Number(exactSec[1]);
      else targetHoldSec = profile.defaultHoldSec ?? 10;
    }
  } else {
    const upToSec = dose.match(/up to\s+(\d+)\s*s\b/i);
    const rangeSec = dose.match(/(\d+)[–-](\d+)\s*s\b/i);
    const exactSec = dose.match(/(?:×\s*|^)(\d+)\s*s\b/i);
    if (upToSec) targetHoldSec = Number(upToSec[1]);
    else if (rangeSec) targetHoldSec = Math.round((Number(rangeSec[1]) + Number(rangeSec[2])) / 2);
    else if (exactSec) targetHoldSec = Number(exactSec[1]);
    else if (iv && (iv.mode === 'tabata' || iv.mode === 'hang')) targetHoldSec = Number(iv.workSec) || profile.defaultHoldSec || 15;
    else targetHoldSec = profile.defaultHoldSec ?? (iv ? Number(iv.workSec) : null) ?? 15;
  }

  return { targetSets, targetReps, targetHoldSec, restSec, profile };
}

export function createDefaultProfile(legacySetup = {}) {
  const setup = legacySetup && typeof legacySetup === 'object' ? legacySetup : {};
  const rawPlan = setup.primaryPlan ?? setup.plan;
  const wasLegacyFingers = rawPlan === 'fingers';
  const primaryPlan = wasLegacyFingers ? 'climb' : (VALID_PLAN_IDS.has(rawPlan) ? rawPlan : 'climb');
  const climbFocus = wasLegacyFingers || setup.climbFocus === 'fingers' ? 'fingers' : 'full';
  const rawMinutes = setup.sessionMinutes ?? setup.minutes;
  const sessionMinutes = rawMinutes != null && rawMinutes !== '' && Number.isFinite(Number(rawMinutes))
    ? clamp(Math.round(Number(rawMinutes)), 15, 90)
    : 35;
  const equip = Array.isArray(setup.gear)
    ? setup.gear.filter(id => VALID_EQUIP_IDS.has(id))
    : Array.isArray(setup.equipment)
      ? setup.equipment.filter(id => VALID_EQUIP_IDS.has(id))
      : [];
  const handstandStage = ['floor', 'wall', 'steps'].includes(setup.handstandStage)
    ? setup.handstandStage
    : 'floor';
  const fingerWorkout = VALID_FINGER_IDS.has(setup.fingerWorkout)
    ? setup.fingerWorkout
    : 'a';

  let experience = 'intermediate';
  if (setup.effort === 'easy') experience = 'beginner';
  else if (setup.effort === 'advanced') experience = 'advanced';
  else if (VALID_EXP_IDS.has(setup.experience)) experience = setup.experience;

  const defaultGradeForExp = experience === 'beginner' ? '6b' : experience === 'advanced' ? '7c+' : '7a';
  const climbingGrade = VALID_GRADE_IDS.has(setup.climbingGrade) ? setup.climbingGrade : defaultGradeForExp;
  const rawDifficultyScale = setup.difficultyScalePct;
  const difficultyScalePct = rawDifficultyScale != null && rawDifficultyScale !== '' && Number.isFinite(Number(rawDifficultyScale))
    ? clampDifficultyScalePct(rawDifficultyScale)
    : VALID_EFFORT_IDS.has(setup.effort)
      ? effortToDifficultyScalePct(setup.effort)
      : 0;

  return {
    name: typeof setup.name === 'string' ? setup.name.trim() : '',
    primaryPlan,
    climbFocus,
    secondaryPlans: Array.isArray(setup.secondaryPlans)
      ? [...new Set(setup.secondaryPlans.map(id => (id === 'fingers' ? 'climb' : id)).filter(id => VALID_PLAN_IDS.has(id) && id !== primaryPlan))]
      : [],
    goal: VALID_GOAL_IDS.has(setup.goal) ? setup.goal : 'strength',
    experience,
    climbingGrade,
    difficultyScalePct,
    anatomySex: setup.anatomySex === 'female' ? 'female' : 'male',
    weeklyFrequency: Number.isFinite(Number(setup.weeklyFrequency))
      ? clamp(Math.round(Number(setup.weeklyFrequency)), 2, 6)
      : 3,
    sessionMinutes,
    equipment: equip,
    inventory: normalizeInventory(setup.inventory ?? setup.equipmentInventory),
    handstandStage,
    fingerWorkout,
    benchmarks: {
      bodyweightKg: Number.isFinite(Number(setup.benchmarks?.bodyweightKg))
        ? clamp(Number(setup.benchmarks.bodyweightKg), 30, 200)
        : 70,
      maxHang10sAddedKg: Number.isFinite(Number(setup.benchmarks?.maxHang10sAddedKg))
        ? clamp(Number(setup.benchmarks.maxHang10sAddedKg), -40, 100)
        : 0,
      maxPullUps: Number.isFinite(Number(setup.benchmarks?.maxPullUps))
        ? clamp(Math.round(Number(setup.benchmarks.maxPullUps)), 0, 50)
        : 6,
      maxPushUps: Number.isFinite(Number(setup.benchmarks?.maxPushUps))
        ? clamp(Math.round(Number(setup.benchmarks.maxPushUps)), 0, 100)
        : 15,
      maxSplitSquats: Number.isFinite(Number(setup.benchmarks?.maxSplitSquats))
        ? clamp(Math.round(Number(setup.benchmarks.maxSplitSquats)), 0, 50)
        : 10,
      plankSeconds: Number.isFinite(Number(setup.benchmarks?.plankSeconds))
        ? clamp(Math.round(Number(setup.benchmarks.plankSeconds)), 10, 300)
        : 45,
    },
    constraints: Array.isArray(setup.constraints)
      ? setup.constraints.filter(z => VALID_ZONE_IDS.has(z))
      : [],
    calibrated: Boolean(setup.calibrated),
    updatedAt: Number.isFinite(setup.updatedAt) ? setup.updatedAt : Date.now(),
  };
}

function normalizeSessionEntry(entry, index = 0) {
  if (!entry || typeof entry !== 'object') return null;
  if (!VALID_PLAN_IDS.has(entry.plan) && entry.plan !== 'fingers') return null;
  const seconds = finiteNum(entry.seconds, NaN);
  const date = finiteNum(entry.date, NaN);
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(date) || Number.isNaN(new Date(date).getTime())) {
    return null;
  }
  const rawRpe = finiteNum(entry.sessionRpe, null);
  const rawFatigue = finiteNum(entry.fatigue, null);
  const rawPump = finiteNum(entry.pump, null);
  const normalized = {
    id: typeof entry.id === 'string' && entry.id ? entry.id : `sess-${date}-${index}`,
    plan: entry.plan === 'fingers' ? 'climb' : entry.plan,
    climbFocus: entry.plan === 'fingers' || entry.climbFocus === 'fingers' ? 'fingers' : 'full',
    seconds: Math.round(seconds),
    date,
    variantId: VALID_VARIANT_IDS.has(entry.variantId) ? entry.variantId : 'classic',
    effortId: VALID_EFFORT_IDS.has(entry.effortId) ? entry.effortId : 'standard',
    fingerWorkoutId: VALID_FINGER_IDS.has(entry.fingerWorkoutId) ? entry.fingerWorkoutId : undefined,
    phase: own(MESOCYCLE_PHASES, entry.phase) ? entry.phase : undefined,
    weekNumber: Number.isInteger(entry.weekNumber) ? entry.weekNumber : undefined,
    readiness: entry.readiness && typeof entry.readiness === 'object' && !Array.isArray(entry.readiness) ? entry.readiness : null,
    sessionRpe: rawRpe != null ? clamp(rawRpe, 1, 10) : null,
    fatigue: rawFatigue != null ? clamp(rawFatigue, 1, 5) : null,
    pump: rawPump != null ? clamp(rawPump, 1, 5) : null,
    sorenessTags: Array.isArray(entry.sorenessTags)
      ? entry.sorenessTags.filter(z => VALID_ZONE_IDS.has(z))
      : [],
    notes: typeof entry.notes === 'string' ? entry.notes : '',
    exercises: Array.isArray(entry.exercises)
      ? entry.exercises
          .filter(ex => ex && typeof ex === 'object' && !Array.isArray(ex))
          .map(ex => ({
            ...ex,
            ...(Number.isInteger(ex.blockIdx) ? { blockIdx: ex.blockIdx } : {}),
            sets: Array.isArray(ex.sets)
              ? ex.sets.filter(s => s && typeof s === 'object' && !Array.isArray(s))
              : [],
          }))
      : [],
  };
  if (VALID_FORMAT_IDS.has(entry.format)) normalized.format = entry.format;
  if (typeof entry.benchmarkId === 'string' && entry.benchmarkId.trim()) normalized.benchmarkId = entry.benchmarkId.trim();
  if (typeof entry.benchmarkName === 'string' && entry.benchmarkName.trim()) normalized.benchmarkName = entry.benchmarkName.trim();
  if (Number.isInteger(entry.targetRounds) && entry.targetRounds > 0) normalized.targetRounds = entry.targetRounds;
  const rc = finiteNum(entry.roundsCompleted, null);
  if (rc != null && rc >= 0) {
    normalized.roundsCompleted = rc;
  }
  const er = finiteNum(entry.extraReps, null);
  if (er != null && er >= 0) {
    normalized.extraReps = Math.round(er);
  }
  const fs = finiteNum(entry.finishSeconds, null);
  if (fs != null && fs > 0) {
    normalized.finishSeconds = Math.round(fs);
  }
  if (typeof entry.origin === 'string' && entry.origin.trim()) {
    normalized.origin = entry.origin.trim();
  }
  if (typeof entry.rpeSource === 'string' && ['athlete', 'planned', 'derived'].includes(entry.rpeSource.trim())) {
    normalized.rpeSource = entry.rpeSource.trim();
  } else if (normalized.sessionRpe != null) {
    normalized.rpeSource = 'athlete';
  }
  if (Array.isArray(entry.sets) && entry.sets.length > 0) {
    normalized.sets = entry.sets.filter(s => s && typeof s === 'object' && !Array.isArray(s));
  }
  const ss = finiteNum(entry.sweatScore, null);
  if (ss != null) {
    normalized.sweatScore = clamp(Math.round(ss), 0, 100);
  }
  const wd = finiteNum(entry.workDensity, null);
  if (wd != null && wd >= 0) {
    normalized.workDensity = Number(wd.toFixed(2));
  }
  const cv = finiteNum(entry.conditioningVolume, null);
  if (cv != null && cv >= 0) {
    normalized.conditioningVolume = Math.round(cv);
  }
  if (typeof entry.completionSource === 'string' && entry.completionSource.trim()) {
    normalized.completionSource = entry.completionSource.trim();
  }
  if (typeof entry.plannedDate === 'string' && entry.plannedDate.trim()) {
    normalized.plannedDate = entry.plannedDate.trim();
  }
  if (typeof entry.plannedSessionId === 'string' && entry.plannedSessionId.trim()) {
    normalized.plannedSessionId = entry.plannedSessionId.trim();
  }
  if (typeof entry.title === 'string' && entry.title.trim()) {
    normalized.title = entry.title.trim();
  }
  if (Array.isArray(entry.blocksCompleted) && entry.blocksCompleted.length > 0) {
    normalized.blocksCompleted = entry.blocksCompleted
      .filter(b => b && typeof b === 'object' && !Array.isArray(b))
      .map(b => ({
        blockName: typeof b.blockName === 'string' && b.blockName.trim() ? b.blockName.trim() : 'Block',
        plannedRounds: Math.max(1, Math.round(finiteNum(b.plannedRounds, 1))),
        completedRounds: Math.max(0, Math.round(finiteNum(b.completedRounds, 0))),
        ...(b.restSecBetweenRounds != null && Number.isFinite(Number(b.restSecBetweenRounds))
          ? { restSecBetweenRounds: Math.max(0, Math.round(Number(b.restSecBetweenRounds))) }
          : {}),
      }));
  }
  return normalized;
}

function isFingerSession(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.plan === 'fingers' || session.climbFocus === 'fingers') return true;
  if (Array.isArray(session.exercises)) {
    return session.exercises.some(ex => ex && typeof ex === 'object' && HEAVY_FINGER_IDS.has(ex.id));
  }
  return false;
}

export function generateMesocycle(profileInput, history = [], startDate = Date.now()) {
  const profile = createDefaultProfile(profileInput);
  const freq = clamp(profile.weeklyFrequency || 3, 2, 6);

  // Evenly spaced training day indices (0 = Mon ... 6 = Sun)
  const dayPatterns = {
    2: [1, 4],
    3: [0, 2, 4],
    4: [0, 1, 3, 5],
    5: [0, 1, 2, 4, 5],
    6: [0, 1, 2, 3, 4, 5],
  };
  const activeDays = dayPatterns[freq] ?? dayPatterns[3];

  const disciplinePool = [profile.primaryPlan, ...profile.secondaryPlans.filter(p => p !== profile.primaryPlan)];
  const hasBoard = profile.equipment.includes('bm1000') || profile.equipment.includes('bm2000');

  const waveSpec = [
    { week: 1, phase: 'accumulation', volumeFactor: 0.95, rirTarget: 3, intensityRpeTarget: 7.0, focusNote: 'Establish baseline loads and clean movement quality.' },
    { week: 2, phase: 'accumulation', volumeFactor: 1.05, rirTarget: 2.5, intensityRpeTarget: 7.5, focusNote: 'Add a rep per set or +1–2 kg on hangs while keeping form crisp.' },
    { week: 3, phase: 'intensification', volumeFactor: 1.0, rirTarget: 2, intensityRpeTarget: 8.2, focusNote: 'Step up intensity and harder progressions; protect rest periods.' },
    { week: 4, phase: 'peak', volumeFactor: 0.9, rirTarget: 1.5, intensityRpeTarget: 8.8, focusNote: 'Peak strength output and test benchmarks before deload.' },
    { week: 5, phase: 'deload', volumeFactor: 0.65, rirTarget: 4, intensityRpeTarget: 6.0, focusNote: 'Cut volume ~35%, keep loads smooth, let tendons and CNS recover.' },
  ];

  const variantCycleByGoal = {
    strength: ['classic', 'classic', 'variety'],
    hypertrophy: ['classic', 'variety', 'classic'],
    power_endurance: ['conditioning', 'classic', 'variety'],
    skill: ['classic', 'variety', 'classic'],
  };
  const variantCycle = variantCycleByGoal[profile.goal] ?? ['classic', 'variety', 'conditioning'];
  const gradeMeta = climbingGrades.find(g => g.id === profile.climbingGrade);
  const isEliteGrade = gradeMeta?.tier === 'elite';
  const fingerCycle = (isEliteGrade
    ? [profile.fingerWorkout || 'g', 'g', 'h', 'i', 'j', 'e', 'c', 'a']
    : [profile.fingerWorkout || 'a', 'b', 'd', 'f', 'c', 'e']
  ).filter((v, i, arr) => arr.indexOf(v) === i);

  const tier = mapExperienceToScienceTier(profile.experience, profile.climbingGrade);
  const mesoEffortId = difficultyScalePctToEffortId(profile.difficultyScalePct || 0);
  const periodizationCitations = resolveMethodsCited([
    'fractional_volume_landmarks',
    'rir_rpe_autoregulation',
    'multi_system_ewma_banister',
  ]);

  const weeks = waveSpec.map(spec => {
    const phaseMeta = MESOCYCLE_PHASES[spec.phase];
    let fingerDaysThisWeek = 0;
    let lastFingerDay = -10;
    let sessionCounter = 0;

    const days = DAY_LABELS.map((dayLabel, dayIndex) => {
      if (!activeDays.includes(dayIndex)) {
        return {
          dayIndex,
          dayLabel,
          isRest: true,
          title: 'Active Recovery',
          focus: 'Mobility, walking, or full rest',
          plannedStations: [],
          targetMuscles: { primary: [], secondary: [] },
          bodyRegions: [],
          averageDifficulty: 0,
          peakDifficulty: 0,
          completedSessionId: null,
        };
      }

      let chosenPlan = disciplinePool[sessionCounter % disciplinePool.length];
      let climbFocus = chosenPlan === 'climb' && (profile.climbFocus === 'fingers' || hasBoard) ? 'fingers' : 'full';

      // Enforce Beastmaker 2x/week ceiling and >= 48h spacing between finger sessions
      if (chosenPlan === 'climb' && climbFocus === 'fingers') {
        if (fingerDaysThisWeek >= 2 || (dayIndex - lastFingerDay) <= 1) {
          climbFocus = 'full';
          if (disciplinePool.some(p => p !== 'climb')) {
            chosenPlan = disciplinePool.find(p => p !== 'climb') ?? 'climb';
          }
        } else {
          fingerDaysThisWeek += 1;
          lastFingerDay = dayIndex;
        }
      }

      const planMeta = plans.find(p => p.id === chosenPlan) ?? plans[0];
      const isFingerDay = chosenPlan === 'climb' && climbFocus === 'fingers';
      const variantId = isFingerDay
        ? 'classic'
        : variantCycle[(sessionCounter + spec.week - 1) % variantCycle.length];
      const fingerWorkoutId = isFingerDay
        ? (spec.phase === 'deload' ? 'a' : fingerCycle[(fingerDaysThisWeek - 1 + spec.week - 1) % fingerCycle.length])
        : undefined;

      const baseMinutes = profile.sessionMinutes;
      const minutes = spec.phase === 'deload'
        ? clamp(Math.round((baseMinutes * 0.8) / 5) * 5, 15, 90)
        : (isFingerDay && hasBoard ? Math.max(30, baseMinutes) : baseMinutes);

      sessionCounter += 1;

      const title = isFingerDay
        ? `Climbing · Fingerboard ${(fingerWorkoutId || 'a').toUpperCase()}`
        : `${planMeta.category} · ${variantId.charAt(0).toUpperCase() + variantId.slice(1)}`;

      const baseSess = buildSession(
        chosenPlan,
        minutes,
        profile.equipment,
        profile.handstandStage,
        variantId,
        mesoEffortId,
        fingerWorkoutId || profile.fingerWorkout,
        profile.climbingGrade,
        profile.benchmarks.bodyweightKg,
        profile.inventory,
        chosenPlan === 'climb' ? climbFocus : 'full',
      );
      const mainExercises = Array.isArray(baseSess?.[1]?.exercises) ? baseSess[1].exercises : [];
      const stationMap = new Map();
      for (const ex of mainExercises) {
        if (!ex || typeof ex !== 'object') continue;
        const parsed = parseSetsAndTargetsFromDose(ex);
        const scaledSets = Math.max(1, Math.round((parsed.targetSets || 1) * spec.volumeFactor));
        const existing = stationMap.get(ex.id);
        if (existing) {
          existing.targetSets += 1;
        } else {
          stationMap.set(ex.id, {
            id: ex.id,
            name: ex.name,
            difficulty: ex.difficulty ?? null,
            bodyRegion: ex.bodyRegion ?? null,
            primaryMuscles: ex.primaryMuscles || [],
            secondaryMuscles: ex.secondaryMuscles || [],
            targetSets: ex.round != null ? 1 : scaledSets,
          });
        }
      }
      const plannedStations = [...stationMap.values()];
      const primarySet = new Set();
      const secondarySet = new Set();
      const regionSet = new Set();
      const diffs = [];
      for (const st of plannedStations) {
        if (Number.isFinite(st.difficulty)) diffs.push(st.difficulty);
        if (st.bodyRegion) regionSet.add(st.bodyRegion);
        for (const m of st.primaryMuscles) primarySet.add(m);
        for (const m of st.secondaryMuscles) secondarySet.add(m);
      }

      return {
        dayIndex,
        dayLabel,
        isRest: false,
        planId: chosenPlan,
        climbFocus: chosenPlan === 'climb' ? climbFocus : undefined,
        variantId,
        fingerWorkoutId,
        minutes,
        title,
        focus: spec.phase === 'deload' ? 'Deload & tissue recovery' : planMeta.focus,
        plannedStations,
        targetMuscles: {
          primary: [...primarySet],
          secondary: [...secondarySet].filter(m => !primarySet.has(m)),
        },
        bodyRegions: [...regionSet],
        averageDifficulty: diffs.length ? Number((diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(1)) : 0,
        peakDifficulty: diffs.length ? Math.max(...diffs) : 0,
        completedSessionId: null,
      };
    });

    const weekPlannedSessions = days
      .filter(d => !d.isRest)
      .map(d => ({ exercises: d.plannedStations || [] }));
    const weekVolumeStatus = computeMuscleVolumeAndRecovery([], weekPlannedSessions, tier, getExerciseMetadata, startDate);
    const weeklyFractionalSets = {};
    const volumeLandmarks = {};
    for (const mId of CANONICAL_MUSCLE_IDS) {
      const entry = weekVolumeStatus[mId];
      if (!entry) continue;
      weeklyFractionalSets[mId] = entry.plannedSets;
      volumeLandmarks[mId] = {
        plannedSets: entry.plannedSets,
        mev: entry.mev,
        mav: entry.mav,
        mrv: entry.mrv,
        band: entry.projectedBand,
      };
    }
    const activeDayDiffs = days.filter(d => !d.isRest && d.averageDifficulty > 0);
    const weekAvgDifficulty = activeDayDiffs.length
      ? Number((activeDayDiffs.reduce((s, d) => s + d.averageDifficulty, 0) / activeDayDiffs.length).toFixed(1))
      : 0;
    const weekPeakDifficulty = activeDayDiffs.length
      ? Math.max(...activeDayDiffs.map(d => d.peakDifficulty || 0))
      : 0;

    return {
      week: spec.week,
      phase: spec.phase,
      phaseName: phaseMeta.name,
      volumeFactor: spec.volumeFactor,
      intensityRpeTarget: spec.intensityRpeTarget,
      rirTarget: spec.rirTarget,
      focusNote: spec.focusNote,
      averageDifficulty: weekAvgDifficulty,
      peakDifficulty: weekPeakDifficulty,
      weeklyFractionalSets,
      volumeLandmarks,
      periodizationCitations,
      days,
    };
  });

  const goalMeta = TRAINING_GOALS.find(g => g.id === profile.goal) ?? TRAINING_GOALS[0];
  const primaryMeta = plans.find(p => p.id === profile.primaryPlan) ?? plans[0];

  return {
    id: `meso-${startDate}`,
    name: `${primaryMeta.category} · ${goalMeta.name} Wave`,
    goal: profile.goal,
    startDate,
    currentWeek: 1,
    periodizationCitations,
    weeks,
  };
}

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const MS_PER_DAY = 86_400_000;
const MS_PER_WEEK = 7 * MS_PER_DAY;

function toUtcMondayMs(input) {
  if (input == null || input === '') return NaN;
  let dayUtcMs = NaN;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const isoMatch = ISO_DATE_PREFIX_RE.exec(trimmed);
    if (isoMatch) {
      dayUtcMs = Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    } else if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const ms = Number(trimmed);
      if (Number.isFinite(ms)) {
        const d = new Date(ms);
        dayUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      }
    } else {
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) {
        const d = new Date(parsed);
        dayUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      }
    }
  } else if (typeof input === 'number' && Number.isFinite(input)) {
    const d = new Date(input);
    dayUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  } else if (input instanceof Date && Number.isFinite(input.getTime())) {
    dayUtcMs = Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate());
  }
  if (!Number.isFinite(dayUtcMs)) return NaN;
  const dow = (new Date(dayUtcMs).getUTCDay() + 6) % 7; // 0 = Mon .. 6 = Sun
  return dayUtcMs - dow * MS_PER_DAY;
}

/**
 * Derives the active mesocycle week (1..weekCount) from mesocycle.startDate
 * (epoch ms or ISO string) relative to `now`, using Monday-aligned calendar weeks.
 * Preserves early completion / manual overrides while advancing automatically each week.
 */
export function resolveMesocycleCurrentWeek(mesocycle, now = Date.now()) {
  const weekCount = Array.isArray(mesocycle?.weeks) && mesocycle.weeks.length > 0
    ? mesocycle.weeks.length
    : 5;
  const storedWeek = clamp(Math.round(finiteNum(mesocycle?.currentWeek, 1)), 1, weekCount);
  const nowMon = toUtcMondayMs(now);
  if (!Number.isFinite(nowMon)) return storedWeek;

  if (mesocycle?.manualWeekSetAt != null) {
    const manualMon = toUtcMondayMs(mesocycle.manualWeekSetAt);
    if (Number.isFinite(manualMon)) {
      const deltaWeeks = Math.max(0, Math.floor((nowMon - manualMon) / MS_PER_WEEK));
      return clamp(storedWeek + deltaWeeks, 1, weekCount);
    }
  }

  const startMon = toUtcMondayMs(mesocycle?.startDate);
  if (!Number.isFinite(startMon)) return storedWeek;

  const scheduledWeek = clamp(Math.floor((nowMon - startMon) / MS_PER_WEEK) + 1, 1, weekCount);
  return clamp(Math.max(storedWeek, scheduledWeek), 1, weekCount);
}

export function materializePlannedMicrocycle(
  stateInput,
  { weekNumber, difficultyScalePct, checkIn, crossAppContext, now = Date.now() } = {},
) {
  const state = migrateState({ adaptiveState: stateInput, now });
  const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const mesocycle = state.mesocycle || generateMesocycle(state.profile, state.sessions, refNow);
  const derivedCurrentWeek = resolveMesocycleCurrentWeek(mesocycle, refNow);
  const targetWeek = clamp(Math.round(finiteNum(weekNumber, derivedCurrentWeek)), 1, mesocycle.weeks.length || 5);
  const baseWeek = mesocycle.weeks[targetWeek - 1] || mesocycle.weeks[0];

  const hasOrchestratedPlan = Boolean(state.orchestratedPlan && typeof state.orchestratedPlan === 'object');
  let sourceDays = Array.isArray(baseWeek?.days) ? baseWeek.days : [];
  if (hasOrchestratedPlan) {
    const orchWeeks = Array.isArray(state.orchestratedPlan.weeks) ? state.orchestratedPlan.weeks : null;
    const orchWeek = orchWeeks
      ? (orchWeeks.find(w => w?.week === targetWeek) || orchWeeks[targetWeek - 1])
      : null;
    const orchDays = Array.isArray(orchWeek?.days)
      ? orchWeek.days
      : (Array.isArray(state.orchestratedPlan.days) ? state.orchestratedPlan.days : null);
    if (orchDays && orchDays.length > 0) {
      sourceDays = orchDays.map((od, idx) => {
        const fallback = sourceDays[idx] || {};
        return {
          ...fallback,
          ...od,
          dayIndex: Number.isInteger(od?.dayIndex) ? od.dayIndex : (Number.isInteger(fallback.dayIndex) ? fallback.dayIndex : idx),
          dayLabel: typeof od?.dayLabel === 'string' && od.dayLabel.trim() ? od.dayLabel : (fallback.dayLabel || DAY_LABELS[idx % 7]),
        };
      });
    }
  }
  let resolvedWeekMonMs = toUtcMondayMs(refNow);
  if (state.orchestratedSchedule && typeof state.orchestratedSchedule === 'object') {
    const startMon = toUtcMondayMs(mesocycle.startDate);
    const currentMonMs = toUtcMondayMs(refNow);
    const baseWeekMonMs = Number.isFinite(startMon)
      ? startMon + (targetWeek - 1) * MS_PER_WEEK
      : currentMonMs;
    let weekMonMs = baseWeekMonMs;
    if (
      targetWeek === derivedCurrentWeek &&
      Number.isFinite(currentMonMs) &&
      baseWeekMonMs < currentMonMs
    ) {
      const currentMonIso = new Date(currentMonMs).toISOString().slice(0, 10);
      const currentSunIso = new Date(currentMonMs + 6 * MS_PER_DAY).toISOString().slice(0, 10);
      const hasCurrentWeekOrch = Object.keys(state.orchestratedSchedule).some(
        (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= currentMonIso && d <= currentSunIso,
      );
      if (hasCurrentWeekOrch) {
        weekMonMs = currentMonMs;
      }
    }
    if (Number.isFinite(weekMonMs)) {
      resolvedWeekMonMs = weekMonMs;
      sourceDays = sourceDays.map((day, idx) => {
        const dayIdx = Number.isInteger(day?.dayIndex) ? day.dayIndex : idx;
        const dateIso = new Date(weekMonMs + dayIdx * MS_PER_DAY).toISOString().slice(0, 10);
        const sched = state.orchestratedSchedule[dateIso];
        if (!sched || typeof sched !== 'object') return { ...day, date: dateIso, dayIndex: dayIdx };
        if (sched.status === 'cancelled' || sched.isRest === true) {
          return { ...day, ...sched, date: dateIso, dayIndex: dayIdx, isRest: true };
        }
        return {
          ...day,
          ...sched,
          date: dateIso,
          dayIndex: dayIdx,
          isRest: false,
        };
      });
    }
  } else {
    const startMon = toUtcMondayMs(mesocycle.startDate);
    const weekMonMs = Number.isFinite(startMon)
      ? startMon + (targetWeek - 1) * MS_PER_WEEK
      : toUtcMondayMs(refNow);
    if (Number.isFinite(weekMonMs)) {
      resolvedWeekMonMs = weekMonMs;
      sourceDays = sourceDays.map((day, idx) => {
        const dayIdx = Number.isInteger(day?.dayIndex) ? day.dayIndex : idx;
        const dateIso = new Date(weekMonMs + dayIdx * MS_PER_DAY).toISOString().slice(0, 10);
        return { ...day, date: day.date || dateIso, dayIndex: dayIdx };
      });
    }
  }

  const effectiveScalePct = difficultyScalePct != null && Number.isFinite(Number(difficultyScalePct))
    ? clampDifficultyScalePct(difficultyScalePct)
    : clampDifficultyScalePct(state.profile.difficultyScalePct ?? 0);

  const plannedSessionsForWeek = [];
  const materializedDays = sourceDays.map(day => {
    if (!day || day.isRest) {
      return {
        ...day,
        isRest: true,
        plannedStations: [],
        targetMuscles: { primary: [], secondary: [] },
        bodyRegions: [],
        averageDifficulty: 0,
        peakDifficulty: 0,
        fractionalMuscleSets: {},
      };
    }

    const built = buildAdaptiveSession({
      profile: state.profile,
      mesocycle: { ...mesocycle, currentWeek: targetWeek },
      checkIn: checkIn || DEFAULT_CHECKIN,
      history: state.sessions,
      exerciseState: state.exerciseState,
      planId: day.planId || state.profile.primaryPlan,
      climbFocus: day.climbFocus,
      minutes: day.minutes || state.profile.sessionMinutes,
      variantId: day.variantId || 'classic',
      difficultyScalePct: effectiveScalePct,
      fingerWorkoutId: day.fingerWorkoutId || state.profile.fingerWorkout,
      now: refNow,
      crossAppContext,
    });

    const hasExplicitExIds = Array.isArray(day.exerciseIds) && day.exerciseIds.length > 0;
    let mainExercises;
    if (hasExplicitExIds) {
      const rxById = new Map();
      if (Array.isArray(day.exercisePrescriptions)) {
        for (const item of day.exercisePrescriptions) {
          if (item && typeof item.exerciseId === 'string' && !rxById.has(item.exerciseId)) {
            rxById.set(item.exerciseId, item);
          }
        }
      }
      mainExercises = [];
      for (const exId of day.exerciseIds) {
        if (!exId) continue;
        const catalogEx = getExerciseById(exId);
        if (!catalogEx) continue;
        const exMeta = getExerciseMetadata(exId) || {};
        const rxOverride = rxById.get(exId);
        const rx = getExercisePrescription(
          exId,
          180,
          'Beastmaker 1000',
          state.profile.climbingGrade,
          state.profile.benchmarks?.bodyweightKg || 70,
        );
        const sets = rxOverride?.sets ?? rx?.intervals?.sets ?? 3;
        const reps = rxOverride?.reps ?? rx?.targetReps ?? null;
        const holdSec = rxOverride?.holdSec ?? rx?.intervals?.workSec ?? null;
        const loadKg = rxOverride?.loadKg ?? rx?.recommendedLoadKg ?? null;
        const rirTarget = rxOverride?.rirTarget ?? day.targetRpe != null ? null : (rx?.targetRir ?? 2);
        const doseParts = [];
        if (sets != null && reps != null) doseParts.push(`${sets}×${reps}`);
        else if (sets != null && holdSec != null) doseParts.push(`${sets}×${holdSec}s`);
        else if (sets != null) doseParts.push(`${sets} sets`);
        if (loadKg != null) doseParts.push(`@ ${loadKg > 0 ? `+${loadKg}` : loadKg} kg`);
        mainExercises.push({
          ...catalogEx,
          ...exMeta,
          ...(rx || {}),
          targetSets: sets,
          targetReps: reps,
          targetHoldSec: holdSec,
          targetLoadKg: loadKg,
          targetRir: rxOverride?.rirTarget ?? rirTarget,
          targetRpe: day.targetRpe ?? rx?.targetRpe ?? null,
          dose: doseParts.join(' ') || rx?.dose || '',
          ...(rxOverride?.notes ? { coachNote: rxOverride.notes } : {}),
        });
      }
    } else {
      mainExercises = Array.isArray(built.blocks?.[1]?.exercises) ? built.blocks[1].exercises : [];
    }

    const stationMap = new Map();
    const regionSet = new Set();
    const primMusclesSet = new Set();
    const secMusclesSet = new Set();
    const diffs = [];
    for (const ex of mainExercises) {
      if (!ex || typeof ex !== 'object') continue;
      if (ex.bodyRegion) regionSet.add(ex.bodyRegion);
      if (Number.isFinite(Number(ex.difficulty))) diffs.push(Number(ex.difficulty));
      for (const m of ex.primaryMuscles || []) primMusclesSet.add(m);
      for (const m of ex.secondaryMuscles || []) secMusclesSet.add(m);
      const existing = stationMap.get(ex.id);
      if (existing) {
        existing.targetSets += 1;
      } else {
        stationMap.set(ex.id, {
          id: ex.id,
          name: ex.name,
          difficulty: ex.difficulty ?? null,
          bodyRegion: ex.bodyRegion ?? null,
          primaryMuscles: ex.primaryMuscles || [],
          secondaryMuscles: ex.secondaryMuscles || [],
          targetSets: ex.round != null ? 1 : (ex.targetSets || 1),
          targetReps: ex.targetReps ?? null,
          targetHoldSec: ex.targetHoldSec ?? null,
          targetLoadKg: ex.targetLoadKg ?? null,
          targetRir: ex.targetRir ?? null,
          targetRpe: ex.targetRpe ?? null,
          restSec: ex.restSec ?? null,
          dose: ex.dose,
        });
      }
    }

    const plannedStations = [...stationMap.values()];
    plannedSessionsForWeek.push({ exercises: mainExercises });

    const avgDiff = hasExplicitExIds && diffs.length
      ? Number((diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(1))
      : built.planIntelligence.averageDifficulty;
    const pkDiff = hasExplicitExIds && diffs.length
      ? Math.max(...diffs)
      : built.planIntelligence.peakDifficulty;

    return {
      ...day,
      isRest: false,
      plannedStations,
      targetMuscles: hasExplicitExIds
        ? {
            primary: [...primMusclesSet],
            secondary: [...secMusclesSet].filter((m) => !primMusclesSet.has(m)),
          }
        : {
            primary: built.planIntelligence.primaryMuscles,
            secondary: built.planIntelligence.secondaryMuscles,
          },
      bodyRegions: [...regionSet],
      averageDifficulty: avgDiff,
      peakDifficulty: pkDiff,
      fractionalMuscleSets: built.planIntelligence.fractionalMuscleSets,
      planIntelligence: built.planIntelligence,
    };
  });

  const tier = mapExperienceToScienceTier(state.profile.experience, state.profile.climbingGrade);
  const muscleVolumeStatus = computeMuscleVolumeAndRecovery(
    state.sessions,
    plannedSessionsForWeek,
    tier,
    getExerciseMetadata,
    refNow,
  );
  const weeklyFractionalSets = {};
  for (const mId of CANONICAL_MUSCLE_IDS) {
    weeklyFractionalSets[mId] = muscleVolumeStatus[mId]?.plannedSets ?? 0;
  }

  const activeDaysList = materializedDays.filter(d => !d.isRest);
  const averageDifficulty = activeDaysList.length
    ? Number((activeDaysList.reduce((s, d) => s + (d.averageDifficulty || 0), 0) / activeDaysList.length).toFixed(1))
    : 0;
  const peakDifficulty = activeDaysList.length
    ? Math.max(...activeDaysList.map(d => d.peakDifficulty || 0))
    : 0;

  const weekStartIso = Number.isFinite(resolvedWeekMonMs)
    ? new Date(resolvedWeekMonMs).toISOString().slice(0, 10)
    : null;
  const weekEndIso = Number.isFinite(resolvedWeekMonMs)
    ? new Date(resolvedWeekMonMs + 6 * MS_PER_DAY).toISOString().slice(0, 10)
    : null;

  return {
    weekNumber: targetWeek,
    weekStartIso,
    weekEndIso,
    phase: baseWeek?.phase || 'accumulation',
    phaseName: baseWeek?.phaseName || 'Accumulation',
    difficultyScalePct: effectiveScalePct,
    orchestratedBy: mesocycle.orchestratedBy || null,
    averageDifficulty,
    peakDifficulty,
    weeklyFractionalSets,
    muscleVolumeStatus,
    periodizationCitations: resolveMethodsCited([
      'fractional_volume_landmarks',
      'rir_rpe_autoregulation',
      'multi_system_ewma_banister',
    ]),
    days: materializedDays,
  };
}

export function migrateState({ setup, sessions, adaptiveState, now: nowInput } = {}) {
  const now = Number.isFinite(Number(nowInput)) ? Number(nowInput) : Date.now();
  const baseProfile = createDefaultProfile(adaptiveState?.profile ?? setup ?? {});

  // Merge legacy sessions and adaptive sessions without duplicating
  const rawSessions = [
    ...(Array.isArray(sessions) ? sessions : []),
    ...(Array.isArray(adaptiveState?.sessions) ? adaptiveState.sessions : []),
  ];
  const seenKeys = new Set();
  const mergedSessions = [];
  for (let i = 0; i < rawSessions.length; i++) {
    const normalized = normalizeSessionEntry(rawSessions[i], i);
    if (!normalized) continue;
    const dedupeKey = `${normalized.plan}:${normalized.date}:${normalized.seconds}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    mergedSessions.push(normalized);
  }
  mergedSessions.sort((a, b) => a.date - b.date);

  const hasValidMesocycle = Boolean(
    adaptiveState?.mesocycle &&
    typeof adaptiveState.mesocycle === 'object' &&
    !Array.isArray(adaptiveState.mesocycle) &&
    Array.isArray(adaptiveState.mesocycle.weeks) &&
    adaptiveState.mesocycle.weeks.length === 5 &&
    adaptiveState.mesocycle.weeks.every(
      w =>
        w &&
        typeof w === 'object' &&
        !Array.isArray(w) &&
        Number.isInteger(w.week) &&
        w.week >= 1 &&
        w.week <= 5 &&
        Number.isFinite(w.volumeFactor) &&
        own(MESOCYCLE_PHASES, w.phase) &&
        Array.isArray(w.days) &&
        w.days.length > 0 &&
        w.days.every(
          d =>
            d &&
            typeof d === 'object' &&
            !Array.isArray(d) &&
            typeof d.dayLabel === 'string' &&
            d.dayLabel.trim().length > 0 &&
            Number.isInteger(d.dayIndex) &&
            d.dayIndex >= 0 &&
            d.dayIndex <= 6 &&
            (d.isRest
              ? (d.minutes == null || finiteNum(d.minutes, null) !== null)
              : (VALID_PLAN_IDS.has(d.planId) && finiteNum(d.minutes, null) !== null)),
        ),
    )
  );
  const mesocycle = hasValidMesocycle
    ? {
        ...adaptiveState.mesocycle,
        name: typeof adaptiveState.mesocycle.name === 'string' && adaptiveState.mesocycle.name.trim()
          ? adaptiveState.mesocycle.name
          : 'Training Wave',
        currentWeek: resolveMesocycleCurrentWeek(adaptiveState.mesocycle, now),
        weeks: adaptiveState.mesocycle.weeks.map(w => {
          const phaseMeta = MESOCYCLE_PHASES[w.phase];
          return {
            ...w,
            phaseName: phaseMeta.name,
            volumeFactor: clamp(w.volumeFactor, 0.4, 1.5),
            intensityRpeTarget: finiteNum(w.intensityRpeTarget, phaseMeta.intensityRpeTarget),
            rirTarget: finiteNum(w.rirTarget, phaseMeta.rirTarget),
            focusNote: typeof w.focusNote === 'string' ? w.focusNote : phaseMeta.focusNote,
            days: w.days.map(d => {
              const safeLabel = /^[A-Za-z0-9 _-]{1,24}$/.test(d.dayLabel.trim())
                ? d.dayLabel.trim()
                : DAY_LABELS[d.dayIndex];
              if (d.isRest) {
                const restMins = finiteNum(d.minutes, null);
                return {
                  ...d,
                  dayLabel: safeLabel,
                  isRest: true,
                  ...(restMins !== null ? { minutes: clamp(Math.round(restMins), 15, 90) } : {}),
                };
              }
              const mins = clamp(Math.round(finiteNum(d.minutes, baseProfile.sessionMinutes)), 15, 90);
              return {
                ...d,
                dayLabel: safeLabel,
                isRest: false,
                variantId: VALID_VARIANT_IDS.has(d.variantId) ? d.variantId : 'classic',
                ...(d.planId === 'fingers'
                  ? { fingerWorkoutId: VALID_FINGER_IDS.has(d.fingerWorkoutId) ? d.fingerWorkoutId : 'a' }
                  : {}),
                minutes: mins,
              };
            }),
          };
        }),
      }
    : generateMesocycle(baseProfile, mergedSessions, now);

  const checkIns = Array.isArray(adaptiveState?.checkIns) ? adaptiveState.checkIns.slice(-60) : [];
  const prs = {};
  if (adaptiveState?.prs && typeof adaptiveState.prs === 'object' && !Array.isArray(adaptiveState.prs)) {
    for (const [k, v] of Object.entries(adaptiveState.prs)) {
      const validPrKey = !(k in Object.prototype) && (k.startsWith('benchmark:') || getExerciseProfile(k) || getExerciseById(k));
      if (!validPrKey || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const value = finiteNum(v.value, null);
      if (value === null) continue;
      const rawDate = finiteNum(v.date, null);
      const prDate = rawDate !== null && !Number.isNaN(new Date(rawDate).getTime()) ? rawDate : now;
      const exerciseName = typeof v.exerciseName === 'string' && v.exerciseName.trim()
        ? v.exerciseName.trim()
        : (getExerciseById(k)?.name || (k.startsWith('benchmark:') ? k.slice('benchmark:'.length) : k));
      const unitStr = typeof v.unit === 'string' && v.unit.trim() ? ` ${v.unit.trim()}` : '';
      const label = typeof v.label === 'string' && v.label.trim()
        ? v.label.trim()
        : `${value}${unitStr}`;
      prs[k] = {
        ...v,
        exerciseId: typeof v.exerciseId === 'string' && v.exerciseId.trim() ? v.exerciseId.trim() : k,
        exerciseName,
        label,
        value,
        date: prDate,
      };
    }
  }
  const exerciseState = {};
  if (adaptiveState?.exerciseState && typeof adaptiveState.exerciseState === 'object' && !Array.isArray(adaptiveState.exerciseState)) {
    for (const [k, v] of Object.entries(adaptiveState.exerciseState)) {
      if (!(k in Object.prototype) && (getExerciseProfile(k) || getExerciseById(k)) && v && typeof v === 'object' && !Array.isArray(v)) {
        exerciseState[k] = {
          ...v,
          exerciseId: typeof v.exerciseId === 'string' && v.exerciseId ? v.exerciseId : k,
          repAdjustment: finiteNum(v.repAdjustment, 0),
          holdAdjustmentSec: finiteNum(v.holdAdjustmentSec, 0),
          loadAdjustmentKg: finiteNum(v.loadAdjustmentKg, 0),
          lastLoadKg: finiteNum(v.lastLoadKg, null),
          completedCount: finiteNum(v.completedCount, 0),
          lastDate: finiteNum(v.lastDate, finiteNum(v.updatedAt, null)),
          updatedAt: finiteNum(v.updatedAt, finiteNum(v.lastDate, null)),
          lastAvgReps: finiteNum(v.lastAvgReps, null),
          lastMaxReps: finiteNum(v.lastMaxReps, null),
          lastAvgHoldSec: finiteNum(v.lastAvgHoldSec, null),
          lastMaxHoldSec: finiteNum(v.lastMaxHoldSec, null),
          lastAvgRpe: finiteNum(v.lastAvgRpe, null),
          lastTargetRpe: finiteNum(v.lastTargetRpe, null),
          estimatedMaxReps: finiteNum(v.estimatedMaxReps, null),
          estimatedMaxHoldSec: finiteNum(v.estimatedMaxHoldSec, null),
          hadPain: Boolean(v.hadPain),
          plansUsed: Array.isArray(v.plansUsed) ? v.plansUsed.filter((p) => typeof p === 'string') : [],
          lastSetLogs: Array.isArray(v.lastSetLogs) ? v.lastSetLogs.slice(0, 8) : [],
        };
      }
    }
  }

  const orchestratedPlan =
    adaptiveState?.orchestratedPlan && typeof adaptiveState.orchestratedPlan === 'object' && !Array.isArray(adaptiveState.orchestratedPlan)
      ? adaptiveState.orchestratedPlan
      : null;
  const orchestratedSchedule = sanitizeOrchestratedSchedule(adaptiveState?.orchestratedSchedule, baseProfile.sessionMinutes);
  const coachMemories = sanitizeCoachMemories(adaptiveState?.coachMemories);
  const deletedMemoryIds = sanitizeDeletedMemoryIds(adaptiveState?.deletedMemoryIds);
  const runningCalendar = sanitizeRunningCalendar(adaptiveState?.runningCalendar);
  return {
    version: SCHEMA_VERSION,
    profile: baseProfile,
    mesocycle,
    checkIns,
    sessions: mergedSessions,
    prs,
    exerciseState,
    orchestratedPlan,
    orchestratedSchedule,
    coachMemories,
    deletedMemoryIds,
    runningCalendar,
  };
}

function sanitizeRunningCalendar(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .filter((s) => s && typeof s === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')))
        .map((s) => ({
          id: s.id != null ? String(s.id) : `run-${s.date}`,
          externalId: s.externalId ? String(s.externalId) : null,
          date: String(s.date),
          title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : 'Planned Run',
          description: typeof s.description === 'string' ? s.description : '',
          durationMin: finiteNum(s.durationMin, null),
          distanceKm: finiteNum(s.distanceKm, null),
          modality: typeof s.modality === 'string' ? s.modality : 'easy',
          intensity: typeof s.intensity === 'string' ? s.intensity : 'moderate',
          source: typeof s.source === 'string' ? s.source : 'intervals',
        }))
    : [];
  return {
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    oldest: typeof raw.oldest === 'string' ? raw.oldest : '',
    newest: typeof raw.newest === 'string' ? raw.newest : '',
    source: typeof raw.source === 'string' ? raw.source : 'intervals',
    sessions,
  };
}

function sanitizeCoachMemories(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const m of raw) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
    const fact = typeof m.fact === 'string' ? m.fact.trim() : '';
    if (!fact) continue;
    const id = typeof m.id === 'string' && m.id.trim()
      ? m.id.trim()
      : `fw-mem-${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      source: typeof m.source === 'string' && m.source.trim() ? m.source.trim() : 'fieldwork',
      category: typeof m.category === 'string' && m.category.trim() ? m.category.trim() : 'general',
      fact,
      createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
      updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : new Date().toISOString(),
    });
  }
  return out.slice(-80);
}

function sanitizeDeletedMemoryIds(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))].slice(-200);
}

export function filterEffectiveMemories(localMem = [], deletedIdsOrShared = [], maybeDeletedIds = undefined) {
  const deletedList = Array.isArray(maybeDeletedIds)
    ? maybeDeletedIds
    : Array.isArray(deletedIdsOrShared)
      ? deletedIdsOrShared
      : [];
  const deleted = new Set(deletedList);
  const localFiltered = (Array.isArray(localMem) ? localMem : []).filter(
    (m) => m && m.id && m.fact && !deleted.has(m.id),
  );

  const byId = new Map();
  const seenFacts = new Set();
  for (const m of localFiltered) {
    const normFact = String(m.fact).trim().toLowerCase().replace(/\s+/g, ' ');
    if (!normFact || byId.has(m.id) || seenFacts.has(normFact)) continue;
    byId.set(m.id, m);
    seenFacts.add(normFact);
  }
  return [...byId.values()];
}

export function normalizeCoachScheduleBlocks(entry) {
  if (!entry || typeof entry !== 'object') return [];
  const normalizeEx = (ex) => {
    if (!ex || typeof ex !== 'object') return null;
    const exerciseId = typeof ex.exerciseId === 'string' && ex.exerciseId.trim()
      ? ex.exerciseId.trim()
      : (typeof ex.id === 'string' && ex.id.trim() ? ex.id.trim() : '');
    if (!exerciseId) return null;
    const out = { exerciseId };
    if (typeof ex.name === 'string' && ex.name.trim()) out.name = ex.name.trim();
    if (ex.reps != null && Number.isFinite(Number(ex.reps))) out.reps = Math.max(1, Math.round(Number(ex.reps)));
    if (ex.holdSec != null && Number.isFinite(Number(ex.holdSec))) out.holdSec = Math.max(1, Math.round(Number(ex.holdSec)));
    if (ex.loadKg !== undefined && ex.loadKg !== null && Number.isFinite(Number(ex.loadKg))) out.loadKg = Number(ex.loadKg);
    if (ex.rirTarget !== undefined && ex.rirTarget !== null && Number.isFinite(Number(ex.rirTarget))) out.rirTarget = Number(ex.rirTarget);
    if (ex.restSec != null && Number.isFinite(Number(ex.restSec))) out.restSec = clamp(Math.round(Number(ex.restSec)), 0, 600);
    if (typeof ex.perSide === 'boolean') out.perSide = ex.perSide;
    else if (typeof ex.bothSides === 'boolean') out.perSide = ex.bothSides;
    if (ex.alternating === true) out.alternating = true;
    if (typeof ex.notes === 'string' && ex.notes.trim()) out.notes = ex.notes.trim();
    return out;
  };

  if (Array.isArray(entry.blocks) && entry.blocks.length > 0) {
    const out = [];
    for (let i = 0; i < entry.blocks.length; i++) {
      const b = entry.blocks[i];
      if (!b || typeof b !== 'object') continue;
      const exercises = Array.isArray(b.exercises) ? b.exercises.map(normalizeEx).filter(Boolean) : [];
      if (exercises.length === 0) continue;
      const block = {
        id: typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `block-${out.length + 1}`,
        name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : `Block ${out.length + 1}`,
        rounds: clamp(Math.round(finiteNum(b.rounds, 1)), 1, 20),
        ...(b.restSecBetweenRounds != null && Number.isFinite(Number(b.restSecBetweenRounds))
          ? { restSecBetweenRounds: clamp(Math.round(Number(b.restSecBetweenRounds)), 0, 600) }
          : {}),
        exercises,
      };
      out.push(block);
    }
    if (out.length > 0) return out;
  }

  if (Array.isArray(entry.exercisePrescriptions) && entry.exercisePrescriptions.length > 0) {
    const out = [];
    for (const rx of entry.exercisePrescriptions) {
      const ex = normalizeEx(rx);
      if (!ex) continue;
      const rounds = clamp(Math.round(finiteNum(rx.blockRounds ?? rx.sets, 1)), 1, 20);
      const blockName = typeof rx.blockName === 'string' && rx.blockName.trim()
        ? rx.blockName.trim()
        : (ex.name || ex.exerciseId);
      const restSecBetweenRounds = rx.restSecBetweenRounds != null && Number.isFinite(Number(rx.restSecBetweenRounds))
        ? clamp(Math.round(Number(rx.restSecBetweenRounds)), 0, 600)
        : undefined;
      const prev = out[out.length - 1];
      if (
        prev &&
        typeof rx.blockName === 'string' &&
        rx.blockName.trim() &&
        prev.name === blockName &&
        prev.rounds === rounds &&
        prev.restSecBetweenRounds === restSecBetweenRounds
      ) {
        prev.exercises.push(ex);
      } else {
        out.push({
          id: `block-${out.length + 1}`,
          name: blockName,
          rounds,
          ...(restSecBetweenRounds !== undefined ? { restSecBetweenRounds } : {}),
          exercises: [ex],
        });
      }
    }
    return out;
  }

  return [];
}

function sanitizeScheduleEntry(dateKey, entry, fallbackMinutes = 30) {
  const rawPlan = entry.planId === 'fingers' ? 'climb' : entry.planId;
  const planId = VALID_PLAN_IDS.has(rawPlan) ? rawPlan : 'cali';
  const minutes = clamp(Math.round(finiteNum(entry.minutes, fallbackMinutes)), 15, 90);
  const variantId = VALID_VARIANT_IDS.has(entry.variantId) ? entry.variantId : 'classic';
  const effortId = VALID_EFFORT_IDS.has(entry.effortId) ? entry.effortId : undefined;
  const exercises = Array.isArray(entry.exercises)
    ? entry.exercises.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
    : undefined;
  const exerciseIds = Array.isArray(entry.exerciseIds)
    ? entry.exerciseIds.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
    : undefined;
  const exercisePrescriptions = Array.isArray(entry.exercisePrescriptions)
    ? entry.exercisePrescriptions
        .filter((rx) => rx && typeof rx === 'object' && typeof rx.exerciseId === 'string' && rx.exerciseId.trim())
        .map((rx) => ({
          exerciseId: rx.exerciseId.trim(),
          ...(typeof rx.name === 'string' && rx.name.trim() ? { name: rx.name.trim() } : {}),
          ...(Number.isFinite(Number(rx.sets)) ? { sets: Math.max(1, Math.round(Number(rx.sets))) } : {}),
          ...(Number.isFinite(Number(rx.blockRounds)) ? { blockRounds: clamp(Math.round(Number(rx.blockRounds)), 1, 20) } : {}),
          ...(rx.restSecBetweenRounds != null && Number.isFinite(Number(rx.restSecBetweenRounds))
            ? { restSecBetweenRounds: clamp(Math.round(Number(rx.restSecBetweenRounds)), 0, 600) }
            : {}),
          ...(Number.isFinite(Number(rx.reps)) ? { reps: Math.max(1, Math.round(Number(rx.reps))) } : {}),
          ...(Number.isFinite(Number(rx.holdSec)) ? { holdSec: Number(rx.holdSec) } : {}),
          ...(rx.restSec != null && Number.isFinite(Number(rx.restSec)) ? { restSec: clamp(Math.round(Number(rx.restSec)), 0, 600) } : {}),
          ...(rx.loadKg !== undefined && rx.loadKg !== null && Number.isFinite(Number(rx.loadKg))
            ? { loadKg: Number(rx.loadKg) }
            : {}),
          ...(rx.rirTarget !== undefined && rx.rirTarget !== null && Number.isFinite(Number(rx.rirTarget))
            ? { rirTarget: Number(rx.rirTarget) }
            : {}),
          ...(typeof rx.blockName === 'string' && rx.blockName.trim() ? { blockName: rx.blockName.trim() } : {}),
          ...(typeof rx.notes === 'string' && rx.notes.trim() ? { notes: rx.notes.trim() } : {}),
        }))
    : undefined;
  const description = typeof entry.description === 'string' && entry.description.trim()
    ? entry.description.trim()
    : undefined;
  const gearMode = entry.gearMode === 'bodyweight' || entry.gearMode === 'equipment' ? entry.gearMode : undefined;
  const equipmentIds = Array.isArray(entry.equipmentIds)
    ? entry.equipmentIds.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
    : undefined;
  const equipmentLabel = typeof entry.equipmentLabel === 'string' && entry.equipmentLabel.trim()
    ? entry.equipmentLabel.trim()
    : undefined;
  const equipmentRationale = typeof entry.equipmentRationale === 'string' && entry.equipmentRationale.trim()
    ? entry.equipmentRationale.trim()
    : undefined;
  const trackId = typeof entry.trackId === 'string' && entry.trackId.trim() ? entry.trackId.trim() : undefined;
  const normalizedBlocks = Array.isArray(entry.blocks) && entry.blocks.length > 0
    ? normalizeCoachScheduleBlocks({ blocks: entry.blocks })
    : undefined;
  const blocks = normalizedBlocks && normalizedBlocks.length > 0 ? normalizedBlocks : undefined;
  const subSessionsRaw = Array.isArray(entry.sessions)
    ? entry.sessions
    : Array.isArray(entry.scheduleSessions)
      ? entry.scheduleSessions
      : null;
  const subSessions = subSessionsRaw && subSessionsRaw.length > 1
    ? subSessionsRaw
        .filter((sub) => sub && typeof sub === 'object' && !Array.isArray(sub))
        .map((sub) => {
          const cleanSub = { ...sub };
          delete cleanSub.sessions;
          delete cleanSub.scheduleSessions;
          return sanitizeScheduleEntry(dateKey, cleanSub, fallbackMinutes);
        })
    : undefined;
  return {
    ...entry,
    date: dateKey,
    planId,
    climbFocus: planId === 'climb' ? (entry.climbFocus === 'fingers' ? 'fingers' : 'full') : undefined,
    variantId,
    ...(effortId ? { effortId } : {}),
    minutes,
    title: typeof entry.title === 'string' && entry.title.trim()
      ? entry.title.trim()
      : (entry.isRest ? 'Rest Day' : `${planId.toUpperCase()} Session`),
    focus: typeof entry.focus === 'string' ? entry.focus : '',
    ...(description ? { description } : {}),
    rationale: typeof entry.rationale === 'string' ? entry.rationale : '',
    priorityTier: typeof entry.priorityTier === 'string' ? entry.priorityTier : 'secondary_build',
    ...(typeof entry.orchestratedBy === 'string' && entry.orchestratedBy.trim() ? { orchestratedBy: entry.orchestratedBy.trim() } : {}),
    ...(typeof entry.origin === 'string' && entry.origin.trim() ? { origin: entry.origin.trim() } : {}),
    ...(typeof entry.ownership === 'string' && entry.ownership.trim() ? { ownership: entry.ownership.trim() } : {}),
    ...(Number.isFinite(Number(entry.targetRpe)) ? { targetRpe: Number(entry.targetRpe) } : {}),
    ...(typeof entry.status === 'string' && entry.status.trim() ? { status: entry.status.trim() } : {}),
    ...(entry.isRest !== undefined ? { isRest: Boolean(entry.isRest) } : {}),
    suppressFingerboard: Boolean(entry.suppressFingerboard),
    capLowerEccentric: Boolean(entry.capLowerEccentric),
    ...(trackId ? { trackId } : {}),
    ...(gearMode ? { gearMode } : {}),
    ...(equipmentIds ? { equipmentIds } : {}),
    ...(equipmentLabel ? { equipmentLabel } : {}),
    ...(equipmentRationale ? { equipmentRationale } : {}),
    ...(exercises ? { exercises } : {}),
    ...(exerciseIds ? { exerciseIds } : {}),
    ...(exercisePrescriptions && exercisePrescriptions.length > 0 ? { exercisePrescriptions } : {}),
    ...(blocks ? { blocks } : {}),
    ...(subSessions ? { sessions: subSessions, scheduleSessions: subSessions } : {}),
  };
}

function sanitizeOrchestratedSchedule(raw, fallbackMinutes = 30) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [dateKey, entry] of Object.entries(raw)) {
    if ((dateKey in Object.prototype) || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    out[dateKey] = sanitizeScheduleEntry(dateKey, entry, fallbackMinutes);
  }
  return out;
}

export function getOrchestratedSessionForDate(stateInput, dateKey = new Date().toISOString().slice(0, 10)) {
  const sched = stateInput?.orchestratedSchedule;
  if (!sched || typeof sched !== 'object' || !dateKey || (dateKey in Object.prototype)) return null;
  const entry = sched[dateKey];
  return entry && typeof entry === 'object' ? entry : null;
}

export function exportBackup(state) {
  const normalized = migrateState({ adaptiveState: state });
  return JSON.stringify(
    {
      app: 'fieldwork',
      exportedAt: Date.now(),
      version: SCHEMA_VERSION,
      data: normalized,
    },
    null,
    2,
  );
}

export function importBackup(jsonString) {
  try {
    const parsed = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Backup file is not a valid JSON object.' };
    }
    const candidate = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!candidate.profile && !Array.isArray(candidate.sessions)) {
      return { ok: false, error: 'Backup is missing athlete profile or session history.' };
    }
    const state = migrateState({ adaptiveState: candidate });
    return { ok: true, state };
  } catch (err) {
    return { ok: false, error: `Could not parse backup: ${err.message}` };
  }
}

export function computeReadiness(checkInInput = {}, profileInput = {}, recentSessions = [], now = Date.now(), crossAppContext = null) {
  const checkIn = { ...DEFAULT_CHECKIN, ...(checkInInput || {}) };
  const profile = createDefaultProfile(profileInput);

  const sleep = clamp(Number(checkIn.sleep) || 3, 1, 5);
  const energy = clamp(Number(checkIn.energy) || 3, 1, 5);
  const motivation = clamp(Number(checkIn.motivation) || 3, 1, 5);
  const sorenessMap = checkIn.soreness && typeof checkIn.soreness === 'object' ? checkIn.soreness : {};

  // Weighted base score (0..100)
  const sleepPct = ((sleep - 1) / 4) * 100;
  const energyPct = ((energy - 1) / 4) * 100;
  const motivationPct = ((motivation - 1) / 4) * 100;

  const flaggedZones = [];
  let sorenessPenalty = 0;
  for (const zone of BODY_ZONES) {
    const level = clamp(Number(sorenessMap[zone.id]) || 0, 0, 3);
    const isConstraint = profile.constraints.includes(zone.id);
    if (level > 0) {
      flaggedZones.push({ zoneId: zone.id, name: zone.name, level, source: 'checkin' });
      sorenessPenalty += level === 1 ? 3 : level === 2 ? 9 : 18;
    } else if (isConstraint) {
      flaggedZones.push({ zoneId: zone.id, name: zone.name, level: 2, source: 'constraint' });
    }
  }
  sorenessPenalty = Math.min(35, sorenessPenalty);

  // Inspect recent sessions for cumulative fatigue & Beastmaker 2x/week guardrail
  const sessions = Array.isArray(recentSessions) ? recentSessions : [];
  const last5Days = sessions.filter(s => s && (now - s.date) >= 0 && (now - s.date) <= 5 * DAY_MS);
  const last7Days = sessions.filter(s => s && (now - s.date) >= 0 && (now - s.date) <= 7 * DAY_MS);

  const highFatigueSessions = last5Days.filter(s => (s.sessionRpe ?? 0) >= 8.5 || (s.fatigue ?? 0) >= 4);
  const fatigueTriggered = highFatigueSessions.length >= 2;
  const fatiguePenalty = fatigueTriggered ? 10 : 0;

  const fingerSessions7d = last7Days.filter(isFingerSession);
  const recentFingerWithin36h = last7Days.some(s => isFingerSession(s) && (now - s.date) <= 36 * 60 * 60 * 1000);
  let fingerBlocked = fingerSessions7d.length >= 2 || recentFingerWithin36h;
  let fingerReason = fingerSessions7d.length >= 2
    ? `Already logged ${fingerSessions7d.length} finger sessions in the last 7 days (2/week tendon cap).`
    : recentFingerWithin36h
      ? 'A finger session was logged within the last 36 hours. Give flexor tendons 48h to adapt.'
      : null;

  const rawScore = (sleepPct * 0.35) + (energyPct * 0.35) + (motivationPct * 0.15) + (100 * 0.15) - sorenessPenalty - fatiguePenalty;

  // Cross-app running & climbing load & peer coach note awareness (BiegaTak + CruxLab -> Fieldwork)
  const crossAppWarnings = [];
  let crossAppPenalty = 0;
  let crossAppLowerBodyFatigue = false;
  let crossAppFingerFatigue = false;
  let crossAppUpperBodyFatigue = false;
  if (crossAppContext && typeof crossAppContext === 'object') {
    const peerLoad = Array.isArray(crossAppContext.peerLoad)
      ? crossAppContext.peerLoad
      : Array.isArray(crossAppContext.recentLoad)
        ? crossAppContext.recentLoad.filter(e => (e.source_app ?? e.sourceApp) !== 'fieldwork')
        : [];
    const cutoff48h = now - 48 * 3600 * 1000;
    const hardRuns48h = peerLoad.filter(ev => {
      if ((ev.source_app ?? ev.sourceApp) === 'cruxlab') return false;
      const ts = Date.parse(ev.occurred_at ?? ev.occurredAt ?? '');
      if (!Number.isFinite(ts) || ts < cutoff48h || ts > now + 6 * 3600 * 1000) return false;
      const lower = Number(ev.lower_body_load ?? ev.lowerBodyLoad ?? 0);
      const dist = Number(ev.distance_km ?? ev.distanceKm ?? 0);
      const elev = Number(ev.elevation_gain_m ?? ev.elevationGainM ?? 0);
      const rpe = Number(ev.rpe ?? 0);
      return lower >= 65 || dist >= 16 || elev >= 400 || rpe >= 8;
    });
    if (hardRuns48h.length > 0) {
      crossAppLowerBodyFatigue = true;
      crossAppPenalty += 8;
      const latest = hardRuns48h[0];
      const dist = latest.distance_km ?? latest.distanceKm;
      crossAppWarnings.push(
        `BiegaTak logged a demanding run within 48h (${dist ? `${dist} km` : `${latest.duration_min ?? latest.durationMin}m`}). Lower-body volume should be moderated.`,
      );
    }

    const heavyClimbs48h = peerLoad.filter(ev => {
      if ((ev.source_app ?? ev.sourceApp) !== 'cruxlab') return false;
      const ts = Date.parse(ev.occurred_at ?? ev.occurredAt ?? '');
      if (!Number.isFinite(ts) || ts < cutoff48h || ts > now + 6 * 3600 * 1000) return false;
      const finger = Number(ev.finger_load ?? ev.fingerLoad ?? 0);
      const upper = Number(ev.upper_body_load ?? ev.upperBodyLoad ?? 0);
      const rpe = Number(ev.rpe ?? 0);
      return finger >= 55 || upper >= 65 || rpe >= 8;
    });
    if (heavyClimbs48h.length > 0) {
      const maxFinger = Math.max(...heavyClimbs48h.map(e => Number(e.finger_load ?? e.fingerLoad ?? 0)));
      const maxUpper = Math.max(...heavyClimbs48h.map(e => Number(e.upper_body_load ?? e.upperBodyLoad ?? 0)));
      if (maxFinger >= 55) crossAppFingerFatigue = true;
      if (maxUpper >= 65) crossAppUpperBodyFatigue = true;
      crossAppPenalty += 6;
      crossAppWarnings.push(
        `CruxLab logged demanding climbing within 48h (finger ${maxFinger}/100, upper ${maxUpper}/100). Protect finger tendons and moderate upper-body pulling.`,
      );
    }

    const activeNotes = Array.isArray(crossAppContext.activePeerNotes) ? crossAppContext.activePeerNotes : [];
    for (const note of activeNotes) {
      if (note.priority === 'high' && (note.category === 'fatigue_warning' || note.category === 'injury_caution')) {
        if ((note.from_app ?? '') === 'cruxlab') {
          crossAppFingerFatigue = true;
          crossAppUpperBodyFatigue = true;
        } else {
          crossAppLowerBodyFatigue = true;
        }
        crossAppPenalty = Math.max(crossAppPenalty, 10);
        crossAppWarnings.push(String(note.message || 'Peer coach flagged elevated fatigue.'));
      }
    }
  }

  if (crossAppFingerFatigue) {
    fingerBlocked = true;
    fingerReason = fingerReason || 'CruxLab logged heavy climbing or finger strain within 48h — deferring heavy Beastmaker hangs.';
  }

  const score = clamp(Math.round(rawScore - crossAppPenalty), 0, 100);

  let band = 'ready';
  let label = 'Ready to train';
  let summary = 'Normal recovery markers. Follow prescribed sets and targets.';
  let modifiers = { volumeScale: 1.0, intensityDelta: 0, restScale: 1.0, rirOffset: 0 };

  if (score >= 82 && !fatigueTriggered && !flaggedZones.some(z => z.level >= 3)) {
    band = 'primed';
    label = 'Primed to push';
    summary = 'High sleep and energy. Room to add reps or step up progression if warm-up feels snappy.';
    modifiers = { volumeScale: 1.0, intensityDelta: profile.experience === 'beginner' ? 0 : 1, restScale: 0.95, rirOffset: -1 };
  } else if (score >= 60) {
    band = 'ready';
    label = 'Ready to train';
    summary = 'Solid baseline readiness. Stay on plan and keep form clean.';
    modifiers = { volumeScale: 1.0, intensityDelta: 0, restScale: 1.0, rirOffset: 0 };
  } else if (score >= 40) {
    band = 'caution';
    label = 'Manage fatigue';
    summary = 'Moderate fatigue or soreness detected. Trimming volume ~20% and extending rest to protect quality.';
    modifiers = { volumeScale: 0.8, intensityDelta: -1, restScale: 1.15, rirOffset: 1 };
  } else {
    band = 'recover';
    label = 'Recovery priority';
    summary = 'Low readiness or sharp soreness. Reducing volume ~35%, lowering intensity, and swapping aggravating drills.';
    modifiers = { volumeScale: 0.65, intensityDelta: -1, restScale: 1.25, rirOffset: 2 };
  }

  const crossAppRuns = extractCrossAppRuns(crossAppContext);
  const multiSystemLoad = computeMultiSystemLoadModel(sessions, now, crossAppRuns);
  const capacityEstimates = estimateAthleteCapacityState(sessions, profile, now);
  const tier = mapExperienceToScienceTier(profile.experience, profile.climbingGrade);
  const muscleVolumeStatus = computeMuscleVolumeAndRecovery(sessions, [], tier, getExerciseMetadata, now);

  return {
    score,
    band,
    label,
    summary,
    modifiers,
    flaggedZones,
    fatigueAlert: {
      triggered: fatigueTriggered,
      reason: fatigueTriggered
        ? `${highFatigueSessions.length} high-strain sessions in the last 5 days. Volume nudged down to prevent overreaching.`
        : null,
    },
    fingerGuardrail: {
      sessionsLast7Days: fingerSessions7d.length,
      blocked: fingerBlocked,
      reason: fingerReason,
    },
    crossApp: {
      lowerBodyFatigue: crossAppLowerBodyFatigue,
      fingerFatigue: crossAppFingerFatigue,
      upperBodyFatigue: crossAppUpperBodyFatigue,
      warnings: crossAppWarnings,
    },
    multiSystemLoad,
    capacityEstimates,
    muscleVolumeStatus,
  };
}

const GUARDRAIL_SAFE_POOL = [
  'band-row',
  'prone-w-pull',
  'prone-t-raise',
  'tuck-hollow-hold',
  'dead-bug',
  'single-leg-bridge',
  'bird-dog',
  'calf-raise',
  'bent-knee-calf-raise',
  'side-lying-hip-abduction',
  'good-morning',
  'forearm-release',
];

function chooseGuardrailSafeId(equipmentIds, flaggedZones = [], usedIds = null) {
  const severeZoneIds = new Set(flaggedZones.filter(z => z.level >= 2).map(z => z.zoneId));
  const picks = [];
  for (const candId of GUARDRAIL_SAFE_POOL) {
    if (HEAVY_FINGER_IDS.has(candId) || HANG_DRILL_IDS.has(candId)) continue;
    const candProf = getExerciseProfile(candId);
    if (!candProf || candProf.stressZones.includes('fingers')) continue;
    if (!hasEquipmentFor(candId, equipmentIds)) continue;
    if (!getExerciseById(candId)) continue;
    picks.push({ candId, candProf });
  }
  const pass1 = picks.find(({ candId, candProf }) =>
    !(usedIds && usedIds.has(candId)) && !candProf.stressZones.some(z => severeZoneIds.has(z)),
  );
  if (pass1) return pass1.candId;
  const pass2 = picks.find(({ candId }) => !(usedIds && usedIds.has(candId)));
  if (pass2) return pass2.candId;
  return picks[0]?.candId ?? 'prone-w-pull';
}

function chooseSafeSwap(exerciseId, flaggedZones, equipmentIds, usedIds = null, heavyFingerBlocked = false) {
  const prof = getExerciseProfile(exerciseId);
  if (!prof || !flaggedZones.length) return null;

  // Sort flagged zones by severity desc
  const severeZones = flaggedZones
    .filter(z => z.level >= 2 && prof.stressZones.includes(z.zoneId))
    .sort((a, b) => b.level - a.level);

  if (!severeZones.length) return null;
  const trigger = severeZones[0];
  const allSevereIds = new Set(flaggedZones.filter(z => z.level >= 2).map(z => z.zoneId));

  const preferredSwap = own(prof.jointFriendlySwaps, trigger.zoneId);
  const patternFallbacks = prof.pattern === 'conditioning'
    ? ['shadow-boxing', 'standing-cross-crunch', 'high-knee-sprint', 'skater-step', 'step-jack', 'jump-squat', 'single-leg-bridge', 'tuck-hollow-hold', 'dead-bug', 'calf-raise', 'forearm-release']
    : prof.pattern === 'squat' || prof.pattern === 'hinge' || prof.pattern === 'calf_ankle'
      ? ['single-leg-bridge', 'side-lying-hip-abduction', 'good-morning', 'calf-raise', 'bent-knee-calf-raise', 'tuck-hollow-hold', 'dead-bug', 'standing-cross-crunch', 'forearm-plank', 'prone-w-pull', 'forearm-release']
      : ['band-row', 'prone-w-pull', 'prone-t-raise', 'tuck-hollow-hold', 'dead-bug', 'single-leg-bridge', 'bird-dog', 'calf-raise', 'bent-knee-calf-raise', 'good-morning', 'side-lying-hip-abduction', 'forearm-plank', 'forearm-release'];

  const candidates = [...new Set([
    preferredSwap,
    ...(prof.regressions || []),
    ...patternFallbacks,
  ].filter(Boolean))];

  const valid = [];
  for (const candId of candidates) {
    if (candId === exerciseId) continue;
    if (heavyFingerBlocked && (HEAVY_FINGER_IDS.has(candId) || HANG_DRILL_IDS.has(candId))) continue;
    const candProf = getExerciseProfile(candId);
    if (!candProf) continue;
    if (!hasEquipmentFor(candId, equipmentIds)) continue;
    // Ensure candidate does not stress the triggering severely flagged zone
    if (candProf.stressZones.includes(trigger.zoneId)) continue;
    const catalogEntry = getExerciseById(candId);
    if (!catalogEntry) continue;
    valid.push({ candId, candProf, catalogEntry });
  }

  const chosen = valid.find(({ candId, candProf }) =>
    !(usedIds && usedIds.has(candId)) && !candProf.stressZones.some(z => allSevereIds.has(z)),
  ) ?? valid.find(({ candId }) => !(usedIds && usedIds.has(candId)))
    ?? valid.find(({ candProf }) => !candProf.stressZones.some(z => allSevereIds.has(z)))
    ?? valid[0];

  if (!chosen) return null;
  const zoneLabel = trigger.name || trigger.zoneId;
  const reason = trigger.source === 'constraint'
    ? `Swapped to protect your ${zoneLabel.toLowerCase()} constraint.`
    : trigger.level >= 3
      ? `Swapped due to ${zoneLabel.toLowerCase()} pain (level 3).`
      : `Swapped to offload sore ${zoneLabel.toLowerCase()}.`;
  return { id: chosen.candId, entry: chosen.catalogEntry, reason, triggerZone: trigger.zoneId };
}

function getPreviousBest(exerciseId, history = []) {
  let best = null;
  for (const session of Array.isArray(history) ? history : []) {
    if (!session || typeof session !== 'object' || !Array.isArray(session.exercises)) continue;
    for (const ex of session.exercises) {
      if (!ex || typeof ex !== 'object' || ex.id !== exerciseId || !Array.isArray(ex.sets)) continue;
      for (const s of ex.sets) {
        if (!s || typeof s !== 'object') continue;
        const reps = finiteNum(s.reps, 0);
        const holdSec = finiteNum(s.holdSec, 0);
        const loadKg = finiteNum(s.loadKg, null);
        const score = (loadKg != null ? loadKg * 10 : 0) + reps * 3 + holdSec;
        if (!best || score > best._score) {
          best = {
            reps: reps || null,
            holdSec: holdSec || null,
            loadKg,
            rpe: finiteNum(s.rpe, null),
            date: session.date,
            _score: score,
          };
        }
      }
    }
  }
  if (!best) return null;
  const { _score, ...clean } = best;
  return clean;
}

export function buildAlternatives(exerciseId, equipmentIds, fingerBlocked = false) {
  const prof = getExerciseProfile(exerciseId);
  if (!prof) return { regressions: [], progressions: [], swaps: [] };

  const toItem = id => {
    if (fingerBlocked && HEAVY_FINGER_IDS.has(id)) return null;
    const item = getExerciseById(id);
    return item && hasEquipmentFor(id, equipmentIds) ? { id: item.id, name: item.name } : null;
  };

  const regressions = (prof.regressions || []).map(toItem).filter(Boolean);
  const progressions = (prof.progressions || []).map(toItem).filter(Boolean);

  const swapIds = new Set(Object.values(prof.jointFriendlySwaps || {}));
  const swaps = [...swapIds]
    .filter(id => id !== exerciseId && !regressions.some(r => r.id === id) && !progressions.some(p => p.id === id))
    .map(id => {
      const item = toItem(id);
      return item ? { ...item, reason: 'Joint-friendly alternative' } : null;
    })
    .filter(Boolean);

  return { regressions, progressions, swaps };
}

export function applySwappedExerciseMeta(
  current,
  meta,
  boardName,
  gradeId,
  bw,
  { effortId = 'standard', inventory = DEFAULT_EQUIPMENT_INVENTORY, activeEquipment = [], allowVest = false } = {},
) {
  const wasVestLoaded = Boolean(current.vestLoaded);
  const isHang = HANG_DRILL_IDS.has(meta.id);
  const prof = getExerciseProfile(meta.id);
  const isGripTarget = HEAVY_FINGER_IDS.has(meta.id) || prof?.pattern === 'grip';
  const wasCircuitStep = current.round != null || current.superset != null;
  const keepCircuitClock = wasCircuitStep && !isGripTarget && current.intervals && ['circuit', 'emom', 'amrap', 'tabata'].includes(current.intervals.mode);

  const rx = getExercisePrescription(
    meta.id,
    current.seconds || 180,
    boardName || 'Beastmaker 1000',
    gradeId || '7a',
    bw || 70,
  );
  const bothSides = Boolean(meta.bothSides ?? rx?.bothSides);

  const exMeta = getExerciseMetadata(meta.id);
  const next = {
    ...current,
    ...(exMeta || {}),
    id: meta.id,
    name: meta.name,
    cue: meta.cue,
    gear: isHang && boardName ? boardName : meta.gear,
    bothSides,
    ...(exMeta ? { metadata: exMeta } : {}),
    ...(rx?.dose ? { dose: rx.dose } : {}),
  };

  if (meta.boxHeightCm != null) next.boxHeightCm = meta.boxHeightCm;
  else delete next.boxHeightCm;

  // Always clear stale load/vest properties from the previous exercise before applying the new target's metadata.
  delete next.vestLoaded;
  delete next.loadEquipment;
  delete next.recommendedLoadKg;
  delete next.availableLoadsKg;
  delete next.loadDisplay;
  delete next.loadPair;
  delete next.loadSinglePlate;
  delete next.targetLoadKg;
  delete next.loadRecipe;

  if (isGripTarget && wasCircuitStep) {
    delete next.superset;
    delete next.round;
    delete next.rounds;
  }

  if (keepCircuitClock) {
    next.intervals = {
      ...current.intervals,
      perSide: bothSides,
    };
  } else if (rx?.intervals) {
    next.intervals = { ...rx.intervals, perSide: bothSides };
  } else {
    delete next.intervals;
  }

  if (isHang) {
    const holdMeta = getFingerHoldMeta(meta.id, boardName || 'Beastmaker 1000', gradeId, bw);
    if (holdMeta) Object.assign(next, holdMeta);
    const gearSet = activeEquipment instanceof Set
      ? activeEquipment
      : new Set(Array.isArray(activeEquipment) ? activeEquipment : []);
    if (next.recommendedLoadKg > 0 && (gearSet.has('vest') || gearSet.has('plates'))) {
      const loadRecipe = formatPlateRecipe(next.recommendedLoadKg, normalizeInventory(inventory), gearSet);
      if (loadRecipe) next.loadRecipe = loadRecipe;
    }
  } else {
    delete next.boardHoldKey;
    delete next.gripType;
    delete next.holdName;
    delete next.edgeMm;
    delete next.intensityPct;
    delete next.recommendedLoadPctBw;
    delete next.gradeRange;

    const weightedSpec = own(WEIGHTED_EXERCISE_SPECS, meta.id);
    if (weightedSpec) {
      const inv = normalizeInventory(inventory);
      const loadOpts = { singlePlate: Boolean(weightedSpec.singlePlate), pair: Boolean(weightedSpec.pair) };
      const desired = weightedSpec.effortKg[effortId] ?? weightedSpec.effortKg.standard;
      const availableLoadsKg = getAvailableLoads(weightedSpec.loadEquipment, inv, loadOpts);
      const loadKg = snapLoadToInventory(desired, weightedSpec.loadEquipment, inv, loadOpts);
      return decorateExerciseWithLoad(next, weightedSpec.loadEquipment, loadKg, availableLoadsKg, loadOpts, false);
    }

    if (
      allowVest &&
      wasVestLoaded &&
      Array.isArray(activeEquipment) &&
      activeEquipment.includes('vest') &&
      (VEST_UPPER_IDS.has(meta.id) || VEST_LOWER_IDS.has(meta.id))
    ) {
      const inv = normalizeInventory(inventory);
      const desired = VEST_LOWER_IDS.has(meta.id)
        ? (VEST_EFFORT_LOWER[effortId] ?? 8)
        : (VEST_EFFORT_UPPER[effortId] ?? 7);
      const availableLoadsKg = getAvailableLoads('vest', inv);
      const loadKg = snapLoadToInventory(desired, 'vest', inv);
      return decorateExerciseWithLoad(next, 'vest', loadKg, availableLoadsKg, {}, true);
    }
  }
  return next;
}

function computeSessionDemand(mainBlock, effortId = 'standard') {
  const exercises = Array.isArray(mainBlock?.exercises) ? mainBlock.exercises : [];
  const totalSec = Math.max(1, Number(mainBlock?.seconds) || exercises.reduce((n, e) => n + (e.seconds || 0), 0) || 1);
  let workSec = 0;
  let restSec = 0;
  let weightedWork = 0;
  let conditioningExercises = 0;

  for (const ex of exercises) {
    const prof = getExerciseProfile(ex.id);
    const mw = prof?.metabolicWeight ?? (prof?.pattern === 'conditioning' ? 1.8 : 1.0);
    if (prof?.pattern === 'conditioning') conditioningExercises += 1;
    const iv = ex.intervals;
    let exWork = 0;
    let exRest = 0;
    if (iv && typeof iv === 'object') {
      const sets = Math.max(1, Number(iv.sets) || 1);
      const reps = Math.max(1, Number(iv.reps) || 1);
      const w = Math.max(1, Number(iv.workSec) || 10);
      const r = Math.max(0, Number(iv.restSec) || 0);
      const sr = Math.max(0, Number(iv.setRestSec) || r);
      exWork = sets * reps * w;
      exRest = sets * Math.max(0, reps - 1) * r + sets * sr;
    } else {
      const sets = Math.max(1, Number(ex.targetSets) || 1);
      const perSetWork = Number(ex.targetHoldSec) || ((Number(ex.targetReps) || 8) * 3);
      exWork = sets * perSetWork;
      exRest = sets * (Number(ex.restSec) || 45);
    }
    if (ex.seconds && exWork + exRest > ex.seconds * 1.5) {
      const ratio = ex.seconds / Math.max(1, exWork + exRest);
      exWork = Math.round(exWork * ratio);
      exRest = Math.max(0, ex.seconds - exWork);
    }
    workSec += exWork;
    restSec += exRest;
    weightedWork += exWork * mw;
  }

  workSec = Math.min(totalSec, Math.round(workSec));
  restSec = Math.max(1, Math.round(restSec));
  const workToRestRatio = Number((workSec / restSec).toFixed(2));
  const densityPct = clamp(Math.round((workSec / totalSec) * 100), 0, 100);
  const effortMult = effortId === 'easy' ? 0.78 : effortId === 'standard' ? 1.0 : effortId === 'hard' ? 1.15 : 1.25;
  const fmt = mainBlock?.format;
  const formatBonus = fmt === 'amrap' ? 16 : fmt === 'emom' ? 13 : fmt === 'circuit' ? 11 : fmt === 'superset' ? 4 : 0;
  const avgMetabolic = workSec > 0 ? weightedWork / workSec : 0.8;
  const sweatScore = clamp(Math.round(avgMetabolic * 28 * effortMult + densityPct * 0.36 + formatBonus), 5, 100);
  const workDensity = Number((weightedWork / Math.max(1, totalSec / 60)).toFixed(2));
  const demandBand = sweatScore >= 80
    ? 'max_sweat'
    : sweatScore >= 62
      ? 'high'
      : sweatScore >= 42
        ? 'moderate'
        : sweatScore >= 25
          ? 'neural'
          : 'recovery';

  return {
    sweatScore,
    workDensity,
    workToRestRatio,
    densityPct,
    demandBand,
    conditioningExercises,
  };
}

export function buildAdaptiveSession({
  profile: profileInput,
  mesocycle: mesoInput,
  checkIn = DEFAULT_CHECKIN,
  history = [],
  exerciseState = {},
  planId,
  climbFocus = null,
  minutes,
  variantId,
  effortId,
  difficultyScalePct,
  fingerWorkoutId,
  climbingGrade,
  sessionEquipment,
  manualSwaps = {},
  now = Date.now(),
  crossAppContext = null,
} = {}) {
  const profile = createDefaultProfile(profileInput);
  const activeEquipment = Array.isArray(sessionEquipment)
    ? sessionEquipment.filter(id => VALID_EQUIP_IDS.has(id))
    : profile.equipment;
  const hasValidMesocycle = Boolean(
    mesoInput &&
    typeof mesoInput === 'object' &&
    Array.isArray(mesoInput.weeks) &&
    mesoInput.weeks.length > 0 &&
    mesoInput.weeks.every(w => w && typeof w === 'object')
  );
  const mesocycle = hasValidMesocycle ? mesoInput : generateMesocycle(profile, history, now);
  const safeCurWeek = resolveMesocycleCurrentWeek(mesocycle, now);
  const currentWeekIdx = clamp(safeCurWeek - 1, 0, mesocycle.weeks.length - 1);
  const rawWeekPlan = mesocycle.weeks[currentWeekIdx];
  const weekPlan = rawWeekPlan && typeof rawWeekPlan === 'object'
    ? rawWeekPlan
    : generateMesocycle(profile, history, now).weeks[0];
  const rawWeek = finiteNum(weekPlan.week, NaN);
  const weekNumber = Number.isFinite(rawWeek) && rawWeek >= 1
    ? clamp(Math.round(rawWeek), 1, 5)
    : (currentWeekIdx + 1);
  const volumeFactor = finiteNum(weekPlan.volumeFactor, 1.0);
  const phase = own(MESOCYCLE_PHASES, weekPlan.phase) ?? MESOCYCLE_PHASES.accumulation;

  const readiness = computeReadiness(checkIn, profile, history, now, crossAppContext);
  const isLegacyFingers = planId === 'fingers';
  const chosenPlanId = isLegacyFingers ? 'climb' : (VALID_PLAN_IDS.has(planId) ? planId : profile.primaryPlan);
  const chosenClimbFocus = isLegacyFingers || climbFocus === 'fingers'
    ? 'fingers'
    : (climbFocus === 'full' ? 'full' : (chosenPlanId === 'climb' ? (profile.climbFocus || 'full') : 'full'));
  const chosenMinutes = Number.isFinite(Number(minutes))
    ? clamp(Math.round(Number(minutes)), 15, 90)
    : profile.sessionMinutes;
  const chosenVariant = VALID_VARIANT_IDS.has(variantId) ? variantId : 'classic';
  const chosenFingerWorkout = VALID_FINGER_IDS.has(fingerWorkoutId) ? fingerWorkoutId : profile.fingerWorkout;
  const chosenGrade = VALID_GRADE_IDS.has(climbingGrade) ? climbingGrade : (profile.climbingGrade || '7a');
  const bw = profile.benchmarks.bodyweightKg || 70;
  const preferredBoardId = activeEquipment.find(id => id === 'bm1000' || id === 'bm2000');
  const boardName = preferredBoardId === 'bm2000'
    ? 'Beastmaker 2000'
    : preferredBoardId === 'bm1000'
      ? 'Beastmaker 1000'
      : null;

  const isDeload = phase.id === 'deload' || readiness.band === 'recover' || Boolean(readiness.fatigueAlert.triggered && readiness.score < 55);

  const crossAppRuns = extractCrossAppRuns(crossAppContext);
  const systemLoads = computeMultiSystemLoadModel(history, now, crossAppRuns);
  const concurrentInterference = computeConcurrentInterference(history, crossAppContext, now);

  // Determine effective effort level & difficultyScalePct (-50..+50, step 5)
  const expTier = EXPERIENCE_TIERS.find(t => t.id === profile.experience) ?? EXPERIENCE_TIERS[1];
  const hasExplicitScale = difficultyScalePct != null && difficultyScalePct !== '' && Number.isFinite(Number(difficultyScalePct));
  const hasExplicitEffort = VALID_EFFORT_IDS.has(effortId);
  const applyScaleMultipliers = hasExplicitScale || (!hasExplicitEffort && profile.difficultyScalePct != null && profile.difficultyScalePct !== 0);
  let requestedScalePct = 0;
  let baseEffort = expTier.defaultEffort;
  if (hasExplicitScale) {
    requestedScalePct = clampDifficultyScalePct(difficultyScalePct);
    baseEffort = hasExplicitEffort ? effortId : difficultyScalePctToEffortId(requestedScalePct);
  } else if (hasExplicitEffort) {
    baseEffort = effortId;
    requestedScalePct = effortToDifficultyScalePct(effortId);
  } else if (profile.difficultyScalePct != null && profile.difficultyScalePct !== 0) {
    requestedScalePct = clampDifficultyScalePct(profile.difficultyScalePct);
    baseEffort = difficultyScalePctToEffortId(requestedScalePct);
  }

  const fingerPreBlocked = (chosenPlanId === 'fingers' || chosenPlanId === 'climb') && readiness.fingerGuardrail.blocked;
  const scaleAdjustment = computeDifficultyScaleAdjustment(requestedScalePct, {
    goal: profile.goal,
    systemLoads,
    tendonGuardrail: fingerPreBlocked,
  });

  let effortIdx = EFFORT_ORDER.indexOf(baseEffort);
  if (phase.id === 'deload') effortIdx = Math.max(0, effortIdx - 1);
  else if (phase.id === 'peak' && readiness.band === 'primed' && !scaleAdjustment.guardrailWarning) {
    effortIdx = Math.min(EFFORT_ORDER.length - 1, effortIdx + 1);
  }
  const intensityDelta = scaleAdjustment.guardrailWarning && readiness.modifiers.intensityDelta > 0
    ? 0
    : readiness.modifiers.intensityDelta;
  effortIdx = clamp(effortIdx + intensityDelta, 0, EFFORT_ORDER.length - 1);
  const effectiveEffort = EFFORT_ORDER[effortIdx];

  const baseBlocks = buildSession(
    chosenPlanId,
    chosenMinutes,
    activeEquipment,
    profile.handstandStage,
    chosenVariant,
    effectiveEffort,
    chosenFingerWorkout,
    chosenGrade,
    bw,
    profile.inventory,
    chosenClimbFocus,
  );

  const adaptations = [];

  if (phase.id === 'deload') {
    adaptations.push({
      type: 'deload',
      title: `Week ${weekNumber} · Deload Wave`,
      detail: 'Volume reduced ~35% and RIR raised to 4 so connective tissue and CNS supercompensate.',
    });
  } else {
    adaptations.push({
      type: 'periodization',
      title: `Week ${weekNumber} · ${phase.name}`,
      detail: typeof weekPlan.focusNote === 'string' && weekPlan.focusNote
        ? weekPlan.focusNote
        : phase.summary,
    });
  }

  if (readiness.band !== 'ready') {
    adaptations.push({
      type: 'readiness',
      title: `Readiness ${readiness.score}/100 · ${readiness.label}`,
      detail: readiness.summary,
    });
  }
  if ((readiness.crossApp?.lowerBodyFatigue || readiness.crossApp?.fingerFatigue || readiness.crossApp?.upperBodyFatigue) && readiness.crossApp.warnings.length > 0) {
    adaptations.push({
      type: 'cross_app',
      title: readiness.crossApp.fingerFatigue ? 'Cross-App Climbing & Running Load Guardrail' : 'Cross-App Running Load Guardrail',
      detail: readiness.crossApp.warnings[0],
    });
  }

  if (readiness.fatigueAlert.triggered) {
    adaptations.push({
      type: 'deload',
      title: 'Cumulative Fatigue Guardrail',
      detail: readiness.fatigueAlert.reason,
    });
  }

  const soreZones = readiness.flaggedZones.filter(z => z.level >= 2);
  if (soreZones.length > 0) {
    const zoneNames = soreZones.map(z => z.name).join(', ');
    adaptations.push({
      type: 'soreness',
      title: `Joint protection · ${zoneNames}`,
      detail: `Protecting flagged ${zoneNames.toLowerCase()} by swapping aggravating movements and moderating strain.`,
    });
  }

  const fingerFlagged = readiness.flaggedZones.some(z => z.zoneId === 'fingers' && z.level >= 2);
  const heavyFingerBlocked = readiness.fingerGuardrail.blocked;
  const fingerGuarded = (chosenPlanId === 'fingers' || chosenPlanId === 'climb') && heavyFingerBlocked;
  let tendonGuardrailTriggered = fingerGuarded;
  if (fingerGuarded) {
    adaptations.push({
      type: 'tendon_guardrail',
      title: 'Beastmaker Tendon Guardrail Active',
      detail: readiness.fingerGuardrail.reason + ' Heavy hangs converted to submaximal shoulder/pulling prep.',
    });
  }

  const combinedVolumeScale = clamp(volumeFactor * readiness.modifiers.volumeScale, 0.55, 1.15);
  const goalMeta = TRAINING_GOALS.find(g => g.id === profile.goal) ?? TRAINING_GOALS[0];
  const baseRir = clamp(
    roundHalf(((phase.rirTarget + goalMeta.rirTarget) / 2) + readiness.modifiers.rirOffset),
    phase.id === 'accumulation' ? 3 : 1.5,
    5,
  );
  const totalMaxHangKg = bw + (profile.benchmarks.maxHang10sAddedKg || 0);

  const enrichedBlocks = baseBlocks.map((blk, blockIdx) => {
    const isWarmupBlock = blockIdx === 0;
    const isMainBlock = blockIdx === 1;
    const warmSafeId = !blk.exercises.some(e => e.id === 'arm-circles')
      ? 'arm-circles'
      : !blk.exercises.some(e => e.id === 'scapular-push-up')
        ? 'scapular-push-up'
        : 'forearm-release';

    const usedIds = new Set(blk.exercises.map(e => e.id));
    const circuitSwapByOrigin = new Map();
    const preEnrichMeta = [];

    const enrichExercise = (baseCurrent, { originalId, swapped, swapReason, baseDeltas, baseRationaleParts }) => {
      let current = { ...baseCurrent };
      const deltas = [...baseDeltas];
      const rationaleParts = [...baseRationaleParts];

      const parsed = parseSetsAndTargetsFromDose(current);
      const exProfile = parsed.profile;
      const exMeta = getExerciseMetadata(current.id) || exProfile?.metadata || null;
      const doseEnvelope = exMeta?.doseEnvelope || null;
      const exScaleAdj = applyScaleMultipliers && requestedScalePct !== 0
        ? computeDifficultyScaleAdjustment(requestedScalePct, {
            goal: profile.goal,
            systemLoads,
            tendonGuardrail: fingerGuarded,
            exerciseMeta: exMeta,
          })
        : scaleAdjustment;
      const exHistoryState = own(exerciseState, current.id) ?? null;

      let targetSets = parsed.targetSets;
      let targetReps = parsed.targetReps;
      let targetHoldSec = parsed.targetHoldSec;
      let targetLoadKg = null;
      const ivMode = current.intervals?.mode;
      const isFixedClock = ivMode === 'emom' || ivMode === 'tabata';
      const isCondRound = ivMode === 'circuit' || ivMode === 'amrap';
      const restScaleMult = applyScaleMultipliers && requestedScalePct !== 0 ? exScaleAdj.restMultiplier : 1.0;
      let restSec;
      if (isFixedClock) {
        restSec = parsed.restSec;
      } else if (isCondRound && current.seconds > 0) {
        const minWork = Math.min(5, Math.max(1, current.seconds - 1));
        const maxRest = Math.max(0, current.seconds - minWork);
        const scaled = Math.round((parsed.restSec * readiness.modifiers.restScale * goalMeta.restScale * restScaleMult) / 5) * 5;
        restSec = clamp(scaled, Math.min(4, maxRest), maxRest);
      } else {
        const scaled = Math.round((parsed.restSec * readiness.modifiers.restScale * goalMeta.restScale * restScaleMult) / 5) * 5;
        const minRestFloor = applyScaleMultipliers && requestedScalePct !== 0 && doseEnvelope?.minRestSec > 0 ? doseEnvelope.minRestSec : 20;
        restSec = Math.max(20, minRestFloor, scaled);
      }

      const rawRir = isMainBlock
        ? baseRir + (applyScaleMultipliers && requestedScalePct !== 0 ? exScaleAdj.rirDelta : 0)
        : 4;
      const targetRir = isMainBlock && applyScaleMultipliers && requestedScalePct !== 0 && !isDeload && doseEnvelope?.rirRange
        ? clamp(roundHalf(rawRir), doseEnvelope.rirRange[0], doseEnvelope.rirRange[1])
        : clamp(roundHalf(rawRir), 0, 5);
      const targetRpe = clamp(Number((10 - targetRir).toFixed(1)), 5, 9.5);

      if (isMainBlock) {
        // Adjust set count for standalone (non-superset-step) exercises
        const isLowerBodyEx =
          (exProfile.stressZones || []).some(z => z === 'knees' || z === 'ankles_calves' || z === 'hips') ||
          exProfile.pattern === 'squat' ||
          exProfile.pattern === 'hinge' ||
          exProfile.pattern === 'lunge';
        const baseCombinedScale = applyScaleMultipliers && requestedScalePct !== 0
          ? clamp(combinedVolumeScale * exScaleAdj.setMultiplier, 0.5, 1.35)
          : combinedVolumeScale;
        const isUpperBodyEx =
          (exProfile.stressZones || []).some(z => z === 'shoulders' || z === 'wrists_elbows' || z === 'fingers') ||
          exProfile.pattern === 'pull' ||
          exProfile.pattern === 'push';
        const effectiveScale =
          readiness.crossApp?.lowerBodyFatigue && isLowerBodyEx
            ? Math.min(baseCombinedScale, 0.7)
            : readiness.crossApp?.upperBodyFatigue && isUpperBodyEx
              ? Math.min(baseCombinedScale, 0.75)
              : baseCombinedScale;

        if (!current.round && targetSets > 1) {
          let scaledSets = Math.max(1, Math.round(targetSets * effectiveScale));
          if (applyScaleMultipliers && requestedScalePct !== 0 && doseEnvelope?.maxSets > 0) {
            scaledSets = Math.min(scaledSets, doseEnvelope.maxSets);
          }
          if (scaledSets !== targetSets) {
            deltas.push(`${scaledSets > targetSets ? '+' : ''}${scaledSets - targetSets} set${Math.abs(scaledSets - targetSets) === 1 ? '' : 's'}`);
            rationaleParts.push(
              readiness.crossApp?.lowerBodyFatigue && isLowerBodyEx
                ? `Lower-body sets trimmed to ${scaledSets} to account for recent BiegaTak running load.`
                : scaledSets < targetSets
                  ? `Volume trimmed to ${scaledSets} sets for ${phase.id === 'deload' ? 'deload recovery' : 'current readiness'}.`
                  : `Added set for ${phase.name.toLowerCase()} volume build.`,
            );
            targetSets = scaledSets;
          }
        }

        const hangLoadMult = applyScaleMultipliers && requestedScalePct !== 0 ? exScaleAdj.loadMultiplier : 1.0;

        // Compute Beastmaker hang load from 10s max benchmark or grade-calibrated %BW + wave progression
        if (exProfile.unit === 'kg_hang') {
          const waveBonusKg = phase.id === 'deload' ? 0 : (weekNumber - 1) * 1.5;
          const readinessLoadFactor = readiness.band === 'recover' ? 0.9 : readiness.band === 'caution' ? 0.95 : 1.0;
          const historyBonusKg = finiteNum(exHistoryState?.loadAdjustmentKg, 0);
          if (profile.benchmarks.maxHang10sAddedKg !== 0) {
            const pct = exProfile.pctOfMax ?? 0.85;
            const targetTotalKg = roundHalf(totalMaxHangKg * pct * readinessLoadFactor * hangLoadMult + waveBonusKg + historyBonusKg);
            targetLoadKg = roundHalf(targetTotalKg - bw);
          } else if (Number.isFinite(current.recommendedLoadPctBw)) {
            const baseAddedKg = (bw * current.recommendedLoadPctBw) / 100;
            const targetTotalKg = roundHalf((bw + baseAddedKg) * readinessLoadFactor * hangLoadMult + waveBonusKg + historyBonusKg);
            targetLoadKg = roundHalf(targetTotalKg - bw);
          } else {
            const pct = exProfile.pctOfMax ?? 0.85;
            const targetTotalKg = roundHalf(totalMaxHangKg * pct * readinessLoadFactor * hangLoadMult + waveBonusKg + historyBonusKg);
            targetLoadKg = roundHalf(targetTotalKg - bw);
          }
          current = {
            ...current,
            recommendedLoadKg: targetLoadKg,
            recommendedLoadPctBw: Math.round((targetLoadKg / bw) * 100),
          };
          if (HANG_DRILL_IDS.has(current.id) && targetLoadKg > 0 && (activeEquipment.includes('vest') || activeEquipment.includes('plates'))) {
            const loadRecipe = formatPlateRecipe(targetLoadKg, profile.inventory, new Set(activeEquipment));
            if (loadRecipe) current.loadRecipe = loadRecipe;
            else delete current.loadRecipe;
          } else {
            delete current.loadRecipe;
          }
          if (historyBonusKg > 0) {
            deltas.push(`+${historyBonusKg} kg progression`);
            rationaleParts.push(`Added +${historyBonusKg} kg based on clean RPE in your last hang session.`);
          } else if (waveBonusKg > 0) {
            deltas.push(`+${waveBonusKg} kg wave`);
            rationaleParts.push(`Week ${weekNumber} wave progression (+${waveBonusKg} kg toward ${chosenGrade} target).`);
          }
        } else if (exProfile.unit === 'reps' && targetReps != null) {
          // Calibrate reps from estimatedMaxReps if available, otherwise trim uncalibrated catalog defaults
          const estMaxReps = finiteNum(exHistoryState?.estimatedMaxReps, null);
          const prevAvgReps = finiteNum(exHistoryState?.lastAvgReps, null);
          const repDelta = finiteNum(exHistoryState?.repAdjustment, 0);
          if (estMaxReps != null && estMaxReps > 0) {
            let calibrated = Math.max(
              2,
              Math.round(estMaxReps - targetRir) + (exHistoryState.lastDirection === 'up' && !isDeload ? 1 : 0),
            );
            if (
              exHistoryState.lastDirection === 'up' &&
              prevAvgReps != null &&
              !isDeload &&
              exMeta?.primaryStimulus !== 'max_strength'
            ) {
              calibrated = Math.max(calibrated, Math.round(prevAvgReps) + 1);
            }
            if (calibrated !== targetReps) {
              const diff = calibrated - targetReps;
              deltas.push(diff === 1 ? '+1 rep' : `${diff > 0 ? '+' : ''}${diff} reps`);
              rationaleParts.push(
                diff > 0
                  ? `Calibrated to ${calibrated} reps from your logged RPE & estimated max (${estMaxReps.toFixed(1)} reps).`
                  : `Calibrated to ${calibrated} reps to keep strain around target RPE ${targetRpe}.`,
              );
              targetReps = calibrated;
            } else if (exHistoryState.lastDirection === 'up' && !isDeload) {
              deltas.push('+1 rep');
              rationaleParts.push(`Progressed to ${calibrated} reps after hitting previous target with reps in reserve.`);
            }
          } else {
            if (prevAvgReps == null && !isFixedClock && targetReps >= 6) {
              targetReps = Math.max(3, Math.round(targetReps * 0.82));
            }
            if (repDelta !== 0 && !isDeload) {
              targetReps = Math.max(2, targetReps + repDelta);
              deltas.push(`${repDelta > 0 ? '+' : ''}${repDelta} rep${Math.abs(repDelta) === 1 ? '' : 's'}`);
              rationaleParts.push(
                repDelta > 0
                  ? `Progressed by +${repDelta} reps after hitting previous target with reps in reserve.`
                  : `Eased target by ${repDelta} reps after high RPE in your last session.`,
              );
            }
          }
          if (isDeload) {
            const deloadReps = Math.max(2, Math.round(targetReps * 0.8));
            if (deloadReps < targetReps) {
              targetReps = deloadReps;
              deltas.push('Deload reps');
            }
          }
          if (applyScaleMultipliers && requestedScalePct !== 0 && exMeta?.primaryStimulus === 'max_strength' && doseEnvelope?.optimalRange) {
            targetReps = clamp(targetReps, doseEnvelope.optimalRange[0], doseEnvelope.optimalRange[1]);
          }
          const prevLoadKg = finiteNum(exHistoryState?.lastLoadKg, null);
          if (current.loadEquipment && current.recommendedLoadKg != null) {
            const avail = Array.isArray(current.availableLoadsKg) && current.availableLoadsKg.length
              ? current.availableLoadsKg
              : getAvailableLoads(current.loadEquipment, profile.inventory, {
                  singlePlate: Boolean(current.loadSinglePlate),
                  pair: Boolean(current.loadPair),
                });
            const baseKg = Number(current.recommendedLoadKg);
            const repLoadAdj = finiteNum(exHistoryState?.loadAdjustmentKg, 0);
            const scaledBaseKg = applyScaleMultipliers && requestedScalePct !== 0 ? baseKg * exScaleAdj.loadMultiplier : baseKg;
            let desiredKg = scaledBaseKg + (isDeload ? 0 : repLoadAdj);
            if (isDeload && avail.length > 1) {
              const curIdx = avail.indexOf(snapLoadToInventory(baseKg, current.loadEquipment, profile.inventory, {
                singlePlate: Boolean(current.loadSinglePlate),
                pair: Boolean(current.loadPair),
              }));
              if (curIdx > 0) desiredKg = avail[curIdx - 1];
            }
            const snappedKg = avail.length
              ? snapLoadToInventory(desiredKg, current.loadEquipment, profile.inventory, {
                  singlePlate: Boolean(current.loadSinglePlate),
                  pair: Boolean(current.loadPair),
                })
              : roundHalf(desiredKg);
            targetLoadKg = snappedKg;
            const opts = { singlePlate: Boolean(current.loadSinglePlate), pair: Boolean(current.loadPair) };
            const loadDisplay = formatLoadDisplay(snappedKg, current.loadEquipment, opts);
            const prefix = current.vestLoaded ? `Weighted vest (${loadDisplay})` : loadDisplay;
            let nextDose = String(current.dose || '');
            if (/^Weighted vest \([^)]+\): /.test(nextDose)) {
              nextDose = nextDose.replace(/^Weighted vest \([^)]+\): /, `${prefix}: `);
            } else if (/^[^:]+: /.test(nextDose) && current.loadDisplay) {
              nextDose = nextDose.replace(/^[^:]+: /, `${prefix}: `);
            } else {
              nextDose = `${prefix}: ${nextDose}`;
            }
            current = {
              ...current,
              recommendedLoadKg: snappedKg,
              availableLoadsKg: avail,
              loadDisplay,
              dose: nextDose,
            };
            if (snappedKg !== baseKg) {
              const diff = roundHalf(snappedKg - baseKg);
              deltas.push(`${diff > 0 ? '+' : ''}${diff} kg ${isDeload ? 'deload' : 'load'}`);
              rationaleParts.push(
                diff > 0
                  ? `Stepped up to ${loadDisplay} based on clean RPE in your last session.`
                  : `Stepped down to ${loadDisplay} for ${isDeload ? 'deload recovery' : 'current readiness'}.`,
              );
            }
          } else if (prevLoadKg != null && prevLoadKg > 0) {
            const repLoadAdj = finiteNum(exHistoryState?.loadAdjustmentKg, 0);
            targetLoadKg = roundHalf(prevLoadKg + (isDeload ? 0 : repLoadAdj));
          }
        } else if (exProfile.unit === 'seconds' && targetHoldSec != null) {
          const estMaxHold = finiteNum(exHistoryState?.estimatedMaxHoldSec, null);
          const prevAvgHold = finiteNum(exHistoryState?.lastAvgHoldSec, null);
          const holdDelta = finiteNum(exHistoryState?.holdAdjustmentSec, 0);
          if (estMaxHold != null && estMaxHold > 0) {
            const holdNudge = exHistoryState.lastDirection === 'up' && !isDeload ? 3 : exHistoryState.lastDirection === 'down' ? -3 : 0;
            const calibratedHold = Math.max(5, Math.round(estMaxHold / (1 + 0.1 * targetRir)) + holdNudge);
            if (calibratedHold !== targetHoldSec) {
              const diff = calibratedHold - targetHoldSec;
              deltas.push(`${diff > 0 ? '+' : ''}${diff} s`);
              rationaleParts.push(`Calibrated hold to ${calibratedHold} s from your logged RPE & capacity.`);
              targetHoldSec = calibratedHold;
            }
          } else {
            if (prevAvgHold == null && !isFixedClock && targetHoldSec >= 15) {
              targetHoldSec = Math.max(8, Math.round(targetHoldSec * 0.85));
            }
            if (holdDelta !== 0 && !isDeload) {
              targetHoldSec = Math.max(5, targetHoldSec + holdDelta);
              deltas.push(`${holdDelta > 0 ? '+' : ''}${holdDelta} s`);
              rationaleParts.push(
                holdDelta > 0
                  ? `Extended hold by +${holdDelta} s based on previous clean sets.`
                  : `Shortened hold by ${Math.abs(holdDelta)} s to restore quality.`,
              );
            }
          }
          if (isDeload) {
            targetHoldSec = Math.max(5, Math.round(targetHoldSec * 0.8));
          }
        }

        if (!isFixedClock && readiness.modifiers.restScale > 1.05 && restSec > parsed.restSec) {
          deltas.push(`+${restSec - parsed.restSec} s rest`);
        }
      }

      // Synchronize structured intervals through scaling/swaps and enforce slot clock budget
      let syncedIntervals;
      if (current.intervals && typeof current.intervals === 'object') {
        const iv = { ...current.intervals, sets: targetSets, perSide: Boolean(current.bothSides) };
        if (iv.mode === 'repeater') {
          if (current.seconds > 0) {
            let sets = Math.max(1, targetSets);
            let reps = Math.max(1, Number(iv.reps) || 1);
            const w = Math.max(1, Number(iv.workSec) || 7);
            const r = Math.max(0, Number(iv.restSec) || 3);
            const workPerSet = () => reps * w + Math.max(0, reps - 1) * r;
            while (sets > 1 && sets * workPerSet() + (sets - 1) * 15 > current.seconds) {
              sets -= 1;
            }
            while (reps > 1 && sets * workPerSet() > current.seconds) {
              reps -= 1;
            }
            const maxRestForBudget = sets > 1
              ? Math.max(0, Math.floor((current.seconds - sets * workPerSet()) / (sets - 1)))
              : Math.max(0, current.seconds - workPerSet());
            if (restSec > maxRestForBudget) {
              restSec = maxRestForBudget;
            }
            targetSets = sets;
            iv.sets = sets;
            iv.reps = reps;
          }
          iv.setRestSec = restSec;
        } else if (iv.mode === 'hang') {
          if (targetHoldSec != null) iv.workSec = targetHoldSec;
          if (current.seconds > 0) {
            let sets = Math.max(1, targetSets);
            let work = Math.max(1, Number(iv.workSec) || 10);
            const perSetWork = () => (iv.perSide ? 2 * work + 5 : work);
            while (sets > 1 && sets * perSetWork() + (sets - 1) * 15 > current.seconds) {
              sets -= 1;
            }
            if (sets === 1 && perSetWork() > current.seconds) {
              work = iv.perSide ? Math.max(1, Math.floor((current.seconds - 5) / 2)) : Math.max(1, current.seconds);
            }
            const maxRestForBudget = sets > 1
              ? Math.max(0, Math.floor((current.seconds - sets * perSetWork()) / (sets - 1)))
              : Math.max(0, current.seconds - perSetWork());
            if (restSec > maxRestForBudget) {
              restSec = maxRestForBudget;
            }
            targetSets = sets;
            iv.sets = sets;
            iv.workSec = work;
            if (targetHoldSec != null) targetHoldSec = work;
          }
          iv.restSec = restSec;
          iv.setRestSec = restSec;
        } else if (iv.mode === 'circuit' || iv.mode === 'amrap') {
          if (current.seconds > 0) {
            iv.workSec = Math.max(1, current.seconds - restSec);
            iv.restSec = Math.max(0, current.seconds - iv.workSec);
            iv.setRestSec = iv.restSec;
            restSec = iv.restSec;
            if (targetHoldSec != null && targetHoldSec > iv.workSec) {
              targetHoldSec = iv.workSec;
            }
          } else {
            iv.restSec = restSec;
            iv.setRestSec = restSec;
          }
        } else if (!isFixedClock) {
          if (iv.mode === 'standard' && targetHoldSec != null && targetReps == null) {
            iv.workSec = targetHoldSec;
          }
          iv.restSec = restSec;
          iv.setRestSec = restSec;
        }
        syncedIntervals = iv;
      } else {
        syncedIntervals = {
          mode: exProfile.unit === 'kg_hang' ? 'hang' : 'standard',
          workSec: targetHoldSec ?? (targetReps ? targetReps * 3 : 30),
          restSec,
          reps: 1,
          sets: targetSets,
          setRestSec: restSec,
          perSide: Boolean(current.bothSides),
        };
      }

      // Update dose string cleanly when adapted on main block, or sync rest text when restSec shifted
      let adaptedDose = current.dose;
      if (isMainBlock && (swapped || deltas.length > 0 || targetReps !== parsed.targetReps || targetHoldSec !== parsed.targetHoldSec)) {
        if (exProfile.unit === 'kg_hang') {
          const loadLabel = targetLoadKg != null
            ? (targetLoadKg >= 0 ? `+${targetLoadKg} kg` : `${targetLoadKg} kg assisted`)
            : 'bodyweight';
          const sideSuffix = current.bothSides ? ' per side' : '';
          if (syncedIntervals.mode === 'repeater') {
            adaptedDose = `${targetSets} sets × ${syncedIntervals.reps} reps of ${syncedIntervals.workSec} s on / ${syncedIntervals.restSec} s off${sideSuffix} (${loadLabel}, target RPE ${targetRpe}). Rest ${restSec} s between sets.`;
          } else {
            adaptedDose = `${targetSets} × ${targetHoldSec} s${sideSuffix} (${loadLabel}, target RPE ${targetRpe}). Rest ${restSec} s between sets.`;
          }
        } else if (exProfile.unit === 'reps' && targetReps != null) {
          const prefix = current.round ? '' : `${targetSets} × `;
          const sideSuffix = current.bothSides ? ' per side' : '';
          const loadPrefix = current.vestLoaded && current.loadDisplay
            ? `Weighted vest (${current.loadDisplay}): `
            : (current.loadEquipment && current.loadDisplay ? `${current.loadDisplay}: ` : '');
          adaptedDose = `${loadPrefix}${prefix}${targetReps} reps${sideSuffix} (leave ${targetRir} RIR · RPE ${targetRpe}). Rest ${restSec} s.`;
        } else if (targetHoldSec != null) {
          const prefix = current.round ? '' : `${targetSets} × `;
          const sideSuffix = current.bothSides ? ' per side' : '';
          const loadPrefix = current.vestLoaded && current.loadDisplay
            ? `Weighted vest (${current.loadDisplay}): `
            : (current.loadEquipment && current.loadDisplay ? `${current.loadDisplay}: ` : '');
          adaptedDose = `${loadPrefix}${prefix}${targetHoldSec} s hold${sideSuffix} (RPE ${targetRpe}). Rest ${restSec} s.`;
        }
      } else if (!isFixedClock && restSec !== parsed.restSec && typeof adaptedDose === 'string') {
        adaptedDose = adaptedDose.replace(/\b(rest)\s+\d+\s*s\b/i, (_, word) => `${word} ${restSec} s`);
      }

      return enrichExerciseWithMetadata({
        ...current,
        dose: adaptedDose,
        intervals: syncedIntervals,
        originalId,
        swapped,
        swapReason,
        pattern: exProfile.pattern,
        targetSets,
        targetReps,
        targetHoldSec,
        targetLoadKg,
        targetRir,
        targetRpe,
        restSec,
        rationale: rationaleParts.length ? rationaleParts.join(' ') : null,
        deltas,
        previousBest: getPreviousBest(current.id, history),
        alternatives: buildAlternatives(current.id, activeEquipment, heavyFingerBlocked),
      }, exProfile);
    };

    const swapMetaOpts = {
      effortId: effectiveEffort,
      inventory: profile.inventory,
      activeEquipment,
      allowVest: isMainBlock && ['climb', 'run', 'cali'].includes(chosenPlanId),
    };

    let exercises = blk.exercises.map((ex, exIdx) => {
      let current = { ...ex };
      const originalId = ex.id;
      let swapped = false;
      let swapReason = null;
      const deltas = [];
      const rationaleParts = [];
      const originKey = ex.round != null || ex.superset != null ? `${ex.superset ?? ''}:${originalId}` : null;

      // 1. Apply explicit manual swap from UI if valid (subject to tendon guardrail across ALL plans!)
      const manualTarget = own(manualSwaps, originalId);
      let manuallySwapped = false;
      if (manualTarget && manualTarget !== current.id && getExerciseById(manualTarget)) {
        if (isMainBlock && heavyFingerBlocked && HEAVY_FINGER_IDS.has(manualTarget)) {
          const safeId = chooseGuardrailSafeId(profile.equipment, readiness.flaggedZones, usedIds);
          usedIds.add(safeId);
          current = applySwappedExerciseMeta(current, getExerciseById(safeId), boardName, chosenGrade, bw, swapMetaOpts);
          swapped = true;
          tendonGuardrailTriggered = true;
          swapReason = readiness.fingerGuardrail.reason;
          deltas.push('Tendon guardrail');
          rationaleParts.push('Blocked swap to heavy hang to respect the 2x/week Beastmaker tendon recovery cap.');
        } else if (isWarmupBlock && (heavyFingerBlocked || fingerFlagged) && HANG_DRILL_IDS.has(manualTarget)) {
          const safeMeta = getExerciseById(warmSafeId);
          current = applySwappedExerciseMeta(current, safeMeta, boardName, chosenGrade, bw, swapMetaOpts);
          swapped = true;
          if (heavyFingerBlocked) tendonGuardrailTriggered = true;
          swapReason = heavyFingerBlocked ? readiness.fingerGuardrail.reason : 'Replaced Beastmaker warm-up hang due to finger soreness.';
          deltas.push(heavyFingerBlocked ? 'Tendon guardrail' : 'Swapped (fingers)');
          rationaleParts.push(swapReason);
        } else {
          usedIds.add(manualTarget);
          current = applySwappedExerciseMeta(current, getExerciseById(manualTarget), boardName, chosenGrade, bw, swapMetaOpts);
          swapped = true;
          manuallySwapped = true;
          swapReason = 'Selected by athlete.';
          deltas.push('Swapped');
          rationaleParts.push('Swapped to your chosen variation.');
        }
      }

      if (isWarmupBlock && (heavyFingerBlocked || fingerFlagged) && HANG_DRILL_IDS.has(current.id)) {
        const safeMeta = getExerciseById(warmSafeId);
        current = applySwappedExerciseMeta(current, safeMeta, boardName, chosenGrade, bw, swapMetaOpts);
        swapped = true;
        if (heavyFingerBlocked) tendonGuardrailTriggered = true;
        swapReason = heavyFingerBlocked ? readiness.fingerGuardrail.reason : 'Replaced Beastmaker ramp hang to protect sore fingers.';
        deltas.push(heavyFingerBlocked ? 'Tendon guardrail' : 'Swapped (fingers)');
        rationaleParts.push(swapReason);
        if (!heavyFingerBlocked) {
          adaptations.push({
            type: 'swap',
            title: `${ex.name} → ${safeMeta.name}`,
            detail: swapReason,
            exerciseId: safeMeta.id,
          });
        }
      }

      if (isMainBlock && !manuallySwapped) {
        // 2. Enforce Beastmaker 2x/week + 36h tendon guardrail unconditionally on heavy hangs, and protect ramp hangs when fingers are sore/blocked
        if ((heavyFingerBlocked && HEAVY_FINGER_IDS.has(current.id)) || ((heavyFingerBlocked || fingerFlagged) && current.id === 'bm-ramp-hang')) {
          const cached = originKey && circuitSwapByOrigin.get(originKey);
          const safeId = cached ? cached.id : chooseGuardrailSafeId(activeEquipment, readiness.flaggedZones, usedIds);
          usedIds.add(safeId);
          if (originKey && !cached) circuitSwapByOrigin.set(originKey, { id: safeId, reason: readiness.fingerGuardrail.reason });
          current = applySwappedExerciseMeta(current, getExerciseById(safeId), boardName, chosenGrade, bw, swapMetaOpts);
          swapped = true;
          if (heavyFingerBlocked) tendonGuardrailTriggered = true;
          swapReason = heavyFingerBlocked ? readiness.fingerGuardrail.reason : 'Replaced Beastmaker ramp hang to protect sore fingers.';
          deltas.push(heavyFingerBlocked ? 'Tendon guardrail' : 'Swapped (fingers)');
          rationaleParts.push(heavyFingerBlocked ? 'Replaced heavy hang to respect the 2x/week Beastmaker tendon recovery cap.' : swapReason);
        } else if (!swapped) {
          // 3. Apply joint-friendly swap for sore zones (level >= 2) or constraints
          const rawCached = originKey && circuitSwapByOrigin.get(originKey);
          const cached = rawCached && rawCached.triggerZone ? rawCached : null;
          const safeSwap = cached
            ? { id: cached.id, entry: getExerciseById(cached.id), reason: cached.reason, triggerZone: cached.triggerZone }
            : chooseSafeSwap(current.id, readiness.flaggedZones, activeEquipment, usedIds, heavyFingerBlocked);
          if (safeSwap && safeSwap.entry) {
            usedIds.add(safeSwap.id);
            if (originKey && !cached) {
              circuitSwapByOrigin.set(originKey, { id: safeSwap.id, reason: safeSwap.reason, triggerZone: safeSwap.triggerZone });
            }
            current = applySwappedExerciseMeta(current, safeSwap.entry, boardName, chosenGrade, bw, swapMetaOpts);
            swapped = true;
            swapReason = safeSwap.reason;
            deltas.push(`Swapped (${safeSwap.triggerZone.replace('_', ' ')})`);
            rationaleParts.push(safeSwap.reason);
            adaptations.push({
              type: 'swap',
              title: `${ex.name} → ${safeSwap.entry.name}`,
              detail: safeSwap.reason,
              exerciseId: safeSwap.entry.id,
            });
          }
        }
      } else if (isMainBlock && heavyFingerBlocked && HEAVY_FINGER_IDS.has(current.id)) {
        const cached = originKey && circuitSwapByOrigin.get(originKey);
        const safeId = cached ? cached.id : chooseGuardrailSafeId(profile.equipment, readiness.flaggedZones, usedIds);
        usedIds.add(safeId);
        if (originKey && !cached) circuitSwapByOrigin.set(originKey, { id: safeId, reason: readiness.fingerGuardrail.reason });
        current = applySwappedExerciseMeta(current, getExerciseById(safeId), boardName, chosenGrade, bw, swapMetaOpts);
        swapped = true;
        tendonGuardrailTriggered = true;
        swapReason = readiness.fingerGuardrail.reason;
        deltas.push('Tendon guardrail');
        rationaleParts.push('Replaced heavy hang to respect the 2x/week Beastmaker tendon recovery cap.');
      }

      if (isMainBlock && !manuallySwapped && !swapped && applyScaleMultipliers && Math.abs(requestedScalePct) >= 25) {
        const stepDelta = requestedScalePct <= -25 ? -1 : (scaleAdjustment.progressionStepDelta > 0 && !isDeload ? 1 : 0);
        if (stepDelta !== 0) {
          const cached = originKey && circuitSwapByOrigin.get(originKey);
          if (cached && cached.isStep) {
            const nextMeta = getExerciseById(cached.id);
            if (nextMeta) {
              current = applySwappedExerciseMeta(current, nextMeta, boardName, chosenGrade, bw, swapMetaOpts);
              swapped = true;
              swapReason = cached.reason;
              deltas.push(stepDelta > 0 ? 'Progression +1' : 'Regression -1');
              rationaleParts.push(cached.reason);
            }
          } else {
            const stepRes = resolveProgressionStep(current.id, stepDelta, {
              equipmentIds: activeEquipment,
              soreness: checkIn?.soreness || null,
              fingerBlocked: heavyFingerBlocked,
              profiles: EXERCISE_PROFILES,
            });
            if (stepRes && stepRes.id && stepRes.id !== current.id && !usedIds.has(stepRes.id)) {
              const nextMeta = getExerciseById(stepRes.id);
              if (nextMeta) {
                usedIds.add(stepRes.id);
                const reason = stepDelta > 0
                  ? `Stepped up progression for +${requestedScalePct}% difficulty scale.`
                  : `Stepped down regression for ${requestedScalePct}% difficulty scale.`;
                if (originKey) circuitSwapByOrigin.set(originKey, { id: stepRes.id, reason, isStep: true });
                current = applySwappedExerciseMeta(current, nextMeta, boardName, chosenGrade, bw, swapMetaOpts);
                swapped = true;
                swapReason = reason;
                deltas.push(stepDelta > 0 ? 'Progression +1' : 'Regression -1');
                rationaleParts.push(reason);
              }
            }
          }
        }
      }

      if (isMainBlock && !manuallySwapped && !swapped && !['amrap', 'emom', 'tabata'].includes(blk.format)) {
        const curProf = getExerciseProfile(current.id);
        const curPattern = curProf?.pattern;
        const alreadyCompleted = Boolean(own(exerciseState, current.id));
        if (!alreadyCompleted && curPattern && curPattern !== 'mobility' && current.id !== 'bm-ramp-hang') {
          const candidates = Object.entries(exerciseState)
            .filter(([exId, st]) => {
              if (!exId || (exId in Object.prototype) || exId === 'bm-ramp-hang' || usedIds.has(exId)) return false;
              if (!st || typeof st !== 'object' || st.hadPain || st.lastDirection === 'swap') return false;
              if (!(Number(st.completedCount || 0) > 0 || st.lastDate != null)) return false;
              const meta = getExerciseById(exId);
              const prof = getExerciseProfile(exId);
              if (!meta || !prof || prof.pattern !== curPattern || prof.pattern === 'mobility') return false;
              if (!hasEquipmentFor(exId, activeEquipment)) return false;
              if (heavyFingerBlocked && HEAVY_FINGER_IDS.has(exId)) return false;
              if ((fingerGuarded || fingerFlagged) && HANG_DRILL_IDS.has(exId)) return false;
              if ((prof.stressZones || []).some((z) => (checkIn.soreness?.[z] || 0) >= 2)) return false;
              if (Array.isArray(meta.plans) && meta.plans.length > 0 && !meta.plans.includes(chosenPlanId)) {
                if (!(chosenPlanId === 'climb' && chosenClimbFocus === 'full')) return false;
              }
              return true;
            })
            .sort(([, a], [, b]) => {
              const dtDiff = Math.max(Number(b.lastDate || 0), Number(b.updatedAt || 0)) - Math.max(Number(a.lastDate || 0), Number(a.updatedAt || 0));
              if (dtDiff !== 0) return dtDiff;
              return Number(b.completedCount || 0) - Number(a.completedCount || 0);
            });
          if (candidates.length > 0) {
            const [bestId] = candidates[0];
            const bestMeta = getExerciseById(bestId);
            if (bestMeta) {
              usedIds.add(bestId);
              current = applySwappedExerciseMeta(current, bestMeta, boardName, chosenGrade, bw, swapMetaOpts);
              swapped = true;
              swapReason = 'Prioritized your completed exercise for consistent progression.';
              deltas.push('Completed exercise');
              rationaleParts.push(swapReason);
            }
          }
        }
      }

      const swapMeta = {
        originalId,
        swapped,
        swapReason,
        baseDeltas: deltas,
        baseRationaleParts: rationaleParts,
      };
      preEnrichMeta[exIdx] = { base: current, swapMeta };
      return enrichExercise(current, swapMeta);
    });

    // Enforce heavy-finger / grip-before-conditioning safety invariant post-swap
    let targetRounds = blk.targetRounds;
    if (isMainBlock) {
      const isGripEx = e => HEAVY_FINGER_IDS.has(e.id) || e.pattern === 'grip';

      // Deduplicate cloned circuit/superset rounds when a station was swapped into a grip exercise
      const seenCircuitGrip = new Map();
      const deduped = [];
      for (let i = 0; i < exercises.length; i++) {
        const e = exercises[i];
        const origEx = blk.exercises[i];
        const wasCircuit = origEx && (origEx.round != null || origEx.superset != null);
        if (wasCircuit && e.swapped && isGripEx(e)) {
          const key = `${origEx.superset ?? ''}:${e.originalId}:${e.id}`;
          if (seenCircuitGrip.has(key)) {
            const rec = seenCircuitGrip.get(key);
            rec.entry.seconds = (rec.entry.seconds || 0) + (e.seconds || 0);
            rec.merged = true;
            continue;
          }
          const clean = { ...e };
          delete clean.superset;
          delete clean.round;
          delete clean.rounds;
          seenCircuitGrip.set(key, {
            entry: clean,
            dedupIdx: deduped.length,
            pre: preEnrichMeta[i],
            merged: false,
          });
          deduped.push(clean);
        } else {
          deduped.push(e);
        }
      }
      for (const rec of seenCircuitGrip.values()) {
        if (!rec.merged) continue;
        const targetMeta = getExerciseById(rec.entry.id);
        if (!targetMeta) continue;
        const refitBase = applySwappedExerciseMeta(
          { ...rec.pre.base, seconds: rec.entry.seconds },
          targetMeta,
          boardName,
          chosenGrade,
          bw,
          swapMetaOpts,
        );
        delete refitBase.superset;
        delete refitBase.round;
        delete refitBase.rounds;
        deduped[rec.dedupIdx] = enrichExercise(refitBase, rec.pre.swapMeta);
      }
      exercises = deduped;

      // Order swapped grip exercises ahead of ALL non-grip exercises in the main block (even if firstCondIdx === -1),
      // and ensure no grip exercise ever follows conditioning.
      const firstNonGripIdx = exercises.findIndex(e => !isGripEx(e));
      const firstCondIdx = exercises.findIndex(e => e.pattern === 'conditioning');
      const shouldMoveGrip = (e, i) =>
        isGripEx(e) && (
          (firstNonGripIdx !== -1 && i > firstNonGripIdx && e.swapped) ||
          (firstCondIdx !== -1 && i > firstCondIdx)
        );
      if (exercises.some(shouldMoveGrip)) {
        const movedGrip = [];
        const remaining = [];
        for (let i = 0; i < exercises.length; i++) {
          const e = exercises[i];
          if (shouldMoveGrip(e, i)) {
            const clean = { ...e };
            delete clean.superset;
            delete clean.round;
            delete clean.rounds;
            movedGrip.push(clean);
          } else {
            remaining.push(e);
          }
        }
        const insertAt = remaining.findIndex(e => !isGripEx(e));
        const splitAt = insertAt === -1 ? remaining.length : insertAt;
        exercises = [
          ...remaining.slice(0, splitAt),
          ...movedGrip,
          ...remaining.slice(splitAt),
        ];
      }
      if (Number.isFinite(targetRounds) && targetRounds > 1 && (isDeload || readiness.band === 'caution' || readiness.band === 'recover')) {
        targetRounds = Math.max(1, Math.round(targetRounds * combinedVolumeScale));
      }
    }

    return {
      ...blk,
      ...(targetRounds != null ? { targetRounds } : {}),
      exercises,
    };
  });

  if (tendonGuardrailTriggered && !fingerGuarded) {
    adaptations.push({
      type: 'tendon_guardrail',
      title: 'Beastmaker Tendon Guardrail Active',
      detail: readiness.fingerGuardrail.reason + ' Heavy hangs blocked to protect flexor tendons.',
    });
  }

  // Deduplicate swap adaptations if superset rounds repeated the same exercise
  const seenAdapt = new Set();
  const uniqueAdaptations = adaptations.filter(a => {
    const key = `${a.type}:${a.title}`;
    if (seenAdapt.has(key)) return false;
    seenAdapt.add(key);
    return true;
  });

  const coachHeadline = tendonGuardrailTriggered
    ? 'Tendon guardrail active — heavy hangs swapped to recovery pulling.'
    : isDeload
      ? 'Deload mode — crisp technique, reduced volume, high recovery.'
      : readiness.band === 'primed'
        ? `Primed (${readiness.score}/100) — push Week ${weekNumber} ${phase.name.toLowerCase()} targets.`
        : readiness.band === 'caution'
          ? `Readiness ${readiness.score}/100 — trimmed volume and added rest to keep form sharp.`
          : `Week ${weekNumber} ${phase.name} — on-track targets tailored to your recent sessions.`;

  const demand = computeSessionDemand(enrichedBlocks[1], effectiveEffort);

  const mainExercises = Array.isArray(enrichedBlocks[1]?.exercises) ? enrichedBlocks[1].exercises : [];
  const difficulties = mainExercises.map(e => e.difficulty).filter(Number.isFinite);
  const averageDifficulty = difficulties.length
    ? Number((difficulties.reduce((a, b) => a + b, 0) / difficulties.length).toFixed(1))
    : 0;
  const peakDifficulty = difficulties.length ? Math.max(...difficulties) : 0;

  const primaryMuscleSet = new Set();
  const secondaryMuscleSet = new Set();
  const fractionalMuscleSets = {};
  for (const ex of mainExercises) {
    const setsCount = Number.isFinite(Number(ex.targetSets)) && Number(ex.targetSets) > 0 ? Number(ex.targetSets) : 1;
    for (const m of ex.primaryMuscles || []) {
      primaryMuscleSet.add(m);
      fractionalMuscleSets[m] = Number(((fractionalMuscleSets[m] || 0) + setsCount).toFixed(2));
    }
    for (const m of ex.secondaryMuscles || []) {
      secondaryMuscleSet.add(m);
      fractionalMuscleSets[m] = Number(((fractionalMuscleSets[m] || 0) + setsCount * 0.5).toFixed(2));
    }
  }

  const citedMethodIds = [...(scaleAdjustment.methodIds || [])];
  if (chosenPlanId === 'climb' || chosenClimbFocus === 'fingers') {
    citedMethodIds.push('finger_critical_force_state');
  }
  if (concurrentInterference.incomingRunInterferenceScore > 0 || concurrentInterference.outgoingRunCautionScore > 0) {
    citedMethodIds.push('concurrent_interference_gating');
  }

  const guardrailWarnings = [];
  if (scaleAdjustment.guardrailWarning) guardrailWarnings.push(scaleAdjustment.guardrailWarning);
  if (tendonGuardrailTriggered && readiness.fingerGuardrail?.reason) {
    guardrailWarnings.push(readiness.fingerGuardrail.reason);
  }
  if (readiness.fatigueAlert?.triggered && readiness.fatigueAlert?.reason) {
    guardrailWarnings.push(readiness.fatigueAlert.reason);
  }
  if (concurrentInterference.incomingRunInterferenceScore >= 50) {
    guardrailWarnings.push(concurrentInterference.rationale);
  }

  const planIntelligence = {
    difficultyScalePct: requestedScalePct,
    averageDifficulty,
    peakDifficulty,
    primaryMuscles: [...primaryMuscleSet],
    secondaryMuscles: [...secondaryMuscleSet].filter(m => !primaryMuscleSet.has(m)),
    fractionalMuscleSets,
    predictedStimulusDeltaPct: scaleAdjustment.predictedStimulusDeltaPct,
    predictedFatigueDeltaPct: scaleAdjustment.predictedFatigueDeltaPct,
    systemLoads,
    concurrentInterference,
    methodsCited: resolveMethodsCited(citedMethodIds),
    guardrailWarnings,
  };

  return {
    planId: chosenPlanId,
    climbFocus: chosenClimbFocus,
    minutes: chosenMinutes,
    variantId: chosenVariant,
    effortId: effectiveEffort,
    difficultyScalePct: requestedScalePct,
    fingerWorkoutId: chosenFingerWorkout,
    climbingGrade: chosenGrade,
    phase,
    weekNumber,
    readiness,
    blocks: enrichedBlocks,
    adaptations: uniqueAdaptations,
    coachHeadline,
    isDeload,
    demand,
    planIntelligence,
  };
}

export function evaluateSetAutoregulation(exercise = {}, loggedSets = []) {
  const ex = exercise && typeof exercise === 'object' ? exercise : {};
  const sets = Array.isArray(loggedSets) ? loggedSets.filter(s => s && typeof s === 'object') : [];
  if (sets.length === 0) {
    const rpeText = finiteNum(ex.targetRpe, 7.5);
    const rirText = finiteNum(ex.targetRir, 2);
    return {
      status: 'on_track',
      headline: 'Ready for set 1',
      adjustment: `Aim for RPE ${rpeText} (${rirText} RIR).`,
    };
  }

  const last = sets[sets.length - 1];
  const prof = getExerciseProfile(ex.id);
  const isPrepOrCooldown = ex.idx === 0 || ex.idx === 2 || prof?.pattern === 'mobility';
  const rawTargetRpe = finiteNum(ex.targetRpe, null);
  const targetRpe = rawTargetRpe != null && rawTargetRpe > 0 ? clamp(rawTargetRpe, 1, 10) : 8;
  const rawTargetReps = finiteNum(ex.targetReps, null);
  const targetReps = rawTargetReps != null && rawTargetReps > 0 ? rawTargetReps : null;
  const rawTargetHold = finiteNum(ex.targetHoldSec, null);
  const targetHoldSec = rawTargetHold != null && rawTargetHold > 0 ? rawTargetHold : null;
  const rawBaseRest = finiteNum(ex.restSec, null);
  const baseRest = rawBaseRest != null && rawBaseRest > 0 ? rawBaseRest : 60;

  if (last.quality === 'pain') {
    return {
      status: 'stop_pain',
      headline: 'Stop this exercise — sharp pain reported',
      adjustment: 'End remaining sets for this movement and switch to a joint-friendly alternative or move on.',
      nextSetTarget: { reps: 0, holdSec: 0, restSec: baseRest + 30 },
    };
  }

  const rawLastRpe = finiteNum(last.rpe, null);
  const rawLastRir = finiteNum(last.rir, null);
  const effectiveRpe = rawLastRpe != null
    ? clamp(rawLastRpe, 1, 10)
    : rawLastRir != null
      ? clamp(10 - rawLastRir, 1, 10)
      : targetRpe;

  if (isPrepOrCooldown) {
    const isCooldown = ex.idx === 2;
    const rangeText = isCooldown ? 'RPE 1–2' : 'RPE 2–5';
    return {
      status: effectiveRpe >= 7 ? 'ease_off' : 'on_track',
      headline: effectiveRpe >= 7
        ? 'Keep prep & recovery easy'
        : (isCooldown ? 'Cooldown logged — stay relaxed' : 'Warm-up logged — moving smoothly'),
      adjustment: effectiveRpe >= 7
        ? `Logged RPE ${effectiveRpe}; stay within ${rangeText} so you stay fresh for main work.`
        : `RPE ${effectiveRpe} fits ${rangeText}. No progressive overload needed here.`,
      nextSetTarget: {
        ...(targetReps != null ? { reps: targetReps } : {}),
        ...(targetHoldSec != null ? { holdSec: targetHoldSec } : {}),
        restSec: baseRest,
      },
    };
  }

  const lastReps = finiteNum(last.reps, 0);
  const lastHold = finiteNum(last.holdSec, 0);
  const missedTarget = (targetReps && lastReps > 0 && lastReps < targetReps - 1) ||
    (targetHoldSec && lastHold > 0 && lastHold < targetHoldSec * 0.8);

  const isFixedClock = ex.intervals?.mode === 'emom' || ex.intervals?.mode === 'tabata';
  const lastLoadKg = finiteNum(last.loadKg, null);

  if (effectiveRpe >= 9.5 || (last.quality === 'grind' && effectiveRpe >= 9) || (missedTarget && effectiveRpe >= 8.5)) {
    const nextReps = targetReps ? Math.max(1, targetReps - 1) : null;
    const nextHold = targetHoldSec ? Math.max(5, Math.round(targetHoldSec * 0.85)) : null;
    const nextLoad = lastLoadKg != null ? roundHalf(lastLoadKg - 2) : null;
    const nextRest = isFixedClock ? baseRest : baseRest + 30;
    return {
      status: 'ease_off',
      headline: 'RPE spiked — trim next set slightly',
      adjustment: isFixedClock
        ? `Keep clock fixed (${baseRest} s rest)${nextReps ? ` and cap next set at ${nextReps} reps` : nextHold ? ` and aim for ${nextHold} s` : ''}.`
        : `Keep quality high: add +30 s rest${nextReps ? ` and cap next set at ${nextReps} reps` : nextHold ? ` and aim for ${nextHold} s` : ''}.`,
      nextSetTarget: {
        ...(nextReps != null ? { reps: nextReps } : {}),
        ...(nextHold != null ? { holdSec: nextHold } : {}),
        ...(nextLoad != null ? { loadKg: nextLoad } : {}),
        restSec: nextRest,
      },
    };
  }

  if (effectiveRpe <= Math.max(5.5, targetRpe - 1.5) && last.quality !== 'grind') {
    const nextReps = targetReps ? targetReps + 1 : null;
    const nextHold = targetHoldSec ? targetHoldSec + 3 : null;
    const nextLoad = lastLoadKg != null ? roundHalf(lastLoadKg + 1.5) : null;
    return {
      status: 'push',
      headline: 'Strong & crisp — room to progress',
      adjustment: `RPE ${effectiveRpe} is below target (${targetRpe}). ${nextReps ? `Try ${nextReps} reps` : nextHold ? `Try ${nextHold} s` : 'Add +1–2 kg'} on the next set if form stays locked.`,
      nextSetTarget: {
        ...(nextReps != null ? { reps: nextReps } : {}),
        ...(nextHold != null ? { holdSec: nextHold } : {}),
        ...(nextLoad != null ? { loadKg: nextLoad } : {}),
        restSec: baseRest,
      },
    };
  }

  return {
    status: 'on_track',
    headline: 'Right in the sweet spot',
    adjustment: `RPE ${effectiveRpe} matches today’s target (${targetRpe}). Hold the same pace and rest ${baseRest} s.`,
    nextSetTarget: {
      ...(targetReps != null ? { reps: targetReps } : {}),
      ...(targetHoldSec != null ? { holdSec: targetHoldSec } : {}),
      restSec: baseRest,
    },
  };
}

function formatBenchmarkTime(sec, roundsCompleted = null) {
  const s = Math.max(1, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  const timeStr = m > 0 ? `${m}:${String(rem).padStart(2, '0')}` : `${rem} s`;
  return roundsCompleted ? `${timeStr} (${roundsCompleted} rds)` : timeStr;
}

function applyExerciseLogToState({
  nextExState,
  nextPrs,
  state,
  ex,
  now,
  sessionRpe = 7.0,
  sessionPlanId = null,
  sessionId = null,
}) {
  if (!ex || typeof ex.id !== 'string' || !ex.id || !Array.isArray(ex.sets) || ex.sets.length === 0) {
    return null;
  }
  const prof = getExerciseProfile(ex.id) ?? { unit: 'reps', pattern: 'mobility', metabolicWeight: 1.0 };
  const catalogItem = getExerciseById(ex.id);
  const exName = ex.name || catalogItem?.name || ex.id;
  const validSets = ex.sets.filter((s) => s && typeof s === 'object');
  if (!validSets.length) return null;

  const hadPain = validSets.some((s) => s.quality === 'pain');
  const rpeValues = validSets.map((s) => finiteNum(s.rpe, null)).filter((v) => v != null);
  const avgRpe = rpeValues.length ? rpeValues.reduce((a, b) => a + b, 0) / rpeValues.length : (sessionRpe ?? 7.0);

  const repValues = validSets.map((s) => finiteNum(s.reps, null)).filter((v) => v != null && v > 0);
  const holdValues = validSets.map((s) => finiteNum(s.holdSec, null)).filter((v) => v != null && v > 0);
  const avgReps = repValues.length ? Number((repValues.reduce((a, b) => a + b, 0) / repValues.length).toFixed(1)) : null;
  const maxReps = repValues.length ? Math.max(...repValues) : 0;
  const avgHoldSec = holdValues.length ? Math.round(holdValues.reduce((a, b) => a + b, 0) / holdValues.length) : null;
  const maxHold = holdValues.length ? Math.max(...holdValues) : 0;
  const loads = validSets.map((s) => finiteNum(s.loadKg, null)).filter((v) => v != null);
  const maxLoad = loads.length ? Math.max(...loads) : null;

  const bw = state.profile?.benchmarks?.bodyweightKg || 70;
  const bestE1RM = maxLoad != null && maxReps > 0
    ? estimateE1RM(bw + maxLoad, maxReps)
    : maxLoad != null && prof.unit === 'kg_hang'
      ? roundHalf(bw + maxLoad)
      : null;

  let newPR = null;
  const canPersistId = !(ex.id in Object.prototype) && Boolean(getExerciseProfile(ex.id) || catalogItem);
  const prevPR = own(nextPrs, ex.id) ?? null;
  if (prof.unit === 'kg_hang' && maxLoad != null) {
    if (!prevPR || maxLoad > prevPR.value) {
      const pr = {
        exerciseId: ex.id,
        exerciseName: exName,
        metric: 'loadKg',
        value: maxLoad,
        previousValue: prevPR?.value ?? null,
        unit: 'kg',
        date: now,
        label: `${maxLoad >= 0 ? '+' : ''}${maxLoad} kg hang`,
      };
      if (canPersistId) nextPrs[ex.id] = pr;
      if (prevPR) newPR = pr;
    }
  } else if (prof.unit === 'reps' && maxReps > 0) {
    const metricValue = bestE1RM && maxLoad > 0 ? bestE1RM : maxReps;
    const metric = bestE1RM && maxLoad > 0 ? 'e1rm' : 'reps';
    if (!prevPR || metricValue > prevPR.value) {
      const pr = {
        exerciseId: ex.id,
        exerciseName: exName,
        metric,
        value: metricValue,
        previousValue: prevPR?.value ?? null,
        unit: metric === 'e1rm' ? 'kg e1RM' : 'reps',
        date: now,
        label: metric === 'e1rm' ? `${metricValue} kg e1RM` : `${metricValue} reps`,
      };
      if (canPersistId) nextPrs[ex.id] = pr;
      if (prevPR) newPR = pr;
    }
  } else if (prof.gripAxis === 'pinch' && maxLoad != null && maxLoad > 0) {
    if (!prevPR || prevPR.metric !== 'loadKg' || maxLoad > prevPR.value) {
      const pr = {
        exerciseId: ex.id,
        exerciseName: exName,
        metric: 'loadKg',
        value: maxLoad,
        previousValue: prevPR?.metric === 'loadKg' ? prevPR.value : null,
        unit: 'kg',
        date: now,
        label: `${maxLoad} kg pinch`,
      };
      if (canPersistId) nextPrs[ex.id] = pr;
      if (prevPR && prevPR.metric === 'loadKg') newPR = pr;
    }
  } else if (prof.unit === 'seconds' && maxHold > 0) {
    if (!prevPR || maxHold > prevPR.value) {
      const pr = {
        exerciseId: ex.id,
        exerciseName: exName,
        metric: 'holdSec',
        value: maxHold,
        previousValue: prevPR?.value ?? null,
        unit: 's',
        date: now,
        label: `${maxHold} s hold`,
      };
      if (canPersistId) nextPrs[ex.id] = pr;
      if (prevPR) newPR = pr;
    }
  }

  const prevEx = own(nextExState, ex.id) ?? {
    repAdjustment: 0,
    holdAdjustmentSec: 0,
    loadAdjustmentKg: 0,
    lastAvgRpe: null,
    lastLoadKg: null,
    completedCount: 0,
    plansUsed: [],
    streak: 0,
  };

  const sameSession = Boolean(sessionId && prevEx.lastSessionId && prevEx.lastSessionId === sessionId);
  let repAdjustment = finiteNum(sameSession ? prevEx._baseRepAdjustment ?? prevEx.repAdjustment : prevEx.repAdjustment, 0);
  let holdAdjustmentSec = finiteNum(sameSession ? prevEx._baseHoldAdjustmentSec ?? prevEx.holdAdjustmentSec : prevEx.holdAdjustmentSec, 0);
  let loadAdjustmentKg = finiteNum(sameSession ? prevEx._baseLoadAdjustmentKg ?? prevEx.loadAdjustmentKg : prevEx.loadAdjustmentKg, 0);
  const baseRepAdj = repAdjustment;
  const baseHoldAdj = holdAdjustmentSec;
  const baseLoadAdj = loadAdjustmentKg;

  let direction = 'hold';
  let summary = 'Hold current targets';
  let reason = `Average RPE ${avgRpe.toFixed(1)} was right on target.`;

  const hasDiscreteLoad = Boolean(prof.loadEquipment || ex.loadEquipment || (Array.isArray(ex.availableLoadsKg) && ex.availableLoadsKg.length > 0));
  const discreteLoads = hasDiscreteLoad
    ? (Array.isArray(ex.availableLoadsKg) && ex.availableLoadsKg.length
        ? ex.availableLoadsKg
        : getAvailableLoads(prof.loadEquipment || ex.loadEquipment, state.profile.inventory))
    : [];

  const isPrepOrCooldown = ex.blockIdx === 0 || ex.blockIdx === 2 || prof.pattern === 'mobility';
  const highRpeThreshold = Math.max(8.0, finiteNum(ex.targetRpe, 7.0) + 0.8);

  if (hadPain) {
    direction = 'swap';
    repAdjustment = Math.max(-4, repAdjustment - 1);
    summary = 'Flagged for joint-friendly swap next session';
    reason = 'Pain was logged during a set — protecting this joint next time.';
  } else if (isPrepOrCooldown) {
    direction = 'hold';
    summary = 'Warm-up / cooldown steady';
    reason = `Logged at avg RPE ${avgRpe.toFixed(1)} — prep & recovery drills do not auto-escalate.`;
  } else if (avgRpe <= 7.2 && validSets.every((s) => s.quality !== 'grind')) {
    direction = 'up';
    if (prof.unit === 'kg_hang') {
      loadAdjustmentKg = roundHalf(loadAdjustmentKg + 1.5);
      summary = `+1.5 kg next hang session`;
      reason = `Completed sets cleanly at avg RPE ${avgRpe.toFixed(1)} — ready for a tendon-safe load bump.`;
    } else if (hasDiscreteLoad && discreteLoads.length > 1) {
      const refLoad = maxLoad ?? finiteNum(ex.targetLoadKg, discreteLoads[0]);
      const nextHigher = discreteLoads.find((w) => w > refLoad + 1e-6);
      const stepDelta = nextHigher != null ? roundHalf(nextHigher - refLoad) : 0;
      if (stepDelta > 0) {
        loadAdjustmentKg = roundHalf(loadAdjustmentKg + stepDelta);
        summary = `+${stepDelta} kg (${nextHigher} kg) next session`;
        reason = `Hit ${refLoad} kg cleanly at avg RPE ${avgRpe.toFixed(1)} — stepping up to ${nextHigher} kg next time.`;
      } else {
        repAdjustment = Math.min(6, repAdjustment + 1);
        summary = `+1 rep per set next time`;
        reason = `Hit top weight cleanly at avg RPE ${avgRpe.toFixed(1)} — adding +1 rep per set.`;
      }
    } else if (prof.unit === 'reps') {
      repAdjustment = Math.min(6, repAdjustment + 1);
      summary = `+1 rep per set next time`;
      reason = `Hit reps cleanly at avg RPE ${avgRpe.toFixed(1)} with reserve to spare.`;
    } else {
      holdAdjustmentSec = Math.min(20, holdAdjustmentSec + 3);
      summary = `+3 s hold next time`;
      reason = `Controlled holds at avg RPE ${avgRpe.toFixed(1)}.`;
    }
  } else if (avgRpe >= highRpeThreshold) {
    direction = 'down';
    const repStepDown = avgRpe >= 9.0 ? 2 : 1;
    if (prof.unit === 'kg_hang') {
      loadAdjustmentKg = roundHalf(Math.max(-5, loadAdjustmentKg - 1.5));
      summary = `-1.5 kg next hang session`;
      reason = `Avg RPE ${avgRpe.toFixed(1)} was near maximal — dialing back slightly to protect finger pulleys.`;
    } else if (hasDiscreteLoad && discreteLoads.length > 1) {
      const refLoad = maxLoad ?? finiteNum(ex.targetLoadKg, discreteLoads[0]);
      const lowerOpts = discreteLoads.filter((w) => w < refLoad - 1e-6);
      const prevLower = lowerOpts.length ? lowerOpts[lowerOpts.length - 1] : null;
      const stepDelta = prevLower != null ? roundHalf(refLoad - prevLower) : 0;
      if (stepDelta > 0) {
        loadAdjustmentKg = roundHalf(loadAdjustmentKg - stepDelta);
        summary = `-${stepDelta} kg (${prevLower} kg) next session`;
        reason = `Avg RPE ${avgRpe.toFixed(1)} was high — stepping down to ${prevLower} kg next time.`;
      } else {
        repAdjustment = Math.max(-4, repAdjustment - repStepDown);
        summary = `-${repStepDown} rep${repStepDown > 1 ? 's' : ''} per set next time`;
        reason = `Avg RPE ${avgRpe.toFixed(1)} was high — trimming target to restore bar speed & form.`;
      }
    } else if (prof.unit === 'reps') {
      repAdjustment = Math.max(-4, repAdjustment - repStepDown);
      summary = `-${repStepDown} rep${repStepDown > 1 ? 's' : ''} per set next time`;
      reason = `Avg RPE ${avgRpe.toFixed(1)} was high — trimming target to restore bar speed & form.`;
    } else {
      holdAdjustmentSec = Math.max(-10, holdAdjustmentSec - 3);
      summary = `-3 s hold next time`;
      reason = `High strain (RPE ${avgRpe.toFixed(1)}) — shortening hold slightly next session.`;
    }
  }

  // Compute estimatedMaxReps & estimatedMaxHoldSec (blended 70/30, idempotent on same sessionId)
  const rirReserve = Math.max(0, 10 - avgRpe);
  const rawEstMaxReps = avgReps != null ? Number((avgReps + rirReserve).toFixed(1)) : null;
  const prevBaseEstReps = sameSession ? finiteNum(prevEx._baseEstMaxReps, null) : finiteNum(prevEx.estimatedMaxReps, null);
  const estimatedMaxReps = rawEstMaxReps != null
    ? (prevBaseEstReps != null ? Number((prevBaseEstReps * 0.7 + rawEstMaxReps * 0.3).toFixed(1)) : rawEstMaxReps)
    : finiteNum(prevEx.estimatedMaxReps, null);

  const rawEstMaxHold = avgHoldSec != null ? Math.round(avgHoldSec * (1 + 0.1 * rirReserve)) : null;
  const prevBaseEstHold = sameSession ? finiteNum(prevEx._baseEstMaxHoldSec, null) : finiteNum(prevEx.estimatedMaxHoldSec, null);
  const estimatedMaxHoldSec = rawEstMaxHold != null
    ? (prevBaseEstHold != null ? Math.round(prevBaseEstHold * 0.7 + rawEstMaxHold * 0.3) : rawEstMaxHold)
    : finiteNum(prevEx.estimatedMaxHoldSec, null);

  const plansUsed = [...new Set([
    ...(Array.isArray(prevEx.plansUsed) ? prevEx.plansUsed : []),
    ...(sessionPlanId ? [sessionPlanId] : []),
  ])];

  const completedCount = sameSession
    ? Math.max(1, finiteNum(prevEx.completedCount, 1))
    : finiteNum(prevEx.completedCount, 0) + 1;

  if (canPersistId) {
    nextExState[ex.id] = {
      exerciseId: ex.id,
      exerciseName: exName,
      pattern: prof.pattern || 'mobility',
      unit: prof.unit || 'reps',
      plansUsed,
      completedCount,
      lastSessionId: sessionId || prevEx.lastSessionId || null,
      lastDate: now,
      updatedAt: now,
      lastSets: validSets.length,
      lastAvgReps: avgReps ?? finiteNum(prevEx.lastAvgReps, null),
      lastMaxReps: maxReps || prevEx.lastMaxReps || null,
      lastAvgHoldSec: avgHoldSec ?? finiteNum(prevEx.lastAvgHoldSec, null),
      lastMaxHoldSec: maxHold || prevEx.lastMaxHoldSec || null,
      lastLoadKg: maxLoad ?? finiteNum(prevEx.lastLoadKg, null),
      lastAvgRpe: Number(avgRpe.toFixed(1)),
      lastTargetRpe: finiteNum(ex.targetRpe, null),
      lastSetLogs: validSets.slice(0, 8),
      estimatedMaxReps,
      estimatedMaxHoldSec,
      _baseEstMaxReps: prevBaseEstReps,
      _baseEstMaxHoldSec: prevBaseEstHold,
      _baseRepAdjustment: baseRepAdj,
      _baseHoldAdjustmentSec: baseHoldAdj,
      _baseLoadAdjustmentKg: baseLoadAdj,
      hadPain,
      repAdjustment,
      holdAdjustmentSec,
      loadAdjustmentKg,
      lastDirection: direction,
      lastSummary: summary,
      lastReason: reason,
    };
  }

  return {
    newPR,
    change: {
      exerciseId: ex.id,
      exerciseName: exName,
      direction,
      summary,
      reason,
    },
  };
}

export function recordExerciseLog(stateInput, payload = {}) {
  const state = migrateState({ adaptiveState: stateInput });
  const now = finiteNum(payload?.date, null) ?? Date.now();
  const nextPrs = { ...state.prs };
  const nextExState = { ...state.exerciseState };
  const sessionId = payload?.sessionId ? String(payload.sessionId) : `log-${now}`;
  const res = applyExerciseLogToState({
    nextExState,
    nextPrs,
    state,
    ex: {
      id: payload.exerciseId,
      name: payload.name,
      blockIdx: payload.blockIdx ?? 1,
      loadEquipment: payload.loadEquipment,
      availableLoadsKg: payload.availableLoadsKg,
      targetRpe: payload.targetRpe,
      sets: payload.sets,
    },
    now,
    sessionRpe: payload.sessionRpe ?? 7.0,
    sessionPlanId: payload.planId || null,
    sessionId,
  });

  const nextState = {
    ...state,
    prs: nextPrs,
    exerciseState: nextExState,
  };
  return {
    state: nextState,
    newPR: res?.newPR || null,
    change: res?.change || null,
  };
}

export function summarizeCompletedExercises(exerciseState = {}, limit = 12) {
  if (!exerciseState || typeof exerciseState !== 'object') return [];
  return Object.entries(exerciseState)
    .filter(([id, st]) => id && !(id in Object.prototype) && st && typeof st === 'object' && (st.completedCount > 0 || st.lastDate != null))
    .sort(([, a], [, b]) => Math.max(Number(b.lastDate || 0), Number(b.updatedAt || 0)) - Math.max(Number(a.lastDate || 0), Number(a.updatedAt || 0)))
    .slice(0, limit)
    .map(([id, st]) => ({
      id,
      name: st.exerciseName || getExerciseById(id)?.name || id,
      pattern: st.pattern || getExerciseProfile(id)?.pattern || 'mobility',
      completedCount: Number(st.completedCount || 0),
      lastAvgReps: st.lastAvgReps ?? null,
      lastAvgHoldSec: st.lastAvgHoldSec ?? null,
      lastLoadKg: st.lastLoadKg ?? null,
      lastAvgRpe: st.lastAvgRpe ?? null,
      estimatedMaxReps: st.estimatedMaxReps ?? null,
      estimatedMaxHoldSec: st.estimatedMaxHoldSec ?? null,
      lastDirection: st.lastDirection || 'hold',
    }));
}
export function recordCompletedSession(stateInput, sessionPayload) {
  const state = migrateState({ adaptiveState: stateInput });
  const rawDate = finiteNum(sessionPayload?.date, null);
  const now = rawDate != null && !Number.isNaN(new Date(rawDate).getTime()) ? rawDate : Date.now();
  const savedSession = normalizeSessionEntry(
    {
      ...sessionPayload,
      id: sessionPayload?.id || `sess-${now}-${state.sessions.length}`,
      date: now,
      origin: sessionPayload?.origin || 'athlete',
      rpeSource:
        sessionPayload?.rpeSource ||
        (sessionPayload?.sessionRpe != null ? 'athlete' : 'derived'),
    },
    state.sessions.length,
  );

  if (!savedSession) {
    throw new Error('Invalid session payload: requires valid plan, seconds >= 0, and date.');
  }

  const nextPrs = { ...state.prs };
  const nextExState = { ...state.exerciseState };
  const newPRs = [];
  const nextSessionChanges = [];
  let weightedEffortPoints = 0;
  let totalEffortWeightSum = 0;
  let loggedSetsCount = 0;
  let conditioningVolume = 0;

  for (const ex of savedSession.exercises) {
    if (!ex || typeof ex.id !== 'string' || !ex.id || !Array.isArray(ex.sets) || ex.sets.length === 0) continue;
    const prof = getExerciseProfile(ex.id) ?? { unit: 'reps', pattern: 'mobility', metabolicWeight: 1.0 };
    const catalogItem = getExerciseById(ex.id);
    const exName = ex.name || catalogItem?.name || ex.id;

    const validSets = ex.sets.filter(s => s && typeof s === 'object');
    if (!validSets.length) continue;

    const mw = prof.metabolicWeight ?? (prof.pattern === 'conditioning' ? 1.8 : 1.0);
    for (const st of validSets) {
      loggedSetsCount += 1;
      const r = finiteNum(st.reps, 0);
      const h = finiteNum(st.holdSec, 0);
      const pts = r * 2.5 + h;
      weightedEffortPoints += Math.max(10, pts) * mw;
      totalEffortWeightSum += mw;
      if (prof.pattern === 'conditioning' || prof.isExplosive) {
        conditioningVolume += r + Math.round(h / 2);
      }
    }

    const applied = applyExerciseLogToState({
      nextExState,
      nextPrs,
      state,
      ex,
      now,
      sessionRpe: savedSession.sessionRpe ?? 7.0,
      sessionPlanId: savedSession.plan || null,
      sessionId: savedSession.id,
    });
    if (applied?.newPR) newPRs.push(applied.newPR);
    if (applied?.change) nextSessionChanges.push(applied.change);
  }

  if (savedSession.roundsCompleted != null) {
    conditioningVolume += Math.round(savedSession.roundsCompleted * 10 + (savedSession.extraReps || 0));
  }
  if (savedSession.conditioningVolume == null) {
    savedSession.conditioningVolume = conditioningVolume;
  }
  if (savedSession.workDensity == null) {
    const mins = Math.max(1, savedSession.seconds / 60);
    savedSession.workDensity = Number((weightedEffortPoints / mins).toFixed(2));
  }
  if (savedSession.sweatScore == null) {
    const avgMw = loggedSetsCount > 0 ? totalEffortWeightSum / loggedSetsCount : (savedSession.variantId === 'conditioning' ? 1.7 : 1.0);
    const rpeFactor = ((savedSession.sessionRpe ?? 7) / 10) * 32;
    const pumpFactor = ((savedSession.pump ?? 3) / 5) * 14;
    const fmtBonus = savedSession.format === 'amrap' ? 16 : savedSession.format === 'emom' ? 13 : (savedSession.format === 'circuit' || savedSession.format === 'tabata' || savedSession.variantId === 'conditioning') ? 11 : 0;
    const densityFactor = Math.min(24, savedSession.workDensity * 1.4);
    savedSession.sweatScore = clamp(Math.round(avgMw * 16 + rpeFactor + pumpFactor + fmtBonus + densityFactor * 0.4), 5, 100);
  }

  // Benchmark / Circuit PR Scoring (AMRAP rounds+reps higher-is-better, For-Time finishSeconds lower-is-better)
  const isBenchmark = Boolean(savedSession.benchmarkId || savedSession.benchmarkName) ||
    (['circuit', 'amrap', 'emom', 'tabata'].includes(savedSession.format) && (savedSession.roundsCompleted != null || savedSession.finishSeconds != null));
  if (isBenchmark) {
    const benchSlug = (savedSession.benchmarkId || savedSession.benchmarkName || `${savedSession.plan}-${savedSession.format}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const benchKey = `benchmark:${benchSlug}`;
    const benchLabel = savedSession.benchmarkName || savedSession.benchmarkId || `${savedSession.plan} ${savedSession.format}`;
    const prevPR = nextPrs[benchKey] ?? null;

    if (savedSession.format === 'amrap' || (savedSession.roundsCompleted != null && !savedSession.finishSeconds)) {
      const rounds = Number(savedSession.roundsCompleted) || 0;
      const extraReps = Number(savedSession.extraReps) || 0;
      const score = Math.round(rounds * 1000 + extraReps);
      if (score > 0 && (!prevPR || score > prevPR.value)) {
        const pr = {
          exerciseId: benchKey,
          exerciseName: benchLabel,
          metric: 'amrap_score',
          value: score,
          previousValue: prevPR?.value ?? null,
          roundsCompleted: rounds,
          extraReps,
          unit: 'rounds',
          date: now,
          label: `${rounds} rds${extraReps ? ` + ${extraReps}` : ''}`,
        };
        nextPrs[benchKey] = pr;
        if (prevPR) newPRs.push(pr);
      }
    } else if (savedSession.finishSeconds > 0 &&
      (savedSession.targetRounds == null || savedSession.roundsCompleted == null || savedSession.roundsCompleted >= savedSession.targetRounds)) {
      if (!prevPR || savedSession.finishSeconds < prevPR.value) {
        const pr = {
          exerciseId: benchKey,
          exerciseName: benchLabel,
          metric: 'finishSec',
          value: savedSession.finishSeconds,
          previousValue: prevPR?.value ?? null,
          roundsCompleted: savedSession.roundsCompleted ?? savedSession.targetRounds ?? null,
          unit: 's',
          date: now,
          label: formatBenchmarkTime(savedSession.finishSeconds, savedSession.roundsCompleted ?? savedSession.targetRounds ?? null),
        };
        nextPrs[benchKey] = pr;
        if (prevPR) newPRs.push(pr);
      }
    }
  }

  const nextSessions = [...state.sessions, savedSession].sort((a, b) => a.date - b.date);

  // Auto-deload detection: 2+ consecutive recent sessions with RPE >= 9 or fatigue >= 4
  const recent2 = nextSessions.slice(-2);
  const autoDeloadTriggered = recent2.length === 2 &&
    recent2.every(s => (s.sessionRpe ?? 0) >= 9 || (s.fatigue ?? 0) >= 4);

  // Advance mesocycle progress
  const nextMesocycle = state?.mesocycle && typeof state.mesocycle === 'object'
    ? structuredClone(state.mesocycle)
    : generateMesocycle(state?.profile, nextSessions, now);
  const safeCurWeek = Array.isArray(nextMesocycle?.weeks) && nextMesocycle.weeks.length > 0
    ? resolveMesocycleCurrentWeek(nextMesocycle, now)
    : 1;
  if (nextMesocycle && typeof nextMesocycle === 'object') {
    nextMesocycle.currentWeek = safeCurWeek;
  }
  const weekObj = Array.isArray(nextMesocycle?.weeks)
    ? nextMesocycle.weeks[clamp(safeCurWeek - 1, 0, nextMesocycle.weeks.length - 1)]
    : null;
  if (weekObj && Array.isArray(weekObj.days)) {
    const openDay = weekObj.days.find(d => d && !d.isRest && !d.completedSessionId && d.planId === savedSession.plan)
      ?? weekObj.days.find(d => d && !d.isRest && !d.completedSessionId);
    if (openDay) openDay.completedSessionId = savedSession.id;

    const allDone = weekObj.days.filter(d => d && !d.isRest).every(d => Boolean(d.completedSessionId));
    if (allDone && safeCurWeek < nextMesocycle.weeks.length) {
      nextMesocycle.currentWeek = safeCurWeek + 1;
    }
  }
  if (autoDeloadTriggered && safeCurWeek < 5) {
    nextSessionChanges.unshift({
      exerciseId: null,
      exerciseName: 'Mesocycle Wave',
      direction: 'deload',
      summary: 'Auto-deload recommended',
      reason: 'Two consecutive high-fatigue sessions (RPE ≥ 9 or fatigue ≥ 4). Next session volume will drop ~35%.',
    });
  }

  const nextState = {
    ...state,
    mesocycle: nextMesocycle,
    sessions: nextSessions,
    prs: nextPrs,
    exerciseState: nextExState,
  };

  return {
    state: nextState,
    session: savedSession,
    newPRs,
    nextSessionChanges,
    autoDeloadTriggered,
  };
}

function getWeekStart(timestamp) {
  const d = new Date(timestamp);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d.getTime();
}

const GRIP_AXIS_EXERCISES = [
  { id: 'half_crimp', label: 'Half-Crimp', offset: 4, ids: new Set(['bm-max-hang', 'bm-rfd-pull', 'bm-density-hang', 'bm-repeaters', 'bm-min-edge', 'bm-center-edge', 'bm-offset-hang', 'bm-one-arm-hang', 'board-hang', 'bm-ramp-hang']) },
  { id: 'open_drag',  label: '3F Drag',    offset: 1, ids: new Set(['bm-3f-drag', 'bm-mono-hang', 'bm-one-arm-hang']) },
  { id: 'sloper',     label: 'Slopers',    offset: -3, ids: new Set(['bm-sloper-hang']) },
  { id: 'pocket_2f',  label: '2F Pockets', offset: -2, ids: new Set(['bm-pocket', 'bm-front2-pocket', 'bm-back2-pocket', 'bm-shallow-pocket']) },
  { id: 'pinch',      label: 'Pinch',      offset: 0, ids: new Set(['pinch-lift', 'pinch-hold', 'plate-pinch']) },
];

const HOLD_KEY_EXERCISES = {
  'jug': ['bm-ramp-hang', 'board-hang'],
  'deep-edge': ['bm-ramp-hang', 'bm-density-hang', 'board-hang', 'bm-max-hang'],
  'large-edge': ['bm-max-hang', 'bm-rfd-pull', 'bm-repeaters', 'board-hang'],
  'small-edge': ['bm-min-edge'],
  'center-top-edge': ['bm-center-edge', 'bm-one-arm-hang'],
  'center-bottom-edge': ['bm-center-edge', 'bm-one-arm-hang'],
  'center-edge': ['bm-center-edge', 'bm-one-arm-hang'],
  'center-edge-small': ['bm-center-edge', 'bm-one-arm-hang'],
  'sloper-35': ['bm-sloper-hang'],
  'sloper-45': ['bm-sloper-hang'],
  'sloper': ['bm-sloper-hang'],
  'sloper-22': ['bm-sloper-hang'],
  'sloper-steep': ['bm-sloper-hang'],
  'upper-incut-3f': ['bm-front2-pocket', 'bm-3f-drag'],
  'three-finger-pocket': ['bm-3f-drag'],
  'three-finger-small': ['bm-3f-drag'],
  'front-two-pocket': ['bm-front2-pocket'],
  'middle-two-pocket': ['bm-pocket'],
  'back-two-pocket': ['bm-back2-pocket'],
  'shallow-two-pocket': ['bm-shallow-pocket'],
  'offset-pair': ['bm-offset-hang'],
  'offset-sloper-edge': ['bm-offset-hang'],
  'mono-pocket': ['bm-mono-hang'],
  'mono-pocket-small': ['bm-mono-hang'],
};

export function getHoldStats(stateInput, boardHoldKey) {
  const state = migrateState({ adaptiveState: stateInput });
  const key = typeof boardHoldKey === 'string' && boardHoldKey.trim() ? boardHoldKey.trim() : 'large-edge';
  const matchIds = own(HOLD_KEY_EXERCISES, key) ?? (getExerciseById(key) ? [key] : ['bm-max-hang']);
  const matchSet = new Set(matchIds);

  let sessionsCount = 0;
  let bestLoadKg = null;
  let lastRpe = null;
  let lastDate = null;

  for (const s of state.sessions) {
    if (!Array.isArray(s.exercises)) continue;
    const matched = s.exercises.filter(ex => ex && matchSet.has(ex.id));
    if (!matched.length) continue;

    sessionsCount += 1;
    if (lastDate === null || s.date >= lastDate) {
      lastDate = s.date;
      const rpes = matched.flatMap(ex => (Array.isArray(ex.sets) ? ex.sets : []).map(st => Number(st?.rpe)).filter(Number.isFinite));
      lastRpe = rpes.length
        ? Number((rpes.reduce((a, b) => a + b, 0) / rpes.length).toFixed(1))
        : (Number.isFinite(s.sessionRpe) ? s.sessionRpe : lastRpe);
    }

    for (const ex of matched) {
      for (const st of Array.isArray(ex.sets) ? ex.sets : []) {
        if (!st || typeof st !== 'object') continue;
        const load = finiteNum(st.loadKg, null);
        if (load !== null) {
          if (bestLoadKg === null || load > bestLoadKg) bestLoadKg = roundHalf(load);
        }
      }
    }
  }

  const matchingExercises = matchIds
    .map(id => getExerciseById(id))
    .filter(Boolean)
    .map(item => ({ id: item.id, name: item.name, gear: item.gear }));

  return {
    holdKey: key,
    sessions: sessionsCount,
    bestLoadKg,
    lastRpe,
    lastDate,
    matchingExercises,
  };
}

function computeGripProfile(state) {
  const { profile, sessions } = state;
  const gIdx = Math.max(0, climbingGrades.findIndex(g => g.id === profile.climbingGrade));
  // Smooth baseline seeded from climbingGrade (6a -> ~42, 7a -> ~60, 8c -> ~86)
  const gradeBase = Math.round(42 + (gIdx / Math.max(1, climbingGrades.length - 1)) * 44);
  const bw = profile.benchmarks.bodyweightKg || 70;
  const maxHangBonus = profile.benchmarks.maxHang10sAddedKg > 0
    ? Math.min(12, Math.round((profile.benchmarks.maxHang10sAddedKg / bw) * 20))
    : 0;

  const axes = GRIP_AXIS_EXERCISES.map(axis => {
    let axisSessions = 0;
    let bestLoadKg = null;
    let totalCleanSets = 0;

    for (const s of sessions) {
      if (!Array.isArray(s.exercises)) continue;
      const matched = s.exercises.filter(ex => ex && axis.ids.has(ex.id));
      if (!matched.length) continue;
      axisSessions += 1;
      for (const ex of matched) {
        for (const st of Array.isArray(ex.sets) ? ex.sets : []) {
          if (!st || typeof st !== 'object') continue;
          if (st.quality !== 'pain') totalCleanSets += 1;
          const load = finiteNum(st.loadKg, null);
          if (load !== null) {
            if (bestLoadKg === null || load > bestLoadKg) bestLoadKg = roundHalf(load);
          }
        }
      }
    }

    const loadBonus = bestLoadKg != null && bestLoadKg > 0
      ? Math.min(18, Math.round((bestLoadKg / bw) * 28))
      : 0;
    const volumeBonus = Math.min(14, axisSessions * 3 + Math.floor(totalCleanSets / 4));
    const benchmarkBoost = (axis.id === 'half_crimp' || axis.id === 'open_drag') ? maxHangBonus : 0;
    const score = clamp(gradeBase + axis.offset + Math.max(loadBonus, benchmarkBoost) + volumeBonus, 15, 100);

    return {
      id: axis.id,
      label: axis.label,
      score,
      bestLoadKg,
      sessions: axisSessions,
    };
  });

  return { axes };
}

export function computeAnalytics(stateInput, now = Date.now()) {
  const state = migrateState({ adaptiveState: stateInput });
  const { sessions, profile, prs, exerciseState } = state;

  const totalSessions = sessions.length;
  const totalMinutes = Math.round(sessions.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60);

  const thisWeekStart = getWeekStart(now);
  const sessionsThisWeek = sessions.filter(s => s.date >= thisWeekStart).length;
  const weeklyGoal = profile.weeklyFrequency || 3;
  const adherencePct = Math.min(100, Math.round((sessionsThisWeek / weeklyGoal) * 100));

  // Consecutive active weeks streak
  const weekBuckets = new Set(sessions.map(s => getWeekStart(s.date)));
  let currentStreakWeeks = 0;
  let cursor = thisWeekStart;
  if (!weekBuckets.has(cursor)) cursor -= 7 * DAY_MS;
  while (weekBuckets.has(cursor)) {
    currentStreakWeeks += 1;
    cursor -= 7 * DAY_MS;
  }

  const rpeEntries = sessions.map(s => s.sessionRpe).filter(Number.isFinite);
  const avgSessionRpe = rpeEntries.length
    ? Number((rpeEntries.reduce((a, b) => a + b, 0) / rpeEntries.length).toFixed(1))
    : null;

  const readinessEntries = sessions.map(s => s.readiness?.score).filter(Number.isFinite);
  const avgReadiness = readinessEntries.length
    ? Math.round(readinessEntries.reduce((a, b) => a + b, 0) / readinessEntries.length)
    : null;

  // Strength trend (normalized index starting around 100)
  const bw = profile.benchmarks.bodyweightKg || 70;
  const strengthTrend = sessions.slice(-16).map((s, idx) => {
    let perfPoints = 0;
    let setCount = 0;
    let e1rmSum = 0;
    let e1rmCount = 0;
    for (const ex of Array.isArray(s.exercises) ? s.exercises : []) {
      if (!ex || typeof ex !== 'object') continue;
      for (const st of Array.isArray(ex.sets) ? ex.sets : []) {
        if (!st || typeof st !== 'object') continue;
        setCount += 1;
        const reps = Number(st.reps) || 0;
        const hold = Number(st.holdSec) || 0;
        const load = Number.isFinite(Number(st.loadKg)) ? Number(st.loadKg) : 0;
        perfPoints += reps * 1.5 + hold * 0.6 + Math.max(0, load) * 2.5;
        if (reps > 0) {
          e1rmSum += estimateE1RM(bw + load, reps);
          e1rmCount += 1;
        }
      }
    }
    const index = setCount > 0
      ? Math.round(80 + Math.min(60, perfPoints / Math.max(1, setCount)))
      : Math.round(90 + Math.min(25, (s.seconds || 0) / 120));
    const d = new Date(s.date);
    return {
      date: s.date,
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      index,
      e1rmAvg: e1rmCount > 0 ? roundHalf(e1rmSum / e1rmCount) : null,
      plan: s.plan,
    };
  });

  // Weekly volume for last 8 weeks
  const weeklyVolume = [];
  for (let w = 7; w >= 0; w--) {
    const start = thisWeekStart - w * 7 * DAY_MS;
    const end = start + 7 * DAY_MS;
    const inWeek = sessions.filter(s => s.date >= start && s.date < end);
    const d = new Date(start);
    const totalSets = inWeek.reduce(
      (sum, s) => sum + (Array.isArray(s.exercises) ? s.exercises : []).reduce((es, ex) => es + (Array.isArray(ex?.sets) ? ex.sets.length : 0), 0),
      0,
    );
    const wRpes = inWeek.map(s => s.sessionRpe).filter(Number.isFinite);
    weeklyVolume.push({
      weekLabel: `${d.getMonth() + 1}/${d.getDate()}`,
      sessions: inWeek.length,
      minutes: Math.round(inWeek.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60),
      totalSets,
      avgRpe: wRpes.length ? Number((wRpes.reduce((a, b) => a + b, 0) / wRpes.length).toFixed(1)) : null,
    });
  }

  // Readiness vs performance correlation
  const readinessCorrelation = sessions
    .filter(s => Number.isFinite(s.readiness?.score))
    .slice(-16)
    .map(s => {
      const setsLogged = (Array.isArray(s.exercises) ? s.exercises : []).reduce((n, ex) => n + (Array.isArray(ex?.sets) ? ex.sets.length : 0), 0);
      const rpe = s.sessionRpe ?? 7;
      const performanceScore = clamp(Math.round(60 + setsLogged * 2.2 - Math.max(0, rpe - 8) * 6), 20, 100);
      return {
        date: s.date,
        readiness: s.readiness.score,
        performanceScore,
        sessionRpe: rpe,
        plan: s.plan,
      };
    });

  // Movement pattern balance
  const patternCounts = Object.create(null);
  let totalPatternSets = 0;
  for (const s of sessions.slice(-20)) {
    for (const ex of Array.isArray(s.exercises) ? s.exercises : []) {
      if (!ex || typeof ex !== 'object') continue;
      const pat = (typeof ex.pattern === 'string' && ex.pattern !== '__proto__' ? ex.pattern : null)
        || getExerciseProfile(ex.id)?.pattern
        || 'mobility';
      const cnt = Array.isArray(ex.sets) ? ex.sets.length : 1;
      patternCounts[pat] = (own(patternCounts, pat) || 0) + cnt;
      totalPatternSets += cnt;
    }
  }
  const patternBalance = MOVEMENT_PATTERNS.map(({ id, label }) => {
    const sets = own(patternCounts, id) || 0;
    return {
      pattern: id,
      label,
      sets,
      pct: totalPatternSets > 0 ? Math.round((sets / totalPatternSets) * 100) : 0,
    };
  }).filter(p => p.sets > 0);

  // PR Wall
  const prWall = Object.entries(prs)
    .filter(([k, p]) => !(k in Object.prototype) && p && typeof p === 'object' && !Array.isArray(p))
    .map(([, p]) => p)
    .sort((a, b) => (b.date || 0) - (a.date || 0));

  // Recovery status & local zone fatigue (decays over 72 hours)
  const zoneFatigue = Object.fromEntries(BODY_ZONES.map(z => [z.id, 0]));
  const last7d = sessions.filter(s => (now - s.date) >= 0 && (now - s.date) <= 7 * DAY_MS);
  const fingerSessionsLast7d = last7d.filter(isFingerSession).length;

  for (const s of last7d) {
    const hoursAgo = (now - s.date) / (60 * 60 * 1000);
    if (hoursAgo > 72) continue;
    const decay = Math.max(0, 1 - hoursAgo / 72);
    const strain = ((s.sessionRpe ?? 7) / 10) * decay;

    for (const tag of s.sorenessTags || []) {
      if (own(zoneFatigue, tag) !== undefined) {
        zoneFatigue[tag] = Math.min(100, Math.round(zoneFatigue[tag] + 45 * decay));
      }
    }
    for (const ex of s.exercises || []) {
      const prof = getExerciseProfile(ex?.id);
      if (!prof) continue;
      const setBoost = Math.min(1.5, (ex.sets?.length || 2) / 3);
      for (const z of prof.stressZones) {
        if (own(zoneFatigue, z) !== undefined) {
          zoneFatigue[z] = Math.min(100, Math.round(zoneFatigue[z] + 22 * strain * setBoost));
        }
      }
    }
  }

  const maxZoneFatigue = Math.max(0, ...Object.values(zoneFatigue));
  const overallRecovery = maxZoneFatigue >= 65 ? 'fatigued' : maxZoneFatigue >= 35 ? 'recovering' : 'fresh';

  // Next adaptation preview from exerciseState
  const nextAdaptationPreview = Object.entries(exerciseState)
    .filter(([, st]) => st && st.lastDirection && st.lastDirection !== 'hold')
    .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
    .slice(0, 6)
    .map(([exerciseId, st]) => ({
      exerciseId,
      exerciseName: getExerciseById(exerciseId)?.name || exerciseId,
      direction: st.lastDirection,
      summary: st.lastSummary,
      reason: st.lastReason,
    }));

  const sweatScores = sessions.map(s => s.sweatScore).filter(Number.isFinite);
  const workDensities = sessions.map(s => s.workDensity).filter(Number.isFinite);
  const condSessions7d = last7d.filter(
    s => s.variantId === 'conditioning' || ['circuit', 'emom', 'amrap', 'tabata'].includes(s.format) || (s.sweatScore ?? 0) >= 60,
  );
  const sweatSummary = {
    avgSweatScore: sweatScores.length ? Math.round(sweatScores.reduce((a, b) => a + b, 0) / sweatScores.length) : null,
    peakSweatScore: sweatScores.length ? Math.max(...sweatScores) : null,
    avgWorkDensity: workDensities.length ? Number((workDensities.reduce((a, b) => a + b, 0) / workDensities.length).toFixed(2)) : null,
    conditioningSessions7d: condSessions7d.length,
    conditioningMinutes7d: Math.round(condSessions7d.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60),
    benchmarkPRs: prWall.filter(p => p.metric === 'finishSec' || p.metric === 'amrap_score'),
  };

  const multiSystemLoad = computeMultiSystemLoadModel(sessions, now);
  const capacityEstimates = estimateAthleteCapacityState(sessions, profile, now);
  const tier = mapExperienceToScienceTier(profile.experience, profile.climbingGrade);
  const muscleVolumeStatus = computeMuscleVolumeAndRecovery(sessions, [], tier, getExerciseMetadata, now);

  return {
    summary: {
      totalSessions,
      totalMinutes,
      sessionsThisWeek,
      weeklyGoal,
      adherencePct,
      currentStreakWeeks,
      avgSessionRpe,
      avgReadiness,
    },
    strengthTrend,
    weeklyVolume,
    readinessCorrelation,
    patternBalance,
    prWall,
    recoveryStatus: {
      overall: overallRecovery,
      fingerSessionsLast7d,
      fingerCap: 2,
      zoneFatigue,
    },
    nextAdaptationPreview,
    gripProfile: computeGripProfile(state),
    sweatSummary,
    multiSystemLoad,
    capacityEstimates,
    muscleVolumeStatus,
  };
}

export function computeDashboardStats(stateInput, { timeframe = '30d', now = Date.now() } = {}) {
  const tf = timeframe === '7d' || timeframe === '30d' || timeframe === 'all' ? timeframe : '30d';
  const state = migrateState({ adaptiveState: stateInput });
  const fullAnalytics = computeAnalytics(state, now);
  const sessions = state.sessions || [];

  const rangeMs = tf === '7d' ? 7 * DAY_MS : tf === '30d' ? 30 * DAY_MS : null;
  const cutoff = rangeMs ? now - rangeMs : 0;
  const prevCutoff = rangeMs ? now - 2 * rangeMs : null;

  const inRange = rangeMs
    ? sessions.filter(s => (s.date || 0) >= cutoff && (s.date || 0) <= now)
    : sessions;
  const inPrevRange = rangeMs
    ? sessions.filter(s => (s.date || 0) >= prevCutoff && (s.date || 0) < cutoff)
    : [];

  const workoutsCount = inRange.length;
  const prevWorkoutsCount = inPrevRange.length;
  const workoutsDelta = rangeMs ? workoutsCount - prevWorkoutsCount : null;

  const minutesTotal = Math.round(inRange.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60);
  const prevMinutesTotal = Math.round(inPrevRange.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60);
  const minutesDelta = rangeMs ? minutesTotal - prevMinutesTotal : null;

  // Strength delta across timeframe
  const trendInRange = rangeMs
    ? fullAnalytics.strengthTrend.filter(pt => (pt.date || 0) >= cutoff)
    : fullAnalytics.strengthTrend;
  let strengthDeltaPct = null;
  let strengthStatus = 'Building baseline';
  if (trendInRange.length >= 2) {
    const first = trendInRange[0].index;
    const last = trendInRange[trendInRange.length - 1].index;
    if (first > 0) {
      strengthDeltaPct = Math.round(((last - first) / first) * 100);
      strengthStatus = strengthDeltaPct > 2 ? 'Improving' : strengthDeltaPct < -2 ? 'Easing / Deload' : 'Steady';
    }
  } else if (workoutsCount > 0) {
    strengthStatus = 'Baseline logged';
  }

  // Discipline mix in selected timeframe
  const planCounts = Object.create(null);
  for (const s of inRange) {
    const p = typeof s.plan === 'string' && s.plan !== '__proto__' ? s.plan : 'cali';
    if (!planCounts[p]) planCounts[p] = { plan: p, sessions: 0, minutes: 0 };
    planCounts[p].sessions += 1;
    planCounts[p].minutes += Math.round((s.seconds || 0) / 60);
  }
  const disciplineMix = Object.values(planCounts)
    .map(d => ({
      ...d,
      pct: workoutsCount > 0 ? Math.round((d.sessions / workoutsCount) * 100) : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions);

  // Simplified daily activity for last 14 days
  const dailyActivity = [];
  const todayMidnight = new Date(now);
  todayMidnight.setHours(0, 0, 0, 0);
  const dayStartMs = todayMidnight.getTime();
  for (let d = 13; d >= 0; d--) {
    const start = dayStartMs - d * DAY_MS;
    const end = start + DAY_MS;
    const daySessions = sessions.filter(s => s.date >= start && s.date < end);
    const dt = new Date(start);
    dailyActivity.push({
      label: dt.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 1),
      dateLabel: `${dt.getMonth() + 1}/${dt.getDate()}`,
      sessions: daySessions.length,
      minutes: Math.round(daySessions.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60),
    });
  }

  // Plain-language summary
  const s = fullAnalytics.summary;
  const rec = fullAnalytics.recoveryStatus;
  let headline = 'Ready to start your first workout';
  if (workoutsCount > 0) {
    headline = rec.overall === 'fatigued'
      ? 'Great consistency — prioritize recovery next'
      : s.adherencePct >= 100
        ? 'On track — weekly goal achieved'
        : `${workoutsCount} workout${workoutsCount === 1 ? '' : 's'} logged`;
  }

  return {
    timeframe: tf,
    kpis: {
      workoutsCount,
      workoutsDelta,
      minutesTotal,
      minutesDelta,
      sessionsThisWeek: s.sessionsThisWeek,
      weeklyGoal: s.weeklyGoal,
      adherencePct: s.adherencePct,
      currentStreakWeeks: s.currentStreakWeeks,
      strengthDeltaPct,
      strengthStatus,
      avgSessionRpe: s.avgSessionRpe,
      overallRecovery: rec.overall,
    },
    disciplineMix,
    dailyActivity,
    recentSessions: inRange.slice(-15).reverse(),
    plainLanguageSummary: {
      headline,
    },
    multiSystemLoad: fullAnalytics.multiSystemLoad,
    capacityEstimates: fullAnalytics.capacityEstimates,
    muscleVolumeStatus: fullAnalytics.muscleVolumeStatus,
    fullAnalytics,
  };
}
