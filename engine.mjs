import { MOCAP_EXERCISES } from './mocap-exercises.mjs';
import { enrichExerciseWithMetadata } from './exercise-metadata.mjs';

export const plans = [
  { id: 'climb', name: 'Climbing & finger strength', category: 'Climbing', description: 'Unified climbing and Beastmaker finger training: edge strength, repeaters, pinch, pulling power, steep-wall core, and slab control.', focus: 'Beastmaker grip, pulling, core & climbing strength', level: 'All levels' },
  { id: 'run', name: 'Runner’s strength', category: 'Running', description: 'Build single-leg strength, eccentric hamstring resilience, reactive plyometrics, and trunk control for running.', focus: 'Single-leg power, hips, calves and plyometrics', level: 'All levels' },
  { id: 'cali', name: 'Calisthenics strength & conditioning', category: 'Calisthenics', description: 'Build demanding full-body calisthenics strength and sweat-inducing conditioning across squat, push, pull, and core.', focus: 'Full-body strength & conditioning', level: 'Beginner to advanced' },
  { id: 'hands', name: 'Handstand walking', category: 'Handstands', description: 'Build from floor weight shifts to controlled handstand steps.', focus: 'Balance, shoulder support and weight transfer', level: 'Progressive' },
];

export const climbFocuses = [
  { id: 'full', name: 'Full Climbing' },
  { id: 'fingers', name: 'Fingerboard Focus' },
];

// Climbing grade scale (French 6a–8c) calibrating Beastmaker load targets, edge depths, and hold complexity.
export const climbingGrades = [
  { id: '6a',  label: '6a',  tier: 'foundation',   maxHangPctBw: 1.00, defaultEdgeMm: 25, description: 'Bodyweight hangs on deep/20 mm edges, 3F drag, and 35° slopers.' },
  { id: '6a+', label: '6a+', tier: 'foundation',   maxHangPctBw: 1.05, defaultEdgeMm: 22, description: 'Lightly loaded 4F half-crimp, 3F open drag, and deep 2F pockets.' },
  { id: '6b',  label: '6b',  tier: 'foundation',   maxHangPctBw: 1.10, defaultEdgeMm: 20, description: '20 mm benchmark edge at +5–10% BW plus 3F drag and slopers.' },
  { id: '6b+', label: '6b+', tier: 'foundation',   maxHangPctBw: 1.15, defaultEdgeMm: 20, description: 'Structured +10–15% BW half-crimp, 3F pockets, and repeaters.' },
  { id: '6c',  label: '6c',  tier: 'foundation',   maxHangPctBw: 1.20, defaultEdgeMm: 20, description: 'Consistent +15–20% BW on 20 mm plus deep 2F pockets and slopers.' },
  { id: '6c+', label: '6c+', tier: 'foundation',   maxHangPctBw: 1.25, defaultEdgeMm: 20, description: 'Transitioning to +20–25% BW max hangs and medium 2F pockets.' },
  { id: '7a',  label: '7a',  tier: 'intermediate', maxHangPctBw: 1.30, defaultEdgeMm: 20, description: 'Heavy 20 mm max hangs (+25–30% BW), 3F drag, and front/middle-2 pockets.' },
  { id: '7a+', label: '7a+', tier: 'intermediate', maxHangPctBw: 1.35, defaultEdgeMm: 18, description: 'Multi-grip strength across 18–20 mm edges, 35°/45° slopers, and pockets.' },
  { id: '7b',  label: '7b',  tier: 'intermediate', maxHangPctBw: 1.40, defaultEdgeMm: 18, description: '+35–40% BW max hangs, offset asymmetric hangs, and multi-hold repeaters.' },
  { id: '7b+', label: '7b+', tier: 'intermediate', maxHangPctBw: 1.45, defaultEdgeMm: 16, description: '+40–45% BW half-crimp, 16 mm edges, and weighted 2F pockets.' },
  { id: '7c',  label: '7c',  tier: 'intermediate', maxHangPctBw: 1.50, defaultEdgeMm: 15, description: '+45–50% BW on 15–18 mm edges, shallow 2F pockets, and 45° slopers.' },
  { id: '7c+', label: '7c+', tier: 'intermediate', maxHangPctBw: 1.55, defaultEdgeMm: 14, description: '+50–55% BW recruitment hangs, 14 mm micro-edges, and assisted one-arm prep.' },
  { id: '8a',  label: '8a',  tier: 'elite',        maxHangPctBw: 1.62, defaultEdgeMm: 14, description: '+55–65% BW max hangs, pulley-assisted one-arm hangs, and 14 mm micro-crimps.' },
  { id: '8a+', label: '8a+', tier: 'elite',        maxHangPctBw: 1.68, defaultEdgeMm: 12, description: '+65–70% BW recruitment, one-arm 20 mm progressions, and shallow 2F pockets.' },
  { id: '8b',  label: '8b',  tier: 'elite',        maxHangPctBw: 1.75, defaultEdgeMm: 12, description: '+70–75% BW max force, one-arm half-crimp & 3F drag, and 22° sloper compression.' },
  { id: '8b+', label: '8b+', tier: 'elite',        maxHangPctBw: 1.82, defaultEdgeMm: 10, description: '+75–82% BW micro-edge hangs (10–12 mm), one-arm hangs, and mono conditioning.' },
  { id: '8c',  label: '8c',  tier: 'elite',        maxHangPctBw: 1.90, defaultEdgeMm: 10, description: 'Elite +80–90% BW max force, full one-arm 20 mm hangs, 10 mm micro-crimps, and monos.' },
];

const gradeById = new Map(climbingGrades.map(g => [g.id, g]));
const gradeIndex = id => {
  const idx = climbingGrades.findIndex(g => g.id === id);
  return idx >= 0 ? idx : 6; // default 7a
};

// Beastmaker workouts select the finger protocol. Grade (6a–8c) calibrates holds, depths, and %BW loads.
export const fingerWorkouts = [
  { id: 'a', name: 'A · Max force & recruitment', description: 'Eva López / Lattice style: 4F half-crimp, 3F open drag, sloper compression, and 2F pocket or one-arm recruitment.' },
  { id: 'b', name: 'B · Pro multi-grip circuit (5 holds)', description: 'Full-board 5-hold rotation: slopers, 4F half-crimp, 3F open drag, front-2 pockets, and back-2 pockets.' },
  { id: 'c', name: 'C · Minimum edge & micro-crimp', description: 'Edge specialist: central flat edge, bottom micro-edges (15→10 mm), shallow 2F pockets, and sloper counterbalance.' },
  { id: 'd', name: 'D · Hard 7:3 repeaters (multi-hold)', description: 'Anderson-style 7 s on / 3 s off endurance rotating across 4F edges, slopers, 3F drag, 2F pockets, and pinch.' },
  { id: 'e', name: 'E · Asymmetric, one-arm & pocket power', description: 'Offset high/low hangs, central-edge one-arm hangs (7b+–8c), front/back/shallow 2F pockets, and 8b–8c monos.' },
  { id: 'f', name: 'F · Density hangs & capacity', description: 'Grippy / Tyler Nelson style 20–30 s submaximal density hangs, 3F drag, slopers, pockets, and pinch endurance.' },
  { id: 'g', tier: 'elite', name: 'G · Elite one-arm & micro-crimp max force', description: 'Elite 8a–8c max recruitment: 5-set one-arm hangs, bottom micro-crimps (10–14 mm), heavy 4F half-crimp, small 3F drag, and pinch.' },
  { id: 'h', tier: 'elite', name: 'H · Elite pocket & mono power (2F / 1F)', description: 'Elite pocket power: shallow 14 mm 2F pockets, single-finger monos, back-2 and front-2 pockets, and small 3F open drag.' },
  { id: 'i', tier: 'elite', name: 'I · Elite hard-edge 7:3 repeaters', description: 'High-output anaerobic capacity: 7:3 repeaters across 4F edges, bottom micro-edges, shallow 2F pockets, steep slopers, and 3F drag.' },
  { id: 'j', tier: 'elite', name: 'J · Elite sloper, offset & unilateral', description: 'Elite steep-wall compression & lock-off: one-arm hangs, offset low-edge/sloper hangs, 22°/45° slopers, micro-crimps, and pinch.' },
  { id: 'k', name: 'K · Explosive RFD & snap pulls', description: 'Levernier & Laffaye style rapid force onset (0–200 ms): 3 s explosive snap pulls on 20 mm edges, 3F drag, slopers, and pockets with full rest.' },
];

const hangDrills = new Set([
  'board-hang', 'bm-ramp-hang', 'bm-max-hang', 'bm-rfd-pull', 'bm-density-hang', 'bm-repeaters', 'bm-min-edge', 'bm-pocket',
  'bm-3f-drag', 'bm-sloper-hang', 'bm-front2-pocket', 'bm-back2-pocket', 'bm-shallow-pocket',
  'bm-center-edge', 'bm-offset-hang', 'bm-one-arm-hang', 'bm-mono-hang',
]);

function roundHalfKg(n) {
  return Math.round(n * 2) / 2;
}

