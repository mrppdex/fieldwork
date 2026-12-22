import { getDemoMotion } from './demos.mjs';
import { MOTIONS_3D } from './motions3d.mjs';
import { MOCAP_MOTIONS_3D } from './mocap-exercises.mjs';
import { computeExerciseMuscleIntensities } from './anatomy.mjs';
import { CANONICAL_MUSCLES } from './exercise-metadata.mjs';
import * as THREE from './vendor/three/three.module.min.js';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { clone as cloneSkinned } from './vendor/three/SkeletonUtils.js';

const ink = [0.13, 0.26, 0.21], pine = [0.23, 0.40, 0.32], sage = [0.38, 0.53, 0.45];
const orange = [0.75, 0.32, 0.15], wood = [0.77, 0.60, 0.43], rail = [0.49, 0.42, 0.34];
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const scale = (a, k) => a.map(v => v * k);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const unit = v => scale(v, 1 / (Math.hypot(...v) || 1));
const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const prone = new Set(['prone-w-pull', 'prone-t-raise', 'scorpions', 'prone-y-raise']);
const stacked = new Set(['side-plank', 'side-lying-hip-abduction', 'open-book']);
const oblique = new Set(['bear-weight-shift', 'pike-shoulder-tap', 'shadow-boxing']);
const boardHangs = new Set([
  'board-hang', 'bm-ramp-hang', 'bm-max-hang', 'bm-rfd-pull', 'bm-density-hang', 'bm-repeaters',
  'bm-min-edge', 'bm-pocket', 'bm-3f-drag', 'bm-sloper-hang', 'bm-front2-pocket',
  'bm-shallow-pocket', 'bm-offset-hang', 'bm-one-arm-hang', 'bm-mono-hang',
  'bm-back2-pocket', 'bm-center-edge',
]);
const pullups = new Set([
  'strict-pull-up', 'scapular-pull-up', 'recruitment-pull', 'lock-off-pull-up',
  'frenchies', 'hanging-knee-to-bar', 'archer-pull-up', 'explosive-pull-up',
  'chin-up', 'alternating-one-arm-hang',
  ...boardHangs,
]);
const pinchDrills = new Set(['pinch-lift', 'pinch-hold', 'plate-pinch']);
const wallDrills = new Set(['wall-handstand', 'wall-handstand-shift', 'wall-hspu']);
const benchFlat = new Set(['db-bench-press', 'bench-dip', 'bench-hip-thrust', 'bench-dragon-flag']);
const benchIncline = new Set(['db-incline-press', 'db-chest-supported-row', 'bench-reverse-crunch']);
const benchDecline = new Set(['decline-bench-crunch']);
const supine = new Set([
  'single-leg-bridge', 'dead-bug', 'supine-hamstring-stretch', 'tuck-hollow-hold',
  'hamstring-walkout', 'v-up',
  'supine-side-stretch', 'bicycle-crunch', 'dumbbell-crunch', 'plate-sit-up', 'db-floor-press',
  'banded-glute-bridge',
]);

// Non-enumerable per-frame metadata (pelvis, chest, head, chestForward, prop, propRot)
// kept in a WeakMap so pose arrays stay clean 4-limb nested arrays for assert.deepEqual.
const frameExtras = new WeakMap();

function eulerXYZBasis([rx = 0, ry = 0, rz = 0]) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  return [
    [cy * cz, cz * sx * sy + cx * sz, -cx * cz * sy + sx * sz],
    [-cy * sz, cx * cz - sx * sy * sz, cx * sy * sz + cz * sx],
    [sy, -cy * sx, cx * cy],
  ];
}

function liftPose(id, view, pose) {
  const joints = pose.slice(0, 4).map((limb, i) => limb.map(([x, y], j) => {
    const arm = i % 2 === 0, near = i < 2;
    if (prone.has(id)) {
      const hover = id === 'prone-t-raise' && arm && j ? (j === 1 ? 79 - y : 81 - y) : 0;
      const lengthwise = id === 'prone-t-raise' && arm && j ? (j === 1 ? 79 : 81) : y;
      return [x - 160, (arm ? [12, 8, 8] : [9, 6, 5, 4])[j] + hover, lengthwise - 101];
    }
    let z;
    if (stacked.has(id)) {
      z = id === 'open-book' && i === 0 ? [clamp((x - 112) * 2, -14, 14), (x - 109) * 1.1, (x - 102) * 1.1][j]
        : (arm ? (id === 'open-book' ? [14, 28, 46] : [0, 12, 19])[j] : [0, 5, 8, 9][j]);
    } else if (view === 'side') {
      z = (near ? 1 : -1) * (arm ? [15, 16, 15] : [10, 11, 12, 12])[j];
      if (oblique.has(id)) z *= -1;
      if (id === 'pike-shoulder-tap' && arm && j === 2 && y < 130) z *= -.8;
      if (id === 'bear-weight-shift' || id === 'pike-shoulder-tap') {
        if (!near && ((arm && j === 2) || (!arm && j > 0))) y += 8;
      }
    } else if (id === 'wall-handstand-shift') {
      z = (arm ? [1, 4, 6] : [0, -7, -16, -23])[j];
    } else if (pullups.has(id)) {
      z = (arm ? [0, 3, 9] : [0, 5, 2, 12])[j];
    } else {
      z = (arm ? [0, 2, 7] : [0, 6, 0, 11])[j];
    }
    return [x - 160, 174 - y, z];
  }));
  if (pinchDrills.has(id) && pose[4]) {
    const [x, y] = pose[4];
    joints.push([[x - 160, 174 - y, Math.abs(x - 160) < 15 ? 17 : 5]]);
  }
  return joints;
}

function liftHands(fingers, { x, y, tilt, closed }) {
  return [1, -1].map(direction => {
    const wrist = [(x - 26) * direction, 60 - y, 0];
    const angle = tilt * direction * Math.PI / 180;
    const place = (u, v, z) => add(wrist, [u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle), z]);
    return [[[-36 * direction, 3, -6], wrist],
      [wrist, place(0, 14, 0)],
      ...fingers.map((finger, i) => finger.map(([u, v], j) => closed && j
        ? place((i - 2) * 4 * direction, j === 1 ? 23 : 14, j === 1 ? 8 : 12)
        : place(u * direction, 13 - v, i === 0 ? 4 : 1)))];
  });
}

function ease(t) {
  let low = 0, high = 1, u = t;
  for (let i = 0; i < 12; i++) {
    const x = u * (u * (0.52 * u - 0.78) + 1.26);
    if (Math.abs(x - t) < .00001) break;
    if (x < t) low = u;
    else high = u;
    u = (low + high) / 2;
  }
  return u * u * (3 - 2 * u);
}

function unpackBlenderFrame(frame) {
  const j = frame.j;
  const pose = [
    [j[0], j[1], j[2]],
    [j[6], j[7], j[8], j[9]],
    [j[3], j[4], j[5]],
    [j[10], j[11], j[12], j[13]],
  ];
  frameExtras.set(pose, {
    pelvis: j[14],
    chest: j[15],
    head: j[16],
    chestForward: frame.cf,
    prop: frame.prop,
    propRot: frame.propRot,
  });
  return pose;
}

function interpolateExtras(a, b, w) {
  const ea = frameExtras.get(a), eb = frameExtras.get(b);
  if (!ea || !eb) return null;
  return {
    pelvis: ea.pelvis && eb.pelvis ? mix(ea.pelvis, eb.pelvis, w) : ea.pelvis,
    chest: ea.chest && eb.chest ? mix(ea.chest, eb.chest, w) : ea.chest,
    head: ea.head && eb.head ? mix(ea.head, eb.head, w) : ea.head,
    chestForward: ea.chestForward && eb.chestForward ? unit(mix(ea.chestForward, eb.chestForward, w)) : ea.chestForward,
    prop: ea.prop && eb.prop ? mix(ea.prop, eb.prop, w) : ea.prop,
    propRot: ea.propRot && eb.propRot ? mix(ea.propRot, eb.propRot, w) : ea.propRot,
  };
}

function getNativeMotion3D(id) {
  if (typeof id !== 'string') return undefined;
  if (Object.hasOwn(MOCAP_MOTIONS_3D, id)) return MOCAP_MOTIONS_3D[id];
  if (Object.hasOwn(MOTIONS_3D, id)) return MOTIONS_3D[id];
  return undefined;
}

export function buildMotion3DFromData(id, native) {
  if (!native || !Array.isArray(native.frames) || native.frames.length === 0) return undefined;
  const { label = String(id ?? 'custom-preview'), seconds = 2.8, once = false, view = 'side', surface = false, still = 0, frames, alternate, gripDetail } = native;
  const fingers = Boolean(native.fingers);
  const poses = fingers ? frames : frames.map(unpackBlenderFrame);
  const other = alternate ? (fingers ? alternate : alternate.map(unpackBlenderFrame)) : undefined;
  const times = Array.isArray(native.times) && native.times.length === poses.length
    ? native.times
    : poses.map((_, i) => (poses.length > 1 ? i / (poses.length - 1) : 0));
  const points = [...poses, ...(other ?? [])].flat(fingers ? 3 : 2);
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const isHighRig = pullups.has(id) || wallDrills.has(id) || id === 'bar-dip';
  const target = [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    isHighRig ? 84 : (Math.max(...ys) + (fingers ? 0 : 15)) / 2,
    0,
  ];
  const facing = fingers ? 1 : faceSign(id, view, poses[0]);
  const out = {
    label,
    seconds,
    once,
    fingers,
    target,
    surface,
    facing,
    alternate: Boolean(other),
    still: poses[still] ?? poses[0],
    at(time) {
      const cycle = once ? Math.min(seconds, time) : time % (seconds * (other ? 2 : 1));
      const track = other && cycle >= seconds ? other : poses;
      const t = (track === other ? cycle - seconds : cycle) / seconds;
      const next = times.findIndex(key => key > t);
      if (next <= 0) return next === 0 ? track[0] : track.at(-1);
      const span = times[next] - times[next - 1];
      const weight = span > 0 ? clamp((t - times[next - 1]) / span, 0, 1) : 0;
      if (weight <= 1e-6) return track[next - 1];
      if (weight >= 1 - 1e-6) return track[next];
      const a = track[next - 1], b = track[next];
      const blend = (p, q) => typeof p[0] === 'number' ? mix(p, q, weight) : p.map((v, i) => blend(v, q[i]));
      const interpolated = blend(a, b);
      const ex = interpolateExtras(a, b, weight);
      if (ex) frameExtras.set(interpolated, ex);
      return interpolated;
    },
  };
  out.extraAt = (time) => frameExtras.get(out.at(time)) ?? null;
  if (gripDetail) out.gripDetail = gripDetail;
  return out;
}

export function demoMotion3D(id) {
  const native = getNativeMotion3D(id);
  if (native) return buildMotion3DFromData(id, native);

  const source = getDemoMotion(id);
  if (!source) return;
  const { frames, alternate, view, fingers, still, seconds, once, label, surface } = source;
  const lift = p => fingers ? liftHands(fingers, p) : liftPose(id, view, p);
  const poses = frames.map(lift), other = alternate?.map(lift);
  const times = source.times ?? poses.map((_, i) => i / (poses.length - 1));
  const points = [...poses, ...(other ?? [])].flat(fingers ? 3 : 2);
  const target = [(Math.min(...points.map(p => p[0])) + Math.max(...points.map(p => p[0]))) / 2,
    pullups.has(id) || wallDrills.has(id) ? 84 : (Math.max(...points.map(p => p[1])) + (fingers ? 0 : 15)) / 2, 0];
  const facing = fingers ? 1 : faceSign(id, view, poses[0]);
  return { label, seconds, once, fingers, target, surface, facing, alternate: Boolean(other), still: poses[still], extraAt: () => null, at(time) {
    const cycle = once ? Math.min(seconds, time) : time % (seconds * (other ? 2 : 1));
    const track = other && cycle >= seconds ? other : poses;
    const t = (track === other ? cycle - seconds : cycle) / seconds;
    const next = times.findIndex(key => key > t);
    if (next < 0) return track.at(-1);
    const weight = ease((t - times[next - 1]) / (times[next] - times[next - 1]));
    const a = track[next - 1], b = track[next];
    const blend = (p, q) => typeof p[0] === 'number' ? mix(p, q, weight) : p.map((v, i) => blend(v, q[i]));
    return blend(a, b);
  } };
}

function bodyFrame([arm, leg, otherArm, otherLeg], extra) {
  const shoulders = extra?.chest ?? mix(arm[0], otherArm[0], .5);
  const hips = extra?.pelvis ?? mix(leg[0], otherLeg[0], .5);
  const up = unit(sub(shoulders, hips));
  const across = sub(arm[0], otherArm[0]);
  if (extra?.chestForward) {
    const fwd = sub(extra.chestForward, scale(up, dot(extra.chestForward, up)));
    if (Math.hypot(...fwd) > 1e-4) {
      const front = unit(fwd);
      const wide = unit(cross(up, front));
      return { shoulders, hips, across, body: [wide, up, front], hasExplicitFront: true };
    }
  }
  const wide = unit(sub(across, scale(up, dot(across, up))));
  return { shoulders, hips, across, body: [wide, up, cross(wide, up)], hasExplicitFront: false };
}

function faceSign(id, view, pose) {
  const hint = prone.has(id) ? [0, -1, 0] : supine.has(id) ? [0, 1, 0] : id === 'wall-handstand-shift' || boardHangs.has(id) ? [0, 0, -1]
    : view !== 'side' || stacked.has(id) ? [0, 0, 1]
    : wallDrills.has(id) ? [1, 0, 0] : [1, -1, 0];
  return dot(bodyFrame(pose, frameExtras.get(pose)).body[2], hint) < 0 ? -1 : 1;
}

export const BOARD_HOLD_SPECS = {
  'board-hang':        [[-26, 142, 13, 9, 2.2, 2.2, orange], [26, 142, 13, 9, 2.2, 2.2, orange]],
  'bm-ramp-hang':      [[-28, 149, 13, 9, 2.2, 2.2, orange], [28, 149, 13, 9, 2.2, 2.2, orange]],
  'bm-max-hang':       [[-26, 142, 13, 9, 2.2, 2.2, orange], [26, 142, 13, 9, 2.2, 2.2, orange]],
  'bm-rfd-pull':       [[-26, 142, 13, 9, 2.2, 2.2, orange], [26, 142, 13, 9, 2.2, 2.2, orange]],
  'bm-density-hang':   [[-28, 149, 13, 9, 2.2, 2.2, orange], [28, 149, 13, 9, 2.2, 2.2, orange]],
  'bm-repeaters':      [[-26, 142, 13, 9, 2.2, 2.2, orange], [26, 142, 13, 9, 2.2, 2.2, orange]],
  'bm-min-edge':       [[-24, 136, 13, 9, 2.0, 2.2, orange], [24, 136, 13, 9, 2.0, 2.2, orange]],
  'bm-pocket':         [[-16, 142, 13, 5.5, 2.2, 2.2, orange], [16, 142, 13, 5.5, 2.2, 2.2, orange]],
  'bm-3f-drag':        [[-14, 142, 13, 7.0, 2.2, 2.2, orange], [14, 142, 13, 7.0, 2.2, 2.2, orange]],
  'bm-sloper-hang':    [[-28, 154, 10, 12, 2.2, 5.8, orange], [28, 154, 10, 12, 2.2, 5.8, orange]],
  'bm-front2-pocket':  [[-18, 149, 13, 5.5, 2.2, 2.2, orange], [18, 149, 13, 5.5, 2.2, 2.2, orange]],
  'bm-shallow-pocket': [[-16, 136, 13, 5.5, 2.0, 2.2, orange], [16, 136, 13, 5.5, 2.0, 2.2, orange]],
  'bm-offset-hang':    [[-28, 136, 13, 10, 2.2, 2.2, orange], [28, 145, 13, 10, 2.2, 2.2, sage]],
  'bm-one-arm-hang':   [[0, 142, 13, 11, 2.2, 2.2, orange]],
  'bm-mono-hang':      [[-16, 142, 13, 3.5, 2.5, 2.2, orange], [16, 142, 13, 3.5, 2.5, 2.2, orange]],
  'bm-back2-pocket':   [[-14, 142, 13, 6.0, 2.2, 2.2, orange], [14, 142, 13, 6.0, 2.2, 2.2, orange]],
  'bm-center-edge':    [[0, 142, 13, 11, 2.2, 2.2, orange]],
};

export function getBenchPadSpecs(id) {
  if (benchFlat.has(id)) {
    return [
      { pos: [-14, 34, 0], radii: [48, 3.5, 14], rotZ: 0 },
    ];
  }
  if (benchIncline.has(id)) {
    return [
      { pos: [16, 32, 0], radii: [18, 3.5, 14], rotZ: 0 },
      { pos: [-28, 50, 0], radii: [32, 3.5, 14], rotZ: -Math.PI * 35 / 180 },
    ];
  }
  if (benchDecline.has(id)) {
    return [
      { pos: [-12, 34, 0], radii: [48, 3.5, 14], rotZ: Math.PI * 18 / 180 },
    ];
  }
  return [];
}

export function getWallSpecs(id, alt = false) {
  if (id === 'wall-handstand' || id === 'wall-hspu') {
    return [{ pos: [52, 79, 0], radii: [3, 79, 43], rotZ: 0 }];
  }
  if (id === 'wall-handstand-shift') {
    return [{ pos: [0, 81, -29], radii: [70, 81, 3], rotZ: 0 }];
  }
  if (id === 'wall-lat-stretch') {
    return [{ pos: [alt ? 46 : -46, 79, 0], radii: [3, 79, 43], rotZ: 0 }];
  }
  if (id === 'wall-slides') {
    return [{ pos: [-25.5, 79, 0], radii: [3, 79, 43], rotZ: 0 }];
  }
  if (id === 'tibialis-raise' || id === 'bent-knee-soleus-hold') {
    return [{ pos: [-62, 79, 0], radii: [3, 79, 43], rotZ: 0 }];
  }
  return [];
}

const PLYO_BOX_SPECS = {
  'box-squat':                 { pos: [-24, 16, 0], radii: [20, 16, 24], topY: 32 },
  'box-step-up':               { pos: [28, 20, 0],  radii: [16, 20, 24], topY: 40 },
  'box-bulgarian-split-squat': { pos: [-48, 16, 0], radii: [20, 16, 24], topY: 32 },
  'box-incline-push-up':       { pos: [40, 24, 0],  radii: [16, 24, 20], topY: 48 },
  'box-decline-push-up':       { pos: [-66, 16, 0], radii: [20, 16, 24], topY: 32 },
  'box-dip':                   { pos: [0, 20, 0],   radii: [16, 20, 24], topY: 40 },
  'box-jump':                  { pos: [28, 24, 0],  radii: [16, 24, 20], topY: 48 },
  'box-depth-drop':            { pos: [-28, 20, 0], radii: [16, 20, 24], topY: 40 },
  'box-lateral-step-over':     { pos: [0, 16, 0],   radii: [20, 16, 24], topY: 32 },
};

export function getBoxSpecs(id, pose = null, alt = false) {
  if (typeof id === 'string' && Object.hasOwn(PLYO_BOX_SPECS, id)) {
    const { pos, radii, topY } = PLYO_BOX_SPECS[id];
    return [{
      pos,
      radii,
      rotZ: 0,
      topY,
      parts: [{ pos, radii, mat: 'wood' }],
    }];
  }
  if (id === 'bulgarian-split-squat') {
    return [{
      pos: [-44, 14.5, 0], radii: [16, 14.5, 18], rotZ: 0, topY: 29,
      parts: [
        { pos: [-44, 14, 0], radii: [16, 14, 18], mat: 'wood' },
        { pos: [-44, 28, 0], radii: [16, 1.0, 18], mat: 'rail' },
      ],
    }];
  }
  if (id === 'copenhagen-plank') {
    const bx = (pose ? pose[1][2][0] > 0 : alt) ? 66 : -66;
    return [{
      pos: [bx, 14.5, 0], radii: [16, 14.5, 18], rotZ: 0, topY: 29,
      parts: [
        { pos: [bx, 14, 0], radii: [16, 14, 18], mat: 'wood' },
        { pos: [bx, 28, 0], radii: [16, 1.0, 18], mat: 'rail' },
      ],
    }];
  }
  if (id === 'high-step-up') {
    return [{
      pos: [28, 18, 0], radii: [16, 18, 18], rotZ: 0, topY: 36,
      parts: [
        { pos: [28, 17.5, 0], radii: [16, 17.5, 18], mat: 'wood' },
        { pos: [28, 35, 0], radii: [16, 1.0, 18], mat: 'rail' },
      ],
    }];
  }
  if (id === 'scapular-pull-up') {
    return [{
      pos: [0, 9.5, 8], radii: [34, 9.5, 22], rotZ: 0, topY: 19,
      parts: [{ pos: [0, 9.5, 8], radii: [34, 9.5, 22], mat: 'wood' }],
    }];
  }
  return [];
}

export function getPulleySpecs(id) {
  if (id === 'pulley-lat-pulldown') {
    return {
      uprights: [-57, 57].map((x) => ({ pos: [x, 82.5, 10], radii: [2.7, 82.5, 2.7], mat: 'rail' })),
      bases: [-57, 57].map((x) => ({ pos: [x, 2, 10], radii: [4, 2, 17], mat: 'rail' })),
      crossbar: { a: [-57, 165, 10], b: [57, 165, 10], r: 2.5, mat: 'rail' },
      wheel: { pos: [0, 165, 10], radii: [4, 4, 2.5], r: 4, depth: 2.5, mat: 'orange' },
      anchor: [0, 165, 10],
    };
  }
  if (id === 'pulley-cable-row') {
    return {
      uprights: [{ pos: [82, 40, 0], radii: [3, 40, 4], mat: 'rail' }],
      bases: [],
      crossbar: null,
      wheel: { pos: [80, 44, 0], radii: [4, 4, 2], r: 4, depth: 2, mat: 'orange' },
      footplate: { pos: [54, 14, 0], radii: [2, 14, 14], rotZ: 0, mat: 'wood' },
      anchor: [80, 44, 0],
    };
  }
  return null;
}

function drawBoardHolds(box, ball, id, gripDetail, alt = false) {
  // Board slab & recessed lower edge rail (z in [4.5, 13.5], behind front face z=14.2)
  box([0, 144, 9], [49, 11, 5.2], wood);
  box([0, 137, 9], [40, 2, 4.5], rail);

  const rawHighlights = typeof id === 'string' && Object.hasOwn(BOARD_HOLD_SPECS, id) ? BOARD_HOLD_SPECS[id] : BOARD_HOLD_SPECS['board-hang'];
  const highlights = alt && id === 'bm-offset-hang'
    ? rawHighlights.map(([hx, hy, hz, rx, ry, rz, col]) => [-hx, hy, hz, rx, ry, rz, col])
    : rawHighlights;
  for (const [hx, hy, hz, rx, ry, rz, col] of highlights) {
    box([hx, hy, hz], [rx, ry, rz], col);
  }

  // Compact 3D finger-curl / wrist-angle indicator from gripDetail
  if (gripDetail?.fingerCurl) {
    const [anchorX, anchorY] = [highlights[0][0], highlights[0][1]];
    const wristRad = (gripDetail.wristAngle ?? 0) * Math.PI / 180;
    gripDetail.fingerCurl.forEach((curl, idx) => {
      const fx = anchorX + (idx - 1.5) * 2.4;
      const fy = anchorY - 3.6 - curl * 2.2;
      const fz = Math.max(15.1, 14.8 + Math.sin(wristRad) * 0.9);
      ball([fx, fy, fz], [0.9, 1.4 - curl * 0.4, 0.9], curl > 0.65 ? orange : ink);
    });
  }
}

const rotatedMatDrills = new Set([
  'archer-push-up',
  'prone-w-pull',
  'prone-t-raise',
  'prone-y-raise',
  'scorpions',
]);

export function getMatSpec(id, motion = null) {
  const hasMat = motion
    ? (motion.surface === true || motion.surface === 'floor' || motion.surface === 'mat' || id === 'copenhagen-plank' || id === 'pulley-lat-pulldown')
    : (rotatedMatDrills.has(id) || id === 'pulley-lat-pulldown');
  if (!hasMat) return null;
  if (rotatedMatDrills.has(id)) {
    let centerZ = 0;
    if (motion && typeof motion.at === 'function' && !motion.fingers) {
      let minZ = Infinity;
      let maxZ = -Infinity;
      const total = (motion.seconds || 1) * (motion.alternate ? 2 : 1);
      for (let i = 0; i <= 12; i++) {
        const p = motion.at((total * i) / 12);
        if (!Array.isArray(p)) continue;
        for (const pt of p.flat(1)) {
          if (Array.isArray(pt) && pt.length >= 3) {
            if (pt[2] < minZ) minZ = pt[2];
            if (pt[2] > maxZ) maxZ = pt[2];
          }
        }
      }
      if (Number.isFinite(minZ) && Number.isFinite(maxZ)) {
        const midZ = (minZ + maxZ) * 0.5;
        if (Math.abs(midZ) > 12 || minZ < -102 || maxZ > 102) {
          centerZ = Math.round(midZ);
        }
      }
    }
    return { pos: [0, -0.75, centerZ], radii: [44, 0.72, 106], rotated: true };
  }
  return { pos: [0, -0.75, 0], radii: [106, 0.72, 38], rotated: false };
}

function drawScene(draw, id, motion, pose, alt = false) {
  const ball = (p, radii, color, basis) => draw('sphere', p, radii, color, basis);
  const box = (p, radii, color, basis) => draw('box', p, radii, color, basis);
  const rod = (a, b, radius, color, mesh = 'sphere') => {
    const v = sub(b, a), length = Math.hypot(...v);
    if (!length) return;
    const y = unit(v), x = unit(cross(y, Math.abs(y[2]) > .9 ? axes[0] : axes[2]));
    draw(mesh, mix(a, b, .5), [radius, length / 2 + (mesh === 'sphere' ? radius * .68 : 0), radius], color, [x, y, cross(x, y)]);
  };

  if (!motion.fingers) ball([motion.target[0], -5.5, 0], [127, 5, 70], [0.84, 0.73, 0.59]);
  const matSpec = getMatSpec(id, motion);
  if (matSpec) box([matSpec.pos[0], -0.8, matSpec.pos[2]], [matSpec.radii[0], 0.75, matSpec.radii[2]], [0.82, 0.70, 0.56]);

  if (motion.fingers) {
    // wrist-extensor-curl is unilateral (bothSides: true): demonstrate a single centered hand & dumbbell!
    const handsToDraw = id === 'wrist-extensor-curl' && pose.length > 1
      ? [pose[1].map((seg) => seg.map(([x, y, z]) => [x - pose[1][0][1][0], y, z]))]
      : pose;
    for (const [forearm, palm, ...fingers] of handsToDraw) {
      rod(...forearm, 9, pine);
      const [wrist, tip] = palm;
      const y = unit(sub(tip, wrist)), x = cross(y, axes[2]);
      ball(mix(wrist, tip, .7), [11, 15, 5.2], ink, [x, y, axes[2]]);
      for (const finger of fingers) finger.slice(1).forEach((pt, i) => rod(finger[i], pt, 2.7, ink));
      ball(wrist, [3.4, 3.4, 3.4], orange);
      if (id === 'wrist-extensor-curl' && fingers[2]?.length >= 3) {
        const c = scale(add(tip, add(fingers[2][1], fingers[2][2])), 1 / 3);
        rod(add(c, [0, 0, -17]), add(c, [0, 0, 17]), 2.6, rail, 'box');
        box(add(c, [0, 0, -16]), [5.2, 5.2, 3.0], ink);
        box(add(c, [0, 0, 16]), [5.2, 5.2, 3.0], ink);
      }
    }
    return;
  }

  const extra = frameExtras.get(pose);
  const [arm, leg, otherArm, otherLeg] = pose;
  const { shoulders, hips, across, body, hasExplicitFront } = bodyFrame(pose, extra);
  const [, up, front] = body;
  const head = extra?.head ?? add(shoulders, scale(up, 16));
  const face = hasExplicitFront ? front : scale(front, motion.facing);

  for (const [i, limb] of pose.slice(0, 4).entries()) {
    const isArm = i % 2 === 0, color = i < 2 ? ink : sage;
    const [a, b, c, d] = limb;
    rod(a, b, isArm ? 5.5 : 7.5, color);
    rod(b, c, isArm ? 4.7 : 5.6, color);
    ball(b, isArm ? [4.5, 4.5, 4.5] : [5.4, 5.4, 5.4], color);
    if (isArm) {
      rod(shoulders, a, 4.8, pine);
      ball(a, [5.2, 5.2, 5.2], color);
      ball(c, [4.4, 4.2, 4.4], color);
    } else rod(c, d, 4.6, color);
  }

  const width = clamp(Math.hypot(...across) / 2 + 3, 12, 20);
  ball(mix(hips, shoulders, .53), [width, Math.hypot(...sub(shoulders, hips)) * .57, 9.5], pine, body);
  ball(hips, [width * .76, 10, 9], pine, body);
  rod(shoulders, head, 5.3, pine);
  ball(head, [8.6, 11, 9.1], ink, body);
  ball(add(head, add(scale(face, 8.7), scale(up, -1.5))), [2.7, 3, 2.7], ink, body);
  ball(add(arm[0], scale(face, 4)), [3.1, 3.1, 3.1], orange);
  ball(add(leg[0], scale(face, 4)), [3.1, 3.1, 3.1], orange);

  if (pullups.has(id)) {
    const board = boardHangs.has(id), y = board ? 139 : 145;
    for (const x of [-57, 57]) {
      box([x, y / 2, 9], [2.7, y / 2, 2.7], rail);
      box([x, 2, 9], [4, 2, 17], rail);
    }
    rod([-57, y, 9], [57, y, 9], 2.8, ink, 'box');
    if (board) drawBoardHolds(box, ball, id, motion.gripDetail, alt);
    if (id === 'scapular-pull-up') {
      for (const bx of getBoxSpecs(id)) {
        for (const pt of bx.parts) box(pt.pos, pt.radii, pt.mat === 'rail' ? rail : wood);
      }
    }
  } else if (id === 'bar-dip') {
    for (const x of [-22, 22]) {
      box([x, 50, -26], [2.5, 50, 2.5], rail);
      box([x, 2, 0], [3.5, 2, 28], rail);
      rod([x, 100, -28], [x, 100, 28], 2.5, ink, 'box');
    }
    box([0, 2, -26], [22, 2, 2.5], rail);
  } else if (id === 'bulgarian-split-squat' || id === 'copenhagen-plank' || id === 'high-step-up' || Object.hasOwn(PLYO_BOX_SPECS, id)) {
    for (const bx of getBoxSpecs(id, pose, alt)) {
      for (const pt of bx.parts) box(pt.pos, pt.radii, pt.mat === 'rail' ? rail : wood);
    }
  } else if (getWallSpecs(id, alt).length > 0) {
    for (const w of getWallSpecs(id, alt)) {
      box(w.pos, w.radii, wood);
    }
  } else if (benchFlat.has(id)) {
    box([-14, 34, 0], [48, 3.5, 14], ink);
    box([-52, 16, 0], [3, 16, 12], rail);
    box([24, 16, 0], [3, 16, 12], rail);
  } else if (benchIncline.has(id)) {
    box([16, 32, 0], [18, 3.5, 14], ink);
    box([-28, 50, 0], [32, 3.5, 14], ink, eulerXYZBasis([0, 0, -Math.PI * 35 / 180]));
    box([-44, 29, 0], [3, 29, 12], rail);
    box([24, 15, 0], [3, 15, 12], rail);
  } else if (benchDecline.has(id)) {
    box([-12, 34, 0], [48, 3.5, 14], ink, eulerXYZBasis([0, 0, Math.PI * 18 / 180]));
    box([-48, 10, 0], [3, 10, 12], rail);
    box([22, 21.5, 0], [3, 21.5, 12], rail);
  } else if (id === 'calf-roll') {
    rod([34, 5.5, -14], [34, 5.5, 14], 5.2, orange);
  } else if (id === 'plate-sit-up' && extra?.prop) {
    const basis = extra?.propRot ? eulerXYZBasis(extra.propRot) : undefined;
    ball(extra.prop, [11, 2.4, 11], ink, basis);
    ball(extra.prop, [3.2, 2.7, 3.2], orange, basis);
  } else if (id === 'dumbbell-crunch' && extra?.prop) {
    const basis = extra?.propRot ? eulerXYZBasis(extra.propRot) : undefined;
    box(extra.prop, [2.2, 2.2, 12], rail, basis);
    box(add(extra.prop, [0, 0, -10]), [4.8, 4.8, 3.2], ink, basis);
    box(add(extra.prop, [0, 0, 10]), [4.8, 4.8, 3.2], ink, basis);
  } else if (id === 'band-row') {
    const anchor = l => add(mix(l[2], l[3], .55), [1, 0, 0]);
    const band = [arm[2], anchor(leg), anchor(otherLeg), otherArm[2]];
    band.slice(1).forEach((p, i) => rod(band[i], p, 1.25, orange, 'box'));
  } else if (id === 'banded-glute-bridge' || id === 'banded-monster-walk') {
    const cR = mix(leg[0], leg[1], 0.74);
    const cL = mix(otherLeg[0], otherLeg[1], 0.74);
    const thDir = unit(add(sub(leg[1], leg[0]), sub(otherLeg[1], otherLeg[0])));
    const lat = unit(sub(cL, cR));
    const fb = unit(cross(thDir, lat));
    const rF = 5.8, rL = 5.6;
    const rAnt = add(cR, scale(fb, rF)), lAnt = add(cL, scale(fb, rF));
    const rPost = add(cR, scale(fb, -rF)), lPost = add(cL, scale(fb, -rF));
    const rOut = add(cR, scale(lat, -rL)), lOut = add(cL, scale(lat, rL));
    rod(rAnt, lAnt, 1.35, orange, 'box');
    rod(rPost, lPost, 1.35, orange, 'box');
    rod(rAnt, rOut, 1.35, orange, 'box');
    rod(rOut, rPost, 1.35, orange, 'box');
    rod(lAnt, lOut, 1.35, orange, 'box');
    rod(lOut, lPost, 1.35, orange, 'box');
  } else if (id === 'pallof-press') {
    const gm = mix(arm[2], otherArm[2], 0.5);
    box([18, 65, -48], [2.5, 65, 2.5], rail);
    box([18, 2, -48], [6, 2, 6], rail);
    rod([18, gm[1], -45.5], gm, 1.25, orange, 'box');
  } else if (id === 'band-external-rotation') {
    const postX = alt ? -46 : 46;
    const hookX = alt ? -43.5 : 43.5;
    const activeWr = alt ? otherArm[2] : arm[2];
    box([postX, 60, 18], [2.5, 60, 2.5], rail);
    box([postX, 2, 18], [6, 2, 6], rail);
    rod([hookX, activeWr[1], 18], activeWr, 1.25, orange, 'box');
  } else if (pinchDrills.has(id)) {
    const grip = extra?.prop ?? pose[4]?.[0];
    if (grip) {
      const basis = extra?.propRot ? eulerXYZBasis(extra.propRot) : undefined;
      box(add(grip, [0, -8.5, 0]), [6, 8.5, 3.4], orange, basis);
      box(add(grip, [0, -12, 3.45]), [3, .65, .3], wood, basis);
    }
  }

  // Additional equipment props (kettlebells, dumbbells, plates, pulleys)
  if (id === 'kb-swing' || id === 'kb-goblet-squat' || id === 'kb-rdl') {
    const gm = mix(arm[2], otherArm[2], 0.5);
    const outDir = id === 'kb-goblet-squat'
      ? unit([0.3, -1, 0])
      : id === 'kb-rdl'
        ? [0, -1, 0]
        : unit(sub(gm, shoulders));
    const bellCenter = add(gm, scale(outDir, 7.5));
    rod(arm[2], otherArm[2], 1.4, rail, 'box');
    ball(add(gm, scale(outDir, 2.6)), [2.8, 2.8, 2.8], orange);
    ball(bellCenter, [6.8, 6.8, 6.8], ink);
  } else if (id === 'kb-row') {
    const h = arm[2];
    const bellCenter = add(h, [0, -7.5, 0]);
    rod(add(h, [0, 0, -4]), add(h, [0, 0, 4]), 1.4, rail, 'box');
    ball(add(h, [0, -2.5, 0]), [2.8, 2.8, 2.8], orange);
    ball(bellCenter, [6.8, 6.8, 6.8], ink);
  } else if (id === 'db-split-squat' || id === 'db-row' || id === 'db-floor-press' || id === 'db-bench-press' || id === 'db-incline-press' || id === 'db-chest-supported-row') {
    for (const [elb, wr] of [[arm[1], arm[2]], [otherArm[1], otherArm[2]]]) {
      const fDir = unit(sub(wr, elb));
      const perp = Math.abs(fDir[2]) < 0.85 ? unit(cross(fDir, [0, 0, 1])) : [1, 0, 0];
      const u2 = unit(cross(perp, fDir));
      const basis = [perp, fDir, u2];
      rod(add(wr, scale(perp, -7.5)), add(wr, scale(perp, 7.5)), 1.6, rail, 'box');
      box(add(wr, scale(perp, -7.0)), [2.8, 4.5, 4.5], ink, basis);
      box(add(wr, scale(perp, 7.0)), [2.8, 4.5, 4.5], ink, basis);
    }
  } else if (id === 'plate-goblet-squat' || id === 'plate-halo') {
    const gm = mix(arm[2], otherArm[2], 0.5);
    const span = unit(sub(otherArm[2], arm[2]));
    const reach = unit(sub(gm, shoulders));
    const nDir = Math.hypot(...cross(span, reach)) > 1e-4 ? unit(cross(span, reach)) : [0, 1, 0];
    const zAx = unit(cross(span, nDir));
    const basis = [span, nDir, zAx];
    ball(gm, [10.5, 2.2, 10.5], ink, basis);
    ball(gm, [3.0, 2.6, 3.0], orange, basis);
  } else if (id === 'pulley-lat-pulldown' || id === 'pulley-cable-row') {
    const pSpec = getPulleySpecs(id);
    for (const u of pSpec.uprights) box(u.pos, u.radii, rail);
    for (const b of pSpec.bases) box(b.pos, b.radii, rail);
    if (pSpec.crossbar) rod(pSpec.crossbar.a, pSpec.crossbar.b, pSpec.crossbar.r, rail, 'box');
    ball(pSpec.wheel.pos, pSpec.wheel.radii, orange);
    if (pSpec.seat) box(pSpec.seat.pos, pSpec.seat.radii, ink);
    if (pSpec.post) box(pSpec.post.pos, pSpec.post.radii, rail);
    if (pSpec.footplate) box(pSpec.footplate.pos, pSpec.footplate.radii, wood);
    const gm = mix(arm[2], otherArm[2], 0.5);
    if (id === 'pulley-lat-pulldown') {
      rod(add(arm[2], [-8, 0, 0]), add(otherArm[2], [8, 0, 0]), 1.6, ink, 'box');
    } else {
      rod(arm[2], otherArm[2], 1.5, ink, 'box');
    }
    rod(gm, pSpec.anchor, 0.7, rail, 'box');
  }
}

const vertex = `
attribute vec3 aPosition, aNormal;
uniform vec3 uCenter, uScale, uTarget;
uniform mat3 uBasis;
uniform vec4 uCamera;
varying mediump vec3 vNormal;
void main() {
  vec3 v = uBasis * (aPosition * uScale) + uCenter - uTarget;
  vec3 p = vec3(uCamera.y * v.x - uCamera.x * v.z, v.y, uCamera.x * v.x + uCamera.y * v.z);
  vec2 q = mat2(uCamera.w, uCamera.z, -uCamera.z, uCamera.w) * p.yz;
  float w = 332.0 - q.y;
  gl_Position = vec4(1.62 * p.x, 2.7 * q.x, w - 40.0, w);
  vNormal = uBasis * (aNormal / uScale);
}`;
const fragment = `
precision mediump float;
uniform vec3 uColor;
varying mediump vec3 vNormal;
void main() {
  vec3 normal = normalize(vNormal);
  float diffuse = max(dot(normal, normalize(vec3(-0.55, 0.85, 0.60))), 0.0);
  gl_FragColor = vec4(uColor * (0.70 + 0.38 * diffuse) + 0.034, 1.0);
}`;

function meshes() {
  const sphere = [], box = [];
  const point = (lat, lon) => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 16; j++) {
      const p = (di, dj) => point((i + di) * Math.PI / 10 - Math.PI / 2, (j + dj) * Math.PI / 8);
      for (const v of [p(0, 0), p(1, 0), p(1, 1), p(0, 0), p(1, 1), p(0, 1)]) sphere.push(...v, ...v);
    }
  }
  for (let i = 0; i < 3; i++) {
    for (const sign of [-1, 1]) {
      const n = scale(axes[i], sign), u = axes[(i + 1) % 3], v = axes[(i + 2) % 3];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) box.push(...add(n, add(scale(u, a), scale(v, b))), ...n);
    }
  }
  return { sphere, box };
}

// ============================================================================
// Three.js SkinnedMesh Rigged Humanoid Renderer (Browser)
// ============================================================================

const RIG_SCALE = 1 / 80;
const cachedRigPromises = new Map();

export function resolveHumanRigAsset(sex = 'male') {
  return String(sex || '').toLowerCase() === 'female'
    ? 'assets/human_rig_female.glb'
    : 'assets/human_rig.glb';
}

function loadHumanRigTemplate(assetBase = '', sex = 'male') {
  const base = typeof assetBase === 'string' ? assetBase : '';
  const assetPath = resolveHumanRigAsset(sex);
  const url = `${base}${assetPath}`;
  let promise = cachedRigPromises.get(url);
  if (!promise) {
    const loader = new GLTFLoader();
    promise = loader.loadAsync(url).catch((err) => {
      cachedRigPromises.delete(url);
      if (assetPath !== 'assets/human_rig.glb') {
        return loadHumanRigTemplate(base, 'male');
      }
      throw err;
    });
    cachedRigPromises.set(url, promise);
  }
  return promise;
}

const cachedTexPromises = new Map();

function loadLinearTexture(url) {
  let promise = cachedTexPromises.get(url);
  if (!promise) {
    const loader = new THREE.TextureLoader();
    promise = loader.loadAsync(url).then((tex) => {
      tex.flipY = false;
      tex.channel = 0;
      tex.colorSpace = THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    }).catch(() => {
      cachedTexPromises.delete(url);
      return null;
    });
    cachedTexPromises.set(url, promise);
  }
  return promise;
}

function loadBakedRigTextures(assetBase = '', prefix = 'gnm_male') {
  const base = typeof assetBase === 'string' ? assetBase : '';
  return Promise.all([
    loadLinearTexture(`${base}assets/${prefix}_normal.png`),
    loadLinearTexture(`${base}assets/${prefix}_detail.png`),
  ]).then(([normalMap, detailMap]) => ({ normalMap, detailMap }));
}

function loadHandRigTemplate(assetBase = '') {
  const base = typeof assetBase === 'string' ? assetBase : '';
  const url = `${base}assets/hand_rig.glb`;
  let promise = cachedRigPromises.get(url);
  if (!promise) {
    const loader = new GLTFLoader();
    promise = loader.loadAsync(url).catch((err) => {
      cachedRigPromises.delete(url);
      throw err;
    });
    cachedRigPromises.set(url, promise);
  }
  return promise;
}

const HAND_FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

export function captureHandRigRest(root) {
  root.updateMatrixWorld(true);
  const sides = {};
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  for (const side of ['Left', 'Right']) {
    const rigObj = root.getObjectByName(`${side}HandRig`);
    if (!rigObj) continue;
    const bones = {};
    rigObj.traverse((obj) => {
      if (obj.isBone) bones[obj.name] = obj;
    });
    const childMap = {
      [`${side}ForeArm`]: `${side}Hand`,
      [`${side}Hand`]: `${side}Middle1`,
    };
    for (const fn of HAND_FINGER_NAMES) {
      for (const seg of [1, 2, 3]) {
        childMap[`${side}${fn}${seg}`] = `${side}${fn}${seg + 1}`;
      }
    }
    const rest = {};
    for (const [bname, cname] of Object.entries(childMap)) {
      const b = bones[bname];
      const c = bones[cname];
      if (!b || !c) continue;
      b.getWorldPosition(p0);
      c.getWorldPosition(p1);
      const len = p1.distanceTo(p0);
      const dir = len > 1e-6 ? p1.clone().sub(p0).divideScalar(len) : new THREE.Vector3(0, 1, 0);
      const worldQ = new THREE.Quaternion();
      b.getWorldQuaternion(worldQ);
      rest[bname] = {
        dir,
        len,
        worldQ,
        localQ: b.quaternion.clone(),
        front: new THREE.Vector3(0, 0, 1), // rest palm faces +Z
      };
    }
    // Capture rest knuckle across vector (Index1 - Pinky1) and palm normal (+Z)
    const i1 = new THREE.Vector3(), k1 = new THREE.Vector3();
    bones[`${side}Index1`]?.getWorldPosition(i1);
    bones[`${side}Pinky1`]?.getWorldPosition(k1);
    const restAcross = i1.sub(k1);
    if (restAcross.lengthSq() > 1e-6) restAcross.normalize();
    else restAcross.set(side === 'Left' ? -1 : 1, 0, 0);

    sides[side] = {
      rigObj,
      bones,
      rest,
      restPalmLen: rest[`${side}Hand`]?.len || 0.091,
      restForeLen: rest[`${side}ForeArm`]?.len || 0.251,
      restAcross,
    };
  }
  return { root, sides };
}

function aimHandBone(bones, rest, bname, targetDir, poleHint = null) {
  const b = bones[bname];
  const r = rest[bname];
  if (!b || !r || targetDir.lengthSq() < 1e-8) return;
  _vTgt.copy(targetDir).normalize();
  if (r.dir.dot(_vTgt) < -0.9995) {
    const ortho = Math.abs(_vTgt.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    ortho.crossVectors(r.dir, ortho).normalize();
    _qSwing.setFromAxisAngle(ortho, Math.PI);
  } else {
    _qSwing.setFromUnitVectors(r.dir, _vTgt);
  }
  _qDes.copy(_qSwing).multiply(r.worldQ);

  if (poleHint && poleHint.lengthSq() > 1e-8) {
    _vCur.copy(r.front).applyQuaternion(_qSwing);
    _vCur.addScaledVector(_vTgt, -_vCur.dot(_vTgt));
    _vPole.copy(poleHint).addScaledVector(_vTgt, -poleHint.dot(_vTgt));
    if (_vCur.lengthSq() > 1e-6 && _vPole.lengthSq() > 1e-6) {
      _vCur.normalize();
      _vPole.normalize();
      if (_vCur.dot(_vPole) < -0.9995) {
        _qTwist.setFromAxisAngle(_vTgt, Math.PI);
      } else {
        _qTwist.setFromUnitVectors(_vCur, _vPole);
      }
      _qDes.premultiply(_qTwist);
    }
  }

  if (b.parent) {
    b.parent.updateWorldMatrix(true, false);
    b.parent.getWorldQuaternion(_qPar);
    b.quaternion.copy(_qPar.invert().multiply(_qDes));
  } else {
    b.quaternion.copy(_qDes);
  }
  b.updateMatrixWorld(true);
}

const _HAND_AX = new THREE.Vector3(1, 0, 0);
const _HAND_AY = new THREE.Vector3(0, 1, 0);
const _HAND_AZ = new THREE.Vector3(0, 0, 1);
const _qHandTmp1 = new THREE.Quaternion();
const _qHandTmp2 = new THREE.Quaternion();
const _qHandTmp3 = new THREE.Quaternion();

const HAND_DB_GRIP_ANGLES_DEG = {
  Index:  [48, 66, 52],
  Middle: [54, 68, 52],
  Ring:   [47, 64, 51],
  Pinky:  [36, 56, 48],
};
const HAND_DB_SPLAY_FIX_DEG = { Index: -5, Middle: -4, Ring: -4, Pinky: -8 };

export function poseGnmHandCloseup(handRigData, pose, exId = '') {
  if (!handRigData?.sides || !Array.isArray(pose)) return;
  const ptV = (pt) => new THREE.Vector3(pt[0] * RIG_SCALE, pt[1] * RIG_SCALE, pt[2] * RIG_SCALE);
  const sideOrder = ['Left', 'Right'];
  const DEG = Math.PI / 180;
  const isDumbbellGrip = exId === 'wrist-extensor-curl';
  handRigData.lastGrips = {};

  for (let hi = 0; hi < sideOrder.length; hi++) {
    const side = sideOrder[hi];
    const sgn = side === 'Left' ? 1 : -1;
    const sd = handRigData.sides[side];
    const handPose = pose[hi];
    // Unilateral wrist-extensor-curl demonstrates a single centered Right hand & dumbbell (no duplicate mirrored hand!)
    if ((isDumbbellGrip && side === 'Left') || !sd || !Array.isArray(handPose) || handPose.length < 7) {
      if (sd?.rigObj) sd.rigObj.visible = false;
      continue;
    }
    sd.rigObj.visible = true;
    const [forearm, palm, ...fingers] = handPose;
    const centerShiftX = isDumbbellGrip ? -forearm[1][0] * RIG_SCALE : 0;
    const vElbow = ptV(forearm[0]);
    const vWrist = ptV(forearm[1]);
    vElbow.x += centerShiftX;
    vWrist.x += centerShiftX;
    const vMidMcp = ptV(fingers[2][0]);
    const vIdxMcp = ptV(fingers[1][0]);
    const vPnkMcp = ptV(fingers[4][0]);
    vMidMcp.x += centerShiftX;
    vIdxMcp.x += centerShiftX;
    vPnkMcp.x += centerShiftX;

    // Scale hand rig uniformly to match zoomed closeup viewport proportions cleanly
    const targetPalmLen = vMidMcp.distanceTo(vWrist);
    const s = clamp(targetPalmLen / Math.max(sd.restPalmLen, 0.04), 1.4, 3.6);
    sd.rigObj.scale.set(s, s, s);
    sd.rigObj.position.set(0, 0, 0);
    sd.rigObj.quaternion.identity();
    for (const [bname, b] of Object.entries(sd.bones)) {
      if (sd.rest[bname]) b.quaternion.copy(sd.rest[bname].localQ);
    }
    sd.rigObj.updateMatrixWorld(true);

    // Compute hand orthonormal basis from actual keypoints
    const handDir = vMidMcp.clone().sub(vWrist);
    if (handDir.lengthSq() < 1e-6) handDir.set(0, 1, 0);
    else handDir.normalize();

    const acrossRaw = vIdxMcp.clone().sub(vPnkMcp);
    acrossRaw.addScaledVector(handDir, -acrossRaw.dot(handDir));
    if (acrossRaw.lengthSq() < 1e-6) acrossRaw.set(side === 'Left' ? -1 : 1, 0, 0);
    else acrossRaw.normalize();

    // Rest palm faces +Z: Left restAcross=(-1,0,0), handDir=(0,1,0) => handDir x across = +Z;
    // Right restAcross=(+1,0,0), handDir=(0,1,0) => across x handDir = +Z.
    const palmNorm = side === 'Left'
      ? new THREE.Vector3().crossVectors(handDir, acrossRaw).normalize()
      : new THREE.Vector3().crossVectors(acrossRaw, handDir).normalize();

    const foreDir = vWrist.clone().sub(vElbow);
    if (foreDir.lengthSq() < 1e-6) foreDir.copy(handDir);
    else foreDir.normalize();

    // 1. Aim ForeArm along elbow->wrist with palmNorm roll so forearm pronates/supinates smoothly
    aimHandBone(sd.bones, sd.rest, `${side}ForeArm`, foreDir, palmNorm);

    // 2. Shift rig root so Wrist bone sits DEAD-ON vWrist!
    sd.rigObj.updateMatrixWorld(true);
    const curWrist = new THREE.Vector3();
    sd.bones[`${side}Hand`]?.getWorldPosition(curWrist);
    sd.rigObj.position.add(vWrist.clone().sub(curWrist));
    sd.rigObj.updateMatrixWorld(true);

    // 3. Aim Hand along wrist->middle_mcp with exact palmNorm
    aimHandBone(sd.bones, sd.rest, `${side}Hand`, handDir, palmNorm);

    // 4. Twist-free anatomical local-hinge finger articulation!
    // In hand_rig.glb, all finger phalanges share local +X = anatomical flexion hinge (curling +Y -> +Z palm),
    // local +Y = bone axis, local +Z = palmar normal. Pure local hinge rotations guarantee ZERO gimbal corkscrewing!
    if (isDumbbellGrip) {
      // Millimeter-calibrated cylindrical grip wrapping snugly around a 27mm chrome dumbbell handle
      for (const fn of ['Index', 'Middle', 'Ring', 'Pinky']) {
        const [a1, a2, a3] = HAND_DB_GRIP_ANGLES_DEG[fn];
        const b1 = sd.bones[`${side}${fn}1`];
        const b2 = sd.bones[`${side}${fn}2`];
        const b3 = sd.bones[`${side}${fn}3`];
        if (b1 && sd.rest[`${side}${fn}1`]) {
          _qHandTmp1.setFromAxisAngle(_HAND_AZ, sgn * HAND_DB_SPLAY_FIX_DEG[fn] * DEG);
          _qHandTmp2.setFromAxisAngle(_HAND_AX, a1 * DEG);
          b1.quaternion.copy(sd.rest[`${side}${fn}1`].localQ).multiply(_qHandTmp1).multiply(_qHandTmp2);
        }
        if (b2 && sd.rest[`${side}${fn}2`]) {
          _qHandTmp1.setFromAxisAngle(_HAND_AX, a2 * DEG);
          b2.quaternion.copy(sd.rest[`${side}${fn}2`].localQ).multiply(_qHandTmp1);
        }
        if (b3 && sd.rest[`${side}${fn}3`]) {
          _qHandTmp1.setFromAxisAngle(_HAND_AX, a3 * DEG);
          b3.quaternion.copy(sd.rest[`${side}${fn}3`].localQ).multiply(_qHandTmp1);
        }
      }
      // Opposed closed-grip thumb locking cleanly across the outer front face of the Index & Middle fingers
      const t1 = sd.bones[`${side}Thumb1`];
      const t2 = sd.bones[`${side}Thumb2`];
      const t3 = sd.bones[`${side}Thumb3`];
      if (t1 && sd.rest[`${side}Thumb1`]) {
        _qHandTmp1.setFromAxisAngle(_HAND_AY, sgn * 32 * DEG);
        _qHandTmp2.setFromAxisAngle(_HAND_AX, 4 * DEG);
        t1.quaternion.copy(_qHandTmp1).multiply(_qHandTmp2).multiply(sd.rest[`${side}Thumb1`].localQ);
      }
      if (t2 && sd.rest[`${side}Thumb2`]) {
        _qHandTmp1.setFromAxisAngle(_HAND_AZ, -sgn * 24 * DEG);
        _qHandTmp2.setFromAxisAngle(_HAND_AX, 16 * DEG);
        t2.quaternion.copy(sd.rest[`${side}Thumb2`].localQ).multiply(_qHandTmp1).multiply(_qHandTmp2);
      }
      if (t3 && sd.rest[`${side}Thumb3`]) {
        _qHandTmp1.setFromAxisAngle(_HAND_AZ, -sgn * 34 * DEG);
        _qHandTmp2.setFromAxisAngle(_HAND_AX, 14 * DEG);
        t3.quaternion.copy(sd.rest[`${side}Thumb3`].localQ).multiply(_qHandTmp1).multiply(_qHandTmp2);
      }
    } else {
      // General keyframe mode (forearm-release open spread <-> tight fist <-> wrist stretches):
      // Measure clean flexion & splay angles directly in Hand's (handDir, palmNorm, acrossRaw) basis!
      const restSplayRad = { Index: 0.08, Middle: 0.0, Ring: -0.07, Pinky: -0.15 };
      let avgCurl01 = 0;
      let fingerCount = 0;

      for (let fi = 1; fi < HAND_FINGER_NAMES.length; fi++) {
        const fPts = fingers[fi];
        if (!Array.isArray(fPts) || fPts.length < 3) continue;
        const fn = HAND_FINGER_NAMES[fi];
        const pMcp = ptV(fPts[0]);
        const pPip = ptV(fPts[1]);
        const pTip = ptV(fPts[2]);
        const d1 = pPip.clone().sub(pMcp);
        const d2 = pTip.clone().sub(pPip);
        if (d1.lengthSq() < 1e-8) continue;
        d1.normalize();
        const d2n = d2.lengthSq() > 1e-8 ? d2.normalize() : d1.clone();

        const d1Y = d1.dot(handDir);
        const d1Z = d1.dot(palmNorm);
        const d1X = d1.dot(acrossRaw); // + = toward thumb/index, - = toward pinky
        const mcpFlex = clamp(Math.atan2(d1Z, d1Y), -10 * DEG, 86 * DEG);

        const d2Y = d2n.dot(handDir);
        const d2Z = d2n.dot(palmNorm);
        let theta2Total = Math.atan2(d2Z, d2Y);
        if (theta2Total < mcpFlex - 0.35) theta2Total += Math.PI * 2;
        const distalBend = clamp(theta2Total - mcpFlex, -6 * DEG, 165 * DEG);
        const pipFlex = clamp(distalBend * 0.58, -4 * DEG, 102 * DEG);
        const dipFlex = clamp(distalBend * 0.42, -4 * DEG, 76 * DEG);

        // Taper lateral splay smoothly to 0 as fingers close into a fist (collateral MCP ligament lock!)
        const curl01 = clamp((mcpFlex + pipFlex) / (140 * DEG), 0, 1);
        avgCurl01 += curl01;
        fingerCount += 1;
        const rawSplay = Math.atan2(d1X, Math.hypot(d1Y, d1Z));
        const deltaSplay = clamp((rawSplay - (restSplayRad[fn] || 0)) * (1 - 0.85 * curl01), -18 * DEG, 18 * DEG);
        // On Left hand: +localZ rotates +Y toward -X (= acrossRaw = thumb/index); on Right hand: -localZ rotates +Y toward +X (= acrossRaw)
        const splayZ = (sgn * deltaSplay) + (curl01 * sgn * HAND_DB_SPLAY_FIX_DEG[fn] * DEG);

        const b1 = sd.bones[`${side}${fn}1`];
        const b2 = sd.bones[`${side}${fn}2`];
        const b3 = sd.bones[`${side}${fn}3`];
        if (b1 && sd.rest[`${side}${fn}1`]) {
          _qHandTmp1.setFromAxisAngle(_HAND_AZ, splayZ);
          _qHandTmp2.setFromAxisAngle(_HAND_AX, mcpFlex);
          b1.quaternion.copy(sd.rest[`${side}${fn}1`].localQ).multiply(_qHandTmp1).multiply(_qHandTmp2);
        }
        if (b2 && sd.rest[`${side}${fn}2`]) {
          _qHandTmp1.setFromAxisAngle(_HAND_AX, pipFlex);
          b2.quaternion.copy(sd.rest[`${side}${fn}2`].localQ).multiply(_qHandTmp1);
        }
        if (b3 && sd.rest[`${side}${fn}3`]) {
          _qHandTmp1.setFromAxisAngle(_HAND_AX, dipFlex);
          b3.quaternion.copy(sd.rest[`${side}${fn}3`].localQ).multiply(_qHandTmp1);
        }
      }

      // Smooth anatomical thumb interpolation: open abducted spread <-> closed fist wrap over Index/Middle
      const f0 = fingers[0];
      const fistT = fingerCount > 0 ? clamp(avgCurl01 / fingerCount, 0, 1) : 0;
      let thumbAbduct = 0;
      if (Array.isArray(f0) && f0.length >= 3) {
        const tDir = ptV(f0[1]).sub(ptV(f0[0]));
        if (tDir.lengthSq() > 1e-8) {
          tDir.normalize();
          // Extra outward radial spread during open-hand extension phase
          thumbAbduct = clamp((tDir.dot(acrossRaw) - 0.55) * 0.45, -0.15, 0.25) * (1 - fistT);
        }
      }
      const t1 = sd.bones[`${side}Thumb1`];
      const t2 = sd.bones[`${side}Thumb2`];
      const t3 = sd.bones[`${side}Thumb3`];
      if (t1 && sd.rest[`${side}Thumb1`]) {
        // Open pose: slight radial abduction; Closed pose: clean opposition across curled fingers
        _qHandTmp1.setFromAxisAngle(_HAND_AZ, sgn * thumbAbduct);
        _qHandTmp1.multiply(sd.rest[`${side}Thumb1`].localQ);
        _qHandTmp2.setFromAxisAngle(_HAND_AY, sgn * 36 * DEG);
        _qHandTmp3.setFromAxisAngle(_HAND_AX, 12 * DEG);
        _qHandTmp2.multiply(_qHandTmp3).multiply(sd.rest[`${side}Thumb1`].localQ);
        t1.quaternion.copy(_qHandTmp1).slerp(_qHandTmp2, fistT);
      }
      if (t2 && sd.rest[`${side}Thumb2`]) {
        _qHandTmp1.setFromAxisAngle(_HAND_AZ, -sgn * 28 * DEG * fistT);
        _qHandTmp2.setFromAxisAngle(_HAND_AX, 22 * DEG * fistT);
        t2.quaternion.copy(sd.rest[`${side}Thumb2`].localQ).multiply(_qHandTmp1).multiply(_qHandTmp2);
      }
      if (t3 && sd.rest[`${side}Thumb3`]) {
        _qHandTmp1.setFromAxisAngle(_HAND_AZ, -sgn * 38 * DEG * fistT);
        _qHandTmp2.setFromAxisAngle(_HAND_AX, 16 * DEG * fistT);
        t3.quaternion.copy(sd.rest[`${side}Thumb3`].localQ).multiply(_qHandTmp1).multiply(_qHandTmp2);
      }
    }

    sd.rigObj.updateMatrixWorld(true);

    // Export exact world-space palmar-arch grip frame for rigidly locked props (wrist-extensor-curl dumbbells!)
    const handBone = sd.bones[`${side}Hand`];
    const foreBone = sd.bones[`${side}ForeArm`];
    if (handBone) {
      const barCenter = new THREE.Vector3(0.008 * sgn, 0.073, 0.0365).applyMatrix4(handBone.matrixWorld);
      const qHandW = new THREE.Quaternion();
      handBone.getWorldQuaternion(qHandW);
      const barAxis = new THREE.Vector3(sgn, -0.35, -0.02).normalize().applyQuaternion(qHandW).normalize();
      const wristPos = new THREE.Vector3();
      const elbowPos = new THREE.Vector3();
      handBone.getWorldPosition(wristPos);
      if (foreBone) foreBone.getWorldPosition(elbowPos);
      else elbowPos.copy(vElbow);
      handRigData.lastGrips[side] = {
        barCenter,
        barAxis,
        barRadius: 0.0135 * s,
        scale: s,
        wristPos,
        elbowPos,
      };
    }
  }
}

const MIXAMO_CHILD_MAP = {
  'mixamorig:Hips': 'mixamorig:Spine',
  'mixamorig:Spine': 'mixamorig:Spine1',
  'mixamorig:Spine1': 'mixamorig:Spine2',
  'mixamorig:Spine2': 'mixamorig:Neck',
  'mixamorig:Neck': 'mixamorig:Head',
  'mixamorig:Head': 'mixamorig:HeadTop_End',
  'mixamorig:LeftShoulder': 'mixamorig:LeftArm',
  'mixamorig:LeftArm': 'mixamorig:LeftForeArm',
  'mixamorig:LeftForeArm': 'mixamorig:LeftHand',
  'mixamorig:LeftHand': 'mixamorig:LeftHandMiddle1',
  'mixamorig:RightShoulder': 'mixamorig:RightArm',
  'mixamorig:RightArm': 'mixamorig:RightForeArm',
  'mixamorig:RightForeArm': 'mixamorig:RightHand',
  'mixamorig:RightHand': 'mixamorig:RightHandMiddle1',
  'mixamorig:LeftUpLeg': 'mixamorig:LeftLeg',
  'mixamorig:LeftLeg': 'mixamorig:LeftFoot',
  'mixamorig:LeftFoot': 'mixamorig:LeftToeBase',
  'mixamorig:LeftToeBase': 'mixamorig:LeftToe_End',
  'mixamorig:RightUpLeg': 'mixamorig:RightLeg',
  'mixamorig:RightLeg': 'mixamorig:RightFoot',
  'mixamorig:RightFoot': 'mixamorig:RightToeBase',
  'mixamorig:RightToeBase': 'mixamorig:RightToe_End',
};

export function captureMixamoRest(root) {
  root.updateMatrixWorld(true);
  const bones = {};
  root.traverse((obj) => {
    if (obj.isBone) {
      bones[obj.name] = obj;
      if (obj.name.startsWith('mixamorig') && !obj.name.startsWith('mixamorig:')) {
        bones['mixamorig:' + obj.name.slice('mixamorig'.length)] = obj;
      }
    }
  });
  const rest = {};
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  for (const [bname, cname] of Object.entries(MIXAMO_CHILD_MAP)) {
    const b = bones[bname];
    const c = bones[cname];
    if (!b || !c) continue;
    b.getWorldPosition(p0);
    c.getWorldPosition(p1);
    const len = p1.distanceTo(p0);
    const dir = len > 1e-6 ? p1.clone().sub(p0).divideScalar(len) : new THREE.Vector3(0, 1, 0);
    const worldQ = new THREE.Quaternion();
    b.getWorldQuaternion(worldQ);
    rest[bname] = {
      dir,
      len,
      worldQ,
      localQ: b.quaternion.clone(),
      front: Math.abs(dir.z) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1),
    };
  }
  const fingerRest = {};
  const thumbFlattenAxis = {};
  for (const [name, b] of Object.entries(bones)) {
    if (name.includes('HandIndex') || name.includes('HandMiddle') || name.includes('HandRing') || name.includes('HandPinky') || name.includes('HandThumb')) {
      fingerRest[name] = b.quaternion.clone();
    }
  }
  for (const side of ['Left', 'Right']) {
    const t1 = bones[`mixamorig:${side}HandThumb1`];
    if (t1) {
      const q1 = new THREE.Quaternion();
      t1.getWorldQuaternion(q1);
      const s = side === 'Left' ? 1 : -1;
      thumbFlattenAxis[side] = new THREE.Vector3(0, 0, s).applyQuaternion(q1.invert()).normalize();
    }
  }
  const hipsPos = new THREE.Vector3();
  const armPos = new THREE.Vector3();
  const upLegPos = new THREE.Vector3();
  const legPos = new THREE.Vector3();
  const footPos = new THREE.Vector3();
  bones['mixamorig:Hips']?.getWorldPosition(hipsPos);
  bones['mixamorig:LeftArm']?.getWorldPosition(armPos);
  bones['mixamorig:LeftUpLeg']?.getWorldPosition(upLegPos);
  bones['mixamorig:LeftLeg']?.getWorldPosition(legPos);
  bones['mixamorig:LeftFoot']?.getWorldPosition(footPos);

  // Measure per-bone local-space ellipsoid bounds & thigh band radius directly from SkinnedMesh vertices
  // so grounding & mini-band wrapping automatically adapt to any character GLB (current or upgraded).
  const invBoneMats = {};
  for (const [k, b] of Object.entries(bones)) {
    if (k.startsWith('mixamorig:')) invBoneMats[k] = b.matrixWorld.clone().invert();
  }
  const rawBounds = {};
  // 26 unit support directions (6 cardinal + 12 edge + 8 corner) for exact convex-hull vertex sampling per bone
  const supportDirs = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        const l = Math.hypot(dx, dy, dz);
        supportDirs.push([dx / l, dy / l, dz / l]);
      }
    }
  }
  const rawSupport = {};
  let minRestFootVertY = Infinity;
  let thighBandRLat = 0;
  let thighBandRFb = 0;
  const vW = new THREE.Vector3();
  const vL = new THREE.Vector3();
  const thighSegY0 = upLegPos.y + (legPos.y - upLegPos.y) * 0.64;
  const thighSegY1 = upLegPos.y + (legPos.y - upLegPos.y) * 0.84;
  const thighMinY = Math.min(thighSegY0, thighSegY1);
  const thighMaxY = Math.max(thighSegY0, thighSegY1);
  const thighBandCx = upLegPos.x + (legPos.x - upLegPos.x) * 0.74;
  const thighBandCz = upLegPos.z + (legPos.z - upLegPos.z) * 0.74;

  root.traverse((obj) => {
    if (!obj.isSkinnedMesh || !obj.geometry?.attributes?.position) return;
    const posAttr = obj.geometry.attributes.position;
    const siAttr = obj.geometry.attributes.skinIndex;
    const swAttr = obj.geometry.attributes.skinWeight;
    const skBones = obj.skeleton?.bones;
    if (!siAttr || !swAttr || !skBones) return;
    for (let i = 0; i < posAttr.count; i++) {
      vW.fromBufferAttribute(posAttr, i).applyMatrix4(obj.matrixWorld);
      let bestIdx = siAttr.getX(i);
      let bestW = swAttr.getX(i);
      if (swAttr.getY(i) > bestW) { bestW = swAttr.getY(i); bestIdx = siAttr.getY(i); }
      if (swAttr.getZ(i) > bestW) { bestW = swAttr.getZ(i); bestIdx = siAttr.getZ(i); }
      if (swAttr.getW(i) > bestW) { bestW = swAttr.getW(i); bestIdx = siAttr.getW(i); }
      if (bestW < 0.45) continue;
      const rawName = skBones[bestIdx]?.name ?? '';
      const bn = rawName.startsWith('mixamorig:')
        ? rawName
        : (rawName.startsWith('mixamorig') ? 'mixamorig:' + rawName.slice('mixamorig'.length) : rawName);
      if (bn === 'mixamorig:LeftFoot' || bn === 'mixamorig:LeftToeBase') {
        if (vW.y < minRestFootVertY) minRestFootVertY = vW.y;
      }
      if (bn === 'mixamorig:LeftUpLeg' && vW.y >= thighMinY && vW.y <= thighMaxY) {
        thighBandRLat = Math.max(thighBandRLat, Math.abs(vW.x - thighBandCx));
        thighBandRFb = Math.max(thighBandRFb, Math.abs(vW.z - thighBandCz));
      }
      const invM = invBoneMats[bn];
      if (!invM) continue;
      vL.copy(vW).applyMatrix4(invM);
      const bb = rawBounds[bn] ?? (rawBounds[bn] = {
        minX: Infinity, maxX: -Infinity,
        minY: Infinity, maxY: -Infinity,
        minZ: Infinity, maxZ: -Infinity,
      });
      if (vL.x < bb.minX) bb.minX = vL.x;
      if (vL.x > bb.maxX) bb.maxX = vL.x;
      if (vL.y < bb.minY) bb.minY = vL.y;
      if (vL.y > bb.maxY) bb.maxY = vL.y;
      if (vL.z < bb.minZ) bb.minZ = vL.z;
      if (vL.z > bb.maxZ) bb.maxZ = vL.z;

      let sup = rawSupport[bn];
      if (!sup) {
        sup = {
          scores: new Float64Array(supportDirs.length).fill(Infinity),
          pts: new Float32Array(supportDirs.length * 3),
        };
        rawSupport[bn] = sup;
      }
      for (let d = 0; d < supportDirs.length; d++) {
        const dir = supportDirs[d];
        const sc = vL.x * dir[0] + vL.y * dir[1] + vL.z * dir[2];
        if (sc < sup.scores[d]) {
          sup.scores[d] = sc;
          sup.pts[d * 3] = vL.x;
          sup.pts[d * 3 + 1] = vL.y;
          sup.pts[d * 3 + 2] = vL.z;
        }
      }
    }
  });

  const boneBounds = {};
  for (const [bn, bb] of Object.entries(rawBounds)) {
    const sup = rawSupport[bn];
    const uniq = [];
    if (sup) {
      const seen = new Set();
      for (let d = 0; d < supportDirs.length; d++) {
        if (!Number.isFinite(sup.scores[d])) continue;
        const px = sup.pts[d * 3], py = sup.pts[d * 3 + 1], pz = sup.pts[d * 3 + 2];
        const key = `${Math.round(px * 2000)},${Math.round(py * 2000)},${Math.round(pz * 2000)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        uniq.push(px, py, pz);
      }
    }
    boneBounds[bn] = {
      cx: (bb.minX + bb.maxX) * 0.5,
      cy: (bb.minY + bb.maxY) * 0.5,
      cz: (bb.minZ + bb.maxZ) * 0.5,
      rx: (bb.maxX - bb.minX) * 0.5,
      ry: (bb.maxY - bb.minY) * 0.5,
      rz: (bb.maxZ - bb.minZ) * 0.5,
      minX: bb.minX, maxX: bb.maxX,
      minY: bb.minY, maxY: bb.maxY,
      minZ: bb.minZ, maxZ: bb.maxZ,
      supportPts: new Float32Array(uniq),
    };
  }

  const toeBasePos = new THREE.Vector3();
  bones['mixamorig:LeftToeBase']?.getWorldPosition(toeBasePos);
  const lfDir = rest['mixamorig:LeftFoot']?.dir;
  const rfDir = rest['mixamorig:RightFoot']?.dir;
  const restFootPitchL = lfDir ? Math.atan2(lfDir.y, Math.hypot(lfDir.x, lfDir.z)) : -0.6838;
  const restFootPitchR = rfDir ? Math.atan2(rfDir.y, Math.hypot(rfDir.x, rfDir.z)) : -0.6838;
  const footBoneLen = rest['mixamorig:LeftFoot']?.len || 0.1297;
  const ankleToSole = bones['mixamorig:LeftFoot']
    ? (Number.isFinite(minRestFootVertY) ? Math.max(0.04, footPos.y - minRestFootVertY) : footPos.y)
    : 0.0824;
  const toeBaseRestY = bones['mixamorig:LeftToeBase']
    ? (Number.isFinite(minRestFootVertY) ? Math.max(0.0, toeBasePos.y - minRestFootVertY) : toeBasePos.y)
    : 0.0004;
  const hipsBound = boneBounds['mixamorig:Hips'];
  const handBound = boneBounds['mixamorig:LeftHand'];

  const metrics = {
    armL1: rest['mixamorig:LeftArm']?.len || 0.2616,
    armL2: rest['mixamorig:LeftForeArm']?.len || 0.2662,
    armHalfW: bones['mixamorig:LeftArm'] ? Math.abs(armPos.x) : 0.143,
    legL1: rest['mixamorig:LeftUpLeg']?.len || 0.4169,
    legL2: rest['mixamorig:LeftLeg']?.len || 0.4184,
    footBoneLen,
    palmOffset: rest['mixamorig:LeftHand']?.len || 0.0896,
    palmHalfThick: handBound ? clamp(-handBound.minY - 0.002, 0.018, 0.03125) : 0.03125,
    hipsToShoulder: (bones['mixamorig:LeftArm'] && bones['mixamorig:Hips']) ? (armPos.y - hipsPos.y) : 0.3739,
    hipsToShoulderFwd: (bones['mixamorig:LeftArm'] && bones['mixamorig:Hips']) ? (armPos.z - hipsPos.z) : 0,
    hipsToUpLeg: (bones['mixamorig:LeftUpLeg'] && bones['mixamorig:Hips']) ? (upLegPos.y - hipsPos.y) : -0.0634,
    ankleToSole,
    toeBaseRestY,
    restFootPitchL,
    restFootPitchR,
    seatedHipClear: hipsBound ? Math.max(0.08, -hipsBound.minY) : 0.126,
    supineHipClear: hipsBound ? Math.max(0.06, -hipsBound.minZ) : 0.094,
    thighBandRLat: thighBandRLat > 0.03 ? thighBandRLat : 0.066,
    thighBandRFb: thighBandRFb > 0.03 ? thighBandRFb : 0.072,
  };
  return { bones, rest, fingerRest, thumbFlattenAxis, boneBounds, hipsRestPos: hipsPos, metrics, lastGrips: null };
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vTgt = new THREE.Vector3();
const _vCur = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _qSwing = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qDes = new THREE.Quaternion();
const _qPar = new THREE.Quaternion();
const _qBase = new THREE.Quaternion();
const _mHand = new THREE.Matrix4();

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Smooth C1 periodic twist clamp on [-π, +π] with bounded gentle slope (no >2.5x whiplash!):
// exact identity for |a| <= 0.85*maxRad, smooth peak at ±maxRad, and gentle descent to 0 at ±π.
function softClampCircle(angle, maxRad) {
  const absA = Math.abs(angle);
  const r0 = maxRad * 0.85;
  if (absA <= r0) return angle;
  const s = Math.sign(angle);
  const peak = Math.min(Math.PI - 0.18, maxRad * 1.15);
  if (absA <= peak) {
    const t = (absA - r0) / (peak - r0);
    const val = r0 + (maxRad - r0) * (2 * t - t * t);
    return s * val;
  }
  const u = (absA - peak) / (Math.PI - peak);
  const desc = 0.55 * (1 - u) + 0.45 * 0.5 * (1 + Math.cos(Math.PI * u));
  return s * maxRad * desc;
}

function handBasisQuat(side, fingerDir, palmNormal) {
  const f = fingerDir.clone().normalize();
  const p = palmNormal.clone().addScaledVector(f, -palmNormal.dot(f));
  if (p.lengthSq() < 1e-6) {
    const fb = Math.abs(f.y) < 0.9 ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 0, 1);
    p.copy(fb).addScaledVector(f, -fb.dot(f));
  }
  p.normalize();
  const colX = side === 'Left' ? f : f.clone().negate();
  const colY = p.clone().negate();
  const colZ = new THREE.Vector3().crossVectors(colX, colY).normalize();
  _mHand.makeBasis(colX, colY, colZ);
  return new THREE.Quaternion().setFromRotationMatrix(_mHand);
}

export function computeDumbbellBasis(fingerDir, palmNormal) {
  const colX = fingerDir.clone().normalize();
  const colY = palmNormal.clone().negate().normalize();
  const colZ = new THREE.Vector3().crossVectors(colX, colY).normalize();
  const dbX = colZ.clone().normalize();
  const dbY = colY.clone().normalize();
  const dbZ = new THREE.Vector3().crossVectors(dbX, dbY).normalize();
  return new THREE.Matrix4().makeBasis(dbX, dbY, dbZ);
}

function aimMixamoBone(bones, rest, bname, targetDir, poleHint = null) {
  const b = bones[bname];
  const r = rest[bname];
  if (!b || !r || targetDir.lengthSq() < 1e-8) return;
  _vTgt.copy(targetDir).normalize();
  if (r.dir.dot(_vTgt) < -0.9995) {
    const ortho = Math.abs(_vTgt.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    ortho.crossVectors(r.dir, ortho).normalize();
    _qSwing.setFromAxisAngle(ortho, Math.PI);
  } else {
    _qSwing.setFromUnitVectors(r.dir, _vTgt);
  }
  _qDes.copy(_qSwing).multiply(r.worldQ);

  if (poleHint && poleHint.lengthSq() > 1e-8) {
    _vCur.copy(r.front).applyQuaternion(_qSwing);
    _vCur.addScaledVector(_vTgt, -_vCur.dot(_vTgt));
    _vPole.copy(poleHint).addScaledVector(_vTgt, -poleHint.dot(_vTgt));
    if (_vCur.lengthSq() > 1e-6 && _vPole.lengthSq() > 1e-6) {
      _vCur.normalize();
      _vPole.normalize();
      if (_vCur.dot(_vPole) < -0.9995) {
        _qTwist.setFromAxisAngle(_vTgt, Math.PI);
      } else {
        _qTwist.setFromUnitVectors(_vCur, _vPole);
      }
      _qDes.premultiply(_qTwist);
    }
  }

  if (b.parent) {
    b.parent.updateWorldMatrix(true, false);
    b.parent.getWorldQuaternion(_qPar);
    _qBase.copy(_qPar).multiply(r.localQ);
  } else {
    _qBase.copy(r.localQ);
  }
  b.quaternion.copy(_qBase.invert().multiply(_qDes));
  b.updateMatrixWorld(true);
}

function solveTwoBoneIK(rootPos, targetPos, bendPolePos, l1, l2, fallbackPole, isLeg = false, armLo = 0.005, armThresh = 0.12) {
  const toT = targetPos.clone().sub(rootPos);
  const rawDist = toT.length();
  const minD = Math.abs(l1 - l2) + 1e-4;
  const maxD = l1 + l2 - 1e-4;
  const dirT = rawDist > 1e-6 ? toT.divideScalar(rawDist) : fallbackPole.clone().normalize();
  // C1 soft-extension cushion (~0.45% of limb span = ~2mm): eliminates infinite d/dd arccos pop at full lockout
  // without noticeably bending straight limbs or shortening KB/bar/dip reaches.
  const softLen = 0.0045 * (l1 + l2);
  const softStart = maxD - softLen;
  let dist = rawDist;
  if (dist > softStart) {
    dist = softStart + softLen * (1 - Math.exp(-(dist - softStart) / softLen));
  }
  dist = clamp(dist, minD, maxD);

  const cosA = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  const poleVec = bendPolePos.clone().sub(rootPos);
  const poleScale = Math.max(poleVec.length(), l1 + l2);
  const bendProj = poleVec.clone().addScaledVector(dirT, -poleVec.dot(dirT));
  const fbProj = fallbackPole.clone().addScaledVector(dirT, -fallbackPole.dot(dirT));
  if (fbProj.lengthSq() < 1e-6) {
    const fb = Math.abs(dirT.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    fbProj.copy(fb).addScaledVector(dirT, -fb.dot(dirT));
  }
  fbProj.normalize();

  const perpLen = bendProj.length();
  const lo = (isLeg ? 0.04 : armLo) * poleScale;
  const thresh = (isLeg ? 0.14 : armThresh) * poleScale;
  const bendDir = fbProj.clone();
  if (perpLen > 1e-6) {
    bendProj.divideScalar(perpLen);
    const dotFB = clamp(fbProj.dot(bendProj), -1, 1);
    // For straight/nearly-straight legs: enforce smooth anterior-hemisphere guard so posterior noise
    // can NEVER flip ik.bendDir 180° backwards (eliminates forearm-plank / hardstyle-plank / prone-y-raise severing!).
    // For arms: when bendProj is antipodal to fallback (dotFB < -0.35) and clearly defined (>= 0.005*poleScale = 0.21u),
    // saturate w -> 1.0 so angular slerp NEVER crosses the ±180° branch cut (fixes WGS & prone-y-raise!).
    const straightGuardW = isLeg ? smoothstep(0.24 * poleScale, 0.14 * poleScale, perpLen) : 0;
    const antGuard = isLeg ? (1 - straightGuardW * (1 - smoothstep(-0.20, 0.25, dotFB))) : 1;
    const rawW = smoothstep(lo, thresh, perpLen);
    const antiCutW = isLeg ? 0 : smoothstep(0.001 * poleScale, 0.005 * poleScale, perpLen) * smoothstep(0.15, -0.45, dotFB);
    const w = isLeg ? rawW * antGuard : Math.max(rawW, antiCutW);
    if (w >= 1 - 1e-4) {
      bendDir.copy(bendProj);
    } else if (w > 1e-4) {
      const sinB = new THREE.Vector3().crossVectors(fbProj, bendProj).dot(dirT);
      const angB = Math.atan2(sinB, dotFB);
      bendDir.copy(fbProj).applyAxisAngle(dirT, angB * w);
    }
  }

  const midPos = rootPos.clone().addScaledVector(dirT, l1 * cosA).addScaledVector(bendDir, l1 * sinA);
  const endPos = rootPos.clone().addScaledVector(dirT, dist);
  return {
    dir1: midPos.clone().sub(rootPos).normalize(),
    dir2: endPos.clone().sub(midPos).normalize(),
    bendDir,
    midPos,
    endPos,
  };
}

function orientMixamoHand(bones, rest, side, fingerDir, palmNormal) {
  const bname = `mixamorig:${side}Hand`;
  const b = bones[bname];
  const r = rest[bname];
  if (!b || !r || fingerDir.lengthSq() < 1e-8) return;

  _qDes.copy(handBasisQuat(side, fingerDir, palmNormal));

  if (b.parent) {
    b.parent.updateWorldMatrix(true, false);
    b.parent.getWorldQuaternion(_qPar);
    _qBase.copy(_qPar).multiply(r.localQ);
  } else {
    _qBase.copy(r.localQ);
  }
  b.quaternion.copy(_qBase.invert().multiply(_qDes));
  b.updateMatrixWorld(true);
}

const kbSet = new Set(['kb-swing', 'kb-goblet-squat', 'kb-rdl', 'kb-row']);
const dbSet = new Set(['db-split-squat', 'db-row', 'db-floor-press', 'db-bench-press', 'db-incline-press', 'db-chest-supported-row', 'dumbbell-crunch']);
const plateSet = new Set(['plate-sit-up', 'plate-goblet-squat', 'plate-halo']);
const pulleySet = new Set(['pulley-lat-pulldown', 'pulley-cable-row']);
const benchGripSet = new Set(['bench-dragon-flag', 'bench-reverse-crunch', 'decline-bench-crunch']);
const claspSet = new Set(['supine-hamstring-stretch', 'standing-knee-hug']);
const floorPlantSet = new Set([
  'wrist-rock', 'scapular-push-up', 'prone-w-pull', 'single-leg-bridge', 'banded-glute-bridge', 'side-plank', 'push-up', 'tempo-push-up',
  'bear-weight-shift', 'pike-shoulder-tap', 'childs-pose', 'bird-dog', 'open-book',
  'pike-push-up', 'hamstring-walkout', 'forearm-plank', 'hardstyle-plank',
  'kneeling-lat-stretch', 'slow-mountain-climber', 'step-back-burpee', 'nordic-hamstring', 'burpee', 'sprawl-jump',
  'mountain-climber-sprint', 'archer-push-up', 'pseudo-planche-push-up', 'l-sit-hold',
  'inchworm-push-up', 'table-twist', 'ground-superman', 'cobra-stretch', 'worlds-greatest-stretch',
  'forearm-stretch', 'cat-cow', 'down-dog-to-cobra', 'lunge-and-reach', 'diving-push-up',
  'plank-shoulder-tap', 'bear-hover-switch', 'copenhagen-plank', 'calf-roll', 'hip-compression',
  'handstand-step', 'box-decline-push-up', 'scorpions',
]);

export function getExerciseGripProfile(id, pose, extra, alt = false) {
  const relaxed = { fingerCurl: [0.18, 0.20, 0.22, 0.22], thumbPos: 'relaxed' };
  const openFlat = { fingerCurl: [0.06, 0.06, 0.06, 0.06], thumbPos: 'open' };
  const wrapBar = { fingerCurl: [0.85, 0.88, 0.88, 0.82], thumbPos: 'wrap' };
  const gd = getNativeMotion3D(id)?.gripDetail;

  if (boardHangs.has(id)) {
    const active = { fingerCurl: gd?.fingerCurl ?? [0.75, 0.80, 0.80, 0.72], thumbPos: gd?.thumbPos ?? 'tucked' };
    if (id === 'bm-one-arm-hang' && pose) {
      const rightHigh = pose[0][2][1] >= pose[2][2][1];
      return { Right: rightHigh ? active : relaxed, Left: rightHigh ? relaxed : active };
    }
    return { Left: active, Right: active };
  }
  if (pullups.has(id)) {
    if (id === 'alternating-one-arm-hang' && pose) {
      const rightHigh = pose[0][2][1] > 120;
      const leftHigh = pose[2][2][1] > 120;
      return { Right: rightHigh ? wrapBar : relaxed, Left: leftHigh ? wrapBar : relaxed };
    }
    return { Left: wrapBar, Right: wrapBar };
  }
  if (id === 'bar-dip') {
    const dip = { fingerCurl: [0.78, 0.82, 0.82, 0.75], thumbPos: 'wrap' };
    return { Left: dip, Right: dip };
  }
  if (pinchDrills.has(id)) {
    const active = { fingerCurl: gd?.fingerCurl ?? [0.50, 0.52, 0.52, 0.45], thumbPos: 'pinch' };
    if (pose && extra?.prop) {
      const dR = Math.hypot(pose[0][2][0] - extra.prop[0], pose[0][2][1] - extra.prop[1], pose[0][2][2] - extra.prop[2]);
      const dL = Math.hypot(pose[2][2][0] - extra.prop[0], pose[2][2][1] - extra.prop[1], pose[2][2][2] - extra.prop[2]);
      if (Math.min(dR, dL) > 12) return { Right: relaxed, Left: relaxed };
      const useRight = dR <= dL;
      return { Right: useRight ? active : relaxed, Left: useRight ? relaxed : active };
    }
    return { Right: active, Left: relaxed };
  }
  if (kbSet.has(id)) {
    if (id === 'kb-row') {
      return {
        Right: { fingerCurl: [0.82, 0.85, 0.85, 0.78], thumbPos: 'wrap' },
        Left: openFlat,
      };
    }
    const kb = id === 'kb-goblet-squat'
      ? { fingerCurl: [0.55, 0.58, 0.58, 0.52], thumbPos: 'wrap' }
      : { fingerCurl: [0.82, 0.85, 0.85, 0.78], thumbPos: 'wrap' };
    return { Left: kb, Right: kb };
  }
  if (dbSet.has(id)) {
    return { Left: wrapBar, Right: wrapBar };
  }
  if (plateSet.has(id)) {
    const plate = { fingerCurl: [0.42, 0.45, 0.45, 0.40], thumbPos: 'opposed' };
    return { Left: plate, Right: plate };
  }
  if (pulleySet.has(id) || id === 'band-row' || id === 'pallof-press') {
    return { Left: wrapBar, Right: wrapBar };
  }
  if (id === 'band-external-rotation') {
    return alt ? { Left: wrapBar, Right: relaxed } : { Left: relaxed, Right: wrapBar };
  }
  if (benchGripSet.has(id)) {
    if (id === 'decline-bench-crunch') {
      const loose = { fingerCurl: [0.40, 0.42, 0.42, 0.38], thumbPos: 'relaxed' };
      return { Left: loose, Right: loose };
    }
    const bg = { fingerCurl: [0.70, 0.72, 0.72, 0.65], thumbPos: 'wrap' };
    return { Left: bg, Right: bg };
  }
  if (id === 'bench-dip' || id === 'bench-hip-thrust') {
    const brace = { fingerCurl: [0.22, 0.24, 0.24, 0.20], thumbPos: 'open' };
    return { Left: brace, Right: brace };
  }
  if (id === 'box-dip') {
    const dipGrip = { fingerCurl: [0.35, 0.38, 0.38, 0.32], thumbPos: 'open' };
    return { Left: dipGrip, Right: dipGrip };
  }
  if (id === 'box-incline-push-up') {
    return { Left: openFlat, Right: openFlat };
  }
  if (id === 'wall-lat-stretch') {
    const isAlt = alt || (pose && pose[2][2][0] > 30);
    return { Right: isAlt ? relaxed : openFlat, Left: isAlt ? openFlat : relaxed };
  }
  if (wallDrills.has(id)) {
    if (id === 'wall-handstand-shift' && pose) {
      return {
        Right: pose[0][2][1] <= 8.5 ? openFlat : relaxed,
        Left: pose[2][2][1] <= 8.5 ? openFlat : relaxed,
      };
    }
    return { Left: openFlat, Right: openFlat };
  }
  if (claspSet.has(id)) {
    const clasp = { fingerCurl: [0.55, 0.58, 0.58, 0.52], thumbPos: 'wrap' };
    return { Left: clasp, Right: clasp };
  }
  if (id === 'shadow-boxing') {
    const fist = { fingerCurl: [0.92, 0.94, 0.94, 0.90], thumbPos: 'tucked' };
    return { Left: fist, Right: fist };
  }
  if (floorPlantSet.has(id) && pose) {
    const openThresh = (id === 'calf-roll' || id === 'hip-compression') ? 14.0 : 7.5;
    return {
      Right: pose[0][2][1] <= openThresh ? openFlat : relaxed,
      Left: pose[2][2][1] <= openThresh ? openFlat : relaxed,
    };
  }
  return { Left: relaxed, Right: relaxed };
}

export function curlMixamoFingers(bones, fingerRest, gripDetailOrProfile, id, pose, extra, alt = false, thumbFlattenAxis = null) {
  const profile = (gripDetailOrProfile && (gripDetailOrProfile.Left || gripDetailOrProfile.Right))
    ? gripDetailOrProfile
    : (gripDetailOrProfile?.fingerCurl && !boardHangs.has(id) && !pinchDrills.has(id)
      ? { Left: gripDetailOrProfile, Right: gripDetailOrProfile }
      : getExerciseGripProfile(id, pose, extra, alt));

  const fingerGroups = ['Index', 'Middle', 'Ring', 'Pinky'];
  for (const side of ['Left', 'Right']) {
    const s = side === 'Left' ? 1 : -1;
    const sideProf = profile[side] || { fingerCurl: [0.18, 0.20, 0.22, 0.22], thumbPos: 'relaxed' };
    const curls = sideProf.fingerCurl || [0.18, 0.20, 0.22, 0.22];
    const thumbPos = sideProf.thumbPos || 'relaxed';
    const curlAxis = new THREE.Vector3(0, 0, -s);

    fingerGroups.forEach((fg, fi) => {
      const c = curls[fi] ?? 0.2;
      const angle = c * 1.15;
      for (const seg of ['1', '2', '3']) {
        const bname = `mixamorig:${side}Hand${fg}${seg}`;
        const b = bones[bname];
        const rq = fingerRest[bname];
        if (!b || !rq) continue;
        const qCurl = new THREE.Quaternion().setFromAxisAngle(curlAxis, angle * (seg === '1' ? 0.85 : 1.0));
        b.quaternion.copy(rq).multiply(qCurl);
      }
    });

    const thumbAxis = new THREE.Vector3(0.536, 0.775 * s, -0.155 * s).normalize();
    const thumbAngles = (thumbPos === 'wrap' || thumbPos === 'tucked')
      ? [0.55, 0.45, 0.35]
      : thumbPos === 'pinch'
        ? [-0.25, 0.15, 0.15]
        : thumbPos === 'opposed'
          ? [0.38, 0.32, 0.25]
          : thumbPos === 'open'
            ? [0.0, 0.0, 0.0]
            : [0.12, 0.10, 0.08];
    ['1', '2', '3'].forEach((seg, idx) => {
      const bname = `mixamorig:${side}HandThumb${seg}`;
      const b = bones[bname];
      const rq = fingerRest[bname];
      if (!b || !rq) return;
      if (thumbPos === 'open' && seg === '1') {
        const flatAxis = thumbFlattenAxis?.[side] ?? new THREE.Vector3(0, 0, s);
        const qFlat = new THREE.Quaternion().setFromAxisAngle(flatAxis, 0.72);
        b.quaternion.copy(rq).multiply(qFlat);
      } else {
        const qThumb = new THREE.Quaternion().setFromAxisAngle(thumbAxis, thumbAngles[idx]);
        b.quaternion.copy(rq).multiply(qThumb);
      }
    });
  }
}

export function poseMixamoHumanoid(rigRoot, rigData, pose, extra, id, motion, alt = false) {
  extra = extra ?? frameExtras.get(pose);
  const { bones, rest, fingerRest, metrics } = rigData;
  const toVec = (pt) => new THREE.Vector3(pt[0] * RIG_SCALE, pt[1] * RIG_SCALE, pt[2] * RIG_SCALE);
  const j = [
    toVec(pose[0][0]), toVec(pose[0][1]), toVec(pose[0][2]),
    toVec(pose[2][0]), toVec(pose[2][1]), toVec(pose[2][2]),
    toVec(pose[1][0]), toVec(pose[1][1]), toVec(pose[1][2]), toVec(pose[1][3]),
    toVec(pose[3][0]), toVec(pose[3][1]), toVec(pose[3][2]), toVec(pose[3][3]),
  ];
  const shoulders = extra?.chest ? toVec(extra.chest) : j[0].clone().lerp(j[3], 0.5);
  const hips = extra?.pelvis ? toVec(extra.pelvis) : j[6].clone().lerp(j[10], 0.5);
  const head = extra?.head ? toVec(extra.head) : shoulders.clone().add(new THREE.Vector3(0, 0.2, 0));
  const spineUp = shoulders.clone().sub(hips).normalize();
  const cf = extra?.chestForward
    ? new THREE.Vector3(extra.chestForward[0], extra.chestForward[1], extra.chestForward[2]).normalize()
    : new THREE.Vector3(0, 0, motion?.facing || 1);

  const pelvisAcross = j[10].clone().sub(j[6]);
  const pelvisFwd = new THREE.Vector3().crossVectors(pelvisAcross, spineUp);
  if (pelvisFwd.lengthSq() < 1e-6) {
    pelvisFwd.copy(cf);
  } else {
    pelvisFwd.normalize();
  }

  // Compute ankle targets (smoothly adapting sole height 6.59u vs 4.8u when grounded)
  const isHanging = boardHangs.has(id) || pullups.has(id) || id === 'bar-dip';
  const isBoardFeetAssisted = id === 'board-hang' || id === 'bm-ramp-hang';
  const ankleTargets = { Right: j[8].clone(), Left: j[12].clone() };
  if (id === 'pulley-cable-row') {
    // Account for Mixamo sneaker sole thickness against the vertical x=52 footplate so soles press flush without penetrating
    ankleTargets.Right.x = Math.min(ankleTargets.Right.x, 37.0 * RIG_SCALE);
    ankleTargets.Left.x = Math.min(ankleTargets.Left.x, 37.0 * RIG_SCALE);
  }
  const footGroundW = { Right: 0, Left: 0 };
  const footProneTiptoeW = { Right: 0, Left: 0 };
  const footSurfaceY = { Right: 0, Left: 0 };
  const soleY = metrics?.ankleToSole ?? (6.59 * RIG_SCALE);
  const footBoneLen = metrics?.footBoneLen ?? 0.1297;
  const toeBaseRestY = metrics?.toeBaseRestY ?? 0.0004;
  const maxBallAnkleY = toeBaseRestY + footBoneLen * 0.945;
  const boxTopFootIds = new Set([
    'high-step-up', 'bulgarian-split-squat', 'copenhagen-plank',
    'box-step-up', 'box-bulgarian-split-squat', 'box-jump', 'box-depth-drop', 'box-lateral-step-over',
  ]);
  const boxSpec = getBoxSpecs(id, pose, alt)[0];
  const footBoxTop = boxTopFootIds.has(id) && boxSpec
    ? boxSpec.topY * RIG_SCALE
    : 0;

  if ((!isHanging || isBoardFeetAssisted || id === 'scapular-pull-up') && id !== 'bench-dragon-flag' && id !== 'bench-reverse-crunch' && id !== 'decline-bench-crunch') {
    const uprightTorsoW = smoothstep(0.72, 0.88, spineUp.y);
    for (const [side, knIdx, anIdx, toIdx] of [['Right', 7, 8, 9], ['Left', 11, 12, 13]]) {
      if (id === 'scapular-pull-up' && boxSpec) {
        // Toe-assisted scapular pull-up: keep relaxed hanging sneaker toes resting cleanly atop the 19u step box
        const minBoxAnkY = (boxSpec.topY + 11.4) * RIG_SCALE;
        if (ankleTargets[side].y < minBoxAnkY) {
          ankleTargets[side].y = minBoxAnkY;
        }
        continue;
      }
      const wFlatFloor = Math.min(
        smoothstep(14.0 * RIG_SCALE, 6.5 * RIG_SCALE, j[anIdx].y),
        smoothstep(14.5 * RIG_SCALE, 7.0 * RIG_SCALE, j[toIdx].y),
      );
      const shinVec = j[anIdx].clone().sub(j[knIdx]);
      const shinDownY = shinVec.lengthSq() > 1e-6 ? shinVec.y / shinVec.length() : -1;
      // Heel-on-floor dorsiflexed poses (e.g. box-dip, bench-dip, tibialis-raise): heel rests on floor while toes point up
      // (Exclude pulley-cable-row whose soles brace vertically against the x=52 footplate!)
      const wHeelFloor = id === 'pulley-cable-row' ? 0 : (
        smoothstep(9.5 * RIG_SCALE, 5.5 * RIG_SCALE, j[anIdx].y) *
        smoothstep(-0.40, -0.65, shinDownY) *
        smoothstep(2.0 * RIG_SCALE, 5.5 * RIG_SCALE, j[toIdx].y - j[anIdx].y)
      );
      const wFloor = 1 - (1 - wFlatFloor) * (1 - wHeelFloor);
      const uprightW = smoothstep(-0.62, -0.80, shinDownY) * uprightTorsoW;
      const wBallStand = smoothstep(8.2 * RIG_SCALE, 5.8 * RIG_SCALE, j[toIdx].y) *
        smoothstep(soleY + 1.0 * RIG_SCALE, soleY + 4.0 * RIG_SCALE, j[anIdx].y) *
        smoothstep(22.0 * RIG_SCALE, 16.5 * RIG_SCALE, j[anIdx].y) *
        uprightW;
      const wGround = 1 - (1 - wFloor) * (1 - wBallStand);
      // Prone plank / push-up / mountain-climber tiptoe grounding:
      // recipes store ankle at ~17.5-18.5u while vertical sneaker toe length is ~14.0u, leaving toes hovering 3-4u.
      const proneChestW = smoothstep(-0.15, -0.45, cf.y) * smoothstep(-0.35, -0.05, spineUp.y);
      const wProneTiptoe = proneChestW *
        smoothstep(10.0 * RIG_SCALE, 5.5 * RIG_SCALE, j[toIdx].y) *
        smoothstep(6.5 * RIG_SCALE, 9.5 * RIG_SCALE, j[anIdx].y - j[toIdx].y) *
        smoothstep(26.0 * RIG_SCALE, 17.5 * RIG_SCALE, j[anIdx].y) *
        (1 - wGround);
      const proneTiptoeAnkleY = footBoneLen * 0.96 + ((id === 'forearm-plank' || id === 'hardstyle-plank') ? 3.6 : 4.4) * RIG_SCALE; // upright sneaker ball/toe tip rests cleanly in [0, 3.5u]
      const wAnyFloor = wGround + wProneTiptoe;
      footProneTiptoeW[side] = wProneTiptoe;
      if (wAnyFloor > 1e-4) {
        // Horizontal/sideways shins (e.g. 90-to-90, quadrupeds, prone) rest on the side/instep (~3.0u)
        // rather than upright sole height (soleY ≈ 6.55u), matching uprightShinW in the foot pitch solver.
        const shinUprightW = smoothstep(-0.22, -0.48, shinDownY);
        const effSoleY = 3.0 * RIG_SCALE + (soleY - 3.0 * RIG_SCALE) * shinUprightW;
        let tgtGround = Math.max(j[anIdx].y, effSoleY);
        if (wBallStand > 1e-4 && tgtGround > maxBallAnkleY) {
          tgtGround += (maxBallAnkleY - tgtGround) * wBallStand;
        }
        const tgtTiptoe = Math.min(j[anIdx].y, proneTiptoeAnkleY);
        ankleTargets[side].y = j[anIdx].y
          + (tgtGround - j[anIdx].y) * wGround
          + (tgtTiptoe - j[anIdx].y) * wProneTiptoe;
        footGroundW[side] = wGround;
        footSurfaceY[side] = 0;
      } else if (id === 'bulgarian-split-squat' || id === 'high-step-up') {
        const minAnk = footBoxTop - 2.0 * RIG_SCALE;
        const maxAnk = footBoxTop + 9.5 * RIG_SCALE;
        const wBox = smoothstep(minAnk, minAnk + 3.0 * RIG_SCALE, j[anIdx].y) *
          smoothstep(maxAnk + 3.0 * RIG_SCALE, maxAnk, j[anIdx].y);
        if (wBox > 1e-4) {
          const tgtY = Math.max(j[anIdx].y, footBoxTop + soleY);
          ankleTargets[side].y = j[anIdx].y + (tgtY - j[anIdx].y) * wBox;
          footGroundW[side] = wBox;
          footSurfaceY[side] = footBoxTop;
        }
      } else if ((id === 'box-step-up' || id === 'box-bulgarian-split-squat' || id === 'box-jump' || id === 'box-depth-drop' || id === 'box-lateral-step-over') && boxSpec) {
        const marginXZ = 2.5 * RIG_SCALE;
        const dxBox = Math.abs(j[anIdx].x - boxSpec.pos[0] * RIG_SCALE) - boxSpec.radii[0] * RIG_SCALE;
        const dzBox = Math.abs(j[anIdx].z - boxSpec.pos[2] * RIG_SCALE) - boxSpec.radii[2] * RIG_SCALE;
        const wXZ = smoothstep(marginXZ, -marginXZ, dxBox) * smoothstep(marginXZ, -marginXZ, dzBox);
        const minAnk = footBoxTop - 2.0 * RIG_SCALE;
        const maxAnk = footBoxTop + 9.5 * RIG_SCALE;
        const wBox = smoothstep(minAnk, minAnk + 3.0 * RIG_SCALE, j[anIdx].y) *
          smoothstep(maxAnk + 3.0 * RIG_SCALE, maxAnk, j[anIdx].y) * wXZ;
        if (wBox > 1e-4) {
          const tgtY = Math.max(j[anIdx].y, footBoxTop + soleY);
          ankleTargets[side].y = j[anIdx].y + (tgtY - j[anIdx].y) * wBox;
          footGroundW[side] = wBox;
          footSurfaceY[side] = footBoxTop;
        }
      } else if (id === 'copenhagen-plank') {
        const wBox = smoothstep(23.5 * RIG_SCALE, 27.5 * RIG_SCALE, j[anIdx].y);
        if (wBox > 1e-4) {
          const tgtY = Math.max(j[anIdx].y, footBoxTop + 4.8 * RIG_SCALE);
          ankleTargets[side].y = j[anIdx].y + (tgtY - j[anIdx].y) * wBox;
          footGroundW[side] = wBox;
          footSurfaceY[side] = footBoxTop;
        }
      }
    }
  }

  // Compute per-hand grip targets & orientations
  const isAlt = Boolean(alt);
  const handTargets = {
    Right: { wrist: null, fingerDir: null, palmNormal: null, gripPos: null, anchored: false, anchorW: 0 },
    Left: { wrist: null, fingerDir: null, palmNormal: null, gripPos: null, anchored: false, anchorW: 0 },
  };

  const armScale = ((metrics?.armL1 ?? 0.2616) + (metrics?.armL2 ?? 0.2662)) / (48.0 * RIG_SCALE);
  const palmCenterDist = metrics?.palmOffset ?? (7.17 * RIG_SCALE);
  const holdSpecs = BOARD_HOLD_SPECS[id] || BOARD_HOLD_SPECS['board-hang'];
  const activeHolds = (isAlt && id === 'bm-offset-hang')
    ? holdSpecs.map(([hx, hy, hz, rx, ry, rz, col]) => [-hx, hy, hz, rx, ry, rz, col])
    : holdSpecs;

  const spineHoriz = new THREE.Vector3(shoulders.x - hips.x, 0, shoulders.z - hips.z);
  const cfHoriz = new THREE.Vector3(cf.x, 0, cf.z);

  for (const [side, shIdx, elIdx, wrIdx] of [['Right', 0, 1, 2], ['Left', 3, 4, 5]]) {
    const ht = handTargets[side];
    const otherWrIdx = side === 'Right' ? 5 : 2;
    const wr = j[wrIdx];

    if (boardHangs.has(id)) {
      const isActive = id !== 'bm-one-arm-hang' || wr.y > 120 * RIG_SCALE;
      if (isActive) {
        let hold = activeHolds[0];
        if (activeHolds.length > 1) {
          hold = (wr.x * activeHolds[0][0] >= 0) ? activeHolds[0] : activeHolds[1];
        }
        const hy = hold[1];
        const wa = (getNativeMotion3D(id)?.gripDetail?.wristAngle ?? 0) * Math.PI / 180;
        const fDir = new THREE.Vector3(0, Math.cos(wa), Math.sin(wa)).normalize();
        const pNorm = new THREE.Vector3(0, -Math.sin(wa), -Math.cos(wa)).normalize();
        // Keep MCPs (Middle1) proud of z=14.2 slab so curled fingers land cleanly on hold edge z=14.3..15.2
        const gPt = new THREE.Vector3(
          wr.x,
          (id === 'bm-sloper-hang' ? 151.5 : hy - 1.2) * RIG_SCALE,
          (id === 'bm-sloper-hang' ? 19.6 : 20.6) * RIG_SCALE,
        );
        const gDist = (id === 'bm-sloper-hang' ? 6.2 : 6.4) * RIG_SCALE;
        const pPad = (id === 'bm-sloper-hang' ? 2.2 : 1.2) * RIG_SCALE;
        ht.gripPos = gPt;
        ht.fingerDir = fDir;
        ht.palmNormal = pNorm;
        ht.wrist = gPt.clone().addScaledVector(fDir, -gDist).addScaledVector(pNorm, -pPad);
        ht.anchorW = 1;
        ht.anchored = true;
      }
    } else if (pullups.has(id)) {
      const anchorW = id === 'alternating-one-arm-hang'
        ? smoothstep(115 * RIG_SCALE, 138 * RIG_SCALE, wr.y)
        : 1;
      if (anchorW > 1e-4) {
        const fDir = new THREE.Vector3(0, 1, 0);
        const pNorm = new THREE.Vector3(0, 0, id === 'chin-up' ? -1 : 1);
        const gPt = new THREE.Vector3(wr.x, 145 * RIG_SCALE, 9 * RIG_SCALE);
        ht.gripPos = gPt;
        ht.fingerDir = fDir;
        ht.palmNormal = pNorm;
        ht.wrist = gPt.clone().addScaledVector(fDir, -7.8 * RIG_SCALE).addScaledVector(pNorm, -2.2 * RIG_SCALE);
        ht.anchorW = anchorW;
        ht.anchored = anchorW > 0.5;
      }
    } else if (id === 'bar-dip') {
      const s = side === 'Left' ? 1 : -1;
      const fDir = new THREE.Vector3(0.55 * s, -0.835, 0).normalize();
      const pNorm = new THREE.Vector3(-0.835 * s, -0.55, 0).normalize();
      const gPt = new THREE.Vector3(22 * s * RIG_SCALE, 100 * RIG_SCALE, wr.z);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -5.8 * RIG_SCALE).addScaledVector(pNorm, -2.2 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'bench-dip') {
      const fDir = new THREE.Vector3(0.85, -0.52, 0).normalize();
      const pNorm = new THREE.Vector3(0, -1, 0);
      const gPt = new THREE.Vector3(33.5 * RIG_SCALE, 39.8 * RIG_SCALE, (side === 'Left' ? -13.0 : 13.0) * RIG_SCALE);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -palmCenterDist).addScaledVector(pNorm, -2.5 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'box-dip') {
      const fDir = new THREE.Vector3(0.96, -0.28, 0).normalize();
      const pNorm = new THREE.Vector3(0, -1, 0);
      const gPt = new THREE.Vector3(16.0 * RIG_SCALE, 42.4 * RIG_SCALE, (side === 'Left' ? -13.0 : 13.0) * RIG_SCALE);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -palmCenterDist).addScaledVector(pNorm, -2.2 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'box-incline-push-up') {
      const fDir = new THREE.Vector3(1, 0, 0);
      const pNorm = new THREE.Vector3(0, -1, 0);
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = new THREE.Vector3(wr.x, Math.max(wr.y, 50.6 * RIG_SCALE), wr.z);
      ht.gripPos = ht.wrist.clone().addScaledVector(fDir, palmCenterDist);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'bench-dragon-flag') {
      const fDir = new THREE.Vector3(0, -1, 0);
      const pNorm = new THREE.Vector3(0, 0, side === 'Left' ? 1 : -1);
      const gPt = new THREE.Vector3(-60 * RIG_SCALE, 38.0 * RIG_SCALE, (side === 'Left' ? -17.6 : 17.6) * RIG_SCALE);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -5.0 * RIG_SCALE).addScaledVector(pNorm, -2.5 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'bench-reverse-crunch') {
      const fDir = new THREE.Vector3(-0.57, -0.82, 0).normalize();
      const pNorm = new THREE.Vector3(0, 0, side === 'Left' ? 1 : -1);
      const gPt = new THREE.Vector3(-52 * RIG_SCALE, 68.5 * RIG_SCALE, (side === 'Left' ? -16.8 : 16.8) * RIG_SCALE);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -5.0 * RIG_SCALE).addScaledVector(pNorm, -2.5 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'bench-hip-thrust') {
      // Hands grip the bench edges alongside the torso/hips (x=-16..-10, within pad [-62, 34]) with elbows
      // cleanly above the y=37.5 pad (minElbY ≈ 43u) and neutral anatomical shoulder rotation (<= 95°).
      const fDir = new THREE.Vector3(-1, 0, 0);
      const pNorm = new THREE.Vector3(0, -1, 0);
      const gPt = new THREE.Vector3(-16.0 * RIG_SCALE, 38.52 * RIG_SCALE, (side === 'Left' ? -12.5 : 12.5) * RIG_SCALE);
      const palmClear = metrics?.palmHalfThick ?? (2.5 * RIG_SCALE);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -6.0 * RIG_SCALE).addScaledVector(pNorm, -palmClear);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (plateSet.has(id)) {
      const plateCtr = (id === 'plate-sit-up' && extra?.prop) ? toVec(extra.prop) : j[2].clone().lerp(j[5], 0.5);
      const sideAxis = j[5].clone().sub(j[2]);
      if (sideAxis.lengthSq() < 1e-6) sideAxis.set(0, 0, -1);
      else sideAxis.normalize();
      const toEdge = sideAxis.clone().multiplyScalar(side === 'Left' ? 1 : -1);
      const alongRim = plateCtr.clone().sub(j[elIdx]);
      alongRim.addScaledVector(toEdge, -alongRim.dot(toEdge));
      if (alongRim.lengthSq() < 1e-5) alongRim.copy(plateCtr).sub(j[elIdx]).addScaledVector(toEdge, -plateCtr.clone().sub(j[elIdx]).dot(toEdge));
      if (alongRim.lengthSq() < 1e-5) alongRim.set(0, 1, 0);
      alongRim.normalize();
      const fDir = alongRim;
      const pNorm = toEdge.clone().negate();
      const gPt = plateCtr.clone().addScaledVector(toEdge, 10.8 * RIG_SCALE);
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -palmCenterDist).addScaledVector(pNorm, -1.6 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (id === 'dumbbell-crunch') {
      const propV = extra?.prop ? toVec(extra.prop) : j[2].clone().lerp(j[5], 0.5);
      const elMid = j[1].clone().lerp(j[4], 0.5);
      const fDir = new THREE.Vector3(propV.x - elMid.x, propV.y - elMid.y, 0);
      if (fDir.lengthSq() < 1e-6) fDir.set(0, 1, 0);
      else fDir.normalize();
      const pNorm = new THREE.Vector3(fDir.y, -fDir.x, 0).normalize();
      const gPt = propV.clone().add(new THREE.Vector3(0, 0, (side === 'Left' ? -5.5 : 5.5) * RIG_SCALE));
      ht.gripPos = gPt;
      ht.fingerDir = fDir;
      ht.palmNormal = pNorm;
      ht.wrist = gPt.clone().addScaledVector(fDir, -palmCenterDist).addScaledVector(pNorm, -2.2 * RIG_SCALE);
      ht.anchorW = 1;
      ht.anchored = true;
    } else if (pinchDrills.has(id) && extra?.prop) {
      const propV = toVec(extra.prop);
      const dSelf = wr.distanceTo(propV);
      const dOther = j[otherWrIdx].distanceTo(propV);
      const isActiveSide = dSelf < dOther - 1e-4 || (Math.abs(dSelf - dOther) <= 1e-4 && side === 'Right');
      const pinchW = isActiveSide ? smoothstep(18 * RIG_SCALE, 10 * RIG_SCALE, dSelf) : 0;
      if (pinchW > 1e-4) {
        const s = side === 'Left' ? 1 : -1;
        const a = 78 * Math.PI / 180;
        const fDir = new THREE.Vector3(0, -1, 0);
        const pNorm = new THREE.Vector3(-s * Math.sin(a), 0, -Math.cos(a)).normalize();
        const wristP = propV.clone().add(new THREE.Vector3(s * 3.5 * RIG_SCALE, 8.2 * RIG_SCALE, -2.2 * RIG_SCALE));
        ht.wrist = wristP;
        ht.gripPos = wristP.clone().addScaledVector(fDir, palmCenterDist);
        ht.fingerDir = fDir;
        ht.palmNormal = pNorm;
        ht.anchorW = pinchW;
        ht.anchored = pinchW > 0.5;
      }
    } else if (id === 'wall-lat-stretch') {
      const useLeft = isAlt || j[5].x > 30 * RIG_SCALE;
      const isWallSide = (side === 'Left' && useLeft) || (side === 'Right' && !useLeft);
      if (isWallSide) {
        const pNorm = new THREE.Vector3(side === 'Left' ? 1 : -1, 0, 0);
        const fDir = new THREE.Vector3(0, 1, 0);
        const gPt = new THREE.Vector3((side === 'Left' ? 42.4 : -42.4) * RIG_SCALE, wr.y, wr.z);
        ht.gripPos = gPt;
        ht.fingerDir = fDir;
        ht.palmNormal = pNorm;
        ht.wrist = gPt.clone().addScaledVector(fDir, -6.0 * RIG_SCALE).addScaledVector(pNorm, -1.6 * RIG_SCALE);
        ht.anchorW = 1;
        ht.anchored = true;
      }
    } else if (wallDrills.has(id)) {
      const anchorW = smoothstep(13.5 * RIG_SCALE, 8.5 * RIG_SCALE, wr.y);
      if (anchorW > 1e-4) {
        const fDir = id === 'wall-handstand-shift'
          ? new THREE.Vector3(side === 'Left' ? -0.60 : 0.60, 0, 0.80).normalize()
          : new THREE.Vector3(-1, 0, 0);
        const pNorm = new THREE.Vector3(0, -1, 0);
        ht.fingerDir = fDir;
        ht.palmNormal = pNorm;
        ht.wrist = new THREE.Vector3(wr.x, Math.max(wr.y, 2.6 * RIG_SCALE), wr.z);
        ht.gripPos = ht.wrist.clone().addScaledVector(fDir, palmCenterDist);
        ht.anchorW = anchorW;
        ht.anchored = anchorW > 0.5;
      }
    } else if (floorPlantSet.has(id)) {
      const hi = id === 'open-book' ? 10.0 : id === 'handstand-step' ? 38.0 : 26.0;
      const lo = 5.5;
      const anchorW = smoothstep(hi * RIG_SCALE, lo * RIG_SCALE, wr.y);
      if (anchorW > 1e-4) {
        const isForearmPlank = id === 'forearm-plank' || id === 'hardstyle-plank';
        const isSideForearm = (id === 'side-plank' || id === 'copenhagen-plank') && j[elIdx].y <= 9.0 * RIG_SCALE;
        const sideSign = side === 'Left' ? 1 : -1;
        const isOpenBookBottom = id === 'open-book' && side === (isAlt ? 'Left' : 'Right');
        const isOpenBookFar = id === 'open-book' && !isOpenBookBottom && wr.z < 0;
        const pNorm = isForearmPlank
          ? new THREE.Vector3(0, 0, sideSign)
          : (isOpenBookBottom || isOpenBookFar)
            ? new THREE.Vector3(0, 1, 0)
            : new THREE.Vector3(0, -1, 0);
        const horizEl = new THREE.Vector3(wr.x - j[elIdx].x, 0, wr.z - j[elIdx].z);
        let fDir;
        if (id === 'forearm-stretch') {
          fDir = spineHoriz.lengthSq() > 1e-4 ? spineHoriz.clone().normalize().negate() : new THREE.Vector3(-1, 0, 0);
        } else if (id === 'l-sit-hold') {
          fDir = new THREE.Vector3(1, 0, 0);
        } else if (id === 'calf-roll') {
          fDir = new THREE.Vector3(-0.70, 0, side === 'Left' ? -0.71 : 0.71).normalize();
        } else if (id === 'table-twist') {
          fDir = new THREE.Vector3(-0.35, 0, side === 'Left' ? -0.94 : 0.94).normalize();
        } else if (id === 'archer-push-up') {
          fDir = new THREE.Vector3(side === 'Left' ? 0.72 : -0.72, 0, 0.69).normalize();
        } else if (id === 'pseudo-planche-push-up') {
          fDir = new THREE.Vector3(-0.15, 0, side === 'Left' ? -0.988 : 0.988).normalize();
        } else if (id === 'handstand-step') {
          fDir = new THREE.Vector3(0.92, 0, side === 'Left' ? -0.39 : 0.39).normalize();
        } else if ((isSideForearm || id === 'single-leg-bridge' || id === 'banded-glute-bridge' || id === 'hamstring-walkout' || id === 'open-book' || id === 'lunge-and-reach' || id === 'scorpions') && horizEl.lengthSq() > 1e-4) {
          fDir = horizEl.normalize();
        } else if (spineHoriz.lengthSq() > 1e-4) {
          fDir = spineHoriz.clone().normalize();
        } else if (cfHoriz.lengthSq() > 1e-4) {
          fDir = cfHoriz.clone().normalize();
        } else {
          fDir = new THREE.Vector3(1, 0, 0);
        }
        ht.fingerDir = fDir;
        ht.palmNormal = pNorm;
        if (isForearmPlank) {
          const maxFore = (metrics?.armL2 ?? 0.2662) * 0.96;
          ht.wrist = new THREE.Vector3(Math.min(wr.x, j[elIdx].x + maxFore), 5.5 * RIG_SCALE, wr.z);
        } else if (isSideForearm) {
          const maxFore = (metrics?.armL2 ?? 0.2662) * 0.96;
          const foreOff = new THREE.Vector3(wr.x - j[elIdx].x, 0, wr.z - j[elIdx].z);
          if (foreOff.length() > maxFore) foreOff.setLength(maxFore);
          ht.wrist = new THREE.Vector3(j[elIdx].x + foreOff.x, Math.max(wr.y, 3.6 * RIG_SCALE), j[elIdx].z + foreOff.z);
        } else {
          // Seat floor-planted palms cleanly to thenar/palm-sole thickness (~2.50u; 2.68u on non-floor-clamped box-decline)
          const palmSeatY = id === 'box-decline-push-up'
            ? 2.68 * RIG_SCALE
            : (id === 'pike-push-up' || id === 'pike-shoulder-tap' || id === 'handstand-step')
              ? 2.55 * RIG_SCALE
              : 2.50 * RIG_SCALE;
          const seatW = id === 'handstand-step'
            ? 0
            : ((id === 'calf-roll' || id === 'hip-compression')
              ? smoothstep(16.0 * RIG_SCALE, 11.8 * RIG_SCALE, wr.y)
              : smoothstep(12.5 * RIG_SCALE, 5.2 * RIG_SCALE, wr.y));
          const seatedY = wr.y + (palmSeatY - wr.y) * seatW;
          ht.wrist = new THREE.Vector3(wr.x, Math.max(seatedY, palmSeatY), wr.z);
        }
        ht.gripPos = ht.wrist.clone().addScaledVector(fDir, palmCenterDist);
        ht.anchorW = anchorW;
        ht.anchored = anchorW > 0.5;
      }
    } else if (id === 'kb-row' && side === 'Left') {
      ht.fingerDir = new THREE.Vector3(1, 0, 0);
      ht.palmNormal = new THREE.Vector3(0, -1, 0);
      ht.wrist = wr.clone();
      ht.gripPos = wr.clone();
      ht.anchorW = 1;
      ht.anchored = true;
    }
  }

  // 2-constraint (hips, shoulders) torso relaxation (smoothly weighted & symmetric L/R)
  const hToS = metrics?.hipsToShoulder ?? 0.3739;
  const hToU = metrics?.hipsToUpLeg ?? -0.0634;
  // Dip support drills support bodyweight through the hands/shoulders; anchor torso from recipe
  // shoulders so Mixamo shoulders/head stay at true height above the bars/bench/box instead of dropping -13u.
  const isDipSupport = id === 'bar-dip' || id === 'bench-dip' || id === 'box-dip';
  const isBenchEx = benchFlat.has(id) || benchIncline.has(id) || benchDecline.has(id);
  let hpCtr = isDipSupport ? shoulders.clone().addScaledVector(spineUp, -hToS) : hips.clone();
  const footAssistW = Math.max(footGroundW.Right, footGroundW.Left);
  const isSeatedFloor = id === '90-to-90' || id === 'band-row' || id === 'l-sit-hold' || id === 'calf-roll' || id === 'hip-compression' || id === 'assisted-stand-up';
  const legSpan = (metrics?.legL1 ?? 0.4169) + (metrics?.legL2 ?? 0.4184);
  const recLegR = j[6].distanceTo(j[8]);
  const recLegL = j[10].distanceTo(j[12]);
  const isUnilateralStraight = id === 'scorpions' || id === 'single-leg-bridge' || id === 'side-lying-hip-abduction'
    || id === 'supine-side-stretch' || id === 'single-leg-deadlift' || id === 'high-knee-sprint'
    || id === 'pistol-squat' || id === 'standing-knee-hug' || id === 'single-leg-calf-hold'
    || id === 'single-leg-pogo' || id === 'worlds-greatest-stretch' || id === 'standing-cross-crunch'
    || id === 'mountain-climber-sprint' || id === 'slow-mountain-climber' || id === 'bicycle-crunch';
  if (!isHanging && !isDipSupport && !isSeatedFloor && !isBenchEx && !pinchDrills.has(id) && id !== 'side-plank' && id !== 'copenhagen-plank') {
    const refRecLeg = isUnilateralStraight ? Math.max(recLegR, recLegL) : Math.min(recLegR, recLegL);
    const straightW = smoothstep(0.88 * legSpan, 0.998 * legSpan, refRecLeg);
    // Upright/hinged standing feet lift from 4.8u -> soleY (~6.6u) AND Mixamo UpLeg sits |hToU| (~5.07u) below Hips.
    // Also restore the ~1.8u recipe-to-Mixamo leg span delta (65u -> 66.8u) when recipe knees are straight!
    const uprightStandW = smoothstep(0.20, 0.45, spineUp.y) * footAssistW;
    const baseSocketComp = uprightStandW * 0.45;
    const socketComp = Math.max(baseSocketComp, straightW);
    const spanW = smoothstep(0.94 * legSpan, 0.975 * legSpan, refRecLeg);
    const spanGap = Math.max(0, legSpan * 0.992 - refRecLeg) * spanW;
    if (socketComp > 1e-4) {
      // Restore full |hToU| socket offset (plus recipe-to-Mixamo straight-leg span delta on prone/plank/cobra poses!)
      const proneSpan = (1 - uprightStandW) * spanGap * 0.85 * straightW;
      hpCtr.addScaledVector(spineUp, Math.abs(hToU) * socketComp + proneSpan);
      if (id === 'diving-push-up' || id === 'down-dog-to-cobra' || id === 'cobra-stretch') {
        const cobraHoriz = new THREE.Vector3(spineUp.x, 0, spineUp.z);
        if (cobraHoriz.lengthSq() > 1e-4) {
          hpCtr.addScaledVector(cobraHoriz.normalize(), 2.2 * RIG_SCALE * straightW);
        }
      }
    }
    if (uprightStandW > 1e-4 && straightW > 1e-4) {
      const soleLiftR = Math.max(0, ankleTargets.Right.y - j[8].y) * footGroundW.Right;
      const soleLiftL = Math.max(0, ankleTargets.Left.y - j[12].y) * footGroundW.Left;
      const soleLift = Math.max(soleLiftR, soleLiftL);
      hpCtr.y += (soleLift + spanGap * 0.65) * uprightStandW * straightW;
    }
  } else if (footAssistW > 1e-4 && !isHanging && !isDipSupport && !isSeatedFloor && !supine.has(id) && !isBenchEx && id !== 'side-plank' && id !== 'copenhagen-plank' && spineUp.y > 0.2) {
    hpCtr.addScaledVector(spineUp, Math.abs(hToU) * 0.45 * footAssistW);
  }
  const seatedHipMin = (metrics?.seatedHipClear ?? 0.126) + 0.25 * RIG_SCALE;
  const supineHipMin = (metrics?.supineHipClear ?? 0.094) + 0.25 * RIG_SCALE;
  const sitUpBlend = smoothstep(0.18, 0.48, spineUp.y);
  const dynamicSupineHipMin = supineHipMin + (seatedHipMin - supineHipMin) * sitUpBlend;
  const floorRestMinHipY = (id === 'l-sit-hold')
    ? seatedHipMin
    : (id === 'band-row' || id === '90-to-90' || id === 'assisted-stand-up' || id === 'calf-roll' || id === 'hip-compression')
      ? seatedHipMin
      : (id === 'plate-sit-up' || id === 'dumbbell-crunch' || id === 'v-up' || id === 'tuck-hollow-hold' || id === 'hollow-body-hold')
        ? dynamicSupineHipMin
        : (supine.has(id) || prone.has(id) || id === 'ground-superman' || id === 'cobra-stretch' || id === 'side-lying-hip-abduction' || id === 'supine-side-stretch' || id === 'hip-flexor-stretch')
          ? supineHipMin
          : (id === 'childs-pose')
            ? 12.5 * RIG_SCALE
            : 0;
  if (floorRestMinHipY > 0) {
    hpCtr.y = Math.max(hpCtr.y, floorRestMinHipY);
  }
  if (id === 'calf-roll' || id === 'hip-compression') {
    hpCtr.y = Math.min(hpCtr.y, seatedHipMin + 1.8 * RIG_SCALE);
  }
  const lsLiftW = id === 'l-sit-hold' ? smoothstep(11.0 * RIG_SCALE, 14.5 * RIG_SCALE, hips.y) : 0;
  const lsDepressShift = 0.042 * lsLiftW + (id === 'calf-roll' ? 0.048 : 0) + (id === 'hip-compression' ? 0.032 : 0) + (id === 'box-dip' ? 0.028 : 0); // downward scapular depression lowers Arm relative to Hips during L-sit / seated calf-roll / hip-compression / box-dip support
  let shCtr = hpCtr.clone().addScaledVector(spineUp, hToS - lsDepressShift);
  const maxArm = ((metrics?.armL1 ?? 0.2616) + (metrics?.armL2 ?? 0.2662))
    * (id === 'burpee' ? (0.99 - 0.048 * smoothstep(12.0 * RIG_SCALE, 5.0 * RIG_SCALE, Math.min(j[2].y, j[5].y))) : 0.99);
  const maxLeg = ((metrics?.legL1 ?? 0.4169) + (metrics?.legL2 ?? 0.4184))
    * ((id === 'diving-push-up' || id === 'down-dog-to-cobra' || id === 'cobra-stretch') ? 0.997 : 0.99);

  // Symmetric Left+Right reach relaxation (prevents sequential Right-before-Left X drift on wide symmetric reaches/hangs)
  for (let iter = 0; iter < 10; iter++) {
    const armPull = new THREE.Vector3();
    let armPullCount = 0;
    for (const [side, shIdx] of [['Right', 0], ['Left', 3]]) {
      const ht = handTargets[side];
      if (ht.anchorW <= 1e-4 || !ht.wrist) continue;
      const shOff = j[shIdx].clone().sub(shoulders);
      const shP = shCtr.clone().add(shOff);
      const d = shP.distanceTo(ht.wrist);
      if (d > maxArm && d > 1e-6) {
        armPull.addScaledVector(ht.wrist.clone().sub(shP), ((d - maxArm) / d) * ht.anchorW);
        armPullCount += 1;
      }
    }
    if (armPullCount > 0) {
      shCtr.addScaledVector(armPull, 1 / armPullCount);
    }
    hpCtr.copy(shCtr).addScaledVector(spineUp, -(hToS - lsDepressShift));
    if (floorRestMinHipY > 0) hpCtr.y = Math.max(hpCtr.y, floorRestMinHipY);

    const legPull = new THREE.Vector3();
    let legPullCount = 0;
    for (const [side, hipIdx] of [['Right', 6], ['Left', 10]]) {
      const gw = isBoardFeetAssisted ? 1 : footGroundW[side];
      if (gw <= 1e-4) continue;
      const hpOff = j[hipIdx].clone().sub(hips);
      const upP = hpCtr.clone().addScaledVector(spineUp, hToU).add(hpOff);
      const d = upP.distanceTo(ankleTargets[side]);
      if (d > maxLeg && d > 1e-6) {
        legPull.addScaledVector(ankleTargets[side].clone().sub(upP), ((d - maxLeg) / d) * gw);
        legPullCount += 1;
      }
    }
    if (legPullCount > 0) {
      hpCtr.addScaledVector(legPull, 1 / legPullCount);
    }
    if (floorRestMinHipY > 0) hpCtr.y = Math.max(hpCtr.y, floorRestMinHipY);
    shCtr.copy(hpCtr).addScaledVector(spineUp, hToS - lsDepressShift);
  }
  if (id === 'forearm-plank' || id === 'hardstyle-plank') {
    const minElbShY = 4.6 * RIG_SCALE + (metrics?.armL1 ?? 0.2616) * 0.85;
    const maxElbShY = 5.5 * RIG_SCALE + (metrics?.armL1 ?? 0.2616) * 0.92;
    shCtr.y = clamp(shCtr.y, minElbShY, maxElbShY);
    hpCtr.copy(shCtr).addScaledVector(spineUp, -hToS);
  } else if (id === 'side-plank' || id === 'copenhagen-plank') {
    // Lower torso slightly if Mixamo's bottom shoulder sits higher than armL1 above the mat (y=4.8u),
    // ensuring the supporting forearm elbow rests solidly on the mat (jointY <= 6.5u, meshY <= 3.5u)!
    const shHalfWidth = (metrics?.shoulderWidth ?? 0.29) * 0.5;
    const maxBotShY = 4.8 * RIG_SCALE + (metrics?.armL1 ?? 0.2616) * 0.84;
    const maxShCtrY = maxBotShY + shHalfWidth * 0.72;
    if (shCtr.y > maxShCtrY) {
      const dropY = shCtr.y - maxShCtrY;
      shCtr.y -= dropY;
      hpCtr.y -= dropY * 0.65;
    }
  }

  // Reset root & bones
  rigRoot.position.set(0, 0, 0);
  for (const [bname, b] of Object.entries(bones)) {
    if (rest[bname]) b.quaternion.copy(rest[bname].localQ);
  }
  const hipsBone = bones['mixamorig:Hips'];
  if (hipsBone) {
    hipsBone.position.set(0, 0, 0);
    rigRoot.updateMatrixWorld(true);
    const curWorldHips = new THREE.Vector3();
    hipsBone.getWorldPosition(curWorldHips);
    const delta = hpCtr.clone().sub(curWorldHips);
    if (hipsBone.parent) {
      const parScale = new THREE.Vector3();
      hipsBone.parent.getWorldScale(parScale);
      hipsBone.position.set(
        delta.x / (parScale.x || 1),
        delta.y / (parScale.y || 1),
        delta.z / (parScale.z || 1),
      );
    }
  }
  rigRoot.updateMatrixWorld(true);

  // Progressive angular spine twist from pelvisFwd -> cf around spineUp (clamped to physiological ±80°, zero lerp collapse)
  const headUp = head.clone().sub(shoulders);
  if (headUp.lengthSq() < 1e-6) headUp.copy(spineUp);
  const headUnit = headUp.clone().normalize();
  const pFwdProj = pelvisFwd.clone().addScaledVector(spineUp, -pelvisFwd.dot(spineUp));
  const cfProj = cf.clone().addScaledVector(spineUp, -cf.dot(spineUp));
  if (pFwdProj.lengthSq() > 1e-6 && cfProj.lengthSq() > 1e-6) {
    pFwdProj.normalize();
    cfProj.normalize();
    const twistSin = new THREE.Vector3().crossVectors(pFwdProj, cfProj).dot(spineUp);
    const twistCos = clamp(pFwdProj.dot(cfProj), -1, 1);
    const maxSpineTwist = 80 * Math.PI / 180;
    const totalTwist = clamp(Math.atan2(twistSin, twistCos), -maxSpineTwist, maxSpineTwist);
    const fwdAt = (frac) => pFwdProj.clone().applyAxisAngle(spineUp, totalTwist * frac);

    // Optional gentle sagittal arch/round curve for dedicated spinal mobility & supine crunch drills
    let sagCurveRad = 0;
    let hipsSagFrac = 0;
    let spineSagFracs = [-0.25, 0.15, 0.65];
    const isSupineCrunch = id === 'bicycle-crunch';
    const sagAxis = new THREE.Vector3().crossVectors(spineUp, isSupineCrunch ? pFwdProj : cfProj);
    if (isSupineCrunch && sagAxis.lengthSq() > 1e-4) {
      sagAxis.normalize();
      const supineW = smoothstep(0.05, 0.45, pFwdProj.y) * (1 - smoothstep(0.70, 0.92, spineUp.y));
      sagCurveRad = (20 * Math.PI / 180) * supineW;
      hipsSagFrac = -0.50;
      spineSagFracs = [-0.15, 0.22, 0.65];
    } else if ((id === 'cat-cow' || id === 'cobra-stretch' || id === 'down-dog-to-cobra' || id === 'diving-push-up') && sagAxis.lengthSq() > 1e-4) {
      sagAxis.normalize();
      const headPitch = Math.atan2(headUnit.dot(cfProj), headUnit.dot(spineUp));
      sagCurveRad = clamp(headPitch * 0.35, -18 * Math.PI / 180, 18 * Math.PI / 180);
    }
    const dirAt = (frac) => Math.abs(sagCurveRad) > 1e-4
      ? spineUp.clone().applyAxisAngle(sagAxis, sagCurveRad * frac)
      : spineUp;

    aimMixamoBone(bones, rest, 'mixamorig:Hips', dirAt(hipsSagFrac), pFwdProj);
    aimMixamoBone(bones, rest, 'mixamorig:Spine', dirAt(spineSagFracs[0]), fwdAt(0.24));
    aimMixamoBone(bones, rest, 'mixamorig:Spine1', dirAt(spineSagFracs[1]), fwdAt(0.62));
    aimMixamoBone(bones, rest, 'mixamorig:Spine2', dirAt(spineSagFracs[2]), fwdAt(1.0));
  } else {
    aimMixamoBone(bones, rest, 'mixamorig:Hips', spineUp, pelvisFwd);
    aimMixamoBone(bones, rest, 'mixamorig:Spine', spineUp, cf);
    aimMixamoBone(bones, rest, 'mixamorig:Spine1', spineUp, cf);
    aimMixamoBone(bones, rest, 'mixamorig:Spine2', spineUp, cf);
  }

  const spine2B = bones['mixamorig:Spine2'];
  const qSpine2 = new THREE.Quaternion();
  if (spine2B) spine2B.getWorldQuaternion(qSpine2);
  const spineLeft = spine2B
    ? new THREE.Vector3(1, 0, 0).applyQuaternion(qSpine2).normalize()
    : new THREE.Vector3().crossVectors(spineUp, cf).normalize();
  const sagPole = new THREE.Vector3().crossVectors(spineLeft, headUnit);
  const sagLen = sagPole.length();
  let fbHead = pelvisFwd.clone().addScaledVector(headUnit, -pelvisFwd.dot(headUnit));
  if (fbHead.lengthSq() < 1e-4) fbHead = new THREE.Vector3(0, 0, 1).addScaledVector(headUnit, -headUnit.z);
  if (fbHead.lengthSq() < 1e-4) fbHead = new THREE.Vector3(1, 0, 0);
  fbHead.normalize();
  const wSag = smoothstep(0.15, 0.45, sagLen);
  const headPole = sagLen > 1e-4 ? fbHead.clone().lerp(sagPole.divideScalar(sagLen), wSag).normalize() : fbHead;
  aimMixamoBone(bones, rest, 'mixamorig:Neck', headUp, headPole);
  aimMixamoBone(bones, rest, 'mixamorig:Head', headUp, headPole);

  // Clavicle shrug/reach + 2-bone IK arms + ForeArm pronation/supination + hand orientation
  const armL1 = metrics?.armL1 ?? 0.2616;
  const armL2 = metrics?.armL2 ?? 0.2662;
  const actualArmPos = new THREE.Vector3();
  const actualClavPos = new THREE.Vector3();
  const handGrips = {};

  for (const [side, shIdx, elIdx, wrIdx] of [['Right', 0, 1, 2], ['Left', 3, 4, 5]]) {
    const ht = handTargets[side];
    const clavB = bones[`mixamorig:${side}Shoulder`];
    const armB = bones[`mixamorig:${side}Arm`];
    if (clavB && armB) {
      clavB.getWorldPosition(actualClavPos);
      armB.getWorldPosition(actualArmPos);
      const baseClavDir = actualArmPos.clone().sub(actualClavPos).normalize();
      const wrFreeClav = actualArmPos.clone().add(j[wrIdx].clone().sub(j[shIdx]).multiplyScalar(armScale));
      const approxWrist = ht.wrist ? wrFreeClav.clone().lerp(ht.wrist, ht.anchorW) : wrFreeClav;
      const toW = approxWrist.clone().sub(actualArmPos);
      const toWLen = toW.length();
      const toWDir = toWLen > 1e-6 ? toW.clone().divideScalar(toWLen) : new THREE.Vector3();
      const rawShrug = Math.max(0, toWDir.dot(spineUp));
      // On scapular-pull-up, release upward shrug as chest rises (active scapular depression!)
      const scapPullScale = id === 'scapular-pull-up' ? smoothstep(maxArm * 0.88, maxArm * 0.99, toWLen) : 1;
      const shrug = rawShrug * scapPullScale;
      const shrugBlend = smoothstep(0.10, 0.35, shrug);
      // Anatomical downward scapular depression (~18-22°) for downward floor/bar/bench support drills
      const isDownSupport = id === 'l-sit-hold' || id === 'bar-dip' || id === 'bench-dip' || id === 'calf-roll' || id === 'hip-compression';
      const depressGate = id === 'l-sit-hold' ? lsLiftW : 1;
      const depress = isDownSupport ? Math.max(0, -toWDir.dot(spineUp)) * ht.anchorW * depressGate : 0;
      const depressBlend = smoothstep(0.45, 0.82, depress);
      // Natural forward scapular protraction when floor-anchored palms exceed full arm reach (capped <= 28°!)
      const reachNeed = (floorPlantSet.has(id) ? ht.anchorW : 0)
        * smoothstep(maxArm * 1.01, maxArm * 1.12, toWLen)
        * smoothstep(0.15, 0.55, toWDir.dot(cf));
      const blendW = Math.max(shrugBlend, reachNeed, depressBlend);
      if (blendW > 1e-4) {
        const restLocalQ = rest[`mixamorig:${side}Shoulder`]?.localQ;
        let clavTgt;
        if (depressBlend >= Math.max(shrugBlend, reachNeed)) {
          clavTgt = baseClavDir.clone().addScaledVector(spineUp, -0.38 * depressBlend).normalize();
        } else {
          const pullW = Math.max(shrugBlend * Math.min(0.30, shrug * 0.30), reachNeed * 0.34);
          clavTgt = baseClavDir.clone().lerp(approxWrist.clone().sub(actualClavPos).normalize(), pullW).normalize();
        }
        aimMixamoBone(bones, rest, `mixamorig:${side}Shoulder`, clavTgt, cf);
        if (restLocalQ) {
          const qAimed = clavB.quaternion.clone();
          if (blendW < 1 - 1e-4) {
            clavB.quaternion.copy(restLocalQ).slerp(qAimed, blendW);
          }
          // Hard anatomical clavicle cap (<= 28° from rest, preventing scapular-push-up 70° dislocation!)
          const maxClavRad = 28 * Math.PI / 180;
          const clavAng = 2 * Math.acos(clamp(Math.abs(restLocalQ.dot(clavB.quaternion)), 0, 1));
          if (clavAng > maxClavRad && clavAng > 1e-5) {
            const qCur = clavB.quaternion.clone();
            clavB.quaternion.copy(restLocalQ).slerp(qCur, maxClavRad / clavAng);
          }
          clavB.updateMatrixWorld(true);
        }
      }
    }

    if (armB) armB.getWorldPosition(actualArmPos);
    const wrFree = actualArmPos.clone().add(j[wrIdx].clone().sub(j[shIdx]).multiplyScalar(armScale));
    const wristTarget = ht.wrist ? wrFree.clone().lerp(ht.wrist, ht.anchorW) : wrFree;
    const poleFree = actualArmPos.clone().add(j[elIdx].clone().sub(j[shIdx]).multiplyScalar(armScale));
    const poleAnchored = ht.wrist
      ? j[elIdx].clone().add(wristTarget).sub(j[wrIdx]).lerp(j[elIdx], 0.5)
      : poleFree;
    const poleAncW = pinchDrills.has(id) ? 0 : ht.anchorW;
    const polePos = (ht.wrist && poleAncW > 1e-4) ? poleFree.clone().lerp(poleAnchored, poleAncW) : poleFree;
    if (id === 'forearm-plank' || id === 'hardstyle-plank') {
      polePos.set(j[elIdx].x, 5.5 * RIG_SCALE, j[elIdx].z);
    } else if (id === 'bench-hip-thrust') {
      // Natural supine bench-grip elbow pole (slightly down/outward so biceps face +Y with <= 105° shTw and 0u bench pen)
      polePos.set(8.0 * RIG_SCALE, 34.0 * RIG_SCALE, (side === 'Left' ? -24.0 : 24.0) * RIG_SCALE);
    } else if (id === 'calf-roll' || id === 'hip-compression') {
      // Keep seated floor support hands within vertical arm reach beside/behind hips so palms plant flat on the mat
      const dxReach = wristTarget.x - actualArmPos.x;
      const dyReach = actualArmPos.y - 2.5 * RIG_SCALE;
      const maxHoriz = Math.sqrt(Math.max(0, (armL1 + armL2) * (armL1 + armL2) * 0.96 - dyReach * dyReach));
      const curHoriz = Math.hypot(dxReach, wristTarget.z - actualArmPos.z);
      if (curHoriz > maxHoriz && curHoriz > 1e-5) {
        const sH = maxHoriz / curHoriz;
        wristTarget.x = actualArmPos.x + dxReach * sH;
        wristTarget.z = actualArmPos.z + (wristTarget.z - actualArmPos.z) * sH;
      }
      wristTarget.y = 2.5 * RIG_SCALE;
    } else if (id === 'side-plank' || id === 'copenhagen-plank') {
      const elbFloorW = smoothstep(10.0 * RIG_SCALE, 6.5 * RIG_SCALE, j[elIdx].y);
      if (elbFloorW > 1e-4) {
        // Stack the supporting forearm elbow vertically beneath Mixamo's actual supporting shoulder on the mat
        // (compensating for Mixamo's ~13u shorter spine than the 17-joint recipe without shifting hips/feet/box!)
        const shToElbY = actualArmPos.y - 4.8 * RIG_SCALE;
        const maxElbOffX = Math.sqrt(Math.max(0, armL1 * armL1 * 0.97 - shToElbY * shToElbY));
        const rawOffX = j[elIdx].x - actualArmPos.x;
        const elbX = actualArmPos.x + clamp(rawOffX, -maxElbOffX, maxElbOffX);
        const floorElb = new THREE.Vector3(elbX, 4.8 * RIG_SCALE, actualArmPos.z);
        polePos.lerp(floorElb, elbFloorW);
        // Extend forearm horizontally in front of the supporting elbow along recipe forearm heading
        const foreHoriz = new THREE.Vector3(j[wrIdx].x - j[elIdx].x, 0, j[wrIdx].z - j[elIdx].z);
        if (foreHoriz.lengthSq() < 1e-6) foreHoriz.set(0, 0, 1);
        foreHoriz.setLength(armL2 * 0.96);
        const seatWr = new THREE.Vector3(floorElb.x + foreHoriz.x, 4.4 * RIG_SCALE, floorElb.z + foreHoriz.z);
        wristTarget.lerp(seatWr, elbFloorW);
      }
    }

    const supineOut = new THREE.Vector3().crossVectors(spineUp, cf);
    if (supineOut.lengthSq() > 1e-6) supineOut.normalize().multiplyScalar(side === 'Left' ? 1 : -1);
    else supineOut.set(0, 0, side === 'Left' ? -1 : 1);
    const supineFloorArmW = smoothstep(0.45, 0.75, cf.y) * ht.anchorW * smoothstep(10 * RIG_SCALE, 5 * RIG_SCALE, wristTarget.y);
    const pullupFb = cf.clone().multiplyScalar(0.25).addScaledVector(supineOut, 0.97).normalize();
    // Compute clavicle-relative rest arm basis BEFORE IK so armFallback stays anatomically aligned
    // (avoiding -cf antipodal flips on box-jump / v-up / worlds-greatest-stretch!).
    let restArmDir = null;
    let restArmFront = null;
    if (clavB && rest[`mixamorig:${side}Arm`] && rest[`mixamorig:${side}Shoulder`]) {
      const rArm = rest[`mixamorig:${side}Arm`];
      const rClav = rest[`mixamorig:${side}Shoulder`];
      const qClavW = new THREE.Quaternion();
      clavB.getWorldQuaternion(qClavW);
      const qArmRestW = qClavW.clone().multiply(rClav.worldQ.clone().invert().multiply(rArm.worldQ));
      const d0A = rArm.dir.clone().applyQuaternion(rArm.worldQ.clone().invert()).normalize();
      const f0A = rArm.front.clone().applyQuaternion(rArm.worldQ.clone().invert()).normalize();
      f0A.addScaledVector(d0A, -f0A.dot(d0A)).normalize();
      restArmDir = d0A.clone().applyQuaternion(qArmRestW).normalize();
      restArmFront = f0A.clone().applyQuaternion(qArmRestW).normalize();
    }
    const toWVecPre = wristTarget.clone().sub(actualArmPos);
    const toWLenPre = toWVecPre.length();
    let naturalArmFb = cf.clone().negate();
    if (restArmDir && restArmFront && toWLenPre > 1e-4) {
      const dirTPre = toWVecPre.clone().divideScalar(toWLenPre);
      if (restArmDir.dot(dirTPre) > -0.95) {
        const refFb = restArmFront.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(restArmDir, dirTPre)).negate();
        refFb.addScaledVector(dirTPre, -refFb.dot(dirTPre));
        if (refFb.lengthSq() > 1e-4) naturalArmFb = refFb.normalize();
      }
    }
    const armFallback = pullups.has(id)
      ? pullupFb
      : (supineFloorArmW > 1e-4 ? cf.clone().negate().lerp(supineOut, supineFloorArmW).normalize() : naturalArmFb);
    const ancSq = ht.anchorW * ht.anchorW;
    const armLo = 0.005 + (0.0005 - 0.005) * ancSq;
    const armThresh = 0.12 + (0.004 - 0.12) * ancSq;
    let ik = solveTwoBoneIK(actualArmPos, wristTarget, polePos, armL1, armL2, armFallback, false, armLo, armThresh);

    // Compute exact clavicle-relative rest arm basis (matching measureAxialTwistDeg bit-for-bit)
    // and apply closed-form singularity-free pre-IK elbow swivel around Shoulder->Wrist so humeral
    // axial twist stays anatomical (<= ~104°) with ZERO ±180° flips, ZERO elbow varus, & ZERO wrist drift!
    const evalArmTwist = (dir1, frontV) => {
      const dotR = clamp(restArmDir.dot(dir1), -1, 1);
      const qSw = dotR < -0.998
        ? new THREE.Quaternion().setFromAxisAngle(spineUp, Math.PI)
        : new THREE.Quaternion().setFromUnitVectors(restArmDir, dir1);
      const refF = restArmFront.clone().applyQuaternion(qSw);
      refF.addScaledVector(dir1, -refF.dot(dir1));
      const curF = frontV.clone().addScaledVector(dir1, -frontV.dot(dir1));
      if (refF.lengthSq() < 1e-6 || curF.lengthSq() < 1e-6) return { twist: 0, refF: frontV.clone() };
      refF.normalize();
      curF.normalize();
      const s = new THREE.Vector3().crossVectors(refF, curF).dot(dir1);
      const c = clamp(refF.dot(curF), -1, 1);
      return { twist: Math.atan2(s, c), refF };
    };
    if (restArmDir && restArmFront) {
      const toWVec = wristTarget.clone().sub(actualArmPos);
      const toWLenSw = toWVec.length();
      // Closed-form swivel around Shoulder->Wrist relative to clavicle's fixed refSwivelFront:
      // smooth C1 on the entire circle S^1 (ZERO iteration/division blow-up & ZERO ±180° jump!)
      // Skip on floor-planted forearm planks (whose elbows must remain grounded on the mat; those use <=7.5° in-plane armPole roll).
      const isPlankForearm = id === 'forearm-plank' || id === 'hardstyle-plank' || id === 'side-plank' || id === 'copenhagen-plank' || id === 'bench-hip-thrust';
      const swGate = isPlankForearm ? 0 : smoothstep(0.01, 0.04, toWLenSw);
      if (swGate > 1e-4) {
        const dirTSw = toWVec.divideScalar(toWLenSw);
        const dotDT = clamp(restArmDir.dot(dirTSw), -1, 1);
        const qSwT = dotDT < -0.995
          ? new THREE.Quaternion().setFromAxisAngle(spineUp, Math.PI)
          : new THREE.Quaternion().setFromUnitVectors(restArmDir, dirTSw);
        const refSwF = restArmFront.clone().applyQuaternion(qSwT);
        refSwF.addScaledVector(dirTSw, -refSwF.dot(dirTSw));
        const curSwF = ik.bendDir.clone().negate();
        curSwF.addScaledVector(dirTSw, -curSwF.dot(dirTSw));
        if (refSwF.lengthSq() > 1e-5 && curSwF.lengthSq() > 1e-5) {
          refSwF.normalize();
          curSwF.normalize();
          const swSin = new THREE.Vector3().crossVectors(refSwF, curSwF).dot(dirTSw);
          const swCos = clamp(refSwF.dot(curSwF), -1, 1);
          const rawSw = Math.atan2(swSin, swCos);
          const maxSwRad = (id === 'bench-hip-thrust' ? 80 : 98) * Math.PI / 180;
          if (Math.abs(rawSw) > maxSwRad * 0.85) {
            const clampedSw = softClampCircle(rawSw, maxSwRad);
            const finalSw = rawSw + (clampedSw - rawSw) * swGate;
            const bNew = refSwF.clone().applyAxisAngle(dirTSw, finalSw).negate();
            const pNew = actualArmPos.clone().addScaledVector(dirTSw, toWLenSw * 0.5).addScaledVector(bNew, 0.35);
            ik = solveTwoBoneIK(actualArmPos, wristTarget, pNew, armL1, armL2, armFallback, false, armLo, armThresh);
          }
        }
      }
    }
    const armFrontBase = ik.bendDir.clone().negate();

    // Compute free natural hand orientation
    const sideSign = side === 'Left' ? 1 : -1;
    let fDirFree = ik.dir2.clone();
    let pNormFree;
    if (kbSet.has(id) || pulleySet.has(id) || id === 'band-row') {
      const inward = new THREE.Vector3().crossVectors(spineUp, cf).normalize().multiplyScalar(-sideSign);
      if (id === 'pulley-lat-pulldown') pNormFree = cf.clone();
      else if (id === 'kb-swing' || id === 'kb-rdl') pNormFree = cf.clone().negate();
      else pNormFree = inward;
    } else if (dbSet.has(id)) {
      if (id === 'db-bench-press' || id === 'db-incline-press' || id === 'db-floor-press') {
        fDirFree = cf.clone();
        pNormFree = hips.clone().sub(shoulders).normalize();
      } else {
        pNormFree = new THREE.Vector3().crossVectors(spineUp, cf).normalize().multiplyScalar(-sideSign);
        if (pNormFree.lengthSq() < 1e-5) pNormFree.set(0, 0, sideSign);
      }
    } else {
      pNormFree = new THREE.Vector3().crossVectors(ik.dir2, armFrontBase).normalize().multiplyScalar(sideSign);
      if (pNormFree.lengthSq() < 1e-5) pNormFree = cf.clone();
    }

    let fDir = fDirFree;
    let pNorm = pNormFree;
    if (ht.fingerDir && ht.palmNormal && ht.anchorW > 1e-4) {
      let ancFDir = ht.fingerDir;
      if (id === 'handstand-step') {
        // Derive horizontal flat-palm finger direction directly from the forearm's exact hinge-plane zero-twist axis
        // so handstand steps & forward-roll bail keep 0° wrist twist & 0° forearm flips across the entire 360° arm sweep!
        const approxBP = new THREE.Vector3().crossVectors(ik.dir2, new THREE.Vector3().crossVectors(armFrontBase, ik.dir1));
        const bpH = new THREE.Vector3(approxBP.x, 0, approxBP.z);
        if (bpH.lengthSq() > 1e-4) {
          bpH.normalize();
          ancFDir = side === 'Left'
            ? new THREE.Vector3(bpH.z, 0, -bpH.x)
            : new THREE.Vector3(-bpH.z, 0, bpH.x);
        }
      }
      if (ht.anchorW >= 1 - 1e-4) {
        fDir = ancFDir.clone();
        pNorm = ht.palmNormal.clone();
      } else {
        const qFree = handBasisQuat(side, fDirFree, pNormFree);
        const qAnc = handBasisQuat(side, ancFDir, ht.palmNormal);
        qFree.slerp(qAnc, ht.anchorW);
        const mTmp = new THREE.Matrix4().makeRotationFromQuaternion(qFree);
        const bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3();
        mTmp.extractBasis(bx, by, bz);
        fDir = side === 'Left' ? bx : bx.negate();
        pNorm = by.negate();
      }
    }

    // Anatomical wrist flexion/extension clamp (<= ~85 deg)
    const fOrth = fDir.clone().normalize();
    let pOrth = pNorm.clone().addScaledVector(fOrth, -pNorm.dot(fOrth));
    if (pOrth.lengthSq() < 1e-6) {
      const fb = Math.abs(fOrth.y) < 0.9 ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 0, 1);
      pOrth.copy(fb).addScaledVector(fOrth, -fb.dot(fOrth));
    }
    pOrth.normalize();
    const floorPalmW = ht.anchorW
      * smoothstep(-0.65, -0.88, pOrth.y)
      * smoothstep(0.18, 0.04, Math.abs(fOrth.y));
    const baseMinWristDot = (id === 'forearm-stretch' || id === 'handstand-step') ? -0.05 : 0.08;
    const minWristDot = baseMinWristDot + (-0.05 - baseMinWristDot) * floorPalmW;
    const cWrist = fOrth.dot(ik.dir2);
    if (cWrist < minWristDot) {
      const fPerp = fOrth.clone().addScaledVector(ik.dir2, -cWrist);
      if (fPerp.lengthSq() < 1e-6) fPerp.copy(pOrth).addScaledVector(ik.dir2, -pOrth.dot(ik.dir2));
      if (fPerp.lengthSq() < 1e-6) {
        const fb = Math.abs(ik.dir2.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
        fPerp.copy(fb).addScaledVector(ik.dir2, -fb.dot(ik.dir2));
      }
      fPerp.normalize();
      const sinMax = Math.sqrt(1 - minWristDot * minWristDot);
      const fClamped3D = ik.dir2.clone().multiplyScalar(minWristDot).addScaledVector(fPerp, sinMax).normalize();
      const qClamp3D = new THREE.Quaternion().setFromUnitVectors(fOrth, fClamped3D);
      const pClamped3D = pOrth.clone().applyQuaternion(qClamp3D);
      pClamped3D.addScaledVector(fClamped3D, -pClamped3D.dot(fClamped3D)).normalize();

      const hLen = Math.hypot(ik.dir2.x, ik.dir2.z);
      const useHorizFloorClamp = (id === 'forearm-stretch' || id === 'pseudo-planche-push-up' || id === 'pike-shoulder-tap')
        && floorPalmW > 1e-4 && hLen > Math.abs(minWristDot) + 1e-4;
      if (useHorizFloorClamp) {
        // Keep floor-planted fingers flush on the horizontal mat (y = 0) instead of dipping underground:
        // rotate fingers outward in the XZ plane just enough to stay within physiological wrist extension (~93 deg).
        const hx = ik.dir2.x / hLen;
        const hz = ik.dir2.z / hLen;
        let ox = -hz;
        let oz = hx;
        const outZ = side === 'Left' ? -1 : 1;
        if (oz * outZ < 0) {
          ox = -ox;
          oz = -oz;
        }
        const cosA = clamp(minWristDot / hLen, -1, 1);
        const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
        const fHoriz = new THREE.Vector3(hx * cosA + ox * sinA, 0, hz * cosA + oz * sinA).normalize();
        const pHoriz = new THREE.Vector3(0, -1, 0);
        const horizW = id === 'pseudo-planche-push-up' ? floorPalmW * 0.72 : floorPalmW;
        if (horizW >= 1 - 1e-4) {
          fOrth.copy(fHoriz);
          pOrth.copy(pHoriz);
        } else {
          fOrth.copy(fClamped3D).lerp(fHoriz, horizW).normalize();
          pOrth.copy(pClamped3D).lerp(pHoriz, horizW);
          pOrth.addScaledVector(fOrth, -pOrth.dot(fOrth)).normalize();
        }
      } else {
        fOrth.copy(fClamped3D);
        pOrth.copy(pClamped3D);
      }
    }

    // Smooth C∞ Arm alignment using atan(0.185 / (sinElbow + 0.08)):
    // mathematically guarantees |foreX · armY| = sin(bend)*sin(roll) < 0.185 < sin(12°)=0.208 everywhere
    // with ZERO asin(1) infinite-slope pop, while giving straight arms up to 64° of natural humeral rotation!
    const handColZ = new THREE.Vector3().crossVectors(side === 'Left' ? fOrth : fOrth.clone().negate(), pOrth.clone().negate()).normalize();
    const handPole1 = handColZ.clone().addScaledVector(ik.dir1, -handColZ.dot(ik.dir1));
    const handPole2 = handColZ.clone().addScaledVector(ik.dir2, -handColZ.dot(ik.dir2));
    const hp1Len = handPole1.length();
    const hp2Len = handPole2.length();
    const cosElbow = clamp(ik.dir1.dot(ik.dir2), -1, 1);
    const sinElbow = Math.sqrt(Math.max(0, 1 - cosElbow * cosElbow));
    const straightW = smoothstep(0.75, 0.995, cosElbow);
    const maxArmRoll = Math.min(44 * Math.PI / 180, Math.atan(0.16 / (sinElbow + 0.16)));
    const armFrontOrtho = armFrontBase.clone().addScaledVector(ik.dir1, -armFrontBase.dot(ik.dir1));
    if (armFrontOrtho.lengthSq() > 1e-6) armFrontOrtho.normalize();
    else armFrontOrtho.copy(armFrontBase);
    let armPole = armFrontOrtho.clone();
    const hp1W = smoothstep(0.05, 0.35, hp1Len);
    if (hp1W > 1e-4 && hp1Len > 1e-5) {
      handPole1.divideScalar(hp1Len);
      // On straight anchored floor arms (e.g. archer-push-up outstretched side arm, bend < 12°),
      // drive Arm humeral roll directly from the stable floor-planted palm (clamped within ±98° of clavicle)
      // instead of jittering straight-arm elbow noise!
      const straightFloorW = (id === 'archer-push-up' ? ht.anchorW : 0) * smoothstep(0.955, 0.994, cosElbow) * hp1W;
      if (straightFloorW > 1e-4 && restArmDir && restArmFront) {
        const { twist: handShTw, refF } = evalArmTwist(ik.dir1, handPole1);
        const clampedHandPole = refF.clone().applyAxisAngle(ik.dir1, softClampCircle(handShTw, 98 * Math.PI / 180));
        const dotP1 = clamp(armFrontOrtho.dot(handPole1), -1, 1);
        const sinP1 = new THREE.Vector3().crossVectors(armFrontOrtho, handPole1).dot(ik.dir1);
        const signedAng1 = Math.atan2(sinP1, dotP1);
        const antiFlip1 = smoothstep(Math.PI, 125 * Math.PI / 180, Math.abs(signedAng1));
        const desiredRoll = clamp(signedAng1, -maxArmRoll, maxArmRoll) * (0.40 + 0.60 * straightW) * antiFlip1 * hp1W;
        const bentPole = Math.abs(desiredRoll) > 1e-4 ? armFrontOrtho.clone().applyAxisAngle(ik.dir1, desiredRoll) : armFrontOrtho.clone();
        const bDot = clamp(bentPole.dot(clampedHandPole), -1, 1);
        if (bDot > -0.5) {
          armPole = bentPole.lerp(clampedHandPole, straightFloorW).normalize();
        } else {
          const bSin = new THREE.Vector3().crossVectors(bentPole, clampedHandPole).dot(ik.dir1);
          armPole = bentPole.applyAxisAngle(ik.dir1, Math.atan2(bSin, bDot) * straightFloorW);
        }
      } else {
        const dotP1 = clamp(armFrontOrtho.dot(handPole1), -1, 1);
        const sinP1 = new THREE.Vector3().crossVectors(armFrontOrtho, handPole1).dot(ik.dir1);
        const signedAng1 = Math.atan2(sinP1, dotP1);
        const antiFlip1 = smoothstep(Math.PI, 125 * Math.PI / 180, Math.abs(signedAng1));
        const desiredRoll = clamp(signedAng1, -maxArmRoll, maxArmRoll) * (0.40 + 0.60 * straightW) * antiFlip1 * hp1W;
        if (Math.abs(desiredRoll) > 1e-4) {
          armPole = armFrontOrtho.clone().applyAxisAngle(ik.dir1, desiredRoll);
        }
      }
    }
    // Keep humeral axial twist smoothly within ±104° while strictly respecting maxArmRoll hinge-plane budget!
    if (restArmDir && restArmFront) {
      const { twist: curShTw, refF } = evalArmTwist(ik.dir1, armPole);
      const maxShTw = 100 * Math.PI / 180;
      if (Math.abs(curShTw) > maxShTw * 0.85) {
        const clampedSh = softClampCircle(curShTw, maxShTw);
        const candPole = refF.clone().applyAxisAngle(ik.dir1, clampedSh);
        const dSin = new THREE.Vector3().crossVectors(armFrontOrtho, candPole).dot(ik.dir1);
        const dCos = clamp(armFrontOrtho.dot(candPole), -1, 1);
        const dev = softClampCircle(Math.atan2(dSin, dCos), maxArmRoll);
        armPole = armFrontOrtho.clone().applyAxisAngle(ik.dir1, dev);
      }
    }
    aimMixamoBone(bones, rest, `mixamorig:${side}Arm`, ik.dir1, armPole);

    // Anatomical ForeArm pronation/supination (±85° around forearm axis, guarded smoothly when handColZ || ik.dir2!)
    // Always initialize forePole from baseForePole (never raw armPole, which points 180° opposite at >90° elbow flexion!)
    let forePole = armPole.clone();
    if (armB) {
      const qArmW = new THREE.Quaternion();
      armB.getWorldQuaternion(qArmW);
      const actualArmY = new THREE.Vector3(0, 1, 0).applyQuaternion(qArmW);
      const armSideAxis = new THREE.Vector3().crossVectors(ik.dir2, actualArmY);
      const baseForePole = (side === 'Left' ? armSideAxis : armSideAxis.negate());
      if (baseForePole.lengthSq() > 1e-6) {
        baseForePole.normalize();
        forePole = baseForePole.clone();
        const hp2W = smoothstep(0.05, 0.35, hp2Len);
        if (hp2W > 1e-4 && hp2Len > 1e-5) {
          handPole2.divideScalar(hp2Len);
          const cosAngF = clamp(baseForePole.dot(handPole2), -1, 1);
          const sinAngF = new THREE.Vector3().crossVectors(baseForePole, handPole2).dot(ik.dir2);
          const signedAngF = Math.atan2(sinAngF, cosAngF);
          const antiFlipF = smoothstep(Math.PI, 138 * Math.PI / 180, Math.abs(signedAngF));
          const rollF = clamp(signedAngF, -85 * Math.PI / 180, 85 * Math.PI / 180) * antiFlipF * hp2W;
          forePole = baseForePole.clone().applyAxisAngle(ik.dir2, rollF);
        }
      }
    }
    aimMixamoBone(bones, rest, `mixamorig:${side}ForeArm`, ik.dir2, forePole);

    // Enforce physiological wrist axial-twist cap (±35° relative to ForeArm — human wrists cannot pronate!)
    const foreB = bones[`mixamorig:${side}ForeArm`];
    const rHand = rest[`mixamorig:${side}Hand`];
    const rFore = rest[`mixamorig:${side}ForeArm`];
    if (foreB && rHand && rFore) {
      const qForeW = new THREE.Quaternion();
      foreB.getWorldQuaternion(qForeW);
      const qHandRestW = qForeW.clone().multiply(rFore.worldQ.clone().invert().multiply(rHand.worldQ));
      const d0H = rHand.dir.clone().applyQuaternion(rHand.worldQ.clone().invert()).normalize();
      const f0H = rHand.front.clone().applyQuaternion(rHand.worldQ.clone().invert()).normalize();
      f0H.addScaledVector(d0H, -f0H.dot(d0H)).normalize();
      const refHDir = d0H.clone().applyQuaternion(qHandRestW).normalize();
      const refHFront = f0H.clone().applyQuaternion(qHandRestW).normalize();
      const qHandDes = handBasisQuat(side, fOrth, pOrth);
      const curHDir = d0H.clone().applyQuaternion(qHandDes).normalize();
      const curHFront = f0H.clone().applyQuaternion(qHandDes).normalize();
      if (refHDir.dot(curHDir) > -0.995) {
        const qSwH = new THREE.Quaternion().setFromUnitVectors(refHDir, curHDir);
        const expHFront = refHFront.clone().applyQuaternion(qSwH);
        expHFront.addScaledVector(curHDir, -expHFront.dot(curHDir));
        const curHProj = curHFront.clone().addScaledVector(curHDir, -curHFront.dot(curHDir));
        if (expHFront.lengthSq() > 1e-6 && curHProj.lengthSq() > 1e-6) {
          expHFront.normalize();
          curHProj.normalize();
          const hSin = new THREE.Vector3().crossVectors(expHFront, curHProj).dot(curHDir);
          const hCos = clamp(expHFront.dot(curHProj), -1, 1);
          const rawWrTw = Math.atan2(hSin, hCos);
          const maxWrTw = 38 * Math.PI / 180;
          const wrClampW = (pinchDrills.has(id) || kbSet.has(id) || dbSet.has(id))
            ? 0
            : (floorPlantSet.has(id)
              ? (id === 'handstand-step' ? smoothstep(4.6 * RIG_SCALE, 7.2 * RIG_SCALE, j[wrIdx].y) : (1 - ht.anchorW))
              : 1);
          if (wrClampW > 1e-4 && Math.abs(rawWrTw) > maxWrTw * 0.85) {
            const clampedWrTw = softClampCircle(rawWrTw, maxWrTw);
            pOrth.applyAxisAngle(curHDir, (clampedWrTw - rawWrTw) * wrClampW);
            pOrth.addScaledVector(fOrth, -pOrth.dot(fOrth)).normalize();
          }
        }
      }
    }
    orientMixamoHand(bones, rest, side, fOrth, pOrth);

    // Record posed grip position
    const hb = bones[`mixamorig:${side}Hand`];
    const mb = bones[`mixamorig:${side}HandMiddle1`];
    if (hb && mb) {
      const hp = new THREE.Vector3();
      const mp = new THREE.Vector3();
      hb.getWorldPosition(hp);
      mb.getWorldPosition(mp);
      handGrips[side] = { pos: mp.clone(), wrist: hp.clone(), palmNormal: pOrth.clone(), fingerDir: fOrth.clone() };
    }
  }

  // 2-bone IK legs + shin-anterior foot pole + smooth ToeBase
  const legL1 = metrics?.legL1 ?? 0.4169;
  const legL2 = metrics?.legL2 ?? 0.4184;
  const actualUpLegPos = new THREE.Vector3();
  const legWorldQ = new THREE.Quaternion();
  const legWorldX = new THREE.Vector3();
  const legWorldZ = new THREE.Vector3();
  const footDir = new THREE.Vector3();
  const footPole = new THREE.Vector3();

  const hipsWorldQ = new THREE.Quaternion();
  const hipsWorldX = new THREE.Vector3(1, 0, 0);
  const hipsWorldY = new THREE.Vector3(0, 1, 0);
  const hipsWorldZ = new THREE.Vector3(0, 0, 1);
  if (hipsBone) {
    hipsBone.getWorldQuaternion(hipsWorldQ);
    hipsWorldX.set(1, 0, 0).applyQuaternion(hipsWorldQ).normalize();
    hipsWorldY.set(0, 1, 0).applyQuaternion(hipsWorldQ).normalize();
    hipsWorldZ.set(0, 0, 1).applyQuaternion(hipsWorldQ).normalize();
  }

  const legScale = legSpan / (65.0 * RIG_SCALE);
  for (const [side, hipIdx, knIdx, anIdx, toIdx] of [['Right', 6, 7, 8, 9], ['Left', 10, 11, 12, 13]]) {
    const upB = bones[`mixamorig:${side}UpLeg`];
    if (upB) upB.getWorldPosition(actualUpLegPos);
    // For ungrounded suspended bench/dragon-flag legs, scale free ankle target from actualUpLegPos
    // so Mixamo's ~5u socket offset + 1.8u longer leg doesn't artificially bend straight airborne legs!
    const effAnkleTarget = (id === 'bench-dragon-flag')
      ? actualUpLegPos.clone().add(j[anIdx].clone().sub(j[hipIdx]).multiplyScalar(legScale))
      : ankleTargets[side];
    const kneePole = j[knIdx].clone()
      .addScaledVector(actualUpLegPos.clone().sub(j[hipIdx]), 0.5)
      .addScaledVector(effAnkleTarget.clone().sub(j[anIdx]), 0.5);
    const legAxis = effAnkleTarget.clone().sub(actualUpLegPos);
    const legAxisLen = legAxis.length();
    const legAxisN = legAxisLen > 1e-6 ? legAxis.clone().divideScalar(legAxisLen) : new THREE.Vector3(0, -1, 0);
    const legSagFwd = new THREE.Vector3().crossVectors(legAxisN, hipsWorldX);
    const legFbPole = legSagFwd.lengthSq() > 1e-6
      ? hipsWorldZ.clone().lerp(legSagFwd.normalize(), smoothstep(0.25, 0.70, Math.abs(hipsWorldZ.dot(legAxisN)))).normalize()
      : hipsWorldZ.clone();
    let ik = solveTwoBoneIK(actualUpLegPos, effAnkleTarget, kneePole, legL1, legL2, legFbPole, true);

    // ISB singularity-free anatomical hip axial-twist clamp around the thigh axis ik.dir1
    // (sagittal flexion -> coronal abduction -> femoral twist). Eliminates BOTH the 180° pike singularity
    // (wall-handstand / handstand-step) AND >90° hip/LBS groin collapse (90-to-90 / forearm-plank / prone-y-raise)!
    let clampedLegPole = ik.bendDir.clone();
    const rUp = rest[`mixamorig:${side}UpLeg`];
    const rHips = rest['mixamorig:Hips'];
    const isbLegRef = (dirV, d0W, f0W) => {
      const cD = dirV.dot(d0W);
      const cF = dirV.dot(f0W);
      const sagL = Math.hypot(cD, cF);
      if (sagL > 0.25) {
        const flexA = Math.atan2(cF, cD);
        const dSag = d0W.clone().multiplyScalar(Math.cos(flexA)).addScaledVector(f0W, Math.sin(flexA)).normalize();
        const fSag = f0W.clone().multiplyScalar(Math.cos(flexA)).addScaledVector(d0W, -Math.sin(flexA)).normalize();
        const qAbd = new THREE.Quaternion().setFromUnitVectors(dSag, dirV);
        return fSag.applyQuaternion(qAbd).normalize();
      }
      const qSw = new THREE.Quaternion().setFromUnitVectors(d0W, dirV);
      return f0W.clone().applyQuaternion(qSw).normalize();
    };
    if (rUp && rHips) {
      const qUpRestW = hipsWorldQ.clone().multiply(rHips.worldQ.clone().invert().multiply(rUp.worldQ));
      const d0U = rUp.dir.clone().applyQuaternion(rUp.worldQ.clone().invert()).normalize();
      const f0U = rUp.front.clone().applyQuaternion(rUp.worldQ.clone().invert()).normalize();
      f0U.addScaledVector(d0U, -f0U.dot(d0U)).normalize();
      const restThighDir = d0U.clone().applyQuaternion(qUpRestW).normalize();
      const restThighFront = f0U.clone().applyQuaternion(qUpRestW).normalize();
      const thighFlexCos = clamp(restThighDir.dot(ik.dir1), -1, 1);
      const thighFlexDeg = Math.acos(thighFlexCos) * 180 / Math.PI;
      const maxHipTwistRad = (65 + 17 * smoothstep(55, 85, thighFlexDeg)) * Math.PI / 180;
      const refLegFwd = isbLegRef(ik.dir1, restThighDir, restThighFront);
      refLegFwd.addScaledVector(ik.dir1, -refLegFwd.dot(ik.dir1));
      const curLegFwd = clampedLegPole.clone().addScaledVector(ik.dir1, -clampedLegPole.dot(ik.dir1));
      if (refLegFwd.lengthSq() > 1e-5 && curLegFwd.lengthSq() > 1e-5) {
        refLegFwd.normalize();
        curLegFwd.normalize();
        const twSin = new THREE.Vector3().crossVectors(refLegFwd, curLegFwd).dot(ik.dir1);
        const twCos = clamp(refLegFwd.dot(curLegFwd), -1, 1);
        const rawHipTw = Math.atan2(twSin, twCos);
        if (Math.abs(rawHipTw) > maxHipTwistRad) {
          clampedLegPole = refLegFwd.clone().applyAxisAngle(ik.dir1, softClampCircle(rawHipTw, maxHipTwistRad));
        }
      }
    }
    aimMixamoBone(bones, rest, `mixamorig:${side}UpLeg`, ik.dir1, clampedLegPole);
    // Pure 1-DOF knee hinge pole: shin lateral axis === thigh lateral axis (zero knee axial twist & zero 180° flip at deep flexion!)
    let shinPole = clampedLegPole;
    if (upB) {
      const upQ = new THREE.Quaternion();
      upB.getWorldQuaternion(upQ);
      const upWorldX = new THREE.Vector3(1, 0, 0).applyQuaternion(upQ).normalize();
      const hingeFwd = new THREE.Vector3().crossVectors(ik.dir2, upWorldX);
      if (hingeFwd.lengthSq() > 1e-4) shinPole = hingeFwd.normalize();
    }
    aimMixamoBone(bones, rest, `mixamorig:${side}Leg`, ik.dir2, shinPole);

    const legB = bones[`mixamorig:${side}Leg`];
    const legWorldY = new THREE.Vector3();
    if (legB) {
      legB.getWorldQuaternion(legWorldQ);
      legWorldX.set(1, 0, 0).applyQuaternion(legWorldQ).normalize();
      legWorldY.set(0, 1, 0).applyQuaternion(legWorldQ).normalize();
      legWorldZ.set(0, 0, 1).applyQuaternion(legWorldQ).normalize();
    } else {
      legWorldX.copy(hipsWorldX);
      legWorldY.copy(ik.dir2).negate();
      legWorldZ.copy(hipsWorldZ);
    }

    const UP_WORLD = new THREE.Vector3(0, 1, 0);
    footDir.copy(j[toIdx]).sub(j[anIdx]);
    if (footDir.lengthSq() < 1e-6) footDir.copy(legWorldZ);
    const footDirN = footDir.clone().normalize();
    const footHoriz = new THREE.Vector3(footDir.x, 0, footDir.z);
    const horizLen = footHoriz.length();
    const restFootPitch = side === 'Left'
      ? (metrics?.restFootPitchL ?? -0.6838)
      : (metrics?.restFootPitchR ?? -0.6838);

    // 1. Uniform anatomical free-foot target: apply rig's restFootPitch (-39.2°) to ALL non-grounded feet
    //    AND clamp ankle pitch [-55° plantar, +40° dorsi] & lateral yaw (±24°) in the shin frame!
    //    Eliminates +39.2° hyper-dorsiflexion into shins, backwards toes, and 45-63° sideways ankle tears.
    const fLat = footDirN.dot(legWorldX);
    const fUp = footDirN.dot(legWorldY);
    const fFwd = footDirN.dot(legWorldZ);
    const sagLen = Math.hypot(fFwd, fUp);
    const maxYawRad = 24 * Math.PI / 180;
    const rawYaw = Math.atan2(fLat, Math.max(sagLen, 1e-4));
    const clampedYaw = clamp(rawYaw, -maxYawRad, maxYawRad);
    const rawDorsi = Math.atan2(fUp, fFwd); // 0=neutral, +=dorsiflexion, -=plantarflexion
    // Smooth periodic fade near ±180° so handstand/overhead inverted toes crossing ±180° NEVER snap 95°!
    const dorsiFade = smoothstep(Math.PI, 125 * Math.PI / 180, Math.abs(rawDorsi));
    const clampedDorsi = clamp(rawDorsi, -55 * Math.PI / 180, 40 * Math.PI / 180) * dorsiFade;
    const cosYaw = Math.cos(clampedYaw);
    const sinYaw = Math.sin(clampedYaw);
    const clampedSoleDir = legWorldZ.clone().multiplyScalar(Math.cos(clampedDorsi) * cosYaw)
      .addScaledVector(legWorldY, Math.sin(clampedDorsi) * cosYaw)
      .addScaledVector(legWorldX, sinYaw)
      .normalize();
    const freeBonePitch = clampedDorsi + restFootPitch;
    const freeFootDir = legWorldZ.clone().multiplyScalar(Math.cos(freeBonePitch) * cosYaw)
      .addScaledVector(legWorldY, Math.sin(freeBonePitch) * cosYaw)
      .addScaledVector(legWorldX, sinYaw)
      .normalize();
    // Prevent trailing airborne sneaker toes from dipping into the top edge of the box-jump plyo box during step-down!
    if (id === 'box-jump' && boxSpec && footGroundW[side] < 0.99) {
      const footWorldP = new THREE.Vector3();
      bones[`mixamorig:${side}Foot`]?.getWorldPosition(footWorldP);
      const dxToe = Math.abs(j[toIdx].x - boxSpec.pos[0] * RIG_SCALE) - (boxSpec.radii[0] + 4.5) * RIG_SCALE;
      const dzToe = Math.abs(j[toIdx].z - boxSpec.pos[2] * RIG_SCALE) - (boxSpec.radii[2] + 4.5) * RIG_SCALE;
      const overBoxW = smoothstep(3.0 * RIG_SCALE, -1.0 * RIG_SCALE, dxToe)
        * smoothstep(3.0 * RIG_SCALE, -1.0 * RIG_SCALE, dzToe)
        * smoothstep((boxSpec.topY - 4) * RIG_SCALE, (boxSpec.topY + 1) * RIG_SCALE, footWorldP.y)
        * smoothstep((boxSpec.topY + 14) * RIG_SCALE, (boxSpec.topY + 8) * RIG_SCALE, footWorldP.y);
      if (overBoxW > 1e-4) {
        const minToeY = (boxSpec.topY + 2.2) * RIG_SCALE;
        const minSinY = clamp((minToeY - footWorldP.y) / Math.max(footBoneLen, 0.06), -0.85, 0.25);
        if (freeFootDir.y < minSinY) {
          const targetY = freeFootDir.y + (minSinY - freeFootDir.y) * overBoxW;
          const hScale = Math.sqrt(Math.max(0.01, 1 - targetY * targetY)) / Math.max(Math.hypot(freeFootDir.x, freeFootDir.z), 1e-4);
          freeFootDir.set(freeFootDir.x * hScale, targetY, freeFootDir.z * hScale).normalize();
        }
      }
    }

    // 2. Map recipe sole pitch onto flat-sole bone pitch when upright shin is planted on floor/box
    const uprightShinW = smoothstep(-0.22, -0.48, ik.dir2.y);
    const solePitchW = footGroundW[side] * uprightShinW;

    let aimedFootDir = freeFootDir;
    let solePitchRelFlat = 0;
    if (solePitchW > 1e-4 && horizLen > 1e-4) {
      const hDirRaw = footHoriz.clone().divideScalar(horizLen);
      // Keep planted horizontal sole heading within ±24° of shin anterior projection (prevents sideways ankle tear on wide stances like db-chest-supported-row)
      const shinFwdHoriz = new THREE.Vector3(legWorldZ.x, 0, legWorldZ.z);
      let hDir = hDirRaw;
      if (shinFwdHoriz.lengthSq() > 0.04) {
        shinFwdHoriz.normalize();
        const hSin = new THREE.Vector3().crossVectors(shinFwdHoriz, hDirRaw).y;
        const hCos = clamp(shinFwdHoriz.dot(hDirRaw), -1, 1);
        const hYaw = Math.atan2(hSin, hCos);
        if (Math.abs(hYaw) > maxYawRad) {
          hDir = shinFwdHoriz.clone().applyAxisAngle(UP_WORLD, softClampCircle(hYaw, maxYawRad)).normalize();
        }
      }
      const recPitch = Math.atan2(footDir.y, horizLen);
      solePitchRelFlat = recPitch + 0.048;
      let targetBonePitch;
      if (solePitchRelFlat > 0) {
        // Dorsiflexion (e.g. tibialis-raise): heel grounded, toes lift upward relative to rest flat sole
        targetBonePitch = clamp(restFootPitch + solePitchRelFlat, -1.24, 0.35);
      } else {
        // Flat or heel-lifted onto ball of foot: solve exact downward bone pitch so ToeBase rests at surfaceY
        const footWorldP = new THREE.Vector3();
        bones[`mixamorig:${side}Foot`]?.getWorldPosition(footWorldP);
        const hAboveSurf = footWorldP.y - footSurfaceY[side] - toeBaseRestY;
        const exactBallPitch = -Math.asin(clamp(hAboveSurf / Math.max(footBoneLen, 0.06), 0.15, 0.96));
        targetBonePitch = clamp(exactBallPitch, -1.26, restFootPitch);
      }
      const groundedDir = hDir.clone()
        .multiplyScalar(Math.cos(targetBonePitch))
        .addScaledVector(UP_WORLD, Math.sin(targetBonePitch))
        .normalize();
      // Enforce physiological ankle dorsiflexion (<= 48°) & lateral yaw (<= 20°) in shin frame even on steep leans/lateral lunges
      const gUp = groundedDir.dot(legWorldY);
      const gFwd = groundedDir.dot(legWorldZ);
      const gLat = groundedDir.dot(legWorldX);
      const gSagMag = Math.hypot(gFwd, gUp);
      const gBonePitch = Math.atan2(gUp, gFwd);
      const maxBoneDorsi = 48 * Math.PI / 180 + restFootPitch;
      const minBonePlant = -60 * Math.PI / 180 + restFootPitch;
      const clampedGB = clamp(gBonePitch, minBonePlant, maxBoneDorsi);
      const gYaw = Math.atan2(gLat, Math.max(gSagMag, 1e-4));
      const maxGroundYaw = 20 * Math.PI / 180;
      const clampedGYaw = clamp(gYaw, -maxGroundYaw, maxGroundYaw);
      if (clampedGB !== gBonePitch || clampedGYaw !== gYaw) {
        const cY = Math.cos(clampedGYaw);
        const sY = Math.sin(clampedGYaw);
        groundedDir.copy(legWorldZ).multiplyScalar(Math.cos(clampedGB) * cY)
          .addScaledVector(legWorldY, Math.sin(clampedGB) * cY)
          .addScaledVector(legWorldX, sY)
          .normalize();
      }
      if (solePitchW >= 1 - 1e-4) {
        aimedFootDir = groundedDir;
      } else {
        aimedFootDir = freeFootDir.clone().lerp(groundedDir, solePitchW).normalize();
      }
    }
    // Final universal ankle dorsiflexion/plantarflexion ROM safeguard across ALL blended & box-clearance states
    {
      const aUp = aimedFootDir.dot(legWorldY);
      const aFwd = aimedFootDir.dot(legWorldZ);
      const aLat = aimedFootDir.dot(legWorldX);
      const aSag = Math.hypot(aFwd, aUp);
      const aBP = Math.atan2(aUp, aFwd);
      const maxBP = 48 * Math.PI / 180 + restFootPitch;
      const minBP = -60 * Math.PI / 180 + restFootPitch;
      if (aSag > 1e-4 && (aBP > maxBP || aBP < minBP)) {
        const cBP = clamp(aBP, minBP, maxBP);
        aimedFootDir = legWorldZ.clone().multiplyScalar(Math.cos(cBP) * aSag)
          .addScaledVector(legWorldY, Math.sin(cBP) * aSag)
          .addScaledVector(legWorldX, aLat)
          .normalize();
      }
    }

    const footUnit = aimedFootDir.clone().normalize();
    footPole.crossVectors(footUnit, legWorldX);
    if (footPole.lengthSq() < 0.05) {
      footPole.copy(Math.abs(footUnit.dot(legWorldY)) < 0.8 ? legWorldY : legWorldZ);
    } else {
      footPole.normalize();
    }
    // Level planted feet smoothly against horizontal ground, capped to physiological subtalar inversion/eversion (<= 22°)
    // so wide lateral lunges roll naturally onto the inner sneaker edge instead of snapping the ankle 48° sideways!
    if (solePitchW > 1e-4 && horizLen > 1e-4) {
      const hDir = footHoriz.clone().divideScalar(horizLen);
      const sideHoriz = new THREE.Vector3().crossVectors(UP_WORLD, hDir).normalize();
      const alignW = smoothstep(0.42, 0.70, Math.abs(legWorldX.dot(sideHoriz)));
      const levelW = solePitchW * alignW;
      if (levelW > 1e-4) {
        const upProj = UP_WORLD.clone().addScaledVector(footUnit, -UP_WORLD.dot(footUnit));
        if (upProj.lengthSq() > 1e-4) {
          const upProjN = upProj.normalize();
          const upAlignW = smoothstep(0.20, 0.55, upProjN.dot(footPole));
          if (upAlignW > 1e-4) {
            const basePole = footPole.clone();
            const candPole = basePole.clone().lerp(upProjN, levelW * upAlignW).normalize();
            const rollSin = new THREE.Vector3().crossVectors(basePole, candPole).dot(footUnit);
            const rollCos = clamp(basePole.dot(candPole), -1, 1);
            const rollAng = Math.atan2(rollSin, rollCos);
            const maxSubtalarRad = 22 * Math.PI / 180;
            if (Math.abs(rollAng) > maxSubtalarRad) {
              footPole.copy(basePole).applyAxisAngle(footUnit, clamp(rollAng, -maxSubtalarRad, maxSubtalarRad)).normalize();
            } else {
              footPole.copy(candPole);
            }
          }
        }
      }
    }
    aimMixamoBone(bones, rest, `mixamorig:${side}Foot`, aimedFootDir, footPole);

    const toeB = bones[`mixamorig:${side}ToeBase`];
    if (toeB) {
      const toeFlatW = solePitchW * smoothstep(0.18, 0.04, solePitchRelFlat);
      const pTipW = footProneTiptoeW[side];
      let baseToeDir = clampedSoleDir;
      let baseToePole = footPole;
      if (pTipW > 1e-4 && spineHoriz.lengthSq() > 1e-4) {
        // Prone plank/push-up tiptoe: extend toe box smoothly forward/horizontal on mat using exact sagittal pole
        // (avoids 178° collinear gimbal flip when tipDir passes through footPole, and blends continuously into toeFlatW!)
        const tipHoriz = spineHoriz.clone().normalize();
        baseToeDir = clampedSoleDir.clone().lerp(tipHoriz, pTipW * 0.75).normalize();
        const tipPole = new THREE.Vector3().crossVectors(baseToeDir, legWorldX);
        if (tipPole.lengthSq() > 0.01) {
          baseToePole = footPole.clone().lerp(tipPole.normalize(), smoothstep(0.0, 0.25, pTipW)).normalize();
        }
      }
      if (toeFlatW > 1e-4 && horizLen > 1e-4) {
        const hDir = footHoriz.clone().divideScalar(horizLen);
        aimMixamoBone(bones, rest, `mixamorig:${side}ToeBase`, baseToeDir, baseToePole);
        const qFree = toeB.quaternion.clone();
        aimMixamoBone(bones, rest, `mixamorig:${side}ToeBase`, hDir, footPole);
        if (toeFlatW < 1 - 1e-4) {
          qFree.slerp(toeB.quaternion, toeFlatW);
          toeB.quaternion.copy(qFree);
          toeB.updateMatrixWorld(true);
        }
      } else {
        aimMixamoBone(bones, rest, `mixamorig:${side}ToeBase`, baseToeDir, baseToePole);
      }
    }
  }

  curlMixamoFingers(bones, fingerRest, motion?.gripDetail, id, pose, extra, isAlt, rigData.thumbFlattenAxis);
  rigRoot.updateMatrixWorld(true);

  // Align active palm grip(s) cleanly onto bar/board/dip holds
  if (isHanging) {
    const activeSides = ['Right', 'Left'].filter((side) => handTargets[side].anchored && handTargets[side].gripPos && bones[`mixamorig:${side}HandMiddle1`]);
    if (activeSides.length > 0) {
      const actualAvg = new THREE.Vector3();
      const targetAvg = new THREE.Vector3();
      for (const side of activeSides) {
        const mp = new THREE.Vector3();
        bones[`mixamorig:${side}HandMiddle1`].getWorldPosition(mp);
        actualAvg.add(mp);
        targetAvg.add(handTargets[side].gripPos);
      }
      actualAvg.divideScalar(activeSides.length);
      targetAvg.divideScalar(activeSides.length);
      const shift = targetAvg.sub(actualAvg);
      if (isBoardFeetAssisted) {
        shift.y = Math.max(0, shift.y);
      }
      rigRoot.position.copy(shift);
      rigRoot.updateMatrixWorld(true);
    }
  }

  // Ensure floor-resting / prone / supine / kneeling / wall-standing poses stay cleanly above y = 0
  // using exact 26-direction convex-hull mesh support vertices per bone (zero phantom box-corner lift!).
  if (!isHanging && (motion?.surface === 'floor' || motion?.surface === 'none' || motion?.surface === 'wall') && !benchFlat.has(id) && !benchIncline.has(id) && !benchDecline.has(id)) {
    let estMinY = Infinity;
    const bBounds = rigData.boneBounds;
    if (bBounds && Object.keys(bBounds).length > 0) {
      for (const [bname, bb] of Object.entries(bBounds)) {
        const b = bones[bname];
        if (!b) continue;
        const e = b.matrixWorld.elements;
        const m10 = e[1], m11 = e[5], m12 = e[9], py = e[13];
        const pts = bb.supportPts;
        if (pts && pts.length >= 3) {
          for (let k = 0; k < pts.length; k += 3) {
            const y = py + m10 * pts[k] + m11 * pts[k + 1] + m12 * pts[k + 2];
            if (y < estMinY) estMinY = y;
          }
        } else {
          const worldCy = py + m10 * bb.cx + m11 * bb.cy + m12 * bb.cz;
          const extentY = Math.hypot(m10 * bb.rx, m11 * bb.ry, m12 * bb.rz);
          const bottomY = worldCy - extentY;
          if (bottomY < estMinY) estMinY = bottomY;
        }
      }
    } else {
      const checkPos = new THREE.Vector3();
      const fallbackRadii = [
        ['mixamorig:Hips', 10.1], ['mixamorig:Spine1', 7.2], ['mixamorig:Spine2', 7.8], ['mixamorig:Head', 8.8],
        ['mixamorig:LeftFoot', 6.6], ['mixamorig:RightFoot', 6.6], ['mixamorig:LeftHand', 2.0], ['mixamorig:RightHand', 2.0],
      ];
      for (const [bname, rad] of fallbackRadii) {
        const b = bones[bname];
        if (!b) continue;
        b.getWorldPosition(checkPos);
        const bottomY = checkPos.y - rad * RIG_SCALE;
        if (bottomY < estMinY) estMinY = bottomY;
      }
    }
    if (estMinY < 0.25 * RIG_SCALE) {
      rigRoot.position.y += 0.25 * RIG_SCALE - estMinY;
      rigRoot.updateMatrixWorld(true);
    }
  }

  // Exact bench-pad non-penetration guard for supine/prone bench drills (zero blind air gap when clear!)
  if (isBenchEx && id !== 'bench-dip' && id !== 'bench-hip-thrust' && rigData.boneBounds) {
    const pads = getBenchPadSpecs(id);
    const torsoBones = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2', 'mixamorig:Neck', 'mixamorig:Head'];
    let worstPen = 0;
    let bestPad = null;
    for (const pad of pads) {
      const c = Math.cos(-(pad.rotZ || 0));
      const s = Math.sin(-(pad.rotZ || 0));
      for (const bname of torsoBones) {
        const b = bones[bname];
        const bb = rigData.boneBounds[bname];
        const pts = bb?.supportPts;
        if (!b || !pts || pts.length < 3) continue;
        const e = b.matrixWorld.elements;
        for (let k = 0; k < pts.length; k += 3) {
          const px = pts[k], py = pts[k + 1], pz = pts[k + 2];
          const wx = (e[12] + e[0] * px + e[4] * py + e[8] * pz) / RIG_SCALE;
          const wy = (e[13] + e[1] * px + e[5] * py + e[9] * pz) / RIG_SCALE;
          const wz = (e[14] + e[2] * px + e[6] * py + e[10] * pz) / RIG_SCALE;
          const dx = wx - pad.pos[0], dy = wy - pad.pos[1], dz = wz - pad.pos[2];
          const lx = dx * c - dy * s;
          const ly = dx * s + dy * c;
          if (Math.abs(lx) < pad.radii[0] && Math.abs(dz) < pad.radii[2] && ly < pad.radii[1] && ly > -pad.radii[1]) {
            const pen = pad.radii[1] - ly;
            if (pen > worstPen) {
              worstPen = pen;
              bestPad = pad;
            }
          }
        }
      }
    }
    if (bestPad && worstPen > 0.35) {
      const shiftU = worstPen - 0.25;
      const rot = bestPad.rotZ || 0;
      rigRoot.position.x += -Math.sin(rot) * shiftU * RIG_SCALE;
      rigRoot.position.y += Math.cos(rot) * shiftU * RIG_SCALE;
      rigRoot.updateMatrixWorld(true);
    }
  }

  // Re-read final world grip coordinates after any rigRoot shift
  for (const side of ['Right', 'Left']) {
    const mb = bones[`mixamorig:${side}HandMiddle1`];
    const hb = bones[`mixamorig:${side}Hand`];
    if (mb && hb && handGrips[side]) {
      mb.getWorldPosition(handGrips[side].pos);
      hb.getWorldPosition(handGrips[side].wrist);
    }
  }
  rigData.lastGrips = handGrips;
}

export function getInitialOrbit(id) {
  return {
    yaw: id === 'prone-y-raise'
      ? 0.0
      : prone.has(id)
        ? 0.28
        : id === 'bicycle-crunch'
          ? 0.56
      : (id === 'wall-handstand-shift' || id === 'wall-slides' || id === 'tibialis-raise' || id === 'bent-knee-soleus-hold')
        ? 0.55
        : id === 'pallof-press'
          ? 1.15
          : id === 'wall-lat-stretch'
            ? 0.0
            : boardHangs.has(id)
              ? -0.85
              : -0.46,
    pitch: prone.has(id)
      ? 0.79
      : id === 'bicycle-crunch'
        ? 0.42
        : (id === 'pallof-press' ? 0.22 : 0.19),
  };
}

export function computeThreeCameraDist(id, motion, aspect = 640 / 384, fovDeg = 36) {
  const baseDist = motion?.fingers ? 1.85 : 3.7;
  if (!motion || typeof motion.at !== 'function' || !Array.isArray(motion.target)) return baseDist;
  const { yaw, pitch } = getInitialOrbit(id);
  const target = new THREE.Vector3(motion.target[0] * RIG_SCALE, motion.target[1] * RIG_SCALE, motion.target[2] * RIG_SCALE);
  const pad = motion.fingers ? 4 * RIG_SCALE : 9 * RIG_SCALE;
  const pts = [];
  const totalSec = (motion.seconds || 1) * (motion.alternate ? 2 : 1);
  for (let i = 0; i <= 12; i++) {
    const pose = motion.at((totalSec * i) / 12);
    if (!Array.isArray(pose)) continue;
    for (const p of pose.flat(motion.fingers ? 2 : 1)) {
      if (Array.isArray(p) && p.length >= 3) {
        pts.push(new THREE.Vector3(p[0] * RIG_SCALE, p[1] * RIG_SCALE, p[2] * RIG_SCALE));
      }
    }
  }
  if (!pts.length) return baseDist;
  const probeCam = new THREE.PerspectiveCamera(fovDeg, aspect, 0.05, 50);
  const tanHalfY = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  const tanHalfX = tanHalfY * aspect;
  const fits = (d) => {
    probeCam.position.set(
      target.x + d * Math.sin(yaw) * Math.cos(pitch),
      target.y + d * Math.sin(pitch),
      target.z + d * Math.cos(yaw) * Math.cos(pitch),
    );
    probeCam.lookAt(target);
    probeCam.updateMatrixWorld();
    const inv = probeCam.matrixWorldInverse;
    for (const p of pts) {
      const c = p.clone().applyMatrix4(inv);
      const z = -c.z;
      if (z <= 0.1) return false;
      if (Math.abs(c.x) + pad > z * tanHalfX * 0.90 || Math.abs(c.y) + pad > z * tanHalfY * 0.90) {
        return false;
      }
    }
    return true;
  };
  let d = baseDist;
  while (!fits(d) && d < 8.0) d += 0.15;
  return Number(d.toFixed(2));
}

export function buildMuscleIntensityVector(exerciseId, { difficultyScalePct = 0, targetRpe = null } = {}) {
  const vector = new Float32Array(CANONICAL_MUSCLES.length);
  if (typeof exerciseId !== 'string' || !exerciseId) {
    return { vector, activeCount: 0, primaryCount: 0, muscles: {} };
  }
  const computed = computeExerciseMuscleIntensities(exerciseId, { difficultyScalePct, targetRpe });
  let activeCount = 0;
  let primaryCount = 0;
  for (let i = 0; i < CANONICAL_MUSCLES.length; i++) {
    const mId = CANONICAL_MUSCLES[i];
    const entry = computed.muscles[mId];
    if (!entry) continue;
    activeCount++;
    if (entry.role === 'primary') {
      primaryCount++;
      vector[i] = clamp(0.66 + entry.intensity * 0.34, 0.76, 1.0);
    } else {
      vector[i] = clamp(0.18 + entry.intensity * 0.56, 0.26, 0.52);
    }
  }
  return { vector, activeCount, primaryCount, muscles: computed.muscles };
}

const studioPrefs = {
  look: 'athlete',      // 'athlete' | 'gnm-blue' | 'dark'
  build: 'athletic',    // 'athletic' | 'shredded' | 'lean'
  edgeflow: false,
};

function createStudioBackdropTexture(look = 'athlete') {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;
  if (look === 'dark') {
    // Google GNM Hero Stage: moody obsidian studio with blurred amber & cyan vertical light bars + bokeh
    const bg = ctx.createRadialGradient(256, 210, 24, 256, 260, 380);
    bg.addColorStop(0.0, '#16202c');
    bg.addColorStop(0.55, '#0b1017');
    bg.addColorStop(1.0, '#05070b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 512);
    const bars = [
      [84, 52, 'rgba(235, 168, 92, 0.22)'],
      [188, 36, 'rgba(72, 168, 255, 0.28)'],
      [324, 36, 'rgba(72, 168, 255, 0.28)'],
      [428, 52, 'rgba(235, 168, 92, 0.20)'],
    ];
    for (const [bx, bw, col] of bars) {
      const g = ctx.createLinearGradient(bx - bw, 0, bx + bw, 0);
      g.addColorStop(0.0, 'rgba(0,0,0,0)');
      g.addColorStop(0.5, col);
      g.addColorStop(1.0, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(bx - bw, 0, bw * 2, 512);
    }
    const floorG = ctx.createLinearGradient(0, 355, 0, 512);
    floorG.addColorStop(0.0, 'rgba(18, 28, 40, 0.0)');
    floorG.addColorStop(0.45, 'rgba(24, 36, 52, 0.35)');
    floorG.addColorStop(1.0, 'rgba(8, 12, 18, 0.78)');
    ctx.fillStyle = floorG;
    ctx.fillRect(0, 355, 512, 157);
  } else if (look === 'gnm-blue') {
    // Google GNM Interactive Viewer: crisp high-key pale ice-blue gallery cyclorama
    const grad = ctx.createRadialGradient(256, 195, 36, 256, 265, 410);
    grad.addColorStop(0.0, '#f8fbff');
    grad.addColorStop(0.55, '#eaf2fc');
    grad.addColorStop(1.0, '#d3e1f4');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  } else {
    // Warm architectural daylight gallery cyclorama with sculpted contrast
    const grad = ctx.createRadialGradient(256, 180, 30, 256, 275, 400);
    grad.addColorStop(0.0, '#fbf8f2');
    grad.addColorStop(0.52, '#efe9dd');
    grad.addColorStop(1.0, '#d8cfc0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createStudioEnvironment(renderer3) {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer3);
    const envScene = new THREE.Scene();
    // Sculptural dark-walled photography box so specular highlights carve muscle ridges cleanly!
    envScene.background = new THREE.Color(0x3a3d42);

    const panel = (color, intensity, pos, rot, size) => {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), mat);
      mesh.position.set(...pos);
      mesh.rotation.set(...rot);
      envScene.add(mesh);
      return { mat, geo: mesh.geometry };
    };
    const disposables = [
      // Focused warm overhead-right studio softbox (carves pecs, delts, clavicles & quads!)
      panel(0xfff5e6, 2.35, [2.6, 3.8, 2.2], [-Math.PI / 5, -Math.PI / 4, 0], [3.2, 2.8]),
      // Restrained cool slate fill panel on left (preserves sculptural mid-tone shadows)
      panel(0xcce2ff, 0.72, [-3.8, 1.8, 2.0], [0, Math.PI / 3, 0], [3.6, 3.0]),
      // High-contrast gallery rim strips on rear-left & rear-right for silhouette separation
      panel(0xd8eeff, 2.45, [-2.8, 2.8, -3.0], [0, Math.PI * 0.72, 0], [2.4, 3.6]),
      panel(0xffe9cc, 1.85, [2.8, 2.4, -3.0], [0, -Math.PI * 0.72, 0], [2.0, 3.2]),
      // Subtle warm stone floor bounce
      panel(0xa69784, 0.42, [0, -2.6, 0], [-Math.PI / 2, 0, 0], [7, 7]),
    ];

    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    for (const d of disposables) {
      d.geo.dispose();
      d.mat.dispose();
    }
    return rt;
  } catch {
    return null;
  }
}

// Shared anatomical shader primitives & 4-stop Vitruvian intensity palette (LINEAR RGB)
// Matches anatomy.mjs intensityToMuscleColor: Low sage-teal -> Secondary chartreuse-gold -> High amber-orange -> Peak coral-crimson
const MUSCLE_GLSL_CORE = /* glsl */ `
varying vec3 vBindPos;
varying vec3 vBindNorm;
uniform float uMuscles[18];
uniform float uMuscleOpacity;

float fwBand(float v, float a, float b, float fa, float fb) {
  return smoothstep(a - fa, a + fa, v) * (1.0 - smoothstep(b - fb, b + fb, v));
}

float fwStriate(float along, float across, float freq, float bundleFreq) {
  float wave = across * freq + sin(along * 24.0) * 0.50;
  float fine = 0.5 + 0.5 * sin(wave);
  float fineRidge = pow(fine, 0.68);
  float bundle = 0.5 + 0.5 * sin(across * bundleFreq + sin(along * 11.0) * 0.35);
  float groove = smoothstep(0.10, 0.92, fineRidge * 0.66 + bundle * 0.34);
  return clamp(groove, 0.0, 1.0);
}

void fwAccumMuscle(float act, float mask, float fiber, inout float bestAct, inout float bestEdge, inout float bestFiber) {
  if (act <= 0.01 || mask <= 0.005) return;
  float score = act * mask;
  float curScore = bestAct * bestEdge;
  if (score > curScore) {
    bestAct = act;
    bestEdge = mask;
    bestFiber = fiber;
  }
}

void fwMuscleColorRamp(float act, out vec3 colDeep, out vec3 colHi) {
  // 4 studio-calibrated LINEAR RGB stops aligned with the 2D Vitruvian muscle intensity legend:
  // Stop 0 (Low ~0.18):      cool sage-teal
  // Stop 1 (Secondary ~0.44): warm chartreuse-gold
  // Stop 2 (High ~0.74):     vivid amber-orange
  // Stop 3 (Peak ~0.95):     vivid striated coral-crimson
  vec3 d0 = vec3(0.007, 0.107, 0.070), h0 = vec3(0.028, 0.462, 0.285);
  vec3 d1 = vec3(0.112, 0.095, 0.004), h1 = vec3(0.585, 0.522, 0.024);
  vec3 d2 = vec3(0.176, 0.030, 0.001), h2 = vec3(0.842, 0.232, 0.013);
  vec3 d3 = vec3(0.107, 0.002, 0.001), h3 = vec3(0.812, 0.033, 0.013);

  float t01 = smoothstep(0.16, 0.42, act);
  float t12 = smoothstep(0.46, 0.72, act);
  float t23 = smoothstep(0.74, 0.94, act);

  colDeep = mix(d0, d1, t01);
  colDeep = mix(colDeep, d2, t12);
  colDeep = mix(colDeep, d3, t23);

  colHi = mix(h0, h1, t01);
  colHi = mix(colHi, h2, t12);
  colHi = mix(colHi, h3, t23);
}
`;

const MUSCLE_GLSL_HELPERS = /* glsl */ `
${MUSCLE_GLSL_CORE}
varying vec4 vPartMask;
varying vec4 vSubMask;
uniform vec4 uAnatA; // (yHips, ySpine1, ySpine2, yNeck)
uniform vec4 uAnatB; // (xShoulder, xArm, xForeArm, xHand)
uniform vec4 uAnatC; // (yArm, yUpLeg, yKnee, yAnkle)
uniform vec4 uAnatD; // (wChest, wWaist, xThighCtr, isFemale)
uniform vec4 uAnatE; // (wNeckBase, wHip, xShinCtr, zArm)
uniform float uHasSkinWeights;

// Landmark-anchored anatomical contour lines for sculptural studio maquette depth
float fwSculptAO(vec3 p, vec3 n) {
  float ySpine2 = uAnatA.z, yNeck = uAnatA.w;
  float xArm = uAnatB.y;
  float yArm = uAnatC.x, yUpLeg = uAnatC.y;
  float wChest = uAnatD.x, wWaist = uAnatD.y, isFemale = uAnatD.w;

  float ax = abs(p.x);
  float y = p.y;
  float nz = n.z;
  float ao = 1.0;

  // Linea alba & spinal furrow
  float midline = (1.0 - smoothstep(0.0, 0.014, ax)) * fwBand(y, yUpLeg + 0.02, yNeck - 0.03, 0.03, 0.03);
  ao -= 0.11 * midline * max(smoothstep(0.45, 0.85, nz), smoothstep(-0.45, -0.85, nz));
  // Lower pectoral / inframammary crease (calibrated for Male & Female)
  float pecBase = mix(ySpine2 - 0.042, ySpine2 - 0.060, isFemale);
  float pecFold = exp(-pow((y - (pecBase + 0.024 * smoothstep(0.06, wChest * 0.92, ax))) / 0.011, 2.0))
    * fwBand(ax, 0.025, wChest * 0.92, 0.015, 0.02) * smoothstep(0.25, 0.65, nz);
  ao -= 0.12 * pecFold;
  // Deltopectoral groove
  float deltSeam = exp(-pow((ax - (xArm + 0.020)) / 0.012, 2.0)) * fwBand(y, yArm - 0.065, yArm + 0.065, 0.02, 0.02) * smoothstep(0.15, 0.55, nz);
  ao -= 0.10 * deltSeam;
  // Subgluteal crease
  float gluteFold = exp(-pow((y - (yUpLeg - 0.138)) / 0.012, 2.0)) * fwBand(ax, 0.02, 0.145, 0.015, 0.02) * smoothstep(-0.20, -0.60, nz);
  ao -= 0.14 * gluteFold;
  // Subtle rectus abdominal tendinous bands
  float abTop = mix(ySpine2 - 0.056, ySpine2 - 0.072, isFemale);
  float abGrid = fwBand(y, yUpLeg + 0.032, abTop, 0.02, 0.02) * fwBand(ax, 0.012, wWaist * 0.54, 0.008, 0.012)
    * smoothstep(0.55, 0.85, nz) * (1.0 - smoothstep(-0.35, 0.25, sin((y - (yUpLeg + 0.035)) * 78.0)));
  ao -= 0.07 * abGrid;
  return clamp(ao, 0.80, 1.0);
}

void fwEvalMuscles(vec3 p, vec3 n, out float outAct, out float outFiber, out float outEdge) {
  outAct = 0.0;
  outFiber = 0.5;
  outEdge = 0.0;

  float yHips = uAnatA.x, ySpine1 = uAnatA.y, ySpine2 = uAnatA.z, yNeck = uAnatA.w;
  float xArm = uAnatB.y, xForeArm = uAnatB.z, xHand = uAnatB.w;
  float yArm = uAnatC.x, yUpLeg = uAnatC.y, yKnee = uAnatC.z, yAnkle = uAnatC.w;
  float wChest = uAnatD.x, wWaist = uAnatD.y, xThighCtr = uAnatD.z, isFemale = uAnatD.w;
  float wHip = uAnatE.y, xShinCtr = uAnatE.z, zArm = uAnatE.w;

  float ax = abs(p.x);
  float y = p.y;
  float z = p.z;
  float nx = n.x * (p.x >= 0.0 ? 1.0 : -1.0);
  float ny = n.y;
  float nz = n.z;

  // Bone skin-weight macro/sub-compartment masks (exact on SkinnedMesh, geometric fallback on non-skinned mocks)
  float fbTorso = (1.0 - smoothstep(wChest - 0.012, wChest + 0.032, ax)) * fwBand(y, yUpLeg - 0.02, yNeck + 0.08, 0.04, 0.04);
  float fbArm = smoothstep(xArm + 0.005, xArm + 0.050, ax) * smoothstep(yArm - 0.13, yArm - 0.06, y);
  float fbLeg = (1.0 - smoothstep(wHip + 0.005, wHip + 0.055, ax)) * (1.0 - smoothstep(yUpLeg + 0.03, yHips + 0.04, y));
  float fbClav = (1.0 - smoothstep(xArm + 0.03, xArm + 0.07, ax)) * fwBand(y, ySpine2 + 0.07, yNeck + 0.085, 0.03, 0.025);

  float wTorso = mix(fbTorso, vPartMask.x, uHasSkinWeights);
  float wArm = mix(fbArm, vPartMask.y, uHasSkinWeights);
  float wLeg = mix(fbLeg, vPartMask.z, uHasSkinWeights);
  float wClavNeck = mix(fbClav, vPartMask.w, uHasSkinWeights);

  float wHips = mix(fbTorso * (1.0 - smoothstep(yHips + 0.01, yHips + 0.07, y)), vSubMask.x, uHasSkinWeights);
  float wSpine = clamp(wTorso - wHips, 0.0, 1.0);
  float wForearm = mix(fbArm * fwBand(ax, xForeArm, xHand, 0.025, 0.020), vSubMask.y, uHasSkinWeights);
  float wHand = mix(fbArm * smoothstep(xHand - 0.010, xHand + 0.025, ax), vSubMask.z, uHasSkinWeights);
  float wUpperArm = clamp(wArm - wForearm - wHand, 0.0, 1.0);
  float wShinFoot = mix(fbLeg * (1.0 - smoothstep(yKnee - 0.01, yKnee + 0.03, y)), vSubMask.w, uHasSkinWeights);
  float wThigh = clamp(wLeg - wShinFoot, 0.0, 1.0);

  // Strict anatomical compartment isolation gates (zero arm<->torso<->leg<->head bleed)
  float gateTorsoOnly = smoothstep(0.35, 0.78, wTorso + wClavNeck) * (1.0 - smoothstep(0.18, 0.45, wArm)) * (1.0 - smoothstep(0.18, 0.48, wLeg));
  float gateUpperArm = smoothstep(0.38, 0.78, wUpperArm) * (1.0 - smoothstep(0.25, 0.55, wForearm + wHand));
  float gateForearm = smoothstep(0.38, 0.78, wForearm) * (1.0 - smoothstep(0.28, 0.58, wHand));
  float gateHand = smoothstep(0.45, 0.82, wHand);
  float gateThigh = smoothstep(0.42, 0.80, wThigh) * (1.0 - smoothstep(0.28, 0.58, wShinFoot));
  float gateShin = smoothstep(0.45, 0.82, wShinFoot);
  float gateDelt = smoothstep(0.20, 0.58, wUpperArm) * smoothstep(0.45, 0.85, wUpperArm + wClavNeck) * (1.0 - smoothstep(0.20, 0.48, wTorso));

  // T-pose arm cross-section septa (palm = -Y, dorsum = +Y, thumb/radial = +Z, pinky/ulnar = -Z)
  float foreAxis = (-ny) * 0.88 + (-nz) * 0.48; // + palmar/ulnar flexors, - dorsal/radial extensors
  float armAxis = nz * 0.88 + ny * 0.48;        // + anterior biceps, - posterior triceps

  // 0: finger_flexors (palmar & ulnar forearm flexor compartment + palmar hand & fingers)
  {
    float foreMask = gateForearm * fwBand(ax, xForeArm + 0.008, xHand - 0.006, 0.022, 0.016) * smoothstep(-0.04, 0.26, foreAxis);
    float handMask = gateHand * smoothstep(0.06, 0.42, -ny);
    float m = max(foreMask, handMask * 0.90);
    float fib = fwStriate(ax, (z - zArm) * 1.45 + (y - yArm) * 0.65, 160.0, 48.0);
    fwAccumMuscle(uMuscles[0], m, fib, outAct, outEdge, outFiber);
  }
  // 1: forearm_extensors_pronators (dorsal & radial forearm / brachioradialis; stops cleanly at wrist!)
  {
    float m = gateForearm * fwBand(ax, xForeArm - 0.004, xHand - 0.012, 0.022, 0.016) * smoothstep(0.04, -0.26, foreAxis);
    float fib = fwStriate(ax, (y - yArm) * 1.35 + (z - zArm) * 0.90, 155.0, 46.0);
    fwAccumMuscle(uMuscles[1], m, fib, outAct, outEdge, outFiber);
  }
  // 2: lats_teres (lateral-posterior V-wing cleanly outside lumbar erectors & trapezius diamond)
  {
    float tFracTrap = clamp((y - (ySpine1 + 0.01)) / ((yNeck + 0.065) - (ySpine1 + 0.01)), 0.0, 1.0);
    float trapEdge = mix(0.044, mix(xArm * 0.96, xArm * 0.90, isFemale), sin(tFracTrap * 3.14159)) * smoothstep(ySpine1 - 0.02, ySpine1 + 0.03, y);
    float latInner = max(wWaist * 0.62, trapEdge - 0.004);
    float latOuter = mix(wWaist * 0.98, wChest * 1.08, smoothstep(ySpine1 - 0.08, yArm - 0.03, y));
    float m = gateTorsoOnly * fwBand(y, yHips + 0.095, yArm - 0.010, 0.026, 0.024)
      * smoothstep(latInner - 0.014, latInner + 0.014, ax)
      * (1.0 - smoothstep(latOuter - 0.020, latOuter + 0.020, ax))
      * smoothstep(0.18, -0.18, nz);
    float u = ax * 0.72 + y * 0.69;
    float v = -ax * 0.69 + y * 0.72;
    float fib = fwStriate(u, v, 128.0, 36.0);
    fwAccumMuscle(uMuscles[2], m, fib, outAct, outEdge, outFiber);
  }
  // 3: upper_back_scapular (trapezius diamond + rhomboids + scapular ridge; zero head/deltoid bleed)
  {
    float tFrac = clamp((y - (ySpine1 + 0.01)) / ((yNeck + 0.065) - (ySpine1 + 0.01)), 0.0, 1.0);
    float trapW = mix(0.044, mix(xArm * 0.96, xArm * 0.90, isFemale), sin(tFrac * 3.14159));
    float backFace = smoothstep(-0.04, -0.36, nz);
    float upperRidge = smoothstep(yArm + 0.012, yNeck + 0.020, y) * smoothstep(0.24, 0.62, ny) * smoothstep(0.32, -0.05, nz)
      * (1.0 - smoothstep(xArm * 0.78, xArm * 1.00, ax));
    float occiputCut = 1.0 - smoothstep(yNeck + 0.058, yNeck + 0.084, y);
    float m = gateTorsoOnly * occiputCut * fwBand(y, ySpine1 + 0.024, yNeck + 0.072, 0.024, 0.022)
      * (1.0 - smoothstep(trapW - 0.016, trapW + 0.016, ax))
      * max(backFace, upperRidge);
    float u = ax * 0.8 + (yNeck - y) * 0.6;
    float v = -ax * 0.6 + (yNeck - y) * 0.8;
    float fib = fwStriate(u, v, 132.0, 40.0);
    fwAccumMuscle(uMuscles[3], m, fib, outAct, outEdge, outFiber);
  }
  // 4: biceps_brachialis (anterior-superior upper arm cleanly between deltoid insertion & elbow crease)
  {
    float m = gateUpperArm * fwBand(ax, xArm + 0.104, xForeArm - 0.010, 0.022, 0.020) * smoothstep(-0.04, 0.28, armAxis);
    float fib = fwStriate(ax, (y - yArm) * 1.4 + (z - zArm) * 0.6, 150.0, 44.0);
    fwAccumMuscle(uMuscles[4], m, fib, outAct, outEdge, outFiber);
  }
  // 5: pecs (paired fan-shaped pectoralis major with sternal cleft, Male/Female contour, deltopectoral stop)
  {
    float baseFloor = mix(ySpine2 - 0.046, ySpine2 - 0.064, isFemale);
    float pecFloor = baseFloor + 0.026 * smoothstep(0.065, wChest * 0.92, ax) + 0.012 * (1.0 - smoothstep(0.01, 0.038, ax));
    float m = gateTorsoOnly * fwBand(y, pecFloor, yNeck - 0.030, 0.018, 0.022)
      * smoothstep(0.007, 0.022, ax) * (1.0 - smoothstep(wChest * 0.90, wChest * 1.08, ax))
      * smoothstep(0.14, 0.44, nz);
    vec2 toIns = vec2((xArm + 0.080) - ax, (yArm - 0.010) - y);
    float ang = atan(toIns.y, toIns.x);
    float fib = fwStriate(length(toIns), ang * 0.26, 140.0, 42.0);
    fwAccumMuscle(uMuscles[5], m, fib, outAct, outEdge, outFiber);
  }
  // 6: anterior_delts (clavicular anterior deltoid head)
  {
    float m = gateDelt * fwBand(ax, xArm + 0.002, xArm + 0.086, 0.020, 0.020)
      * fwBand(y, yArm - 0.064, yArm + 0.076, 0.022, 0.022)
      * smoothstep(0.14, 0.46, nz) * (1.0 - smoothstep(0.55, 0.85, ny));
    float fib = fwStriate(ax - y * 0.4, y + ax * 0.4, 146.0, 44.0);
    fwAccumMuscle(uMuscles[6], m, fib, outAct, outEdge, outFiber);
  }
  // 7: lateral_posterior_delts (acromial lateral dome & posterior spinous deltoid head)
  {
    float capOrient = max(smoothstep(0.24, 0.62, ny), smoothstep(0.04, -0.32, nz));
    float m = gateDelt * fwBand(ax, xArm + 0.002, xArm + 0.088, 0.020, 0.020)
      * fwBand(y, yArm - 0.064, yArm + 0.080, 0.022, 0.022)
      * capOrient * (1.0 - smoothstep(0.14, 0.44, nz));
    float fib = fwStriate(ax + y * 0.35, (z - zArm) * 1.1 - (y - yArm) * 0.4, 142.0, 42.0);
    fwAccumMuscle(uMuscles[7], m, fib, outAct, outEdge, outFiber);
  }
  // 8: triceps (posterior & inferior upper arm horseshoe)
  {
    float m = gateUpperArm * fwBand(ax, xArm + 0.104, xForeArm - 0.006, 0.022, 0.020) * smoothstep(0.04, -0.28, armAxis);
    float fib = fwStriate(ax, (y - yArm) * 1.3 - (z - zArm) * 0.8, 150.0, 44.0);
    fwAccumMuscle(uMuscles[8], m, fib, outAct, outEdge, outFiber);
  }
  // 9: core_anterior (rectus abdominis with linea alba & horizontal tendinous inscriptions)
  {
    float abW = mix(wWaist * 0.42, wWaist * 0.62, smoothstep(yUpLeg + 0.01, ySpine1 - 0.01, y));
    float abTop = mix(ySpine2 - 0.052, ySpine2 - 0.070, isFemale);
    float lineaAlba = smoothstep(0.004, 0.014, ax);
    float tendBands = 0.74 + 0.26 * smoothstep(-0.55, 0.25, sin((y - (yUpLeg + 0.030)) * 78.0));
    float m = gateTorsoOnly * fwBand(y, yUpLeg + 0.024, abTop, 0.020, 0.018)
      * lineaAlba * (1.0 - smoothstep(abW - 0.012, abW + 0.014, ax))
      * smoothstep(0.36, 0.66, nz) * tendBands;
    float fib = fwStriate(y, ax, 146.0, 42.0);
    fwAccumMuscle(uMuscles[9], m, fib, outAct, outEdge, outFiber);
  }
  // 10: core_obliques (external obliques & serratus flank cleanly lateral to linea semilunaris)
  {
    float abW = mix(wWaist * 0.42, wWaist * 0.62, smoothstep(yUpLeg + 0.01, ySpine1 - 0.01, y));
    float obTop = mix(ySpine2 - 0.040, ySpine2 - 0.058, isFemale);
    float m = gateTorsoOnly * fwBand(y, yHips + 0.002, obTop, 0.020, 0.020)
      * smoothstep(abW - 0.002, abW + 0.020, ax)
      * smoothstep(-0.18, 0.16, nz) * (1.0 - smoothstep(0.48, 0.76, nz));
    float u = ax * 0.62 + y * 0.78;
    float v = -ax * 0.78 + y * 0.62;
    float fib = fwStriate(u, v, 132.0, 38.0);
    fwAccumMuscle(uMuscles[10], m, fib, outAct, outEdge, outFiber);
  }
  // 11: lower_back_erectors (paired lumbar erector spinae columns strictly on Spine, zero glute bleed)
  {
    float spinalGroove = smoothstep(0.006, 0.017, ax);
    float gateSpine = smoothstep(0.32, 0.72, wSpine) * gateTorsoOnly;
    float m = gateSpine * fwBand(y, yHips + 0.004, ySpine1 + 0.008, 0.022, 0.020)
      * spinalGroove * (1.0 - smoothstep(wWaist * 0.48, wWaist * 0.64, ax))
      * smoothstep(-0.28, -0.60, nz);
    float fib = fwStriate(y, ax, 146.0, 44.0);
    fwAccumMuscle(uMuscles[11], m, fib, outAct, outEdge, outFiber);
  }
  // 12: glutes (gluteus maximus & lateral gluteus medius; zero erector or hamstring bleed)
  {
    float gateGlute = smoothstep(0.14, 0.44, wHips) * (1.0 - smoothstep(0.28, 0.62, wSpine)) * (1.0 - smoothstep(0.15, 0.45, wArm));
    float cleft = smoothstep(0.007, 0.022, ax);
    float postOrMedius = max(
      smoothstep(-0.04, -0.36, nz),
      smoothstep(yUpLeg - 0.03, yHips - 0.01, y) * smoothstep(0.45, 0.78, nx) * smoothstep(0.18, -0.14, nz)
    );
    float m = gateGlute * fwBand(y, yUpLeg - 0.136, yHips + 0.012, 0.022, 0.022)
      * cleft * (1.0 - smoothstep(wHip * 0.94, wHip * 1.14, ax))
      * postOrMedius;
    float u = ax * 0.82 - y * 0.57;
    float v = ax * 0.57 + y * 0.82;
    float fib = fwStriate(u, v, 118.0, 34.0);
    fwAccumMuscle(uMuscles[12], m, fib, outAct, outEdge, outFiber);
  }
  // 13: quads (rectus femoris, vastus lateralis & medial VMO teardrop above patella)
  {
    float kneeCut = yKnee + 0.006 + 0.026 * (1.0 - smoothstep(0.026, 0.062, abs(ax - xThighCtr)));
    float vmoAllow = mix(smoothstep(-0.34, -0.02, nx), 1.0, 1.0 - smoothstep(yKnee + 0.030, yKnee + 0.080, y));
    float m = gateThigh * fwBand(y, kneeCut, yUpLeg - 0.064, 0.020, 0.020)
      * smoothstep(xThighCtr - 0.048, xThighCtr - 0.020, ax)
      * vmoAllow
      * max(smoothstep(0.08, 0.42, nz), smoothstep(0.32, 0.70, nx) * smoothstep(-0.18, 0.16, nz));
    float fib = fwStriate(y, (ax - xThighCtr) + z * 0.35, 134.0, 40.0);
    fwAccumMuscle(uMuscles[13], m, fib, outAct, outEdge, outFiber);
  }
  // 14: hamstrings (posterior thigh strictly below subgluteal fold to popliteal fossa)
  {
    float gateHam = gateThigh * (1.0 - smoothstep(0.14, 0.42, wHips));
    float m = gateHam * fwBand(y, yKnee + 0.018, yUpLeg - 0.142, 0.022, 0.022)
      * smoothstep(xThighCtr - 0.048, xThighCtr - 0.020, ax)
      * smoothstep(-0.34, -0.02, nx)
      * smoothstep(-0.14, -0.46, nz);
    float fib = fwStriate(y, ax - xThighCtr, 132.0, 38.0);
    fwAccumMuscle(uMuscles[14], m, fib, outAct, outEdge, outFiber);
  }
  // 15: hip_flexors_adductors (medial thigh adductors & anterior iliopsoas hip-flexor crease)
  {
    float adduct = gateThigh * fwBand(y, yKnee + 0.065, yUpLeg - 0.045, 0.024, 0.024)
      * (1.0 - smoothstep(xThighCtr - 0.032, xThighCtr - 0.008, ax))
      * smoothstep(-0.08, -0.44, nx);
    float gateHipFlex = smoothstep(0.45, 0.85, wHips + wThigh) * (1.0 - smoothstep(0.32, 0.65, wSpine));
    float hipFlex = gateHipFlex * fwBand(y, yUpLeg - 0.042, yUpLeg + 0.018, 0.018, 0.018)
      * smoothstep(0.024, 0.050, ax) * (1.0 - smoothstep(wHip * 0.76, wHip * 0.94, ax))
      * smoothstep(0.28, 0.60, nz);
    float m = max(adduct, hipFlex);
    float fib = fwStriate(y, z * 1.1 + ax * 0.5, 138.0, 40.0);
    fwAccumMuscle(uMuscles[15], m, fib, outAct, outEdge, outFiber);
  }
  // 16: calves_achilles (twin-head gastrocnemius & soleus tapering into Achilles tendon)
  {
    float calfW = mix(0.024, 0.062, smoothstep(yAnkle + 0.05, yAnkle + 0.25, y));
    float m = gateShin * fwBand(y, yAnkle + 0.022, yKnee - 0.032, 0.032, 0.024)
      * (1.0 - smoothstep(calfW, calfW + 0.028, abs(ax - xShinCtr)))
      * smoothstep(-0.10, -0.44, nz);
    float fib = fwStriate(y, (ax - xShinCtr) * 1.2, 145.0, 42.0);
    fwAccumMuscle(uMuscles[16], m, fib, outAct, outEdge, outFiber);
  }
  // 17: tibialis_foot (anterior-lateral shin lateral to tibial crest & foot dorsum)
  {
    float shin = gateShin * fwBand(y, yAnkle + 0.006, yKnee - 0.052, 0.022, 0.022)
      * smoothstep(xShinCtr - 0.024, xShinCtr + 0.004, ax)
      * max(smoothstep(0.16, 0.48, nz), smoothstep(0.35, 0.70, nx) * smoothstep(-0.12, 0.22, nz));
    float foot = gateShin * (1.0 - smoothstep(yAnkle - 0.018, yAnkle + 0.015, y)) * smoothstep(0.05, 0.38, ny);
    float m = max(shin, foot * 0.85);
    float fib = fwStriate(y, ax - xShinCtr, 150.0, 44.0);
    fwAccumMuscle(uMuscles[17], m, fib, outAct, outEdge, outFiber);
  }
}
`;

// Dedicated anatomical muscle shader for articulated 2-hand closeup rig (assets/hand_rig.glb)
// Bind pose: fingers +Y, wrist y=0, palm +Z, dorsum -Z, ulnar/pinky lateral (+x*sideSign), radial/thumb medial (-x*sideSign)
const HAND_MUSCLE_GLSL_HELPERS = /* glsl */ `
${MUSCLE_GLSL_CORE}
varying vec2 vHandPartMask; // (wForearm, wHand)

void fwEvalHandMuscles(vec3 p, vec3 n, out float outAct, out float outFiber, out float outEdge) {
  outAct = 0.0;
  outFiber = 0.5;
  outEdge = 0.0;

  float sideSign = p.x >= 0.0 ? 1.0 : -1.0;
  float nUlnar = n.x * sideSign;
  float compAxis = n.z * 0.88 + nUlnar * 0.48; // + palmar/ulnar flexors, - dorsal/radial extensors

  float gateFore = smoothstep(0.35, 0.78, vHandPartMask.x) * (1.0 - smoothstep(-0.012, 0.004, p.y));
  float gateHand = smoothstep(0.45, 0.85, vHandPartMask.y) * smoothstep(-0.015, 0.008, p.y);

  // 0: finger_flexors (palmar & ulnar forearm flexors + palmar hand & finger flexors)
  {
    float fore = gateFore * smoothstep(-0.04, 0.24, compAxis);
    float palmFingers = gateHand * smoothstep(0.08, 0.42, n.z) * (1.0 - smoothstep(0.165, 0.185, p.y));
    float m = max(fore, palmFingers * 0.88);
    float fib = fwStriate(p.y, p.x * 1.35 + p.z * 0.55, 195.0, 56.0);
    fwAccumMuscle(uMuscles[0], m, fib, outAct, outEdge, outFiber);
  }
  // 1: forearm_extensors_pronators (dorsal & radial forearm compartment stopping cleanly at wrist!)
  {
    float m = gateFore * smoothstep(0.04, -0.24, compAxis);
    float fib = fwStriate(p.y, p.x * 1.35 - p.z * 0.65, 190.0, 54.0);
    fwAccumMuscle(uMuscles[1], m, fib, outAct, outEdge, outFiber);
  }
}
`;

const DEFAULT_HUMAN_LANDMARKS = Object.freeze({
  yHips: 0.9801, ySpine1: 1.1706, ySpine2: 1.2561, yNeck: 1.4127,
  xShoulder: 0.0429, xArm: 0.1425, xForeArm: 0.4041, xHand: 0.6702,
  yArm: 1.3540, yUpLeg: 0.9167, yKnee: 0.4998, yAnkle: 0.0824,
  wChest: 0.1754, wWaist: 0.1334, xThighCtr: 0.0905, isFemale: 0.0,
  wNeckBase: 0.1210, wHip: 0.1727, xShinCtr: 0.0861, zArm: -0.0472,
  hasSkinWeights: 0.0,
});

function classifyAnatomicalBone(rawName) {
  const bn = (rawName || '').replace(/^mixamorig:?/i, '');
  if (bn === 'Hips') return 'hips';
  if (/^Spine\d*$/.test(bn)) return 'spine';
  if (/^(Left|Right)Shoulder$/.test(bn) || bn === 'Neck') return 'clavNeck';
  if (/^Head/.test(bn)) return 'head';
  if (/^(Left|Right)Arm$/.test(bn)) return 'upperArm';
  if (/^(Left|Right)ForeArm$/.test(bn)) return 'forearm';
  if (/^(Left|Right)Hand/.test(bn)) return 'hand';
  if (/^(Left|Right)UpLeg$/.test(bn)) return 'thigh';
  if (/^(Left|Right)(Leg|Foot|Toe)/.test(bn)) return 'shinFoot';
  return 'other';
}

function buildHumanAnatUniforms(rigRoot) {
  rigRoot.updateMatrixWorld(true);
  const bonePos = {};
  rigRoot.traverse((o) => {
    if (!o.isBone) return;
    const bn = (o.name || '').replace(/^mixamorig:?/i, '');
    const v = new THREE.Vector3();
    o.getWorldPosition(v);
    bonePos[bn] = v;
  });
  const avgAbsX = (a, b, fb) => (bonePos[a] && bonePos[b]) ? (Math.abs(bonePos[a].x) + Math.abs(bonePos[b].x)) * 0.5 : fb;
  const avgY = (a, b, fb) => (bonePos[a] && bonePos[b]) ? (bonePos[a].y + bonePos[b].y) * 0.5 : fb;
  const avgZ = (a, b, fb) => (bonePos[a] && bonePos[b]) ? (bonePos[a].z + bonePos[b].z) * 0.5 : fb;

  const yHips = bonePos.Hips?.y ?? DEFAULT_HUMAN_LANDMARKS.yHips;
  const ySpine1 = bonePos.Spine1?.y ?? DEFAULT_HUMAN_LANDMARKS.ySpine1;
  const ySpine2 = bonePos.Spine2?.y ?? DEFAULT_HUMAN_LANDMARKS.ySpine2;
  const yNeck = bonePos.Neck?.y ?? DEFAULT_HUMAN_LANDMARKS.yNeck;
  const xShoulder = avgAbsX('LeftShoulder', 'RightShoulder', DEFAULT_HUMAN_LANDMARKS.xShoulder);
  const xArm = avgAbsX('LeftArm', 'RightArm', DEFAULT_HUMAN_LANDMARKS.xArm);
  const xForeArm = avgAbsX('LeftForeArm', 'RightForeArm', DEFAULT_HUMAN_LANDMARKS.xForeArm);
  const xHand = avgAbsX('LeftHand', 'RightHand', DEFAULT_HUMAN_LANDMARKS.xHand);
  const yArm = avgY('LeftArm', 'RightArm', DEFAULT_HUMAN_LANDMARKS.yArm);
  const zArm = avgZ('LeftArm', 'RightArm', DEFAULT_HUMAN_LANDMARKS.zArm);
  const yUpLeg = avgY('LeftUpLeg', 'RightUpLeg', DEFAULT_HUMAN_LANDMARKS.yUpLeg);
  const yKnee = avgY('LeftLeg', 'RightLeg', DEFAULT_HUMAN_LANDMARKS.yKnee);
  const yAnkle = avgY('LeftFoot', 'RightFoot', DEFAULT_HUMAN_LANDMARKS.yAnkle);

  let wChest = 0, wWaist = 0, wHip = 0, wNeckBase = 0, zChest = 0;
  let thighSum = 0, thighN = 0, shinSum = 0, shinN = 0;
  let hasTop = false;
  let hasSkinned = false;

  rigRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const count = pos.count;
    const matNames = Array.isArray(obj.material) ? obj.material.map((m) => m?.name || '').join(' ') : (obj.material?.name || '');
    if (/(^|[_-])top($|[_-])/i.test(matNames)) hasTop = true;

    const si = obj.geometry.attributes.skinIndex;
    const sw = obj.geometry.attributes.skinWeight;
    const bones = obj.skeleton?.bones;
    const isSkinned = Boolean(obj.isSkinnedMesh && si && sw && bones?.length);

    const partArr = new Float32Array(count * 4);
    const subArr = new Float32Array(count * 4);
    if (isSkinned) {
      hasSkinned = true;
      const boneClasses = bones.map((b) => classifyAnatomicalBone(b?.name));
      const isBodySample = classifyRigMaterialRole(matNames, obj.name) !== 'native';
      for (let i = 0; i < count; i++) {
        let wTorso = 0, wArm = 0, wLeg = 0, wClavNeck = 0;
        let wHips = 0, wForearm = 0, wHand = 0, wShinFoot = 0;
        const i0 = si.getX(i), i1 = si.getY(i), i2 = si.getZ(i), i3 = si.getW(i);
        const s0 = sw.getX(i), s1 = sw.getY(i), s2 = sw.getZ(i), s3 = sw.getW(i);
        const pairs = [[i0, s0], [i1, s1], [i2, s2], [i3, s3]];
        for (let k = 0; k < 4; k++) {
          const wt = pairs[k][1];
          if (wt <= 0) continue;
          const cls = boneClasses[pairs[k][0]];
          if (cls === 'hips') { wTorso += wt; wHips += wt; }
          else if (cls === 'spine') { wTorso += wt; }
          else if (cls === 'clavNeck') { wClavNeck += wt; }
          else if (cls === 'upperArm') { wArm += wt; }
          else if (cls === 'forearm') { wArm += wt; wForearm += wt; }
          else if (cls === 'hand') { wArm += wt; wHand += wt; }
          else if (cls === 'thigh') { wLeg += wt; }
          else if (cls === 'shinFoot') { wLeg += wt; wShinFoot += wt; }
        }
        const o4 = i * 4;
        partArr[o4] = wTorso;
        partArr[o4 + 1] = wArm;
        partArr[o4 + 2] = wLeg;
        partArr[o4 + 3] = wClavNeck;
        subArr[o4] = wHips;
        subArr[o4 + 1] = wForearm;
        subArr[o4 + 2] = wHand;
        subArr[o4 + 3] = wShinFoot;

        if (isBodySample) {
          const ax = Math.abs(pos.getX(i));
          const y = pos.getY(i);
          const z = pos.getZ(i);
          const wThigh = Math.max(0, wLeg - wShinFoot);
          if (wTorso > 0.5 && y > ySpine2 - 0.015 && y < ySpine2 + 0.065) {
            if (ax > wChest) wChest = ax;
            if (z > zChest) zChest = z;
          }
          if (wTorso > 0.5 && y > yHips + 0.075 && y < ySpine1 - 0.045 && ax > wWaist) wWaist = ax;
          if (wTorso + wThigh > 0.5 && y > yUpLeg - 0.05 && y < yUpLeg + 0.03 && ax > wHip) wHip = ax;
          if (y > yNeck - 0.030 && y < yNeck + 0.005 && ax < xArm * 0.85 && ax > wNeckBase) wNeckBase = ax;
          if (wThigh > 0.85 && y > yKnee + 0.10 && y < yUpLeg - 0.12) { thighSum += ax; thighN++; }
          if (wShinFoot > 0.85 && y > yAnkle + 0.12 && y < yKnee - 0.10) { shinSum += ax; shinN++; }
        }
      }
    }
    obj.geometry.setAttribute('aPartMask', new THREE.BufferAttribute(partArr, 4));
    obj.geometry.setAttribute('aSubMask', new THREE.BufferAttribute(subArr, 4));
  });

  const isFemale = (hasTop || zChest > 0.118) ? 1.0 : 0.0;
  return {
    uAnatA: { value: new THREE.Vector4(yHips, ySpine1, ySpine2, yNeck) },
    uAnatB: { value: new THREE.Vector4(xShoulder, xArm, xForeArm, xHand) },
    uAnatC: { value: new THREE.Vector4(yArm, yUpLeg, yKnee, yAnkle) },
    uAnatD: { value: new THREE.Vector4(wChest || DEFAULT_HUMAN_LANDMARKS.wChest, wWaist || DEFAULT_HUMAN_LANDMARKS.wWaist, thighN ? thighSum / thighN : DEFAULT_HUMAN_LANDMARKS.xThighCtr, isFemale) },
    uAnatE: { value: new THREE.Vector4(wNeckBase || DEFAULT_HUMAN_LANDMARKS.wNeckBase, wHip || DEFAULT_HUMAN_LANDMARKS.wHip, shinN ? shinSum / shinN : DEFAULT_HUMAN_LANDMARKS.xShinCtr, zArm) },
    uHasSkinWeights: { value: hasSkinned ? 1.0 : 0.0 },
  };
}

const NON_MUSCLE_SLOT_RE = /(^|[_-])(hair|brow|brows|eyebrow|eyebrows|eye|eyes|eyewhite|eyepupil|iris|pupil|cornea|lash|lashes|eyelash|eyelashes|mouth|lip|lips|teeth|tongue|shoe|shoes|shoesole|sneaker|sneakers|sole|soles|sock|socks|lace|laces|accent|accents|trim|belt|watch|cap|hat)($|[_-])/i;
const GARMENT_MUSCLE_SLOT_RE = /(^|[_-])(top|shirt|tank|singlet|shorts|short|pant|tight|legging|apparel|outfit|cloth)($|[_-])/i;

export function classifyRigMaterialRole(matName = '', meshName = '') {
  const combined = `${matName || ''} ${meshName || ''}`;
  if (NON_MUSCLE_SLOT_RE.test(matName || '') || NON_MUSCLE_SLOT_RE.test(meshName || '')) {
    return 'native';
  }
  if (GARMENT_MUSCLE_SLOT_RE.test(matName || '') || GARMENT_MUSCLE_SLOT_RE.test(meshName || '')) {
    return 'garment';
  }
  if (/skin|body|flesh|head|torso|limb/i.test(combined)) {
    return 'skin';
  }
  return 'skin';
}

function isBodyOutfitAccentSlot(matName = '', meshName = '') {
  return /(^|[_-])(accent|accents|trim)($|[_-])/i.test(matName || '')
    && /body/i.test(meshName || '')
    && !/shoe|sneaker|hat|cap|eye/i.test(meshName || '');
}

function defaultAnatUniforms() {
  const L = DEFAULT_HUMAN_LANDMARKS;
  return {
    uAnatA: { value: new THREE.Vector4(L.yHips, L.ySpine1, L.ySpine2, L.yNeck) },
    uAnatB: { value: new THREE.Vector4(L.xShoulder, L.xArm, L.xForeArm, L.xHand) },
    uAnatC: { value: new THREE.Vector4(L.yArm, L.yUpLeg, L.yKnee, L.yAnkle) },
    uAnatD: { value: new THREE.Vector4(L.wChest, L.wWaist, L.xThighCtr, L.isFemale) },
    uAnatE: { value: new THREE.Vector4(L.wNeckBase, L.wHip, L.xShinCtr, L.zArm) },
    uHasSkinWeights: { value: 0.0 },
  };
}

function createAnatomicalMuscleMaterial(muscleUniforms, sourceMat = null, role = 'skin', anatUniforms = null) {
  const hasNamedSourceColor = Boolean(
    sourceMat?.isMaterial &&
    sourceMat.color &&
    ((sourceMat.name && /^FW_/i.test(sourceMat.name)) || sourceMat.map),
  );
  const baseColor = hasNamedSourceColor
    ? sourceMat.color.clone()
    : new THREE.Color(role === 'garment' ? 0x3f6b5c : 0xdcc5b0); // Warm healthy sunlit base (never cold sad grey)
  const baseRough = hasNamedSourceColor && typeof sourceMat.roughness === 'number'
    ? sourceMat.roughness
    : (role === 'garment' ? 0.72 : 0.48);
  const baseMetal = hasNamedSourceColor && typeof sourceMat.metalness === 'number'
    ? sourceMat.metalness
    : 0.02;

  const detailTex = muscleUniforms.uDetailMap?.value ?? sourceMat?.aoMap ?? null;
  const mat = new THREE.MeshStandardMaterial({
    name: sourceMat?.name || `FW_Muscle_${role}`,
    color: baseColor,
    map: sourceMat?.map ?? null,
    normalMap: sourceMat?.normalMap ?? null,
    normalScale: sourceMat?.normalScale ? sourceMat.normalScale.clone() : new THREE.Vector2(role === 'garment' ? 0.50 : 0.90, role === 'garment' ? 0.50 : 0.90),
    roughnessMap: sourceMat?.roughnessMap ?? null,
    roughness: baseRough,
    metalness: baseMetal,
    envMapIntensity: role === 'garment' ? 0.82 : 0.96,
  });

  const isGarment = role === 'garment';
  const aoStrength = isGarment ? 0.42 : 0.88;
  const muscleOverlayScale = isGarment ? 0.90 : 1.0;
  const uGnmClayMix = muscleUniforms.uGnmClayMix ?? { value: 0.0 };
  const uEdgeflow = muscleUniforms.uEdgeflow ?? { value: 0.0 };
  const uRimColor = muscleUniforms.uRimColor ?? { value: new THREE.Color(0xfff3e0) };
  const uRimStrength = muscleUniforms.uRimStrength ?? { value: 0.14 };
  const uDetailMap = muscleUniforms.uDetailMap ?? { value: detailTex };
  const uHasDetailMap = muscleUniforms.uHasDetailMap ?? { value: detailTex ? 1.0 : 0.0 };
  const anat = anatUniforms ?? defaultAnatUniforms();

  mat.customProgramCacheKey = () => `fw-anatomical-muscle-v3-${role}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMuscles = muscleUniforms.uMuscles;
    shader.uniforms.uMuscleOpacity = muscleUniforms.uMuscleOpacity;
    shader.uniforms.uAoStrength = { value: aoStrength };
    shader.uniforms.uMuscleOverlayScale = { value: muscleOverlayScale };
    shader.uniforms.uDetailMap = uDetailMap;
    shader.uniforms.uHasDetailMap = uHasDetailMap;
    shader.uniforms.uGnmClayMix = uGnmClayMix;
    shader.uniforms.uEdgeflow = uEdgeflow;
    shader.uniforms.uRimColor = uRimColor;
    shader.uniforms.uRimStrength = uRimStrength;
    shader.uniforms.uAnatA = anat.uAnatA;
    shader.uniforms.uAnatB = anat.uAnatB;
    shader.uniforms.uAnatC = anat.uAnatC;
    shader.uniforms.uAnatD = anat.uAnatD;
    shader.uniforms.uAnatE = anat.uAnatE;
    shader.uniforms.uHasSkinWeights = anat.uHasSkinWeights;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aPartMask;\nattribute vec4 aSubMask;\nvarying vec3 vBindPos;\nvarying vec3 vBindNorm;\nvarying vec2 vDetailUv;\nvarying vec4 vPartMask;\nvarying vec4 vSubMask;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n#ifdef USE_NORMALMAP\n  vDetailUv = vNormalMapUv;\n#elif defined( USE_UV )\n  vDetailUv = vUv;\n#else\n  vDetailUv = vec2(0.0);\n#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBindPos = position;\nvBindNorm = normalize(normal);\nvPartMask = aPartMask;\nvSubMask = aSubMask;`);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uAoStrength;
uniform float uMuscleOverlayScale;
uniform sampler2D uDetailMap;
uniform float uHasDetailMap;
uniform float uGnmClayMix;
uniform float uEdgeflow;
uniform vec3 uRimColor;
uniform float uRimStrength;
varying vec2 vDetailUv;
${MUSCLE_GLSL_HELPERS}`,
      )
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 fwN = normalize(vBindNorm);
        float fwAct = 0.0;
        float fwFiber = 0.5;
        float fwEdge = 0.0;
        fwEvalMuscles(vBindPos, fwN, fwAct, fwFiber, fwEdge);

        // Sample baked 2K DetailMap (R=Cycles Cavity AO, G=Ridge Mask, B=GNM Quad Edgeflow!)
        vec3 fwDetail = uHasDetailMap > 0.5 ? texture2D(uDetailMap, vDetailUv).rgb : vec3(1.0, 0.5, 0.0);
        float fwProcAO = fwSculptAO(vBindPos, fwN);
        float fwBakedAO = mix(1.0, fwDetail.r, uAoStrength * 1.08);
        float fwAO = mix(mix(1.0, fwProcAO, uAoStrength), fwBakedAO * mix(1.0, fwProcAO, 0.35), uHasDetailMap);

        // Optional Google GNM signature satin cerulean-blue clay finish (0x4b93e2 in linear RGB)
        vec3 fwGnmBlue = vec3(0.072, 0.288, 0.765);
        vec3 fwSkinOrClay = mix(diffuseColor.rgb, fwGnmBlue, uGnmClayMix);
        vec3 fwBase = fwSkinOrClay * fwAO;

        // Optional Google GNM quad-only Edgeflow topology overlay from DetailMap.b
        vec3 fwEdgeCol = mix(fwBase * 0.62, vec3(0.025, 0.115, 0.380), uGnmClayMix);
        fwBase = mix(fwBase, fwEdgeCol, fwDetail.b * uEdgeflow * 0.48);

        // 4-stop Vitruvian intensity color ramp (Low teal -> Secondary chartreuse-gold -> High amber -> Peak crimson)
        vec3 fwMuscleDeep = vec3(0.0);
        vec3 fwMuscleHi = vec3(0.0);
        fwMuscleColorRamp(fwAct, fwMuscleDeep, fwMuscleHi);
        vec3 fwTendon = mix(vec3(0.540, 0.470, 0.410), fwMuscleHi, 0.36);
        vec3 fwMuscleCol = mix(fwMuscleDeep, fwMuscleHi, fwFiber) * (0.76 + 0.24 * fwAO);
        vec3 fwBlended = mix(fwTendon, fwMuscleCol, smoothstep(0.08, 0.40, fwEdge));
        float fwCoverage = smoothstep(0.05, 0.42, fwEdge);
        float fwStrength = clamp(0.46 + fwAct * 0.54, 0.0, 1.0) * smoothstep(0.04, 0.14, fwAct) * uMuscleOpacity * uMuscleOverlayScale;
        float fwMask = fwCoverage * fwStrength;
        diffuseColor.rgb = mix(fwBase, fwBlended, fwMask);
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float fwClayRough = mix(roughnessFactor, 0.48, uGnmClayMix);
        float fwRidgeRough = clamp(fwClayRough - 0.07 * fwDetail.g * uHasDetailMap, 0.26, 0.92);
        roughnessFactor = mix(fwRidgeRough, 0.34 + 0.22 * (1.0 - fwFiber), fwMask);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        float fwNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
        float fwFresnel = pow(1.0 - fwNdotV, 2.8);
        totalEmissiveRadiance += uRimColor * fwFresnel * uRimStrength * (0.65 + 0.35 * fwAO);
        totalEmissiveRadiance += fwMuscleHi * 0.052 * fwMask * smoothstep(0.45, 0.82, fwAct) * (0.35 + 0.65 * fwFiber);
      `);
  };
  return mat;
}

// Body outfit accent/trim material (waistband, shorts hem, sports-bra trim on GNM_BodyMesh):
// Keeps crisp coral-red native PBR in Athlete & Dark Stage, and seamlessly merges into unified GNM Blue maquette in GNM Blue mode!
function createBodyAccentMaterial(muscleUniforms, sourceMat, anatUniforms = null) {
  const mat = sourceMat.clone();
  if ('envMapIntensity' in mat) {
    mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 0.9, 0.92);
  }
  mat.userData = {
    ...(mat.userData || {}),
    isBodyAccent: true,
    nativeColorHex: mat.color ? mat.color.getHex() : 0xe35a38,
    nativeRoughness: typeof mat.roughness === 'number' ? mat.roughness : 0.48,
  };

  const uGnmClayMix = muscleUniforms.uGnmClayMix ?? { value: 0.0 };
  const uEdgeflow = muscleUniforms.uEdgeflow ?? { value: 0.0 };
  const uRimColor = muscleUniforms.uRimColor ?? { value: new THREE.Color(0xfff3e0) };
  const uRimStrength = muscleUniforms.uRimStrength ?? { value: 0.14 };
  const uDetailMap = muscleUniforms.uDetailMap ?? { value: null };
  const uHasDetailMap = muscleUniforms.uHasDetailMap ?? { value: 0.0 };
  const anat = anatUniforms ?? defaultAnatUniforms();

  mat.customProgramCacheKey = () => 'fw-body-accent-v3';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMuscles = muscleUniforms.uMuscles;
    shader.uniforms.uMuscleOpacity = muscleUniforms.uMuscleOpacity;
    shader.uniforms.uDetailMap = uDetailMap;
    shader.uniforms.uHasDetailMap = uHasDetailMap;
    shader.uniforms.uGnmClayMix = uGnmClayMix;
    shader.uniforms.uEdgeflow = uEdgeflow;
    shader.uniforms.uRimColor = uRimColor;
    shader.uniforms.uRimStrength = uRimStrength;
    shader.uniforms.uAnatA = anat.uAnatA;
    shader.uniforms.uAnatB = anat.uAnatB;
    shader.uniforms.uAnatC = anat.uAnatC;
    shader.uniforms.uAnatD = anat.uAnatD;
    shader.uniforms.uAnatE = anat.uAnatE;
    shader.uniforms.uHasSkinWeights = anat.uHasSkinWeights;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aPartMask;\nattribute vec4 aSubMask;\nvarying vec3 vBindPos;\nvarying vec3 vBindNorm;\nvarying vec2 vDetailUv;\nvarying vec4 vPartMask;\nvarying vec4 vSubMask;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n#ifdef USE_NORMALMAP\n  vDetailUv = vNormalMapUv;\n#elif defined( USE_UV )\n  vDetailUv = vUv;\n#else\n  vDetailUv = vec2(0.0);\n#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBindPos = position;\nvBindNorm = normalize(normal);\nvPartMask = aPartMask;\nvSubMask = aSubMask;`);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uDetailMap;
uniform float uHasDetailMap;
uniform float uGnmClayMix;
uniform float uEdgeflow;
uniform vec3 uRimColor;
uniform float uRimStrength;
varying vec2 vDetailUv;
${MUSCLE_GLSL_HELPERS}`,
      )
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 fwN = normalize(vBindNorm);
        float fwAct = 0.0;
        float fwFiber = 0.5;
        float fwEdge = 0.0;
        fwEvalMuscles(vBindPos, fwN, fwAct, fwFiber, fwEdge);

        vec3 fwDetail = uHasDetailMap > 0.5 ? texture2D(uDetailMap, vDetailUv).rgb : vec3(1.0, 0.5, 0.0);
        float fwProcAO = fwSculptAO(vBindPos, fwN);
        float fwBakedAO = mix(1.0, fwDetail.r, 0.42 * 1.08);
        float fwAO = mix(mix(1.0, fwProcAO, 0.42), fwBakedAO * mix(1.0, fwProcAO, 0.35), uHasDetailMap);

        // In GNM Blue mode, erase coral outfit trim completely into unified cerulean clay + active muscle overlay
        vec3 fwGnmBlue = vec3(0.072, 0.288, 0.765);
        vec3 fwBlueBase = fwGnmBlue * fwAO;
        vec3 fwEdgeCol = vec3(0.025, 0.115, 0.380);
        fwBlueBase = mix(fwBlueBase, fwEdgeCol, fwDetail.b * uEdgeflow * 0.48);

        vec3 fwMuscleDeep = vec3(0.0);
        vec3 fwMuscleHi = vec3(0.0);
        fwMuscleColorRamp(fwAct, fwMuscleDeep, fwMuscleHi);
        vec3 fwTendon = mix(vec3(0.540, 0.470, 0.410), fwMuscleHi, 0.36);
        vec3 fwMuscleCol = mix(fwMuscleDeep, fwMuscleHi, fwFiber) * (0.76 + 0.24 * fwAO);
        vec3 fwBlended = mix(fwTendon, fwMuscleCol, smoothstep(0.08, 0.40, fwEdge));
        float fwCoverage = smoothstep(0.05, 0.42, fwEdge);
        float fwStrength = clamp(0.46 + fwAct * 0.54, 0.0, 1.0) * smoothstep(0.04, 0.14, fwAct) * uMuscleOpacity * 0.90;
        float fwMask = fwCoverage * fwStrength * uGnmClayMix;
        vec3 fwBlueFinal = mix(fwBlueBase, fwBlended, fwCoverage * fwStrength);
        diffuseColor.rgb = mix(diffuseColor.rgb, fwBlueFinal, uGnmClayMix);
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float fwClayRough = mix(roughnessFactor, 0.48, uGnmClayMix);
        float fwRidgeRough = clamp(fwClayRough - 0.07 * fwDetail.g * uHasDetailMap * uGnmClayMix, 0.26, 0.92);
        roughnessFactor = mix(fwRidgeRough, 0.34 + 0.22 * (1.0 - fwFiber), fwMask);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        float fwNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
        float fwFresnel = pow(1.0 - fwNdotV, 2.8);
        totalEmissiveRadiance += uRimColor * fwFresnel * uRimStrength * (0.65 + 0.35 * fwAO) * uGnmClayMix;
        totalEmissiveRadiance += fwMuscleHi * 0.052 * fwMask * smoothstep(0.45, 0.82, fwAct) * (0.35 + 0.65 * fwFiber);
      `);
  };
  return mat;
}

export function syncStudioLookMaterials(materials, look = 'athlete') {
  if (!Array.isArray(materials)) return;
  const isBlue = look === 'gnm-blue';
  for (const m of materials) {
    if (!m?.userData?.isBodyAccent) continue;
    if (m.color) m.color.setHex(isBlue ? 0x4b93e2 : (m.userData.nativeColorHex ?? 0xe35a38));
    if (typeof m.roughness === 'number') m.roughness = isBlue ? 0.48 : (m.userData.nativeRoughness ?? 0.48);
  }
}

export function configureRigMaterials(rigRoot, muscleUniforms) {
  const anatUniforms = buildHumanAnatUniforms(rigRoot);
  const createdMaterials = [];
  const matCache = new Map();

  const adaptMaterial = (srcMat, meshName) => {
    const matName = srcMat?.name || '';
    const role = classifyRigMaterialRole(matName, meshName);
    const isBodyAccent = role === 'native' && Boolean(srcMat?.isMaterial) && isBodyOutfitAccentSlot(matName, meshName);
    const cacheKey = `${isBodyAccent ? 'body-accent' : role}::${srcMat?.uuid || matName || meshName}`;
    if (matCache.has(cacheKey)) return matCache.get(cacheKey);

    let outMat;
    if (isBodyAccent) {
      outMat = createBodyAccentMaterial(muscleUniforms, srcMat, anatUniforms);
    } else if (role === 'native' && srcMat?.isMaterial) {
      outMat = srcMat.clone();
      if ('envMapIntensity' in outMat) {
        outMat.envMapIntensity = Math.max(outMat.envMapIntensity ?? 0.9, 0.92);
      }
    } else {
      outMat = createAnatomicalMuscleMaterial(muscleUniforms, srcMat, role, anatUniforms);
    }
    matCache.set(cacheKey, outMat);
    createdMaterials.push(outMat);
    return outMat;
  };

  rigRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.userData.isSharedRig = true;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => adaptMaterial(m, obj.name));
    } else {
      obj.material = adaptMaterial(obj.material, obj.name);
    }
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false;
  });

  return createdMaterials;
}

// Configure articulated 2-hand closeup rig (assets/hand_rig.glb) with dedicated dorsal/palmar forearm + hand muscle shader
export function configureHandRigMaterials(handRigRoot, muscleUniforms, baked = null) {
  const createdMaterials = [];
  const matCache = new Map();

  handRigRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const count = pos.count;
    const si = obj.geometry.attributes.skinIndex;
    const sw = obj.geometry.attributes.skinWeight;
    const bones = obj.skeleton?.bones;
    const handPart = new Float32Array(count * 2);
    if (obj.isSkinnedMesh && si && sw && bones?.length) {
      const isFore = bones.map((b) => /ForeArm/i.test(b?.name || ''));
      const isHand = bones.map((b) => /Hand|Thumb|Index|Middle|Ring|Pinky/i.test(b?.name || ''));
      for (let i = 0; i < count; i++) {
        let wF = 0, wH = 0;
        const pairs = [
          [si.getX(i), sw.getX(i)],
          [si.getY(i), sw.getY(i)],
          [si.getZ(i), sw.getZ(i)],
          [si.getW(i), sw.getW(i)],
        ];
        for (let k = 0; k < 4; k++) {
          const wt = pairs[k][1];
          if (wt <= 0) continue;
          const idx = pairs[k][0];
          if (isFore[idx]) wF += wt;
          else if (isHand[idx]) wH += wt;
        }
        handPart[i * 2] = wF;
        handPart[i * 2 + 1] = wH;
      }
    } else {
      for (let i = 0; i < count; i++) {
        const y = pos.getY(i);
        handPart[i * 2] = y < 0.002 ? 1.0 : 0.0;
        handPart[i * 2 + 1] = y >= 0.002 ? 1.0 : 0.0;
      }
    }
    obj.geometry.setAttribute('aHandPartMask', new THREE.BufferAttribute(handPart, 2));
  });

  const uGnmClayMix = muscleUniforms.uGnmClayMix ?? { value: 0.0 };
  const uEdgeflow = muscleUniforms.uEdgeflow ?? { value: 0.0 };
  const uRimColor = muscleUniforms.uRimColor ?? { value: new THREE.Color(0xfff3e0) };
  const uRimStrength = muscleUniforms.uRimStrength ?? { value: 0.14 };
  const uDetailMap = muscleUniforms.uDetailMap ?? { value: baked?.detailMap ?? null };
  const uHasDetailMap = muscleUniforms.uHasDetailMap ?? { value: baked?.detailMap ? 1.0 : 0.0 };

  const adaptHandMat = (srcMat, meshName) => {
    const matName = srcMat?.name || meshName || 'FW_HandSkin';
    const key = srcMat?.uuid || matName;
    if (matCache.has(key)) return matCache.get(key);

    const mat = new THREE.MeshStandardMaterial({
      name: matName,
      color: srcMat?.color ? srcMat.color.clone() : new THREE.Color(0xd2a17e),
      map: srcMat?.map ?? null,
      normalMap: baked?.normalMap ?? srcMat?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: srcMat?.roughnessMap ?? null,
      roughness: typeof srcMat?.roughness === 'number' ? srcMat.roughness : 0.50,
      metalness: typeof srcMat?.metalness === 'number' ? srcMat.metalness : 0.02,
      envMapIntensity: 0.94,
    });
    mat.customProgramCacheKey = () => 'fw-anatomical-hand-v3';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uMuscles = muscleUniforms.uMuscles;
      shader.uniforms.uMuscleOpacity = muscleUniforms.uMuscleOpacity;
      shader.uniforms.uDetailMap = uDetailMap;
      shader.uniforms.uHasDetailMap = uHasDetailMap;
      shader.uniforms.uGnmClayMix = uGnmClayMix;
      shader.uniforms.uEdgeflow = uEdgeflow;
      shader.uniforms.uRimColor = uRimColor;
      shader.uniforms.uRimStrength = uRimStrength;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec2 aHandPartMask;\nvarying vec3 vBindPos;\nvarying vec3 vBindNorm;\nvarying vec2 vDetailUv;\nvarying vec2 vHandPartMask;`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>\n#ifdef USE_NORMALMAP\n  vDetailUv = vNormalMapUv;\n#elif defined( USE_UV )\n  vDetailUv = vUv;\n#else\n  vDetailUv = vec2(0.0);\n#endif`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBindPos = position;\nvBindNorm = normalize(normal);\nvHandPartMask = aHandPartMask;`);

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uDetailMap;
uniform float uHasDetailMap;
uniform float uGnmClayMix;
uniform float uEdgeflow;
uniform vec3 uRimColor;
uniform float uRimStrength;
varying vec2 vDetailUv;
${HAND_MUSCLE_GLSL_HELPERS}`,
        )
        .replace('#include <color_fragment>', /* glsl */ `
          #include <color_fragment>
          vec3 fwN = normalize(vBindNorm);
          float fwAct = 0.0;
          float fwFiber = 0.5;
          float fwEdge = 0.0;
          fwEvalHandMuscles(vBindPos, fwN, fwAct, fwFiber, fwEdge);

          vec3 fwDetail = uHasDetailMap > 0.5 ? texture2D(uDetailMap, vDetailUv).rgb : vec3(1.0, 0.5, 0.0);
          float fwAO = mix(1.0, fwDetail.r, 0.88 * uHasDetailMap);

          vec3 fwGnmBlue = vec3(0.072, 0.288, 0.765);
          vec3 fwSkinOrClay = mix(diffuseColor.rgb, fwGnmBlue, uGnmClayMix);
          vec3 fwBase = fwSkinOrClay * fwAO;
          vec3 fwEdgeCol = mix(fwBase * 0.62, vec3(0.025, 0.115, 0.380), uGnmClayMix);
          fwBase = mix(fwBase, fwEdgeCol, fwDetail.b * uEdgeflow * 0.48);

          vec3 fwMuscleDeep = vec3(0.0);
          vec3 fwMuscleHi = vec3(0.0);
          fwMuscleColorRamp(fwAct, fwMuscleDeep, fwMuscleHi);
          vec3 fwTendon = mix(vec3(0.540, 0.470, 0.410), fwMuscleHi, 0.36);
          vec3 fwMuscleCol = mix(fwMuscleDeep, fwMuscleHi, fwFiber) * (0.76 + 0.24 * fwAO);
          vec3 fwBlended = mix(fwTendon, fwMuscleCol, smoothstep(0.08, 0.40, fwEdge));
          float fwCoverage = smoothstep(0.05, 0.42, fwEdge);
          float fwStrength = clamp(0.46 + fwAct * 0.54, 0.0, 1.0) * smoothstep(0.04, 0.14, fwAct) * uMuscleOpacity;
          float fwMask = fwCoverage * fwStrength;
          diffuseColor.rgb = mix(fwBase, fwBlended, fwMask);
        `)
        .replace('#include <roughnessmap_fragment>', /* glsl */ `
          #include <roughnessmap_fragment>
          float fwClayRough = mix(roughnessFactor, 0.48, uGnmClayMix);
          float fwRidgeRough = clamp(fwClayRough - 0.07 * fwDetail.g * uHasDetailMap, 0.26, 0.92);
          roughnessFactor = mix(fwRidgeRough, 0.34 + 0.22 * (1.0 - fwFiber), fwMask);
        `)
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          #include <emissivemap_fragment>
          float fwNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
          float fwFresnel = pow(1.0 - fwNdotV, 2.8);
          totalEmissiveRadiance += uRimColor * fwFresnel * uRimStrength * (0.65 + 0.35 * fwAO);
          totalEmissiveRadiance += fwMuscleHi * 0.052 * fwMask * smoothstep(0.45, 0.82, fwAct) * (0.35 + 0.65 * fwFiber);
        `);
    };
    matCache.set(key, mat);
    createdMaterials.push(mat);
    return mat;
  };

  handRigRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.userData.isSharedRig = true;
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false;
    obj.material = Array.isArray(obj.material)
      ? obj.material.map((m) => adaptHandMat(m, obj.name))
      : adaptHandMat(obj.material, obj.name);
  });

  return createdMaterials;
}

// Continuous closed 3D flat elastic mini-band wrapped around BOTH posed thighs above the knees
const THIGH_BAND_ARC_SEGS = 20;
const THIGH_BAND_BRIDGE_SEGS = 4;
const THIGH_BAND_RING_COUNT = (THIGH_BAND_ARC_SEGS + THIGH_BAND_BRIDGE_SEGS) * 2; // 48 stations

export function computeThighMiniBandRing(cR, aR, cL, aL, rLat = 0.072, rFb = 0.078) {
  const avgAxis = aR.clone().add(aL);
  if (avgAxis.lengthSq() < 1e-6) avgAxis.copy(aR);
  if (avgAxis.lengthSq() < 1e-6) avgAxis.set(0, -1, 0);
  avgAxis.normalize();

  const sep = cL.clone().sub(cR);
  const lat = sep.clone().addScaledVector(avgAxis, -sep.dot(avgAxis));
  if (lat.lengthSq() < 1e-6) {
    const fbHint = Math.abs(avgAxis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    lat.copy(fbHint).addScaledVector(avgAxis, -fbHint.dot(avgAxis));
  }
  lat.normalize();
  const fb = new THREE.Vector3().crossVectors(avgAxis, lat).normalize();

  const buildThighFrame = (axis, outSign) => {
    const a = axis.lengthSq() > 1e-6 ? axis.clone().normalize() : avgAxis.clone();
    const f = fb.clone().addScaledVector(a, -fb.dot(a));
    if (f.lengthSq() < 1e-6) {
      f.crossVectors(a, lat);
    }
    f.normalize();
    const out = new THREE.Vector3().crossVectors(f, a).normalize();
    if (out.dot(lat) * outSign < 0) out.negate();
    return { a, f, out };
  };

  const frR = buildThighFrame(aR, -1); // outer side of Right thigh (-lat)
  const frL = buildThighFrame(aL, 1);  // outer side of Left thigh (+lat)
  const ring = [];

  // 1. Right thigh outer semicircle: posterior (-f) -> outer (+outR) -> anterior (+f)
  for (let i = 0; i < THIGH_BAND_ARC_SEGS; i++) {
    const theta = -Math.PI * 0.5 + (Math.PI * i) / (THIGH_BAND_ARC_SEGS - 1);
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const pt = cR.clone().addScaledVector(frR.out, rLat * ct).addScaledVector(frR.f, rFb * st);
    const norm = frR.out.clone().multiplyScalar(ct / rLat).addScaledVector(frR.f, st / rFb).normalize();
    ring.push({ pt, norm, axis: frR.a });
  }

  // 2. Anterior taut elastic strap: Right anterior -> Left anterior
  const rAnt = cR.clone().addScaledVector(frR.f, rFb);
  const lAnt = cL.clone().addScaledVector(frL.f, rFb);
  for (let i = 1; i <= THIGH_BAND_BRIDGE_SEGS; i++) {
    const u = i / (THIGH_BAND_BRIDGE_SEGS + 1);
    const pt = rAnt.clone().lerp(lAnt, u);
    const axis = frR.a.clone().lerp(frL.a, u).normalize();
    const norm = frR.f.clone().lerp(frL.f, u).normalize();
    ring.push({ pt, norm, axis });
  }

  // 3. Left thigh outer semicircle: anterior (+f) -> outer (+outL) -> posterior (-f)
  for (let i = 0; i < THIGH_BAND_ARC_SEGS; i++) {
    const theta = Math.PI * 0.5 - (Math.PI * i) / (THIGH_BAND_ARC_SEGS - 1);
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const pt = cL.clone().addScaledVector(frL.out, rLat * ct).addScaledVector(frL.f, rFb * st);
    const norm = frL.out.clone().multiplyScalar(ct / rLat).addScaledVector(frL.f, st / rFb).normalize();
    ring.push({ pt, norm, axis: frL.a });
  }

  // 4. Posterior taut elastic strap: Left posterior -> Right posterior
  const lPost = cL.clone().addScaledVector(frL.f, -rFb);
  const rPost = cR.clone().addScaledVector(frR.f, -rFb);
  for (let i = 1; i <= THIGH_BAND_BRIDGE_SEGS; i++) {
    const u = i / (THIGH_BAND_BRIDGE_SEGS + 1);
    const pt = lPost.clone().lerp(rPost, u);
    const axis = frL.a.clone().lerp(frR.a, u).normalize();
    const norm = frL.f.clone().negate().lerp(frR.f.clone().negate(), u).normalize();
    ring.push({ pt, norm, axis });
  }

  return ring;
}

function createThighMiniBandMesh(material) {
  const N = THIGH_BAND_RING_COUNT;
  // 4 faces around the rectangular ribbon cross-section (outer, inner, top rim, bottom rim),
  // each face has 2 vertices per station -> 8*N vertices, 8*N triangles (24*N indices)
  const positions = new Float32Array(N * 8 * 3);
  const normals = new Float32Array(N * 8 * 3);
  const indices = [];
  for (let i = 0; i < N; i++) {
    const ni = (i + 1) % N;
    for (let f = 0; f < 4; f++) {
      const a0 = (i * 4 + f) * 2;
      const a1 = a0 + 1;
      const b0 = (ni * 4 + f) * 2;
      const b1 = b0 + 1;
      indices.push(a0, b0, b1, a0, b1, a1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

function updateThighMiniBandMesh(mesh, cR, aR, cL, aL, rLat, rFb, halfWidth = 0.032, thick = 0.0045) {
  const ring = computeThighMiniBandRing(cR, aR, cL, aL, rLat, rFb);
  const posAttr = mesh.geometry.attributes.position;
  const normAttr = mesh.geometry.attributes.normal;
  const pos = posAttr.array;
  const nrm = normAttr.array;

  for (let i = 0; i < ring.length; i++) {
    const { pt, norm, axis } = ring[i];
    const ax = axis.x * halfWidth, ay = axis.y * halfWidth, az = axis.z * halfWidth;
    const tx = norm.x * thick, ty = norm.y * thick, tz = norm.z * thick;

    // 4 corners: ib (inner-bottom), it (inner-top), ot (outer-top), ob (outer-bottom)
    const ibx = pt.x - ax, iby = pt.y - ay, ibz = pt.z - az;
    const itx = pt.x + ax, ity = pt.y + ay, itz = pt.z + az;
    const otx = itx + tx, oty = ity + ty, otz = itz + tz;
    const obx = ibx + tx, oby = iby + ty, obz = ibz + tz;

    const writePair = (faceIdx, p0x, p0y, p0z, p1x, p1y, p1z, nx, ny, nz) => {
      const o0 = ((i * 4 + faceIdx) * 2) * 3;
      const o1 = o0 + 3;
      pos[o0] = p0x; pos[o0 + 1] = p0y; pos[o0 + 2] = p0z;
      pos[o1] = p1x; pos[o1 + 1] = p1y; pos[o1 + 2] = p1z;
      nrm[o0] = nx; nrm[o0 + 1] = ny; nrm[o0 + 2] = nz;
      nrm[o1] = nx; nrm[o1 + 1] = ny; nrm[o1 + 2] = nz;
    };

    // Face 0: outer (+norm)
    writePair(0, obx, oby, obz, otx, oty, otz, norm.x, norm.y, norm.z);
    // Face 1: inner (-norm)
    writePair(1, itx, ity, itz, ibx, iby, ibz, -norm.x, -norm.y, -norm.z);
    // Face 2: top rim (+axis)
    writePair(2, otx, oty, otz, itx, ity, itz, axis.x, axis.y, axis.z);
    // Face 3: bottom rim (-axis)
    writePair(3, ibx, iby, ibz, obx, oby, obz, -axis.x, -axis.y, -axis.z);
  }
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  mesh.geometry.computeBoundingSphere();
}

function createThreeRenderer(canvas, id, motion, options = {}) {
  const renderer3 = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer3.setSize(canvas.width, canvas.height, false);
  renderer3.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer3.outputColorSpace = THREE.SRGBColorSpace;
  renderer3.toneMapping = THREE.ACESFilmicToneMapping;
  renderer3.toneMappingExposure = 1.06;
  renderer3.shadowMap.enabled = true;
  renderer3.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene3 = new THREE.Scene();
  const backdrops = {
    athlete: createStudioBackdropTexture('athlete'),
    'gnm-blue': createStudioBackdropTexture('gnm-blue'),
    dark: createStudioBackdropTexture('dark'),
  };
  let curLook = options?.studioLook || studioPrefs.look || 'athlete';
  let curBuild = options?.build || studioPrefs.build || 'athletic';
  let curEdgeflow = Boolean(options?.edgeflow ?? studioPrefs.edgeflow);

  scene3.background = backdrops[curLook] || new THREE.Color(0xefe9dd);
  const envRT = createStudioEnvironment(renderer3);
  if (envRT) scene3.environment = envRT.texture;

  const cam = new THREE.PerspectiveCamera(36, canvas.width / canvas.height, 0.05, 50);

  // Gallery-grade sculptural 3-point lighting (raking key carves real muscle relief + crisp Fresnel rim!)
  const hemi = new THREE.HemisphereLight(0xfff9f0, 0x9b8c7a, 0.42);
  scene3.add(hemi);
  const key = new THREE.DirectionalLight(0xfff1df, 2.15);
  key.position.set(2.6, 3.8, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 14;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 3.5;
  const d = 2.4;
  key.shadow.camera.left = -d;
  key.shadow.camera.right = d;
  key.shadow.camera.top = d;
  key.shadow.camera.bottom = -d;
  scene3.add(key);
  const fill = new THREE.DirectionalLight(0xcbe2f8, 0.44);
  fill.position.set(-2.9, 1.7, 1.8);
  scene3.add(fill);
  const rim = new THREE.DirectionalLight(0xf6f9ff, 1.45);
  rim.position.set(-1.9, 2.9, -3.1);
  scene3.add(rim);

  // Studio-grade warm energetic PBR equipment materials
  const mkMat = (hex, rough = 0.55, metal = 0.05, env = 1.0) =>
    new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal, envMapIntensity: env });
  const matMat = mkMat(0x3f6b5c, 0.84, 0.0, 0.60);        // Fieldwork pine-sage studio exercise mat
  const matWood = mkMat(0xd9b88c, 0.58, 0.02, 0.80);      // Warm sanded beechwood Beastmaker & plyo box
  const matRail = mkMat(0x4b555f, 0.38, 0.44, 1.05);      // Powder-coated steel frame
  const matChrome = mkMat(0xc0c7ce, 0.22, 0.82, 1.25);    // Knurled satin steel bars/handles
  const matInk = mkMat(0x2d343b, 0.64, 0.08, 0.82);       // Matte vulcanized rubber / bench pad
  const matOrange = mkMat(0xe85334, 0.42, 0.06, 0.90);    // Signal coral active holds / accents
  const matBand = new THREE.MeshStandardMaterial({
    color: 0xe85334,
    roughness: 0.58,
    metalness: 0.02,
    envMapIntensity: 0.82,
    side: THREE.DoubleSide,
  });
  const matSage = mkMat(0x5d947b, 0.46, 0.06, 0.85);      // Secondary sage hold highlight
  const matWall = mkMat(0xf0ece4, 0.86, 0.0, 0.58);       // Warm architectural sunlit studio wall
  const matHandClay = mkMat(0xdcc5b0, 0.48, 0.02, 0.85);  // Warm sculptural tone for hands closeup

  // Real-time 18-muscle anatomical shader uniforms
  const initialMuscles = buildMuscleIntensityVector(id, {
    difficultyScalePct: options?.difficultyScalePct ?? 0,
    targetRpe: options?.targetRpe ?? null,
  });
  const muscleUniforms = {
    uMuscles: { value: Array.from(initialMuscles.vector) },
    uMuscleOpacity: { value: options?.showMuscles === false ? 0.0 : 1.0 },
    uGnmClayMix: { value: curLook === 'gnm-blue' ? 1.0 : 0.0 },
    uEdgeflow: { value: curEdgeflow ? 1.0 : 0.0 },
    uRimColor: { value: new THREE.Color(curLook === 'dark' ? 0x7ac5ff : (curLook === 'gnm-blue' ? 0xc2e2ff : 0xfff0dc)) },
    uRimStrength: { value: curLook === 'dark' ? 0.34 : (curLook === 'gnm-blue' ? 0.24 : 0.14) },
    uDetailMap: { value: null },
    uHasDetailMap: { value: 0.0 },
  };
  let rigMaterials = [];
  let shadowCatcherMat = null;
  let studioRingMat = null;

  const propsGroup = new THREE.Group();
  scene3.add(propsGroup);

  const addBox = (pos, radii, mat, rotEuler = null, parent = propsGroup) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(radii[0] * 2 * RIG_SCALE, radii[1] * 2 * RIG_SCALE, radii[2] * 2 * RIG_SCALE), mat);
    m.position.set(pos[0] * RIG_SCALE, pos[1] * RIG_SCALE, pos[2] * RIG_SCALE);
    if (rotEuler) m.rotation.set(...rotEuler);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const addCyl = (a, b, r, mat, parent = propsGroup) => {
    const va = new THREE.Vector3(a[0] * RIG_SCALE, a[1] * RIG_SCALE, a[2] * RIG_SCALE);
    const vb = new THREE.Vector3(b[0] * RIG_SCALE, b[1] * RIG_SCALE, b[2] * RIG_SCALE);
    const len = va.distanceTo(vb);
    if (len < 1e-4) return;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r * RIG_SCALE, r * RIG_SCALE, len, 20), mat);
    m.position.copy(va).lerp(vb, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const placeFlatBandBetween = (mesh, va, vb, upHint = new THREE.Vector3(0, 1, 0)) => {
    const dir = vb.clone().sub(va);
    const len = dir.length();
    mesh.visible = len > 1e-4;
    if (!mesh.visible) return;
    const yAxis = dir.divideScalar(len);
    const zAxis = upHint.clone().addScaledVector(yAxis, -upHint.dot(yAxis));
    if (zAxis.lengthSq() < 1e-5) {
      const fb = Math.abs(yAxis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      zAxis.copy(fb).addScaledVector(yAxis, -fb.dot(yAxis));
    }
    zAxis.normalize();
    const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
    mesh.position.copy(va).lerp(vb, 0.5);
    mesh.scale.set(1, len, 1);
    const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    mesh.quaternion.setFromRotationMatrix(m);
  };
  // Sculpted hex-rubber dumbbell with satin-chrome knurled handle & beveled hex bells
  const makeDumbbellGroup = () => {
    const g = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(1.45 * RIG_SCALE, 1.45 * RIG_SCALE, 14.8 * RIG_SCALE, 18), matChrome);
    handle.rotation.z = Math.PI / 2;
    handle.castShadow = true;
    g.add(handle);
    for (const sx of [-7.0, 7.0]) {
      const sign = sx < 0 ? -1 : 1;
      // Inner steel collar
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(2.1 * RIG_SCALE, 2.1 * RIG_SCALE, 1.0 * RIG_SCALE, 16), matChrome);
      collar.rotation.z = Math.PI / 2;
      collar.position.set((sx - sign * 3.1) * RIG_SCALE, 0, 0);
      g.add(collar);
      // Main 6-sided hex rubber prism
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(4.8 * RIG_SCALE, 4.8 * RIG_SCALE, 4.6 * RIG_SCALE, 6), matInk);
      bell.rotation.z = Math.PI / 2;
      bell.position.set(sx * RIG_SCALE, 0, 0);
      bell.castShadow = true;
      bell.receiveShadow = true;
      g.add(bell);
      // Beveled outer hex cap
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(3.8 * RIG_SCALE, 4.8 * RIG_SCALE, 0.9 * RIG_SCALE, 6), matInk);
      cap.rotation.z = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
      cap.position.set((sx + sign * 2.75) * RIG_SCALE, 0, 0);
      cap.castShadow = true;
      g.add(cap);
    }
    return g;
  };
  // Recessed-rim Olympic bumper plate with satin steel hub & signal coral ring
  const makePlateGroup = () => {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(10.8 * RIG_SCALE, 10.8 * RIG_SCALE, 4.0 * RIG_SCALE, 32), matInk);
    outer.castShadow = true;
    outer.receiveShadow = true;
    g.add(outer);
    const rimTop = new THREE.Mesh(new THREE.TorusGeometry(9.6 * RIG_SCALE, 1.15 * RIG_SCALE, 12, 32), matInk);
    rimTop.rotation.x = Math.PI / 2;
    rimTop.position.y = 1.4 * RIG_SCALE;
    g.add(rimTop);
    const rimBot = rimTop.clone();
    rimBot.position.y = -1.4 * RIG_SCALE;
    g.add(rimBot);
    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(5.6 * RIG_SCALE, 0.35 * RIG_SCALE, 8, 28), matOrange);
    accentRing.rotation.x = Math.PI / 2;
    accentRing.position.y = 2.02 * RIG_SCALE;
    g.add(accentRing);
    const accentRing2 = accentRing.clone();
    accentRing2.position.y = -2.02 * RIG_SCALE;
    g.add(accentRing2);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(3.1 * RIG_SCALE, 3.1 * RIG_SCALE, 4.4 * RIG_SCALE, 20), matChrome);
    hub.castShadow = true;
    g.add(hub);
    return g;
  };
  // Sculpted cast-iron studio kettlebell with coral weight band & smooth grip horn
  const makeKettlebellGroup = () => {
    const g = new THREE.Group();
    const bell = new THREE.Mesh(new THREE.SphereGeometry(6.7 * RIG_SCALE, 24, 18), matInk);
    bell.position.set(0, -7.6 * RIG_SCALE, 0);
    bell.scale.set(1.0, 0.96, 1.0);
    bell.castShadow = true;
    bell.receiveShadow = true;
    g.add(bell);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4.6 * RIG_SCALE, 4.9 * RIG_SCALE, 1.4 * RIG_SCALE, 24), matInk);
    base.position.set(0, -13.4 * RIG_SCALE, 0);
    base.castShadow = true;
    g.add(base);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(3.6 * RIG_SCALE, 0.65 * RIG_SCALE, 10, 24), matOrange);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, -2.9 * RIG_SCALE, 0);
    g.add(collar);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(4.1 * RIG_SCALE, 1.25 * RIG_SCALE, 14, 24, Math.PI), matRail);
    arch.position.set(0, -2.5 * RIG_SCALE, 0);
    arch.castShadow = true;
    g.add(arch);
    return g;
  };

  // Seamless shadow-catcher studio floor + warm precision reticle ring
  if (!motion.fingers) {
    shadowCatcherMat = new THREE.ShadowMaterial({ opacity: 0.20, color: 0x261f17 });
    const shadowCatcher = new THREE.Mesh(
      new THREE.CircleGeometry(2.8, 56),
      shadowCatcherMat,
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.set(motion.target[0] * RIG_SCALE, 0.0005, 0);
    shadowCatcher.receiveShadow = true;
    propsGroup.add(shadowCatcher);

    studioRingMat = new THREE.MeshBasicMaterial({ color: 0x8e9d8f, transparent: true, opacity: 0.24, side: THREE.DoubleSide });
    const studioRing = new THREE.Mesh(
      new THREE.RingGeometry(1.16, 1.178, 64),
      studioRingMat,
    );
    studioRing.rotation.x = -Math.PI / 2;
    studioRing.position.set(motion.target[0] * RIG_SCALE, 0.001, 0);
    propsGroup.add(studioRing);
  }
  const matSpec3D = getMatSpec(id, motion);
  if (matSpec3D) addBox(matSpec3D.pos, matSpec3D.radii, matMat);

  const boardHoldMeshes = [];
  let copenhagenGroup = null;
  let wallLatMesh = null;
  let bandPostGroup = null;
  let bandAnchorCollar = null;

  if (pullups.has(id)) {
    const board = boardHangs.has(id);
    const y = board ? 139 : 145;
    for (const x of [-57, 57]) {
      addBox([x, y / 2, 9], [2.7, y / 2, 2.7], matRail);
      addBox([x, 2, 9], [4, 2, 17], matInk);
    }
    addCyl([-57, y, 9], [57, y, 9], 2.5, matChrome);
    if (board) {
      addBox([0, 144, 9], [49, 11, 5.2], matWood);
      addBox([0, 137, 9], [40, 2, 4.5], matRail);
      const specs = Object.hasOwn(BOARD_HOLD_SPECS, id) ? BOARD_HOLD_SPECS[id] : BOARD_HOLD_SPECS['board-hang'];
      for (const [hx, hy, hz, rx, ry, rz, col] of specs) {
        const m = addBox([hx, hy, hz], [rx, ry, rz], col === sage ? matSage : matOrange);
        boardHoldMeshes.push({ mesh: m, hx });
      }
    }
    if (id === 'scapular-pull-up') {
      for (const bx of getBoxSpecs(id)) {
        for (const pt of bx.parts) addBox(pt.pos, pt.radii, pt.mat === 'rail' ? matRail : matWood);
      }
    }
  } else if (id === 'bar-dip') {
    for (const x of [-22, 22]) {
      addBox([x, 50, -26], [2.5, 50, 2.5], matRail);
      addBox([x, 2, 0], [3.5, 2, 28], matInk);
      addCyl([x, 100, -28], [x, 100, 28], 2.4, matChrome);
    }
    addBox([0, 2, -26], [22, 2, 2.5], matRail);
  } else if (id === 'bulgarian-split-squat' || id === 'high-step-up' || Object.hasOwn(PLYO_BOX_SPECS, id)) {
    for (const bx of getBoxSpecs(id)) {
      for (const pt of bx.parts) addBox(pt.pos, pt.radii, pt.mat === 'rail' ? matRail : matWood);
    }
  } else if (id === 'copenhagen-plank') {
    const bx = getBoxSpecs(id, null, false)[0];
    copenhagenGroup = new THREE.Group();
    propsGroup.add(copenhagenGroup);
    for (const pt of bx.parts) {
      addBox([pt.pos[0] - bx.pos[0], pt.pos[1], pt.pos[2]], pt.radii, pt.mat === 'rail' ? matRail : matWood, null, copenhagenGroup);
    }
    copenhagenGroup.position.x = bx.pos[0] * RIG_SCALE;
  } else if (getWallSpecs(id, false).length > 0) {
    for (const w of getWallSpecs(id, false)) {
      const m = addBox(w.pos, w.radii, matWall);
      if (id === 'wall-lat-stretch') wallLatMesh = m;
    }
  } else if (benchFlat.has(id)) {
    addBox([-14, 34, 0], [48, 3.5, 14], matInk);
    addBox([-52, 16, 0], [3, 16, 12], matRail);
    addBox([24, 16, 0], [3, 16, 12], matRail);
  } else if (benchIncline.has(id)) {
    addBox([16, 32, 0], [18, 3.5, 14], matInk);
    addBox([-28, 50, 0], [32, 3.5, 14], matInk, [0, 0, -Math.PI * 35 / 180]);
    addBox([-44, 29, 0], [3, 29, 12], matRail);
    addBox([24, 15, 0], [3, 15, 12], matRail);
  } else if (benchDecline.has(id)) {
    addBox([-12, 34, 0], [48, 3.5, 14], matInk, [0, 0, Math.PI * 18 / 180]);
    addBox([-48, 10, 0], [3, 10, 12], matRail);
    addBox([22, 21.5, 0], [3, 21.5, 12], matRail);
  } else if (id === 'calf-roll') {
    addCyl([34, 5.5, -14], [34, 5.5, 14], 5.2, matOrange);
  } else if (id === 'pallof-press') {
    addBox([18, 65, -48], [2.5, 65, 2.5], matRail);
    addBox([18, 2, -48], [6, 2, 6], matInk);
    bandAnchorCollar = addBox([18, 98, -48], [3.3, 1.6, 3.3], matBand);
  } else if (id === 'band-external-rotation') {
    bandPostGroup = new THREE.Group();
    propsGroup.add(bandPostGroup);
    addBox([0, 60, 18], [2.5, 60, 2.5], matRail, null, bandPostGroup);
    addBox([0, 2, 18], [6, 2, 6], matInk, null, bandPostGroup);
    bandAnchorCollar = addBox([0, 86, 18], [3.3, 1.6, 3.3], matBand, null, bandPostGroup);
    bandPostGroup.position.x = 46 * RIG_SCALE;
  } else if (id === 'pulley-lat-pulldown' || id === 'pulley-cable-row') {
    const pSpec = getPulleySpecs(id);
    for (const u of pSpec.uprights) addBox(u.pos, u.radii, matRail);
    for (const b of pSpec.bases) addBox(b.pos, b.radii, matInk);
    if (pSpec.crossbar) addCyl(pSpec.crossbar.a, pSpec.crossbar.b, pSpec.crossbar.r, matRail);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(pSpec.wheel.r * RIG_SCALE, pSpec.wheel.r * RIG_SCALE, pSpec.wheel.depth * RIG_SCALE, 20), matOrange);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(pSpec.wheel.pos[0] * RIG_SCALE, pSpec.wheel.pos[1] * RIG_SCALE, pSpec.wheel.pos[2] * RIG_SCALE);
    propsGroup.add(wheel);
    if (pSpec.seat) addBox(pSpec.seat.pos, pSpec.seat.radii, matInk);
    if (pSpec.post) addBox(pSpec.post.pos, pSpec.post.radii, matRail);
    if (pSpec.footplate) addBox(pSpec.footplate.pos, pSpec.footplate.radii, matWood);
  }

  // Dynamic props (pinch block, plates, dumbbells, kettlebells, band, pulley cables/bars)
  let dynProp = null;
  let dbPair = null;
  let kbGroup = null;
  let bandSegs = null;
  let thighMiniBand = null;
  let bandHandleLoop = null;
  let pulleyDyn = null;
  const placeCylBetween = (mesh, va, vb) => {
    const dir = vb.clone().sub(va);
    const len = dir.length();
    mesh.visible = len > 1e-4;
    if (!mesh.visible) return;
    mesh.position.copy(va).lerp(vb, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.divideScalar(len));
  };

  if (pinchDrills.has(id)) {
    dynProp = new THREE.Group();
    const blockBody = new THREE.Mesh(new THREE.BoxGeometry(12 * RIG_SCALE, 17 * RIG_SCALE, 6.8 * RIG_SCALE), matWood);
    blockBody.position.set(0, -8.5 * RIG_SCALE, 0);
    blockBody.castShadow = true;
    dynProp.add(blockBody);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(6.5 * RIG_SCALE, 1.5 * RIG_SCALE, 7.0 * RIG_SCALE), matOrange);
    stripe.position.set(0, -12 * RIG_SCALE, 0);
    dynProp.add(stripe);
    scene3.add(dynProp);
  } else if (id === 'plate-sit-up' || id === 'plate-goblet-squat' || id === 'plate-halo') {
    dynProp = makePlateGroup();
    scene3.add(dynProp);
  } else if (id === 'dumbbell-crunch') {
    dynProp = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(2.1 * RIG_SCALE, 2.1 * RIG_SCALE, 24 * RIG_SCALE, 16), matChrome);
    bar.rotation.x = Math.PI / 2;
    bar.castShadow = true;
    dynProp.add(bar);
    for (const sz of [-10, 10]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(5.2 * RIG_SCALE, 5.2 * RIG_SCALE, 6.2 * RIG_SCALE, 6), matInk);
      bell.rotation.x = Math.PI / 2;
      bell.position.set(0, 0, sz * RIG_SCALE);
      bell.castShadow = true;
      dynProp.add(bell);
    }
    scene3.add(dynProp);
  } else if (dbSet.has(id)) {
    dbPair = [makeDumbbellGroup(), makeDumbbellGroup()];
    scene3.add(dbPair[0], dbPair[1]);
  } else if (kbSet.has(id)) {
    kbGroup = makeKettlebellGroup();
    scene3.add(kbGroup);
  } else if (id === 'banded-glute-bridge' || id === 'banded-monster-walk') {
    thighMiniBand = createThighMiniBandMesh(matBand);
    scene3.add(thighMiniBand);
  } else if (id === 'band-row' || id === 'pallof-press' || id === 'band-external-rotation') {
    const segCount = id === 'band-row' ? 3 : 1;
    const strapThick = 0.65 * RIG_SCALE;
    const strapWidth = 2.8 * RIG_SCALE;
    bandSegs = Array.from({ length: segCount }, () => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(strapThick, 1, strapWidth), matBand);
      m.castShadow = true;
      m.receiveShadow = true;
      scene3.add(m);
      return m;
    });
    if (id === 'band-external-rotation' || id === 'pallof-press') {
      bandHandleLoop = new THREE.Mesh(new THREE.TorusGeometry(2.6 * RIG_SCALE, 0.55 * RIG_SCALE, 10, 22), matInk);
      bandHandleLoop.castShadow = true;
      scene3.add(bandHandleLoop);
    }
  } else if (pulleySet.has(id)) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(1.55 * RIG_SCALE, 1.55 * RIG_SCALE, 1, 16), matChrome);
    bar.castShadow = true;
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.65 * RIG_SCALE, 0.65 * RIG_SCALE, 1, 10), matRail);
    scene3.add(bar, cable);
    pulleyDyn = { bar, cable };
  }

  // Hands closeup group for forearm-release & wrist-extensor-curl with pooled meshes & shared unit geometries
  const handsGroup = new THREE.Group();
  scene3.add(handsGroup);
  let forearmBenchGroup = null;
  if (motion.fingers && id === 'wrist-extensor-curl') {
    forearmBenchGroup = new THREE.Group();
    const padMesh = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 0.32), matInk);
    padMesh.position.set(0, -0.04, 0);
    padMesh.castShadow = true;
    padMesh.receiveShadow = true;
    const legMesh = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.44, 0.24), matRail);
    legMesh.position.set(-0.22, -0.28, 0);
    legMesh.castShadow = true;
    legMesh.receiveShadow = true;
    forearmBenchGroup.add(padMesh, legMesh);
    forearmBenchGroup.visible = false;
    handsGroup.add(forearmBenchGroup);
  }
  const handSphereGeo = motion.fingers ? new THREE.SphereGeometry(1, 14, 12) : null;
  const handCylGeo = motion.fingers ? new THREE.CylinderGeometry(1, 1, 1, 22) : null;
  const handSpherePool = [];
  const handCylPool = [];
  const UP_AXIS = new THREE.Vector3(0, 1, 0);
  const fitDist = computeThreeCameraDist(id, motion, (canvas.width || 640) / (canvas.height || 384));

  let rigRoot = null;
  let rigData = null;
  let handRigRoot = null;
  let handRigData = null;
  let handRigMats = [];
  let disposed = false;
  let lastArgs = null;

  const renderFrame = (exId, mot, pose, yaw, pitch, alt) => {
    lastArgs = [exId, mot, pose, yaw, pitch, alt];
    const target = new THREE.Vector3(mot.target[0] * RIG_SCALE, mot.target[1] * RIG_SCALE, mot.target[2] * RIG_SCALE);
    const dist = fitDist;
    cam.position.set(
      target.x + dist * Math.sin(yaw) * Math.cos(pitch),
      target.y + dist * Math.sin(pitch),
      target.z + dist * Math.cos(yaw) * Math.cos(pitch),
    );
    cam.lookAt(target);

    if (exId === 'bm-offset-hang' && boardHoldMeshes.length) {
      for (const h of boardHoldMeshes) {
        h.mesh.position.x = (alt ? -h.hx : h.hx) * RIG_SCALE;
      }
    }
    if (copenhagenGroup) {
      copenhagenGroup.position.x = getBoxSpecs(exId, pose, Boolean(alt))[0].pos[0] * RIG_SCALE;
    }
    if (wallLatMesh) {
      wallLatMesh.position.x = getWallSpecs(exId, Boolean(alt))[0].pos[0] * RIG_SCALE;
    }

    const extra = frameExtras.get(pose);

    if (mot.fingers) {
      let sphereIdx = 0;
      let cylIdx = 0;
      const putSphere = (p, r, m) => {
        let s = handSpherePool[sphereIdx++];
        if (!s) {
          s = new THREE.Mesh(handSphereGeo, m);
          handSpherePool.push(s);
          handsGroup.add(s);
        }
        const rs = r * RIG_SCALE;
        s.visible = true;
        s.material = m;
        s.position.set(p[0] * RIG_SCALE, p[1] * RIG_SCALE, p[2] * RIG_SCALE);
        s.scale.set(rs, rs, rs);
      };
      const putSeg = (a, b, r, m) => {
        const va = new THREE.Vector3(a[0] * RIG_SCALE, a[1] * RIG_SCALE, a[2] * RIG_SCALE);
        const vb = new THREE.Vector3(b[0] * RIG_SCALE, b[1] * RIG_SCALE, b[2] * RIG_SCALE);
        const len = va.distanceTo(vb);
        if (len < 1e-4) return;
        let c = handCylPool[cylIdx++];
        if (!c) {
          c = new THREE.Mesh(handCylGeo, m);
          handCylPool.push(c);
          handsGroup.add(c);
        }
        const rs = r * RIG_SCALE;
        c.visible = true;
        c.material = m;
        c.position.copy(va).lerp(vb, 0.5);
        c.scale.set(rs, len, rs);
        c.quaternion.setFromUnitVectors(UP_AXIS, vb.sub(va).divideScalar(len));
      };
      const putSegWorld = (va, vb, radMeters, m) => {
        const len = va.distanceTo(vb);
        if (len < 1e-4) return;
        let c = handCylPool[cylIdx++];
        if (!c) {
          c = new THREE.Mesh(handCylGeo, m);
          handCylPool.push(c);
          handsGroup.add(c);
        }
        c.visible = true;
        c.material = m;
        c.position.copy(va).lerp(vb, 0.5);
        c.scale.set(radMeters, len, radMeters);
        c.quaternion.setFromUnitVectors(UP_AXIS, vb.clone().sub(va).divideScalar(len));
      };
      const activeForearmMat = muscleUniforms.uMuscleOpacity.value > 0.5 ? matOrange : matHandClay;
      const hasGnmHands = Boolean(handRigRoot && handRigData);
      if (hasGnmHands) {
        poseGnmHandCloseup(handRigData, pose, exId);
      }
      const handSideNames = ['Left', 'Right'];
      for (let hi = 0; hi < pose.length; hi++) {
        // Unilateral wrist-extensor-curl demonstrates a single centered Right hand & dumbbell!
        if (exId === 'wrist-extensor-curl' && hi === 0 && pose.length > 1) continue;
        const rawHand = pose[hi];
        const shiftX = exId === 'wrist-extensor-curl' && pose.length > 1 ? -rawHand[0][1][0] : 0;
        const [forearm, palm, ...fingers] = shiftX
          ? rawHand.map((seg) => seg.map(([x, y, z]) => [x + shiftX, y, z]))
          : rawHand;
        if (!hasGnmHands) {
          putSeg(forearm[0], forearm[1], 7.5, activeForearmMat);
          putSeg(palm[0], palm[1], 9.5, matHandClay);
          putSphere(palm[0], 4.2, activeForearmMat);
          for (const f of fingers) {
            for (let i = 0; i < f.length - 1; i++) {
              putSeg(f[i], f[i + 1], 2.5, matHandClay);
              putSphere(f[i + 1], 2.6, matHandClay);
            }
          }
        }
        if (exId === 'wrist-extensor-curl' && fingers[2]?.length >= 3) {
          const g = hasGnmHands ? handRigData.lastGrips?.[handSideNames[hi]] : null;
          if (g?.barCenter && g?.barAxis) {
            // Rigidly locked proportional chrome handle + stepped collars + compact iron weight plates
            const s = g.scale;
            const at = (d) => g.barCenter.clone().addScaledVector(g.barAxis, d * s);
            putSegWorld(at(-0.088), at(0.088), g.barRadius, matChrome);
            putSegWorld(at(-0.062), at(-0.056), 0.019 * s, matChrome);
            putSegWorld(at(0.056), at(0.062), 0.019 * s, matChrome);
            putSegWorld(at(-0.086), at(-0.062), 0.036 * s, matInk);
            putSegWorld(at(0.062), at(0.086), 0.036 * s, matInk);
            putSegWorld(at(-0.092), at(-0.086), 0.016 * s, matChrome);
            putSegWorld(at(0.086), at(0.092), 0.016 * s, matChrome);
            if (forearmBenchGroup && g.elbowPos && g.wristPos) {
              const fVec = g.wristPos.clone().sub(g.elbowPos);
              const fLen = fVec.length();
              const isHorizForearm = fLen > 1e-4 && Math.abs(fVec.x) > 0.65 * fLen;
              forearmBenchGroup.visible = isHorizForearm;
              if (isHorizForearm) {
                const signX = fVec.x >= 0 ? 1 : -1;
                const edgeX = g.wristPos.x - signX * 0.045 * s;
                const padHalfLen = 0.34;
                const padTopY = Math.min(g.elbowPos.y, g.wristPos.y) - 0.038 * s;
                forearmBenchGroup.position.set(edgeX - signX * padHalfLen, padTopY, (g.elbowPos.z + g.wristPos.z) * 0.5);
                forearmBenchGroup.rotation.set(0, signX < 0 ? Math.PI : 0, 0);
              }
            }
          } else {
            const c = scale(add(palm[1], add(fingers[2][1], fingers[2][2])), 1 / 3);
            putSeg(add(c, [0, 0, -17]), add(c, [0, 0, 17]), 2.4, matChrome);
            putSeg(add(c, [0, 0, -19]), add(c, [0, 0, -13]), 5.2, matInk);
            putSeg(add(c, [0, 0, 13]), add(c, [0, 0, 19]), 5.2, matInk);
          }
        }
      }
      for (let i = sphereIdx; i < handSpherePool.length; i++) handSpherePool[i].visible = false;
      for (let i = cylIdx; i < handCylPool.length; i++) handCylPool[i].visible = false;
    } else if (rigRoot && rigData) {
      poseMixamoHumanoid(rigRoot, rigData, pose, extra, exId, mot, Boolean(alt));
    }

    if (!mot.fingers) {
      // Resolve posed Mixamo grip points (falling back to recipe joints before GLB loads)
      const ptV = (pt) => new THREE.Vector3(pt[0] * RIG_SCALE, pt[1] * RIG_SCALE, pt[2] * RIG_SCALE);
      const gripR = rigData?.lastGrips?.Right?.pos ?? ptV(pose[0][2]);
      const gripL = rigData?.lastGrips?.Left?.pos ?? ptV(pose[2][2]);
      const gripMid = gripR.clone().lerp(gripL, 0.5);
      const shMid = extra?.chest ? ptV(extra.chest) : ptV(pose[0][0]).lerp(ptV(pose[2][0]), 0.5);

      if (dynProp) {
        if (pinchDrills.has(exId) && extra?.prop) {
          dynProp.position.set(extra.prop[0] * RIG_SCALE, extra.prop[1] * RIG_SCALE, extra.prop[2] * RIG_SCALE);
          if (extra.propRot) dynProp.rotation.set(extra.propRot[0], extra.propRot[1], extra.propRot[2]);
        } else if (exId === 'plate-sit-up' || exId === 'dumbbell-crunch') {
          if (rigData?.lastGrips?.Left && rigData?.lastGrips?.Right) {
            dynProp.position.copy(gripMid);
          } else if (extra?.prop) {
            dynProp.position.set(extra.prop[0] * RIG_SCALE, extra.prop[1] * RIG_SCALE, extra.prop[2] * RIG_SCALE);
          }
          if (extra?.propRot) dynProp.rotation.set(extra.propRot[0], extra.propRot[1], extra.propRot[2]);
        } else if (exId === 'plate-goblet-squat' || exId === 'plate-halo') {
          dynProp.position.copy(gripMid);
          const span = gripL.clone().sub(gripR);
          const reach = gripMid.clone().sub(shMid);
          const nDir = new THREE.Vector3().crossVectors(span, reach);
          if (nDir.lengthSq() > 1e-6) {
            dynProp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nDir.normalize());
          }
        }
      }

      if (dbPair) {
        const pairs = [
          [dbPair[0], gripR, rigData?.lastGrips?.Right, ptV(pose[0][1]), ptV(pose[0][2])],
          [dbPair[1], gripL, rigData?.lastGrips?.Left, ptV(pose[2][1]), ptV(pose[2][2])],
        ];
        for (const [mesh, gp, gInfo, elbV, wrV] of pairs) {
          mesh.position.copy(gp);
          if (gInfo) {
            mesh.quaternion.setFromRotationMatrix(computeDumbbellBasis(gInfo.fingerDir, gInfo.palmNormal));
          } else {
            const fDir = wrV.clone().sub(elbV).normalize();
            const axis = Math.abs(fDir.z) < 0.85 ? new THREE.Vector3().crossVectors(fDir, new THREE.Vector3(0, 0, 1)).normalize() : new THREE.Vector3(1, 0, 0);
            mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), axis);
          }
        }
      }

      if (kbGroup) {
        if (exId === 'kb-row') {
          kbGroup.position.copy(gripR);
          kbGroup.quaternion.identity();
        } else if (exId === 'kb-goblet-squat') {
          kbGroup.position.copy(gripMid);
          const outDir = new THREE.Vector3(-0.3, 1, 0).normalize();
          kbGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), outDir);
        } else if (exId === 'kb-rdl') {
          kbGroup.position.copy(gripMid);
          kbGroup.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
        } else {
          kbGroup.position.copy(gripMid);
          const outDir = gripMid.clone().sub(shMid);
          if (outDir.lengthSq() > 1e-6) {
            kbGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), outDir.normalize());
          }
        }
      }

      if (thighMiniBand) {
        const upR = new THREE.Vector3(), knR = new THREE.Vector3();
        const upL = new THREE.Vector3(), knL = new THREE.Vector3();
        if (rigData?.bones?.['mixamorig:RightUpLeg'] && rigData?.bones?.['mixamorig:RightLeg'] &&
            rigData?.bones?.['mixamorig:LeftUpLeg'] && rigData?.bones?.['mixamorig:LeftLeg']) {
          rigData.bones['mixamorig:RightUpLeg'].getWorldPosition(upR);
          rigData.bones['mixamorig:RightLeg'].getWorldPosition(knR);
          rigData.bones['mixamorig:LeftUpLeg'].getWorldPosition(upL);
          rigData.bones['mixamorig:LeftLeg'].getWorldPosition(knL);
        } else {
          upR.copy(ptV(pose[1][0])); knR.copy(ptV(pose[1][1]));
          upL.copy(ptV(pose[3][0])); knL.copy(ptV(pose[3][1]));
        }
        const cR = upR.clone().lerp(knR, 0.74);
        const cL = upL.clone().lerp(knL, 0.74);
        const aR = knR.clone().sub(upR).normalize();
        const aL = knL.clone().sub(upL).normalize();
        const rLat = (rigData?.metrics?.thighBandRLat ?? 0.066) + 0.007;
        const rFb = (rigData?.metrics?.thighBandRFb ?? 0.072) + 0.007;
        updateThighMiniBandMesh(thighMiniBand, cR, aR, cL, aL, rLat, rFb);
      }

      if (bandSegs) {
        if (exId === 'band-row') {
          let ancR, ancL;
          if (rigData?.bones?.['mixamorig:RightFoot'] && rigData?.bones?.['mixamorig:RightToeBase'] &&
              rigData?.bones?.['mixamorig:LeftFoot'] && rigData?.bones?.['mixamorig:LeftToeBase']) {
            const rf = new THREE.Vector3(), rt = new THREE.Vector3();
            const lf = new THREE.Vector3(), lt = new THREE.Vector3();
            rigData.bones['mixamorig:RightFoot'].getWorldPosition(rf);
            rigData.bones['mixamorig:RightToeBase'].getWorldPosition(rt);
            rigData.bones['mixamorig:LeftFoot'].getWorldPosition(lf);
            rigData.bones['mixamorig:LeftToeBase'].getWorldPosition(lt);
            ancR = rf.clone().lerp(rt, 0.65).add(new THREE.Vector3(3.0 * RIG_SCALE, -1.0 * RIG_SCALE, 0));
            ancL = lf.clone().lerp(lt, 0.65).add(new THREE.Vector3(3.0 * RIG_SCALE, -1.0 * RIG_SCALE, 0));
          } else {
            ancR = ptV(pose[1][2]).lerp(ptV(pose[1][3]), 0.55).add(new THREE.Vector3(RIG_SCALE, 0, 0));
            ancL = ptV(pose[3][2]).lerp(ptV(pose[3][3]), 0.55).add(new THREE.Vector3(RIG_SCALE, 0, 0));
          }
          placeFlatBandBetween(bandSegs[0], gripR, ancR);
          placeFlatBandBetween(bandSegs[1], ancR, ancL);
          placeFlatBandBetween(bandSegs[2], ancL, gripL);
        } else if (exId === 'pallof-press') {
          const anchorY = gripMid.y;
          if (bandAnchorCollar) bandAnchorCollar.position.y = anchorY;
          const anchorPt = new THREE.Vector3(18 * RIG_SCALE, anchorY, -45.5 * RIG_SCALE);
          placeFlatBandBetween(bandSegs[0], anchorPt, gripMid);
          if (bandHandleLoop) {
            bandHandleLoop.position.copy(gripMid);
            bandHandleLoop.rotation.set(0, Math.PI / 2, 0);
          }
        } else if (exId === 'band-external-rotation') {
          const useAlt = Boolean(alt);
          const postX = useAlt ? -46 : 46;
          const hookX = useAlt ? -43.5 : 43.5;
          const activeGrip = useAlt ? gripL : gripR;
          if (bandPostGroup) bandPostGroup.position.x = postX * RIG_SCALE;
          if (bandAnchorCollar) bandAnchorCollar.position.y = activeGrip.y;
          const anchorPt = new THREE.Vector3(hookX * RIG_SCALE, activeGrip.y, 18 * RIG_SCALE);
          placeFlatBandBetween(bandSegs[0], anchorPt, activeGrip);
          if (bandHandleLoop) {
            bandHandleLoop.position.copy(activeGrip);
            bandHandleLoop.rotation.set(0, 0, Math.PI / 2);
          }
        }
      }

      if (pulleyDyn) {
        const pSpec = getPulleySpecs(exId);
        const anchorV = new THREE.Vector3(pSpec.anchor[0] * RIG_SCALE, pSpec.anchor[1] * RIG_SCALE, pSpec.anchor[2] * RIG_SCALE);
        if (exId === 'pulley-lat-pulldown') {
          const spanDir = gripL.clone().sub(gripR).normalize();
          placeCylBetween(
            pulleyDyn.bar,
            gripR.clone().addScaledVector(spanDir, -8 * RIG_SCALE),
            gripL.clone().addScaledVector(spanDir, 8 * RIG_SCALE),
          );
        } else {
          placeCylBetween(pulleyDyn.bar, gripR, gripL);
        }
        placeCylBetween(pulleyDyn.cable, gripMid, anchorV);
      }
    }

    renderer3.render(scene3, cam);
  };

  const applyBuildMorphs = () => {
    if (!rigRoot) return;
    const shrW = curBuild === 'shredded' ? 1.0 : 0.0;
    const leaW = curBuild === 'lean' ? 1.0 : 0.0;
    rigRoot.traverse((obj) => {
      if (!obj.isMesh || !obj.morphTargetDictionary || !obj.morphTargetInfluences) return;
      const iShr = obj.morphTargetDictionary.Shredded;
      const iLea = obj.morphTargetDictionary.Lean;
      if (typeof iShr === 'number') obj.morphTargetInfluences[iShr] = shrW;
      if (typeof iLea === 'number') obj.morphTargetInfluences[iLea] = leaW;
    });
  };

  const applyStudioLook = () => {
    const isDark = curLook === 'dark';
    const isBlue = curLook === 'gnm-blue';
    scene3.background = backdrops[curLook] || new THREE.Color(isDark ? 0x0b1017 : (isBlue ? 0xeaf2fc : 0xefe9dd));
    muscleUniforms.uGnmClayMix.value = isBlue ? 1.0 : 0.0;
    muscleUniforms.uEdgeflow.value = curEdgeflow ? 1.0 : 0.0;
    muscleUniforms.uRimColor.value.setHex(isDark ? 0x7ac5ff : (isBlue ? 0xc2e2ff : 0xfff0dc));
    muscleUniforms.uRimStrength.value = isDark ? 0.34 : (isBlue ? 0.24 : 0.14);
    renderer3.toneMappingExposure = isDark ? 1.10 : (isBlue ? 1.04 : 1.02);
    hemi.intensity = isDark ? 0.26 : (isBlue ? 0.48 : 0.42);
    hemi.color.setHex(isDark ? 0x9ac8ff : (isBlue ? 0xf2f7ff : 0xfff9f0));
    hemi.groundColor.setHex(isDark ? 0x1a2230 : (isBlue ? 0x8ea4be : 0x9b8c7a));
    key.intensity = isDark ? 2.45 : (isBlue ? 2.05 : 2.15);
    key.color.setHex(isDark ? 0xffe8cc : (isBlue ? 0xffffff : 0xfff1df));
    fill.intensity = isDark ? 0.55 : (isBlue ? 0.52 : 0.44);
    fill.color.setHex(isDark ? 0x62b0ff : 0xcbe2f8);
    rim.intensity = isDark ? 2.35 : (isBlue ? 1.60 : 1.45);
    rim.color.setHex(isDark ? 0x72c6ff : (isBlue ? 0xe4f3ff : 0xf6f9ff));
    if (shadowCatcherMat) shadowCatcherMat.opacity = isDark ? 0.38 : 0.20;
    if (studioRingMat) {
      studioRingMat.color.setHex(isDark ? 0x5aaeff : (isBlue ? 0x5b8bc9 : 0x8e9d8f));
      studioRingMat.opacity = isDark ? 0.36 : 0.24;
    }
    syncStudioLookMaterials(rigMaterials, curLook);
  };
  applyStudioLook();

  if (!motion.fingers) {
    const sexNorm = String(options?.sex || 'male').toLowerCase() === 'female' ? 'female' : 'male';
    const texPrefix = sexNorm === 'female' ? 'gnm_female' : 'gnm_male';
    Promise.all([
      loadHumanRigTemplate(options?.assetBase ?? '', sexNorm),
      loadBakedRigTextures(options?.assetBase ?? '', texPrefix),
    ]).then(([gltf, baked]) => {
      if (disposed) return;
      if (baked?.detailMap) {
        muscleUniforms.uDetailMap.value = baked.detailMap;
        muscleUniforms.uHasDetailMap.value = 1.0;
      }
      rigRoot = cloneSkinned(gltf.scene);
      rigMaterials = configureRigMaterials(rigRoot, muscleUniforms);
      syncStudioLookMaterials(rigMaterials, curLook);
      if (baked?.normalMap) {
        for (const m of rigMaterials) {
          const r = classifyRigMaterialRole(m?.name || '', '');
          if (r === 'skin' || r === 'garment' || m?.userData?.isBodyAccent) {
            m.normalMap = baked.normalMap;
            const ns = r === 'skin' ? 0.90 : 0.45;
            m.normalScale?.set(ns, ns);
            m.needsUpdate = true;
          }
        }
      }
      scene3.add(rigRoot);
      rigData = captureMixamoRest(rigRoot);
      applyBuildMorphs();
      if (lastArgs) renderFrame(...lastArgs);
    }).catch(() => {});
  } else {
    Promise.all([
      loadHandRigTemplate(options?.assetBase ?? ''),
      loadBakedRigTextures(options?.assetBase ?? '', 'gnm_hands'),
    ]).then(([gltf, baked]) => {
      if (disposed) return;
      if (baked?.detailMap) {
        muscleUniforms.uDetailMap.value = baked.detailMap;
        muscleUniforms.uHasDetailMap.value = 1.0;
      }
      handRigRoot = cloneSkinned(gltf.scene);
      handRigMats = configureHandRigMaterials(handRigRoot, muscleUniforms, baked);
      scene3.add(handRigRoot);
      handRigData = captureHandRigRest(handRigRoot);
      if (lastArgs) renderFrame(...lastArgs);
    }).catch(() => {});
  }

  return {
    draw: renderFrame,
    setMusclesVisible(visible) {
      muscleUniforms.uMuscleOpacity.value = visible ? 1.0 : 0.0;
      if (lastArgs) renderFrame(...lastArgs);
    },
    getMusclesVisible() {
      return muscleUniforms.uMuscleOpacity.value > 0.5;
    },
    setStudioLook(look) {
      if (look !== 'athlete' && look !== 'gnm-blue' && look !== 'dark') return;
      curLook = look;
      studioPrefs.look = look;
      applyStudioLook();
      if (lastArgs) renderFrame(...lastArgs);
    },
    getStudioLook() {
      return curLook;
    },
    setBuild(build) {
      if (build !== 'athletic' && build !== 'shredded' && build !== 'lean') return;
      curBuild = build;
      studioPrefs.build = build;
      applyBuildMorphs();
      if (lastArgs) renderFrame(...lastArgs);
    },
    getBuild() {
      return curBuild;
    },
    setEdgeflow(enabled) {
      curEdgeflow = Boolean(enabled);
      studioPrefs.edgeflow = curEdgeflow;
      applyStudioLook();
      if (lastArgs) renderFrame(...lastArgs);
    },
    getEdgeflow() {
      return curEdgeflow;
    },
    setMuscleIntensity(exId, opts = {}) {
      const next = buildMuscleIntensityVector(exId, opts);
      muscleUniforms.uMuscles.value = Array.from(next.vector);
      if (lastArgs) renderFrame(...lastArgs);
    },
    dispose() {
      disposed = true;
      scene3.traverse((obj) => {
        if (obj.geometry && !obj.userData?.isSharedRig) obj.geometry.dispose?.();
        if (obj.material && !obj.userData?.isSharedRig) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.());
          else obj.material.dispose?.();
        }
      });
      for (const m of rigMaterials) m.dispose?.();
      rigMaterials = [];
      for (const m of handRigMats) m.dispose?.();
      handRigMats = [];
      matBand.dispose?.();
      for (const t of Object.values(backdrops)) t?.dispose?.();
      envRT?.dispose?.();
      handSphereGeo?.dispose?.();
      handCylGeo?.dispose?.();
      renderer3.dispose();
    },
  };
}

function renderer(gl, canvas) {
  const shaders = [], buffers = [];
  const program = gl.createProgram();
  const dispose = () => {
    gl.useProgram(null);
    for (const shader of shaders) gl.deleteShader(shader);
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  };
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Demo shader failed');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Demo shader link failed');
    gl.useProgram(program);
    const geometry = {};
    for (const [name, data] of Object.entries(meshes())) {
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      geometry[name] = { buffer, count: data.length / 6 };
    }
    const position = gl.getAttribLocation(program, 'aPosition'), normal = gl.getAttribLocation(program, 'aNormal');
    const [center, size, target, basis, camera, color] = ['uCenter', 'uScale', 'uTarget', 'uBasis', 'uCamera', 'uColor']
      .map(name => gl.getUniformLocation(program, name));
    gl.enableVertexAttribArray(position);
    gl.enableVertexAttribArray(normal);
    gl.enable(gl.DEPTH_TEST);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(.974, .936, .871, 1);
    const identity = axes.flat();
    let last;
    return { dispose, draw(id, motion, pose, yaw, pitch, alt = false) {
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform3fv(target, motion.target);
      gl.uniform4f(camera, Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch));
      drawScene((mesh, p, radii, tint, orientation) => {
        const { buffer, count } = geometry[mesh];
        if (last !== mesh) {
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 24, 0);
          gl.vertexAttribPointer(normal, 3, gl.FLOAT, false, 24, 12);
          last = mesh;
        }
        gl.uniform3fv(center, p);
        gl.uniform3fv(size, radii);
        gl.uniformMatrix3fv(basis, false, orientation ? orientation.flat() : identity);
        gl.uniform3fv(color, tint);
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }, id, motion, pose, alt);
    } };
  } catch (error) {
    dispose();
    throw error;
  }
}

function mountMotion3D(container, id, motion, options = {}) {
  const doc = container?.ownerDocument, win = doc?.defaultView;
  if (!motion || !win?.requestAnimationFrame || !win.cancelAnimationFrame || !container?.replaceChildren) return null;

  const canvas = doc.createElement('canvas');
  canvas.className = 'demo3d-canvas';
  canvas.width = Math.max(160, Math.round(Number(options?.canvasWidth) || 640));
  canvas.height = Math.max(160, Math.round(Number(options?.canvasHeight) || 384));
  Object.assign(canvas.style, { display: 'block', width: '100%', height: 'auto', touchAction: 'none' });
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `3D exercise demonstration: ${motion.label}. Use arrow keys to rotate.`);
  const root = doc.createElement('div');
  root.className = 'demo3d';
  const controls = doc.createElement('div');
  controls.className = 'demo3d-controls';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', '3D exercise viewer controls');
  const orbit = doc.createElement('div');
  orbit.className = 'demo3d-orbit';
  orbit.setAttribute('role', 'group');
  orbit.setAttribute('aria-label', 'Orbit camera');
  root.append(canvas, controls);
  controls.append(orbit);

  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const defaultOrbit = getInitialOrbit(id);
  const initialYaw = typeof options?.initialYaw === 'number' ? options.initialYaw : defaultOrbit.yaw;
  const initialPitch = typeof options?.initialPitch === 'number' ? options.initialPitch : defaultOrbit.pitch;
  let yaw = initialYaw, pitch = initialPitch, paused = Boolean(options?.externalClock || reduced?.matches);
  let time = 0, pose = paused ? motion.still : motion.at(0), raf, lastTime, drag, disposed = false;
  let scene;
  const isRealBrowser = typeof window !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement && typeof fetch === 'function';
  if (isRealBrowser) {
    try {
      scene = createThreeRenderer(canvas, id, motion, options);
      scene.draw(id, motion, pose, yaw, pitch);
    } catch {
      scene?.dispose();
      scene = undefined;
    }
  }
  if (!scene) {
    try {
      const gl = canvas.getContext('webgl', { alpha: false, antialias: true });
      if (!gl) return null;
      scene = renderer(gl, canvas);
      scene.draw(id, motion, pose, yaw, pitch);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        scene.dispose();
        return null;
      }
    } catch {
      scene?.dispose();
      return null;
    }
  }

  const listeners = [];
  const on = (target, type, fn) => {
    if (!target?.addEventListener) return;
    target.addEventListener(type, fn);
    listeners.push(() => target.removeEventListener(type, fn));
  };
  const button = (parent, text, label, click) => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'demo3d-button';
    btn.textContent = text;
    if (label) btn.setAttribute('aria-label', label);
    parent.append(btn);
    on(btn, 'click', click);
    return btn;
  };
  // Unilateral animations demonstrate ONLY ONE side smoothly by default (no abrupt L<->R flip/repeat).
  const playAlternate = Boolean(options?.playAlternate);
  const singleSideLoopTime = (t) => {
    if (motion.once) return Math.min(motion.seconds, t);
    if (!playAlternate && id === 'pinch-lift') return t % (motion.seconds * 0.5);
    if (!playAlternate && id === 'plate-pinch') {
      // Smooth single-side hold -> lower -> lift cycle on Left hand (t in [0, 0.333 * seconds])
      const halfSpan = motion.seconds * 0.333;
      const u = t % (halfSpan * 2);
      return u <= halfSpan ? u : halfSpan * 2 - u;
    }
    if (playAlternate && motion.alternate) return t % (motion.seconds * 2);
    return t % motion.seconds;
  };
  const isAlt = () => Boolean(playAlternate && motion.alternate && ((motion.once ? Math.min(motion.seconds, time) : time % (motion.seconds * 2)) >= motion.seconds));
  const draw = () => scene.draw(id, motion, pose, yaw, pitch, isAlt());
  function stop() {
    if (raf !== undefined) win.cancelAnimationFrame(raf);
    raf = lastTime = undefined;
  }
  function frame(stamp) {
    raf = undefined;
    if (disposed || paused) return;
    if (lastTime !== undefined) time += Math.min(.1, (stamp - lastTime) / 1000);
    lastTime = stamp;
    pose = motion.at(singleSideLoopTime(time));
    draw();
    if (motion.once && time >= motion.seconds) setPaused(true);
    else raf = win.requestAnimationFrame(frame);
  }
  function setPaused(value) {
    paused = value;
    const finished = motion.once && time >= motion.seconds;
    if (paused) stop();
    else {
      if (finished) time = 0;
      if (raf === undefined) raf = win.requestAnimationFrame(frame);
    }
    playback.textContent = paused ? (finished ? 'Replay' : 'Play') : 'Pause';
  }
  function rotate(dx, dy) {
    yaw = (yaw + dx) % (2 * Math.PI);
    pitch = clamp(pitch + dy, -.2, 1.33);
    draw();
  }
  const directions = [
    ['ArrowLeft', '←', 'Orbit left', -.22, 0], ['ArrowRight', '→', 'Orbit right', .22, 0],
    ['ArrowUp', '↑', 'Orbit up', 0, .16], ['ArrowDown', '↓', 'Orbit down', 0, -.16],
  ];
  for (const [, text, label, dx, dy] of directions) button(orbit, text, label, () => rotate(dx, dy));
  button(controls, 'Reset view', null, () => { yaw = initialYaw; pitch = initialPitch; draw(); });
  const playback = button(controls, 'Pause', null, () => setPaused(!paused));
  if (typeof scene.setMusclesVisible === 'function') {
    let musclesOn = options?.showMuscles !== false;
    const muscleBtn = button(controls, 'Muscles', 'Toggle 3D muscle highlights', () => {
      musclesOn = !musclesOn;
      scene.setMusclesVisible(musclesOn);
      muscleBtn.classList?.toggle?.('on', musclesOn);
      muscleBtn.setAttribute('aria-pressed', String(musclesOn));
    });
    muscleBtn.classList?.toggle?.('on', musclesOn);
    muscleBtn.setAttribute('aria-pressed', String(musclesOn));
  }
  if (!motion.fingers && typeof scene.setStudioLook === 'function') {
    const looks = [
      ['athlete', 'Athlete'],
      ['gnm-blue', 'GNM Blue'],
      ['dark', 'Dark Stage'],
    ];
    let lookIdx = Math.max(0, looks.findIndex(([k]) => k === scene.getStudioLook()));
    const lookBtn = button(controls, looks[lookIdx][1], 'Cycle 3D studio finish (Athlete, GNM Blue, Dark Stage)', () => {
      lookIdx = (lookIdx + 1) % looks.length;
      const [key, lbl] = looks[lookIdx];
      scene.setStudioLook(key);
      lookBtn.textContent = lbl;
      lookBtn.classList?.toggle?.('on', key !== 'athlete');
    });
    lookBtn.classList?.toggle?.('on', looks[lookIdx][0] !== 'athlete');
  }
  if (!motion.fingers && typeof scene.setBuild === 'function') {
    const builds = [
      ['athletic', 'Athletic'],
      ['shredded', 'Shredded'],
      ['lean', 'Lean'],
    ];
    let buildIdx = Math.max(0, builds.findIndex(([k]) => k === scene.getBuild()));
    const buildBtn = button(controls, builds[buildIdx][1], 'Cycle GNM athletic build morph (Athletic, Shredded, Lean)', () => {
      buildIdx = (buildIdx + 1) % builds.length;
      const [key, lbl] = builds[buildIdx];
      scene.setBuild(key);
      buildBtn.textContent = lbl;
      buildBtn.classList?.toggle?.('on', key === 'shredded');
    });
    buildBtn.classList?.toggle?.('on', builds[buildIdx][0] === 'shredded');
  }
  if (!motion.fingers && typeof scene.setEdgeflow === 'function') {
    let edgeOn = Boolean(scene.getEdgeflow());
    const edgeBtn = button(controls, 'Edgeflow', 'Toggle GNM quad topology edgeflow overlay', () => {
      edgeOn = !edgeOn;
      scene.setEdgeflow(edgeOn);
      edgeBtn.classList?.toggle?.('on', edgeOn);
      edgeBtn.setAttribute('aria-pressed', String(edgeOn));
    });
    edgeBtn.classList?.toggle?.('on', edgeOn);
    edgeBtn.setAttribute('aria-pressed', String(edgeOn));
  }
  on(canvas, 'keydown', event => {
    const direction = directions.find(([key]) => key === event.key);
    if (!direction) return;
    event.preventDefault();
    rotate(direction[3], direction[4]);
  });
  on(canvas, 'pointerdown', event => {
    if (drag || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture?.(event.pointerId);
  });
  on(canvas, 'pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    rotate((event.clientX - drag.x) * .012, (event.clientY - drag.y) * .012);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(canvas, type, event => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
  on(reduced, 'change', event => {
    if (!event.matches) return;
    if (!paused) {
      pose = motion.still;
      time = 0;
      draw();
    }
    setPaused(true);
  });
  function cleanup() {
    if (disposed) return;
    disposed = true;
    stop();
    if (drag && canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id);
    listeners.forEach(remove => remove());
    scene.dispose();
  }
  const fallback = [...container.childNodes];
  on(canvas, 'webglcontextlost', () => {
    cleanup();
    if (root.parentNode !== container) return;
    const showStill = Boolean(reduced?.matches);
    for (const node of fallback) {
      const still = node.querySelector?.('[data-demo-still]');
      const animated = node.querySelector?.('[data-demo-motion]');
      if (still && animated) {
        still.style.display = showStill ? 'inline' : 'none';
        animated.style.display = showStill ? 'none' : 'inline';
      }
    }
    container.replaceChildren(...fallback);
    const Evt = win.Event || globalThis.Event;
    if (Evt) container.dispatchEvent?.(new Evt('demo3d-contextlost', { bubbles: true }));
  });
  container.replaceChildren(root);
  setPaused(paused);
  cleanup.setTime = (nextTime) => {
    if (disposed) return;
    time = Math.max(0, Number(nextTime) || 0);
    pose = motion.at(time);
    draw();
  };
  cleanup.setPaused = (val) => {
    if (disposed) return;
    setPaused(Boolean(val));
  };
  cleanup.setOrbit = (nextYaw, nextPitch) => {
    if (disposed) return;
    if (typeof nextYaw === 'number') yaw = nextYaw;
    if (typeof nextPitch === 'number') pitch = clamp(nextPitch, -.2, 1.33);
    draw();
  };
  cleanup.getOrbit = () => ({ yaw, pitch });
  if (typeof scene.setMusclesVisible === 'function') {
    cleanup.setMusclesVisible = (val) => {
      if (!disposed) scene.setMusclesVisible(Boolean(val));
    };
  }
  if (typeof scene.setMuscleIntensity === 'function') {
    cleanup.setMuscleIntensity = (exId, opts) => {
      if (!disposed) scene.setMuscleIntensity(exId, opts);
    };
  }
  return cleanup;
}

export function mountDemo3D(container, id, options = {}) {
  return mountMotion3D(container, id, demoMotion3D(id), options);
}

export function mountCustomMotion3D(container, motionData, options = {}) {
  const id = typeof options?.id === 'string' && options.id
    ? options.id
    : (typeof motionData?.id === 'string' && motionData.id ? motionData.id : 'custom-preview');
  const motion = motionData && typeof motionData.at === 'function'
    ? motionData
    : buildMotion3DFromData(id, motionData);
  return mountMotion3D(container, id, motion, options);
}
