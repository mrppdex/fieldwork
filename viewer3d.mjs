import { getDemoMotion } from './demos.mjs';
import { MOTIONS_3D } from './motions3d.mjs';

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

const prone = new Set(['prone-w-pull', 'prone-t-raise', 'scorpions']);
const stacked = new Set(['side-plank', 'side-lying-hip-abduction', 'open-book']);
const oblique = new Set(['bear-weight-shift', 'pike-shoulder-tap', 'shadow-boxing']);
const boardHangs = new Set([
  'board-hang', 'bm-ramp-hang', 'bm-max-hang', 'bm-density-hang', 'bm-repeaters',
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
const supine = new Set([
  'single-leg-bridge', 'dead-bug', 'supine-hamstring-stretch', 'tuck-hollow-hold',
  'hamstring-walkout', 'v-up', 'dragon-flag-tuck',
  'supine-side-stretch', 'bicycle-crunch', 'dumbbell-crunch', 'plate-sit-up', 'db-floor-press',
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

export function demoMotion3D(id) {
  const native = typeof id === 'string' && Object.hasOwn(MOTIONS_3D, id) ? MOTIONS_3D[id] : undefined;
  if (native) {
    const { label, seconds, once = false, view, surface, still = 0, times, frames, alternate, gripDetail } = native;
    const fingers = Boolean(native.fingers);
    const poses = fingers ? frames : frames.map(unpackBlenderFrame);
    const other = alternate ? (fingers ? alternate : alternate.map(unpackBlenderFrame)) : undefined;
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
    if (gripDetail) out.gripDetail = gripDetail;
    return out;
  }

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
  return { label, seconds, once, fingers, target, surface, facing, alternate: Boolean(other), still: poses[still], at(time) {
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

function drawBoardHolds(box, ball, id, gripDetail, alt = false) {
  // Board slab & recessed lower edge rail (z in [4.5, 13.5], behind front face z=14.2)
  box([0, 144, 9], [49, 11, 5.2], wood);
  box([0, 137, 9], [40, 2, 4.5], rail);

  // Hold-specific orange/sage highlights across all 16 board exercises
  const holdSpecs = {
    'board-hang':        [[-26, 142, 13, 9, 2.2, 2.2, orange], [26, 142, 13, 9, 2.2, 2.2, orange]],
    'bm-ramp-hang':      [[-28, 149, 13, 9, 2.2, 2.2, orange], [28, 149, 13, 9, 2.2, 2.2, orange]],
    'bm-max-hang':       [[-26, 142, 13, 9, 2.2, 2.2, orange], [26, 142, 13, 9, 2.2, 2.2, orange]],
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
  const rawHighlights = typeof id === 'string' && Object.hasOwn(holdSpecs, id) ? holdSpecs[id] : holdSpecs['board-hang'];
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
  const hasMat = motion.surface === true || motion.surface === 'floor' || motion.surface === 'mat' || id === 'copenhagen-plank';
  if (hasMat) box([0, -.8, 0], [106, .75, 38], [0.82, 0.70, 0.56]);

  if (motion.fingers) {
    for (const [forearm, palm, ...fingers] of pose) {
      rod(...forearm, 9, pine);
      const [wrist, tip] = palm;
      const y = unit(sub(tip, wrist)), x = cross(y, axes[2]);
      ball(mix(wrist, tip, .7), [11, 15, 5.2], ink, [x, y, axes[2]]);
      for (const finger of fingers) finger.slice(1).forEach((pt, i) => rod(finger[i], pt, 2.7, ink));
      ball(wrist, [3.4, 3.4, 3.4], orange);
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
    if (id === 'scapular-pull-up') box([0, 9.5, 8], [34, 9.5, 22], wood);
  } else if (id === 'bar-dip') {
    const y = 100;
    for (const x of [-57, 57]) {
      box([x, y / 2, 9], [2.7, y / 2, 2.7], rail);
      box([x, 2, 9], [4, 2, 17], rail);
    }
    rod([-57, y, 9], [57, y, 9], 2.8, ink, 'box');
  } else if (id === 'bulgarian-split-squat') {
    box([-44, 14, 0], [16, 14, 18], wood);
    box([-44, 28, 0], [16, 1.0, 18], rail);
  } else if (id === 'copenhagen-plank') {
    const boxX = leg[2][0] > 0 ? 66 : -66;
    box([boxX, 14, 0], [16, 14, 18], wood);
    box([boxX, 28, 0], [16, 1.0, 18], rail);
  } else if (id === 'wall-handstand' || id === 'wall-hspu') {
    box([52, 79, 0], [3, 79, 43], wood);
  } else if (id === 'wall-handstand-shift') {
    box([0, 81, -29], [70, 81, 3], wood);
  } else if (id === 'wall-lat-stretch') {
    box([alt ? 46 : -46, 79, 0], [3, 79, 43], wood);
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
  } else if (pinchDrills.has(id)) {
    const grip = extra?.prop ?? pose[4]?.[0];
    if (grip) {
      const basis = extra?.propRot ? eulerXYZBasis(extra.propRot) : undefined;
      box(add(grip, [0, -8.5, 0]), [6, 8.5, 3.4], orange, basis);
      box(add(grip, [0, -12, 3.45]), [3, .65, .3], wood, basis);
    }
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

export function mountDemo3D(container, id) {
  const motion = demoMotion3D(id), doc = container?.ownerDocument, win = doc?.defaultView;
  if (!motion || !win?.requestAnimationFrame || !win.cancelAnimationFrame || !container?.replaceChildren) return null;

  const canvas = doc.createElement('canvas');
  canvas.className = 'demo3d-canvas';
  canvas.width = 640;
  canvas.height = 384;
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
  const initialYaw = prone.has(id) ? .28 : id === 'wall-handstand-shift' ? .55 : boardHangs.has(id) ? -.85 : -.46;
  const initialPitch = prone.has(id) ? .79 : .19;
  let yaw = initialYaw, pitch = initialPitch, paused = Boolean(reduced?.matches);
  let time = 0, pose = paused ? motion.still : motion.at(0), raf, lastTime, drag, disposed = false;
  let scene;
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
  const isAlt = () => Boolean(motion.alternate && ((motion.once ? Math.min(motion.seconds, time) : time % (motion.seconds * 2)) >= motion.seconds));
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
    pose = motion.at(time);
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
  return cleanup;
}
