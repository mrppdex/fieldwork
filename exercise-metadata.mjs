// Biomechanical & sports-science metadata for all 150 built-in Fieldwork exercises plus 10 mocap overlay exercises (160 total).
// Zero-dependency browser + Node ES module.

export const CANONICAL_MUSCLES = Object.freeze([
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
]);

export const EXERCISE_TIERS = Object.freeze([
  'foundation',
  'intermediate',
  'advanced',
  'elite',
]);

export const BODY_REGIONS = Object.freeze(['upper', 'lower', 'core', 'full']);

export const PRIMARY_STIMULI = Object.freeze([
  'max_strength',
  'power_rfd',
  'hypertrophy',
  'strength_endurance',
  'plyometric_reactive',
  'mobility_skill',
]);

const VALID_MUSCLE_SET = new Set(CANONICAL_MUSCLES);
const VALID_TIER_SET = new Set(EXERCISE_TIERS);
const VALID_REGION_SET = new Set(BODY_REGIONS);
const VALID_STIMULUS_SET = new Set(PRIMARY_STIMULI);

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

function tierFromDifficulty(d) {
  if (d <= 3) return 'foundation';
  if (d <= 6) return 'intermediate';
  if (d <= 8) return 'advanced';
  return 'elite';
}

/**
 * Compact tuple constructor:
 * [difficulty, skillComplexity, bodyRegion, primaryMuscles, secondaryMuscles,
 *  cnsDemand, eccentricLoad, tendonLoad, recoveryHours, sfr, primaryStimulus,
 *  unit, optMin, optMax, rirMin, rirMax, minRestSec, maxSets, gear, stressZones, regressions, progressions]
 */
function buildMeta([
  difficulty,
  skillComplexity,
  bodyRegion,
  primaryMuscles,
  secondaryMuscles,
  cnsDemand,
  eccentricLoad,
  tendonLoad,
  recoveryHours,
  stimulusToFatigueRatio,
  primaryStimulus,
  unit,
  optMin,
  optMax,
  rirMin,
  rirMax,
  minRestSec,
  maxSets,
]) {
  return Object.freeze({
    difficulty,
    skillComplexity,
    tier: tierFromDifficulty(difficulty),
    bodyRegion,
    primaryMuscles: Object.freeze([...primaryMuscles]),
    secondaryMuscles: Object.freeze([...secondaryMuscles]),
    cnsDemand,
    eccentricLoad,
    tendonLoad,
    recoveryHours,
    stimulusToFatigueRatio,
    primaryStimulus,
    doseEnvelope: Object.freeze({
      unit,
      optimalRange: Object.freeze([optMin, optMax]),
      rirRange: Object.freeze([rirMin, rirMax]),
      minRestSec,
      maxSets,
    }),
  });
}

// Embedded gear & fallback ladder info so resolveProgressionStep works even if
// callers omit `profiles`, while honoring custom `profiles` when provided.
const INTERNAL_GEAR_MAP = {
  'bm-3f-drag': 'Beastmaker 1000',
  'bm-back2-pocket': 'Beastmaker 1000',
  'bm-center-edge': 'Beastmaker 1000',
  'bm-density-hang': 'Beastmaker 1000',
  'bm-front2-pocket': 'Beastmaker 1000',
  'bm-max-hang': 'Beastmaker 1000',
  'bm-rfd-pull': 'Beastmaker 1000',
  'bm-min-edge': 'Beastmaker 1000',
  'bm-mono-hang': 'Beastmaker 1000',
  'bm-offset-hang': 'Beastmaker 1000',
  'bm-one-arm-hang': 'Beastmaker 1000',
  'bm-pocket': 'Beastmaker 1000',
  'bm-ramp-hang': 'Beastmaker 1000',
  'bm-repeaters': 'Beastmaker 1000',
  'bm-shallow-pocket': 'Beastmaker 1000',
  'bm-sloper-hang': 'Beastmaker 1000',
  'board-hang': 'Beastmaker 1000',
  'pinch-hold': 'Pinch block',
  'pinch-lift': 'Pinch block',
  'plate-pinch': 'Pinch block',
  'band-row': 'Resistance band',
  'alternating-one-arm-hang': 'Pull-up bar',
  'archer-pull-up': 'Pull-up bar',
  'bar-dip': 'Pull-up bar',
  'chin-up': 'Pull-up bar',
  'explosive-pull-up': 'Pull-up bar',
  'frenchies': 'Pull-up bar',
  'hanging-knee-to-bar': 'Pull-up bar',
  'lock-off-pull-up': 'Pull-up bar',
  'recruitment-pull': 'Pull-up bar',
  'scapular-pull-up': 'Pull-up bar',
  'strict-pull-up': 'Pull-up bar',
  'wall-handstand': 'Clear wall',
  'wall-handstand-shift': 'Clear wall',
  'wall-hspu': 'Clear wall',
  'wall-lat-stretch': 'Clear wall',
  'db-floor-press': 'Dumbbells',
  'db-row': 'Dumbbells',
  'db-split-squat': 'Dumbbells',
  'dumbbell-crunch': 'Dumbbells',
  'plate-goblet-squat': 'Weight plates',
  'plate-halo': 'Weight plates',
  'plate-sit-up': 'Weight plates',
  'kb-goblet-squat': 'Kettlebells',
  'kb-rdl': 'Kettlebells',
  'kb-row': 'Kettlebells',
  'kb-swing': 'Kettlebells',
  'pulley-cable-row': 'Pulley + bar',
  'pulley-lat-pulldown': 'Pulley + bar',
  'bench-dip': 'Training bench',
  'bench-dragon-flag': 'Training bench',
  'bench-hip-thrust': 'Training bench',
  'bench-reverse-crunch': 'Training bench',
  'db-bench-press': 'Training bench',
  'db-chest-supported-row': 'Training bench',
  'db-incline-press': 'Training bench',
  'decline-bench-crunch': 'Training bench',
  'box-bulgarian-split-squat': 'Plyo box (40×50×60 cm)',
  'box-decline-push-up': 'Plyo box (40×50×60 cm)',
  'box-depth-drop': 'Plyo box (40×50×60 cm)',
  'box-dip': 'Plyo box (40×50×60 cm)',
  'box-incline-push-up': 'Plyo box (40×50×60 cm)',
  'box-jump': 'Plyo box (40×50×60 cm)',
  'box-lateral-step-over': 'Plyo box (40×50×60 cm)',
  'box-squat': 'Plyo box (40×50×60 cm)',
  'box-step-up': 'Plyo box (40×50×60 cm)',
  'tibialis-raise': 'Clear wall',
  'bent-knee-soleus-hold': 'Clear wall',
  'pallof-press': 'Resistance band',
  'banded-glute-bridge': 'Resistance band',
  'band-external-rotation': 'Resistance band',
  'banded-monster-walk': 'Resistance band',
  'wrist-extensor-curl': 'Dumbbells',
};