function fingerHoldMeta(stepId, board, grade, bwRef = 70) {
  const is2000 = board === 'Beastmaker 2000';
  const gIdx = gradeIndex(grade.id);
  const elite = grade.tier === 'elite';
  const found = grade.tier === 'foundation';
  const bw = Number.isFinite(Number(bwRef)) && Number(bwRef) > 0 ? Math.max(30, Math.min(200, Number(bwRef))) : 70;

  const pctLoad = (intensityPct, mult = 1, unilateral = false) => {
    const totalRatio = grade.maxHangPctBw * (intensityPct / 100) * mult;
    const rawPctBw = unilateral ? Math.round((totalRatio * 0.54 - 1) * 100) : Math.round((totalRatio - 1) * 100);
    return {
      recommendedLoadPctBw: rawPctBw,
      recommendedLoadKg: roundHalfKg((bw * rawPctBw) / 100),
    };
  };

  switch (stepId) {
    case 'bm-ramp-hang':
      return {
        boardHoldKey: 'deep-edge',
        gripType: '4F Open / Half-Crimp Ramp',
        holdName: is2000 ? 'BM2000 Upper 20 mm Edge Pair' : 'BM1000 Top Deep 4F Edges',
        edgeMm: is2000 ? 20 : 35,
        intensityPct: 60,
        recommendedLoadPctBw: -20,
        recommendedLoadKg: roundHalfKg((bw * -20) / 100),
        gradeRange: '6a–8c',
      };
    case 'board-hang':
      return {
        boardHoldKey: 'large-edge',
        gripType: '4F Open-Hand (Assisted)',
        holdName: is2000 ? 'BM2000 Upper 20 mm Edge Pair' : 'BM1000 Middle 20 mm Edge Pair',
        edgeMm: 20,
        intensityPct: 65,
        recommendedLoadPctBw: -15,
        recommendedLoadKg: roundHalfKg((bw * -15) / 100),
        gradeRange: '6a–8c',
      };
    case 'bm-density-hang': {
      const intensityPct = elite ? 74 : found ? 65 : 70;
      return {
        boardHoldKey: 'deep-edge',
        gripType: '4F Open / Half-Crimp Density Hang',
        holdName: is2000 ? 'BM2000 Upper 20 mm 4F Edges' : 'BM1000 Top Deep 4F Edges',
        edgeMm: is2000 ? 20 : 35,
        intensityPct,
        ...pctLoad(intensityPct),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-max-hang': {
      const intensityPct = elite ? 93 : found ? 88 : 92;
      const edgeMm = is2000 ? (elite ? 14 : 18) : (found && gIdx <= 1 ? 30 : 20);
      return {
        boardHoldKey: found && !is2000 && gIdx === 0 ? 'deep-edge' : 'large-edge',
        gripType: '4F Half-Crimp',
        holdName: is2000 ? `BM2000 Outer ${edgeMm} mm 4F Edges` : (found && gIdx === 0 ? 'BM1000 Top Deep 4F Edges' : 'BM1000 Middle 20 mm 4F Edges'),
        edgeMm,
        intensityPct,
        ...pctLoad(intensityPct),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-rfd-pull': {
      const intensityPct = elite ? 85 : found ? 78 : 82;
      return {
        boardHoldKey: 'large-edge',
        gripType: '4F Half-Crimp (Explosive RFD)',
        holdName: is2000 ? 'BM2000 Upper 20 mm 4F Edges' : 'BM1000 Middle 20 mm 4F Edges',
        edgeMm: 20,
        intensityPct,
        ...pctLoad(intensityPct, 0.92),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-repeaters': {
      const intensityPct = elite ? 76 : found ? 70 : 73;
      return {
        boardHoldKey: 'large-edge',
        gripType: '4F Half-Crimp (7:3 Repeaters)',
        holdName: is2000 ? 'BM2000 Outer 18–20 mm 4F Edges' : 'BM1000 Middle 20 mm 4F Edges',
        edgeMm: is2000 ? 18 : 20,
        intensityPct,
        ...pctLoad(intensityPct),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-min-edge': {
      const intensityPct = elite ? 90 : 85;
      const edgeMm = is2000 ? (elite ? 10 : 12) : (elite ? 14 : 15);
      return {
        boardHoldKey: 'small-edge',
        gripType: '4F Micro-Crimp (Half-Crimp)',
        holdName: is2000 ? `BM2000 Bottom ${edgeMm} mm Micro-Edges` : `BM1000 Bottom ${edgeMm} mm Small Edges`,
        edgeMm,
        intensityPct,
        ...pctLoad(intensityPct, 0.88),
        gradeRange: '6b–8c',
      };
    }
    case 'bm-3f-drag': {
      const small = elite || gIdx >= 11;
      const intensityPct = elite ? 90 : 84;
      const edgeMm = small ? (is2000 ? 14 : 18) : (is2000 ? 22 : 30);
      return {
        boardHoldKey: small ? 'three-finger-small' : 'three-finger-pocket',
        gripType: '3F Open-Hand Drag',
        holdName: small
          ? (is2000 ? 'BM2000 Bottom Small 3F Pockets' : 'BM1000 Bottom Small 3F Pockets')
          : (is2000 ? 'BM2000 Upper 3F Pockets' : 'BM1000 Middle Deep 3F Pockets'),
        edgeMm,
        intensityPct,
        ...pctLoad(intensityPct, 0.9),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-sloper-hang': {
      const steep = elite || gIdx >= 10;
      const mid = !found && !steep;
      const intensityPct = elite ? 88 : 80;
      const boardHoldKey = steep ? 'sloper-22' : (mid && is2000 ? 'sloper-45' : 'sloper-35');
      return {
        boardHoldKey,
        gripType: steep
          ? (is2000 ? '22° Flat Sloper Compression' : '20° Center Sloper Compression')
          : (mid && is2000 ? '45° Outer Sloper Compression' : '35° Sloper Compression'),
        holdName: steep
          ? (is2000 ? 'BM2000 Center 22° Sloper' : 'BM1000 Center 20° Sloper')
          : (mid && is2000 ? 'BM2000 Outer 45° Slopers' : (is2000 ? 'BM2000 Mid 35° Slopers' : 'BM1000 Top 35° Slopers')),
        edgeMm: null,
        intensityPct,
        ...pctLoad(intensityPct, 0.85),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-front2-pocket': {
      const intensityPct = elite ? 88 : 80;
      return {
        boardHoldKey: 'front-two-pocket',
        gripType: 'Front-2 Pocket (Index + Middle)',
        holdName: is2000 ? 'BM2000 Upper Incut 2F Pockets' : 'BM1000 Top Deep 2F Pockets',
        edgeMm: is2000 ? 24 : 38,
        intensityPct,
        ...pctLoad(intensityPct, 0.82),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-back2-pocket': {
      const intensityPct = elite ? 86 : 78;
      return {
        boardHoldKey: 'back-two-pocket',
        gripType: 'Back-2 Pocket (Middle + Ring / Ring + Pinky)',
        holdName: is2000 ? 'BM2000 Inner Back-2 Pockets' : 'BM1000 Middle 22 mm Back-2 Pockets',
        edgeMm: is2000 ? 20 : 22,
        intensityPct,
        ...pctLoad(intensityPct, 0.78),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-pocket': {
      const intensityPct = elite ? 88 : 82;
      return {
        boardHoldKey: 'middle-two-pocket',
        gripType: 'Middle-2 Pocket (Middle + Ring)',
        holdName: is2000 ? 'BM2000 Middle 2F Pockets' : 'BM1000 Middle 22 mm 2F Pockets',
        edgeMm: 22,
        intensityPct,
        ...pctLoad(intensityPct, 0.84),
        gradeRange: '6b–8c',
      };
    }
    case 'bm-shallow-pocket': {
      const intensityPct = elite ? 88 : 82;
      return {
        boardHoldKey: 'shallow-two-pocket',
        gripType: 'Shallow 2F Pocket (Middle + Ring)',
        holdName: is2000 ? 'BM2000 Bottom 14 mm Shallow 2F Pockets' : 'BM1000 Bottom 15 mm Shallow 2F Pockets',
        edgeMm: is2000 ? 14 : 15,
        intensityPct,
        ...pctLoad(intensityPct, 0.78),
        gradeRange: '7a–8c',
      };
    }
    case 'bm-center-edge': {
      const lower = elite && is2000;
      const intensityPct = elite ? 91 : 86;
      return {
        boardHoldKey: lower ? 'center-bottom-edge' : 'center-top-edge',
        gripType: 'Narrow Central 4F Half-Crimp',
        holdName: is2000
          ? (lower ? 'BM2000 Center Bottom 14 mm Flat Edge' : 'BM2000 Center Upper 20 mm Flat Edge')
          : 'BM1000 Center Middle 4F Edge',
        edgeMm: lower ? 14 : 20,
        intensityPct,
        ...pctLoad(intensityPct, 0.94),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-offset-hang': {
      const useSloperAssist = found || elite;
      const intensityPct = 86;
      return {
        boardHoldKey: useSloperAssist ? 'offset-sloper-edge' : 'offset-pair',
        gripType: useSloperAssist ? 'Offset Asymmetric (Low Edge + High Sloper)' : 'Offset Asymmetric (Primary Low / Assist High)',
        holdName: useSloperAssist
          ? (is2000 ? 'BM2000 Bottom 12 mm + Top 35° Sloper Offset' : 'BM1000 Bottom 15 mm + Top 35° Sloper Offset')
          : (is2000 ? 'BM2000 Bottom 12 mm + Upper 20 mm Offset' : 'BM1000 Bottom 15 mm + Middle 20 mm Offset'),
        edgeMm: is2000 ? 12 : 15,
        intensityPct,
        ...pctLoad(intensityPct, 0.92),
        gradeRange: '6a–8c',
      };
    }
    case 'bm-one-arm-hang': {
      const micro = gIdx >= 14; // 8b+
      const intensityPct = 92;
      return {
        boardHoldKey: micro && is2000 ? 'center-bottom-edge' : 'center-top-edge',
        gripType: gIdx >= 15 ? 'One-Arm 4F Half-Crimp / 3F Drag' : 'Pulley-Assisted One-Arm Hang',
        holdName: is2000
          ? (micro ? 'BM2000 Center Bottom 14 mm Edge' : 'BM2000 Center Upper 20 mm Edge')
          : 'BM1000 Central 4F Edge',
        edgeMm: micro && is2000 ? 14 : 20,
        intensityPct,
        ...pctLoad(intensityPct, 1, true),
        gradeRange: '7b+–8c',
      };
    }
    case 'bm-mono-hang': {
      const small = gIdx >= 15; // 8b+ / 8c
      const intensityPct = 82;
      return {
        boardHoldKey: small && is2000 ? 'mono-pocket-small' : 'mono-pocket',
        gripType: 'Mono (Middle Finger Open-Hand)',
        holdName: is2000
          ? (small ? 'BM2000 Bottom Shallow Monos' : 'BM2000 Upper Deep Monos')
          : 'BM1000 Bottom Shallow Pocket (1F)',
        edgeMm: is2000 ? (small ? 18 : 26) : 15,
        intensityPct,
        ...pctLoad(intensityPct, 0.72),
        gradeRange: '8a+–8c',
      };
    }
    default:
      return null;
  }
}

export function getFingerHoldMeta(stepId, board = 'Beastmaker 1000', climbingGrade = '7a', bodyweightKg = 70) {
  const grade = gradeById.get(climbingGrade) ?? gradeById.get('7a');
  const bw = Number.isFinite(Number(bodyweightKg)) && Number(bodyweightKg) > 0 ? Math.max(30, Math.min(200, Number(bodyweightKg))) : 70;
  const boardName = board === 'bm2000' || board === 'Beastmaker 2000' ? 'Beastmaker 2000' : 'Beastmaker 1000';
  return fingerHoldMeta(stepId, boardName, grade, bw);
}

function hangWorkPerSet(step) {
  if (step.rfd) {
    const reps = step.reps || 3;
    const repRest = step.repRest ?? 15;
    return reps * (step.work + repRest);
  }
  return step.repeater ? step.work : (step.bothSides ? 2 * step.work + 5 : step.work);
}

function buildHangExerciseExtra(step, board, grade, bwRef = 70) {
  let meta = fingerHoldMeta(step.id, board, grade, bwRef);
  if (meta && Number(step.intensityBoost) > 0) {
    const basePct = Math.max(1, Number(meta.intensityPct) || 85);
    const boostedPct = Math.min(98, basePct + Number(step.intensityBoost));
    const ratio = boostedPct / basePct;
    const bw = Number.isFinite(Number(bwRef)) && Number(bwRef) > 0 ? Math.max(30, Math.min(200, Number(bwRef))) : 70;
    const boostedTotalBwRatio = (1 + (meta.recommendedLoadPctBw / 100)) * ratio;
    const boostedPctBw = Math.round((boostedTotalBwRatio - 1) * 100);
    meta = {
      ...meta,
      intensityPct: boostedPct,
      recommendedLoadPctBw: boostedPctBw,
      recommendedLoadKg: roundHalfKg((bw * boostedPctBw) / 100),
    };
  }
  const loadStr = meta
    ? (meta.recommendedLoadPctBw > 0 ? `+${meta.recommendedLoadPctBw}% BW`
      : meta.recommendedLoadPctBw < 0 ? `${meta.recommendedLoadPctBw}% BW assisted` : 'bodyweight')
    : '';
  const setupNote = step.setupSec ? ` (+${step.setupSec} s setup)` : '';
  const rfdReps = step.reps || 3;
  const rfdRepRest = step.repRest ?? 15;
  const dose = step.repeater
    ? `${step.sets} sets × ${Math.round(step.work / 10)} reps of 7 s on / 3 s off (${loadStr || '70–75% max'}). Rest ${step.rest} s between sets${setupNote}.`
    : step.rfd
      ? `${step.sets} sets × ${rfdReps} explosive ${step.work} s snap pulls (${rfdRepRest} s off, ${loadStr || '80–85% max'}). Rest ${step.rest} s between sets${setupNote}.`
      : meta
        ? `${step.sets} × ${step.work} s${step.bothSides ? ' per arm' : ''} · ${meta.gripType} (${loadStr}). Rest ${step.rest} s between sets${setupNote}.`
        : `${step.sets} × ${step.work} s${step.bothSides ? ' per hand' : ''} heavy, effort 8/10. Rest ${step.rest} s between sets${setupNote}.`;
  const intervals = step.repeater
    ? {
        mode: 'repeater',
        workSec: 7,
        restSec: 3,
        reps: Math.max(1, Math.round(step.work / 10)),
        sets: step.sets,
        setRestSec: step.rest,
        perSide: Boolean(step.bothSides),
      }
    : step.rfd
      ? {
          mode: 'repeater',
          workSec: step.work,
          restSec: rfdRepRest,
          reps: rfdReps,
          sets: step.sets,
          setRestSec: step.rest,
          perSide: Boolean(step.bothSides),
        }
      : {
          mode: 'hang',
          workSec: step.work,
          restSec: step.rest,
          reps: 1,
          sets: step.sets,
          setRestSec: step.rest,
          perSide: Boolean(step.bothSides),
        };
  return {
    ...(meta || {}),
    dose,
    bothSides: Boolean(step.bothSides),
    intervals,
    seconds: step.seconds ?? step.sets * (hangWorkPerSet(step) + step.rest),
  };
}

function buildFingerSteps(workoutId, grade) {
  const gIdx = gradeIndex(grade.id);
  const elite = grade.tier === 'elite';
  const found = grade.tier === 'foundation';

  switch (workoutId) {
    case 'b': // Pro Multi-Grip Circuit (5 distinct holds across the full board)
      return [
        { id: 'bm-sloper-hang', sets: 3, work: 10, rest: 120 },
        { id: 'bm-max-hang', sets: 3, work: 10, rest: 150 },
        { id: 'bm-3f-drag', sets: 3, work: 10, rest: 150 },
        { id: 'bm-front2-pocket', sets: 3, work: 10, rest: 120 },
        { id: 'bm-back2-pocket', sets: 3, work: 10, rest: 120 },
      ];
    case 'c': // Minimum Edge & Micro-Crimp Specialist (4 distinct holds + pinch)
      return [
        { id: 'bm-center-edge', sets: 3, work: 10, rest: 150 },
        { id: 'bm-min-edge', sets: elite ? 5 : 4, work: 10, rest: 180 },
        { id: found ? 'bm-front2-pocket' : 'bm-shallow-pocket', sets: 3, work: 10, rest: 150 },
        { id: 'bm-sloper-hang', sets: 3, work: 10, rest: 120 },
        { id: 'pinch-lift', sets: 3, work: 8, rest: 120, pinch: true, bothSides: true },
      ];
    case 'd': // Hard 7:3 Repeaters (4 distinct holds + pinch)
      return [
        { id: 'bm-repeaters', sets: 3, work: 60, rest: 180, repeater: true },
        { id: 'bm-sloper-hang', sets: 2, work: 40, rest: 120, repeater: true },
        { id: 'bm-3f-drag', sets: 3, work: 60, rest: 150, repeater: true },
        { id: found ? 'bm-front2-pocket' : (elite ? 'bm-shallow-pocket' : 'bm-pocket'), sets: 2, work: 40, rest: 120, repeater: true },
        { id: 'pinch-hold', sets: 3, work: 30, rest: 120, pinch: true, bothSides: true },
      ];
    case 'e': // Asymmetric, One-Arm & Pocket Power (4 distinct holds across every grade)
      if (elite) {
        return [
          { id: 'bm-one-arm-hang', sets: 4, work: 7, rest: 180, bothSides: true },
          { id: 'bm-offset-hang', sets: 3, work: 10, rest: 150, bothSides: true },
          { id: 'bm-shallow-pocket', sets: 3, work: 10, rest: 150 },
          { id: gIdx >= 14 ? 'bm-mono-hang' : 'bm-back2-pocket', sets: 3, work: 8, rest: 150 },
        ];
      }
      if (gIdx >= 9) { // 7b+ to 7c+
        return [
          { id: 'bm-one-arm-hang', sets: 3, work: 7, rest: 180, bothSides: true },
          { id: 'bm-offset-hang', sets: 3, work: 10, rest: 150, bothSides: true },
          { id: 'bm-front2-pocket', sets: 3, work: 10, rest: 120 },
          { id: 'bm-shallow-pocket', sets: 3, work: 10, rest: 120 },
        ];
      }
      return [
        { id: 'bm-offset-hang', sets: 3, work: 10, rest: 150, bothSides: true },
        { id: 'bm-center-edge', sets: 3, work: 10, rest: 150 },
        { id: 'bm-front2-pocket', sets: 3, work: 10, rest: 120 },
        { id: 'bm-back2-pocket', sets: 3, work: 10, rest: 120 },
      ];
    case 'f': // Density Hangs & Capacity (Grippy / Tyler Nelson 20–30 s hangs)
      return [
        { id: 'bm-density-hang', sets: elite ? 4 : 3, work: 25, rest: 120 },
        { id: 'bm-3f-drag', sets: 3, work: 20, rest: 120 },
        { id: 'bm-sloper-hang', sets: 3, work: 20, rest: 120 },
        { id: found ? 'bm-front2-pocket' : 'bm-center-edge', sets: 3, work: 20, rest: 120 },
        { id: 'pinch-hold', sets: 3, work: 30, rest: 120, pinch: true, bothSides: true },
      ];
    case 'g': // Elite One-Arm & Micro-Crimp Max Force
      return [
        { id: 'bm-one-arm-hang', sets: 5, work: 7, rest: 180, bothSides: true, intensityBoost: 4 },
        { id: 'bm-min-edge', sets: 5, work: 10, rest: 180, intensityBoost: 5 },
        { id: 'bm-max-hang', sets: 4, work: 10, rest: 180, intensityBoost: 5 },
        { id: 'bm-3f-drag', sets: 4, work: 10, rest: 150, intensityBoost: 5 },
        { id: 'pinch-lift', sets: 4, work: 8, rest: 120, pinch: true, bothSides: true },
      ];
    case 'h': // Elite Pocket & Mono Power (2F / 1F)
      return [
        { id: 'bm-shallow-pocket', sets: 4, work: 10, rest: 180, intensityBoost: 5 },
        { id: 'bm-mono-hang', sets: 4, work: 8, rest: 180, intensityBoost: 5 },
        { id: 'bm-back2-pocket', sets: 4, work: 10, rest: 150, intensityBoost: 5 },
        { id: 'bm-front2-pocket', sets: 4, work: 10, rest: 150, intensityBoost: 5 },
        { id: 'bm-3f-drag', sets: 3, work: 10, rest: 150, intensityBoost: 5 },
      ];
    case 'i': // Elite Hard-Edge 7:3 Repeaters (Anaerobic Capacity)
      return [
        { id: 'bm-repeaters', sets: 4, work: 60, rest: 150, repeater: true, intensityBoost: 5 },
        { id: 'bm-min-edge', sets: 3, work: 60, rest: 150, repeater: true, intensityBoost: 4 },
        { id: 'bm-shallow-pocket', sets: 3, work: 50, rest: 150, repeater: true, intensityBoost: 4 },
        { id: 'bm-sloper-hang', sets: 3, work: 50, rest: 120, repeater: true, intensityBoost: 4 },
        { id: 'bm-3f-drag', sets: 3, work: 60, rest: 150, repeater: true, intensityBoost: 4 },
        { id: 'pinch-hold', sets: 3, work: 30, rest: 120, pinch: true, bothSides: true },
      ];
    case 'j': // Elite Sloper, Offset & Unilateral Compression
      return [
        { id: 'bm-one-arm-hang', sets: 4, work: 7, rest: 180, bothSides: true, intensityBoost: 4 },
        { id: 'bm-offset-hang', sets: 4, work: 10, rest: 150, bothSides: true, intensityBoost: 5 },
        { id: 'bm-sloper-hang', sets: 4, work: 10, rest: 150, intensityBoost: 5 },
        { id: 'bm-min-edge', sets: 4, work: 10, rest: 180, intensityBoost: 5 },
        { id: 'bm-3f-drag', sets: 3, work: 10, rest: 150, intensityBoost: 5 },
        { id: 'pinch-lift', sets: 4, work: 8, rest: 120, pinch: true, bothSides: true },
      ];
    case 'k': // Explosive RFD & Snap Pulls (Levernier & Laffaye 0-200 ms)
      return [
        { id: 'bm-rfd-pull', sets: 4, work: 3, reps: 3, repRest: 15, rest: 120, rfd: true },
        { id: 'bm-3f-drag', sets: 3, work: 3, reps: 3, repRest: 15, rest: 120, rfd: true },
        { id: 'bm-sloper-hang', sets: 3, work: 3, reps: 3, repRest: 15, rest: 120, rfd: true },
        { id: found ? 'bm-front2-pocket' : 'bm-center-edge', sets: 3, work: 3, reps: 3, repRest: 15, rest: 120, rfd: true },
        { id: 'pinch-lift', sets: 3, work: 5, rest: 120, pinch: true, bothSides: true },
      ];
    case 'a':
    default: // Max Force & Recruitment (4 distinct holds + pinch)
      if (elite) {
        return [
          { id: 'bm-max-hang', sets: 4, work: 10, rest: 180 },
          { id: 'bm-one-arm-hang', sets: 3, work: 7, rest: 180, bothSides: true },
          { id: 'bm-3f-drag', sets: 3, work: 10, rest: 150 },
          { id: 'bm-sloper-hang', sets: 3, work: 10, rest: 120 },
          { id: 'pinch-lift', sets: 3, work: 8, rest: 120, pinch: true, bothSides: true },
        ];
      }
      return [
        { id: 'bm-max-hang', sets: found ? 4 : 5, work: 10, rest: 180 },
        { id: 'bm-3f-drag', sets: 3, work: 10, rest: 150 },
        { id: 'bm-sloper-hang', sets: 3, work: 10, rest: 120 },
        { id: found ? 'bm-front2-pocket' : 'bm-pocket', sets: 3, work: 10, rest: 120 },
        { id: 'pinch-lift', sets: 3, work: 8, rest: 120, pinch: true, bothSides: true },
      ];
  }
}

// Rests shrink on short sessions; sets only drop as a last resort. Loads stay grade-calibrated.
function fingerSession(workoutId, budget, gear, board, gradeId = '7a', bwRef = 70) {
  const grade = gradeById.get(gradeId) ?? gradeById.get('7a');
  const steps = buildFingerSteps(workoutId, grade)
    .filter(step => !step.pinch || gear.has('pinch'))
    .map(step => ({ ...step }));
  const work = steps.reduce((n, s) => n + s.sets * hangWorkPerSet(s), 0);
  const planned = steps.reduce((n, s) => n + s.sets * (hangWorkPerSet(s) + s.rest), 0);
  const scale = planned > work ? Math.min(1, Math.max(0, (budget - work) / (planned - work))) : 1;
  for (const step of steps) {
    step.rest = Math.max(20, Math.round(step.rest * scale / 5) * 5);
    step.seconds = step.sets * (hangWorkPerSet(step) + step.rest);
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    while (steps[i].sets > 2 && steps.reduce((n, s) => n + s.seconds, 0) > budget) {
      steps[i].sets--;
      steps[i].seconds -= hangWorkPerSet(steps[i]) + steps[i].rest;
    }
  }
  while (steps.reduce((n, s) => n + s.seconds, 0) > budget) {
    const longest = steps.reduce((a, b) => (b.seconds > a.seconds ? b : a), steps[0]);
    if (longest.rest > 20) {
      longest.rest = Math.max(20, longest.rest - 5);
      longest.seconds = longest.sets * (hangWorkPerSet(longest) + longest.rest);
    } else if (longest.sets > 1) {
      longest.sets--;
      longest.seconds = longest.sets * (hangWorkPerSet(longest) + longest.rest);
    } else if (longest.rest > 15) {
      longest.rest -= 1;
      longest.seconds = longest.sets * (hangWorkPerSet(longest) + longest.rest);
    } else {
      break;
    }
  }

  // Distribute leftover budget cleanly into antagonist/core support OR step rest before formatting dose/intervals.
  let remaining = budget - steps.reduce((n, s) => n + s.seconds, 0);
  const antagonistSlots = [];
  if (remaining >= 45) {
    const pool = ['prone-w-pull', 'pike-push-up', 'tuck-hollow-hold', 'single-leg-bridge'];
    const k = remaining < 150 ? 1 : remaining < 360 ? 2 : remaining < 600 ? 3 : 4;
    const each = Math.floor(remaining / k);
    const rem = remaining % k;
    for (let i = 0; i < k; i++) {
      antagonistSlots.push({ id: pool[i], seconds: each + (i < rem ? 1 : 0) });
    }
    remaining = 0;
  } else if (remaining > 0) {
    for (const step of steps) {
      if (remaining < step.sets) continue;
      const addRest = Math.floor(remaining / step.sets);
      step.rest += addRest;
      step.seconds = step.sets * (hangWorkPerSet(step) + step.rest);
      remaining -= addRest * step.sets;
    }
    if (remaining > 0 && steps.length > 0) {
      steps[0].seconds += remaining;
      steps[0].setupSec = remaining;
      remaining = 0;
    }
  }

  const exercises = steps.map(step => {
    const [name, cue, , gearName] = getDrill(step.id);
    const extra = buildHangExerciseExtra(step, board, grade, bwRef);
    return {
      id: step.id,
      name,
      cue,
      gear: hangDrills.has(step.id) ? board : gearName,
      ...extra,
    };
  });

  for (const slot of antagonistSlots) {
    const [name, cue, doseFn, gearName = 'Bodyweight'] = getDrill(slot.id);
    const prescription = typeof doseFn === 'function' ? doseFn(slot.seconds) : doseFn;
    const bothSides = /per (side|hand)\b/.test(prescription);
    const count = typeof doseFn === 'function' && doseFn.count ? doseFn.count(slot.seconds) : 1;
    const rest = typeof doseFn === 'function' && doseFn.rest ? doseFn.rest : 60;
    const effort = typeof doseFn === 'function' && doseFn.effort ? doseFn.effort : Math.max(15, slot.seconds - rest);
    exercises.push({
      id: slot.id,
      name,
      cue,
      bothSides,
      gear: gearName,
      seconds: slot.seconds,
      dose: prescription,
      intervals: {
        mode: 'standard',
        workSec: effort,
        restSec: rest,
        reps: 1,
        sets: count,
        setRestSec: rest,
        perSide: bothSides,
      },
    });
  }

  if (remaining < 0) {
    let excess = -remaining;
    while (excess > 0) {
      const largest = exercises.reduce((a, b) => (b.seconds > a.seconds ? b : a), exercises[0]);
      if (largest.seconds <= 30) break;
      largest.seconds -= 1;
      excess -= 1;
    }
  }

  const note = scale < 0.999
    ? `Grade ${grade.label} protocol takes ~${Math.ceil(planned / 60)} min of finger work. Rests are shortened to fit your session; keep the same load and stop a set when the grip opens.`
    : `Grade ${grade.label} Beastmaker protocol. Finger work comes first after the ramp warm-up. Add 1–2 kg per week for three weeks, then deload, and cap at 2 finger sessions per week.`;
  return { exercises, note };
}

export const sessionVariants = [
  { id: 'classic', name: 'Classic' },
  { id: 'variety', name: 'Variety' },
  { id: 'conditioning', name: 'Conditioning' },
];

export const effortLevels = [
  { id: 'easy', name: 'Easy', description: 'Lighter sets with at least 4 clean reps in reserve.' },
  { id: 'standard', name: 'Standard', description: 'The original session targets. Finish each set with good form to spare.' },
  { id: 'hard', name: 'Hard', description: 'Harder strength variations. Leave at least 3 clean reps in reserve.' },
  { id: 'advanced', name: 'Advanced', description: 'Higher targets for experienced trainees. Leave at least 2 clean reps in reserve.' },
];

export const equipment = [
  { id: 'bm1000', name: 'Beastmaker 1000' },
  { id: 'bm2000', name: 'Beastmaker 2000' },
  { id: 'pinch', name: 'Pinch block' },
  { id: 'bar', name: 'Pull-up bar' },
  { id: 'band', name: 'Resistance band' },
  { id: 'bench', name: 'Training bench' },
  { id: 'plates', name: 'Weight plates' },
  { id: 'dumbbells', name: 'Dumbbells' },
  { id: 'kettlebells', name: 'Kettlebells' },
  { id: 'vest', name: 'Weighted vest' },
  { id: 'pulley', name: 'Pulley + bar' },
  { id: 'box', name: 'Plyo box (40×50×60 cm)' },
];

export const DEFAULT_EQUIPMENT_INVENTORY = {
  plates: [5, 5, 10, 10, 20],
  dumbbells: [5, 10], // per-hand weights for pairs (2×5 kg, 2×10 kg)
  kettlebells: [6, 12, 20],
  vest: [6, 7, 8, 9, 10],
};

function sanitizeWeightList(list, fallback) {
  if (!Array.isArray(list)) return [...fallback];
  const clean = list
    .map(v => Number(v))
    .filter(n => Number.isFinite(n) && n > 0 && n <= 200)
    .map(n => Math.round(n * 2) / 2)
    .sort((a, b) => a - b);
  return clean.length ? clean : [...fallback];
}

export function normalizeInventory(inv) {
  const src = inv && typeof inv === 'object' ? inv : {};
  return {
    plates: sanitizeWeightList(src.plates, DEFAULT_EQUIPMENT_INVENTORY.plates),
    dumbbells: sanitizeWeightList(src.dumbbells, DEFAULT_EQUIPMENT_INVENTORY.dumbbells),
    kettlebells: sanitizeWeightList(src.kettlebells, DEFAULT_EQUIPMENT_INVENTORY.kettlebells),
    vest: sanitizeWeightList(src.vest, DEFAULT_EQUIPMENT_INVENTORY.vest),
  };
}

export function getPlateSums(plates = DEFAULT_EQUIPMENT_INVENTORY.plates) {
  const clean = sanitizeWeightList(plates, DEFAULT_EQUIPMENT_INVENTORY.plates);
  const sums = new Set([0]);
  for (const w of clean) {
    for (const s of [...sums]) {
      sums.add(Math.round((s + w) * 2) / 2);
    }
  }
  sums.delete(0);
  return [...sums].sort((a, b) => a - b);
}

export function getAvailableLoads(equipId, inventory = DEFAULT_EQUIPMENT_INVENTORY, { singlePlate = false, pair = false } = {}) {
  const inv = normalizeInventory(inventory);
  switch (equipId) {
    case 'kettlebells':
      return [...new Set(inv.kettlebells)].sort((a, b) => a - b);
    case 'dumbbells': {
      const uniq = [...new Set(inv.dumbbells)].sort((a, b) => a - b);
      return pair ? uniq.map(w => Math.round(w * 2 * 2) / 2) : uniq;
    }
    case 'vest':
      return [...new Set(inv.vest)].sort((a, b) => a - b);
    case 'plates':
      return singlePlate ? [...new Set(inv.plates)].sort((a, b) => a - b) : getPlateSums(inv.plates);
    case 'pulley':
      return getPlateSums(inv.plates);
    default:
      return [];
  }
}

export function snapLoadToInventory(desiredKg, equipId, inventory = DEFAULT_EQUIPMENT_INVENTORY, opts = {}) {
  const loads = getAvailableLoads(equipId, inventory, opts);
  if (!loads.length) return Number.isFinite(Number(desiredKg)) ? Math.round(Number(desiredKg) * 2) / 2 : 0;
  const target = Number.isFinite(Number(desiredKg)) ? Number(desiredKg) : loads[0];
  let best = loads[0];
  let bestDiff = Math.abs(loads[0] - target);
  for (const w of loads) {
    const diff = Math.abs(w - target);
    if (diff < bestDiff - 1e-6 || (Math.abs(diff - bestDiff) <= 1e-6 && w > best)) {
      best = w;
      bestDiff = diff;
    }
  }
  return best;
}

export function formatLoadDisplay(loadKg, equipId, { pair = false } = {}) {
  if (!Number.isFinite(Number(loadKg))) return '';
  const kg = Math.round(Number(loadKg) * 2) / 2;
  switch (equipId) {
    case 'kettlebells':
      return `${kg} kg KB`;
    case 'dumbbells':
      return pair ? `2×${Math.round((kg / 2) * 2) / 2} kg DB` : `${kg} kg DB`;
    case 'vest':
      return `+${kg} kg vest`;
    case 'pulley':
      return `${kg} kg pulley`;
    case 'plates':
      return `${kg} kg plate`;
    default:
      return `${kg} kg`;
  }
}

export function formatPlateRecipe(targetKg, inventory = DEFAULT_EQUIPMENT_INVENTORY, gearSet = new Set()) {
  const kg = Number(targetKg);
  if (!Number.isFinite(kg) || kg <= 0) return '';
  const inv = normalizeInventory(inventory);
  const hasVest = gearSet.has('vest');
  const hasPlates = gearSet.has('plates');
  if (!hasVest && !hasPlates) return '';

  // Try exact or closest vest-only if vest is active
  let bestCombo = null;
  let bestScore = Infinity;

  if (hasVest) {
    for (const v of inv.vest) {
      const diff = Math.abs(v - kg);
      if (diff < bestScore) {
        bestScore = diff;
        bestCombo = `${v} kg vest`;
      }
      if (hasPlates) {
        for (const pSum of getPlateSums(inv.plates)) {
          const d2 = Math.abs(v + pSum - kg);
          if (d2 + 0.01 < bestScore) {
            bestScore = d2 + 0.01;
            bestCombo = `${v} kg vest + ${pSum} kg plates`;
          }
        }
      }
    }
  }
  if (hasPlates) {
    // Greedy subset from largest plates first for clean display
    const sorted = [...inv.plates].sort((a, b) => b - a);
    const tryPlates = (rem, idx, chosen) => {
      if (chosen.length) {
        const sum = chosen.reduce((a, b) => a + b, 0);
        const score = Math.abs(sum - kg) + chosen.length * 0.005;
        if (score < bestScore) {
          bestScore = score;
          bestCombo = `${chosen.join(' + ')} kg plate${chosen.length > 1 ? 's' : ''}`;
        }
      }
      if (idx >= sorted.length || chosen.length >= 4) return;
      tryPlates(rem - sorted[idx], idx + 1, [...chosen, sorted[idx]]);
      tryPlates(rem, idx + 1, chosen);
    };
    tryPlates(kg, 0, []);
  }
  return bestCombo || '';
}

const easy = (work, rest) => `${work}; rest ${rest} s between easy bouts. Repeat only while relaxed and within the slot.`;
const sets = (work, effort, rest = 60, cap = 5) => {
  const count = seconds => Math.min(cap, Math.max(1, Math.floor(seconds / (effort + rest))));
  return Object.assign((seconds, target = work) => {
    return `${count(seconds)} × ${target}. Rest ${rest} s between sets; use any time left to recover.`;
  }, { work, effort, rest, count });
};

const drills = {
  'march-reach': ['March and reach', 'Land softly and reach overhead without flaring your ribs. Keep an easy talking pace.', easy('March for 45–60 s', 15)],
  'wrist-rock': ['Wrist rocks', 'Start on hands and knees with palms flat. Shift forward only as far as is comfortable, then come back.', easy('6–8 slow rocks', 20)],
  'scapular-push-up': ['Scapular push-up', 'Keep your elbows straight and let your chest sink slightly, then push the floor away. Use your knees to make it easier.', easy('6–8 smooth reps', 30)],
  'ankle-rock': ['Ankle rocks', 'Keep your front heel down while you guide the knee over your middle toes. Switch sides.', easy('8 slow reps per side', 15)],
  'bodyweight-squat': ['Bodyweight squat', 'Sit between your feet and keep pressure across your whole foot. Stop at a depth you can control.', sets('6–10 smooth reps', 35)],
  'scapular-pull-up': ['Scapular pull-up', 'Use a secure bar and a stable foot support. Keep elbows straight, draw shoulders gently away from your ears, then release slowly.', sets('5–8 foot-assisted reps', 30), 'Pull-up bar'],
  'board-hang': ['Feet-assisted board hang', 'Use a securely mounted board. Place one hand on each hold marked in the front-view guide. Keep feet on the floor or a stable platform, shoulders active and grip open-handed; no full crimp or added weight. Skip if you cannot keep it pain-free and foot-supported.', '3 × 5 s; start very light and keep the next two comfortably submaximal. Rest 90 s between hangs and recover for the rest of the slot.'],
  'bm-ramp-hang': ['Beastmaker ramp hang', 'Warm-up only: both feet on the floor taking most of your weight, open-handed on the marked 20 mm edge. Build smoothly to a half-crimp ramp and never to a max effort.', '3 × 10 s at 40%, 60% and 80% of your 10 s max. Rest 60 s between hangs.'],
  'bm-max-hang': ['Beastmaker max hang', '20 mm edge, half-crimp, shoulders active and elbows slightly bent. Step off before the fingers open, and keep the same load for the whole workout.', sets('10 s near-max hangs', 10, 180)],
  'bm-rfd-pull': ['Beastmaker RFD snap pull', 'On a 20 mm half-crimp edge, pull as fast and hard as you can from a relaxed hang to peak force for 3 s, then step off cleanly. Keep shoulders packed and rest fully so every snap stays explosive.', sets('3 explosive 3 s snap pulls', 39, 120)],
  'bm-repeaters': ['Beastmaker 7:3 repeaters', 'Same edge and grip as your max hangs. Stay set for 7 s, release fully for 3 s, and end the set when a rep stops feeling controlled.', sets('6 reps of 7 s on / 3 s off', 60, 180)],
  'bm-min-edge': ['Beastmaker minimum-edge hang', 'Use the bottom-row small edges (10–12 mm on BM2000, 14–15 mm on BM1000) in a strict half-crimp. Keep shoulders packed and change either edge size or load, never both in one week.', sets('10 s minimum-edge hangs', 10, 180)],
  'bm-pocket': ['Middle-two pocket hang', 'Middle and ring finger in the middle-row two-finger pocket, thumb off, shoulders active. Step off immediately if the grip feels tweak-y.', sets('10 s middle-two pocket hangs', 10, 150)],
  'bm-3f-drag': ['Three-finger open-hand drag hang', 'Index, middle, and ring fingers draped in an open-hand drag on the 3-finger pockets (pinky relaxed off the hold). Keep shoulders engaged and avoid collapsing into full crimp.', sets('10 s three-finger drag hangs', 10, 150)],
  'bm-sloper-hang': ['Sloper compression hang', 'Drape full palms and fingertips across the 35°/45° slopers (or central 20°/22° sloper for elite grades). Engage lats and scapulae to create inward compression and keep wrists neutral.', sets('10 s sloper compression hangs', 10, 120)],
  'bm-front2-pocket': ['Front-two pocket hang', 'Index and middle fingers in the upper two-finger pockets, ring and pinky curled gently without hyperextending. Keep elbows slightly bent and shoulders packed.', sets('10 s front-two pocket hangs', 10, 150)],
  'bm-back2-pocket': ['Back-two pocket hang', 'Middle and ring (or ring and pinky for elite) in an open-hand drag on the inner two-finger pockets. Keep shoulders packed and step off before fingers open.', sets('10 s back-two pocket hangs', 10, 150)],
  'bm-shallow-pocket': ['Shallow two-finger pocket hang', 'Middle and ring fingers on the bottom-row shallow two-finger pockets (14–15 mm). Load smoothly and step off before the first finger slips.', sets('10 s shallow pocket hangs', 10, 150)],
  'bm-center-edge': ['Central flat-edge hang', 'Narrow two-hand half-crimp on the central flat edge (upper 20 mm or lower 14 mm on BM2000). Keep elbows tucked and scapulae depressed.', sets('10 s central flat-edge hangs', 10, 150)],
  'bm-offset-hang': ['Offset asymmetric hang', 'Place the working hand on the lower small edge and the assisting hand on the higher large edge to overload one side cleanly. Switch sides with equal rest.', sets('10 s offset hangs per side', 10, 150)],
  'bm-one-arm-hang': ['One-arm central edge hang', 'Grip the central 20 mm (or 15 mm) edge with one hand in half-crimp or 3F drag. Use a pulley counterweight to take off weight until you can hold 7 s cleanly with a packed shoulder; switch arms.', sets('7 s one-arm hangs per arm', 7, 180)],
  'bm-mono-hang': ['One-finger mono hang', 'Middle finger only in an open-hand drag on the mono pocket (strictly no crimping). Only for 8a+–8c climbers with a full warm-up; stop immediately at any sharp tendon sensation.', sets('8 s mono hangs', 8, 150)],
  'pinch-lift': ['Heavy pinch block lift', 'Pinch the block and stand tall, keeping the wrist neutral and the shoulder packed. Lower it under control and set it down before switching hands.', sets('8 s heavy pinch lifts per hand', 8, 120), 'Pinch block'],
  'pinch-hold': ['Pinch block hold', 'Hold the block at your side with a neutral wrist and steady breathing. Set it down as soon as the grip starts to slip, then switch hands.', sets('30 s pinch holds per hand', 30, 120, 4), 'Pinch block'],
  'plate-pinch': ['Pinch hold', 'Use a light pinch block close to the floor. Stand tall, keep the wrist neutral and set the block down before switching hands. Skip if fingers hurt.', sets('8–10 s per hand', 30, 60, 3), 'Pinch block'],
  'prone-w-pull': ['Prone W pull', 'Lie face down and look at the floor. Hover your hands and draw elbows toward your ribs into a W without lifting your chin.', sets('6–10 controlled reps', 35)],
  'band-row': ['Seated band row', 'Inspect the band and loop it securely around both shod midfeet. Keep your torso tall, pull elbows toward ribs and return slowly; stop if the band slips.', sets('8–12 controlled reps', 40), 'Resistance band'],
  'reverse-lunge': ['Reverse lunge', 'Step back softly and drive through the front foot to stand. Use a short step and shallow depth if balance is limited.', sets('5–6 controlled reps per side', 45)],
  'single-leg-bridge': ['Single-leg bridge', 'Press through one heel to lift without arching your back or tipping your hips. Use both feet if the hips twist.', sets('6–8 reps per side', 50)],
  'calf-raise': ['Calf raise', 'Rise onto the balls of your feet, pause and take 2–3 s to lower. Start on two feet; progress to one with light wall support.', sets('8–10 reps (per side if single-leg)', 85, 45)],
  'side-plank': ['Side plank', 'Stack your shoulder over your elbow and lift your hips in line with your ribs. Start with knees bent.', sets('15–25 s per side', 60, 45)],
  'push-up': ['Push-up', 'Lower your chest between your hands with elbows angled back. Use knees if you cannot keep your ribs and hips moving together.', sets('5–10 controlled reps', 35)],
  'dead-bug': ['Dead bug', 'Exhale as you reach opposite arm and leg away. Shorten the reach if your lower back lifts.', sets('5–6 slow reps per side', 45, 45)],
  'bear-weight-shift': ['Bear weight shift', 'Start on hands and knees. Hover knees just off the floor and shift over one palm at a time without turning your hips; keep knees down if needed.', sets('4–6 slow shifts per side', 30, 45, 4)],
  'pike-shoulder-tap': ['Pike shoulder tap', 'With feet on the floor, lift hips and push tall through your shoulders. Unweight one hand and tap the opposite shoulder; stick to bear shifts if your elbows bend or hips twist.', sets('3–5 taps per side', 30, 60, 4)],
  'wall-handstand': ['Chest-to-wall handstand', 'Only use a clear, solid wall and non-slip floor if you already know how to walk feet up and down safely. Push tall, keep ribs in and walk down before tiring. If you are not ready or have no safe wall, skip this drill and rest.', sets('up to 10 s per hold', 30, 60, 3), 'Clear wall'],
  'wall-handstand-shift': ['Wall handstand weight shift', 'Only after an easy, steady wall hold and controlled exit. Keep toes lightly on the wall and press through one palm at a time; briefly lighten the other palm, not the whole arm at first. If you are not ready or have no safe wall, skip this drill and rest.', sets('2–3 small shifts per side', 30, 60, 3), 'Clear wall'],
  'handstand-step': ['Freestanding handstand steps', 'Only practice on clear, non-slip floor if you already have a steady freestanding hold and a reliable bail. Shift onto one hand before moving the other a few centimeters. If you are not ready or have no clear space, skip this drill and rest.', sets('1–3 small steps, up to 10 s per attempt', 30, 90, 3)],
  'childs-pose': ['Child’s pose', 'Sit hips gently toward heels, reach forward and breathe into your back. Keep hands closer if reaching bothers your shoulders.', easy('4–6 relaxed breaths', 15)],
  'hip-flexor-stretch': ['Half-kneeling hip flexor stretch', 'Tuck your pelvis, squeeze the back-leg glute and shift slightly forward without arching your back.', easy('20–30 s per side', 15)],
  'forearm-release': ['Forearm release', 'Relax your shoulders, open and close your hands, then shake them out and make gentle wrist circles.', easy('20–30 s of easy hand and wrist movement', 15)],
  'arm-circles': ['Arm circles', 'Stand tall and make small circles with both arms out to the sides. Reverse direction and stay in a comfortable range.', easy('10–15 s each direction', 15)],
  'prone-t-raise': ['Prone T raise', 'Lie face down with arms out in a T and thumbs up. Hover your arms without shrugging or lifting your chin.', sets('6–10 slow reps', 35)],
  'bird-dog': ['Bird dog', 'From hands and knees, reach your opposite arm and leg long. Keep your pelvis level and shorten the reach if you arch.', sets('4–6 slow reps per side', 45, 45)],
  'open-book': ['Open book', 'Lie on your side with hips and knees bent and stacked. Sweep the top arm open, following it with your chest while the knees stay together.', easy('3–4 slow reps per side', 15)],
  'standing-knee-hug': ['Standing knee hug', 'Stand tall, lift one knee and gently draw it in with your hands. Set it down before switching. Lift without pulling if balance is limited.', easy('4–6 reps per side', 15)],
  'lateral-lunge': ['Lateral lunge', 'Step sideways, sit back over the stepping leg and keep the other leg long. Push through your whole foot to return; keep the step shallow if needed.', sets('4–6 controlled reps per side', 45)],
  'single-leg-deadlift': ['Single-leg deadlift', 'With a soft standing knee, hinge at the hip and reach the other heel back. Keep hips level; tap the back toes down whenever you need balance.', sets('4–6 controlled reps per side', 45)],
  'bent-knee-calf-raise': ['Bent-knee calf raise', 'Bend both knees a little and keep them bent as you raise and lower your heels. Use a wall for light balance support if needed.', sets('8–12 smooth reps', 40)],
  'side-lying-hip-abduction': ['Side-lying hip abduction', 'Lie on your side with the lower knee bent. Lift the straight top leg a little, with toes pointing forward and hips stacked.', sets('6–8 reps per side', 45)],
  'supine-hamstring-stretch': ['Supine hamstring stretch', 'Lie on your back with one foot on the floor. Hold behind the other thigh and gently straighten that knee until you feel a mild stretch.', easy('15–20 s per side', 15)],
  'good-morning': ['Bodyweight good morning', 'With hands crossed at your chest and knees soft, send your hips back and tip your torso forward. Stand tall without leaning back.', easy('6–8 slow reps', 20)],
  'pike-push-up': ['Pike push-up', 'Lift hips with feet on the floor. Bend your elbows back and lower your head between and slightly ahead of your hands, then press up. Use a shallow range at first.', sets('4–8 controlled reps', 35)],
  'tuck-hollow-hold': ['Tuck hollow hold', 'On your back, lift your shoulder blades and bring bent knees over your hips. Keep your lower back in contact with the floor; lift less or stop if it arches.', sets('10–20 s per hold', 20, 45)],
  'hamstring-walkout': ['Hamstring walkout', 'Lift into a low bridge and take small heel steps away, then walk them back in. Keep hips level and shorten the steps if you cramp.', sets('3–5 walks out and back', 35)],
  'forearm-plank': ['Forearm plank', 'Set elbows under shoulders and brace without letting your hips sag. Drop to your knees if you cannot hold a straight line from shoulders to hips.', sets('15–25 s per hold', 25, 45)],
  'kneeling-lat-stretch': ['Kneeling lat stretch', 'On hands and knees, walk hands forward and lower your chest while keeping hips over knees. Breathe without arching your lower back.', easy('4–6 relaxed breaths', 15)],
  'slow-mountain-climber': ['Slow mountain climber', 'From a high plank, bring one knee forward, return the foot and switch. Keep shoulders over hands and step instead of hopping.', sets('20–30 s of alternating steps', 30, 45, 4)],
  'skater-step': ['Skater step', 'Step from side to side, letting the trailing foot tap diagonally behind you. Keep the landing knee over its toes and stay low without hopping.', sets('20–30 s of alternating steps', 30, 45, 4)],
  'pogo-hop': ['Low pogo hops', 'Make small two-foot hops with quiet landings and soft knees. Keep the bounce low; use quick calf raises if jumping is uncomfortable.', sets('10–15 s of easy hops', 15, 45, 4)],
  'step-jack': ['Step jack', 'Step one foot out as your arms reach overhead, then return and switch sides. Always keep one foot grounded; stop your arms below overhead if needed.', easy('20–30 s of alternating steps', 20)],
  'step-back-burpee': ['Step-back burpee', 'Squat to put both hands on the floor, step back to plank one foot at a time, step back in and stand. No push-up or jump; move only as fast as you can brace.', sets('4–6 controlled reps', 40, 45, 4)],
  'jumping-jack': ['Jumping jack', 'Jump your feet apart while reaching up, then return with a soft landing. Switch to step jacks if impact is uncomfortable.', sets('15–25 s of jacks', 25, 45, 4)],
  'shadow-boxing': ['Shadow boxing', 'In a soft stance, alternate easy straight punches into clear space. Let your torso turn and bring each hand back to guard without locking your elbows.', sets('20–30 s of alternating punches', 30, 45, 4)],
  'standing-cross-crunch': ['Standing cross crunch', 'Lift one knee toward the opposite elbow and rotate gently through your ribs. Set the foot down before switching; no hop or need to touch.', sets('20–30 s of alternating reps', 30, 45, 4)],
  // Grippy / Climbing
  'bm-density-hang': ['Beastmaker density hang', 'Use a deep or 20 mm edge in an open-hand or half-crimp grip with packed shoulders and slight elbow bend. Hold continuously for 20–30 s without letting fingers open.', sets('25 s density hangs', 25, 120)],
  'recruitment-pull': ['Explosive recruitment pull', 'Start from a 2 s dead-stop hang, pull explosively to bring chest to the bar, pause 1 s at the top, and lower for 3 s.', sets('3–5 explosive reps', 40, 90), 'Pull-up bar'],
  'lock-off-pull-up': ['90° lock-off pull-up', 'Pull chin over the bar, lower smoothly to a 90° elbow lock-off for 3–5 s, then lower to a dead hang.', sets('3–5 lock-off reps', 45, 75), 'Pull-up bar'],
  'frenchies': ['Frenchie pull-ups', 'Pull to the top and pause 3 s, lower to 90° and pause 3 s, lower to 120° and pause 3 s before finishing the rep.', sets('2–3 Frenchie cycles', 50, 90), 'Pull-up bar'],
  'hanging-knee-to-bar': ['Hanging knee-to-bar raise', 'From a dead hang with quiet shoulders, tuck pelvis and raise knees or shins cleanly to the bar without kipping.', sets('6–10 strict reps', 35, 60), 'Pull-up bar'],
  // Running support
  'bulgarian-split-squat': ['Bulgarian split squat', 'Elevate your rear foot on a low box or bench behind you. Lower under control until the front thigh is at least parallel, then drive up through the front foot; switch sides.', sets('6–8 reps per side', 50, 60)],
  'nordic-hamstring': ['Nordic hamstring eccentric', 'Kneel with heels anchored under a pad or partner, keep hips extended and lower your torso forward as slowly as possible before catching with your hands.', sets('3–5 slow eccentrics', 45, 75)],
  'copenhagen-plank': ['Copenhagen adductor plank', 'Lie on your side with the top inner ankle or knee on a low step, lift hips into a straight line and hover the bottom leg; switch sides.', sets('15–25 s per side', 55, 50)],
  'skater-bound': ['Explosive skater bound', 'Bound laterally from one leg to the other with a brief flight phase, sticking each landing quietly for 1 s with knee tracking over toes.', sets('20–30 s of lateral bounds', 30, 45, 4)],
  'single-leg-pogo': ['Single-leg pogo hop', 'Bounce elastically on the ball of one foot with minimal ground contact time and opposite knee tucked; switch legs.', sets('10–15 s per side', 35, 45, 4)],
  'high-knee-sprint': ['High-knee sprint in place', 'Drive knees rapidly to hip height with crisp opposite arm swing and tall posture on the balls of your feet.', sets('20–30 s fast sprint', 30, 40, 5)],
  // Freeletics Strength & Conditioning
  'burpee': ['Chest-to-floor burpee', 'Squat down, jump feet to plank, touch chest to floor, snap feet forward to hands, and jump vertically with arms overhead.', sets('8–12 crisp burpees', 40, 45, 5)],
  'sprawl-jump': ['Sprawl to jump squat', 'Drop hands to floor and kick back to a tight plank without a push-up, snap feet outside hands, and explode into a jump squat.', sets('8–12 athletic sprawls', 35, 40, 5)],
  'mountain-climber-sprint': ['Mountain climber sprint', 'From a solid high plank, drive knees rapidly toward your chest in an alternating sprint while keeping shoulders over wrists and hips flat.', sets('25–35 s fast sprint', 35, 40, 5)],
  'jump-lunge': ['Alternating jump lunge', 'Drop into a split lunge, jump explosively to switch legs mid-air, and absorb softly into the next rep.', sets('8–12 alternating jump lunges', 35, 45, 5)],
  'jump-squat': ['Explosive jump squat', 'Sit smoothly to parallel, explode upward with a sharp arm swing, and land softly into the next squat.', sets('8–12 explosive jump squats', 35, 45, 5)],
  'archer-push-up': ['Archer push-up', 'Set hands wide, lower your chest toward one hand while extending the other arm straight, then press back up; switch sides.', sets('4–6 reps per side', 45, 60)],
  'pseudo-planche-push-up': ['Pseudo-planche push-up', 'Turn fingers outward near your waist and lean shoulders well ahead of your wrists before lowering chest smoothly and pressing up.', sets('5–8 leaned reps', 40, 60)],
  'bar-dip': ['Parallel-bars dip', 'Press to top support between two parallel dip bars on either side of your body, lower shoulders smoothly below elbow height with elbows tucked, and press to full lockout.', sets('6–10 bar dips', 40, 60), 'Pull-up bar'],
  'wall-hspu': ['Wall handstand push-up', 'In a chest-to-wall handstand on clear floor, lower your head ahead of your hands to a controlled tripod touch and press tall. Skip if not ready.', sets('3–6 wall HSPUs', 40, 75), 'Clear wall'],
  'archer-pull-up': ['Archer pull-up', 'Take a wide grip on the bar, pull toward one hand while keeping the opposite arm straight, then lower under control; switch sides.', sets('3–5 reps per side', 45, 75), 'Pull-up bar'],
  'explosive-pull-up': ['Explosive chest-to-bar pull-up', 'From a dead hang, drive elbows forcefully down to bring your sternum to the bar, then lower under control.', sets('4–6 chest-to-bar pulls', 35, 75), 'Pull-up bar'],
  'pistol-squat': ['Pistol squat', 'Balance on one leg with the free leg extended forward, descend all the way under control, and drive up without bouncing; switch sides.', sets('3–5 reps per side', 50, 60)],
  'v-up': ['Full V-up', 'Start supine in a hollow body, snap torso and straight legs up together to touch your toes, and lower under control without slapping heels.', sets('8–12 crisp V-ups', 35, 45)],
  'l-sit-hold': ['Floor L-sit hold', 'Press palms into the floor beside your hips, depress shoulders strongly, and lift hips and straight legs horizontal.', sets('10–20 s per hold', 25, 60)],
  // Screenshot additions (20 exercises)
  'scorpions': ['Scorpions', 'Lie face down with arms out in a T. Lift one leg and sweep your foot across toward the opposite hand while keeping both shoulders down; alternate sides.', easy('10–12 alternating reps', 15)],
  'inchworm-push-up': ['Inchworm push-up', 'Hinge to place hands on the floor, walk out to a high plank, perform one controlled push-up, then walk hands back to your feet and stand.', easy('6–8 slow reps', 20)],
  'assisted-stand-up': ['Assisted stand-up', 'Lie supine on the mat with your hands stretched overhead, swing your arms forward to roll onto your feet and stand tall, then lower smoothly back to lying.', easy('8–10 smooth reps', 15)],
  'table-twist': ['Table twist', 'From a reverse tabletop bridge, lift one hand and reach overhead across your torso as your chest rotates, then return and alternate sides.', easy('8 alternating reps', 15)],
  'ground-superman': ['Ground superman', 'Lie face down with arms extended overhead and legs straight. Simultaneously lift chest, arms, and legs off the mat, pause, and lower gently.', easy('8–10 controlled reps', 15)],
  'supine-side-stretch': ['Supine side stretch', 'Lie on your back with arms in a T. Bend one knee and sweep it across your body toward the floor while keeping both shoulders grounded; switch sides.', easy('30 s per side', 15)],
  'cobra-stretch': ['Cobra stretch', 'Lie face down with hands under your shoulders. Press your chest gently upward while keeping hips grounded and shoulders away from your ears.', easy('30 s hold', 15)],
  'worlds-greatest-stretch': ['World’s greatest stretch', 'Step into a deep runner’s lunge, drop your inside elbow toward the front instep, then rotate your chest open reaching that arm overhead; switch sides.', easy('30 s per side', 15)],
  'forearm-stretch': ['Kneeling forearm stretch', 'Kneel on hands and knees with palms flat and elbows straight. Gently shift hips back toward your heels until you feel a mild forearm stretch.', easy('30 s hold', 15)],
  'calf-roll': ['Calf foam roll', 'Seated with hands supporting behind hips and one calf resting on a foam roller, roll smoothly forward and back along the calf; switch sides.', easy('30 s per side', 15)],
  'wall-lat-stretch': ['Standing wall lat stretch', 'Stand beside a clear wall with your inside arm reaching overhead against the wall, then gently lean your hips away to lengthen the lat; switch sides.', easy('30 s per side', 15), 'Clear wall'],
  'cat-cow': ['Cat-cow', 'On hands and knees, alternate smoothly between rounding your spine upward while tucking your chin and arching gently while lifting your chest.', easy('8–10 slow cycles', 15)],
  'down-dog-to-cobra': ['Down dog to cobra', 'Flow from an inverted-V downward dog through a high plank into a gentle cobra chest lift, then press back up with control.', easy('8–12 smooth flows', 15)],
  'lunge-and-reach': ['Lunge and reach', 'From a runner’s lunge with hands framing your front foot, dynamically reach the inside arm overhead as your chest opens, then lower; switch sides.', easy('8 reps per side', 15)],
  'bicycle-crunch': ['Bicycle crunch', 'Supine with shoulder blades lifted and hands behind head, alternate drawing one knee toward your chest while extending the opposite leg low.', sets('12–16 alternating reps', 30, 45)],
  'chin-up': ['Chin-up', 'Hang from a pull-up bar with a shoulder-width underhand grip, pull your chin cleanly above the bar without swinging, and lower under control.', sets('5–8 strict chin-ups', 35, 75), 'Pull-up bar'],
  'dumbbell-crunch': ['Dumbbell crunch', 'Supine with knees bent and feet flat, hold a dumbbell steadily across your chest and curl your shoulder blades off the mat with control.', sets('8–12 controlled reps', 35, 45), 'Dumbbells'],
  'alternating-one-arm-hang': ['Alternating one-arm bar hang', 'From a two-hand hang on a pull-up bar, shift weight onto one shoulder, release the other hand to your side briefly, re-grip, and alternate.', sets('6–8 alternating releases', 35, 75), 'Pull-up bar'],
  'plate-sit-up': ['Overhead plate sit-up', 'Supine with knees bent, hold a weight plate and curl up to a tall seated posture while pressing the plate straight overhead, then lower slowly.', sets('10–14 controlled reps', 40, 45), 'Weight plates'],
  'squat-reverse-lunge': ['Squat to reverse lunge', 'Perform a controlled bodyweight squat, stand tall, step back into a reverse lunge, return, and alternate legs after each squat.', sets('8–10 combo reps', 40, 45)],
  // Active warm-ups (2)
  'diving-push-up': ['Diving push-up', 'Start in downward dog, sweep chest low between your hands into an upward arch, then press back up through the same path.', easy('8–10 smooth reps', 15)],
  '90-to-90': ['90-to-90 hip switch', 'Sit tall with both knees bent at 90°, rotate smoothly from side to side keeping your chest proud and heels grounded.', easy('8–10 slow switches', 15)],
  // Weighted & pulley main-block drills (11)
  'kb-swing': ['Kettlebell swing', 'Hinge hips back with a flat spine, hike the bell high between thighs, and snap hips explosively to float the bell to chest height.', sets('10–14 crisp swings', 35, 50), 'Kettlebells'],
  'kb-goblet-squat': ['Kettlebell goblet squat', 'Hold the kettlebell tight at your sternum, sit between your heels with elbows inside knees, and drive tall through your whole foot.', sets('8–12 controlled reps', 40, 60), 'Kettlebells'],
  'kb-rdl': ['Kettlebell Romanian deadlift', 'With soft knees and lats packed, push hips straight back keeping the kettlebell close to your shins until hamstrings load, then drive hips through.', sets('8–12 controlled reps', 40, 60), 'Kettlebells'],
  'kb-row': ['Single-arm kettlebell row', 'Hinge into a staggered stance with front forearm supported, pull the kettlebell toward your hip without twisting your torso; switch sides.', sets('8–10 reps per side', 45, 60), 'Kettlebells'],
  'db-split-squat': ['Dumbbell split squat', 'Hold a dumbbell in each hand at your sides in a staggered stance. Lower your back knee under control and drive through the front foot; switch sides.', sets('6–10 reps per side', 50, 60), 'Dumbbells'],
  'db-row': ['Dumbbell bent-over row', 'Hinge to a 45° flat torso holding both dumbbells, pull elbows smoothly toward your hips with a 1 s squeeze, and lower under control.', sets('8–12 controlled reps', 40, 60), 'Dumbbells'],
  'db-floor-press': ['Dumbbell floor press', 'Lie supine with knees bent, lower dumbbells until upper arms touch the floor cleanly at 45° from your torso, pause, and press to lockout.', sets('8–12 controlled reps', 40, 60), 'Dumbbells'],
  'plate-goblet-squat': ['Plate front squat', 'Pinch a weight plate firmly at chest height with elbows tucked, sit to controlled depth keeping your torso upright, and stand tall.', sets('8–12 controlled reps', 40, 60), 'Weight plates'],
  'plate-halo': ['Plate halo', 'Stand tall with ribs down, orbit a weight plate closely around your head keeping elbows tight and torso braced; alternate directions.', sets('8–10 alternating halos', 40, 50), 'Weight plates'],
  'pulley-lat-pulldown': ['Kneeling lat pulldown', 'Kneel tall beneath the pulley bar with an overhand grip, depress shoulder blades, drive elbows smoothly toward your ribs to upper chest, and control the return.', sets('8–12 controlled reps', 40, 65), 'Pulley + bar'],
  'pulley-cable-row': ['Seated pulley row', 'Sit tall facing the pulley anchor with knees slightly bent, draw the bar smoothly to your lower ribs keeping shoulders down, and extend with control.', sets('8–12 controlled reps', 40, 60), 'Pulley + bar'],
  // Climbing core & doc-inspired drills (6)
  'wall-slides': ['Forearm wall slides', 'Stand with back and forearms lightly against a clear wall. Slide arms overhead keeping ribs down and shoulders relaxed, then lower smoothly.', easy('8 slow wall slides', 15)],
  'hollow-body-hold': ['Hollow-body hold', 'Lie supine, press your lower back gently into the floor, lift shoulder blades and extend legs to a controllable height while breathing.', sets('15–25 s hollow holds', 25, 45)],
  'plank-shoulder-tap': ['High-plank shoulder taps', 'From a high plank with feet steady, tap opposite shoulder slowly without letting your hips twist; switch sides.', sets('6–8 slow taps per side', 35, 45)],
  'bear-hover-switch': ['Bear hover foot switch', 'Hover knees just off the floor, take 4 slow steps forward and 4 back, then lift alternating feet for 3 s without tipping hips.', sets('3–4 controlled rounds', 40, 50)],
  'high-step-up': ['High foothold step-up', 'Place one foot on a high box or bench, shift weight onto the front leg without pushing off the back toe, stand tall, and lower for 3 s; switch sides.', sets('5–6 controlled reps per side', 45, 60)],
  'hip-compression': ['Seated hip compression lift', 'Sit tall with one leg straight and the other bent. Lift the straight heel cleanly over a low floor marker and back without rounding your spine; switch sides.', sets('6–8 lifts per side', 40, 45)],
  // Adjustable training bench & bench core drills (8)
  'db-bench-press': ['Flat dumbbell bench press', 'Lie supine on a flat bench with feet planted, lower dumbbells to chest level at 45° elbows, pause, and press to lockout.', sets('8–12 controlled reps', 40, 60), 'Training bench'],
  'db-incline-press': ['Incline dumbbell press', 'Set bench to 30–45° incline, lower dumbbells with elbows tucked 45° to upper chest, and press smoothly overhead.', sets('8–12 controlled reps', 40, 60), 'Training bench'],
  'db-chest-supported-row': ['Chest-supported incline row', 'Lie chest-down on a 30–45° incline bench, pull both dumbbells toward your hips with a 1 s squeeze, and lower under control.', sets('8–12 controlled reps', 40, 60), 'Training bench'],
  'bench-dip': ['Bench triceps dip', 'Place palms on the bench edge behind hips, lower shoulders smoothly to 90° elbows keeping torso close to the bench, and press tall.', sets('8–12 controlled reps', 35, 50), 'Training bench'],
  'bench-hip-thrust': ['Bench hip thrust', 'Rest upper back across the bench edge with knees bent, drive through heels to full hip extension with ribs down, pause 1 s, and lower.', sets('8–12 controlled reps', 40, 55), 'Training bench'],
  'bench-dragon-flag': ['Bench dragon flag', 'Lie supine on a flat bench gripping the bench behind your head, press hips up, and lower a rigid trunk slowly without arching.', sets('4–6 slow lowers', 45, 60), 'Training bench'],
  'bench-reverse-crunch': ['Incline bench reverse crunch', 'Lie on an incline bench gripping the top edge, curl pelvis toward ribs smoothly, and lower legs with control.', sets('8–12 controlled reps', 35, 45), 'Training bench'],
  'decline-bench-crunch': ['Decline bench crunch', 'Anchor feet on a decline bench, brace ribs down, curl torso up smoothly without pulling on your neck, and lower for 3 s.', sets('10–14 controlled reps', 35, 45), 'Training bench'],
  // 40×50×60 cm plyo box drills (9)
  'box-squat': ['Box squat (40 cm)', 'Stand in front of the 40 cm box face, sit hips back to a soft, controlled touch on top without relaxing your brace, then drive tall.', sets('8–12 controlled reps', 40, 55), 'Plyo box (40×50×60 cm)'],
  'box-step-up': ['Box step-up (50 cm)', 'Place one whole foot onto the 50 cm box face, drive smoothly through the top heel without pushing off the back toe, stand tall, and lower for 3 s; switch sides.', sets('6–8 reps per side', 45, 60), 'Plyo box (40×50×60 cm)'],
  'box-bulgarian-split-squat': ['Box Bulgarian split squat (40 cm)', 'Rest your rear laces on the 40 cm box face, keep torso stacked over the front midfoot, lower until the back knee hovers above the floor, and drive up; switch sides.', sets('6–10 reps per side', 50, 60), 'Plyo box (40×50×60 cm)'],
  'box-incline-push-up': ['Incline box push-up (60 cm)', 'Place hands shoulder-width on the 60 cm box face in a rigid plank, lower chest to the box edge with elbows at 45°, and press cleanly to lockout.', sets('10–14 controlled reps', 35, 45), 'Plyo box (40×50×60 cm)'],
  'box-decline-push-up': ['Decline box push-up (40 cm)', 'Elevate feet on the 40 cm box face with hands stacked under shoulders, lower chest smoothly toward the floor with ribs braced, and press tall.', sets('8–12 controlled reps', 40, 55), 'Plyo box (40×50×60 cm)'],
  'box-dip': ['Box dip (50 cm)', 'Support palms on the 50 cm box edge behind your hips with shoulders packed down, bend elbows to 90° keeping torso close to the box, and press to straight arms.', sets('8–12 controlled reps', 35, 50), 'Plyo box (40×50×60 cm)'],
  'box-jump': ['Box jump (60 cm)', 'Load hips back before the 60 cm box face, swing arms forcefully to jump onto the top with soft knees, stand to full hip extension, and step down one foot at a time.', sets('5–8 crisp jumps', 35, 60, 4), 'Plyo box (40×50×60 cm)'],
  'box-depth-drop': ['Box depth drop (50 cm)', 'Step quietly off the 50 cm box face without jumping up, absorb the landing into an athletic quarter-squat with knees tracking toes, and freeze for 2 s.', sets('5–6 stick landings', 35, 60, 4), 'Plyo box (40×50×60 cm)'],
  'box-lateral-step-over': ['Lateral box step-over (40 cm)', 'Stand beside the 40 cm box face, plant the inside foot firmly on top, drive across cleanly to touch down on the opposite side, and repeat briskly.', sets('20–30 s brisk step-overs', 30, 45, 4), 'Plyo box (40×50×60 cm)'],
};

function buildMocapDoseSpec(ex) {
  const d = ex?.dose;
  if (!d) return sets('8–12 controlled reps', 35, 60, 5);
  if (typeof d === 'string') return d;
  if (d.kind === 'easy') return easy(d.label || '6–8 smooth reps', d.restSec ?? 20);
  if (d.kind === 'fixed') return d.label || '3 × 30 s';
  return sets(d.label || '8–12 controlled reps', d.effortSec ?? 35, d.restSec ?? 60, d.maxSets ?? 5);
}

function buildMocapDrillTuple(id, ex) {
  return [ex?.name || id, ex?.cue || '', buildMocapDoseSpec(ex), ex?.gear || 'Bodyweight'];
}

function getDrill(id) {
  if (Object.hasOwn(drills, id)) return drills[id];
  if (Object.hasOwn(MOCAP_EXERCISES, id)) return buildMocapDrillTuple(id, MOCAP_EXERCISES[id]);
  return undefined;
}

for (const [id, ex] of Object.entries(MOCAP_EXERCISES)) {
  if (!Object.hasOwn(drills, id)) drills[id] = buildMocapDrillTuple(id, ex);
}

const progressions = {
  'strict-pull-up': ['Strict pull-up', 'On a secure pull-up bar, start from a controlled hang. Pull without kicking, clear the bar without craning your neck and lower under control. Stop before reps slow or shorten.', 'Pull-up bar'],
  'tempo-push-up': ['Tempo push-up', 'Keep a straight line from shoulders to heels. Lower for 3 seconds, pause briefly near the floor and press up without letting the hips sag. Use knees if needed.'],
  'split-squat': ['Split squat', 'Keep both feet planted in a staggered stance. Lower the back knee under control, pause, then drive through the front foot. Use light wall support for balance and switch sides.'],
  'hardstyle-plank': ['Hardstyle plank', 'From a forearm plank, tighten glutes and quads and gently draw elbows toward toes without moving. Keep breathing; release the brace before you shake or hold your breath.'],
};

// Unit, seconds per unit (including both sides), then easy / hard / advanced set ceilings.
const targets = {
  'bodyweight-squat': ['smooth reps', 3, 5],
  'push-up': ['controlled reps', 3, 4],
  'reverse-lunge': ['reps per side', 6, 3],
  'scapular-pull-up': ['foot-assisted reps', 3, 4],
  'strict-pull-up': ['strict reps', 3, null, 8, 11],
  'tempo-push-up': ['tempo reps', 5, null, 9, 14],
  'split-squat': ['paused reps per side', 6, null, 8, 12],
  'forearm-plank': ['s per hold', 1, 10],
  'hardstyle-plank': ['s per hold', 1, null, 12, 20],
  'band-row': ['controlled reps', 3, 6, 14, 18],
  'prone-w-pull': ['reps with a squeeze', 3, 5, 12, 16],
  'prone-t-raise': ['reps with a squeeze', 3, 5, 12, 16],
  'bird-dog': ['paused reps per side', 6, 3, 7, 10],
  'dead-bug': ['slow reps per side', 6, 3, 8, 12],
  'single-leg-bridge': ['paused reps per side', 5, 4, 10, 14],
  'calf-raise': ['slow reps per side', 8, 5, 12, 16],
  'side-plank': ['s per side', 2, 10, 30, 40],
  'lateral-lunge': ['controlled reps per side', 5, 3, 8, 12],
  'single-leg-deadlift': ['controlled reps per side', 5, 3, 8, 12],
  'bent-knee-calf-raise': ['paused reps', 3, 6, 15, 20],
  'side-lying-hip-abduction': ['paused reps per side', 4, 4, 12, 16],
  'pike-push-up': ['controlled reps', 3, 3, 9, 12],
  'tuck-hollow-hold': ['s per hold', 1, 8, 25, 35],
  'hamstring-walkout': ['walks out and back', 5, 2, 6, 8],
  'slow-mountain-climber': ['s of alternating steps', 1, 15, 35, 45],
  'skater-step': ['s of alternating steps', 1, 15, 35, 45],
  'pogo-hop': ['s of low, quiet hops', 1, 8, 18, 22],
  'step-back-burpee': ['controlled reps', 5, 3, 8, 10],
  'jumping-jack': ['s of jacks', 1, 10, 30, 40],
  'shadow-boxing': ['s of alternating punches', 1, 15, 35, 45],
  'standing-cross-crunch': ['s of alternating reps', 1, 15, 35, 45],
  'recruitment-pull': ['explosive reps', 6, 3, 5, 7],
  'lock-off-pull-up': ['lock-off reps', 7, 3, 5, 7],
  'frenchies': ['Frenchie cycles', 12, 1, 3, 4],
  'hanging-knee-to-bar': ['controlled reps', 4, 4, 10, 14],
  'bulgarian-split-squat': ['reps per side', 6, 4, 8, 12],
  'nordic-hamstring': ['slow eccentrics', 7, 2, 5, 7],
  'copenhagen-plank': ['s per side', 2, 10, 22, 30],
  'skater-bound': ['s of lateral bounds', 1, 15, 30, 40],
  'single-leg-pogo': ['s per side', 2, 8, 15, 20],
  'high-knee-sprint': ['s of high-knee sprints', 1, 15, 30, 40],
  'burpee': ['crisp burpees', 3, 5, 12, 16],
  'sprawl-jump': ['athletic sprawls', 3, 5, 12, 16],
  'mountain-climber-sprint': ['s of sprint climbers', 1, 15, 30, 40],
  'jump-lunge': ['alternating jump lunges', 2, 6, 14, 18],
  'jump-squat': ['explosive jump squats', 2, 6, 12, 16],
  'archer-push-up': ['reps per side', 5, 3, 6, 9],
  'pseudo-planche-push-up': ['leaned reps', 4, 3, 8, 12],
  'bar-dip': ['bar dips', 3, 4, 10, 15],
  'wall-hspu': ['controlled HSPUs', 5, 2, 5, 8],
  'archer-pull-up': ['reps per side', 6, 2, 4, 6],
  'explosive-pull-up': ['chest-to-bar pulls', 4, 3, 6, 9],
  'pistol-squat': ['reps per side', 7, 2, 5, 8],
  'v-up': ['crisp V-ups', 3, 5, 12, 16],
  'l-sit-hold': ['s per hold', 1, 8, 20, 30],
  'bicycle-crunch': ['alternating reps', 2, 8, 16, 22],
  'chin-up': ['strict chin-ups', 4, 3, 8, 12],
  'dumbbell-crunch': ['controlled reps', 3, 6, 12, 16],
  'alternating-one-arm-hang': ['alternating releases', 4, 4, 8, 12],
  'plate-sit-up': ['controlled reps', 3, 8, 14, 18],
  'squat-reverse-lunge': ['combo reps', 4, 6, 10, 14],
  'kb-swing': ['crisp swings', 2, 10, 15, 20],
  'kb-goblet-squat': ['controlled reps', 3, 8, 12, 15],
  'kb-rdl': ['controlled reps', 3, 8, 12, 15],
  'kb-row': ['reps per side', 5, 6, 10, 14],
  'db-split-squat': ['reps per side', 6, 6, 10, 12],
  'db-row': ['controlled reps', 3, 8, 12, 16],
  'db-floor-press': ['controlled reps', 3, 8, 12, 16],
  'plate-goblet-squat': ['controlled reps', 3, 8, 12, 15],
  'plate-halo': ['alternating halos', 4, 6, 10, 14],
  'pulley-lat-pulldown': ['controlled reps', 3, 8, 12, 15],
  'pulley-cable-row': ['controlled reps', 3, 8, 12, 15],
  'hollow-body-hold': ['s per hold', 1, 12, 25, 35],
  'plank-shoulder-tap': ['slow taps per side', 4, 4, 8, 12],
  'bear-hover-switch': ['controlled rounds', 8, 2, 4, 5],
  'high-step-up': ['reps per side', 6, 4, 6, 8],
  'hip-compression': ['lifts per side', 4, 4, 8, 10],
  'db-bench-press': ['controlled reps', 3, 8, 12, 15],
  'db-incline-press': ['controlled reps', 3, 8, 12, 15],
  'db-chest-supported-row': ['controlled reps', 3, 8, 12, 15],
  'bench-dip': ['controlled reps', 3, 8, 12, 16],
  'bench-hip-thrust': ['controlled reps', 3, 8, 12, 16],
  'bench-dragon-flag': ['slow lowers', 5, 3, 6, 9],
  'bench-reverse-crunch': ['controlled reps', 3, 8, 12, 16],
  'decline-bench-crunch': ['controlled reps', 3, 8, 14, 18],
  'box-squat': ['controlled reps', 3, 6, 10, 12],
  'box-step-up': ['reps per side', 4, 5, 7, 9],
  'box-bulgarian-split-squat': ['reps per side', 4, 5, 8, 10],
  'box-incline-push-up': ['controlled reps', 2.5, 8, 12, 16],
  'box-decline-push-up': ['controlled reps', 3, 6, 10, 12],
  'box-dip': ['controlled reps', 3, 6, 10, 12],
  'box-jump': ['crisp jumps', 4, 4, 6, 8],
  'box-depth-drop': ['stick landings', 5, 4, 5, 6],
  'box-lateral-step-over': ['s brisk', 1, 20, 25, 30],
};

export const WEIGHTED_EXERCISE_SPECS = {
  'kb-swing': { loadEquipment: 'kettlebells', effortKg: { easy: 6, standard: 12, hard: 20, advanced: 20 } },
  'kb-goblet-squat': { loadEquipment: 'kettlebells', effortKg: { easy: 6, standard: 12, hard: 20, advanced: 20 } },
  'kb-rdl': { loadEquipment: 'kettlebells', effortKg: { easy: 6, standard: 12, hard: 20, advanced: 20 } },
  'kb-row': { loadEquipment: 'kettlebells', effortKg: { easy: 6, standard: 12, hard: 12, advanced: 20 } },
  'db-split-squat': { loadEquipment: 'dumbbells', pair: true, effortKg: { easy: 10, standard: 10, hard: 20, advanced: 20 } },
  'db-row': { loadEquipment: 'dumbbells', pair: true, effortKg: { easy: 10, standard: 10, hard: 20, advanced: 20 } },
  'db-floor-press': { loadEquipment: 'dumbbells', pair: true, effortKg: { easy: 10, standard: 10, hard: 20, advanced: 20 } },
  'db-bench-press': { loadEquipment: 'dumbbells', pair: true, effortKg: { easy: 10, standard: 10, hard: 20, advanced: 20 } },
  'db-incline-press': { loadEquipment: 'dumbbells', pair: true, effortKg: { easy: 10, standard: 10, hard: 20, advanced: 20 } },
  'db-chest-supported-row': { loadEquipment: 'dumbbells', pair: true, effortKg: { easy: 10, standard: 10, hard: 20, advanced: 20 } },
  'dumbbell-crunch': { loadEquipment: 'dumbbells', pair: false, effortKg: { easy: 5, standard: 5, hard: 10, advanced: 10 } },
  'wrist-extensor-curl': { loadEquipment: 'dumbbells', pair: false, effortKg: { easy: 2.5, standard: 5, hard: 5, advanced: 5 } },
  'plate-goblet-squat': { loadEquipment: 'plates', singlePlate: true, effortKg: { easy: 5, standard: 10, hard: 10, advanced: 20 } },
  'plate-halo': { loadEquipment: 'plates', singlePlate: true, effortKg: { easy: 5, standard: 5, hard: 10, advanced: 10 } },
  'plate-sit-up': { loadEquipment: 'plates', singlePlate: true, effortKg: { easy: 5, standard: 10, hard: 10, advanced: 20 } },
  'pulley-lat-pulldown': { loadEquipment: 'pulley', effortKg: { easy: 10, standard: 15, hard: 25, advanced: 30 } },
  'pulley-cable-row': { loadEquipment: 'pulley', effortKg: { easy: 10, standard: 15, hard: 25, advanced: 30 } },
};

export const VEST_UPPER_IDS = new Set(['push-up', 'tempo-push-up', 'pike-push-up', 'archer-push-up', 'strict-pull-up', 'chin-up', 'lock-off-pull-up', 'bar-dip']);
export const VEST_LOWER_IDS = new Set(['bodyweight-squat', 'reverse-lunge', 'split-squat', 'bulgarian-split-squat', 'squat-reverse-lunge']);
export const VEST_EFFORT_UPPER = { easy: 6, standard: 7, hard: 8, advanced: 10 };
export const VEST_EFFORT_LOWER = { easy: 6, standard: 8, hard: 9, advanced: 10 };

function prescribe(exercise, level, bar, recovery) {
  const { seconds } = exercise;
  let { id } = exercise;
  // Keep the original slot's set count and rest, even when the movement changes.
  const dose = getDrill(id)[2];
  let work = dose.work;
  if (level && targets[id]) {
    if (level !== 'easy') {
      if (bar && (id === 'scapular-pull-up' || id === 'band-row')) id = 'strict-pull-up';
      if (id === 'bodyweight-squat' || id === 'reverse-lunge') id = 'split-squat';
      if (id === 'push-up') id = 'tempo-push-up';
      if (id === 'forearm-plank') id = 'hardstyle-plank';
    }
    const [unit, pace, easy, hard, advanced] = id === 'calf-raise' && level === 'easy'
      ? ['slow reps on both feet', 4, 5] : targets[id];
    const ceiling = level === 'easy' ? easy : level === 'hard' ? hard : advanced;
    const count = recovery === undefined ? dose.count(seconds) : 1;
    const available = Math.max(pace, (seconds - (recovery ?? (count - 1) * dose.rest)) / count);
    const target = Math.max(1, Math.min(ceiling, Math.floor(available / pace)));
    const reserve = level === 'easy' ? 4 : level === 'hard' ? 3 : 2;
    const timed = unit.startsWith('s ');
    const margin = timed ? `stop with at least ${reserve * 2} seconds to spare` : `leave at least ${reserve} clean reps in reserve`;
    work = `up to ${target} ${unit}; ${margin}`;
    if (progressions[id]) {
      const [name, cue, gear = 'Bodyweight'] = progressions[id];
      exercise = { ...exercise, id, name, cue, gear };
    }
    exercise = { ...exercise, bothSides: unit.includes('per side') };
  } else if (recovery === undefined) return exercise;
  return { ...exercise, dose: recovery === undefined ? dose(seconds, work) :
    `${work}. ${recovery > 0 ? `Rest ${recovery} s before advancing.` : 'Use any time left to recover before advancing.'}` };
}

const WARMUP_TIMED_FLOW = new Set(['step-jack', 'pogo-hop', 'arm-circles']);

function warmupFlowDose(id, slotSec, effortId = 'standard', baseDose) {
  const repMap = { easy: '6–8', standard: '8–10', hard: '10–12', advanced: '12' };
  const repsLabel = repMap[effortId] || '8–10';
  const restSec = 10;
  const workSec = Math.max(15, slotSec - restSec);
  const rawStr = typeof baseDose === 'function' ? baseDose.work : String(baseDose || '');
  const bothSides = isBilateralText(rawStr);
  if (WARMUP_TIMED_FLOW.has(id)) {
    const secTarget = effortId === 'easy' ? '20 s' : effortId === 'standard' ? '25–30 s' : '30–35 s';
    return {
      dose: `${secTarget} brisk pace; rest ${restSec} s before next drill.`,
      bothSides,
      intervals: { mode: 'standard', workSec, restSec, reps: 1, sets: 1, setRestSec: restSec, perSide: bothSides },
    };
  }
  const sideSuffix = bothSides ? ' per side' : '';
  return {
    dose: `${repsLabel} active reps${sideSuffix} (1 round); rest ${restSec} s before next drill.`,
    bothSides,
    intervals: { mode: 'standard', workSec, restSec, reps: 1, sets: 1, setRestSec: restSec, perSide: bothSides },
  };
}

function block(name, seconds, ids, fixed = {}, board, effortId = 'standard') {
  // Work, rest and transitions all fit inside each exercise slot.
  const remaining = seconds - ids.reduce((total, id) => total + (fixed[id] ?? 0), 0);
  const flexible = ids.filter(id => !fixed[id]).length;
  const share = flexible ? Math.floor(remaining / flexible) : 0;
  let extra = flexible ? remaining % flexible : 0;
  const isWarmup = name === 'Warm-up';
  const exercises = ids.map(id => {
    const [exName, cue, dose, gear = 'Bodyweight'] = getDrill(id);
    const slotSec = fixed[id] ?? (share + (extra-- > 0 ? 1 : 0));
    if (isWarmup && !hangDrills.has(id)) {
      const flow = warmupFlowDose(id, slotSec, effortId, dose);
      return {
        id, name: exName, seconds: slotSec, cue,
        bothSides: flow.bothSides,
        dose: flow.dose,
        gear,
        intervals: flow.intervals,
      };
    }
    const prescription = typeof dose === 'function' ? dose(slotSec) : dose;
    const bothSides = isBilateralText(prescription);
    let intervals;
    if (id === 'bm-ramp-hang') {
      intervals = { mode: 'hang', workSec: 10, restSec: 60, reps: 1, sets: 3, setRestSec: 60, perSide: false };
    } else if (id === 'board-hang') {
      intervals = { mode: 'hang', workSec: 5, restSec: 90, reps: 1, sets: 3, setRestSec: 90, perSide: false };
    } else if (typeof dose === 'function') {
      intervals = {
        mode: 'standard',
        workSec: dose.effort,
        restSec: dose.rest,
        reps: 1,
        sets: dose.count(slotSec),
        setRestSec: dose.rest,
        perSide: bothSides,
      };
    } else {
      const restMatch = prescription.match(/rest\s+(\d+)\s*s/i);
      const restSec = restMatch ? Number(restMatch[1]) : 15;
      intervals = {
        mode: 'standard',
        workSec: Math.max(15, slotSec - restSec),
        restSec,
        reps: 1,
        sets: 1,
        setRestSec: restSec,
        perSide: bothSides,
      };
    }
    return {
      id, name: exName, seconds: slotSec, cue,
      bothSides,
      dose: prescription,
      gear: id === 'board-hang' || hangDrills.has(id) ? board : gear,
      intervals,
    };
  });
  return { name, seconds, exercises };
}

const TABATA_ELIGIBLE = new Set(['high-knee-sprint', 'mountain-climber-sprint', 'single-leg-pogo', 'skater-bound']);
const BENCHMARK_CONFIG = {
  cali: {
    easy: { format: 'circuit' },
    standard: { format: 'circuit', benchmarkName: 'Ares Lite' },
    hard: { format: 'emom', benchmarkName: 'EMOM Engine 20' },
    advanced: { format: 'amrap', benchmarkName: 'Kronos Gauntlet' },
  },
  run: {
    easy: { format: 'circuit' },
    standard: { format: 'circuit', benchmarkName: 'Stride Circuit' },
    hard: { format: 'emom', benchmarkName: 'Lactate Engine EMOM' },
    advanced: { format: 'amrap', benchmarkName: 'Apex Runner Gauntlet' },
  },
  climb: {
    easy: { format: 'circuit' },
    standard: { format: 'circuit', benchmarkName: 'Climb Power Circuit' },
    hard: { format: 'emom', benchmarkName: 'Forearm Engine EMOM' },
    advanced: { format: 'amrap', benchmarkName: 'Crux Gauntlet' },
  },
  hands: {
    easy: { format: 'circuit' },
    standard: { format: 'circuit', benchmarkName: 'Handstand Engine' },
    hard: { format: 'circuit', benchmarkName: 'Handstand Engine' },
    advanced: { format: 'circuit', benchmarkName: 'Handstand Engine' },
  },
};

function mainBlock(name, seconds, ids, fixed, board, level, bar, variantId = 'classic', planId = 'cali', effortId = 'standard') {
  const planned = block(name, seconds, ids, fixed, board);
  const isConditioning = variantId === 'conditioning' && planId !== 'fingers';
  const condMeta = isConditioning ? (BENCHMARK_CONFIG[planId]?.[effortId] ?? { format: 'circuit' }) : null;
  const groups = [];
  let pending = [];
  const flush = () => {
    if (!pending.length) return;
    if (isConditioning) {
      groups.push({ exercises: pending.splice(0), conditioningGroup: true });
    } else {
      while (pending.length) {
        groups.push({
          exercises: pending.splice(0, pending.length % 2 && pending.length >= 3 ? 3 : 2),
          conditioningGroup: false,
        });
      }
    }
  };
  for (const exercise of planned.exercises) {
    // Keep grip and inversion work on its own recovery schedule ahead of conditioning.
    if (fixed[exercise.id] || hangDrills.has(exercise.id) ||
        exercise.id === 'plate-pinch' || exercise.id === 'pinch-lift' || exercise.id === 'pinch-hold' ||
        (fixed['wall-handstand'] && ['bear-weight-shift', 'pike-shoulder-tap'].includes(exercise.id))) {
      flush();
      groups.push({ exercises: [exercise], conditioningGroup: false });
    } else pending.push(exercise);
  }
  flush();

  const maxRounds = effortId === 'easy' ? 3 : effortId === 'standard' ? 4 : 5;
  const restScale = effortId === 'easy' ? 1.0 : effortId === 'standard' ? 0.85 : effortId === 'hard' ? 0.75 : 0.65;
  let number = 0;

  planned.groups = groups.map(({ exercises, conditioningGroup }) => {
    if (conditioningGroup) {
      const totalGroupSec = exercises.reduce((sum, e) => sum + e.seconds, 0);
      const desiredRounds = effortId === 'easy' ? 3 : effortId === 'standard' ? 4 : effortId === 'hard' ? 5 : 6;
      const maxPossibleRounds = Math.max(1, Math.floor(totalGroupSec / (exercises.length * 18)));
      const rounds = Math.min(desiredRounds, maxPossibleRounds);
      return { number: ++number, rounds, exercises, conditioningGroup: true, totalGroupSec };
    }
    if (exercises.length === 1) return { rounds: 1, exercises };
    const rounds = Math.min(maxRounds, ...exercises.map(e => {
      const doseSpec = getDrill(e.id)?.[2];
      const effort = typeof doseSpec === 'function' ? doseSpec.effort : 35;
      const rest = typeof doseSpec === 'function' ? doseSpec.rest : 60;
      const scaledRest = Math.max(30, Math.round((rest * restScale) / 5) * 5);
      return Math.max(1, Math.floor(e.seconds / (effort + scaledRest)));
    }));
    return { number: ++number, rounds, exercises };
  });

  planned.exercises = planned.groups.flatMap(group => {
    const { number, rounds, exercises, conditioningGroup, totalGroupSec } = group;
    if (!number) {
      group.exercises = exercises.map(e => {
        const prescribed = prescribe(e, level, bar);
        const drillTuple = getDrill(e.id);
        if (prescribed.id !== e.id && drillTuple?.[2] && typeof drillTuple[2] === 'function') {
          const doseFn = drillTuple[2];
          return {
            ...prescribed,
            intervals: {
              mode: 'standard',
              workSec: doseFn.effort,
              restSec: doseFn.rest,
              reps: 1,
              sets: doseFn.count(prescribed.seconds),
              setRestSec: doseFn.rest,
              perSide: prescribed.bothSides,
            },
          };
        }
        return prescribed;
      });
      return group.exercises;
    }

    if (conditioningGroup) {
      const totalSlots = rounds * exercises.length;
      const baseSlot = Math.floor(totalGroupSec / totalSlots);
      const remSlot = totalGroupSec % totalSlots;
      const blockFormat = condMeta.format;
      const steps = [];
      for (let i = 0; i < rounds; i++) {
        for (let j = 0; j < exercises.length; j++) {
          const e = exercises[j];
          const slotIdx = i * exercises.length + j;
          const slotSec = baseSlot + (slotIdx < remSlot ? 1 : 0);
          let mode = blockFormat;
          let reps = 1;
          let workSec;
          let restSec;
          let setRestSec;
          if (blockFormat === 'circuit' && (effortId === 'hard' || effortId === 'advanced') && TABATA_ELIGIBLE.has(e.id) && slotSec >= 30) {
            mode = 'tabata';
            reps = Math.max(1, Math.floor(slotSec / 30));
            workSec = 20;
            restSec = 10;
            setRestSec = Math.max(10, slotSec - reps * 20 - (reps - 1) * 10);
          } else if (blockFormat === 'emom') {
            restSec = Math.min(Math.max(1, slotSec - 1), Math.max(8, Math.min(25, Math.round(slotSec * 0.33))));
            workSec = Math.max(1, slotSec - restSec);
            setRestSec = restSec;
          } else if (blockFormat === 'amrap') {
            restSec = Math.min(Math.max(1, slotSec - 1), Math.max(5, Math.min(12, Math.round(slotSec * 0.15))));
            workSec = Math.max(1, slotSec - restSec);
            setRestSec = restSec;
          } else {
            const restRatio = effortId === 'easy' ? 0.42 : effortId === 'standard' ? 0.33 : 0.25;
            restSec = Math.min(Math.max(1, slotSec - 1), Math.max(8, Math.min(30, Math.round(slotSec * restRatio))));
            workSec = Math.max(1, slotSec - restSec);
            setRestSec = restSec;
          }
          const prescribed = prescribe({ ...e, superset: number, round: i + 1, rounds, seconds: slotSec }, level, bar, setRestSec);
          prescribed.intervals = {
            mode,
            workSec,
            restSec,
            reps,
            sets: 1,
            setRestSec,
            perSide: prescribed.bothSides,
          };
          steps.push(prescribed);
        }
      }
      group.exercises = exercises.map((e, idx) => {
        const firstStep = steps[idx];
        return {
          ...e,
          id: firstStep.id,
          name: firstStep.name,
          cue: firstStep.cue,
          gear: firstStep.gear,
          bothSides: firstStep.bothSides,
          dose: `${rounds} × ${firstStep.dose}`,
          intervals: { ...firstStep.intervals, sets: rounds },
        };
      });
      return steps;
    }

    const steps = Array.from({ length: rounds }, (_, i) => exercises.map(e => {
      const doseSpec = getDrill(e.id)?.[2];
      const effort = typeof doseSpec === 'function' ? doseSpec.effort : 35;
      const rest = typeof doseSpec === 'function' ? doseSpec.rest : 60;
      const scaledRest = Math.max(30, Math.round((rest * restScale) / 5) * 5);
      const slotSec = Math.floor(e.seconds / rounds) + (i < e.seconds % rounds ? 1 : 0);
      const recovery = Math.min(scaledRest, Math.max(10, slotSec - effort));
      const prescribed = prescribe({ ...e, superset: number, round: i + 1, rounds, seconds: slotSec }, level, bar, recovery);
      prescribed.intervals = {
        mode: 'standard',
        workSec: effort,
        restSec: recovery,
        reps: 1,
        sets: 1,
        setRestSec: recovery,
        perSide: prescribed.bothSides,
      };
      return prescribed;
    })).flat();
    if (level) group.exercises = exercises.map((e, i) => {
      if (!targets[e.id]) return e;
      const { id, name, cue, gear, bothSides, dose, intervals } = steps[i];
      return { ...e, id, name, cue, gear, bothSides, dose: `${rounds} × ${dose}`, intervals: { ...intervals, sets: rounds } };
    });
    return steps;
  });

  if (condMeta) {
    planned.format = condMeta.format;
    if (condMeta.benchmarkName) planned.benchmarkName = condMeta.benchmarkName;
    const condGroup = planned.groups.find(g => g.conditioningGroup);
    if (condGroup) planned.targetRounds = condGroup.rounds;
  } else {
    const supersetGroups = planned.groups.filter(g => g.number);
    planned.format = supersetGroups.length ? 'superset' : 'standard';
    if (supersetGroups.length) {
      planned.targetRounds = Math.max(...supersetGroups.map(g => g.rounds));
    }
  }
  return planned;
}

function buildWarmupIds(planId, variantId, effortId, hasBoard, climbFocus = 'full') {
  const highPace = effortId === 'hard' || effortId === 'advanced';
  switch (planId) {
    case 'climb':
      if (climbFocus === 'fingers') {
        return hasBoard
          ? ['wrist-rock', 'wall-slides', 'cat-cow', 'inchworm-push-up', 'down-dog-to-cobra', 'table-twist']
          : ['wrist-rock', 'wall-slides', 'cat-cow', 'arm-circles', 'down-dog-to-cobra', 'table-twist'];
      }
      if (variantId === 'variety') return ['wrist-rock', 'wall-slides', 'cat-cow', 'down-dog-to-cobra', 'lunge-and-reach', 'scapular-push-up'];
      if (variantId === 'conditioning') return ['cat-cow', 'wall-slides', 'inchworm-push-up', 'down-dog-to-cobra', 'diving-push-up', 'step-jack'];
      return ['cat-cow', 'wall-slides', 'inchworm-push-up', 'down-dog-to-cobra', 'diving-push-up', highPace ? 'step-jack' : 'table-twist'];
    case 'run':
      if (variantId === 'variety') return ['ankle-rock', '90-to-90', 'standing-knee-hug', 'lunge-and-reach', 'squat-reverse-lunge', 'bodyweight-squat'];
      if (variantId === 'conditioning') return ['scorpions', '90-to-90', 'lunge-and-reach', 'assisted-stand-up', 'squat-reverse-lunge', 'pogo-hop'];
      return ['scorpions', '90-to-90', 'lunge-and-reach', 'assisted-stand-up', 'squat-reverse-lunge', highPace ? 'pogo-hop' : 'table-twist'];
    case 'cali':
      if (variantId === 'variety') return ['scorpions', '90-to-90', 'lunge-and-reach', 'assisted-stand-up', 'table-twist', 'squat-reverse-lunge'];
      if (variantId === 'conditioning') return ['cat-cow', 'inchworm-push-up', 'down-dog-to-cobra', 'assisted-stand-up', 'squat-reverse-lunge', 'step-jack'];
      return ['cat-cow', 'inchworm-push-up', 'down-dog-to-cobra', 'assisted-stand-up', 'diving-push-up', highPace ? 'step-jack' : 'ground-superman'];
    case 'hands':
      if (variantId === 'variety') return ['wrist-rock', 'cat-cow', 'table-twist', 'down-dog-to-cobra', 'inchworm-push-up', 'ground-superman'];
      if (variantId === 'conditioning') return ['wrist-rock', 'cat-cow', 'inchworm-push-up', 'assisted-stand-up', 'diving-push-up', 'step-jack'];
      return ['wrist-rock', 'cat-cow', 'down-dog-to-cobra', 'inchworm-push-up', 'scapular-push-up', 'diving-push-up'];
    default:
      return ['cat-cow', 'inchworm-push-up', 'down-dog-to-cobra', 'assisted-stand-up', 'diving-push-up'];
  }
}

const WEIGHTED_SWAP_CANDIDATES = {
  kettlebells: {
    climb: [
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up', 'chin-up'], to: 'kb-row' },
      { from: ['dead-bug', 'v-up', 'bird-dog', 'prone-t-raise'], to: 'kb-rdl' },
    ],
    run: [
      { from: ['reverse-lunge', 'lateral-lunge', 'bulgarian-split-squat'], to: 'kb-goblet-squat' },
      { from: ['single-leg-bridge', 'single-leg-deadlift', 'nordic-hamstring'], to: 'kb-rdl', condTo: 'kb-swing' },
    ],
    cali: [
      { from: ['bodyweight-squat', 'jump-squat', 'pistol-squat', 'jump-lunge'], to: 'kb-goblet-squat' },
      { from: ['single-leg-bridge', 'hamstring-walkout', 'nordic-hamstring', 'step-back-burpee', 'sprawl-jump'], to: 'kb-rdl', condTo: 'kb-swing' },
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up'], to: 'kb-row' },
    ],
  },
  dumbbells: {
    climb: [
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up', 'chin-up'], to: 'db-row' },
      { from: ['push-up', 'archer-push-up'], to: 'db-floor-press' },
      { from: ['dead-bug', 'v-up', 'bird-dog'], to: 'dumbbell-crunch' },
    ],
    run: [
      { from: ['reverse-lunge', 'lateral-lunge', 'bulgarian-split-squat'], to: 'db-split-squat' },
      { from: ['side-plank', 'copenhagen-plank', 'side-lying-hip-abduction'], to: 'dumbbell-crunch' },
    ],
    cali: [
      { from: ['push-up', 'pike-push-up', 'archer-push-up'], to: 'db-floor-press' },
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up'], to: 'db-row' },
      { from: ['bodyweight-squat', 'jump-lunge', 'pistol-squat', 'squat-reverse-lunge'], to: 'db-split-squat' },
      { from: ['dead-bug', 'v-up', 'tuck-hollow-hold', 'bicycle-crunch'], to: 'dumbbell-crunch' },
    ],
  },
  pulley: {
    climb: [
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up', 'lock-off-pull-up', 'chin-up', 'recruitment-pull', 'archer-pull-up', 'frenchies'], to: 'pulley-lat-pulldown' },
      { from: ['prone-t-raise', 'bird-dog', 'dead-bug'], to: 'pulley-cable-row' },
    ],
    run: [
      { from: ['side-plank', 'copenhagen-plank', 'side-lying-hip-abduction'], to: 'pulley-cable-row' },
    ],
    cali: [
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up', 'explosive-pull-up', 'archer-pull-up'], to: 'pulley-lat-pulldown' },
      { from: ['dead-bug', 'tuck-hollow-hold', 'hamstring-walkout'], to: 'pulley-cable-row' },
    ],
  },
  plates: {
    climb: [
      { from: ['dead-bug', 'v-up', 'bird-dog'], to: 'plate-sit-up' },
      { from: ['prone-t-raise', 'push-up'], to: 'plate-halo' },
    ],
    run: [
      { from: ['reverse-lunge', 'lateral-lunge', 'bulgarian-split-squat'], to: 'plate-goblet-squat' },
      { from: ['side-plank', 'copenhagen-plank'], to: 'plate-sit-up' },
    ],
    cali: [
      { from: ['dead-bug', 'v-up', 'tuck-hollow-hold', 'bicycle-crunch'], to: 'plate-sit-up' },
      { from: ['bodyweight-squat', 'jump-squat', 'squat-reverse-lunge'], to: 'plate-goblet-squat' },
      { from: ['prone-t-raise', 'pike-push-up'], to: 'plate-halo' },
    ],
  },
  bench: {
    climb: [
      { from: ['push-up', 'archer-push-up'], to: 'bench-dip' },
      { from: ['dead-bug', 'hollow-body-hold', 'plank-shoulder-tap'], to: 'bench-dragon-flag', condTo: 'bench-reverse-crunch' },
      { from: ['high-step-up', 'single-leg-bridge'], to: 'bench-hip-thrust' },
    ],
    run: [
      { from: ['single-leg-bridge', 'single-leg-deadlift'], to: 'bench-hip-thrust' },
      { from: ['side-plank', 'copenhagen-plank'], to: 'decline-bench-crunch' },
    ],
    cali: [
      { from: ['push-up', 'pike-push-up', 'archer-push-up'], to: 'bench-dip' },
      { from: ['single-leg-bridge', 'hamstring-walkout'], to: 'bench-hip-thrust' },
      { from: ['dead-bug', 'v-up', 'tuck-hollow-hold'], to: 'bench-dragon-flag', condTo: 'decline-bench-crunch' },
      { from: ['bicycle-crunch', 'hollow-body-hold'], to: 'bench-reverse-crunch' },
    ],
  },
  bench_db: {
    climb: [
      { from: ['push-up', 'archer-push-up', 'bench-dip'], to: 'db-incline-press' },
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up'], to: 'db-chest-supported-row' },
    ],
    run: [
      { from: ['reverse-lunge', 'lateral-lunge'], to: 'db-split-squat' },
    ],
    cali: [
      { from: ['push-up', 'pike-push-up', 'bench-dip'], to: 'db-bench-press', condTo: 'db-incline-press' },
      { from: ['prone-w-pull', 'band-row', 'scapular-pull-up'], to: 'db-chest-supported-row' },
    ],
  },
  box: {
    climb: [
      { from: ['high-step-up'], to: 'box-step-up' },
      { from: ['push-up'], to: 'box-incline-push-up', condTo: 'box-dip' },
      { from: ['tempo-push-up', 'archer-push-up'], to: 'box-decline-push-up', condTo: 'box-dip' },
      { from: ['sprawl-jump', 'slow-mountain-climber', 'mountain-climber-sprint', 'hollow-body-hold'], to: 'box-lateral-step-over' },
    ],
    run: [
      { from: ['high-knee-sprint', 'pogo-hop'], to: 'box-lateral-step-over' },
      { from: ['mountain-climber-sprint'], to: 'box-jump' },
      { from: ['bulgarian-split-squat'], to: 'box-bulgarian-split-squat' },
      { from: ['single-leg-pogo', 'skater-bound'], to: 'box-depth-drop' },
      { from: ['reverse-lunge', 'lateral-lunge'], to: 'box-squat' },
      { from: ['calf-raise', 'bent-knee-calf-raise'], to: 'box-step-up' },
    ],
    cali: [
      { from: ['bodyweight-squat'], to: 'box-squat', condTo: 'box-jump' },
      { from: ['jump-squat', 'sprawl-jump'], to: 'box-jump' },
      { from: ['split-squat', 'pistol-squat'], to: 'box-bulgarian-split-squat' },
      { from: ['jump-lunge'], to: 'box-depth-drop', condTo: 'box-lateral-step-over' },
      { from: ['push-up', 'pike-push-up'], to: 'box-dip' },
      { from: ['tempo-push-up', 'archer-push-up', 'pseudo-planche-push-up'], to: 'box-decline-push-up' },
      { from: ['mountain-climber-sprint', 'jumping-jack'], to: 'box-lateral-step-over' },
    ],
  },
};

function applyWeightedAccents(work, planId, variantId, gear, duration, fixed) {
  if (!['climb', 'run', 'cali'].includes(planId)) return 0;
  const maxSlots = duration < 25 ? 1 : 2;
  const nonVestTools = ['kettlebells', 'dumbbells', 'bench', 'pulley', 'plates', 'box'].filter(id => gear.has(id));
  if (gear.has('bench') && gear.has('dumbbells')) {
    nonVestTools.unshift('bench_db');
  }
  if (!nonVestTools.length) return 0;

  const targetNonVestSlots = gear.has('vest') && maxSlots >= 2 ? 1 : maxSlots;
  let swappedCount = 0;

  const trySwapTool = (toolId) => {
    const rules = WEIGHTED_SWAP_CANDIDATES[toolId]?.[planId] || [];
    for (const rule of rules) {
      const targetId = variantId === 'conditioning' && rule.condTo ? rule.condTo : rule.to;
      if (work.includes(targetId)) continue;
      const idx = work.findIndex(id => !fixed[id] && !hangDrills.has(id) && id !== 'pinch-lift' && id !== 'pinch-hold' && id !== 'plate-pinch' && rule.from.includes(id));
      if (idx >= 0) {
        work[idx] = targetId;
        swappedCount += 1;
        return true;
      }
    }
    return false;
  };

  for (const toolId of nonVestTools) {
    if (swappedCount >= targetNonVestSlots) break;
    trySwapTool(toolId);
  }
  // If user selected only 1 non-vest tool and we have room for a 2nd slot, add a second complementary drill from that tool.
  if (swappedCount < targetNonVestSlots) {
    for (const toolId of nonVestTools) {
      if (swappedCount >= targetNonVestSlots) break;
      trySwapTool(toolId);
    }
  }
  return swappedCount;
}

export function decorateExerciseWithLoad(ex, loadEquipment, loadKg, availableLoadsKg, opts = {}, isVest = false) {
  const loadDisplay = formatLoadDisplay(loadKg, loadEquipment, opts);
  const prefix = isVest ? `Weighted vest (${loadDisplay})` : loadDisplay;
  const cleanDose = String(ex.dose || '').startsWith(prefix) ? ex.dose : `${prefix}: ${ex.dose}`;
  return {
    ...ex,
    loadEquipment,
    loadPair: Boolean(opts.pair),
    loadSinglePlate: Boolean(opts.singlePlate),
    vestLoaded: isVest,
    recommendedLoadKg: loadKg,
    availableLoadsKg,
    loadDisplay,
    gear: isVest && ex.gear === 'Bodyweight' ? 'Weighted vest' : ex.gear,
    dose: cleanDose,
  };
}

function attachDiscreteLoads(sections, planId, gear, effortId, inventory, accentSwappedCount, duration) {
  const maxAccentSlots = duration < 25 ? 1 : 2;
  const vestEnabled = gear.has('vest') && ['climb', 'run', 'cali'].includes(planId);
  const vestSlotsBudget = vestEnabled ? Math.max(0, maxAccentSlots - accentSwappedCount) : 0;

  // Choose up to vestSlotsBudget distinct eligible main-block IDs for vest loading
  const vestTargetIds = new Set();
  if (vestSlotsBudget > 0 && sections[1]) {
    for (const ex of sections[1].exercises) {
      if (vestTargetIds.size >= vestSlotsBudget) break;
      if (WEIGHTED_EXERCISE_SPECS[ex.id] || hangDrills.has(ex.id)) continue;
      if (VEST_UPPER_IDS.has(ex.id) || VEST_LOWER_IDS.has(ex.id)) {
        vestTargetIds.add(ex.id);
      }
    }
  }

  return sections.map((section, idx) => {
    const mapEx = (e) => {
      if (idx !== 1) return enrichExerciseWithMetadata(e);
      const spec = WEIGHTED_EXERCISE_SPECS[e.id];
      if (spec) {
        const opts = { singlePlate: Boolean(spec.singlePlate), pair: Boolean(spec.pair) };
        const desired = spec.effortKg[effortId] ?? spec.effortKg.standard;
        const availableLoadsKg = getAvailableLoads(spec.loadEquipment, inventory, opts);
        const loadKg = snapLoadToInventory(desired, spec.loadEquipment, inventory, opts);
        return enrichExerciseWithMetadata(decorateExerciseWithLoad(e, spec.loadEquipment, loadKg, availableLoadsKg, opts, false));
      }
      if (vestTargetIds.has(e.id)) {
        const desired = VEST_LOWER_IDS.has(e.id) ? (VEST_EFFORT_LOWER[effortId] ?? 8) : (VEST_EFFORT_UPPER[effortId] ?? 7);
        const availableLoadsKg = getAvailableLoads('vest', inventory);
        const loadKg = snapLoadToInventory(desired, 'vest', inventory);
        return enrichExerciseWithMetadata(decorateExerciseWithLoad(e, 'vest', loadKg, availableLoadsKg, {}, true));
      }
      if (hangDrills.has(e.id) && e.recommendedLoadKg > 0 && (gear.has('vest') || gear.has('plates'))) {
        const loadRecipe = formatPlateRecipe(e.recommendedLoadKg, inventory, gear);
        return enrichExerciseWithMetadata(loadRecipe ? { ...e, loadRecipe } : e);
      }
      return enrichExerciseWithMetadata(e);
    };
    const exercises = section.exercises.map(mapEx);
    const groups = section.groups ? section.groups.map(g => ({ ...g, exercises: g.exercises.map(mapEx) })) : undefined;
    return groups ? { ...section, exercises, groups } : { ...section, exercises };
  });
}

export function buildSession(planId, minutes, equipmentIds, handstandStage = 'floor', variantId = 'classic', effortId = 'standard', fingerWorkoutId = 'a', climbingGrade = '7a', bodyweightKg = 70, inventoryInput = DEFAULT_EQUIPMENT_INVENTORY, climbFocus = 'full') {
  const input = typeof minutes === 'string' && minutes.trim() ? Number(minutes) : minutes;
  const duration = Number.isFinite(input) ? Math.max(15, Math.min(90, Math.round(input))) : 30;
  const gear = new Set(Array.isArray(equipmentIds) ? equipmentIds : []);
  const isLegacyFingers = planId === 'fingers';
  const resolvedClimbFocus = isLegacyFingers || climbFocus === 'fingers' ? 'fingers' : 'full';
  const plan = plans.find(p => p.id === (isLegacyFingers ? 'climb' : planId)) ?? plans[0];
  const grade = gradeById.get(climbingGrade) ?? gradeById.get('7a');
  const bw = Number.isFinite(Number(bodyweightKg)) && Number(bodyweightKg) > 0 ? Math.max(30, Math.min(200, Number(bodyweightKg))) : 70;
  const inventory = normalizeInventory(inventoryInput);
  const level = ['easy', 'hard', 'advanced'].includes(effortId) ? effortId : undefined;
  const resolvedEffort = level ?? 'standard';
  const resolvedVariant = sessionVariants.some(v => v.id === variantId) ? variantId : 'classic';
  const variety = resolvedVariant === 'variety';
  const conditioning = resolvedVariant === 'conditioning';
  // A board session needs a 5–6 min active warm-up, ramp hang at the start of the main block, and room for the rest of the plan.
  const board = plan.id === 'climb' && duration >= 30
    ? equipment.find(({ id }) => (id === 'bm1000' || id === 'bm2000') && gear.has(id))?.name
    : undefined;
  const pull = gear.has('band') ? 'band-row' : gear.has('bar') ? 'scapular-pull-up' : 'prone-w-pull';

  const warm = duration <= 20 ? 300 : duration <= 35 ? 330 : 360;
  const cool = 60 * Math.max(3, Math.min(8, Math.floor(duration / 7)));
  const warmup = buildWarmupIds(plan.id, resolvedVariant, resolvedEffort, Boolean(board), resolvedClimbFocus);
  const work = [];
  const recovery = ['childs-pose'];
  const fixed = {};
  let fingerExtras;

  switch (plan.id) {
    case 'climb':
      if (resolvedClimbFocus === 'fingers') {
        if (board) {
          fingerExtras = {};
          const rampStep = { id: 'bm-ramp-hang', sets: 3, work: 10, rest: 60 };
          fingerExtras['bm-ramp-hang'] = buildHangExerciseExtra(rampStep, board, grade, bw);
          work.push('bm-ramp-hang');
          fixed['bm-ramp-hang'] = 210;
          const session = fingerSession(fingerWorkoutId, duration * 60 - warm - cool - 210, gear, board, grade.id, bw);
          Object.assign(fingerExtras, Object.fromEntries(session.exercises.map(e => [e.id, e])));
          for (const exercise of session.exercises) {
            work.push(exercise.id);
            fixed[exercise.id] = exercise.seconds;
          }
        } else {
          if (gear.has('pinch')) work.push('plate-pinch');
          work.push(pull, 'push-up', 'prone-t-raise', 'hollow-body-hold');
        }
        recovery.push('forearm-release');
        break;
      }
      if (board) {
        fingerExtras = fingerExtras || {};
        if (resolvedEffort !== 'easy') {
          const rampStep = { id: 'bm-ramp-hang', sets: 3, work: 10, rest: 60 };
          fingerExtras['bm-ramp-hang'] = buildHangExerciseExtra(rampStep, board, grade, bw);
          work.push('bm-ramp-hang');
          fixed['bm-ramp-hang'] = 210;
        }
        if (resolvedEffort === 'easy') {
          work.push('board-hang');
          fixed['board-hang'] = 360;
        } else if (resolvedEffort === 'standard') {
          if (conditioning) {
            const step = { id: 'bm-repeaters', sets: duration >= 45 ? 3 : 2, work: 60, rest: 120, repeater: true };
            const extra = buildHangExerciseExtra(step, board, grade, bw);
            fingerExtras[step.id] = extra;
            work.push(step.id);
            fixed[step.id] = extra.seconds;
          } else if (variety) {
            const step = { id: 'bm-density-hang', sets: 3, work: 25, rest: 95 };
            const extra = buildHangExerciseExtra(step, board, grade, bw);
            fingerExtras[step.id] = extra;
            work.push(step.id);
            fixed[step.id] = extra.seconds;
          } else {
            const step = duration >= 45
              ? { id: 'bm-max-hang', sets: 4, work: 10, rest: 140 }
              : { id: 'bm-max-hang', sets: 3, work: 10, rest: 110 };
            const extra = buildHangExerciseExtra(step, board, grade, bw);
            fingerExtras[step.id] = extra;
            work.push(step.id);
            fixed[step.id] = extra.seconds;
          }
        } else {
          // Hard or Advanced climb + Beastmaker
          if (conditioning) {
            const step = { id: 'bm-repeaters', sets: duration >= 45 ? 3 : 2, work: 60, rest: 120, repeater: true };
            const extra = buildHangExerciseExtra(step, board, grade, bw);
            fingerExtras[step.id] = extra;
            work.push(step.id);
            fixed[step.id] = extra.seconds;
          } else if (variety) {
            const step = resolvedEffort === 'advanced' && duration >= 45
              ? { id: 'bm-offset-hang', sets: 3, work: 10, rest: 110, bothSides: true }
              : { id: 'bm-density-hang', sets: 3, work: 25, rest: 95 };
            const extra = buildHangExerciseExtra(step, board, grade, bw);
            fingerExtras[step.id] = extra;
            work.push(step.id);
            fixed[step.id] = extra.seconds;
          } else {
            const step = duration >= 60
              ? { id: 'bm-max-hang', sets: 5, work: 10, rest: 140 }
              : { id: 'bm-max-hang', sets: 4, work: 10, rest: 125 };
            const extra = buildHangExerciseExtra(step, board, grade, bw);
            fingerExtras[step.id] = extra;
            work.push(step.id);
            fixed[step.id] = extra.seconds;
            if (duration >= 50) {
              const secStep = { id: resolvedEffort === 'advanced' ? 'bm-sloper-hang' : 'bm-3f-drag', sets: 3, work: 10, rest: 110 };
              const secExtra = buildHangExerciseExtra(secStep, board, grade, bw);
              fingerExtras[secStep.id] = secExtra;
              work.push(secStep.id);
              fixed[secStep.id] = secExtra.seconds;
            }
          }
        }
      }
      if (gear.has('pinch')) {
        work.push(resolvedEffort === 'easy' ? 'plate-pinch' : (conditioning ? 'pinch-hold' : 'pinch-lift'));
      }
      if (gear.has('bar')) {
        if (resolvedEffort === 'easy') work.push('scapular-pull-up');
        else if (conditioning) work.push('frenchies');
        else if (variety) work.push(resolvedEffort === 'advanced' ? 'archer-pull-up' : resolvedEffort === 'hard' ? 'recruitment-pull' : 'chin-up');
        else work.push(resolvedEffort === 'advanced' ? 'recruitment-pull' : 'lock-off-pull-up');
      } else {
        work.push(pull);
      }
      if (conditioning && (resolvedEffort === 'hard' || resolvedEffort === 'advanced')) {
        work.push('archer-push-up');
      } else {
        work.push('push-up');
      }
      if (variety) {
        work.push('prone-t-raise', resolvedEffort === 'easy' ? 'bird-dog' : 'plank-shoulder-tap', 'high-step-up');
        if (gear.has('bar') && resolvedEffort !== 'easy') work.push('hanging-knee-to-bar');
        if (gear.has('bar') && resolvedEffort !== 'easy' && duration >= 50) work.push('alternating-one-arm-hang');
        recovery.push('open-book', 'forearm-stretch');
      } else if (conditioning) {
        if (resolvedEffort === 'easy') {
          work.push('slow-mountain-climber', 'hollow-body-hold');
        } else if (resolvedEffort === 'standard') {
          work.push('mountain-climber-sprint', gear.has('bar') ? 'hanging-knee-to-bar' : 'bear-hover-switch');
        } else if (resolvedEffort === 'hard') {
          work.push('sprawl-jump', 'mountain-climber-sprint', gear.has('bar') ? 'hanging-knee-to-bar' : 'v-up');
        } else {
          work.push('sprawl-jump', 'burpee', gear.has('bar') ? 'hanging-knee-to-bar' : 'hip-compression');
        }
        if (duration >= 50) recovery.push('wall-lat-stretch');
      } else {
        work.push(gear.has('bar') && resolvedEffort !== 'easy' ? 'hanging-knee-to-bar' : 'hollow-body-hold');
        if (duration >= 45) work.push('hip-compression');
      }
      recovery.push('forearm-release');
      break;
    case 'run':
      if (variety) {
        work.push(
          'lateral-lunge',
          resolvedEffort === 'hard' || resolvedEffort === 'advanced' ? 'nordic-hamstring' : 'single-leg-deadlift',
          'bent-knee-calf-raise',
          resolvedEffort === 'easy' ? 'side-lying-hip-abduction' : 'copenhagen-plank',
        );
        recovery.push('supine-hamstring-stretch', 'calf-roll');
      } else if (conditioning) {
        if (resolvedEffort === 'easy') {
          work.push('pogo-hop', 'skater-step', 'reverse-lunge', 'single-leg-bridge', 'calf-raise', 'side-plank');
        } else if (resolvedEffort === 'standard') {
          work.push('high-knee-sprint', 'skater-bound', 'mountain-climber-sprint', 'reverse-lunge', 'single-leg-bridge', 'calf-raise');
        } else if (resolvedEffort === 'hard') {
          work.push('high-knee-sprint', 'skater-bound', 'jump-lunge', 'single-leg-pogo', 'nordic-hamstring', 'copenhagen-plank');
        } else {
          work.push('high-knee-sprint', 'skater-bound', 'jump-lunge', 'burpee', 'single-leg-pogo', 'nordic-hamstring');
        }
      } else {
        if (resolvedEffort === 'hard' || resolvedEffort === 'advanced') {
          work.push('bulgarian-split-squat', 'nordic-hamstring', 'single-leg-pogo', 'copenhagen-plank');
        } else {
          work.push('reverse-lunge', 'single-leg-bridge', 'calf-raise', 'side-plank');
          if (resolvedEffort === 'standard' && duration >= 45) work.push('copenhagen-plank');
        }
      }
      recovery.push('hip-flexor-stretch');
      break;
    case 'cali':
      if (resolvedEffort === 'easy') {
        work.push('bodyweight-squat', variety ? 'pike-push-up' : 'push-up', pull);
        if (conditioning) {
          work.push('step-back-burpee', 'jumping-jack');
          if (duration >= 50) work.push('bicycle-crunch', 'squat-reverse-lunge');
        } else {
          work.push(variety ? 'tuck-hollow-hold' : 'dead-bug');
        }
        if (duration >= 25) work.push(variety ? 'hamstring-walkout' : 'single-leg-bridge');
      } else if (conditioning) {
        if (resolvedEffort === 'standard') {
          work.push('burpee', 'jump-squat', 'mountain-climber-sprint', gear.has('bar') ? 'explosive-pull-up' : pull, gear.has('bar') ? 'bar-dip' : 'push-up', 'v-up');
          if (duration >= 50) work.push('squat-reverse-lunge');
        } else if (resolvedEffort === 'hard') {
          work.push('sprawl-jump', 'jump-lunge', 'archer-push-up', 'mountain-climber-sprint', gear.has('bar') ? 'bar-dip' : 'push-up', 'v-up');
        } else {
          work.push('burpee', 'sprawl-jump', 'pistol-squat', 'pseudo-planche-push-up', gear.has('bar') ? 'archer-pull-up' : pull, 'jump-lunge', 'v-up');
        }
      } else if (variety) {
        if (resolvedEffort === 'standard') {
          work.push('bodyweight-squat', 'pike-push-up', gear.has('bar') ? 'explosive-pull-up' : pull, 'tuck-hollow-hold');
          if (duration >= 25) work.push('hamstring-walkout');
          if (gear.has('bar') && duration >= 40) work.push('hanging-knee-to-bar');
          if (duration >= 50) work.push('bicycle-crunch');
        } else if (resolvedEffort === 'hard') {
          work.push('jump-lunge', 'archer-push-up', gear.has('bar') ? 'explosive-pull-up' : pull, 'l-sit-hold', 'nordic-hamstring');
          if (duration >= 50) work.push('v-up');
        } else {
          work.push('pistol-squat', 'wall-hspu', gear.has('bar') ? 'archer-pull-up' : pull, 'v-up', 'nordic-hamstring');
        }
      } else {
        if (resolvedEffort === 'standard') {
          work.push('bodyweight-squat', 'push-up', pull, 'dead-bug');
          if (duration >= 25) work.push('single-leg-bridge');
          if (duration >= 45) work.push('v-up');
        } else if (resolvedEffort === 'hard') {
          work.push('bodyweight-squat', 'push-up', pull, gear.has('bar') ? 'bar-dip' : 'pike-push-up', 'l-sit-hold', 'nordic-hamstring');
        } else {
          work.push('pistol-squat', 'pseudo-planche-push-up', gear.has('bar') ? 'archer-pull-up' : pull, gear.has('bar') ? 'bar-dip' : 'pike-push-up', 'nordic-hamstring', 'v-up');
        }
      }
      if (variety) recovery.push('supine-side-stretch');
      if (conditioning) recovery.push('worlds-greatest-stretch');
      recovery.push('hip-flexor-stretch');
      break;
    case 'hands':
      work.push('bear-weight-shift', 'pike-shoulder-tap');
      if (handstandStage === 'wall' || handstandStage === 'steps') {
        work.push('wall-handstand');
        fixed['wall-handstand'] = 180;
        if (duration >= 20) {
          work.push('wall-handstand-shift');
          fixed['wall-handstand-shift'] = 180;
        }
      }
      if (handstandStage === 'steps' && duration >= 25) {
        work.push('handstand-step');
        fixed['handstand-step'] = 240;
      }
      work.push(variety ? 'forearm-plank' : 'dead-bug');
      if ((handstandStage === 'wall' || handstandStage === 'steps') && duration >= 30 && (resolvedEffort === 'hard' || resolvedEffort === 'advanced')) {
        work.push('wall-hspu');
      }
      if (duration >= 35) work.push('push-up', 'side-plank');
      if (conditioning) {
        work.push('shadow-boxing', 'standing-cross-crunch');
        if (resolvedEffort === 'hard' || resolvedEffort === 'advanced') work.push('high-knee-sprint');
        recovery.push('cobra-stretch');
      }
      if (variety) recovery.push('kneeling-lat-stretch');
      recovery.push('forearm-release');
      break;
  }

  const accentSwappedCount = applyWeightedAccents(work, plan.id, resolvedVariant, gear, duration, fixed);

  for (const [id, ex] of Object.entries(MOCAP_EXERCISES)) {
    if (!ex || typeof ex !== 'object') continue;
    const eligiblePlans = Array.isArray(ex.plans) ? ex.plans : [];
    const matchesPlan = eligiblePlans.includes(plan.id) || (resolvedClimbFocus === 'fingers' && eligiblePlans.includes('fingers'));
    if (!matchesPlan) continue;
    if (!hasGearForName(ex.gear || 'Bodyweight', gear)) continue;
    const slot = ex.slot === 'warmup' || ex.slot === 'recovery' ? ex.slot : 'work';
    const targetPool = slot === 'warmup' ? warmup : slot === 'recovery' ? recovery : work;
    if (!targetPool.includes(id)) targetPool.push(id);
  }

  const rawSections = [
    block('Warm-up', warm, warmup, fixed, board, resolvedEffort),
    mainBlock(plan.id === 'hands' ? 'Skill practice' : 'Strength', duration * 60 - warm - cool, work, fixed, board, level, gear.has('bar'), resolvedVariant, resolvedClimbFocus === 'fingers' ? 'fingers' : plan.id, resolvedEffort),
    block('Cool-down', cool, recovery),
  ].map(section => ({
    ...section,
    exercises: section.exercises.map(e => {
      if (fingerExtras && fingerExtras[e.id]) {
        const extra = fingerExtras[e.id];
        return {
          ...e,
          dose: extra.dose,
          bothSides: extra.bothSides,
          intervals: extra.intervals,
          ...(extra.boardHoldKey ? {
            boardHoldKey: extra.boardHoldKey,
            gripType: extra.gripType,
            holdName: extra.holdName,
            edgeMm: extra.edgeMm,
            intensityPct: extra.intensityPct,
            recommendedLoadPctBw: extra.recommendedLoadPctBw,
            recommendedLoadKg: extra.recommendedLoadKg,
            gradeRange: extra.gradeRange,
          } : {}),
        };
      }
      if (board && hangDrills.has(e.id)) {
        const meta = fingerHoldMeta(e.id, board, grade, bw);
        if (meta) return { ...e, ...meta };
      }
      return e;
    }),
  }));

  return attachDiscreteLoads(rawSections, plan.id, gear, resolvedEffort, inventory, accentSwappedCount, duration);
}

function isBilateralText(text) {
  return typeof text === 'string' && !text.includes('if single-leg') && /\bper (side|hand|arm|leg)\b/i.test(text);
}

const BOX_HEIGHTS_CM = {
  'box-squat': 40,
  'box-step-up': 50,
  'box-bulgarian-split-squat': 40,
  'box-incline-push-up': 60,
  'box-decline-push-up': 40,
  'box-dip': 50,
  'box-jump': 60,
  'box-depth-drop': 50,
  'box-lateral-step-over': 40,
};

const exerciseCatalog = [
  ...Object.entries(drills).map(([id, [name, cue, doseSpec, gear = 'Bodyweight']]) => {
    const doseLabel = typeof doseSpec === 'function' ? doseSpec.work : doseSpec;
    return enrichExerciseWithMetadata({
      id,
      name,
      cue,
      gear: hangDrills.has(id) ? 'Beastmaker 1000' : gear,
      isHang: hangDrills.has(id),
      isProgression: false,
      bothSides: Boolean(Object.hasOwn(MOCAP_EXERCISES, id) && MOCAP_EXERCISES[id]?.bothSides) || isBilateralText(doseLabel),
      ...(BOX_HEIGHTS_CM[id] ? { boxHeightCm: BOX_HEIGHTS_CM[id] } : {}),
    });
  }),
  ...Object.entries(progressions).map(([id, [name, cue, gear = 'Bodyweight']]) => enrichExerciseWithMetadata({
    id,
    name,
    cue,
    gear,
    isHang: false,
    isProgression: true,
    bothSides: isBilateralText(targets[id]?.[0] ?? ''),
  })),
];

function hasGearForName(gearName, gearSet) {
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

function buildMocapCatalogItem(id, ex) {
  const [name, cue, doseSpec, gear = 'Bodyweight'] = buildMocapDrillTuple(id, ex);
  const doseLabel = typeof doseSpec === 'function' ? doseSpec.work : doseSpec;
  return enrichExerciseWithMetadata({
    id,
    name,
    cue,
    gear,
    isHang: false,
    isProgression: false,
    bothSides: Boolean(ex?.bothSides) || isBilateralText(doseLabel),
  });
}

const exerciseByIdMap = new Map(exerciseCatalog.map(item => [item.id, item]));

export function getExerciseCatalog() {
  const base = exerciseCatalog.map(item => ({ ...item }));
  for (const [id, ex] of Object.entries(MOCAP_EXERCISES)) {
    if (!exerciseByIdMap.has(id)) base.push(buildMocapCatalogItem(id, ex));
  }
  return base;
}

export function getExerciseById(id) {
  const item = exerciseByIdMap.get(id);
  if (item) return { ...item };
  if (typeof id === 'string' && Object.hasOwn(MOCAP_EXERCISES, id)) {
    return buildMocapCatalogItem(id, MOCAP_EXERCISES[id]);
  }
  return null;
}

export function getExercisePrescription(id, slotSeconds = 180, board = 'Beastmaker 1000', climbingGrade = '7a', bodyweightKg = 70) {
  const item = getExerciseById(id);
  if (!item) return null;
  const grade = gradeById.get(climbingGrade) ?? gradeById.get('7a');
  const bw = Number.isFinite(Number(bodyweightKg)) && Number(bodyweightKg) > 0 ? Math.max(30, Math.min(200, Number(bodyweightKg))) : 70;
  const boardName = board === 'bm2000' || board === 'Beastmaker 2000' ? 'Beastmaker 2000' : 'Beastmaker 1000';
  const sec = Number.isFinite(Number(slotSeconds)) && Number(slotSeconds) > 0 ? Math.round(Number(slotSeconds)) : 180;

  if (hangDrills.has(id)) {
    if (id === 'bm-ramp-hang') {
      const meta = fingerHoldMeta(id, boardName, grade, bw) || {};
      return {
        ...meta,
        bothSides: false,
        dose: drills['bm-ramp-hang'][2],
        intervals: { mode: 'hang', workSec: 10, restSec: 60, reps: 1, sets: 3, setRestSec: 60, perSide: false },
      };
    }
    if (id === 'board-hang') {
      const meta = fingerHoldMeta(id, boardName, grade, bw) || {};
      return {
        ...meta,
        bothSides: false,
        dose: drills['board-hang'][2],
        intervals: { mode: 'hang', workSec: 5, restSec: 90, reps: 1, sets: 3, setRestSec: 90, perSide: false },
      };
    }
    const doseSpec = drills[id]?.[2];
    const isRepeater = id === 'bm-repeaters';
    const isRfd = id === 'bm-rfd-pull';
    const work = isRepeater ? 60 : isRfd ? 3 : (doseSpec?.work ? doseSpec.effort : (id === 'bm-one-arm-hang' ? 7 : id === 'bm-mono-hang' ? 8 : id === 'bm-density-hang' ? 25 : 10));
    const rest = isRfd ? 120 : (doseSpec?.rest ?? (isRepeater ? 180 : 150));
    const setsCount = isRepeater
      ? Math.max(3, Math.min(4, Math.floor(sec / 180) || 3))
      : isRfd
        ? Math.max(3, Math.min(4, Math.floor(sec / 159) || 3))
        : Math.max(3, Math.min(5, doseSpec?.count ? doseSpec.count(Math.max(360, sec)) : 3));
    return buildHangExerciseExtra(
      { id, sets: setsCount, work, rest, repeater: isRepeater, ...(isRfd ? { rfd: true, reps: 3, repRest: 15 } : {}), bothSides: item.bothSides, seconds: sec },
      boardName,
      grade,
      bw,
    );
  }

  const drillEntry = getDrill(id);
  if (drillEntry) {
    const doseSpec = drillEntry[2];
    if (typeof doseSpec === 'function') {
      const effectiveSec = Math.max(120, sec);
      const setsCount = doseSpec.count(effectiveSec);
      return {
        bothSides: item.bothSides,
        dose: doseSpec(effectiveSec),
        intervals: {
          mode: 'standard',
          workSec: doseSpec.effort,
          restSec: doseSpec.rest,
          reps: 1,
          sets: setsCount,
          setRestSec: doseSpec.rest,
          perSide: item.bothSides,
        },
      };
    }
    const restMatch = String(doseSpec).match(/rest\s+(\d+)\s*s/i);
    const restSec = restMatch ? Number(restMatch[1]) : 15;
    return {
      bothSides: item.bothSides,
      dose: doseSpec,
      intervals: {
        mode: 'standard',
        workSec: Math.max(15, sec - restSec),
        restSec,
        reps: 1,
        sets: 1,
        setRestSec: restSec,
        perSide: item.bothSides,
      },
    };
  }

  // Progression exercises
  const tgt = targets[id];
  const unit = tgt?.[0] ?? 'controlled reps';
  const targetVal = tgt?.[3] ?? tgt?.[4] ?? 8;
  const restSec = id === 'hardstyle-plank' ? 45 : 60;
  const workSec = id === 'hardstyle-plank' ? 25 : 35;
  const setsCount = Math.max(2, Math.min(4, Math.floor(Math.max(180, sec) / (workSec + restSec))));
  const margin = unit.startsWith('s ') ? 'stop with at least 6 seconds to spare' : 'leave at least 3 clean reps in reserve';
  return {
    bothSides: item.bothSides,
    dose: `${setsCount} × up to ${targetVal} ${unit}; ${margin}. Rest ${restSec} s between sets.`,
    intervals: {
      mode: 'standard',
      workSec,
      restSec,
      reps: 1,
      sets: setsCount,
      setRestSec: restSec,
      perSide: item.bothSides,
    },
  };
}