const INTERNAL_LADDERS = {
  'march-reach': { stressZones: ['ankles_calves'], regressions: [], progressions: ['step-jack'] },
  'wrist-rock': { stressZones: ['wrists'], regressions: ['forearm-release'], progressions: [] },
  'scapular-push-up': { stressZones: ['wrists', 'shoulders'], regressions: ['arm-circles'], progressions: ['push-up'] },
  'ankle-rock': { stressZones: ['ankles_calves'], regressions: ['standing-knee-hug'], progressions: [] },
  'arm-circles': { stressZones: ['shoulders'], regressions: [], progressions: [] },
  'standing-knee-hug': { stressZones: ['hips'], regressions: [], progressions: [] },
  'good-morning': { stressZones: ['lower_back', 'hips'], regressions: ['single-leg-bridge'], progressions: ['single-leg-deadlift'] },
  'step-jack': { stressZones: ['shoulders', 'ankles_calves'], regressions: ['march-reach'], progressions: ['jumping-jack', 'step-back-burpee'] },
  'board-hang': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['forearm-release'], progressions: ['bm-density-hang', 'bm-max-hang'] },
  'bm-ramp-hang': { stressZones: ['fingers', 'wrists'], regressions: ['forearm-release'], progressions: ['bm-density-hang', 'bm-max-hang'] },
  'bm-max-hang': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['bm-density-hang', 'board-hang'], progressions: ['bm-min-edge'] },
  'bm-rfd-pull': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['bm-density-hang', 'board-hang'], progressions: ['bm-max-hang'] },
  'bm-density-hang': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['board-hang', 'bm-ramp-hang'], progressions: ['bm-repeaters', 'bm-max-hang'] },
  'bm-repeaters': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-density-hang', 'board-hang'], progressions: ['bm-max-hang'] },
  'bm-min-edge': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-max-hang', 'board-hang'], progressions: ['bm-one-arm-hang'] },
  'bm-pocket': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-front2-pocket', 'board-hang'], progressions: ['bm-shallow-pocket'] },
  'bm-3f-drag': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['board-hang'], progressions: ['bm-max-hang', 'bm-one-arm-hang'] },
  'bm-sloper-hang': { stressZones: ['fingers', 'wrists', 'shoulders'], regressions: ['board-hang'], progressions: ['bm-max-hang'] },
  'bm-front2-pocket': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-3f-drag', 'board-hang'], progressions: ['bm-pocket', 'bm-shallow-pocket'] },
  'bm-back2-pocket': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-front2-pocket', 'bm-3f-drag'], progressions: ['bm-shallow-pocket'] },
  'bm-shallow-pocket': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-pocket', 'bm-front2-pocket'], progressions: ['bm-mono-hang'] },
  'bm-center-edge': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['bm-max-hang', 'board-hang'], progressions: ['bm-min-edge', 'bm-one-arm-hang'] },
  'bm-offset-hang': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['bm-max-hang'], progressions: ['bm-one-arm-hang'] },
  'bm-one-arm-hang': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['bm-offset-hang', 'bm-max-hang'], progressions: [] },
  'bm-mono-hang': { stressZones: ['fingers', 'wrists', 'elbows'], regressions: ['bm-shallow-pocket', 'bm-pocket'], progressions: [] },
  'pinch-lift': { stressZones: ['fingers', 'wrists'], regressions: ['plate-pinch'], progressions: [] },
  'pinch-hold': { stressZones: ['fingers', 'wrists'], regressions: ['plate-pinch'], progressions: ['pinch-lift'] },
  'plate-pinch': { stressZones: ['fingers', 'wrists'], regressions: ['forearm-release'], progressions: ['pinch-lift'] },
  'prone-w-pull': { stressZones: ['upper_back', 'shoulders'], regressions: ['prone-t-raise'], progressions: ['band-row', 'scapular-pull-up'] },
  'prone-t-raise': { stressZones: ['upper_back', 'shoulders'], regressions: ['arm-circles'], progressions: ['prone-w-pull'] },
  'band-row': { stressZones: ['upper_back', 'elbows', 'shoulders'], regressions: ['prone-w-pull'], progressions: ['scapular-pull-up', 'strict-pull-up'] },
  'scapular-pull-up': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['band-row', 'prone-w-pull'], progressions: ['strict-pull-up'] },
  'strict-pull-up': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['scapular-pull-up', 'band-row', 'prone-w-pull'], progressions: ['lock-off-pull-up', 'explosive-pull-up', 'archer-pull-up'] },
  'recruitment-pull': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['strict-pull-up', 'band-row'], progressions: ['archer-pull-up'] },
  'lock-off-pull-up': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['strict-pull-up', 'band-row'], progressions: ['frenchies', 'archer-pull-up'] },
  'frenchies': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['lock-off-pull-up', 'strict-pull-up'], progressions: ['archer-pull-up'] },
  'explosive-pull-up': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['strict-pull-up', 'band-row'], progressions: ['recruitment-pull', 'archer-pull-up'] },
  'archer-pull-up': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['lock-off-pull-up', 'strict-pull-up'], progressions: [] },
  'push-up': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['scapular-push-up'], progressions: ['tempo-push-up', 'pike-push-up'] },
  'tempo-push-up': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['push-up', 'scapular-push-up'], progressions: ['archer-push-up', 'pseudo-planche-push-up'] },
  'pike-push-up': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['push-up', 'scapular-push-up'], progressions: ['wall-hspu', 'wall-handstand'] },
  'archer-push-up': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['tempo-push-up', 'push-up'], progressions: ['pseudo-planche-push-up'] },
  'pseudo-planche-push-up': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['archer-push-up', 'tempo-push-up'], progressions: ['wall-hspu'] },
  'bar-dip': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['tempo-push-up', 'push-up'], progressions: ['wall-hspu'] },
  'wall-hspu': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['pike-push-up', 'wall-handstand'], progressions: [] },
  'bodyweight-squat': { stressZones: ['knees', 'hips'], regressions: ['single-leg-bridge'], progressions: ['reverse-lunge', 'split-squat', 'jump-squat'] },
  'reverse-lunge': { stressZones: ['knees', 'hips'], regressions: ['bodyweight-squat'], progressions: ['split-squat'] },
  'split-squat': { stressZones: ['knees', 'hips'], regressions: ['reverse-lunge', 'bodyweight-squat'], progressions: ['bulgarian-split-squat', 'jump-lunge'] },
  'lateral-lunge': { stressZones: ['knees', 'hips'], regressions: ['bodyweight-squat'], progressions: ['split-squat', 'skater-bound'] },
  'bulgarian-split-squat': { stressZones: ['knees', 'hips', 'ankles_calves'], regressions: ['split-squat', 'reverse-lunge'], progressions: ['pistol-squat'] },
  'pistol-squat': { stressZones: ['knees', 'hips', 'ankles_calves'], regressions: ['bulgarian-split-squat', 'split-squat'], progressions: [] },
  'jump-squat': { stressZones: ['knees', 'hips', 'ankles_calves'], regressions: ['bodyweight-squat', 'split-squat'], progressions: ['jump-lunge'] },
  'jump-lunge': { stressZones: ['knees', 'hips', 'ankles_calves'], regressions: ['split-squat', 'reverse-lunge'], progressions: [] },
  'single-leg-bridge': { stressZones: ['hips'], regressions: ['side-lying-hip-abduction'], progressions: ['hamstring-walkout', 'single-leg-deadlift'] },
  'single-leg-deadlift': { stressZones: ['hips', 'lower_back', 'ankles_calves'], regressions: ['single-leg-bridge'], progressions: ['nordic-hamstring'] },
  'hamstring-walkout': { stressZones: ['hips', 'knees'], regressions: ['single-leg-bridge'], progressions: ['single-leg-deadlift', 'nordic-hamstring'] },
  'side-lying-hip-abduction': { stressZones: ['hips'], regressions: [], progressions: ['single-leg-bridge', 'copenhagen-plank'] },
  'nordic-hamstring': { stressZones: ['hips', 'knees', 'lower_back'], regressions: ['hamstring-walkout', 'single-leg-deadlift'], progressions: [] },
  'calf-raise': { stressZones: ['ankles_calves'], regressions: ['bent-knee-calf-raise'], progressions: ['pogo-hop'] },
  'bent-knee-calf-raise': { stressZones: ['ankles_calves'], regressions: ['ankle-rock'], progressions: ['calf-raise'] },
  'single-leg-pogo': { stressZones: ['ankles_calves', 'knees'], regressions: ['pogo-hop', 'calf-raise'], progressions: [] },
  'dead-bug': { stressZones: ['lower_back'], regressions: [], progressions: ['tuck-hollow-hold', 'v-up'] },
  'bird-dog': { stressZones: ['lower_back', 'wrists'], regressions: ['dead-bug'], progressions: ['forearm-plank'] },
  'side-plank': { stressZones: ['shoulders', 'lower_back'], regressions: ['dead-bug'], progressions: ['copenhagen-plank', 'hardstyle-plank'] },
  'copenhagen-plank': { stressZones: ['hips', 'shoulders', 'knees'], regressions: ['side-plank', 'side-lying-hip-abduction'], progressions: [] },
  'tuck-hollow-hold': { stressZones: ['lower_back'], regressions: ['dead-bug'], progressions: ['v-up', 'l-sit-hold', 'hardstyle-plank'] },
  'forearm-plank': { stressZones: ['shoulders', 'lower_back'], regressions: ['dead-bug'], progressions: ['hardstyle-plank'] },
  'hardstyle-plank': { stressZones: ['shoulders', 'lower_back'], regressions: ['forearm-plank', 'dead-bug'], progressions: ['l-sit-hold'] },
  'v-up': { stressZones: ['lower_back', 'hips'], regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['bench-dragon-flag'] },
  'l-sit-hold': { stressZones: ['wrists', 'shoulders', 'hips'], regressions: ['tuck-hollow-hold', 'hardstyle-plank'], progressions: ['bench-dragon-flag'] },
  'hanging-knee-to-bar': { stressZones: ['fingers', 'shoulders', 'lower_back'], regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['bench-dragon-flag'] },
  'bear-weight-shift': { stressZones: ['wrists', 'shoulders'], regressions: ['wrist-rock'], progressions: ['pike-shoulder-tap'] },
  'pike-shoulder-tap': { stressZones: ['wrists', 'shoulders'], regressions: ['bear-weight-shift'], progressions: ['wall-handstand'] },
  'wall-handstand': { stressZones: ['wrists', 'shoulders'], regressions: ['pike-shoulder-tap', 'bear-weight-shift'], progressions: ['wall-handstand-shift', 'wall-hspu'] },
  'wall-handstand-shift': { stressZones: ['wrists', 'shoulders'], regressions: ['wall-handstand', 'pike-shoulder-tap'], progressions: ['handstand-step'] },
  'handstand-step': { stressZones: ['wrists', 'shoulders'], regressions: ['wall-handstand-shift', 'wall-handstand'], progressions: [] },
  'slow-mountain-climber': { stressZones: ['wrists', 'shoulders'], regressions: ['dead-bug'], progressions: ['mountain-climber-sprint', 'step-back-burpee'] },
  'mountain-climber-sprint': { stressZones: ['wrists', 'shoulders', 'hips'], regressions: ['slow-mountain-climber', 'dead-bug'], progressions: [] },
  'skater-step': { stressZones: ['knees', 'ankles_calves'], regressions: ['step-jack'], progressions: ['skater-bound', 'pogo-hop'] },
  'skater-bound': { stressZones: ['knees', 'ankles_calves', 'hips'], regressions: ['skater-step', 'step-jack'], progressions: [] },
  'pogo-hop': { stressZones: ['ankles_calves', 'knees'], regressions: ['calf-raise', 'step-jack'], progressions: ['single-leg-pogo'] },
  'high-knee-sprint': { stressZones: ['ankles_calves', 'knees', 'hips'], regressions: ['jumping-jack', 'step-jack'], progressions: [] },
  'step-back-burpee': { stressZones: ['wrists', 'knees', 'lower_back'], regressions: ['step-jack'], progressions: ['burpee'] },
  'burpee': { stressZones: ['wrists', 'shoulders', 'knees', 'lower_back'], regressions: ['step-back-burpee', 'step-jack'], progressions: ['sprawl-jump'] },
  'sprawl-jump': { stressZones: ['wrists', 'shoulders', 'knees', 'ankles_calves'], regressions: ['step-back-burpee', 'jump-squat'], progressions: [] },
  'jumping-jack': { stressZones: ['ankles_calves', 'knees', 'shoulders'], regressions: ['step-jack'], progressions: ['high-knee-sprint'] },
  'shadow-boxing': { stressZones: ['shoulders'], regressions: ['march-reach'], progressions: [] },
  'standing-cross-crunch': { stressZones: ['hips'], regressions: ['march-reach'], progressions: [] },
  'childs-pose': { stressZones: [], regressions: [], progressions: [] },
  'hip-flexor-stretch': { stressZones: [], regressions: [], progressions: [] },
  'forearm-release': { stressZones: [], regressions: [], progressions: [] },
  'open-book': { stressZones: [], regressions: [], progressions: [] },
  'supine-hamstring-stretch': { stressZones: [], regressions: [], progressions: [] },
  'kneeling-lat-stretch': { stressZones: [], regressions: [], progressions: [] },
  'scorpions': { stressZones: ['lower_back', 'hips'], regressions: ['open-book'], progressions: [] },
  'inchworm-push-up': { stressZones: ['wrists', 'shoulders'], regressions: ['scapular-push-up'], progressions: ['push-up'] },
  'assisted-stand-up': { stressZones: ['knees', 'hips', 'wrists'], regressions: ['bodyweight-squat'], progressions: [] },
  'table-twist': { stressZones: ['wrists', 'shoulders'], regressions: ['open-book'], progressions: [] },
  'ground-superman': { stressZones: ['lower_back', 'shoulders'], regressions: ['prone-t-raise'], progressions: ['prone-w-pull'] },
  'supine-side-stretch': { stressZones: [], regressions: [], progressions: [] },
  'cobra-stretch': { stressZones: [], regressions: [], progressions: [] },
  'worlds-greatest-stretch': { stressZones: [], regressions: [], progressions: [] },
  'forearm-stretch': { stressZones: [], regressions: [], progressions: [] },
  'calf-roll': { stressZones: [], regressions: [], progressions: [] },
  'wall-lat-stretch': { stressZones: [], regressions: [], progressions: [] },
  'cat-cow': { stressZones: ['wrists'], regressions: ['open-book'], progressions: [] },
  'down-dog-to-cobra': { stressZones: ['wrists', 'shoulders'], regressions: ['cat-cow'], progressions: ['pike-push-up'] },
  'lunge-and-reach': { stressZones: ['hips', 'wrists'], regressions: ['worlds-greatest-stretch'], progressions: [] },
  'bicycle-crunch': { stressZones: ['lower_back', 'hips'], regressions: ['dead-bug'], progressions: ['v-up'] },
  'chin-up': { stressZones: ['upper_back', 'shoulders', 'elbows', 'fingers'], regressions: ['scapular-pull-up', 'band-row'], progressions: ['strict-pull-up', 'lock-off-pull-up'] },
  'dumbbell-crunch': { stressZones: ['lower_back'], regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['plate-sit-up'] },
  'alternating-one-arm-hang': { stressZones: ['fingers', 'wrists', 'elbows', 'shoulders'], regressions: ['scapular-pull-up'], progressions: ['strict-pull-up'] },
  'plate-sit-up': { stressZones: ['lower_back', 'shoulders'], regressions: ['dumbbell-crunch', 'tuck-hollow-hold'], progressions: ['v-up'] },
  'squat-reverse-lunge': { stressZones: ['knees', 'hips'], regressions: ['bodyweight-squat', 'reverse-lunge'], progressions: ['split-squat', 'jump-lunge'] },
  'diving-push-up': { stressZones: ['wrists', 'shoulders'], regressions: ['down-dog-to-cobra'], progressions: ['push-up'] },
  '90-to-90': { stressZones: ['hips'], regressions: ['open-book'], progressions: [] },
  'kb-swing': { stressZones: ['hips', 'lower_back'], regressions: ['kb-rdl', 'single-leg-bridge'], progressions: [] },
  'kb-goblet-squat': { stressZones: ['knees', 'hips'], regressions: ['bodyweight-squat'], progressions: ['db-split-squat'] },
  'kb-rdl': { stressZones: ['hips', 'lower_back'], regressions: ['single-leg-bridge'], progressions: ['kb-swing'] },
  'kb-row': { stressZones: ['upper_back', 'shoulders', 'elbows'], regressions: ['prone-w-pull'], progressions: [] },
  'db-split-squat': { stressZones: ['knees', 'hips'], regressions: ['split-squat', 'reverse-lunge'], progressions: ['bulgarian-split-squat'] },
  'db-row': { stressZones: ['upper_back', 'shoulders', 'elbows', 'lower_back'], regressions: ['prone-w-pull'], progressions: [] },
  'db-floor-press': { stressZones: ['shoulders', 'elbows'], regressions: ['push-up'], progressions: [] },
  'plate-goblet-squat': { stressZones: ['knees', 'hips'], regressions: ['bodyweight-squat'], progressions: [] },
  'plate-halo': { stressZones: ['shoulders'], regressions: ['arm-circles'], progressions: [] },
  'pulley-lat-pulldown': { stressZones: ['upper_back', 'shoulders', 'elbows'], regressions: ['band-row', 'prone-w-pull'], progressions: ['strict-pull-up'] },
  'pulley-cable-row': { stressZones: ['upper_back', 'shoulders', 'elbows'], regressions: ['band-row', 'prone-w-pull'], progressions: ['pulley-lat-pulldown'] },
  'wall-slides': { stressZones: ['shoulders'], regressions: ['arm-circles'], progressions: [] },
  'hollow-body-hold': { stressZones: ['lower_back'], regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['v-up', 'bench-dragon-flag'] },
  'plank-shoulder-tap': { stressZones: ['wrists', 'shoulders', 'lower_back'], regressions: ['bear-weight-shift', 'dead-bug'], progressions: ['bear-hover-switch'] },
  'bear-hover-switch': { stressZones: ['wrists', 'shoulders', 'hips'], regressions: ['bear-weight-shift', 'dead-bug'], progressions: [] },
  'high-step-up': { stressZones: ['knees', 'hips'], regressions: ['reverse-lunge', 'bodyweight-squat'], progressions: ['bulgarian-split-squat'] },
  'hip-compression': { stressZones: ['hips', 'lower_back'], regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['v-up', 'l-sit-hold'] },
  'db-bench-press': { stressZones: ['shoulders', 'elbows'], regressions: ['db-floor-press', 'push-up'], progressions: ['db-incline-press'] },
  'db-incline-press': { stressZones: ['shoulders', 'elbows'], regressions: ['db-bench-press', 'push-up'], progressions: [] },
  'db-chest-supported-row': { stressZones: ['upper_back', 'shoulders', 'elbows'], regressions: ['db-row', 'prone-w-pull'], progressions: [] },
  'bench-dip': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['push-up'], progressions: ['bar-dip'] },
  'bench-hip-thrust': { stressZones: ['hips', 'lower_back'], regressions: ['single-leg-bridge'], progressions: [] },
  'bench-dragon-flag': { stressZones: ['lower_back', 'shoulders', 'hips'], regressions: ['v-up', 'hollow-body-hold'], progressions: [] },
  'bench-reverse-crunch': { stressZones: ['lower_back', 'hips'], regressions: ['tuck-hollow-hold', 'dead-bug'], progressions: ['bench-dragon-flag'] },
  'decline-bench-crunch': { stressZones: ['lower_back', 'hips'], regressions: ['hollow-body-hold', 'dead-bug'], progressions: ['bench-dragon-flag'] },
  'box-squat': { stressZones: ['knees', 'hips'], regressions: ['bodyweight-squat'], progressions: ['box-step-up'] },
  'box-step-up': { stressZones: ['knees', 'hips'], regressions: ['box-squat', 'high-step-up'], progressions: ['box-bulgarian-split-squat'] },
  'box-bulgarian-split-squat': { stressZones: ['knees', 'hips', 'ankles_calves'], regressions: ['split-squat', 'box-step-up'], progressions: [] },
  'box-incline-push-up': { stressZones: ['wrists', 'shoulders', 'elbows'], regressions: [], progressions: ['push-up', 'box-decline-push-up'] },
  'box-decline-push-up': { stressZones: ['wrists', 'shoulders', 'elbows'], regressions: ['push-up', 'box-incline-push-up'], progressions: ['pike-push-up'] },
  'box-dip': { stressZones: ['shoulders', 'wrists', 'elbows'], regressions: ['box-incline-push-up', 'push-up'], progressions: ['bar-dip'] },
  'box-jump': { stressZones: ['knees', 'ankles_calves', 'hips'], regressions: ['box-step-up', 'jump-squat'], progressions: [] },
  'box-depth-drop': { stressZones: ['knees', 'ankles_calves', 'hips'], regressions: ['box-step-up', 'calf-raise'], progressions: ['box-jump'] },
  'box-lateral-step-over': { stressZones: ['knees', 'ankles_calves', 'hips'], regressions: ['box-step-up', 'skater-step'], progressions: [] },
  'tibialis-raise': { stressZones: ['ankles_calves'], regressions: ['ankle-rock'], progressions: ['calf-raise'] },
  'single-leg-calf-hold': { stressZones: ['ankles_calves'], regressions: ['bent-knee-soleus-hold', 'calf-raise'], progressions: [] },
  'bent-knee-soleus-hold': { stressZones: ['ankles_calves', 'knees'], regressions: ['bent-knee-calf-raise'], progressions: ['single-leg-calf-hold'] },
  'pallof-press': { stressZones: ['lower_back', 'shoulders'], regressions: ['dead-bug'], progressions: ['hardstyle-plank'] },
  'banded-glute-bridge': { stressZones: ['hips', 'lower_back'], regressions: ['side-lying-hip-abduction'], progressions: ['single-leg-bridge'] },
  'prone-y-raise': { stressZones: ['upper_back', 'shoulders', 'lower_back'], regressions: ['prone-t-raise'], progressions: [] },
  'band-external-rotation': { stressZones: ['shoulders', 'elbows'], regressions: ['prone-t-raise'], progressions: ['prone-y-raise'] },
  'banded-monster-walk': { stressZones: ['hips', 'knees'], regressions: ['side-lying-hip-abduction'], progressions: ['skater-step'] },
  'alternate-leg-bound': { stressZones: ['knees', 'ankles_calves', 'hips'], regressions: ['skater-bound'], progressions: [] },
  'wrist-extensor-curl': { stressZones: ['wrists', 'elbows'], regressions: ['wrist-rock'], progressions: [] },
};

const RAW_METADATA = {
  // === MOBILITY & PREP ===
  'childs-pose': [1, 1, 'full', ['lats_teres', 'lower_back_erectors'], ['hip_flexors_adductors', 'glutes'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'hip-flexor-stretch': [1, 1, 'lower', ['hip_flexors_adductors'], ['quads', 'glutes'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'forearm-release': [1, 1, 'upper', ['forearm_extensors_pronators', 'finger_flexors'], [], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'forearm-stretch': [1, 1, 'upper', ['finger_flexors', 'forearm_extensors_pronators'], [], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 25, 45, 4, 6, 15, 3],
  'supine-hamstring-stretch': [1, 1, 'lower', ['hamstrings'], ['calves_achilles'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'kneeling-lat-stretch': [1, 1, 'upper', ['lats_teres'], ['upper_back_scapular', 'triceps'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'supine-side-stretch': [1, 1, 'core', ['core_obliques', 'lower_back_erectors'], ['glutes', 'pecs'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 25, 45, 4, 6, 15, 3],
  'cobra-stretch': [1, 1, 'core', ['core_anterior'], ['hip_flexors_adductors', 'lower_back_erectors', 'triceps'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 25, 45, 4, 6, 15, 3],
  'calf-roll': [1, 1, 'lower', ['calves_achilles'], [], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'wall-lat-stretch': [1, 1, 'upper', ['lats_teres'], ['core_obliques', 'triceps', 'upper_back_scapular'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'open-book': [1, 1, 'core', ['core_obliques', 'upper_back_scapular'], ['pecs'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'reps', 6, 10, 4, 6, 15, 3],
  'arm-circles': [1, 1, 'upper', ['lateral_posterior_delts', 'anterior_delts'], ['upper_back_scapular'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 20, 40, 4, 6, 15, 3],
  'standing-knee-hug': [1, 1, 'lower', ['glutes', 'hip_flexors_adductors'], ['core_anterior'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'reps', 5, 10, 4, 6, 15, 3],
  'march-reach': [1, 1, 'full', ['hip_flexors_adductors', 'anterior_delts'], ['core_anterior', 'calves_achilles', 'glutes'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'seconds', 30, 60, 4, 6, 15, 3],
  'worlds-greatest-stretch': [2, 2, 'full', ['hip_flexors_adductors', 'glutes'], ['hamstrings', 'core_obliques', 'upper_back_scapular'], 1, 1, 1, 24, 1.9, 'mobility_skill', 'seconds', 30, 60, 4, 6, 20, 3],
  'wrist-rock': [2, 1, 'upper', ['forearm_extensors_pronators', 'finger_flexors'], ['anterior_delts'], 1, 1, 2, 24, 1.9, 'mobility_skill', 'reps', 8, 12, 4, 6, 20, 3],
  'ankle-rock': [2, 1, 'lower', ['calves_achilles', 'tibialis_foot'], [], 1, 1, 2, 24, 1.9, 'mobility_skill', 'reps', 8, 12, 4, 6, 20, 3],
  'cat-cow': [2, 1, 'core', ['lower_back_erectors', 'core_anterior'], ['upper_back_scapular'], 1, 1, 1, 24, 2.0, 'mobility_skill', 'reps', 8, 12, 4, 6, 15, 3],
  '90-to-90': [2, 2, 'lower', ['hip_flexors_adductors', 'glutes'], ['core_obliques'], 1, 1, 1, 24, 1.9, 'mobility_skill', 'reps', 6, 10, 4, 6, 20, 3],
  'wall-slides': [2, 2, 'upper', ['upper_back_scapular', 'lateral_posterior_delts'], ['anterior_delts'], 1, 1, 1, 24, 1.9, 'mobility_skill', 'reps', 8, 12, 3, 5, 30, 3],
  'plate-halo': [2, 2, 'upper', ['anterior_delts', 'lateral_posterior_delts'], ['upper_back_scapular', 'core_anterior', 'core_obliques'], 2, 1, 2, 24, 1.8, 'mobility_skill', 'reps', 6, 10, 3, 5, 30, 3],
  'scorpions': [2, 2, 'core', ['core_obliques', 'lower_back_erectors'], ['glutes', 'hip_flexors_adductors', 'pecs'], 1, 1, 1, 24, 1.9, 'mobility_skill', 'reps', 6, 10, 4, 6, 20, 3],
  'table-twist': [2, 2, 'full', ['glutes', 'upper_back_scapular'], ['core_obliques', 'anterior_delts', 'triceps', 'hamstrings'], 2, 1, 2, 24, 1.8, 'mobility_skill', 'reps', 6, 10, 3, 5, 30, 3],
  'lunge-and-reach': [3, 2, 'full', ['quads', 'hip_flexors_adductors'], ['glutes', 'core_obliques', 'upper_back_scapular'], 2, 2, 2, 24, 1.8, 'mobility_skill', 'reps', 6, 10, 3, 5, 30, 3],
  'down-dog-to-cobra': [3, 2, 'full', ['anterior_delts', 'core_anterior'], ['upper_back_scapular', 'hamstrings', 'calves_achilles', 'triceps'], 2, 2, 2, 24, 1.8, 'mobility_skill', 'reps', 6, 10, 3, 5, 30, 3],
  'ground-superman': [2, 1, 'core', ['lower_back_erectors', 'glutes'], ['upper_back_scapular', 'lateral_posterior_delts', 'hamstrings'], 2, 1, 1, 24, 1.8, 'strength_endurance', 'reps', 8, 15, 2, 4, 30, 4],
  'inchworm-push-up': [4, 2, 'full', ['pecs', 'anterior_delts'], ['triceps', 'core_anterior', 'hamstrings'], 2, 2, 2, 24, 1.7, 'mobility_skill', 'reps', 5, 10, 2, 4, 45, 4],
  'diving-push-up': [4, 3, 'upper', ['anterior_delts', 'pecs', 'triceps'], ['upper_back_scapular', 'core_anterior'], 2, 2, 2, 24, 1.6, 'mobility_skill', 'reps', 6, 10, 2, 4, 45, 4],
  'assisted-stand-up': [4, 2, 'full', ['quads', 'glutes', 'core_anterior'], ['hip_flexors_adductors'], 2, 2, 2, 24, 1.6, 'mobility_skill', 'reps', 5, 10, 2, 4, 45, 4],

  // === FINGERS & GRIP (BEASTMAKER + PINCH) ===
  'bm-ramp-hang': [3, 1, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 2, 1, 3, 24, 1.7, 'mobility_skill', 'kg_hang', 8, 12, 3, 5, 90, 4],
  'board-hang': [4, 2, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 3, 1, 4, 36, 1.5, 'strength_endurance', 'kg_hang', 5, 10, 2, 4, 120, 5],
  'bm-density-hang': [5, 2, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 3, 1, 4, 48, 1.4, 'hypertrophy', 'kg_hang', 20, 35, 2, 3, 120, 5],
  'bm-repeaters': [6, 2, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 4, 1, 4, 48, 1.3, 'strength_endurance', 'kg_hang', 40, 60, 1, 3, 150, 5],
  'bm-3f-drag': [5, 3, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 3, 1, 4, 48, 1.4, 'max_strength', 'kg_hang', 7, 10, 2, 3, 150, 5],
  'bm-sloper-hang': [6, 3, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 3, 1, 4, 48, 1.4, 'max_strength', 'kg_hang', 7, 10, 2, 3, 150, 5],
  'bm-front2-pocket': [6, 3, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 4, 1, 5, 48, 1.2, 'max_strength', 'kg_hang', 7, 10, 2, 3, 180, 5],
  'bm-max-hang': [7, 3, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 5, 1, 5, 72, 1.1, 'max_strength', 'kg_hang', 7, 10, 1, 2, 180, 6],
  'bm-rfd-pull': [6, 3, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 5, 1, 4, 48, 1.3, 'power_rfd', 'kg_hang', 2, 4, 2, 3, 120, 5],
  'bm-pocket': [7, 3, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 4, 1, 5, 48, 1.2, 'max_strength', 'kg_hang', 7, 10, 1, 3, 180, 5],
  'bm-back2-pocket': [7, 4, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 4, 1, 5, 72, 1.1, 'max_strength', 'kg_hang', 7, 10, 2, 3, 180, 4],
  'bm-center-edge': [8, 4, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 5, 1, 5, 72, 1.0, 'max_strength', 'kg_hang', 7, 10, 1, 2, 180, 5],
  'bm-shallow-pocket': [8, 4, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 5, 1, 5, 72, 1.0, 'max_strength', 'kg_hang', 7, 10, 1, 2, 180, 5],
  'bm-offset-hang': [8, 4, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular', 'core_obliques'], 5, 1, 5, 72, 1.0, 'max_strength', 'kg_hang', 7, 10, 1, 2, 180, 5],
  'bm-min-edge': [9, 4, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 5, 1, 5, 72, 0.9, 'max_strength', 'kg_hang', 7, 10, 1, 2, 180, 5],
  'bm-one-arm-hang': [10, 5, 'upper', ['finger_flexors', 'lats_teres'], ['upper_back_scapular', 'core_obliques', 'forearm_extensors_pronators'], 5, 1, 5, 72, 0.8, 'max_strength', 'kg_hang', 5, 10, 1, 2, 210, 4],
  'bm-mono-hang': [10, 5, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'lats_teres', 'upper_back_scapular'], 5, 1, 5, 72, 0.7, 'max_strength', 'kg_hang', 5, 8, 2, 3, 210, 4],
  'plate-pinch': [3, 2, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'upper_back_scapular'], 2, 1, 3, 36, 1.7, 'strength_endurance', 'seconds', 15, 30, 2, 3, 90, 4],
  'pinch-hold': [4, 2, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'upper_back_scapular'], 3, 1, 3, 36, 1.6, 'strength_endurance', 'seconds', 10, 25, 1, 3, 120, 5],
  'pinch-lift': [5, 2, 'upper', ['finger_flexors'], ['forearm_extensors_pronators', 'upper_back_scapular', 'core_obliques'], 3, 1, 4, 48, 1.5, 'max_strength', 'seconds', 7, 15, 1, 2, 120, 5],
  'alternating-one-arm-hang': [6, 3, 'upper', ['lats_teres', 'finger_flexors'], ['upper_back_scapular', 'core_obliques', 'forearm_extensors_pronators'], 4, 2, 4, 48, 1.3, 'strength_endurance', 'reps', 4, 8, 2, 3, 120, 4],

  // === PULLING ===
  'prone-t-raise': [1, 1, 'upper', ['upper_back_scapular', 'lateral_posterior_delts'], ['lower_back_erectors'], 1, 2, 1, 24, 1.9, 'hypertrophy', 'reps', 10, 15, 2, 4, 45, 4],
  'prone-w-pull': [3, 2, 'upper', ['upper_back_scapular', 'lateral_posterior_delts'], ['lower_back_erectors', 'lats_teres'], 2, 2, 2, 24, 1.8, 'hypertrophy', 'reps', 10, 15, 2, 3, 45, 4],
  'band-row': [4, 1, 'upper', ['upper_back_scapular', 'lats_teres'], ['lateral_posterior_delts', 'biceps_brachialis'], 2, 2, 2, 24, 1.9, 'hypertrophy', 'reps', 10, 18, 2, 3, 60, 5],
  'pulley-cable-row': [5, 2, 'upper', ['upper_back_scapular', 'lats_teres'], ['lateral_posterior_delts', 'biceps_brachialis'], 3, 2, 2, 36, 1.8, 'hypertrophy', 'reps', 8, 14, 1, 3, 90, 5],
  'pulley-lat-pulldown': [6, 2, 'upper', ['lats_teres'], ['biceps_brachialis', 'upper_back_scapular', 'finger_flexors'], 3, 2, 3, 36, 1.7, 'hypertrophy', 'reps', 8, 12, 1, 3, 90, 5],
  'db-row': [5, 2, 'upper', ['lats_teres', 'upper_back_scapular'], ['lateral_posterior_delts', 'biceps_brachialis', 'lower_back_erectors'], 3, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 12, 1, 3, 90, 5],
  'kb-row': [5, 2, 'upper', ['lats_teres', 'upper_back_scapular'], ['lateral_posterior_delts', 'biceps_brachialis', 'core_obliques', 'lower_back_erectors'], 3, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 12, 1, 3, 90, 5],
  'db-chest-supported-row': [6, 2, 'upper', ['upper_back_scapular', 'lats_teres'], ['lateral_posterior_delts', 'biceps_brachialis'], 3, 3, 2, 36, 1.9, 'hypertrophy', 'reps', 8, 14, 1, 3, 90, 5],
  'scapular-pull-up': [5, 2, 'upper', ['upper_back_scapular', 'lats_teres'], ['finger_flexors', 'core_anterior'], 3, 2, 3, 36, 1.6, 'strength_endurance', 'reps', 6, 12, 2, 3, 90, 4],
  'chin-up': [6, 2, 'upper', ['lats_teres', 'biceps_brachialis'], ['upper_back_scapular', 'finger_flexors', 'core_anterior'], 4, 3, 3, 48, 1.5, 'hypertrophy', 'reps', 5, 10, 1, 3, 120, 5],
  'strict-pull-up': [7, 3, 'upper', ['lats_teres', 'upper_back_scapular'], ['biceps_brachialis', 'finger_flexors', 'core_anterior'], 4, 3, 3, 48, 1.5, 'max_strength', 'reps', 5, 10, 1, 3, 120, 5],
  'lock-off-pull-up': [8, 3, 'upper', ['lats_teres', 'biceps_brachialis'], ['upper_back_scapular', 'finger_flexors', 'core_anterior'], 4, 3, 4, 48, 1.3, 'max_strength', 'reps', 3, 6, 1, 2, 150, 5],
  'explosive-pull-up': [8, 4, 'upper', ['lats_teres', 'upper_back_scapular'], ['biceps_brachialis', 'finger_flexors', 'core_anterior'], 5, 2, 4, 48, 1.2, 'power_rfd', 'reps', 3, 6, 2, 3, 150, 5],
  'recruitment-pull': [9, 4, 'upper', ['lats_teres', 'upper_back_scapular'], ['biceps_brachialis', 'finger_flexors', 'core_anterior'], 5, 2, 4, 48, 1.1, 'power_rfd', 'reps', 3, 5, 2, 3, 150, 5],
  'frenchies': [9, 4, 'upper', ['lats_teres', 'biceps_brachialis'], ['upper_back_scapular', 'finger_flexors', 'core_anterior'], 5, 3, 4, 72, 1.0, 'strength_endurance', 'reps', 2, 5, 1, 2, 180, 4],
  'archer-pull-up': [10, 5, 'upper', ['lats_teres', 'biceps_brachialis'], ['upper_back_scapular', 'core_obliques', 'finger_flexors'], 5, 4, 4, 72, 1.0, 'max_strength', 'reps', 2, 5, 1, 2, 180, 5],

  // === PUSHING ===
  'scapular-push-up': [3, 1, 'upper', ['upper_back_scapular'], ['anterior_delts', 'pecs', 'core_anterior'], 2, 1, 2, 24, 1.8, 'mobility_skill', 'reps', 8, 15, 2, 4, 45, 4],
  'box-incline-push-up': [3, 1, 'upper', ['pecs', 'triceps'], ['anterior_delts', 'core_anterior'], 2, 2, 2, 24, 1.8, 'hypertrophy', 'reps', 8, 15, 2, 3, 60, 4],
  'push-up': [5, 2, 'upper', ['pecs', 'triceps'], ['anterior_delts', 'core_anterior'], 3, 2, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 15, 1, 3, 90, 5],
  'db-floor-press': [6, 2, 'upper', ['pecs', 'triceps'], ['anterior_delts'], 3, 3, 2, 36, 1.8, 'hypertrophy', 'reps', 8, 12, 1, 3, 90, 5],
  'db-bench-press': [7, 2, 'upper', ['pecs', 'triceps'], ['anterior_delts'], 4, 3, 3, 48, 1.7, 'hypertrophy', 'reps', 6, 12, 1, 3, 120, 5],
  'db-incline-press': [8, 2, 'upper', ['pecs', 'anterior_delts'], ['triceps'], 4, 3, 3, 48, 1.7, 'hypertrophy', 'reps', 6, 12, 1, 3, 120, 5],
  'box-decline-push-up': [6, 2, 'upper', ['pecs', 'anterior_delts'], ['triceps', 'core_anterior'], 3, 3, 3, 36, 1.6, 'hypertrophy', 'reps', 6, 12, 1, 3, 90, 5],
  'tempo-push-up': [6, 2, 'upper', ['pecs', 'triceps'], ['anterior_delts', 'core_anterior'], 3, 4, 3, 48, 1.5, 'hypertrophy', 'reps', 6, 12, 1, 3, 90, 5],
  'box-dip': [6, 2, 'upper', ['triceps', 'anterior_delts'], ['pecs'], 3, 3, 3, 36, 1.6, 'hypertrophy', 'reps', 8, 15, 1, 3, 90, 4],
  'bench-dip': [6, 2, 'upper', ['triceps', 'anterior_delts'], ['pecs'], 3, 3, 3, 36, 1.5, 'hypertrophy', 'reps', 8, 15, 1, 3, 90, 4],
  'pike-push-up': [7, 3, 'upper', ['anterior_delts', 'triceps', 'upper_back_scapular'], ['core_anterior', 'lateral_posterior_delts', 'pecs'], 4, 3, 3, 48, 1.4, 'max_strength', 'reps', 5, 10, 1, 3, 120, 5],
  'archer-push-up': [7, 3, 'upper', ['pecs', 'triceps'], ['anterior_delts', 'core_obliques', 'core_anterior'], 4, 3, 3, 48, 1.4, 'max_strength', 'reps', 5, 10, 1, 3, 120, 5],
  'bar-dip': [8, 3, 'upper', ['pecs', 'triceps'], ['anterior_delts', 'core_anterior'], 4, 3, 4, 48, 1.4, 'max_strength', 'reps', 5, 10, 1, 3, 120, 5],
  'pseudo-planche-push-up': [8, 4, 'upper', ['anterior_delts', 'pecs'], ['triceps', 'biceps_brachialis', 'core_anterior'], 4, 3, 4, 48, 1.2, 'max_strength', 'reps', 4, 8, 1, 3, 150, 5],
  'wall-hspu': [9, 4, 'upper', ['anterior_delts', 'triceps', 'upper_back_scapular'], ['core_anterior', 'lateral_posterior_delts'], 5, 4, 4, 72, 1.1, 'max_strength', 'reps', 3, 8, 1, 2, 150, 5],

  // === SQUAT / KNEE DOMINANT ===
  'bodyweight-squat': [3, 1, 'lower', ['quads', 'glutes'], ['hamstrings', 'core_anterior'], 2, 2, 2, 24, 1.8, 'strength_endurance', 'reps', 10, 20, 2, 4, 60, 5],
  'box-squat': [4, 2, 'lower', ['quads', 'glutes'], ['hamstrings', 'core_anterior'], 2, 2, 2, 24, 1.8, 'hypertrophy', 'reps', 8, 15, 2, 3, 60, 5],
  'kb-goblet-squat': [5, 2, 'lower', ['quads', 'glutes'], ['core_anterior', 'upper_back_scapular'], 3, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 15, 1, 3, 90, 5],
  'plate-goblet-squat': [5, 2, 'lower', ['quads', 'glutes'], ['core_anterior', 'upper_back_scapular'], 3, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 15, 1, 3, 90, 5],
  'reverse-lunge': [4, 2, 'lower', ['quads', 'glutes'], ['hamstrings', 'hip_flexors_adductors'], 3, 2, 2, 36, 1.7, 'hypertrophy', 'reps', 6, 12, 2, 3, 90, 5],
  'lateral-lunge': [4, 2, 'lower', ['quads', 'glutes', 'hip_flexors_adductors'], ['hamstrings'], 3, 2, 2, 36, 1.6, 'hypertrophy', 'reps', 6, 12, 2, 3, 90, 4],
  'squat-reverse-lunge': [5, 2, 'lower', ['quads', 'glutes'], ['hamstrings', 'core_anterior'], 3, 3, 3, 36, 1.5, 'strength_endurance', 'reps', 6, 12, 1, 3, 90, 4],
  'high-step-up': [5, 2, 'lower', ['quads', 'glutes'], ['hamstrings', 'calves_achilles', 'core_anterior'], 3, 2, 2, 36, 1.7, 'hypertrophy', 'reps', 6, 12, 1, 3, 90, 4],
  'box-step-up': [5, 2, 'lower', ['quads', 'glutes'], ['hamstrings', 'calves_achilles', 'core_anterior'], 3, 2, 2, 36, 1.7, 'hypertrophy', 'reps', 6, 12, 1, 3, 90, 5],
  'split-squat': [6, 2, 'lower', ['quads', 'glutes'], ['hip_flexors_adductors', 'hamstrings'], 3, 3, 3, 36, 1.7, 'hypertrophy', 'reps', 8, 12, 1, 3, 90, 5],
  'db-split-squat': [7, 2, 'lower', ['quads', 'glutes'], ['hamstrings', 'hip_flexors_adductors', 'finger_flexors'], 4, 3, 3, 48, 1.6, 'hypertrophy', 'reps', 6, 12, 1, 3, 120, 5],
  'bulgarian-split-squat': [8, 3, 'lower', ['quads', 'glutes'], ['hip_flexors_adductors', 'hamstrings', 'core_anterior'], 4, 4, 3, 48, 1.4, 'hypertrophy', 'reps', 6, 10, 1, 3, 120, 5],
  'box-bulgarian-split-squat': [8, 3, 'lower', ['quads', 'glutes'], ['hip_flexors_adductors', 'hamstrings', 'core_anterior'], 4, 4, 3, 48, 1.4, 'hypertrophy', 'reps', 6, 10, 1, 3, 120, 5],
  'pistol-squat': [9, 5, 'lower', ['quads', 'glutes'], ['hip_flexors_adductors', 'calves_achilles', 'tibialis_foot', 'core_anterior'], 5, 4, 4, 72, 1.1, 'max_strength', 'reps', 3, 6, 1, 2, 150, 5],

  // === HINGE / POSTERIOR CHAIN ===
  'side-lying-hip-abduction': [1, 1, 'lower', ['glutes'], ['core_obliques'], 1, 1, 1, 24, 2.0, 'strength_endurance', 'reps', 10, 20, 2, 4, 30, 4],
  'single-leg-bridge': [2, 2, 'lower', ['glutes', 'hamstrings'], ['lower_back_erectors', 'core_anterior'], 2, 2, 2, 24, 1.8, 'hypertrophy', 'reps', 8, 15, 2, 3, 60, 4],
  'bench-hip-thrust': [4, 2, 'lower', ['glutes'], ['hamstrings', 'core_anterior'], 3, 2, 2, 36, 1.8, 'hypertrophy', 'reps', 8, 15, 1, 3, 90, 5],
  'good-morning': [3, 2, 'lower', ['hamstrings', 'lower_back_erectors'], ['glutes'], 2, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 15, 2, 3, 60, 4],
  'hamstring-walkout': [4, 2, 'lower', ['hamstrings', 'glutes'], ['core_anterior'], 3, 3, 3, 36, 1.6, 'hypertrophy', 'reps', 5, 10, 2, 3, 90, 4],
  'kb-rdl': [5, 2, 'lower', ['hamstrings', 'glutes'], ['lower_back_erectors', 'lats_teres', 'finger_flexors'], 3, 3, 3, 48, 1.6, 'hypertrophy', 'reps', 6, 12, 1, 3, 90, 5],
  'kb-swing': [6, 3, 'full', ['glutes', 'hamstrings'], ['lower_back_erectors', 'core_anterior', 'upper_back_scapular', 'finger_flexors'], 4, 2, 3, 48, 1.4, 'power_rfd', 'reps', 10, 20, 2, 3, 90, 5],
  'single-leg-deadlift': [6, 4, 'lower', ['hamstrings', 'glutes'], ['lower_back_erectors', 'calves_achilles', 'tibialis_foot'], 4, 3, 3, 48, 1.4, 'hypertrophy', 'reps', 6, 10, 2, 3, 90, 4],
  'nordic-hamstring': [9, 4, 'lower', ['hamstrings'], ['glutes', 'calves_achilles'], 5, 5, 5, 72, 1.0, 'max_strength', 'reps', 3, 6, 1, 3, 150, 4],

  // === CALVES & ANKLES ===
  'bent-knee-calf-raise': [3, 1, 'lower', ['calves_achilles'], ['tibialis_foot'], 2, 2, 3, 24, 1.8, 'hypertrophy', 'reps', 10, 20, 1, 3, 45, 5],
  'calf-raise': [4, 1, 'lower', ['calves_achilles'], ['tibialis_foot'], 2, 3, 3, 36, 1.8, 'hypertrophy', 'reps', 10, 20, 1, 3, 45, 5],
  'single-leg-pogo': [6, 3, 'lower', ['calves_achilles', 'tibialis_foot'], ['quads', 'glutes'], 4, 4, 5, 48, 1.2, 'plyometric_reactive', 'seconds', 10, 25, 2, 4, 90, 4],

  // === CORE & BRACE ===
  'dead-bug': [2, 2, 'core', ['core_anterior'], ['core_obliques', 'hip_flexors_adductors'], 2, 2, 1, 24, 1.9, 'strength_endurance', 'reps', 8, 14, 2, 4, 45, 4],
  'bird-dog': [3, 2, 'core', ['lower_back_erectors', 'glutes'], ['core_anterior', 'core_obliques', 'anterior_delts'], 2, 1, 1, 24, 1.9, 'strength_endurance', 'reps', 8, 12, 2, 4, 45, 4],
  'side-plank': [3, 2, 'core', ['core_obliques'], ['glutes', 'lateral_posterior_delts'], 2, 1, 2, 24, 1.8, 'strength_endurance', 'seconds', 20, 45, 2, 3, 45, 4],
  'forearm-plank': [4, 1, 'core', ['core_anterior'], ['core_obliques', 'anterior_delts', 'glutes', 'quads'], 2, 1, 2, 24, 1.8, 'strength_endurance', 'seconds', 30, 60, 2, 3, 45, 4],
  'tuck-hollow-hold': [4, 2, 'core', ['core_anterior'], ['core_obliques', 'hip_flexors_adductors'], 2, 1, 2, 24, 1.8, 'strength_endurance', 'seconds', 20, 45, 2, 3, 60, 4],
  'bicycle-crunch': [4, 2, 'core', ['core_obliques', 'core_anterior'], ['hip_flexors_adductors'], 2, 2, 1, 24, 1.7, 'strength_endurance', 'reps', 12, 24, 1, 3, 45, 4],
  'dumbbell-crunch': [5, 2, 'core', ['core_anterior'], ['core_obliques'], 3, 2, 2, 36, 1.7, 'hypertrophy', 'reps', 10, 15, 1, 3, 60, 4],
  'plate-sit-up': [6, 2, 'core', ['core_anterior', 'hip_flexors_adductors'], ['anterior_delts', 'triceps'], 3, 2, 2, 36, 1.6, 'hypertrophy', 'reps', 8, 15, 1, 3, 60, 4],
  'hollow-body-hold': [5, 3, 'core', ['core_anterior'], ['core_obliques', 'hip_flexors_adductors', 'quads'], 3, 1, 2, 36, 1.7, 'strength_endurance', 'seconds', 20, 45, 1, 3, 60, 4],
  'hardstyle-plank': [5, 2, 'core', ['core_anterior'], ['core_obliques', 'anterior_delts', 'glutes', 'quads', 'lats_teres'], 3, 1, 2, 36, 1.6, 'max_strength', 'seconds', 15, 30, 2, 3, 60, 4],
  'copenhagen-plank': [6, 3, 'core', ['hip_flexors_adductors', 'core_obliques'], ['glutes', 'lateral_posterior_delts'], 3, 2, 3, 36, 1.5, 'max_strength', 'seconds', 15, 30, 1, 3, 75, 4],
  'plank-shoulder-tap': [5, 3, 'core', ['core_anterior', 'core_obliques'], ['anterior_delts', 'triceps', 'glutes'], 3, 2, 2, 24, 1.7, 'strength_endurance', 'reps', 8, 16, 2, 3, 60, 4],
  'bear-hover-switch': [5, 3, 'core', ['core_anterior', 'quads'], ['core_obliques', 'anterior_delts', 'hip_flexors_adductors'], 3, 2, 2, 24, 1.6, 'strength_endurance', 'reps', 8, 14, 2, 3, 60, 4],
  'hip-compression': [6, 3, 'core', ['hip_flexors_adductors', 'core_anterior'], ['quads'], 3, 2, 3, 36, 1.5, 'max_strength', 'reps', 6, 12, 1, 3, 75, 4],
  'bench-reverse-crunch': [6, 2, 'core', ['core_anterior'], ['hip_flexors_adductors', 'core_obliques'], 3, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 15, 1, 3, 60, 4],
  'decline-bench-crunch': [6, 2, 'core', ['core_anterior'], ['hip_flexors_adductors', 'core_obliques'], 3, 3, 2, 36, 1.7, 'hypertrophy', 'reps', 8, 15, 1, 3, 60, 4],
  'v-up': [7, 3, 'core', ['core_anterior', 'hip_flexors_adductors'], ['quads'], 3, 3, 2, 36, 1.5, 'hypertrophy', 'reps', 8, 15, 1, 3, 75, 4],
  'l-sit-hold': [7, 4, 'core', ['core_anterior', 'hip_flexors_adductors'], ['triceps', 'lats_teres', 'quads'], 4, 1, 3, 48, 1.3, 'max_strength', 'seconds', 10, 25, 1, 3, 90, 5],
  'hanging-knee-to-bar': [7, 3, 'core', ['core_anterior', 'hip_flexors_adductors'], ['lats_teres', 'finger_flexors', 'core_obliques'], 4, 3, 3, 48, 1.5, 'hypertrophy', 'reps', 6, 12, 1, 3, 90, 4],
  'bench-dragon-flag': [9, 5, 'core', ['core_anterior', 'lats_teres'], ['core_obliques', 'hip_flexors_adductors', 'glutes', 'triceps'], 5, 5, 4, 72, 1.0, 'max_strength', 'reps', 3, 8, 1, 2, 150, 4],

  // === BALANCE & SKILL (HANDSTANDS) ===
  'bear-weight-shift': [4, 2, 'upper', ['anterior_delts', 'upper_back_scapular'], ['forearm_extensors_pronators', 'core_anterior', 'core_obliques', 'quads'], 2, 1, 3, 24, 1.7, 'mobility_skill', 'reps', 6, 12, 2, 4, 45, 4],
  'pike-shoulder-tap': [6, 3, 'upper', ['anterior_delts', 'upper_back_scapular'], ['triceps', 'lateral_posterior_delts', 'core_anterior', 'core_obliques', 'forearm_extensors_pronators'], 3, 2, 3, 36, 1.5, 'mobility_skill', 'reps', 6, 12, 2, 3, 75, 4],
  'wall-handstand': [8, 4, 'upper', ['anterior_delts', 'triceps', 'upper_back_scapular'], ['core_anterior', 'lateral_posterior_delts', 'forearm_extensors_pronators'], 4, 1, 4, 48, 1.3, 'mobility_skill', 'seconds', 15, 45, 2, 3, 120, 5],
  'wall-handstand-shift': [9, 5, 'upper', ['anterior_delts', 'triceps', 'upper_back_scapular'], ['lateral_posterior_delts', 'core_obliques', 'core_anterior', 'forearm_extensors_pronators'], 4, 2, 4, 48, 1.2, 'mobility_skill', 'reps', 4, 10, 2, 3, 120, 5],
  'handstand-step': [10, 5, 'full', ['anterior_delts', 'triceps', 'upper_back_scapular'], ['lateral_posterior_delts', 'core_anterior', 'core_obliques', 'forearm_extensors_pronators', 'finger_flexors'], 5, 2, 4, 48, 1.1, 'mobility_skill', 'seconds', 10, 30, 2, 3, 120, 5],

  // === CONDITIONING & PLYOMETRICS ===
  'step-jack': [2, 1, 'full', ['calves_achilles', 'lateral_posterior_delts'], ['quads', 'glutes', 'hip_flexors_adductors'], 2, 2, 2, 24, 1.8, 'strength_endurance', 'seconds', 25, 45, 2, 4, 30, 4],
  'shadow-boxing': [3, 2, 'upper', ['anterior_delts', 'core_obliques'], ['triceps', 'pecs', 'calves_achilles'], 2, 1, 2, 24, 1.8, 'strength_endurance', 'seconds', 30, 60, 2, 4, 30, 4],
  'standing-cross-crunch': [3, 2, 'core', ['core_obliques', 'hip_flexors_adductors'], ['core_anterior'], 2, 1, 1, 24, 1.8, 'strength_endurance', 'seconds', 25, 45, 2, 4, 30, 4],
  'slow-mountain-climber': [3, 2, 'core', ['core_anterior', 'hip_flexors_adductors'], ['core_obliques', 'anterior_delts', 'quads'], 2, 2, 2, 24, 1.7, 'strength_endurance', 'seconds', 20, 45, 2, 4, 30, 4],
  'skater-step': [3, 2, 'lower', ['glutes', 'quads'], ['hip_flexors_adductors', 'calves_achilles', 'core_obliques'], 2, 2, 2, 24, 1.7, 'strength_endurance', 'seconds', 20, 40, 2, 4, 30, 4],
  'jumping-jack': [3, 1, 'full', ['calves_achilles', 'lateral_posterior_delts'], ['quads', 'glutes', 'hip_flexors_adductors'], 3, 3, 3, 24, 1.6, 'plyometric_reactive', 'seconds', 20, 45, 2, 4, 30, 4],
  'step-back-burpee': [4, 2, 'full', ['quads', 'glutes', 'core_anterior'], ['anterior_delts', 'hip_flexors_adductors'], 3, 2, 2, 24, 1.5, 'strength_endurance', 'reps', 6, 12, 2, 3, 45, 4],
  'pogo-hop': [5, 2, 'lower', ['calves_achilles', 'tibialis_foot'], ['quads'], 3, 4, 4, 36, 1.4, 'plyometric_reactive', 'seconds', 15, 30, 2, 4, 60, 4],
  'skater-bound': [5, 3, 'lower', ['glutes', 'quads'], ['calves_achilles', 'hamstrings', 'hip_flexors_adductors', 'core_obliques'], 4, 4, 4, 48, 1.3, 'plyometric_reactive', 'seconds', 15, 30, 2, 3, 75, 4],
  'high-knee-sprint': [5, 2, 'lower', ['hip_flexors_adductors', 'calves_achilles'], ['quads', 'glutes', 'core_anterior'], 4, 3, 3, 36, 1.3, 'power_rfd', 'seconds', 15, 30, 1, 3, 60, 5],
  'mountain-climber-sprint': [5, 2, 'full', ['core_anterior', 'hip_flexors_adductors'], ['core_obliques', 'anterior_delts', 'quads', 'calves_achilles'], 4, 2, 2, 36, 1.3, 'strength_endurance', 'seconds', 15, 35, 1, 3, 60, 5],
  'burpee': [6, 3, 'full', ['quads', 'pecs', 'glutes'], ['triceps', 'anterior_delts', 'core_anterior', 'calves_achilles'], 4, 3, 3, 36, 1.2, 'strength_endurance', 'reps', 6, 15, 1, 3, 60, 5],
  'jump-squat': [6, 3, 'lower', ['quads', 'glutes'], ['calves_achilles', 'hamstrings'], 4, 4, 4, 48, 1.3, 'power_rfd', 'reps', 5, 10, 2, 4, 90, 5],
  'sprawl-jump': [7, 3, 'full', ['quads', 'glutes'], ['anterior_delts', 'core_anterior', 'calves_achilles'], 5, 4, 4, 48, 1.1, 'power_rfd', 'reps', 5, 12, 1, 3, 75, 5],
  'jump-lunge': [7, 4, 'lower', ['quads', 'glutes'], ['hamstrings', 'calves_achilles', 'hip_flexors_adductors'], 5, 4, 4, 48, 1.2, 'power_rfd', 'reps', 6, 12, 2, 3, 90, 5],
  'box-lateral-step-over': [6, 3, 'lower', ['quads', 'glutes'], ['calves_achilles', 'hip_flexors_adductors', 'core_obliques'], 4, 3, 3, 36, 1.4, 'power_rfd', 'seconds', 20, 35, 2, 3, 60, 4],
  'box-depth-drop': [6, 3, 'lower', ['quads', 'calves_achilles'], ['glutes', 'hamstrings', 'tibialis_foot'], 4, 5, 5, 48, 1.2, 'plyometric_reactive', 'reps', 4, 8, 2, 4, 120, 4],
  'box-jump': [7, 3, 'lower', ['quads', 'glutes'], ['calves_achilles', 'hamstrings'], 5, 3, 4, 48, 1.3, 'power_rfd', 'reps', 4, 8, 2, 4, 120, 5],

  // === MOCAP BATCH 1 (overlay exercises) ===
  'tibialis-raise': [3, 1, 'lower', ['tibialis_foot'], [], 1, 1, 2, 24, 1.8, 'strength_endurance', 'reps', 12, 25, 1, 3, 45, 3],
  'single-leg-calf-hold': [5, 1, 'lower', ['calves_achilles'], ['tibialis_foot'], 2, 1, 3, 24, 1.7, 'strength_endurance', 'seconds', 20, 45, 1, 3, 45, 3],
  'bent-knee-soleus-hold': [4, 1, 'lower', ['calves_achilles'], ['quads', 'tibialis_foot'], 2, 1, 3, 24, 1.7, 'strength_endurance', 'seconds', 30, 45, 1, 3, 45, 3],
  'pallof-press': [3, 2, 'core', ['core_obliques', 'core_anterior'], ['anterior_delts', 'glutes'], 2, 1, 1, 24, 1.8, 'strength_endurance', 'reps', 8, 12, 2, 4, 45, 4],
  'banded-glute-bridge': [2, 1, 'lower', ['glutes'], ['hamstrings', 'core_anterior'], 1, 1, 1, 24, 1.9, 'hypertrophy', 'reps', 10, 20, 2, 4, 45, 4],
  'prone-y-raise': [2, 2, 'upper', ['upper_back_scapular', 'lateral_posterior_delts'], ['lower_back_erectors'], 1, 2, 1, 24, 1.9, 'hypertrophy', 'reps', 8, 15, 2, 4, 45, 4],
  'band-external-rotation': [2, 1, 'upper', ['lateral_posterior_delts', 'upper_back_scapular'], [], 1, 1, 2, 24, 1.9, 'strength_endurance', 'reps', 10, 15, 2, 4, 45, 4],
  'banded-monster-walk': [3, 1, 'lower', ['glutes'], ['quads', 'core_obliques'], 2, 1, 1, 24, 1.8, 'strength_endurance', 'reps', 10, 20, 2, 3, 45, 4],
  'alternate-leg-bound': [6, 3, 'lower', ['glutes', 'quads'], ['calves_achilles', 'hamstrings', 'hip_flexors_adductors'], 4, 4, 4, 48, 1.3, 'plyometric_reactive', 'reps', 4, 8, 2, 4, 90, 4],
  'wrist-extensor-curl': [3, 1, 'upper', ['forearm_extensors_pronators'], ['finger_flexors'], 1, 1, 2, 24, 1.8, 'hypertrophy', 'reps', 10, 20, 1, 3, 45, 4],
};

const BUILT_METADATA = {};
for (const [id, tuple] of Object.entries(RAW_METADATA)) {
  BUILT_METADATA[id] = buildMeta(tuple);
}

export const EXERCISE_METADATA = Object.freeze(BUILT_METADATA);

export function getExerciseMetadata(id) {
  if (typeof id !== 'string') return null;
  return Object.hasOwn(EXERCISE_METADATA, id) ? EXERCISE_METADATA[id] : null;
}

export function enrichExerciseWithMetadata(ex, profile = null) {
  if (!ex || typeof ex !== 'object') return ex;
  const meta = getExerciseMetadata(ex.id);
  const profileFields = profile && typeof profile === 'object'
    ? {
        pattern: profile.pattern,
        stressZones: profile.stressZones,
        unit: profile.unit,
        metabolicWeight: profile.metabolicWeight,
      }
    : {};
  return {
    ...profileFields,
    ...(meta || {}),
    ...ex,
    metadata: meta,
  };
}

function hasGearForName(gearName, gearSet) {
  if (!gearSet) return true;
  const g = gearName || 'Bodyweight';
  if (g === 'Bodyweight' || g === 'Clear wall') return true;
  if (g === 'Pull-up bar') return gearSet.has('bar');
  if (g === 'Resistance band') return gearSet.has('band');
  if (g === 'Pinch block') return gearSet.has('pinch');
  if (g === 'Weight plates') return gearSet.has('plates');
  if (g === 'Dumbbells') return gearSet.has('dumbbells');
  if (g === 'Kettlebells') return gearSet.has('kettlebells');
  if (g === 'Weighted vest') return gearSet.has('vest');
  if (g === 'Pulley + bar') return gearSet.has('pulley');
  if (g === 'Training bench') return gearSet.has('bench');
  if (g.startsWith('Plyo box')) return gearSet.has('box');
  if (g.startsWith('Beastmaker')) return gearSet.has('bm1000') || gearSet.has('bm2000');
  return true;
}

function getSorenessViolationScore(meta, prof, soreness) {
  if (!soreness || typeof soreness !== 'object') return 0;
  let score = 0;
  const zones = Array.isArray(prof?.stressZones) ? prof.stressZones : [];
  for (const z of zones) {
    const level = Number(soreness[z]) || 0;
    if (level >= 2) score += level * 10;
    else if (level === 1 && meta && meta.tendonLoad >= 4) score += 3;
  }
  return score;
}

function isCandidateAllowed(candId, { gearSet, soreness, fingerBlocked, profiles, isRegression }) {
  const meta = getExerciseMetadata(candId);
  if (!meta) return false;
  const gearName = INTERNAL_GEAR_MAP[candId] || 'Bodyweight';
  if (!hasGearForName(gearName, gearSet)) return false;
  if (fingerBlocked && HEAVY_FINGER_IDS.has(candId)) return false;

  const prof = profiles && Object.hasOwn(profiles, candId) ? profiles[candId] : null;
  const soreScore = getSorenessViolationScore(meta, prof, soreness);
  // When progressing, strictly block moderate/severe soreness (>= 2 on any stressZone).
  // When regressing, we prefer non-sore candidates via sorting, and only allow sore ones if no non-sore exists.
  if (!isRegression && soreScore >= 20) return false;
  return true;
}

/**
 * Traverses regressions/progressions ladders monotonically by difficulty
 * while respecting equipment, fingerBlocked, and soreness/tendon constraints.
 */
export function resolveProgressionStep(
  exerciseId,
  stepDelta = 0,
  { equipmentIds = null, soreness = null, fingerBlocked = false, profiles = null } = {},
) {
  const startMeta = getExerciseMetadata(exerciseId);
  if (!startMeta) {
    return {
      exerciseId,
      id: exerciseId,
      difficulty: null,
      stepsRequested: stepDelta,
      stepsTaken: 0,
      path: [exerciseId],
      meta: null,
    };
  }

  const gearSet = equipmentIds == null
    ? null
    : equipmentIds instanceof Set
      ? equipmentIds
      : new Set(Array.isArray(equipmentIds) ? equipmentIds : []);

  const delta = Math.trunc(Number(stepDelta) || 0);
  if (delta === 0) {
    return {
      exerciseId,
      id: exerciseId,
      difficulty: startMeta.difficulty,
      stepsRequested: 0,
      stepsTaken: 0,
      path: [exerciseId],
      meta: startMeta,
    };
  }

  const ladderProfiles = profiles || INTERNAL_LADDERS;
  const isRegression = delta < 0;
  const stepsToTake = Math.abs(delta);
  let currentId = exerciseId;
  let currentMeta = startMeta;
  const path = [currentId];
  const visited = new Set([currentId]);

  for (let step = 0; step < stepsToTake; step += 1) {
    const prof = ladderProfiles && Object.hasOwn(ladderProfiles, currentId) ? ladderProfiles[currentId] : null;
    const rawCandidates = isRegression
      ? (prof?.regressions || [])
      : (prof?.progressions || []);

    const valid = [];
    for (let index = 0; index < rawCandidates.length; index += 1) {
      const candId = rawCandidates[index];
      if (visited.has(candId)) continue;
      const candMeta = getExerciseMetadata(candId);
      if (!candMeta) continue;
      if (isRegression && candMeta.difficulty > currentMeta.difficulty) continue;
      if (!isRegression && candMeta.difficulty < currentMeta.difficulty) continue;
      if (!isCandidateAllowed(candId, { gearSet, soreness, fingerBlocked, profiles: ladderProfiles, isRegression })) {
        continue;
      }
      const candProf = ladderProfiles && Object.hasOwn(ladderProfiles, candId) ? ladderProfiles[candId] : null;
      const soreScore = getSorenessViolationScore(candMeta, candProf, soreness);
      valid.push({
        id: candId,
        meta: candMeta,
        soreScore,
        diffDelta: Math.abs(candMeta.difficulty - currentMeta.difficulty),
        index,
      });
    }

    if (valid.length === 0) break;

    valid.sort((a, b) => {
      // 1. Prefer lower soreness violation score
      if (a.soreScore !== b.soreScore) return a.soreScore - b.soreScore;
      // 2. Prefer strictly monotonic step (diffDelta > 0) over tie (diffDelta === 0)
      const aStrict = a.diffDelta > 0 ? 0 : 1;
      const bStrict = b.diffDelta > 0 ? 0 : 1;
      if (aStrict !== bStrict) return aStrict - bStrict;
      // 3. Smallest difficulty jump (closest rung on the ladder)
      if (a.diffDelta !== b.diffDelta) return a.diffDelta - b.diffDelta;
      // 4. Lower tendonLoad when equal difficulty
      if (a.meta.tendonLoad !== b.meta.tendonLoad) return a.meta.tendonLoad - b.meta.tendonLoad;
      // 5. Preserve EXERCISE_PROFILES ladder order
      return a.index - b.index;
    });

    const chosen = valid[0];
    currentId = chosen.id;
    currentMeta = chosen.meta;
    visited.add(currentId);
    path.push(currentId);
  }

  return {
    exerciseId: currentId,
    id: currentId,
    difficulty: currentMeta.difficulty,
    stepsRequested: delta,
    stepsTaken: isRegression ? -(path.length - 1) : path.length - 1,
    path,
    meta: currentMeta,
  };
}

export function validateExerciseMetadataEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (!Number.isInteger(entry.difficulty) || entry.difficulty < 1 || entry.difficulty > 10) return false;
  if (!Number.isInteger(entry.skillComplexity) || entry.skillComplexity < 1 || entry.skillComplexity > 5) return false;
  if (!VALID_TIER_SET.has(entry.tier)) return false;
  if (!VALID_REGION_SET.has(entry.bodyRegion)) return false;
  if (!Array.isArray(entry.primaryMuscles) || entry.primaryMuscles.length === 0) return false;
  if (!entry.primaryMuscles.every(m => VALID_MUSCLE_SET.has(m))) return false;
  if (!Array.isArray(entry.secondaryMuscles)) return false;
  if (!entry.secondaryMuscles.every(m => VALID_MUSCLE_SET.has(m))) return false;
  if (!Number.isInteger(entry.cnsDemand) || entry.cnsDemand < 1 || entry.cnsDemand > 5) return false;
  if (!Number.isInteger(entry.eccentricLoad) || entry.eccentricLoad < 1 || entry.eccentricLoad > 5) return false;
  if (!Number.isInteger(entry.tendonLoad) || entry.tendonLoad < 1 || entry.tendonLoad > 5) return false;
  if (![24, 36, 48, 72].includes(entry.recoveryHours)) return false;
  if (typeof entry.stimulusToFatigueRatio !== 'number' || entry.stimulusToFatigueRatio < 0.5 || entry.stimulusToFatigueRatio > 2.0) return false;
  if (!VALID_STIMULUS_SET.has(entry.primaryStimulus)) return false;
  const d = entry.doseEnvelope;
  if (!d || typeof d !== 'object') return false;
  if (!['reps', 'seconds', 'kg_hang'].includes(d.unit)) return false;
  if (!Array.isArray(d.optimalRange) || d.optimalRange.length !== 2 || d.optimalRange[0] > d.optimalRange[1]) return false;
  if (!Array.isArray(d.rirRange) || d.rirRange.length !== 2 || d.rirRange[0] > d.rirRange[1]) return false;
  if (!Number.isFinite(d.minRestSec) || d.minRestSec < 0) return false;
  if (!Number.isInteger(d.maxSets) || d.maxSets < 1) return false;
  return true;
}
