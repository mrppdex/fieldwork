import { MOCAP_EXERCISES } from './mocap-exercises.mjs';

const ink = '#203b31';
const pine = '#365a49';
const far = '#839589';
const orange = '#b85128';
const cream = '#fff4e0';
const rail = '#94806a';
const wood = '#e1c5a2';

function points(coords) {
  return Array.from({ length: coords.length / 2 }, (_, i) => coords.slice(2 * i, 2 * i + 2));
}

// Arm: shoulder → elbow → grip. Leg: hip → knee → ankle → toe.
function figure(arm, leg, otherArm, otherLeg) {
  return [arm, leg, otherArm, otherLeg].map(points);
}

// In profile, offset the limbs just enough to show both sides in the SVG.
const profileOffsets = new WeakMap();
function side([sx, sy, hx, hy], arm, leg, otherArm, otherLeg) {
  const offset = coords => coords.map((n, i) => i % 2 ? n : n - 9);
  const pose = figure([sx, sy, ...arm], [hx, hy, ...leg],
    [sx - 7, sy, ...(otherArm ?? offset(arm))],
    [hx - 7, hy, ...(otherLeg ?? offset(leg))]);
  profileOffsets.set(pose, [otherArm ? 0 : 9, otherLeg ? 0 : 9]);
  return pose;
}

function rep(start, end, halfway) {
  return halfway ? [start, halfway, end, halfway, start] : [start, end, start];
}
const mirror2D = p => p.map((_, i, a) => a[[2, 3, 0, 1][i]].map(([x, y]) => [320 - x, y]));

function track(frames, { seconds, times, once } = {}) {
  const timing = times ?? frames.map((_, i) => i / (frames.length - 1));
  const ease = seconds ? frames.slice(1).map(() => '.42 0 .58 1').join(';') : '';
  const tween = (attr, values, transform) => seconds && values.some(v => v !== values[0])
    ? `<animate${transform ? `Transform type="${transform}"` : ''} attributeName="${attr}" values="${values.join(';')}" keyTimes="${timing.join(';')}" keySplines="${ease}" calcMode="spline" dur="${seconds}s" repeatCount="${once ? '1' : 'indefinite'}"${once ? ' fill="freeze"' : ''}/>`
    : '';
  const at = (get, content) => {
    const values = frames.map(get).map(([x, y]) => `${x} ${y}`);
    return `<g transform="translate(${values[0]})">${tween('transform', values, 'translate')}${content}</g>`;
  };
  const line = (get, width, color) => {
    const values = frames.map(get).map(pts => pts.map(pt => pt.join(',')).join(' '));
    return `<polyline points="${values[0]}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${tween('points', values)}</polyline>`;
  };
  const dot = (get, radius, color) => at(get, `<circle r="${radius}" fill="${color}"/>`);
  const turn = (get, content) => {
    const values = [];
    for (const frame of frames) {
      const angle = get(frame);
      const prev = values.at(-1) ?? angle;
      values.push(angle + 360 * Math.round((prev - angle) / 360));
    }
    return `<g transform="rotate(${values[0]})">${tween('transform', values, 'rotate')}${content}</g>`;
  };
  return { at, line, dot, turn };
}

const midpoint = ([x, y], [u, v]) => [(x + u) / 2, (y + v) / 2];
const joint = (limb, index) => p => p[limb][index];
const shoulder = p => midpoint(p[0][0], p[2][0]);
const hip = p => midpoint(p[1][0], p[3][0]);
const tilt = p => {
  const [x, y] = shoulder(p), [u, v] = hip(p);
  return Math.round(Math.atan2(x - u, v - y) * 180 / Math.PI);
};

function athlete(frames, options) {
  const { view = 'side', face = 1, gear } = options;
  const { at, line, dot, turn } = track(frames, options);
  const torso = p => [shoulder(p), hip(p)];
  const arm = (i, color, jointColor) => line(p => p[i], 8, color)
    + dot(joint(i, 1), 2.3, jointColor) + dot(joint(i, 2), 4, color);
  const leg = (i, color, jointColor) => line(p => p[i].slice(0, 3), 10, color)
    + line(p => p[i].slice(2), 7, color) + dot(joint(i, 1), 2.5, jointColor);
  const head = `<path d="M0 2V-10" stroke="${pine}" stroke-width="9" stroke-linecap="round"/>
    <ellipse cy="-16" rx="10" ry="11" fill="${ink}"/>
    ${view === 'side' ? `<path d="M${8 * face} -19l${4 * face} 6h${-4 * face}" fill="${ink}"/><circle cx="${6 * face}" cy="-18" r="1.3" fill="${cream}"/>`
      : view === 'front' ? `<path d="M-4 -16h1m6 0h1" stroke="${cream}" stroke-width="2" stroke-linecap="round"/>`
      : `<path d="M-5 -19q5 -4 10 0" fill="none" stroke="${far}" stroke-width="1.5"/>`}`;
  return leg(3, far, cream) + arm(2, far, cream) + leg(1, ink, cream)
    + line(torso, 20, pine) + line(p => [p[0][0], p[2][0]], 15, pine)
    + line(p => [p[1][0], p[3][0]], 15, pine)
    + at(shoulder, turn(tilt, head)) + arm(0, ink, cream)
    + dot(joint(0, 0), 3.2, orange) + dot(joint(1, 0), 3.2, orange)
    + (gear ? gear({ at, line }) : '');
}

const mat = `<path d="M61 174h198l8 6H53z" fill="#ddc7a9"/><path d="M64 175h192" stroke="${cream}" stroke-width="1.4"/>`;
const overheadMat = `<rect x="103" y="20" width="114" height="157" rx="9" fill="#ddc7a9"/><rect x="108" y="25" width="104" height="147" rx="6" fill="none" stroke="${cream}"/>`;
const pullBar = `<path d="M103 174V29h114v145" fill="none" stroke="${rail}" stroke-width="4"/>
  <path d="M101 29h118" stroke="${ink}" stroke-width="5" stroke-linecap="round"/><path d="M96 174h15m98 0h15" stroke="${rail}" stroke-width="5" stroke-linecap="round"/>`;
const board = `<path d="M106 175V23h109v152" fill="none" stroke="${rail}" stroke-width="3"/>
  <rect x="111" y="18" width="98" height="23" rx="6" fill="${wood}" stroke="${rail}" stroke-width="2"/>
  <path d="M124 36h72m-65-10h8m17 0h8m17 0h8" fill="none" stroke="${rail}" stroke-width="4" stroke-linecap="round"/>`;

const demos = new Map();
function add(id, frames, options = {}) {
  demos.set(id, { frames, ...options });
}

{
  const stand = side([162, 60, 160, 103], [158, 85, 160, 105], [163, 138, 161, 170, 177, 170]);
  const right = side([165, 57, 159, 101], [157, 81, 148, 102], [194, 108, 186, 141, 197, 144], [166, 34, 171, 12], [155, 137, 152, 170, 168, 170]);
  const left = side([165, 57, 159, 101], [169, 34, 178, 12], [163, 137, 161, 170, 177, 170], [151, 81, 142, 102], [188, 109, 180, 142, 191, 145]);
  add('march-reach', [stand, right, stand, left, stand], { seconds: 1.9, still: 1 });
}

add('wrist-rock', rep(
  side([172, 112, 124, 115], [179, 139, 189, 169], [131, 167, 104, 170, 93, 170]),
  side([197, 111, 151, 112], [193, 138, 189, 169], [131, 167, 104, 170, 93, 170]),
), { scenery: mat, still: 1 });

add('scapular-push-up', [
  side([190, 112, 145, 126], [192, 142, 194, 170], [118, 141, 91, 156, 91, 170]),
  side([190, 121, 145, 130], [192, 145, 194, 170], [118, 143, 91, 156, 91, 170]),
  side([190, 121, 145, 130], [192, 145, 194, 170], [118, 143, 91, 156, 91, 170]),
  side([190, 112, 145, 126], [192, 142, 194, 170], [118, 141, 91, 156, 91, 170]),
], { scenery: mat, seconds: 2.6, times: [0, .35, .65, 1], still: 1 });

{
  const shiftPts = (pts, dx) => pts.map((n, i) => i % 2 ? n : n + dx);
  const rock = (alt = false) => {
    const f0 = [184, 134, 187, 170, 206, 170], b0 = [133, 137, 110, 163, 125, 170];
    const f1 = [202, 138, 187, 170, 206, 170], b1 = [147, 137, 110, 163, 125, 170];
    return rep(
      side([158, 64, 150, 106], [178, 83, 190, 104],
        alt ? b0 : f0,
        [153, 88, 147, 106],
        shiftPts(alt ? f0 : b0, -7)),
      side([177, 65, 169, 107], [192, 83, 204, 102],
        alt ? b1 : f1,
        [169, 88, 164, 107],
        shiftPts(alt ? f1 : b1, -7)),
    );
  };
  add('ankle-rock', rock(false), { alternate: rock(true), still: 1 });
}

add('bodyweight-squat', rep(
  side([160, 63, 155, 104], [166, 86, 172, 108], [159, 136, 159, 170, 178, 170]),
  side([172, 98, 133, 127], [194, 98, 214, 90], [172, 136, 159, 170, 178, 170]),
  side([167, 77, 142, 115], [184, 86, 202, 86], [167, 135, 159, 170, 178, 170]),
), { still: 2 });

{
  const hanging = y => figure([145, y, 138, (y + 30) / 2, 131, 30], [150, y + 39, 146, 129, 148, 153, 139, 154],
    [175, y, 182, (y + 30) / 2, 189, 30], [170, y + 39, 174, 129, 172, 153, 181, 154]);
  const step = `<rect x="126" y="155" width="68" height="19" rx="3" fill="${wood}" stroke="${rail}" stroke-width="2"/><path d="M130 159h60" stroke="${cream}" stroke-width="1.4"/>`;
  add('scapular-pull-up', rep(hanging(68), hanging(62)), { view: 'front', scenery: pullBar + step, seconds: 2.9, still: 1 });

  const pull = (y, ex, ey) => figure([145, y, ex, ey, 131, 30], [151, y + 40, 148, y + 66, 148, y + 86, 140, y + 88],
    [175, y, 320 - ex, ey, 189, 30], [169, y + 40, 172, y + 66, 172, y + 86, 180, y + 88]);
  const hang = pull(74, 138, 52), middle = pull(54, 126, 54), high = pull(36, 135, 58);
  add('strict-pull-up', [hang, middle, high, high, middle, hang], {
    view: 'front', scenery: pullBar, seconds: 4.6, times: [0, .18, .38, .5, .72, 1], still: 2,
  });

  const supported = y => figure([145, y, 140, 56, 134, 38], [150, y + 43, 152, y + 65, 148, 169, 159, 170],
    [175, y, 181, 56, 186, 38], [170, y + 43, 172, y + 65, 168, 169, 179, 170]);
  add('board-hang', rep(supported(76), supported(73)), { view: 'front', scenery: board, seconds: 4.5, still: 1 });

  // Beastmaker finger routines: board-hang & bm-ramp-hang are feet-assisted; working hangs tuck feet off-floor.
  add('bm-ramp-hang', [supported(84), supported(80), supported(77), supported(75)], {
    view: 'front', scenery: board, seconds: 4.6, times: [0, .33, .66, 1], still: 3,
  });
  const offHang = (y, lx = 134, ly = 38, ex = 140, ey = 56, tuck = 0) => figure(
    [145, y, ex, ey, lx, ly], [150, y + 42, 147, y + 68 - tuck, 149, y + 76 - tuck * 2, 141, y + 80 - tuck * 2],
    [175, y, 320 - ex, ey, 320 - lx, ly], [170, y + 42, 173, y + 68 - tuck, 171, y + 76 - tuck * 2, 179, y + 80 - tuck * 2]);
  add('bm-max-hang', [offHang(77), offHang(73, 134, 38, 138, 56, 2), offHang(73, 134, 38, 138, 56, 2), offHang(77)], {
    view: 'front', scenery: board, seconds: 3.8, times: [0, .25, .75, 1], still: 1,
  });
  add('bm-rfd-pull', [offHang(78, 134, 38, 138, 56, 1), offHang(71, 134, 38, 138, 56, 3), offHang(71, 134, 38, 138, 56, 3), offHang(78, 134, 38, 138, 56, 1)], {
    view: 'front', scenery: board, seconds: 2.6, times: [0, .14, .52, 1], still: 1,
  });
  add('bm-density-hang', [offHang(74, 132, 30, 138, 52), offHang(71, 132, 30, 138, 52, 1), offHang(74, 132, 30, 138, 52)], {
    view: 'front', scenery: board, seconds: 4.8, times: [0, .5, 1], still: 1,
  });
  add('bm-repeaters', [offHang(77), offHang(73, 134, 38, 139, 56, 2), offHang(73, 134, 38, 139, 56, 2), offHang(78), offHang(73, 134, 38, 139, 56, 2), offHang(77)], {
    view: 'front', scenery: board, seconds: 4.2, times: [0, .16, .45, .62, .82, 1], still: 1,
  });
  add('bm-min-edge', [offHang(79, 136, 41, 140, 58, 4), offHang(75, 136, 41, 140, 58, 6), offHang(75, 136, 41, 140, 58, 6), offHang(79, 136, 41, 140, 58, 4)], {
    view: 'front', scenery: board, seconds: 4.2, times: [0, .25, .75, 1], still: 1,
  });
  const pocket = (near, far) => figure([145, near, 141, 58, 144, 36], [150, near + 42, 147, near + 67, 149, near + 75, 141, near + 79],
    [175, far, 179, 58, 176, 36], [170, far + 42, 173, far + 67, 171, far + 75, 179, far + 79]);
  add('bm-pocket', [pocket(79, 77), pocket(75, 73), pocket(75, 73), pocket(79, 77)], {
    view: 'front', scenery: board, seconds: 4.4, times: [0, .28, .72, 1], still: 1,
  });

  // Advanced 6a-8c multi-hold Beastmaker finger movements (off-floor, distinct grip widths, heights & asymmetries).
  add('bm-3f-drag', [offHang(78, 146, 36, 143, 58, 1), offHang(74, 146, 36, 143, 58, 2), offHang(74, 146, 36, 143, 58, 2), offHang(78, 146, 36, 143, 58, 1)], {
    view: 'front', scenery: board, seconds: 4.1, times: [0, .26, .74, 1], still: 1,
  });
  add('bm-sloper-hang', [offHang(67, 128, 24, 126, 46, 2), offHang(63, 128, 24, 124, 45, 3), offHang(63, 128, 24, 124, 45, 3), offHang(67, 128, 24, 126, 46, 2)], {
    view: 'front', scenery: board, seconds: 3.9, times: [0, .28, .72, 1], still: 1,
  });
  add('bm-front2-pocket', [offHang(73, 142, 30, 144, 53, 2), offHang(69, 142, 30, 144, 53, 3), offHang(69, 142, 30, 144, 53, 3), offHang(73, 142, 30, 144, 53, 2)], {
    view: 'front', scenery: board, seconds: 3.7, times: [0, .25, .75, 1], still: 1,
  });
  add('bm-shallow-pocket', [offHang(80, 144, 41, 140, 61, 4), offHang(76, 144, 41, 140, 61, 6), offHang(76, 144, 41, 140, 61, 6), offHang(80, 144, 41, 140, 61, 4)], {
    view: 'front', scenery: board, seconds: 4.0, times: [0, .28, .72, 1], still: 1,
  });

  const offsetHang = (ly, ry, exL, eyL, exR, eyR) => figure([142, ly, exL, eyL, 132, 36], [148, ly + 42, 145, ly + 67, 147, ly + 74, 139, ly + 78],
    [172, ry, exR, eyR, 188, 30], [168, ry + 42, 171, ry + 67, 169, ry + 74, 177, ry + 78]);
  const offsetFrames = [
    offsetHang(81, 73, 137, 58, 181, 51),
    offsetHang(76, 68, 128, 57, 190, 50),
    offsetHang(76, 68, 128, 57, 190, 50),
    offsetHang(81, 73, 137, 58, 181, 51),
  ];
  add('bm-offset-hang', offsetFrames, {
    alternate: offsetFrames.map(mirror2D),
    view: 'front', scenery: board, seconds: 4.3, times: [0, .28, .72, 1], still: 1,
  });

  const oneArm = (y, freeX, freeY) => figure([152, y, 155, 55, 160, 36], [154, y + 41, 151, y + 66, 153, y + 74, 145, y + 78],
    [178, y + 4, 190, y + 18, freeX, freeY], [174, y + 42, 177, y + 66, 175, y + 74, 183, y + 78]);
  const oneArmFrames = [oneArm(78, 172, 96), oneArm(73, 170, 92), oneArm(73, 170, 92), oneArm(78, 172, 96)];
  add('bm-one-arm-hang', oneArmFrames, {
    alternate: oneArmFrames.map(mirror2D),
    view: 'front', scenery: board, seconds: 4.5, times: [0, .28, .72, 1], still: 1,
  });
  add('bm-mono-hang', [offHang(78, 144, 36, 145, 57, 2), offHang(74, 144, 36, 145, 57, 3), offHang(74, 144, 36, 145, 57, 3), offHang(78, 144, 36, 145, 57, 2)], {
    view: 'front', scenery: board, seconds: 4.8, times: [0, .28, .72, 1], still: 1,
  });
  add('bm-back2-pocket', [offHang(78, 146, 36, 144, 57, 2), offHang(74, 146, 36, 144, 57, 3), offHang(74, 146, 36, 144, 57, 3), offHang(78, 146, 36, 144, 57, 2)], {
    view: 'front', scenery: board, seconds: 4.2, times: [0, .28, .72, 1], still: 1,
  });
  add('bm-center-edge', [offHang(77, 151, 36, 149, 55, 2), offHang(72, 151, 36, 149, 55, 3), offHang(72, 151, 36, 149, 55, 3), offHang(77, 151, 36, 149, 55, 2)], {
    view: 'front', scenery: board, seconds: 3.8, times: [0, .28, .72, 1], still: 1,
  });
}

{
  const pinching = (left, right) => figure([146, 60, ...left], [152, 101, 148, 134, 146, 169, 139, 170],
    [174, 60, ...right], [168, 101, 172, 134, 174, 169, 181, 170]);
  const left = pinching([137, 85, 134, 110], [181, 86, 179, 108]);
  const right = pinching([139, 86, 141, 108], [183, 85, 186, 110]);
  const low = (l, r) => [...figure([145, 98, 143, 123, ...l], [151, 132, 132, 142, 146, 169, 139, 170],
    [175, 98, 177, 123, ...r], [169, 132, 188, 142, 174, 169, 181, 170]), [160, 149]];
  const setLeft = low([157, 149], [179, 142]), setRight = low([141, 142], [163, 149]);
  const release = low([141, 142], [179, 142]);
  left.push(left[0][2]);
  right.push(right[2][2]);
  add('plate-pinch', [left, left, setLeft, release, setRight, right, right, setRight, release, setLeft, left], {
    view: 'front', seconds: 9, times: [0, .2, .31, .36, .41, .5, .7, .81, .86, .91, 1],
    gear: ({ at }) => at(p => p[4], `<rect x="-6" y="1" width="12" height="16" rx="2" fill="${orange}" stroke="${ink}" stroke-width="1.4"/><path d="M-3 13h6" stroke="${cream}" stroke-width="1.2"/>`),
  });
  add('pinch-lift', [setLeft, release, left, left, release, setRight, right, right], {
    view: 'front', seconds: 5.4, times: [0, .06, .18, .62, .78, .84, .92, 1],
    gear: ({ at }) => at(p => p[4], `<rect x="-6" y="1" width="12" height="16" rx="2" fill="${orange}" stroke="${ink}" stroke-width="1.4"/>`),
  });
  const leftSettle = pinching([137, 86, 134, 111], [181, 87, 179, 109]);
  leftSettle.push(leftSettle[0][2]);
  add('pinch-hold', [left, leftSettle, leftSettle, left], {
    view: 'front', seconds: 6, times: [0, .3, .7, 1], still: 1,
    gear: ({ at }) => at(p => p[4], `<rect x="-6" y="1" width="12" height="16" rx="2" fill="${orange}" stroke="${ink}" stroke-width="1.4"/>`),
  });
}

{
  const prone = (left, right) => figure([147, 82, ...left], [151, 121, 150, 144, 149, 162, 148, 169],
    [173, 82, ...right], [169, 121, 170, 144, 171, 162, 172, 169]);
  add('prone-w-pull', rep(prone([139, 58, 138, 35], [181, 58, 182, 35]),
    prone([123, 98, 111, 77], [197, 98, 209, 77]), prone([126, 73, 112, 52], [194, 73, 208, 52])), {
    view: 'back', still: 2, scenery: overheadMat,
  });
}

add('band-row', rep(
  side([113, 119, 106, 166], [137, 130, 161, 139], [154, 159, 197, 166, 205, 153]),
  side([109, 118, 106, 166], [87, 137, 115, 140], [154, 159, 197, 166, 205, 153]),
  side([110, 118, 106, 166], [106, 144, 137, 139], [154, 159, 197, 166, 205, 153]),
), { scenery: mat, still: 2, gear: ({ line }) => line(p => [p[0][2], [200, 159], [191, 159], p[2][2]], 2.5, orange) });

{
  const rlTop = side([160, 59, 157, 103], [164, 83, 168, 105], [164, 136, 167, 170, 183, 170]);
  const rlSeq = (alt = false) => rep(
    rlTop,
    side([143, 88, 136, 130],
      alt ? [153, 110, 174, 105] : [159, 107, 181, 105],
      alt ? [116, 162, 84, 159, 93, 170] : [173, 136, 167, 170, 183, 170],
      alt ? [159, 107, 181, 105] : [153, 110, 174, 105],
      alt ? [173, 136, 167, 170, 183, 170] : [116, 162, 84, 159, 93, 170]),
    side([149, 65, 145, 109],
      alt ? [150, 89, 165, 101] : [161, 87, 177, 100],
      alt ? [116, 132, 91, 154, 98, 166] : [169, 136, 167, 170, 183, 170],
      alt ? [161, 87, 177, 100] : [150, 89, 165, 101],
      alt ? [169, 136, 167, 170, 183, 170] : [116, 132, 91, 154, 98, 166]),
  );
  add('reverse-lunge', rlSeq(false), { alternate: rlSeq(true), still: 2 });
}

{
  const split = (x, y, knee, rearKnee, rearAnkle, alt = false) => side([x + 3, y - 42, x, y], [x + 15, y - 21, x + 11, y - 1],
    alt ? [...rearKnee, ...rearAnkle, 106, 170] : [...knee, 176, 169, 193, 170], [x + 5, y - 20, x + 3, y - 2],
    alt ? [...knee, 176, 169, 193, 170] : [...rearKnee, ...rearAnkle, 106, 170]);
  const ssqSeq = (alt = false) => rep(
    split(146, 105, [167, 135], [119, 130], [96, 152], alt),
    split(145, 132, [178, 136], [126, 162], [96, 156], alt),
    split(145, 117, [174, 137], [122, 145], [94, 156], alt),
  );
  add('split-squat', ssqSeq(false), { alternate: ssqSeq(true), seconds: 3.8, still: 2 });
}

{
  const slbSeq = (alt = false) => rep(
    side([104, 159, 152, 165], [125, 167, 151, 169],
      alt ? [171, 134, 196, 107, 206, 112] : [176, 136, 201, 169, 219, 170],
      [121, 169, 143, 169],
      alt ? [176, 136, 201, 169, 219, 170] : [171, 134, 196, 107, 206, 112]),
    side([104, 159, 145, 139], [125, 167, 151, 169],
      alt ? [166, 105, 190, 78, 200, 83] : [181, 132, 201, 169, 219, 170],
      [121, 169, 143, 169],
      alt ? [181, 132, 201, 169, 219, 170] : [166, 105, 190, 78, 200, 83]),
  );
  add('single-leg-bridge', slbSeq(false), { alternate: slbSeq(true), scenery: mat, still: 1 });
}

add('calf-raise', rep(
  side([157, 59, 154, 101], [154, 83, 158, 105], [156, 134, 156, 169, 175, 170]),
  side([167, 48, 164, 90], [164, 72, 168, 94], [166, 123, 166, 155, 175, 170]),
), { still: 1 });

{
  const low = figure([194, 138, 195, 168, 221, 170], [148, 164, 121, 166, 87, 169, 80, 170],
    [188, 125, 160, 124, 144, 146], [145, 156, 116, 159, 91, 163, 84, 163]);
  const high = figure([196, 132, 195, 168, 221, 170], [149, 145, 120, 156, 87, 169, 80, 170],
    [193, 120, 162, 114, 143, 134], [145, 137, 117, 148, 91, 161, 84, 162]);
  const spFrames = [low, high, high, low];
  add('side-plank', spFrames, { alternate: spFrames.map(mirror2D), view: 'front', scenery: mat, seconds: 4.4, times: [0, .25, .75, 1], still: 1 });
}

{
  const high = side([190, 116, 142, 130], [191, 144, 192, 170], [115, 143, 88, 156, 90, 170]);
  const low = side([205, 150, 156, 151], [169, 144, 192, 170], [122, 153.5, 88, 156, 90, 170]);
  const middle = side([197, 130, 149, 138], [176, 146, 192, 170], [118.5, 147, 88, 156, 90, 170]);
  add('push-up', rep(high, low, middle), { scenery: mat, seconds: 3 });
  add('tempo-push-up', [high, middle, low, low, high, high], {
    scenery: mat, seconds: 5.5, times: [0, 3 / 11, 6 / 11, 8 / 11, 10 / 11, 1], still: 2,
  });
}

{
  const deadBug = (arm, leg, farArm, farLeg) => side([105, 159, 148, 161], arm, leg, farArm, farLeg);
  const arm = [105, 136, 105, 112], leg = [156, 132, 184, 132, 187, 119];
  const farArm = [97, 136, 94, 112], farLeg = [145, 130, 175, 130, 178, 117];
  const ready = deadBug(arm, leg, farArm, farLeg);
  const left = deadBug([80, 154, 57, 152], leg, farArm, [169, 151, 198, 149, 208, 143]);
  const right = deadBug(arm, [179, 156, 210, 154, 221, 147], [75, 150, 51, 148], farLeg);
  add('dead-bug', [ready, left, ready, right, ready], { scenery: mat, seconds: 5, still: 1 });
}

{
  const bear = shift => figure([154 + shift, 117, 160 + shift / 2, 145, 163, 170], [112 + shift, 113, 123 + shift, 146, 88, 158, 86, 170],
    [183 + shift, 110, 187 + shift / 2, 137, 193, 162], [141 + shift, 106, 153 + shift, 140, 115, 150, 113, 162]);
  add('bear-weight-shift', rep(bear(-7), bear(7)), { scenery: mat, still: 1, seconds: 2.8 });
}

{
  const pike = (shift, left, right) => figure([184 + shift, 117, ...left], [139 + shift, 81, 119 + shift / 2, 121, 96, 162, 109, 170],
    [208 + shift, 111, ...right], [160 + shift, 77, 142 + shift / 2, 115, 122, 155, 136, 163]);
  const left = [187, 144, 190, 170], right = [216, 136, 224, 162];
  const ready = pike(0, left, right);
  add('pike-shoulder-tap', [ready, pike(9, [183, 142, 207, 117], [221, 136, 224, 162]), ready,
    pike(-9, [183, 143, 190, 170], [216, 134, 186, 118]), ready], { scenery: mat, still: 1, seconds: 4.5 });
}

{
  const wall = `<path d="M210 22h56v152h-56z" fill="#eddfc9"/><path d="M210 22v152h56" fill="none" stroke="${rail}" stroke-width="2"/>
    <path d="M241 26l-25 25m41-2-41 41m41-5-41 41m41-5-41 41m41-5-12 12" stroke="#e1c5a2"/>`;
  const tall = side([190, 115, 191, 75], [189, 142, 188, 170], [195, 49, 196, 24, 207, 24],
    [181, 143, 179, 170], [186, 52, 190, 28, 205, 28]);
  const relaxed = side([191, 119, 192, 79], [190, 144, 188, 170], [196, 53, 197, 28, 207, 25],
    [182, 144, 179, 170], [187, 56, 191, 32, 206, 30]);
  const oneDown = side([177, 118, 182, 77], [175, 143, 173, 170], [190, 50, 194, 25, 207, 24],
    [172, 143, 171, 170], [182, 102, 197, 83, 207, 81]);
  const walkDown = side([159, 118, 178, 81], [151, 142, 144, 166], [190, 60, 196, 37, 207, 35],
    [159, 143, 165, 170], [182, 104, 196, 124, 207, 126]);
  const tuck = side([143, 119, 166, 90], [143, 144, 144, 170], [182, 118, 197, 141, 207, 142],
    [144, 144, 157, 165], [174, 120, 193, 144, 206, 147]);
  const kneel = side([129, 117, 169, 129], [129, 144, 130, 170], [166, 166, 191, 166, 201, 170],
    [121, 144, 118, 170], [158, 166, 182, 166, 192, 170]);
  // When inverted the local right side faces screen left, so mirror the face toward the wall.
  add('wall-handstand', [relaxed, tall, tall, oneDown, walkDown, tuck, kneel], {
    face: -1, scenery: wall, still: 1, once: true, seconds: 8, times: [0, .1, .5, .63, .75, .87, 1],
  });
}

{
  const wall = `<rect x="89" y="13" width="142" height="160" rx="5" fill="#eddfc9"/>
    <path d="M90 173h140m-140-11h140m-127-148v147m115-147v147" fill="none" stroke="#d8bea0" stroke-width="1.5"/>`;
  const shift = (x, leftY = 170, rightY = 170) => figure([x - 13, 117, (x + 130) / 2, 143, 143, leftY],
    [x - 8, 75, x - 8, 47, 150, 22, 150, 16], [x + 13, 117, (x + 190) / 2, 143, 177, rightY],
    [x + 8, 75, x + 8, 47, 170, 22, 170, 16]);
  const center = shift(160);
  add('wall-handstand-shift', [center, shift(151, 170, 166), center, shift(169, 166, 170), center], {
    view: 'back', scenery: wall, seconds: 5, still: 1,
  });
}

{
  const inverted = (x, left, right) => figure([x - 12, 115, (x - 12 + left[0]) / 2, (115 + left[1]) / 2, ...left],
    [x - 7, 75, x - 8, 46, x - 7, 20, x - 14, 11], [x + 12, 115, (x + 12 + right[0]) / 2, (115 + right[1]) / 2, ...right],
    [x + 7, 75, x + 9, 46, x + 10, 19, x + 17, 10]);
  const start = inverted(124, [108, 170], [140, 170]);
  const end = inverted(155, [132, 170], [178, 170]);
  const split = figure([144, 116, 138, 143, 132, 170], [154, 76, 175, 101, 194, 128, 204, 136],
    [169, 112, 173, 141, 178, 170], [169, 75, 168, 46, 163, 19, 156, 10]);
  const down = figure([157, 121, 144, 145, 132, 170], [178, 102, 192, 134, 205, 168, 217, 170],
    [180, 120, 179, 145, 178, 170], [185, 100, 180, 68, 168, 42, 160, 34]);
  const landing = figure([174, 95, 169, 117, 150, 133], [182, 132, 206, 138, 205, 168, 217, 170],
    [197, 93, 189, 117, 176, 133], [196, 132, 177, 150, 162, 167, 174, 170]);
  add('handstand-step', [start, inverted(119, [108, 170], [153, 162]), inverted(131, [108, 170], [157, 170]),
    inverted(145, [121, 161], [157, 170]), inverted(144, [132, 170], [157, 170]),
    inverted(143, [132, 170], [168, 161]), end, split, down, landing], {
    view: 'front', once: true, seconds: 6, times: [0, .12, .22, .33, .43, .54, .64, .76, .89, 1], still: 3,
  });
}

add('childs-pose', rep(
  side([153, 135, 108, 143], [175, 154, 202, 168], [133, 169, 99, 165, 86, 170]),
  side([155, 131, 109, 142], [178, 153, 202, 168], [133, 169, 99, 165, 86, 170]),
), { scenery: mat, seconds: 5 });

{
  const shiftPts = (pts, dx) => pts.map((n, i) => i % 2 ? n : n + dx);
  const stretch = (shift, otherSide = false) => {
    const front = [197 + shift / 2, 131, 195, 169, 213, 170];
    const back = [135, 165, 100, 168, 88, 173];
    const body = [159 + shift, 86, 159 + shift, 128];
    const arms = [[177 + shift, 108, 189 + shift / 2, 127], [165 + shift, 110, 183 + shift / 2, 127]];
    return side(body, arms[0], otherSide ? back : front, shiftPts(arms[1], -7), shiftPts(otherSide ? front : back, -7));
  };
  // Cut between sides rather than interpolating legs through each other.
  add('hip-flexor-stretch', rep(stretch(-5), stretch(8)), {
    scenery: mat, seconds: 5, still: 1, alternate: rep(stretch(-5, true), stretch(8, true)),
  });
}

{
  const fingers = [
    [[-10, 0], [-18, -8], [-20, -18]], [[-6, -8], [-10, -20], [-10, -34]],
    [[-1, -9], [-2, -23], [-2, -39]], [[4, -8], [6, -21], [6, -35]], [[9, -6], [13, -17], [14, -28]],
  ];
  const open = { x: 0, y: 0, tilt: 0, closed: false };
  const fist = { ...open, closed: true };
  const circle = [[0, -5], [5, 0], [0, 5], [-5, 0], [0, -5]].map(([x, y]) => ({ ...open, x, y, tilt: x * 3 }));
  add('forearm-release', [open, fist, open, { ...open, x: -4, tilt: -17 }, { ...open, x: 4, tilt: 17 },
    { ...open, x: -4, tilt: -17 }, ...circle, open], {
    seconds: 4.6, fingers, render(frames, options) {
      const { at, line, turn } = track(frames, options);
      const wrist = (x, direction, p) => [x + p.x * direction, 114 + p.y];
      const hand = (x, direction) => line(p => [[x - 10 * direction, 171], wrist(x, direction, p)], 19, pine)
        + at(p => wrist(x, direction, p), turn(p => p.tilt * direction,
          `<ellipse cy="-6" rx="12" ry="18" fill="${ink}"/>${fingers.map((finger, i) => line(p => {
            const [a, b, c] = finger.map(([u, v]) => [u * direction, v - 13]);
            const scaleSeg = (pt, prev, k) => [prev[0] + (pt[0] - prev[0]) * k, prev[1] + (pt[1] - prev[1]) * k];
            return p.closed ? [a, scaleSeg(b, a, 0.55), [a[0] + (i - 2) * 0.5 * direction, a[1] + 5]] : [a, b, c];
          }, 5.5, ink)).join('')}<circle r="3.2" fill="${orange}"/>`));
      return hand(134, 1) + hand(186, -1);
    },
  });
}

{
  const circle = (x, y) => figure([143, 62, 120 + x / 2, 63 + y / 2, 95 + x, 64 + y], [151, 104, 147, 136, 145, 169, 136, 170],
    [177, 62, 200 - x / 2, 63 + y / 2, 225 - x, 64 + y], [169, 104, 173, 136, 175, 169, 184, 170]);
  const top = circle(0, -15), inner = circle(5, 0), bottom = circle(0, 15), outer = circle(-5, 0);
  add('arm-circles', [top, inner, bottom, outer, top, outer, bottom, inner, top], { view: 'front', seconds: 4, still: 1 });
}

{
  const proneT = lift => figure([147, 76, 121 + lift / 4, 79 - lift / 2, 95 + lift / 2, 81 - lift], [151, 113, 149, 137, 147, 161, 146, 169],
    [173, 76, 199 - lift / 4, 79 - lift / 2, 225 - lift / 2, 81 - lift], [169, 113, 171, 137, 173, 161, 174, 169]);
  add('prone-t-raise', rep(proneT(0), proneT(12)), { view: 'back', seconds: 3, still: 1, scenery: overheadMat });
}

{
  const arm = [176, 140, 176, 170], leg = [123, 168, 89, 168, 80, 170];
  const farArm = [166, 137, 166, 167], farLeg = [111, 165, 78, 165, 69, 167];
  const dog = (a = arm, l = leg, fa = farArm, fl = farLeg) => side([174, 114, 124, 121], a, l, fa, fl);
  const ready = dog();
  add('bird-dog', [ready, dog([198, 113, 224, 112], leg, farArm, [87, 124, 54, 124, 45, 128]), ready,
    dog(arm, [91, 124, 58, 125, 49, 129], [187, 109, 213, 108]), ready], { scenery: mat, seconds: 5, still: 1 });
}

{
  const book = (s, arm, alt = false) => figure([...s, ...arm],
    alt ? [156, 164, 184, 154, 200, 169, 214, 170] : [156, 156, 184, 146, 200, 168, 214, 170],
    [116, 156, 138, 146, 158, 136],
    alt ? [156, 156, 184, 146, 200, 168, 214, 170] : [156, 164, 184, 154, 200, 169, 214, 170]);
  const obSeq = (alt = false) => [
    book([118, 142], [140, 140, 160, 136], alt),
    book([112, 144], [112, 120, 112, 96], alt),
    book([102, 154], [80, 158, 56, 162], alt),
    book([112, 144], [112, 120, 112, 96], alt),
    book([118, 142], [140, 140, 160, 136], alt),
  ];
  add('open-book', obSeq(false), { alternate: obSeq(true), scenery: mat, face: -1, seconds: 5, still: 2 });
}

{
  const arms = [[165, 84, 167, 105], [156, 84, 158, 105]];
  const legs = [[164, 137, 164, 169, 181, 170], [154, 137, 154, 169, 171, 170]];
  const stand = side([163, 58, 160, 103], arms[0], legs[0], arms[1], legs[1]);
  const knee = side([163, 57, 160, 101], [174, 84, 194, 84], [192, 82, 188, 115, 200, 119], [169, 81, 188, 82], legs[1]);
  const other = side([163, 57, 160, 101], [172, 84, 190, 83], legs[0], [167, 82, 186, 82], [188, 82, 183, 115, 195, 119]);
  add('standing-knee-hug', [stand, knee, stand, other, stand], { seconds: 5, still: 1 });
}

{
  const stance = (x, y, left, right) => figure([x - 15, y, x - 15, y + 24, x - 3, y + 36], [x - 9, y + 42, ...left],
    [x + 15, y, x + 15, y + 24, x + 3, y + 36], [x + 9, y + 42, ...right]);
  const stand = stance(160, 58, [148, 136, 146, 169, 137, 170], [172, 136, 174, 169, 183, 170]);
  const left = stance(118, 72, [93, 136, 98, 169, 88, 170], [151, 142, 175, 169, 186, 170]);
  const right = stance(202, 72, [169, 142, 145, 169, 134, 170], [227, 136, 222, 169, 232, 170]);
  const stepLeft = stance(141, 63, [116, 136, 100, 169, 90, 170], [160, 137, 174, 169, 183, 170]);
  const stepRight = stance(179, 63, [160, 137, 146, 169, 137, 170], [204, 136, 220, 169, 230, 170]);
  add('lateral-lunge', [stand, stepLeft, left, stepLeft, stand], {
    alternate: [stand, stepRight, right, stepRight, stand],
    view: 'front', seconds: 3.0, still: 2,
  });
}

{
  const sldSeq = (alt = false) => rep(
    side([164, 60, 159, 103], [166, 85, 168, 106],
      alt ? [150, 137, 144, 168, 157, 170] : [164, 136, 166, 169, 182, 170],
      [158, 85, 160, 106],
      alt ? [164, 136, 166, 169, 182, 170] : [150, 137, 144, 168, 157, 170]),
    side([185, 101, 140, 104], [187, 127, 186, 151],
      alt ? [101, 108, 69, 113, 65, 128] : [161, 135, 166, 169, 182, 170],
      [178, 127, 177, 151],
      alt ? [161, 135, 166, 169, 182, 170] : [101, 108, 69, 113, 65, 128]),
    side([173, 71, 146, 106], [177, 98, 180, 122],
      alt ? [118, 128, 95, 151, 93, 164] : [162, 137, 166, 169, 182, 170],
      [169, 98, 172, 122],
      alt ? [162, 137, 166, 169, 182, 170] : [118, 128, 95, 151, 93, 164]),
  );
  add('single-leg-deadlift', sldSeq(false), { alternate: sldSeq(true), seconds: 4, still: 2 });
}

add('bent-knee-calf-raise', rep(
  side([155, 70, 146, 111], [174, 87, 192, 98], [174, 139, 157, 169, 176, 170]),
  side([161, 60, 152, 101], [180, 77, 198, 88], [180, 129, 166, 155, 176, 170]),
), { seconds: 3, still: 1 });

{
  const lift = leg => figure([115, 137, 138, 132, 158, 145], [158, 147, ...leg],
    [117, 151, 101, 166, 80, 167], [158, 158, 184, 165, 162, 169, 153, 170]);
  const shaFrames = rep(lift([193, 151, 223, 155, 234, 161]), lift([190, 133, 221, 118, 233, 122]));
  add('side-lying-hip-abduction', shaFrames,
    { alternate: shaFrames.map(mirror2D), view: 'front', scenery: mat, seconds: 3.4, still: 1 });
}

{
  const stretch = (ankle, toe, alt = false) => side([109, 160, 153, 163], [133, 149, 172, 130],
    alt ? [183, 133, 204, 169, 220, 170] : [176, 121, ...ankle, ...toe],
    [131, 146, 166, 127],
    alt ? [176, 121, ...ankle, ...toe] : [183, 133, 204, 169, 220, 170]);
  const shsSeq = (alt = false) => {
    const bend = stretch([200, 142], [213, 140], alt);
    const extend = stretch([198, 94], [208, 86], alt);
    return [bend, extend, extend, bend];
  };
  add('supine-hamstring-stretch', shsSeq(false), {
    alternate: shsSeq(true), scenery: mat, seconds: 6, times: [0, .25, .8, 1], still: 1,
  });
}

add('good-morning', rep(
  side([159, 60, 155, 104], [174, 82, 156, 69], [162, 137, 162, 169, 179, 170]),
  side([171, 91, 129, 108], [190, 106, 176, 90], [156, 137, 162, 169, 179, 170]),
  side([165, 70, 139, 105], [181, 90, 166, 74], [159, 137, 162, 169, 179, 170]),
), { seconds: 3.4, still: 2 });

add('pike-push-up', rep(
  side([180, 116, 141, 84], [192, 144, 206, 170], [120, 124, 99, 163, 111, 170]),
  side([204, 146, 147, 92], [180, 152, 206, 170], [123, 128, 99, 163, 111, 170]),
  side([193, 132, 144, 88], [178, 148, 206, 170], [121.5, 125.5, 99, 163, 111, 170]),
), { scenery: mat, seconds: 3, still: 2 });

{
  const rest = side([105, 159, 149, 162], [130, 167, 154, 170], [173, 135, 197, 169, 214, 170]);
  const hollow = side([112, 145, 149, 163], [138, 151, 162, 153], [154, 124, 184, 128, 192, 135]);
  add('tuck-hollow-hold', [rest, hollow, hollow, rest], { scenery: mat, seconds: 5, times: [0, .2, .8, 1], still: 1 });
}

{
  const heels = [[180, 132, 201, 169, 217, 169], [186, 137, 218, 169, 232, 167],
    [192, 144, 234, 169, 248, 164], [199, 149, 249, 169, 263, 162]];
  const walk = (a, b, y, liftA = 0, liftB = 0) => {
    const foot = (i, dx, lift) => heels[i].map((n, j) => j % 2 ? n - (j > 1 ? lift : 0) : n + dx);
    return side([104, 157, 149, y], [126, 166, 151, 169], foot(a, 0, liftA), [119, 164, 143, 166], foot(b, -7, liftB));
  };
  const rest = walk(0, 0, 165), bridge = walk(0, 0, 141);
  const steps = [walk(1, 0, 142, 5), walk(1, 1, 143, 0, 5), walk(2, 1, 144, 5), walk(2, 2, 145, 0, 5),
    walk(3, 2, 146, 5), walk(3, 3, 147, 0, 5)];
  add('hamstring-walkout', [rest, bridge, ...steps, walk(3, 3, 147), ...steps.toReversed(), bridge, rest],
    { scenery: mat, seconds: 7, still: 8 });
}

{
  const plank = (sy, hy, ky) => side([192, sy, 145, hy], [193, 169, 220, 169], [112, ky, 83, 156, 84, 170]);
  const ready = plank(139, 147, 154), braced = plank(135, 141, 150);
  add('forearm-plank', [ready, braced, braced, ready], { scenery: mat, seconds: 5, times: [0, .15, .85, 1], still: 1 });
  const soft = side([191, 137, 145, 148], [192, 169, 217, 169], [113, 153, 83, 156, 84, 170]);
  const tense = side([191, 133, 150, 140], [192, 169, 217, 169], [116, 149, 83, 156, 84, 170]);
  add('hardstyle-plank', [soft, tense, tense, soft], { scenery: mat, seconds: 5, times: [0, .13, .87, 1], still: 1 });
}

add('kneeling-lat-stretch', rep(
  side([179, 115, 129, 120], [201, 143, 225, 169], [128, 167, 97, 168, 86, 170]),
  side([171, 140, 130, 120], [199, 152, 225, 169], [128, 167, 97, 168, 86, 170]),
), { scenery: mat, seconds: 5, still: 1 });

{
  const arms = [[193, 142, 193, 169], [182, 141, 182, 167]];
  const back = [[116, 144, 91, 155, 92, 170], [106, 144, 81, 153, 82, 168]];
  const plank = (near, farLeg) => side([191, 114, 146, 129], arms[0], near, arms[1], farLeg);
  const ready = plank(...back);
  add('slow-mountain-climber', [ready, plank([169, 144, 134, 151, 136, 163], back[1]), ready,
    plank(back[0], [160, 142, 125, 149, 127, 161]), ready], { scenery: mat, seconds: 3.6, still: 1 });
}

{
  const middle = figure([144, 76, 137, 100, 150, 112], [151, 119, 139, 138, 132, 169, 121, 170],
    [176, 76, 183, 100, 170, 112], [169, 119, 181, 138, 188, 169, 199, 170]);
  const step = figure([130, 77, 117, 100, 100, 111], [137, 119, 118, 136, 110, 162, 99, 163],
    [161, 79, 175, 101, 154, 111], [154, 121, 177, 143, 188, 169, 199, 170]);
  const left = figure([107, 79, 90, 100, 74, 110], [113, 120, 111, 142, 108, 169, 97, 170],
    [137, 83, 145, 104, 120, 104], [134, 123, 149, 147, 119, 157, 108, 162]);
  const mirror = p => [p[2], p[3], p[0], p[1]].map(limb => limb.map(([x, y]) => [320 - x, y]));
  add('skater-step', [middle, step, left, step, middle, mirror(step), mirror(left), mirror(step), middle],
    { view: 'front', seconds: 4, still: 2 });
}

{
  const bounce = (sy, hy, kx, ky, ax, ay, toeY) => side([154, sy, 152, hy], [166, sy + 21, 187, sy + 13],
    [kx, ky, ax, ay, 174, toeY]);
  const land = bounce(65, 107, 165, 138, 154, 166, 170);
  const rise = bounce(56, 98, 156, 130, 157, 158, 170);
  const air = bounce(43, 85, 154, 117, 156, 149, 160);
  add('pogo-hop', [land, rise, air, rise, land], { seconds: .65, times: [0, .2, .48, .76, 1], still: 2 });
}

{
  const arms = [
    [[143, 86, 146, 109], [177, 86, 174, 109]],
    [[121, 57, 96, 57], [199, 57, 224, 57]],
    [[140, 38, 153, 16], [180, 38, 167, 16]],
  ];
  const jack = (left, right, lift, phase, leftLift = 0, rightLift = 0) => {
    const leg = (hip, foot, extra) => [hip, 104 - lift, (hip + foot) / 2, 137 - lift - extra,
      foot, 169 - lift - extra, foot + (hip < 160 ? -9 : 9), 170 - lift - extra];
    return figure([145, 61 - lift, ...arms[phase][0].map((n, i) => i % 2 ? n - lift : n)], leg(152, left, leftLift),
      [175, 61 - lift, ...arms[phase][1].map((n, i) => i % 2 ? n - lift : n)], leg(168, right, rightLift));
  };
  const stand = jack(150, 170, 0, 0);
  add('step-jack', [stand, jack(134, 168, 0, 1, 6), jack(113, 168, 0, 2), jack(134, 168, 0, 1, 6), stand,
    jack(152, 186, 0, 1, 0, 6), jack(152, 207, 0, 2), jack(152, 186, 0, 1, 0, 6), stand],
  { view: 'front', seconds: 3.8, still: 2 });
  const airborne = jack(132, 188, 9, 1);
  add('jumping-jack', [stand, airborne, jack(112, 208, 0, 2), airborne, stand], { view: 'front', seconds: 1.5, still: 2 });
}

{
  const stand = side([155, 58, 151, 102], [160, 82, 163, 106], [156, 136, 156, 169, 174, 170]);
  const hinge = side([174, 92, 139, 115], [179, 115, 193, 139], [161, 138, 156, 169, 174, 170]);
  const handLeft = [191, 141, 191, 169];
  const footLeft = [168, 139, 147, 168, 165, 170], footBack = [124, 144, 92, 155, 91, 170];
  const crouch = side([184, 121, 143, 135], [193, 147, 200, 169], [172, 138, 156, 169, 174, 170], handLeft, footLeft);
  const stepRight = side([191, 118, 149, 127], [196, 145, 200, 169], [132, 151, 108, 153, 102, 163], handLeft, footLeft);
  const split = side([196, 116, 155, 123], [198, 143, 200, 169], footBack, handLeft, footLeft);
  const stepLeft = side([197, 115, 152, 127], [198, 142, 200, 169], footBack, handLeft, [126, 151, 102, 151, 96, 162]);
  const plank = side([197, 115, 148, 130], [198, 142, 200, 169], footBack, handLeft, [109, 145, 83, 154, 82, 169]);
  add('step-back-burpee', [stand, hinge, crouch, stepRight, split, stepLeft, plank, stepLeft, split, stepRight, crouch, hinge, stand],
    { scenery: mat, seconds: 4.8, still: 6 });
}

{
  const punch = (x, left, right) => figure([x - 14, 63, ...left], [148, 105, 143, 137, 132, 169, 147, 170],
    [x + 14, 63, ...right], [169, 105, 180, 135, 183, 166, 197, 170]);
  const leftGuard = x => [x - 8, 87, x + 10, 65], rightGuard = x => [x + 21, 86, x + 29, 63];
  const guard = punch(156, leftGuard(156), rightGuard(156));
  add('shadow-boxing', [guard, punch(166, [179, 69, 205, 62], rightGuard(166)), guard,
    punch(162, leftGuard(162), [202, 70, 227, 62]), guard], { seconds: 2.4, still: 3 });
}

{
  const crunch = (left, right, leftLeg, rightLeg) => figure(left, [150, 105, ...leftLeg], right, [170, 105, ...rightLeg]);
  const leftArm = [145, 62, 125, 75, 146, 49], rightArm = [175, 62, 195, 75, 174, 49];
  const leftFoot = [147, 137, 145, 169, 136, 170], rightFoot = [173, 137, 175, 169, 184, 170];
  const stand = crunch(leftArm, rightArm, leftFoot, rightFoot);
  const left = crunch([152, 64, 133, 76, 150, 51], [181, 74, 161, 97, 157, 69], [153, 84, 162, 115, 171, 119], rightFoot);
  const right = crunch([139, 74, 159, 97, 163, 69], [168, 64, 187, 76, 170, 51], leftFoot, [167, 84, 158, 115, 149, 119]);
  add('standing-cross-crunch', [stand, left, stand, right, stand], { view: 'front', seconds: 3.2, still: 1 });
}

// ============================================================================
// 25 New Grippy Climbing, Running Support & Freeletics S&C 2D SVG Demos
// ============================================================================
{
  const pull = (y, ex, ey) => figure([145, y, ex, ey, 131, 30], [151, y + 40, 148, y + 66, 148, y + 86, 140, y + 88],
    [175, y, 320 - ex, ey, 189, 30], [169, y + 40, 172, y + 66, 172, y + 86, 180, y + 88]);
  const lo = pull(74, 138, 52), mid90 = pull(52, 126, 54), mid120 = pull(63, 132, 53), hi = pull(34, 135, 58), chestHi = pull(31, 134, 59);
  add('recruitment-pull', [lo, lo, chestHi, chestHi, lo], { view: 'front', scenery: pullBar, seconds: 6.5, times: [0, .25, .4, .55, 1], still: 2 });
  add('lock-off-pull-up', [lo, hi, mid90, mid90, lo], { view: 'front', scenery: pullBar, seconds: 5.6, times: [0, .22, .38, .68, 1], still: 2 });
  add('frenchies', [lo, hi, hi, mid90, mid90, mid120, mid120, lo], { view: 'front', scenery: pullBar, seconds: 7.0, times: [0, .15, .33, .43, .61, .71, .89, 1], still: 3 });
  add('explosive-pull-up', [lo, chestHi, lo], { view: 'front', scenery: pullBar, seconds: 3.0, times: [0, .32, 1], still: 1 });

  const kneeHang = side([160, 74, 160, 114], [160, 52, 160, 30], [160, 142, 160, 164, 168, 168]);
  const kneeUp = side([148, 71, 166, 102], [154, 50, 160, 30], [186, 72, 184, 96, 192, 98]);
  add('hanging-knee-to-bar', rep(kneeHang, kneeUp), { scenery: pullBar, seconds: 3.4, still: 1 });

  const archerLo = figure([145, 72, 130, 51, 118, 30], [151, 112, 148, 138, 148, 158, 140, 160],
    [175, 72, 190, 51, 202, 30], [169, 112, 172, 138, 172, 158, 180, 160]);
  const archerL = figure([127, 42, 114, 53, 118, 30], [133, 82, 130, 108, 130, 128, 122, 130],
    [157, 42, 180, 36, 202, 30], [151, 82, 154, 108, 154, 128, 162, 130]);
  const archerR = archerL.map((limb, i, arr) => arr[[2, 3, 0, 1][i]].map(([x, y]) => [320 - x, y]));
  add('archer-pull-up', [archerLo, archerL, archerLo], {
    alternate: [archerLo, archerR, archerLo], view: 'front', scenery: pullBar, seconds: 3.6, still: 1,
  });

  const dipBars = `<path d="M122 174V85M198 174V85M112 174h20m56 0h20" fill="none" stroke="${rail}" stroke-width="4" stroke-linecap="round"/><path d="M120 86l20-12M200 86l-20-12" stroke="#6b5847" stroke-width="5" stroke-linecap="round"/>`;
  const dipTop = figure([145, 36, 138, 57, 132, 79], [150, 76, 150, 108, 154, 134, 146, 138],
    [175, 36, 182, 57, 188, 79], [170, 76, 170, 108, 166, 134, 174, 138]);
  const dipBot = figure([145, 66, 130, 56, 132, 79], [150, 106, 150, 136, 154, 158, 146, 162],
    [175, 66, 190, 56, 188, 79], [170, 106, 170, 136, 166, 158, 174, 162]);
  add('bar-dip', rep(dipTop, dipBot), { view: 'front', scenery: dipBars, seconds: 3.2, still: 1 });
}

{
  const stepBox = `<rect x="92" y="146" width="38" height="28" rx="3" fill="${wood}" stroke="${rail}" stroke-width="2"/><path d="M95 150h32" stroke="${cream}" stroke-width="1.4"/>`;
  const bss = (body, arm, frontLeg, farArm, rearLeg, alt = false) => {
    const sh = (pts, dx) => pts.map((n, i) => i % 2 ? n : n + dx);
    return side(
      body,
      alt ? farArm : arm,
      alt ? rearLeg : frontLeg,
      sh(alt ? arm : farArm, -7),
      sh(alt ? frontLeg : rearLeg, -7),
    );
  };
  const bssSeq = (alt = false) => rep(
    bss([162, 63, 159, 105], [164, 86, 166, 107], [188, 136, 185, 170, 202, 170], [163, 86, 165, 107], [142, 134, 114, 144, 101, 146], alt),
    bss([164, 88, 158, 131], [168, 110, 168, 132], [190, 140, 185, 170, 202, 170], [167, 110, 167, 132], [142, 152, 114, 144, 101, 146], alt),
  );
  add('bulgarian-split-squat', bssSeq(false), {
    alternate: bssSeq(true), scenery: stepBox, seconds: 3.8, still: 1,
  });

  const copenBox = `<rect x="76" y="144" width="36" height="30" rx="3" fill="${wood}" stroke="${rail}" stroke-width="2"/>`;
  const copenLo = figure([194, 146, 194, 169, 214, 170], [154, 156, 126, 150, 94, 144, 88, 140],
    [194, 136, 176, 132, 166, 142], [154, 164, 132, 162, 110, 161, 104, 157]);
  const copenHi = figure([194, 142, 194, 169, 214, 170], [154, 145, 126, 144, 94, 144, 88, 140],
    [194, 132, 176, 122, 166, 134], [154, 155, 132, 156, 110, 158, 104, 154]);
  add('copenhagen-plank', [copenLo, copenHi, copenHi, copenLo], {
    alternate: [copenLo, copenHi, copenHi, copenLo].map(p => p.map((l, i, a) => a[[2, 3, 0, 1][i]].map(([x, y]) => [320 - x, y]))),
    view: 'front', scenery: mat + copenBox, seconds: 4.4, times: [0, .25, .75, 1], still: 1,
  });

  const nord0 = side([154, 87, 154, 130], [160, 108, 162, 126], [154, 164, 118, 169, 106, 170]);
  const nordMid = side([186, 98, 168, 135], [192, 118, 196, 134], [154, 164, 118, 169, 106, 170]);
  const nordLo = side([214, 122, 182, 148], [218, 146, 224, 169], [154, 164, 118, 169, 106, 170]);
  add('nordic-hamstring', rep(nord0, nordLo, nordMid), { scenery: mat, seconds: 4.2, still: 2 });

  const skL = figure([102, 82, 86, 104, 74, 112], [110, 122, 108, 144, 106, 170, 96, 170],
    [132, 84, 146, 104, 130, 108], [128, 124, 142, 144, 156, 156, 165, 160]);
  const skAir = figure([146, 70, 132, 88, 120, 96], [152, 110, 142, 132, 140, 154, 130, 156],
    [174, 70, 188, 88, 200, 96], [168, 110, 178, 132, 180, 154, 190, 156]);
  const skR = skL.map((l, i, a) => a[[2, 3, 0, 1][i]].map(([x, y]) => [320 - x, y]));
  add('skater-bound', [skL, skL, skAir, skR, skR, skAir, skL], { view: 'front', seconds: 2.8, times: [0, .22, .36, .5, .72, .86, 1], still: 3 });

  const slpPose = (y, footY, toeY, ky, alt = false) => {
    const sh = (pts, dx) => pts.map((n, i) => i % 2 ? n : n + dx);
    const armA = [168, y + 21, 186, y + 13], armB = [165, y + 21, 181, y + 13];
    const legA = [ky, y + 73, 156, footY, toeY === 170 ? 170 : 168, toeY];
    const legB = [146, y + 72, 131, y + 86, 119, y + 89];
    return side([156, y, 154, y + 42], alt ? armB : armA, alt ? legB : legA, sh(alt ? armA : armB, -7), sh(alt ? legA : legB, -7));
  };
  const slpSeq = (alt = false) => {
    const s0 = slpPose(65, 168, 170, 164, alt);
    const sAir = slpPose(46, 148, 156, 162, alt);
    return [s0, sAir, s0];
  };
  add('single-leg-pogo', slpSeq(false), { alternate: slpSeq(true), seconds: 0.65, still: 1 });

  const hks1 = side([162, 60, 156, 102], [144, 80, 162, 88], [182, 102, 184, 132, 194, 136], [172, 80, 188, 66], [158, 135, 156, 168, 172, 170]);
  const hks2 = side([162, 60, 156, 102], [174, 80, 190, 66], [158, 135, 156, 168, 172, 170], [142, 80, 160, 88], [182, 102, 184, 132, 194, 136]);
  add('high-knee-sprint', [hks1, hks2, hks1], { seconds: 0.75, still: 0 });
}

{
  const stand = side([158, 59, 154, 103], [162, 82, 164, 106], [158, 136, 158, 169, 173, 170]);
  const crouch = side([182, 122, 144, 135], [190, 146, 196, 169], [168, 138, 158, 169, 173, 170]);
  const plank = side([194, 116, 148, 130], [195, 142, 196, 169], [116, 145, 88, 155, 89, 170]);
  const chest = side([194, 154, 148, 156], [176, 146, 196, 169], [116, 158, 88, 157, 89, 170]);
  const jump = side([160, 42, 156, 86], [168, 22, 170, 2], [160, 120, 158, 150, 170, 158]);
  add('burpee', [stand, crouch, plank, chest, plank, crouch, jump, stand], { scenery: mat, seconds: 3.4, still: 3 });
  add('sprawl-jump', [stand, crouch, plank, crouch, jump, stand], { scenery: mat, seconds: 2.6, still: 2 });

  const mc1 = side([192, 115, 146, 130], [194, 142, 194, 169], [168, 144, 134, 152, 136, 164], [184, 141, 184, 167], [108, 144, 82, 153, 83, 168]);
  const mc2 = side([192, 115, 146, 130], [194, 142, 194, 169], [114, 145, 88, 155, 89, 170], [184, 141, 184, 167], [162, 142, 128, 150, 130, 162]);
  add('mountain-climber-sprint', [mc1, mc2, mc1, mc2, mc1], { scenery: mat, seconds: 1.2, still: 0 });

  const jl1 = side([158, 88, 156, 128], [168, 108, 178, 98], [182, 136, 178, 169, 194, 170], [153, 108, 142, 98], [126, 154, 104, 158, 112, 170]);
  const jlAir = side([158, 46, 156, 88], [168, 62, 176, 45], [164, 118, 158, 148, 170, 156], [157, 62, 151, 45], [146, 118, 140, 148, 150, 156]);
  const jl2 = side([158, 88, 156, 128], [153, 108, 142, 98], [126, 154, 104, 158, 112, 170], [168, 108, 178, 98], [182, 136, 178, 169, 194, 170]);
  add('jump-lunge', [jl1, jlAir, jl2, jlAir, jl1], { seconds: 2.0, still: 1 });

  const sqLo = side([172, 98, 134, 127], [190, 100, 210, 94], [171, 135, 159, 170, 178, 170]);
  add('jump-squat', [sqLo, jump, sqLo], { seconds: 1.8, still: 1 });

  const apC = figure([145, 136, 124, 152, 114, 169], [152, 142, 150, 157, 148, 169, 140, 170],
    [175, 136, 196, 152, 206, 169], [168, 142, 170, 157, 172, 169, 180, 170]);
  const apL = figure([126, 147, 105, 153, 114, 169], [134, 149, 132, 159, 130, 169, 122, 170],
    [156, 147, 182, 159, 206, 169], [150, 149, 153, 159, 156, 169, 164, 170]);
  const apR = apL.map((l, i, a) => a[[2, 3, 0, 1][i]].map(([x, y]) => [320 - x, y]));
  add('archer-push-up', [apC, apL, apC], { alternate: [apC, apR, apC], view: 'front', scenery: mat, seconds: 3.4, still: 1 });

  const pppuHi = side([204, 120, 156, 132], [182, 144, 160, 169], [122, 145, 88, 158, 89, 170]);
  const pppuLo = side([214, 150, 166, 151], [168, 146, 160, 169], [127, 154.5, 88, 158, 89, 170]);
  add('pseudo-planche-push-up', rep(pppuHi, pppuLo), { scenery: mat, seconds: 3.2, still: 1 });

  const wall = `<path d="M210 22h56v152h-56z" fill="#eddfc9"/><path d="M210 22v152h56" fill="none" stroke="${rail}" stroke-width="2"/>`;
  const hspuHi = side([190, 115, 191, 74], [189, 142, 188, 170], [192, 44, 196, 21, 207, 21], [181, 143, 179, 170], [186, 49, 192, 33, 207, 33]);
  const hspuLo = side([190, 142, 191, 102], [174, 152, 188, 170], [192, 72, 196, 49, 207, 49], [168, 153, 179, 170], [186, 77, 192, 61, 207, 61]);
  add('wall-hspu', rep(hspuHi, hspuLo), { face: -1, scenery: wall, seconds: 3.6, still: 1 });

  const pis = (body, arm, standLeg, farArm, extLeg, alt = false) => {
    const sh = (pts, dx) => pts.map((n, i) => i % 2 ? n : n + dx);
    return side(
      body,
      alt ? farArm : arm,
      alt ? extLeg : standLeg,
      sh(alt ? arm : farArm, -7),
      sh(alt ? standLeg : extLeg, -7),
    );
  };
  const pisSeq = (alt = false) => rep(
    pis([158, 60, 156, 103], [180, 70, 204, 68], [160, 136, 158, 169, 174, 170], [179, 70, 203, 68], [184, 115, 210, 132, 220, 128], alt),
    pis([168, 104, 136, 138], [190, 106, 214, 104], [170, 142, 158, 169, 174, 170], [189, 106, 213, 104], [174, 142, 206, 148, 216, 142], alt),
  );
  add('pistol-squat', pisSeq(false), { alternate: pisSeq(true), seconds: 4.0, still: 1 });

  const vLo = side([110, 158, 154, 162], [86, 152, 66, 148], [186, 156, 218, 154, 228, 148]);
  const vHi = side([132, 122, 154, 162], [154, 114, 174, 106], [168, 134, 182, 108, 188, 100]);
  add('v-up', rep(vLo, vHi), { scenery: mat, seconds: 2.8, still: 1 });

  const lsLo = side([148, 125, 148, 164], [137, 147, 152, 169], [182, 164, 214, 164, 222, 154]);
  const lsHi = side([149, 118, 149, 157], [148, 144, 152, 169], [183, 157, 215, 157, 223, 147]);
  add('l-sit-hold', [lsLo, lsHi, lsHi, lsLo], { scenery: mat, seconds: 4.8, times: [0, .2, .8, 1], still: 1 });

  // 20 new exercises from workout screenshots
  const scorp0 = figure([148, 82, 126, 82, 104, 82], [150, 120, 149, 145, 149, 169, 142, 170],
    [172, 82, 194, 82, 216, 82], [170, 120, 171, 145, 171, 169, 178, 170]);
  const scorpL = figure([148, 82, 126, 82, 104, 82], [162, 118, 192, 108, 210, 86, 219, 88],
    [172, 82, 194, 82, 216, 82], [168, 126, 171, 149, 171, 170, 178, 170]);
  add('scorpions', [scorp0, scorpL, scorp0, mirror2D(scorpL), scorp0], {
    view: 'back', scenery: overheadMat, seconds: 4.4, still: 1,
  });

  const iwStand = side([94, 62, 90, 104], [92, 85, 94, 107], [90, 137, 90, 170, 105, 170]);
  const iwPike = side([120, 118, 92, 96], [122, 144, 122, 169], [90, 134, 90, 170, 105, 170]);
  const iwWalk = side([156, 118, 116, 108], [160, 144, 162, 169], [104, 138, 94, 166, 105, 170]);
  const iwPlank = side([200, 116, 152, 130], [201, 143, 202, 169], [126, 144, 103, 157, 105, 170]);
  const iwPush = side([202, 146, 154, 148], [184, 144, 202, 169], [128, 153, 103, 157, 105, 170]);
  add('inchworm-push-up', [iwStand, iwPike, iwWalk, iwPlank, iwPush, iwPlank, iwWalk, iwPike, iwStand], {
    scenery: mat, seconds: 5.8, still: 4,
  });

  const asuLay = side([110, 158, 152, 162], [86, 156, 62, 154], [185, 165, 218, 168, 226, 156]);
  const asuSit = side([144, 118, 150, 158], [166, 126, 190, 126], [176, 136, 170, 169, 185, 170]);
  const asuSq = side([166, 94, 148, 130], [188, 100, 210, 98], [176, 136, 170, 170, 185, 170]);
  const asuHi = side([172, 62, 168, 104], [174, 85, 176, 109], [170, 137, 170, 170, 185, 170]);
  add('assisted-stand-up', [asuLay, asuSit, asuSq, asuHi, asuSq, asuSit, asuLay], {
    scenery: mat, seconds: 4.4, still: 0,
  });

  const tt0 = figure([126, 120, 122, 145, 118, 169], [162, 128, 184, 142, 194, 169, 208, 170],
    [119, 120, 115, 145, 111, 169], [155, 128, 177, 142, 187, 169, 201, 170]);
  const ttL = figure([128, 114, 138, 95, 152, 74], [164, 121, 186, 140, 194, 169, 208, 170],
    [118, 124, 114, 146, 111, 169], [154, 131, 177, 144, 187, 169, 201, 170]);
  const ttR = figure([124, 124, 121, 146, 118, 169], [160, 131, 183, 144, 194, 169, 208, 170],
    [121, 114, 131, 95, 145, 74], [157, 121, 179, 140, 187, 169, 201, 170]);
  add('table-twist', [tt0, ttL, tt0, ttR, tt0], {
    scenery: mat, seconds: 4.6, still: 1,
  });

  const gs0 = side([186, 160, 142, 161], [210, 161, 234, 162], [110, 161, 78, 163, 66, 167]);
  const gs1 = side([184, 144, 142, 160], [208, 138, 232, 132], [110, 152, 78, 146, 66, 142]);
  add('ground-superman', rep(gs0, gs1), { scenery: mat, seconds: 3.4, still: 1 });

  const sss0 = figure([148, 86, 126, 86, 104, 86], [150, 124, 149, 147, 149, 170, 142, 170],
    [172, 86, 194, 86, 216, 86], [170, 124, 171, 147, 171, 170, 178, 170]);
  const sss1 = figure([148, 86, 126, 86, 104, 86], [164, 124, 194, 126, 188, 152, 196, 156],
    [172, 86, 194, 86, 216, 86], [170, 130, 171, 150, 171, 170, 178, 170]);
  add('supine-side-stretch', [sss0, sss1, sss1, sss0], {
    alternate: [sss0, mirror2D(sss1), mirror2D(sss1), sss0],
    view: 'front', scenery: overheadMat, seconds: 5.0, times: [0, .28, .72, 1], still: 1,
  });

  const cob0 = side([188, 158, 144, 161], [172, 158, 190, 169], [112, 161, 80, 164, 68, 169]);
  const cob1 = side([176, 126, 144, 158], [182, 148, 190, 169], [112, 161, 80, 164, 68, 169]);
  add('cobra-stretch', rep(cob0, cob1), { scenery: mat, seconds: 4.4, still: 1 });

  const wgsSeq = (alt = false) => {
    const legF = [194, 138, 196, 170, 210, 170], legB = [132, 156, 104, 164, 98, 170];
    const farF = [187, 138, 189, 170, 203, 170], farB = [125, 156, 97, 164, 91, 170];
    const armDown = [190, 145, 190, 169], armDip = [190, 146, 174, 162], armUp = [190, 96, 190, 68];
    const farDown = [183, 145, 183, 169], farDip = [183, 146, 167, 162], farUp = [183, 96, 183, 68];
    return [
      side([190, 122, 152, 136], alt ? farDown : armDown, alt ? legB : legF, alt ? armDown : farDown, alt ? farF : farB),
      side([190, 128, 152, 138], alt ? farDown : armDip, alt ? legB : legF, alt ? armDip : farDown, alt ? farF : farB),
      side([190, 122, 152, 136], alt ? farDown : armUp, alt ? legB : legF, alt ? armUp : farDown, alt ? farF : farB),
      side([190, 122, 152, 136], alt ? farDown : armDown, alt ? legB : legF, alt ? armDown : farDown, alt ? farF : farB),
    ];
  };
  add('worlds-greatest-stretch', wgsSeq(false), {
    alternate: wgsSeq(true), scenery: mat, seconds: 5.2, times: [0, .24, .55, 1], still: 2,
  });

  const fs0 = side([174, 114, 128, 116], [176, 142, 178, 169], [130, 164, 98, 167, 88, 170]);
  const fs1 = side([156, 118, 110, 122], [166, 144, 178, 169], [130, 164, 98, 167, 88, 170]);
  add('forearm-stretch', rep(fs0, fs1), { scenery: mat, seconds: 4.4, still: 1 });

  const roller = `<circle cx="196" cy="166" r="6" fill="${orange}" stroke="${ink}" stroke-width="1.4"/>`;
  const crSeq = (alt = false) => {
    const legRoll0 = [166, 156, 198, 156, 206, 146], legRoll1 = [178, 156, 210, 156, 218, 146];
    const legPlant0 = [154, 134, 158, 169, 172, 170], legPlant1 = [158, 134, 158, 169, 172, 170];
    const farRoll0 = [159, 156, 191, 156, 199, 146], farRoll1 = [171, 156, 203, 156, 211, 146];
    const farPlant0 = [147, 134, 151, 169, 165, 170], farPlant1 = [151, 134, 151, 169, 165, 170];
    return rep(
      side([124, 116, 134, 158], [116, 144, 110, 169], alt ? legPlant0 : legRoll0, [109, 144, 103, 169], alt ? farRoll0 : farPlant0),
      side([136, 116, 146, 158], [122, 144, 110, 169], alt ? legPlant1 : legRoll1, [115, 144, 103, 169], alt ? farRoll1 : farPlant1),
    );
  };
  add('calf-roll', crSeq(false), { alternate: crSeq(true), scenery: mat + roller, seconds: 4.2, still: 1 });

  const latWallL = `<path d="M98 22h16v152h-16z" fill="#eddfc9"/><path d="M114 22v152" stroke="${rail}" stroke-width="2"/>`;
  const wls0 = figure([136, 62, 124, 42, 116, 24], [142, 104, 140, 136, 138, 169, 130, 170],
    [164, 62, 170, 84, 172, 106], [160, 104, 162, 136, 164, 169, 172, 170]);
  const wls1 = figure([142, 62, 128, 42, 116, 24], [156, 104, 148, 136, 138, 169, 130, 170],
    [170, 62, 178, 84, 180, 106], [174, 104, 170, 136, 164, 169, 172, 170]);
  add('wall-lat-stretch', rep(wls0, wls1), {
    alternate: rep(wls0, wls1).map(mirror2D),
    view: 'front', scenery: latWallL, seconds: 4.8, still: 1,
  });

  const ccCat = side([186, 110, 140, 114], [186, 140, 186, 169], [112, 164, 140, 164, 102, 170]);
  const ccCow = side([186, 122, 140, 118], [186, 144, 186, 169], [112, 164, 140, 164, 102, 170]);
  add('cat-cow', rep(ccCat, ccCow), { scenery: mat, seconds: 4.2, still: 0 });

  const ddDog = side([174, 130, 142, 98], [192, 150, 210, 169], [122, 134, 104, 169, 118, 170]);
  const ddPlank = side([194, 118, 148, 130], [202, 144, 210, 169], [116, 146, 94, 158, 96, 170]);
  const ddCobra = side([186, 128, 150, 160], [198, 148, 210, 169], [114, 162, 82, 164, 72, 169]);
  add('down-dog-to-cobra', [ddDog, ddPlank, ddCobra, ddPlank, ddDog], { scenery: mat, seconds: 5.0, still: 2 });

  const lrSeq = (alt = false) => {
    const legF = [194, 138, 196, 170, 210, 170], legB = [128, 154, 102, 162, 92, 170];
    const farF = [187, 138, 189, 170, 203, 170], farB = [121, 154, 95, 162, 85, 170];
    return rep(
      side([188, 114, 152, 136], [190, 142, 190, 169], alt ? legB : legF, [183, 142, 183, 169], alt ? farF : farB),
      side([188, 114, 152, 136], alt ? [190, 142, 190, 169] : [202, 96, 212, 74], alt ? legB : legF, alt ? [195, 96, 205, 74] : [183, 142, 183, 169], alt ? farF : farB),
    );
  };
  add('lunge-and-reach', lrSeq(false), { alternate: lrSeq(true), scenery: mat, seconds: 3.8, still: 1 });

  const bcL = side([122, 134, 154, 162], [104, 142, 100, 122], [144, 132, 172, 138, 179, 129], [132, 123, 112, 118], [186, 159, 218, 156, 225, 147]);
  const bcPassLR = side([120, 136, 154, 162], [102, 144, 99, 124], [166, 132, 197, 134, 205, 125], [95, 144, 92, 124], [178, 144, 192, 166, 202, 159]);
  const bcR = side([122, 134, 154, 162], [139, 123, 119, 118], [186, 159, 218, 156, 225, 147], [97, 142, 93, 122], [140, 132, 168, 138, 175, 129]);
  const bcPassRL = side([120, 136, 154, 162], [102, 144, 99, 124], [178, 144, 192, 166, 202, 159], [95, 144, 92, 124], [166, 132, 197, 134, 205, 125]);
  add('bicycle-crunch', [bcL, bcPassLR, bcR, bcPassRL, bcL], { scenery: mat, seconds: 2.8, still: 0 });

  {
    const chinPull = (y, ex, ey) => figure([148, y, ex, ey, 144, 30], [152, y + 40, 150, y + 66, 150, y + 86, 142, y + 88],
      [172, y, 320 - ex, ey, 176, 30], [168, y + 40, 170, y + 66, 170, y + 86, 178, y + 88]);
    const cLo = chinPull(74, 144, 52), cMid = chinPull(54, 130, 56), cHi = chinPull(36, 136, 56);
    add('chin-up', [cLo, cMid, cHi, cHi, cMid, cLo], {
      view: 'front', scenery: pullBar, seconds: 4.4, times: [0, .22, .42, .56, .78, 1], still: 2,
    });

    const aoa0 = figure([145, 74, 140, 52, 138, 30], [151, 114, 148, 140, 148, 160, 140, 162],
      [175, 74, 180, 52, 182, 30], [169, 114, 172, 140, 172, 160, 180, 162]);
    const aoaL = figure([138, 74, 136, 52, 138, 30], [144, 114, 141, 140, 141, 160, 133, 162],
      [168, 76, 176, 98, 178, 120], [162, 114, 165, 140, 165, 160, 173, 162]);
    add('alternating-one-arm-hang', [aoa0, aoaL, aoaL, aoa0, mirror2D(aoaL), mirror2D(aoaL), aoa0], {
      view: 'front', scenery: pullBar, seconds: 5.2, times: [0, .16, .34, .50, .66, .84, 1], still: 1,
    });
  }

  const dc0 = side([112, 160, 154, 162], [118, 154, 130, 140], [174, 130, 198, 169, 212, 170]);
  const dc1 = side([128, 136, 154, 162], [134, 144, 148, 122], [174, 130, 198, 169, 212, 170]);
  add('dumbbell-crunch', rep(dc0, dc1), {
    scenery: mat, seconds: 3.2, still: 1,
    gear: ({ at }) => at(p => p[0][2], `<rect x="-6" y="-3" width="12" height="6" rx="2" fill="${ink}"/><circle cx="-5" cy="0" r="4" fill="${orange}"/><circle cx="5" cy="0" r="4" fill="${orange}"/>`),
  });

  const psu0 = side([112, 160, 154, 162], [96, 150, 82, 140], [174, 130, 198, 169, 212, 170]);
  const psuMid = side([132, 132, 154, 162], [126, 108, 134, 86], [174, 130, 198, 169, 212, 170]);
  const psuHi = side([154, 114, 154, 162], [154, 88, 154, 62], [174, 130, 198, 169, 212, 170]);
  add('plate-sit-up', rep(psu0, psuHi, psuMid), {
    scenery: mat, seconds: 3.8, still: 2,
    gear: ({ at }) => at(p => p[0][2], `<ellipse rx="10" ry="3.5" fill="${ink}" stroke="${orange}" stroke-width="1.3"/>`),
  });

  {
    const srl0 = side([160, 63, 155, 104], [166, 86, 172, 108], [159, 136, 159, 170, 174, 170]);
    const srlSq = side([171, 98, 133, 127], [193, 99, 213, 92], [166, 136, 159, 170, 174, 170]);
    const srlLungeR = side([146, 94, 142, 134], [162, 114, 176, 110], [168, 140, 166, 170, 180, 170], [155, 114, 169, 110], [126, 154, 102, 164, 114, 170]);
    const srlLungeL = side([146, 94, 142, 134], [162, 114, 176, 110], [126, 154, 102, 164, 114, 170], [155, 114, 169, 110], [168, 140, 166, 170, 180, 170]);
    add('squat-reverse-lunge', [srl0, srlSq, srl0, srlLungeR, srl0, srlSq, srl0, srlLungeL, srl0], {
      seconds: 5.6, still: 3,
    });
  }

  // 13 new active warm-up & weighted/pulley exercises
  {
    const dp0 = side([164, 120, 134, 94], [182, 144, 202, 169], [110, 126, 86, 159, 78, 169]);
    const dpLo = side([162, 144, 132, 146], [184, 154, 202, 169], [104, 152, 76, 158, 78, 169]);
    const dpUp = side([174, 118, 136, 144], [186, 142, 202, 169], [108, 152, 80, 158, 78, 169]);
    add('diving-push-up', [dp0, dpLo, dpUp, dpLo, dp0], {
      scenery: mat, seconds: 4.2, still: 1,
    });
  }

  {
    const n90L = figure([156, 114, 140, 124, 128, 124], [155, 158, 126, 169, 156, 170, 164, 165],
      [164, 114, 148, 124, 136, 124], [165, 158, 194, 169, 224, 169, 232, 163]);
    const n90Mid = figure([148, 114, 140, 128, 152, 134], [148, 158, 136, 136, 136, 168, 128, 170],
      [172, 114, 180, 128, 168, 134], [172, 158, 184, 136, 184, 168, 192, 170]);
    const n90R = mirror2D(n90L);
    add('90-to-90', [n90L, n90Mid, n90R, n90Mid, n90L], {
      view: 'front', scenery: mat, seconds: 4.4, still: 0,
    });
  }

  {
    const kbAttr = `<path d="M-4,-6 A4,4 0 1,1 4,-6" fill="none" stroke="${ink}" stroke-width="2"/><circle cx="0" cy="2" r="6" fill="${orange}"/>`;
    const kbs0 = side([164, 90, 124, 114], [154, 116, 142, 138], [148, 140, 158, 170, 172, 170]);
    const kbs1 = side([160, 62, 156, 104], [186, 68, 212, 72], [158, 136, 158, 170, 172, 170]);
    add('kb-swing', rep(kbs0, kbs1), {
      seconds: 2.8, still: 1,
      gear: ({ at }) => at(p => p[0][2], kbAttr),
    });

    const kbg0 = side([160, 62, 155, 104], [174, 80, 182, 70], [158, 136, 158, 170, 172, 170]);
    const kbg1 = side([170, 99, 132, 129], [184, 110, 194, 98], [170, 136, 158, 170, 172, 170]);
    add('kb-goblet-squat', rep(kbg0, kbg1), {
      seconds: 3.4, still: 1,
      gear: ({ at }) => at(p => p[0][2], kbAttr),
    });

    const kbr0 = side([160, 62, 156, 104], [166, 86, 172, 110], [158, 136, 158, 170, 172, 170]);
    const kbr1 = side([182, 92, 136, 106], [180, 118, 178, 142], [150, 136, 156, 170, 170, 170]);
    add('kb-rdl', rep(kbr0, kbr1), {
      seconds: 3.6, still: 1,
      gear: ({ at }) => at(p => p[0][2], kbAttr),
    });

    const kbRow0 = side([174, 88, 134, 106], [172, 114, 172, 142], [160, 136, 166, 170, 180, 170], [172, 106, 166, 128], [134, 138, 122, 170, 136, 170]);
    const kbRow1 = side([174, 88, 134, 106], [154, 96, 166, 112], [160, 136, 166, 170, 180, 170], [172, 106, 166, 128], [134, 138, 122, 170, 136, 170]);
    add('kb-row', rep(kbRow0, kbRow1), {
      seconds: 3.0, still: 1,
      gear: ({ at }) => at(p => p[0][2], kbAttr),
    });
  }

  {
    const dbAttr = `<rect x="-6" y="-3" width="12" height="6" rx="2" fill="${ink}"/><circle cx="-5" cy="0" r="4" fill="${orange}"/><circle cx="5" cy="0" r="4" fill="${orange}"/>`;
    const dbsSeq = (alt = false) => rep(
      side([156, 66, 152, 106], [158, 90, 160, 116],
        alt ? [128, 138, 118, 169, 130, 170] : [164, 138, 166, 170, 180, 170],
        [148, 90, 150, 116],
        alt ? [164, 138, 166, 170, 180, 170] : [128, 138, 118, 169, 130, 170]),
      side([150, 96, 146, 136], [152, 120, 154, 146],
        alt ? [126, 158, 106, 164, 116, 170] : [170, 140, 166, 170, 180, 170],
        [142, 120, 144, 146],
        alt ? [170, 140, 166, 170, 180, 170] : [126, 158, 106, 164, 116, 170]),
    );
    add('db-split-squat', dbsSeq(false), {
      alternate: dbsSeq(true),
      seconds: 3.6, still: 1,
      gear: ({ at }) => at(p => p[0][2], dbAttr) + at(p => p[2][2], dbAttr),
    });

    const dbr0 = side([178, 92, 138, 104], [176, 118, 176, 144], [154, 136, 158, 170, 172, 170]);
    const dbr1 = side([178, 92, 138, 104], [152, 94, 166, 110], [154, 136, 158, 170, 172, 170]);
    add('db-row', rep(dbr0, dbr1), {
      seconds: 3.2, still: 1,
      gear: ({ at }) => at(p => p[0][2], dbAttr) + at(p => p[2][2], dbAttr),
    });

    const dbf0 = side([122, 162, 160, 162], [102, 166, 104, 142], [182, 132, 204, 169, 218, 170]);
    const dbf1 = side([122, 162, 160, 162], [122, 138, 122, 112], [182, 132, 204, 169, 218, 170]);
    add('db-floor-press', rep(dbf0, dbf1), {
      scenery: mat, seconds: 3.2, still: 1,
      gear: ({ at }) => at(p => p[0][2], dbAttr),
    });
  }

  {
    const plAttr = `<ellipse rx="9" ry="3.5" fill="${ink}" stroke="${orange}" stroke-width="1.3"/>`;
    const pgs0 = side([160, 62, 156, 104], [174, 82, 184, 72], [158, 136, 158, 170, 172, 170]);
    const pgs1 = side([170, 100, 132, 130], [184, 112, 196, 100], [170, 136, 158, 170, 172, 170]);
    add('plate-goblet-squat', rep(pgs0, pgs1), {
      seconds: 3.4, still: 1,
      gear: ({ at }) => at(p => p[0][2], plAttr),
    });

    const phFront = figure([148, 66, 134, 78, 154, 74], [152, 106, 150, 138, 150, 170, 142, 170],
      [172, 66, 186, 78, 166, 74], [168, 106, 170, 138, 170, 170, 178, 170]);
    const phLeft = figure([148, 66, 126, 66, 134, 48], [152, 106, 150, 138, 150, 170, 142, 170],
      [172, 66, 162, 48, 142, 48], [168, 106, 170, 138, 170, 170, 178, 170]);
    const phBack = figure([148, 66, 136, 46, 154, 30], [152, 106, 150, 138, 150, 170, 142, 170],
      [172, 66, 184, 46, 166, 30], [168, 106, 170, 138, 170, 170, 178, 170]);
    const phRight = mirror2D(phLeft);
    add('plate-halo', [phFront, phLeft, phBack, phRight, phFront], {
      view: 'front', seconds: 4.0, still: 2,
      gear: ({ at }) => at(p => midpoint(p[0][2], p[2][2]), plAttr),
    });
  }

  {
    const pulleyAnchor = `<line x1="160" y1="10" x2="160" y2="28" stroke="${rail}" stroke-width="2"/><circle cx="160" cy="24" r="4" fill="${ink}"/>`;
    const plp0 = figure([146, 102, 142, 74, 140, 46], [152, 142, 146, 166, 136, 168, 130, 170],
      [174, 102, 178, 74, 180, 46], [168, 142, 174, 166, 184, 168, 190, 170]);
    const plp1 = figure([146, 102, 128, 106, 140, 88], [152, 142, 146, 166, 136, 168, 130, 170],
      [174, 102, 192, 106, 180, 88], [168, 142, 174, 166, 184, 168, 190, 170]);
    add('pulley-lat-pulldown', rep(plp0, plp1), {
      view: 'front', scenery: mat + pulleyAnchor, seconds: 3.4, still: 1,
      gear: ({ at }) => at(p => [(p[0][2][0] + p[2][2][0]) / 2, p[0][2][1]], `<line x1="-22" y1="0" x2="22" y2="0" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`),
    });

    const pcr0 = side([132, 120, 132, 162], [158, 122, 186, 122], [162, 152, 192, 166, 202, 154]);
    const pcr1 = side([126, 120, 132, 162], [114, 136, 140, 132], [162, 152, 192, 166, 202, 154]);
    add('pulley-cable-row', rep(pcr0, pcr1), {
      scenery: mat + `<line x1="214" y1="122" x2="232" y2="122" stroke="${rail}" stroke-width="2"/><circle cx="234" cy="122" r="4" fill="${ink}"/>`,
      seconds: 3.2, still: 1,
      gear: ({ at }) => at(p => p[0][2], `<line x1="0" y1="-8" x2="0" y2="8" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`),
    });
  }

  // Climbing core & doc-inspired drills (6)
  {
    const wall = `<rect x="118" y="20" width="8" height="154" rx="3" fill="#ddc7a9"/>`;
    add('wall-slides', rep(
      side([134, 62, 134, 104], [148, 86, 130, 62], [138, 137, 136, 170, 150, 170]),
      side([134, 62, 134, 104], [146, 38, 130, 14], [138, 137, 136, 170, 150, 170]),
    ), { scenery: wall, seconds: 2.8, still: 1 });

    add('hollow-body-hold', [
      side([124, 156, 162, 166], [110, 146, 98, 136], [194, 162, 224, 156, 234, 148]),
      side([120, 152, 162, 166], [104, 142, 92, 132], [194, 158, 224, 150, 234, 142]),
      side([124, 156, 162, 166], [110, 146, 98, 136], [194, 162, 224, 156, 234, 148]),
    ], { scenery: mat, seconds: 3.0, still: 1 });

    const pst0 = side([186, 114, 136, 126], [188, 142, 190, 170], [108, 146, 84, 168, 76, 170]);
    const pst1 = side([186, 114, 136, 126], [174, 138, 182, 116], [108, 146, 84, 168, 76, 170],
      [184, 142, 186, 170]);
    const pst2 = side([186, 114, 136, 126], [188, 142, 190, 170], [108, 146, 84, 168, 76, 170],
      [174, 138, 182, 116]);
    add('plank-shoulder-tap', [pst0, pst1, pst0, pst2, pst0], { scenery: mat, seconds: 3.2, still: 1 });

    const bh0 = side([186, 126, 140, 128], [188, 148, 190, 170], [142, 152, 116, 156, 108, 170]);
    const bh1 = side([186, 126, 140, 128], [188, 148, 190, 170], [136, 148, 110, 150, 102, 162],
      null, [140, 152, 114, 156, 106, 170]);
    const bh2 = side([186, 126, 140, 128], [188, 148, 190, 170], [142, 152, 116, 156, 108, 170],
      null, [134, 148, 108, 150, 100, 162]);
    add('bear-hover-switch', [bh0, bh1, bh0, bh2, bh0], { scenery: mat, seconds: 3.2, still: 1 });

    const stepBox = `<rect x="172" y="138" width="44" height="36" rx="4" fill="#d9c1a1" stroke="${rail}" stroke-width="1.5"/>`;
    const hsu0 = side([142, 74, 138, 114], [156, 98, 172, 102], [174, 122, 184, 138, 196, 138],
      null, [138, 142, 138, 170, 152, 170]);
    const hsu1 = side([182, 46, 180, 86], [192, 70, 206, 74], [184, 112, 184, 138, 196, 138],
      null, [168, 112, 162, 138, 174, 140]);
    add('high-step-up', rep(hsu0, hsu1), {
      scenery: stepBox, seconds: 3.2, still: 1,
      alternate: rep(hsu0, hsu1),
    });

    const hc0 = side([132, 114, 132, 160], [138, 140, 144, 168], [166, 162, 198, 166, 208, 168],
      null, [154, 140, 168, 168, 180, 170]);
    const hc1 = side([134, 114, 132, 160], [138, 140, 144, 168], [166, 146, 198, 142, 208, 138],
      null, [154, 140, 168, 168, 180, 170]);
    add('hip-compression', rep(hc0, hc1), {
      scenery: mat, seconds: 2.8, still: 1,
      alternate: rep(hc0, hc1),
    });
  }

  // Adjustable training bench & bench core drills (8)
  {
    const flatBench = `<rect x="104" y="136" width="96" height="10" rx="4" fill="#465a4f" stroke="${ink}" stroke-width="1.5"/><path d="M118 146v28m68-28v28" stroke="${rail}" stroke-width="4" stroke-linecap="round"/>`;
    const inclineBench = `<path d="M104 106l44 30h50" fill="none" stroke="#465a4f" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="M116 122v52m72-34v34" stroke="${rail}" stroke-width="4" stroke-linecap="round"/>`;
    const declineBench = `<path d="M104 150l54-16h42" fill="none" stroke="#465a4f" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="M118 152v22m72-36v36" stroke="${rail}" stroke-width="4" stroke-linecap="round"/>`;
    const dbAttr = `<rect x="-6" y="-3" width="12" height="6" rx="2" fill="${ink}" stroke="${orange}" stroke-width="1.2"/>`;

    add('db-bench-press', rep(
      side([120, 130, 164, 132], [116, 152, 122, 128], [190, 142, 194, 170, 208, 170]),
      side([120, 130, 164, 132], [122, 108, 122, 86], [190, 142, 194, 170, 208, 170]),
    ), { scenery: flatBench, seconds: 3.0, still: 1, gear: ({ at }) => at(p => p[0][2], dbAttr) });

    add('db-incline-press', rep(
      side([122, 102, 152, 132], [118, 124, 128, 104], [182, 142, 188, 170, 202, 170]),
      side([122, 102, 152, 132], [126, 80, 130, 58], [182, 142, 188, 170, 202, 170]),
    ), { scenery: inclineBench, seconds: 3.0, still: 1, gear: ({ at }) => at(p => p[0][2], dbAttr) });

    add('db-chest-supported-row', rep(
      side([134, 100, 162, 130], [136, 132, 136, 160], [186, 150, 198, 170, 210, 170]),
      side([134, 100, 162, 130], [150, 114, 142, 136], [186, 150, 198, 170, 210, 170]),
    ), { scenery: inclineBench, seconds: 3.0, still: 1, gear: ({ at }) => at(p => p[0][2], dbAttr) });

    add('bench-dip', rep(
      side([138, 102, 148, 136], [128, 118, 124, 136], [176, 152, 204, 168, 216, 170]),
      side([138, 122, 148, 154], [114, 120, 124, 136], [176, 156, 204, 168, 216, 170]),
    ), { scenery: flatBench, seconds: 2.8, still: 1 });

    add('bench-hip-thrust', rep(
      side([144, 134, 174, 156], [148, 152, 166, 156], [194, 144, 198, 170, 212, 170]),
      side([144, 128, 178, 128], [148, 146, 166, 150], [194, 128, 198, 170, 212, 170]),
    ), { scenery: flatBench, seconds: 3.0, still: 1 });

    add('bench-dragon-flag', rep(
      side([122, 130, 142, 96], [108, 128, 104, 136], [156, 68, 168, 42, 174, 34]),
      side([122, 130, 162, 124], [108, 128, 104, 136], [194, 116, 224, 110, 234, 106]),
    ), { scenery: flatBench, seconds: 3.4, still: 1 });

    add('bench-reverse-crunch', rep(
      side([124, 104, 154, 132], [110, 102, 104, 106], [184, 134, 212, 146, 222, 152]),
      side([124, 104, 144, 124], [110, 102, 104, 106], [146, 98, 168, 104, 176, 112]),
    ), { scenery: inclineBench, seconds: 3.0, still: 1 });

    add('decline-bench-crunch', rep(
      side([118, 148, 158, 134], [126, 134, 130, 126], [182, 118, 194, 136, 196, 146]),
      side([136, 114, 158, 134], [144, 104, 148, 96], [182, 118, 194, 136, 196, 146]),
    ), { scenery: declineBench, seconds: 3.0, still: 1 });
  }

  // 40×50×60 cm plyo box drills (9)
  {
    const plyoBox = (hCm, x = 140, w = 44) => {
      const h = hCm === 60 ? 40 : hCm === 50 ? 33 : 26;
      const y = 174 - h;
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${wood}" stroke="${rail}" stroke-width="2"/><path d="M${x + 6} ${y + 6}h${w - 12}m0 ${h - 12}h${-(w - 12)}" stroke="${rail}" stroke-width="1.2" opacity=".45"/><text x="${x + w / 2}" y="${y + h / 2 + 3}" text-anchor="middle" font-size="8" font-family="ui-monospace,monospace" font-weight="700" fill="${ink}" opacity=".75">${hCm}</text></g>`;
    };
    const shX = (pts, dx) => pts.map((n, i) => (i % 2 ? n : n + dx));

    add('box-squat', rep(
      side([172, 62, 170, 104], [174, 86, 176, 108], [173, 138, 171, 170, 185, 170]),
      side([172, 102, 140, 138], [192, 108, 212, 102], [176, 138, 171, 170, 185, 170]),
    ), { scenery: plyoBox(40, 114, 42), seconds: 2.8, still: 1 });

    const suSeq = (alt = false) => {
      const mk = (body, arm, frontLeg, backLeg) => side(
        body,
        arm,
        alt ? backLeg : frontLeg,
        null,
        shX(alt ? frontLeg : backLeg, -7),
      );
      return rep(
        mk([144, 72, 140, 114], [154, 96, 174, 104], [168, 116, 182, 139, 195, 139], [136, 142, 138, 170, 151, 170]),
        mk([182, 40, 180, 82], [190, 64, 206, 76], [182, 112, 182, 139, 195, 139], [166, 112, 164, 138, 177, 138]),
      );
    };
    add('box-step-up', suSeq(false), {
      alternate: suSeq(true), scenery: plyoBox(50, 166, 48), seconds: 3.2, still: 1,
    });

    const bssBoxSeq = (alt = false) => {
      const mk = (body, arm, frontLeg, farArm, rearLeg) => side(
        body,
        alt ? farArm : arm,
        alt ? rearLeg : frontLeg,
        shX(alt ? arm : farArm, -7),
        shX(alt ? frontLeg : rearLeg, -7),
      );
      return rep(
        mk([168, 63, 165, 105], [170, 86, 172, 107], [184, 135, 184, 170, 198, 170], [170, 86, 172, 107], [142, 134, 114, 146, 101, 148]),
        mk([170, 88, 164, 131], [174, 110, 174, 132], [194, 139, 188, 170, 202, 170], [174, 110, 174, 132], [146, 160, 116, 146, 103, 148]),
      );
    };
    add('box-bulgarian-split-squat', bssBoxSeq(false), {
      alternate: bssBoxSeq(true), scenery: plyoBox(40, 96, 40), seconds: 3.6, still: 1,
    });

    add('box-incline-push-up', rep(
      side([172, 92, 132, 124], [178, 114, 186, 134], [110, 142, 88, 160, 86, 171]),
      side([178, 108, 136, 132], [162, 120, 186, 134], [113, 147, 90, 162, 86, 171]),
    ), { scenery: plyoBox(60, 176, 44), seconds: 2.8, still: 1 });

    add('box-decline-push-up', rep(
      side([196, 122, 152, 132], [199, 146, 202, 170], [126, 137, 100, 142, 98, 150]),
      side([196, 144, 154, 140], [178, 156, 202, 170], [128, 141.5, 102, 143, 98, 150]),
    ), { scenery: plyoBox(40, 80, 44), seconds: 2.8, still: 1 });

    add('box-dip', rep(
      side([150, 102, 160, 138], [144, 120, 140, 141], [186, 152, 212, 166, 224, 168]),
      side([150, 122, 160, 156], [132, 124, 140, 141], [186, 158, 212, 166, 224, 168]),
    ), { scenery: plyoBox(50, 104, 44), seconds: 2.8, still: 1 });

    const bj0 = side([136, 78, 122, 114], [116, 98, 102, 114], [142, 140, 134, 170, 148, 170]);
    const bj1 = side([162, 52, 154, 92], [176, 68, 194, 58], [180, 114, 166, 136, 180, 138]);
    const bj2 = side([194, 54, 184, 92], [204, 74, 220, 74], [206, 110, 186, 134, 200, 134]);
    const bj3 = side([190, 28, 188, 70], [186, 52, 188, 74], [190, 102, 188, 134, 202, 134]);
    add('box-jump', [bj0, bj1, bj2, bj3, bj0], {
      scenery: plyoBox(60, 166, 52), seconds: 2.8, still: 2,
    });

    const dd0 = side([128, 34, 126, 76], [124, 58, 126, 80], [128, 108, 126, 140, 140, 140]);
    const dd1 = side([162, 54, 156, 94], [170, 74, 188, 66], [176, 118, 174, 150, 188, 152]);
    const dd2 = side([188, 86, 172, 122], [198, 104, 218, 100], [196, 142, 182, 170, 196, 170]);
    add('box-depth-drop', [dd0, dd1, dd2, dd2, dd0], {
      scenery: plyoBox(50, 104, 48), seconds: 2.8, still: 2,
    });

    const lso0 = figure([100, 62, 92, 84, 94, 106], [104, 104, 104, 138, 104, 170, 96, 170],
      [128, 62, 136, 84, 134, 106], [124, 104, 124, 138, 124, 170, 132, 170]);
    const lso1 = figure([146, 50, 134, 70, 140, 90], [150, 92, 142, 124, 146, 154, 138, 154],
      [174, 50, 186, 70, 180, 90], [170, 92, 178, 120, 170, 148, 178, 148]);
    const lso2 = figure([192, 62, 184, 84, 186, 106], [196, 104, 196, 138, 196, 170, 188, 170],
      [220, 62, 228, 84, 226, 106], [216, 104, 216, 138, 216, 170, 224, 170]);
    add('box-lateral-step-over', [lso0, lso1, lso2, lso1, lso0], {
      view: 'front', scenery: plyoBox(40, 138, 44), seconds: 2.2, still: 1,
    });
  }
}

{
  const leftWall = `<path d="M90 22h28v152H90z" fill="#eddfc9"/><path d="M118 22v152H90" fill="none" stroke="${rail}" stroke-width="2"/>`;

  add('tibialis-raise', rep(
    side([127, 62, 132, 105], [134, 86, 138, 108], [148, 136, 164, 168, 181, 170]),
    side([127, 62, 132, 105], [134, 86, 138, 108], [148, 136, 164, 168, 177, 157]),
  ), { scenery: leftWall, seconds: 3.4, still: 1 });

  add('bent-knee-soleus-hold', [
    side([128, 82, 130, 126], [144, 104, 162, 118], [164, 127, 165, 169, 183, 170]),
    side([128, 76, 130, 120], [144, 98, 162, 112], [164, 121, 165, 157, 183, 170]),
    side([128, 76, 130, 120], [144, 98, 162, 112], [164, 121, 165, 157, 183, 170]),
    side([128, 82, 130, 126], [144, 104, 162, 118], [164, 127, 165, 169, 183, 170]),
  ], { scenery: leftWall, seconds: 4, times: [0, .25, .75, 1], still: 1 });

  const slchPose = (hipY, ankleX, ankleY, toeY, alt = false) => {
    const sh = (pts, dx) => pts.map((n, i) => i % 2 ? n : n + dx);
    const armA = [156, hipY - 19, 160, hipY + 3], armB = [156, hipY - 19, 159, hipY + 3];
    const stance = [158, hipY + 33, ankleX, ankleY, 175, toeY];
    const tucked = [151, hipY + 33, 133, hipY + 49, 125, hipY + 62];
    return side([158, hipY - 42, 155, hipY], alt ? armB : armA, alt ? tucked : stance,
      sh(alt ? armA : armB, -7), sh(alt ? stance : tucked, -7));
  };
  const slchSeq = (alt = false) => [
    slchPose(101, 158, 169, 170, alt),
    slchPose(90, 166, 155, 170, alt),
    slchPose(90, 166, 155, 170, alt),
    slchPose(101, 158, 169, 170, alt),
  ];
  add('single-leg-calf-hold', slchSeq(false), {
    alternate: slchSeq(true), seconds: 3.6, times: [0, .25, .75, 1], still: 1,
  });

  const anchorPost = x => `<path d="M${x} 174V56" stroke="${rail}" stroke-width="4" stroke-linecap="round"/><path d="M${x - 6} 174h12" stroke="${rail}" stroke-width="4" stroke-linecap="round"/>`;
  add('pallof-press', rep(
    side([155, 59, 153, 102], [157, 83, 174, 75], [160, 136, 156, 169, 174, 170]),
    side([155, 59, 153, 102], [176, 72, 199, 75], [160, 136, 156, 169, 174, 170]),
  ), {
    scenery: anchorPost(86), seconds: 3.6, still: 1,
    gear: ({ line }) => line(p => [[86, 76], p[0][2]], 2.5, orange),
  });

  add('banded-glute-bridge', rep(
    side([104, 159, 152, 165], [125, 167, 151, 169], [178, 134, 202, 169, 220, 170]),
    side([104, 159, 145, 138], [125, 167, 151, 169], [178, 134, 202, 169, 220, 170]),
  ), {
    scenery: mat, seconds: 3.4, still: 1,
    gear: ({ line }) => line(p => [[p[3][1][0] - 4, p[3][1][1] - 3], [p[1][1][0] + 4, p[1][1][1] + 3]], 3, orange),
  });

  const proneY = lift => figure(
    [147, 78, 128 + lift / 4, 55 - lift / 2, 111 + lift / 2, 34 - lift],
    [151, 115, 149, 139, 147, 161, 146, 169],
    [173, 78, 192 - lift / 4, 55 - lift / 2, 209 - lift / 2, 34 - lift],
    [169, 115, 171, 139, 173, 161, 174, 169],
  );
  add('prone-y-raise', rep(proneY(0), proneY(10)), {
    view: 'back', seconds: 3.2, still: 1, scenery: overheadMat,
  });

  const erSeq = (alt = false) => {
    const pose = wristX => figure(
      [143, 62, 139, 86, alt ? 137 : wristX, alt ? 108 : 85],
      [151, 104, 147, 136, 145, 169, 136, 170],
      [177, 62, 181, 86, alt ? wristX : 183, alt ? 85 : 108],
      [169, 104, 173, 136, 175, 169, 184, 170],
    );
    return rep(pose(alt ? 162 : 158), pose(alt ? 204 : 116));
  };
  add('band-external-rotation', erSeq(false), {
    alternate: erSeq(true),
    view: 'front', seconds: 3.4, still: 1,
    scenery: anchorPost(234),
    gear: ({ line }) => line(p => [[234, 86], p[0][2]], 2.5, orange),
  });

  const mwPose = (cx, lStep, rStep) => figure(
    [cx - 17, 72, cx - 22, 93, cx - 14, 102],
    [cx - 9, 112, cx - 15 - lStep, 141, cx - 14 - lStep, 169, cx - 23 - lStep, 170],
    [cx + 17, 72, cx + 22, 93, cx + 14, 102],
    [cx + 9, 112, cx + 15 + rStep, 141, cx + 14 + rStep, 169, cx + 23 + rStep, 170],
  );
  add('banded-monster-walk', [
    mwPose(160, 0, 0), mwPose(142, 12, 0), mwPose(160, 0, 0), mwPose(178, 0, 12), mwPose(160, 0, 0),
  ], {
    view: 'front', seconds: 3.6, still: 1,
    gear: ({ line }) => line(p => [
      [p[1][0][0] * 0.25 + p[1][1][0] * 0.75 - 4, p[1][0][1] * 0.25 + p[1][1][1] * 0.75],
      [p[3][0][0] * 0.25 + p[3][1][0] * 0.75 + 4, p[3][0][1] * 0.25 + p[3][1][1] * 0.75],
    ], 3.5, orange),
  });

  const boundSeq = (alt = false) => {
    const bPose = (sy, hy, a1, l1, a2, l2) => side([156, sy, 154, hy],
      alt ? a2 : a1, alt ? l2 : l1, alt ? a1 : a2, alt ? l1 : l2);
    const land = bPose(61, 103, [148, 83, 154, 102], [160, 136, 156, 169, 174, 170],
      [164, 82, 176, 98], [138, 134, 120, 154, 109, 164]);
    const air = bPose(40, 82, [138, 62, 124, 78], [134, 114, 114, 144, 104, 154],
      [172, 60, 188, 52], [186, 104, 190, 136, 206, 141]);
    const oppLand = bPose(61, 103, [164, 82, 176, 98], [138, 134, 120, 154, 109, 164],
      [148, 83, 154, 102], [160, 136, 156, 169, 174, 170]);
    return [land, air, oppLand];
  };
  add('alternate-leg-bound', boundSeq(false), {
    alternate: boundSeq(true), seconds: 3, still: 1,
  });

  {
    const extFingers = [
      [[8, -6], [18, -10], [27, -12]],
      [[10, -2], [20, -2], [27, 2]],
      [[9, 2], [19, 3], [25, 7]],
      [[7, 6], [16, 7], [21, 10]],
    ];
    const neutral = { y: 122, tilt: 0 };
    const flexed = { y: 125, tilt: 16 };
    const extended = { y: 118, tilt: -34 };
    add('wrist-extensor-curl', [neutral, extended, extended, flexed, neutral], {
      seconds: 5.5, times: [0, .28, .48, .82, 1], still: 1, fingers: true,
      render(frames, options) {
        const { at, line, turn } = track(frames, options);
        const wrist = p => [168, p.y];
        return `<rect x="76" y="138" width="90" height="32" rx="6" fill="#ddc7a9" stroke="${rail}" stroke-width="1.5"/>`
          + line(p => [[88, 130], wrist(p)], 20, pine)
          + at(wrist, turn(p => p.tilt,
            `<path d="M18 -14v28" stroke="${rail}" stroke-width="5" stroke-linecap="round"/>`
            + `<rect x="13" y="-22" width="10" height="12" rx="2" fill="${ink}"/>`
            + `<rect x="13" y="10" width="10" height="12" rx="2" fill="${ink}"/>`
            + `<ellipse cx="6" cy="0" rx="13" ry="10" fill="${ink}"/>`
            + extFingers.map(f => line(() => f, 4.5, ink)).join('')
            + `<circle r="3.2" fill="${orange}"/>`));
      },
    });
  }
}

const style = `<style>
  :where(svg[data-exercise-demo]) { width: 100%; height: auto; display: block; }
  svg[data-exercise-demo] > [data-demo-motion] { display: none; }
  @media (prefers-reduced-motion: no-preference) {
    svg[data-exercise-demo] > [data-demo-still] { display: none; }
    svg[data-exercise-demo] > [data-demo-motion] { display: inline; }
  }
</style>`;

const demoLabel = id => id === 'childs-pose' ? 'Child’s pose' : id === 'worlds-greatest-stretch' ? 'World’s greatest stretch' : id.replaceAll('-', ' ');

function getDemoEntry(id) {
  if (typeof id !== 'string') return undefined;
  const builtin = demos.get(id);
  if (builtin) return builtin;
  if (Object.hasOwn(MOCAP_EXERCISES, id)) {
    const ex = MOCAP_EXERCISES[id];
    const d = ex?.demo2d;
    if (d && Array.isArray(d.frames) && d.frames.length > 0) {
      return {
        ...d,
        scenery: d.scenery ?? (d.surface ? mat : ''),
        label: ex.name || demoLabel(id),
      };
    }
  }
  return undefined;
}

export function getDemoMotion(id) {
  const demo = getDemoEntry(id);
  if (!demo) return;
  const lift = pose => {
    const offsets = profileOffsets.get(pose);
    if (!offsets) return pose;
    return pose.map((limb, i) => i < 2 ? limb : limb.map(([x, y], j) => [x + (offsets[i - 2] ? (j ? offsets[i - 2] : 7) : 0), y]));
  };
  const { frames, alternate, still = 0, seconds = 2.8, times, once, view = 'side', fingers, scenery, surface, label } = demo;
  return { frames: frames.map(lift), alternate: alternate?.map(lift), still, seconds, times, once, view, fingers,
    surface: typeof surface === 'boolean' ? surface : (typeof scenery === 'string' && (scenery.includes(mat) || scenery.includes(overheadMat))),
    label: label ?? demoLabel(id) };
}

export function demoSVG(id) {
  const demo = getDemoEntry(id);
  if (!demo) return '';
  const { frames, still = 0, render = athlete, scenery = '', seconds = 2.8, alternate: _alternate, label: entryLabel, surface: _surface, ...options } = demo;
  const label = entryLabel ?? demoLabel(id);
  const motion = render(frames, { ...options, seconds });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 192" width="320" height="192" role="img" aria-label="Exercise demonstration: ${label}" data-exercise-demo="${id}">
    ${style}
    <rect width="320" height="192" rx="14" fill="#f8efdf"/>
    <circle cx="160" cy="90" r="75" fill="#f2e5d1"/>
    <path d="M24 43V27h16m240 0h16v16M24 149v16h16m240 0h16v-16" fill="none" stroke="#d7bea2" stroke-width="1.3"/>
    <path d="M45 174h230" stroke="#c2a686" stroke-width="1.5" stroke-linecap="round"/>
    ${scenery}
    <g data-demo-still="">${render([frames[still]], options)}</g>
    <g data-demo-motion="">${motion}</g>
  </svg>`;
}

// ============================================================================
// Dynamic Beastmaker 1000 & 2000 Hold Map & Inline SVG Guide
// Adapted from gitaaron/boards (MIT notices in board-art-license.txt).
// ============================================================================

const EXERCISE_TO_HOLD_KEY = {
  'board-hang': 'large-edge',
  'bm-ramp-hang': 'deep-edge',
  'bm-density-hang': 'deep-edge',
  'bm-max-hang': 'large-edge',
  'bm-rfd-pull': 'large-edge',
  'bm-repeaters': 'large-edge',
  'bm-min-edge': 'small-edge',
  'bm-pocket': 'middle-two-pocket',
  'bm-3f-drag': 'three-finger-pocket',
  'bm-sloper-hang': 'sloper',
  'bm-front2-pocket': 'front-two-pocket',
  'bm-shallow-pocket': 'shallow-two-pocket',
  'bm-offset-hang': 'offset-pair',
  'bm-one-arm-hang': 'center-edge',
  'bm-mono-hang': 'mono-pocket',
  'bm-back2-pocket': 'back-two-pocket',
  'bm-center-edge': 'center-top-edge',
};

// Verified hold centers (cx, cy) computed directly from art/beastmaker-1000.svg & art/beastmaker-2000.svg.
const HOLD_CENTERS = {
  '1000': {
    '1': [106, 71], '2': [409, 74], '3': [95, 132], '4': [223, 132], '5': [330, 133],
    '6': [473, 131], '7': [176, 203], '8': [306, 202], '9': [413, 203], '10': [537, 74],
    '11': [840, 71], '12': [616, 133], '13': [723, 132], '14': [850, 132], '15': [533, 203],
    '16': [640, 202], '17': [770, 203], '18': [117, 17], '19': [270, 32], '20': [474, 26],
    '21': [677, 32], '22': [831, 17],
  },
  '2000': {
    '1': [217, 30], '2': [44, 59], '3': [97, 56], '4': [134, 59], '5': [184, 59],
    '6': [44, 101], '7': [97, 101], '8': [134, 101], '9': [182, 99], '10': [252, 59],
    '11': [251, 101], '12': [285, 30], '13': [317, 59], '14': [367, 59], '15': [404, 56],
    '16': [458, 59], '17': [319, 99], '18': [367, 101], '19': [404, 101], '20': [458, 101],
    '21': [144, 59], '22': [357, 59], '23': [47, 22], '24': [133, 14], '25': [250, 11],
    '26': [368, 15], '27': [453, 23],
  },
};

const BOARD_HOLD_MAP = {
  '1000': {
    'jug': { primary: ['18', '22'], assist: [], label: 'Top corner jugs', instruction: 'Use the outer top corner jugs for warm-up hangs or pull-ups.' },
    'deep-edge': { primary: ['1', '11'], assist: [], label: 'Outer upper deep 4-finger edges', instruction: 'Use the outermost wide 4-finger slots in the upper pocket row.' },
    'large-edge': { primary: ['3', '14'], assist: [], label: 'Outer middle 4-finger edges (~20 mm)', instruction: 'Use the outermost wide 4-finger slots in the middle row, below the corner jugs.' },
    'small-edge': { primary: ['7', '17'], assist: [], label: 'Outer bottom small 4-finger edges (~14 mm)', instruction: 'Use the outermost wide slots on the bottom row.' },
    'center-top-edge': { primary: ['6'], assist: [], label: 'Center 4-finger edge', instruction: 'Use the wide central 4-finger slot for one-arm or narrow 4-finger hangs.' },
    'center-bottom-edge': { primary: ['6'], assist: [], label: 'Center 4-finger edge', instruction: 'Use the central 4-finger slot with controlled shoulder lock.' },
    'center-edge': { primary: ['6'], assist: [], label: 'Center 4-finger edge (one-arm hang)', instruction: 'Hang one-armed from the central 4-finger slot with pulley assistance or full bodyweight; switch sides.' },
    'center-edge-small': { primary: ['6'], assist: [], label: 'Center 4-finger edge (one-arm hang)', instruction: 'Hang one-armed from the central 4-finger slot with controlled shoulder lock; switch sides.' },
    'sloper-35': { primary: ['19', '21'], assist: [], label: '35° top slopers', instruction: 'Place both palms squarely across the 35° angled slopers on the top rail.' },
    'sloper-45': { primary: ['19', '21'], assist: [], label: '35° top slopers', instruction: 'Place both palms squarely across the 35° angled slopers on the top rail.' },
    'sloper': { primary: ['19', '21'], assist: [], label: '35° top slopers', instruction: 'Place both palms squarely across the 35° angled slopers on the top rail.' },
    'sloper-22': { primary: ['20'], assist: [], label: '20° center top sloper', instruction: 'Place both hands side-by-side on the flat center 20° sloper.' },
    'sloper-steep': { primary: ['20'], assist: [], label: '20° center top sloper', instruction: 'Place both hands side-by-side on the flat center 20° sloper.' },
    'upper-incut-3f': { primary: ['2', '10'], assist: [], label: 'Upper inner deep 3-finger pockets', instruction: 'Use the deep inner pockets in the upper row in an open-hand 3-finger drag.' },
    'three-finger-pocket': { primary: ['5', '12'], assist: [], label: 'Inner middle 3-finger pockets', instruction: 'Use the inner 3-finger pockets in the middle row in an open-hand drag.' },
    'three-finger-small': { primary: ['9', '15'], assist: [], label: 'Inner bottom small 3-finger pockets', instruction: 'Use the inner 3-finger pockets on the bottom row in an open-hand drag.' },
    'front-two-pocket': { primary: ['2', '10'], assist: [], label: 'Upper inner deep 2-finger pockets (front-2)', instruction: 'Place index and middle fingers in the inner upper-row pockets.' },
    'middle-two-pocket': { primary: ['4', '13'], assist: [], label: 'Middle-row 2-finger pockets (middle-2)', instruction: 'Place middle and ring fingers in the middle-row two-finger pockets.' },
    'back-two-pocket': { primary: ['4', '13'], assist: [], label: 'Middle-row 2-finger pockets (back-2)', instruction: 'Place ring and pinky (or middle + ring) in the middle-row two-finger pockets with controlled load.' },
    'shallow-two-pocket': { primary: ['8', '16'], assist: [], label: 'Bottom-row shallow 2-finger pockets', instruction: 'Place two fingers in the shallow bottom-row middle pockets.' },
    'offset-pair': { primary: ['7'], assist: ['14'], label: 'Offset pair (bottom small + opposite middle edge)', instruction: 'Working hand on the lower small 4-finger edge (green); assisting hand higher on the opposite middle edge (coral). Switch sides.' },
    'offset-sloper-edge': { primary: ['7'], assist: ['21'], label: 'Offset pair (bottom edge + opposite 35° sloper)', instruction: 'Working hand on the lower small edge (green); assisting hand high on the opposite 35° top sloper (coral). Switch sides.' },
    'mono-pocket': { primary: ['8', '16'], assist: [], label: 'Bottom small pockets (controlled mono)', instruction: 'Use the bottom-row narrow pockets with pulley support (1 finger per pocket, strict tendon cap).' },
    'mono-pocket-small': { primary: ['8', '16'], assist: [], label: 'Bottom small pockets (controlled mono)', instruction: 'Use the bottom-row narrow pockets with pulley support (1 finger per pocket, strict tendon cap).' },
  },
  '2000': {
    'jug': { primary: ['24', '26'], assist: [], label: '35° mid top slopers (warm-up)', instruction: 'Use the forgiving 35° mid slopers on the top rail for warm-up compression hangs.' },
    'deep-edge': { primary: ['2', '16'], assist: [], label: 'Outer upper 4-finger edges (~20 mm)', instruction: 'Use the outermost wide 4-finger edges in the upper full row.' },
    'large-edge': { primary: ['2', '16'], assist: [], label: 'Outer upper 4-finger edges (~20 mm)', instruction: 'Use the outermost wide 4-finger slots in the upper of the two full rows.' },
    'small-edge': { primary: ['6', '20'], assist: [], label: 'Outer bottom micro-edges (~12–14 mm)', instruction: 'Use the outermost shallow 4-finger micro-edges on the bottom row.' },
    'center-top-edge': { primary: ['10'], assist: [], label: 'Center upper 20 mm edge', instruction: 'Use the center upper 20 mm flat edge for narrow 4F or one-arm hangs.' },
    'center-bottom-edge': { primary: ['11'], assist: [], label: 'Center bottom 14 mm shallow edge', instruction: 'Use the center bottom 14 mm flat edge for minimum-edge or elite one-arm work.' },
    'center-edge': { primary: ['10'], assist: [], label: 'Center upper 20 mm edge (one-arm hang)', instruction: 'Hang one-armed from the center upper 20 mm edge with pulley support or full bodyweight; switch sides.' },
    'center-edge-small': { primary: ['11'], assist: [], label: 'Center bottom 14 mm edge (elite one-arm hang)', instruction: 'Hang one-armed from the center bottom shallow 14 mm edge; switch sides.' },
    'sloper-35': { primary: ['24', '26'], assist: [], label: '35° mid top slopers', instruction: 'Compress both hands across the 35° mid slopers on the top rail.' },
    'sloper-45': { primary: ['23', '27'], assist: [], label: '45° outer top slopers', instruction: 'Compress both hands across the 45° outer top slopers.' },
    'sloper': { primary: ['23', '27'], assist: [], label: '45° outer top slopers', instruction: 'Compress both hands across the 45° outer top slopers (or 35° inner slopers to scale).' },
    'sloper-22': { primary: ['25'], assist: [], label: '22° center top sloper', instruction: 'Place both hands side-by-side on the steep 22° center top sloper.' },
    'sloper-steep': { primary: ['25'], assist: [], label: '22° center top sloper', instruction: 'Place both hands side-by-side on the steep 22° center top sloper.' },
    'upper-incut-3f': { primary: ['1', '12'], assist: [], label: 'Upper-inner incut 3-finger pockets', instruction: 'Use the high inner incut pockets in a 3-finger open-hand drag.' },
    'three-finger-pocket': { primary: ['5', '13'], assist: [], label: 'Inner upper 3-finger pockets', instruction: 'Use the inner upper-row pockets with a 3-finger open-hand drag.' },
    'three-finger-small': { primary: ['9', '17'], assist: [], label: 'Inner bottom small 3-finger pockets', instruction: 'Use the inner bottom-row shallow pockets with a 3-finger open-hand drag.' },
    'front-two-pocket': { primary: ['1', '12'], assist: [], label: 'Upper-inner deep 2-finger pockets (front-2)', instruction: 'Place index and middle fingers in the high inner incut two-finger pockets.' },
    'middle-two-pocket': { primary: ['4', '14'], assist: [], label: 'Upper-row mid 2-finger pockets (middle-2)', instruction: 'Place middle and ring fingers in the upper-row mid two-finger pockets.' },
    'back-two-pocket': { primary: ['5', '13'], assist: [], label: 'Upper-row inner 2-finger pockets (back-2)', instruction: 'Place middle and ring (or ring and pinky) in the inner upper two-finger pockets.' },
    'shallow-two-pocket': { primary: ['8', '18'], assist: [], label: 'Bottom-row shallow 2-finger pockets', instruction: 'Place two fingers in the bottom-row shallow two-finger pockets.' },
    'offset-pair': { primary: ['6'], assist: ['16'], label: 'Offset pair (bottom micro-edge + opposite upper edge)', instruction: 'Working hand on the bottom micro-edge (green); assisting hand higher on the opposite upper 20 mm edge (coral). Switch sides.' },
    'offset-sloper-edge': { primary: ['6'], assist: ['26'], label: 'Offset pair (bottom micro-edge + opposite 35° sloper)', instruction: 'Working hand on the bottom micro-edge (green); assisting hand high on the opposite 35° sloper (coral). Switch sides.' },
    'mono-pocket': { primary: ['3', '15'], assist: [], label: 'Upper-row mono pockets', instruction: 'Use the circular upper-row mono pockets with pulley support and strict tendon load cap.' },
    'mono-pocket-small': { primary: ['7', '19'], assist: [], label: 'Bottom-row shallow mono pockets', instruction: 'Use the circular bottom-row shallow mono pockets with strict pulley load cap.' },
  },
};

export function getBoardHoldSpec(model, holdKeyOrExerciseId = 'large-edge') {
  const m = String(model) === '2000' ? '2000' : '1000';
  const map = BOARD_HOLD_MAP[m];
  const key = typeof holdKeyOrExerciseId === 'string' ? holdKeyOrExerciseId : '';
  const resolved = Object.hasOwn(map, key)
    ? key
    : (Object.hasOwn(EXERCISE_TO_HOLD_KEY, key) ? EXERCISE_TO_HOLD_KEY[key] : 'large-edge');
  const spec = Object.hasOwn(map, resolved) ? map[resolved] : map['large-edge'];
  return { model: m, holdKey: resolved, ...spec };
}

const BM1000_BODY = `<g transform="translate(1.686389, 1.000000)">
  <g class="bm-bg" stroke="#979797">
    <path d="M177.784314,240.464844 C160.075317,240.871839 145.952921,240.871839 135.417127,240.464844 C124.881332,240.057848 113.403467,239.068916 100.983533,237.498047 C83.964071,233.876823 72.1294355,230.252474 65.4796265,226.625 C50.1648556,218.270786 39.3273243,207.450425 32.1007203,198.966797 C25.2368194,190.908962 15.86762,179.6291 9.64759528,163.644531 C8.17134478,159.85078 6.49753621,155.17549 4.82923591,148.433594 C4.2318667,146.019519 0.0783830109,132.372225 0,118.58318 C-0.0705556709,104.784243 3.93452422,90.8432895 4.82923591,87.703125 C10.0870858,69.2496794 18.0832514,56.8216519 26.0675172,47.328125 C32.9801074,39.1088518 40.4123457,29.4747597 55.8116578,20.3105469 C60.0133829,17.8100778 66.0734211,12.007599 74.7569703,8.1640625 C78.3038081,6.59415138 81.9470487,4.14891317 92.119275,1.88183594 C95.5443339,1.11849535 102.202283,0 106.737439,0 C111.272595,0 170.660425,0 177.784314,0 C184.908203,0 186.993527,3.12398929 187.546033,4.98242188 C187.91437,6.22137693 187.91437,11.3307519 187.546033,20.3105469 L200.229943,20.3105469 C202.763651,19.8526769 204.54755,19.4184862 205.581639,19.0079748 C206.615728,18.5974633 207.882102,17.8207604 209.380762,16.6778658 C222.456058,7.7183864 229.594154,3.0027969 230.795049,2.53109731 C232.885826,1.70986104 234.543055,1.2992429 235.766736,1.2992429 L472.313611,1.2992429 L708.860486,1.2992429 C710.084167,1.2992429 711.741396,1.70986104 713.832173,2.53109731 C715.033068,3.0027969 722.171164,7.7183864 735.24646,16.6778658 C736.745119,17.8207604 738.011494,18.5974633 739.045583,19.0079748 C740.079672,19.4184862 741.86357,19.8526769 744.397278,20.3105469 L757.081189,20.3105469 C756.712852,11.3307519 756.712852,6.22137693 757.081189,4.98242188 C757.633695,3.12398929 759.719019,0 766.842908,0 C773.966797,0 833.354627,0 837.889783,0 C842.424939,0 849.082888,1.11849535 852.507947,1.88183594 C862.680173,4.14891317 866.323414,6.59415138 869.870252,8.1640625 C878.553801,12.007599 884.613839,17.8100778 888.815564,20.3105469 C904.214876,29.4747597 911.647114,39.1088518 918.559705,47.328125 C926.54397,56.8216519 934.540136,69.2496794 939.797986,87.703125 C940.692698,90.8432895 944.697777,104.784243 944.627222,118.58318 C944.548839,132.372225 940.395355,146.019519 939.797986,148.433594 C938.129686,155.17549 936.455877,159.85078 934.979627,163.644531 C928.759602,179.6291 919.390402,190.908962 912.526502,198.966797 C905.299897,207.450425 894.462366,218.270786 879.147595,226.625 C872.497786,230.252474 860.663151,233.876823 843.643689,237.498047 C831.223755,239.068916 819.74589,240.057848 809.210095,240.464844 C798.6743,240.871839 784.551905,240.871839 766.842908,240.464844 L472.313611,240.464844 L177.784314,240.464844 Z" class="bm-wood"></path>
    <path d="M349.681575,1.2132872 L349.681575,55.6513218 C349.300065,57.6970501 348.753087,59.036567 348.040641,59.6698724 C347.328195,60.3031779 345.789503,60.8176495 343.424564,61.2132872 L194.257249,55.6513218 C192.040004,55.5842418 190.525593,55.3168912 189.714016,54.8492702 C188.902439,54.3816491 188.224959,53.3860581 187.681575,51.8624969 L187.681575,20.4925685"></path>
    <path d="M756.913611,1.21 L756.913611,55.6480346 C756.532101,57.6937629 755.985123,59.0332798 755.272677,59.6665852 C754.560231,60.2998907 753.021538,60.8143623 750.656599,61.21 L601.489284,55.6480346 C599.27204,55.5809546 597.757629,55.313604 596.946052,54.845983 C596.134475,54.3783619 595.456994,53.3827709 594.913611,51.8592097 L594.913611,20.4892813" transform="translate(675.913611, 31.210000) scale(-1, 1) translate(-675.913611, -31.210000)"></path>
    <path d="M0,125.634258 C2.77940982,136.780742 5.4955128,144.805394 8.14830893,149.708213 C10.0639276,153.248602 14.3921727,162.007345 20.397321,166.880994 C26.8662896,172.13107 35.0580139,173.389854 37.7925997,173.782168 C41.3080022,174.286502 46.8770009,174.286502 54.4995958,173.782168 L472.313611,173.782168 L890.127626,173.777911 C897.750221,174.282244 903.31922,174.282244 906.834622,173.777911 C909.569208,173.385596 917.760932,172.126812 924.229901,166.876737 C930.235049,162.003088 934.563294,153.244345 936.478913,149.703955 C939.131709,144.801137 941.847812,136.776485 944.627222,125.63"></path>
  </g>
  <g class="bm-top" transform="translate(42.528455, 0.000000)">
    <path data-bm-hold="22" d="M714,31.2132872 C729.239052,18.4094951 739.753094,10.7264202 745.542127,8.1640625 C749.088964,6.59415138 752.732205,4.14891317 762.904431,1.88183594 C766.32949,1.11849535 772.987439,0 777.522595,0 C782.057752,0 841.445581,0 848.56947,0 C855.693359,0 857.778683,3.12398929 858.331189,4.98242188 C858.699526,6.22137693 859.521458,22.2334923 859.153121,31.2132872 L714,31.2132872 Z" transform="translate(786.622978, 15.606644) scale(-1, 1) translate(-786.622978, -15.606644)"></path>
    <path data-bm-hold="21" d="M714.153121,1.2132872 L714.153121,55.6513218 C713.771611,57.6970501 713.224633,59.036567 712.512187,59.6698724 C711.799741,60.3031779 710.261048,60.8176495 707.896109,61.2132872 L558.728794,55.6513218 C556.511549,55.5842418 554.997139,55.3168912 554.185562,54.8492702 C553.373984,54.3816491 552.696504,53.3860581 552.153121,51.8624969 L552.153121,20.4925685 C558.782122,20.6330029 563.305896,20.5095368 565.724443,20.1221702 C568.14299,19.7348036 569.585904,19.3634051 570.053184,19.0079748 C585.068933,9.09975953 593.225668,3.76498366 594.52339,3.00364715 C596.469974,1.86164237 598.761629,1.2992429 600.238281,1.2992429 L714.153121,1.2132872 Z" transform="translate(633.153121, 31.213287) scale(-1, 1) translate(-633.153121, -31.213287)"></path>
    <polygon data-bm-hold="20" points="307.153121 1.2132872 552.153121 1.21 552.385156 49.0437367 307.153121 49.0437367"></polygon>
    <path data-bm-hold="19" d="M307.153121,1.2132872 L307.153121,55.6513218 C306.771611,57.6970501 306.224633,59.036567 305.512187,59.6698724 C304.799741,60.3031779 303.261048,60.8176495 300.896109,61.2132872 L151.728794,55.6513218 C149.511549,55.5842418 147.997139,55.3168912 147.185562,54.8492702 C146.373984,54.3816491 145.696504,53.3860581 145.153121,51.8624969 L145.153121,20.4925685 C151.782122,20.6330029 156.305896,20.5095368 158.724443,20.1221702 C161.14299,19.7348036 162.585904,19.3634051 163.053184,19.0079748 C178.068933,9.09975953 186.225668,3.76498366 187.52339,3.00364715 C189.469974,1.86164237 191.761629,1.2992429 193.238281,1.2992429 L307.153121,1.2132872 Z"></path>
    <path data-bm-hold="18" d="M0,31.2132872 C15.2390515,18.4094951 25.7530937,10.7264202 31.5421265,8.1640625 C35.0889643,6.59415138 38.732205,4.14891317 48.9044312,1.88183594 C52.3294902,1.11849535 58.987439,0 63.5225953,0 C68.0577515,0 127.445581,0 134.56947,0 C141.693359,0 143.778683,3.12398929 144.331189,4.98242188 C144.699526,6.22137693 145.521458,22.2334923 145.153121,31.2132872 L0,31.2132872 Z"></path>
  </g>
  <g class="bm-pockets" transform="translate(699.813611, 137.000000) scale(-1, 1) translate(-699.813611, -137.000000) translate(482.313611, 54.000000)">
    <path data-bm-hold="17" d="M208.639067,130.5 C210.35972,130.499997 212.02805,131.091637 213.364265,132.175693 C219.817219,137.410907 223.096217,142.673281 223.096217,148 C223.096217,153.326718 219.817221,158.589089 213.364271,163.824302 C212.028057,164.90836 210.359727,165.5 208.639074,165.5 L91.3230598,165.5 C90.2527044,165.499996 89.1947474,165.270894 88.2202833,164.828084 C83.8346751,162.835204 80.5390573,160.433019 78.3454776,157.607375 C76.1784341,154.815913 75.0962174,151.613153 75.0962174,148 C75.0962174,144.386845 76.1784352,141.184083 78.3454809,138.39262 C80.539063,135.566975 83.8346842,133.16479 88.2202963,131.17191 C89.1947604,130.729102 90.2527165,130.5 91.323071,130.5 Z"></path>
    <path data-bm-hold="16" d="M303.264159,129.5 C305.752735,129.500005 308.079254,130.734395 309.474499,132.79505 C312.659057,137.49836 314.259628,142.231809 314.259628,147 C314.259628,151.768193 312.659056,156.501643 309.474496,161.204954 C308.079249,163.26561 305.75273,164.5 303.264153,164.5 L257.191758,164.5 C255.685201,164.500001 254.213564,164.046282 252.968556,163.19795 C247.217624,159.279339 244.340558,153.880582 244.340558,147 C244.340558,140.119414 247.217627,134.720655 252.968565,130.802044 C254.213576,129.953718 255.685211,129.5 257.191766,129.5 Z"></path>
    <path data-bm-hold="15" d="M422.698733,130.5 C425.100403,130.499998 427.356814,131.650171 428.767832,133.593634 C432.230659,138.36315 433.972593,143.163241 433.972593,148 C433.972593,152.836758 432.23066,157.636847 428.767834,162.406363 C427.356818,164.349827 425.100407,165.5 422.698737,165.5 L349.828936,165.5 C348.09532,165.499996 346.415239,164.899423 345.074474,163.800435 C340.333883,159.9147 337.972593,154.644904 337.972593,148 C337.972593,141.355093 340.333886,136.085295 345.074482,132.199559 C346.415246,131.100573 348.095327,130.5 349.828942,130.5 Z"></path>
    <path data-bm-hold="14" d="M122.991905,59.5 C124.847293,59.5000015 126.636825,60.1877315 128.014687,61.4302925 C133.727291,66.5819379 136.6228,71.7627743 136.6228,77 C136.6228,82.2372265 133.72729,87.4180636 128.014685,92.5697096 C126.636822,93.81227 124.84729,94.5 122.991903,94.5 L13.1579406,94.5 C11.6128383,94.500005 10.105443,94.0227965 8.8418346,93.1336201 C3.28006841,89.2199149 0.5,83.8417585 0.5,77 C0.5,70.1582459 3.2800648,64.780092 8.84182406,60.8663873 C10.1054323,59.9772091 11.6128285,59.5 13.1579316,59.5 Z"></path>
    <path data-bm-hold="13" d="M218.22765,59.5 C220.346676,59.4999955 222.366814,60.396391 223.788657,61.9675794 C228.290967,66.9427963 230.56358,71.9489687 230.56358,77 C230.56358,82.0510302 228.290968,87.0572014 223.78866,92.0324172 C222.366818,93.6036049 220.34668,94.5 218.227655,94.5 L173.836849,94.5 C172.046925,94.4999943 170.316017,93.8598463 168.956821,92.6951952 C164.433324,88.8191584 162.182099,83.5840005 162.182099,77 C162.182099,70.4159932 164.433328,65.1808316 168.956833,61.3047942 C170.316031,60.140147 172.046938,59.5 173.83686,59.5 Z"></path>
    <path data-bm-hold="12" d="M339.575665,59.5 C341.612698,59.5000025 343.562105,60.328586 344.975734,61.7952689 C349.984853,66.992384 352.515426,72.2215334 352.515426,77.5 C352.515426,82.7784655 349.984854,88.0076138 344.975736,93.2047286 C343.56211,94.6714157 341.612701,95.5 339.575666,95.5 L269.341428,95.5 C268.112372,95.5000046 266.902151,95.1979559 265.817234,94.620432 C261.709018,92.4335422 258.622278,89.8691163 256.567571,86.9159777 C254.531724,83.989944 253.515426,80.6842719 253.515426,77 C253.515426,73.2946892 254.543417,70.0435684 256.606394,67.2490221 C258.688123,64.4290732 261.815955,62.0763408 265.97783,60.1769601 C266.955315,59.7308655 268.017238,59.5 269.091704,59.5 Z"></path>
    <path data-bm-hold="11" d="M131.753808,0.5 C133.713974,0.499996667 135.596245,1.26739457 136.997658,2.63790282 C141.688673,7.22547004 144.065227,11.8391529 144.065227,16.5 C144.065227,21.1608474 141.688673,25.7745306 136.997658,30.3620976 C135.596244,31.7326027 133.713974,32.5 131.753809,32.5 L26.735107,32.5 C24.8520256,32.4999957 23.0378482,31.7916281 21.652998,30.5156242 C16.707738,25.9590511 14.2016877,21.2950452 14.2016877,16.5 C14.2016877,11.7049527 16.7077402,7.0409448 21.6530042,2.48437008 C23.0378555,1.20836753 24.8520328,0.5 26.7351142,0.5 Z"></path>
    <path data-bm-hold="10" d="M418.535558,1.5 C420.58056,1.50000066 422.536882,2.33505967 423.951529,3.81181593 C428.766503,8.83819086 431.199531,13.8952755 431.199531,19 C431.199531,24.1047231 428.766504,29.1618062 423.951532,34.1881804 C422.536888,35.6649404 420.580565,36.5 418.535561,36.5 L348.775191,36.5 C347.628711,36.5000031 346.497492,36.2371641 345.46846,35.7316841 C341.422377,33.7441707 338.381793,31.3540527 336.358057,28.5487521 C334.353801,25.7704546 333.354074,22.5870069 333.354074,19 C333.354074,15.4129933 334.353801,12.2295456 336.358057,9.45124813 C338.381793,6.64594766 341.422377,4.25582971 345.468459,2.26831673 C346.497491,1.76283897 347.628711,1.5 348.77519,1.5 Z"></path>
  </g>
  <g class="bm-pockets" transform="translate(398.177150, 113.000000)">
    <path data-bm-hold="6" d="M132.197861,0.5 C134.063195,0.499999661 135.861589,1.19510694 137.242024,2.44964669 C142.721766,7.42963867 145.5,12.4375696 145.5,17.5 C145.5,22.5624284 142.721768,27.5703575 137.24203,32.5503484 C135.861597,33.8048923 134.063201,34.5 132.197866,34.5 L14.0676313,34.5 C12.2782752,34.4999962 10.5478777,33.8602534 9.18885597,32.6962708 C3.42385273,27.7586281 0.5,22.7031175 0.5,17.5 C0.5,12.2968798 3.42385575,7.2413667 9.18886426,2.30372214 C10.5478878,1.13974261 12.2782847,0.5 14.0676403,0.5 Z"></path>
  </g>
  <g class="bm-pockets" transform="translate(24.841018, 54.000000)">
    <path data-bm-hold="9" d="M422.698733,130.5 C425.100403,130.499998 427.356814,131.650171 428.767832,133.593634 C432.230659,138.36315 433.972593,143.163241 433.972593,148 C433.972593,152.836758 432.23066,157.636847 428.767834,162.406363 C427.356818,164.349827 425.100407,165.5 422.698737,165.5 L349.828936,165.5 C348.09532,165.499996 346.415239,164.899423 345.074474,163.800435 C340.333883,159.9147 337.972593,154.644904 337.972593,148 C337.972593,141.355093 340.333886,136.085295 345.074482,132.199559 C346.415246,131.100573 348.095327,130.5 349.828942,130.5 Z"></path>
    <path data-bm-hold="8" d="M303.264159,129.5 C305.752735,129.500005 308.079254,130.734395 309.474499,132.79505 C312.659057,137.49836 314.259628,142.231809 314.259628,147 C314.259628,151.768193 312.659056,156.501643 309.474496,161.204954 C308.079249,163.26561 305.75273,164.5 303.264153,164.5 L257.191758,164.5 C255.685201,164.500001 254.213564,164.046282 252.968556,163.19795 C247.217624,159.279339 244.340558,153.880582 244.340558,147 C244.340558,140.119414 247.217627,134.720655 252.968565,130.802044 C254.213576,129.953718 255.685211,129.5 257.191766,129.5 Z"></path>
    <path data-bm-hold="7" d="M208.639067,130.5 C210.35972,130.499997 212.02805,131.091637 213.364265,132.175693 C219.817219,137.410907 223.096217,142.673281 223.096217,148 C223.096217,153.326718 219.817221,158.589089 213.364271,163.824302 C212.028057,164.90836 210.359727,165.5 208.639074,165.5 L91.3230598,165.5 C90.2527044,165.499996 89.1947474,165.270894 88.2202833,164.828084 C83.8346751,162.835204 80.5390573,160.433019 78.3454776,157.607375 C76.1784341,154.815913 75.0962174,151.613153 75.0962174,148 C75.0962174,144.386845 76.1784352,141.184083 78.3454809,138.39262 C80.539063,135.566975 83.8346842,133.16479 88.2202963,131.17191 C89.1947604,130.729102 90.2527165,130.5 91.323071,130.5 Z"></path>
    <path data-bm-hold="5" d="M339.575665,59.5 C341.612698,59.5000025 343.562105,60.328586 344.975734,61.7952689 C349.984853,66.992384 352.515426,72.2215334 352.515426,77.5 C352.515426,82.7784655 349.984854,88.0076138 344.975736,93.2047286 C343.56211,94.6714157 341.612701,95.5 339.575666,95.5 L269.341428,95.5 C268.112372,95.5000046 266.902151,95.1979559 265.817234,94.620432 C261.709018,92.4335422 258.622278,89.8691163 256.567571,86.9159777 C254.531724,83.989944 253.515426,80.6842719 253.515426,77 C253.515426,73.2946892 254.543417,70.0435684 256.606394,67.2490221 C258.688123,64.4290732 261.815955,62.0763408 265.97783,60.1769601 C266.955315,59.7308655 268.017238,59.5 269.091704,59.5 Z"></path>
    <path data-bm-hold="4" d="M218.22765,59.5 C220.346676,59.4999955 222.366814,60.396391 223.788657,61.9675794 C228.290967,66.9427963 230.56358,71.9489687 230.56358,77 C230.56358,82.0510302 228.290968,87.0572014 223.78866,92.0324172 C222.366818,93.6036049 220.34668,94.5 218.227655,94.5 L173.836849,94.5 C172.046925,94.4999943 170.316017,93.8598463 168.956821,92.6951952 C164.433324,88.8191584 162.182099,83.5840005 162.182099,77 C162.182099,70.4159932 164.433328,65.1808316 168.956833,61.3047942 C170.316031,60.140147 172.046938,59.5 173.83686,59.5 Z"></path>
    <path data-bm-hold="3" d="M122.991905,59.5 C124.847293,59.5000015 126.636825,60.1877315 128.014687,61.4302925 C133.727291,66.5819379 136.6228,71.7627743 136.6228,77 C136.6228,82.2372265 133.72729,87.4180636 128.014685,92.5697096 C126.636822,93.81227 124.84729,94.5 122.991903,94.5 L13.1579406,94.5 C11.6128383,94.500005 10.105443,94.0227965 8.8418346,93.1336201 C3.28006841,89.2199149 0.5,83.8417585 0.5,77 C0.5,70.1582459 3.2800648,64.780092 8.84182406,60.8663873 C10.1054323,59.9772091 11.6128285,59.5 13.1579316,59.5 Z"></path>
    <path data-bm-hold="2" d="M418.535558,1.5 C420.58056,1.50000066 422.536882,2.33505967 423.951529,3.81181593 C428.766503,8.83819086 431.199531,13.8952755 431.199531,19 C431.199531,24.1047231 428.766504,29.1618062 423.951532,34.1881804 C422.536888,35.6649404 420.580565,36.5 418.535561,36.5 L348.775191,36.5 C347.628711,36.5000031 346.497492,36.2371641 345.46846,35.7316841 C341.422377,33.7441707 338.381793,31.3540527 336.358057,28.5487521 C334.353801,25.7704546 333.354074,22.5870069 333.354074,19 C333.354074,15.4129933 334.353801,12.2295456 336.358057,9.45124813 C338.381793,6.64594766 341.422377,4.25582971 345.468459,2.26831673 C346.497491,1.76283897 347.628711,1.5 348.77519,1.5 Z"></path>
    <path data-bm-hold="1" d="M131.753808,0.5 C133.713974,0.499996667 135.596245,1.26739457 136.997658,2.63790282 C141.688673,7.22547004 144.065227,11.8391529 144.065227,16.5 C144.065227,21.1608474 141.688673,25.7745306 136.997658,30.3620976 C135.596244,31.7326027 133.713974,32.5 131.753809,32.5 L26.735107,32.5 C24.8520256,32.4999957 23.0378482,31.7916281 21.652998,30.5156242 C16.707738,25.9590511 14.2016877,21.2950452 14.2016877,16.5 C14.2016877,11.7049527 16.7077402,7.0409448 21.6530042,2.48437008 C23.0378555,1.20836753 24.8520328,0.5 26.7351142,0.5 Z"></path>
  </g>
  <text fill="#7e6a55" font-family="Helvetica-Bold, Helvetica, sans-serif" font-size="24" font-weight="bold"><tspan x="599" y="98">1000 series</tspan></text>
  <text fill="#7e6a55" font-family="Helvetica-Bold, Helvetica, sans-serif" font-size="24" font-weight="bold"><tspan x="202" y="98">beastmaker</tspan></text>
</g>`;

const BM2000_BODY = `<g transform="translate(0.000145, 0.031250)">
  <path class="bm-wood" d="M484.272859,5.46875 C492.666269,19.3205477 497.424421,33.8324378 498.543748,49.0055353 C498.840846,53.0328586 498.946337,58.6002233 498.953336,64.8973038 L498.953355,66.2602547 C498.94835,71.067617 498.891308,76.2539408 498.821241,81.4773966 C498.797687,83.3503047 498.781154,85.0663337 498.426955,86.560962 C497.765021,88.1808009 497.677683,88.6511003 497.669021,89.6799105 L497.668344,107.96875 C497.668344,110.211562 497.322079,115.426518 493.145275,120.44783 C490.44803,123.690431 486.749837,125.984968 482.063002,127.342155 L249.724849,126.470755 L17.839085,127.468462 C12.9367722,126.128046 9.0900706,123.792311 6.30808031,120.44783 C2.21662121,115.529119 1.80072907,110.424611 1.78548472,108.11335 L1.78501097,89.8574219 C1.78501097,88.6977344 1.72611202,88.273011 1.02591659,86.559505 C0.672673451,85.0671665 0.655749303,83.3565743 0.636050135,81.7843397 C0.562048626,76.2540318 0.505004925,71.0676608 0.5,66.2607824 L0.500019086,64.8978523 C0.507017671,58.6002233 0.612509383,53.0328586 0.909607007,49.0055353 C2.02893387,33.8324378 6.78708637,19.3205477 15.1804959,5.46875 Z" stroke="#979797"></path>
  <line x1="0.548713793" y1="83.7138267" x2="497.904641" y2="83.7138267" stroke="#979797"></line>
  <polyline stroke="#979797" points="176.455135 5.43554688 174.554572 22.8502315 88.4875354 22.8502315 78.5461189 38.96875 1.54871379 38.96875"></polyline>
  <polyline stroke="#979797" transform="translate(410.932854, 22.684409) scale(-1, 1) translate(-410.932854, -22.684409)" points="498.000127 5.5000682 496.042632 23.7502315 410.388046 23.7502315 400.494271 39.86875 323.865854 39.86875"></polyline>
  <g class="bm-pockets" transform="translate(8.999855, 20.968750)">
    <g transform="translate(0, 69)">
      <rect data-bm-hold="9" x="154.5" y="0.5" width="37" height="17" rx="8"></rect>
      <rect data-bm-hold="8" x="106.5" y="2.5" width="37" height="17" rx="8"></rect>
      <circle data-bm-hold="7" cx="88" cy="11" r="8.5"></circle>
      <rect data-bm-hold="6" x="0.5" y="2.5" width="68" height="17" rx="8"></rect>
    </g>
    <g>
      <rect data-bm-hold="5" x="156.5" y="29.5" width="37" height="17" rx="8"></rect>
      <rect data-bm-hold="4" x="106.5" y="29.5" width="37" height="17" rx="8"></rect>
      <circle data-bm-hold="3" cx="88" cy="35" r="8.5"></circle>
      <rect data-bm-hold="2" x="0.5" y="29.5" width="68" height="17" rx="8"></rect>
      <rect data-bm-hold="1" x="182.5" y="0.5" width="50" height="17" rx="8"></rect>
      <rect data-bm-hold="21" x="126.5" y="29.5" width="17" height="17" rx="8"></rect>
    </g>
  </g>
  <g class="bm-pockets" transform="translate(207.999855, 49.968750)">
    <rect data-bm-hold="11" x="0.5" y="42.5" width="85" height="17" rx="8"></rect>
    <rect data-bm-hold="10" x="8.5" y="0.5" width="71" height="17" rx="8"></rect>
  </g>
  <g class="bm-pockets" transform="translate(375.499855, 65.468750) scale(-1, 1) translate(-375.499855, -65.468750) translate(258.999855, 20.968750)">
    <g transform="translate(0, 69)">
      <rect data-bm-hold="20" x="0.5" y="2.5" width="68" height="17" rx="8"></rect>
      <circle data-bm-hold="19" cx="88" cy="11" r="8.5"></circle>
      <rect data-bm-hold="18" x="106.5" y="2.5" width="37" height="17" rx="8"></rect>
      <rect data-bm-hold="17" x="154.5" y="0.5" width="37" height="17" rx="8"></rect>
    </g>
    <g>
      <rect data-bm-hold="16" x="0.5" y="29.5" width="68" height="17" rx="8"></rect>
      <circle data-bm-hold="15" cx="88" cy="35" r="8.5"></circle>
      <rect data-bm-hold="14" x="106.5" y="29.5" width="37" height="17" rx="8"></rect>
      <rect data-bm-hold="13" x="156.5" y="29.5" width="37" height="17" rx="8"></rect>
      <rect data-bm-hold="12" x="182.5" y="0.5" width="50" height="17" rx="8"></rect>
      <rect data-bm-hold="22" x="126.5" y="29.5" width="17" height="17" rx="8"></rect>
    </g>
  </g>
  <g class="bm-top" transform="translate(2.246681, 5.435547)">
    <path data-bm-hold="27" d="M481.57285,34.4332038 L491.466625,18.3146846 L495.153071,0 L418.7636,0 C414.400474,8.06838021 411.481933,14.0123385 410.007978,17.8318749 C408.278238,22.0933706 406.790423,27.6271469 405.544535,34.4332038 Z" transform="translate(450.348803, 17.216602) scale(-1, 1) translate(-450.348803, -17.216602)"></path>
    <polygon data-bm-hold="26" points="405.544535 0 321.619173 0.0645213248 323.576396 18.3146846 409.230981 18.3146846"></polygon>
    <polygon data-bm-hold="25" points="321.753174 0.0692569367 174.207543 0.0692569367 173.020663 10.9435573 322.891958 10.9435573"></polygon>
    <polygon data-bm-hold="24" points="174.207543 0.0692569367 89.2045158 0 86.3836286 17.4146846 172.307891 17.4146846"></polygon>
    <path data-bm-hold="23" d="M76.299438,33.5332031 L86.3930664,17.0332031 L89.2045158,0 L12.9404297,0 C9.22607118,6.53593235 6.63191428,11.7136667 5.15795898,15.5332031 C3.68400369,19.3527395 1.96468403,25.3527395 0,33.5332031 Z"></path>
  </g>
  <text fill="#7e6a55" font-family="Helvetica-Bold, Helvetica, sans-serif" font-size="14" font-weight="bold"><tspan x="95" y="44">beastmaker</tspan></text>
  <text fill="#7e6a55" font-family="Helvetica-Bold, Helvetica, sans-serif" font-size="14" font-weight="bold"><tspan x="332" y="44">2000 series</tspan></text>
</g>`;

/**
 * Renders an inline Beastmaker 1000 or 2000 SVG with exact hold(s) highlighted for `holdKeyOrExerciseId`.
 * Pass `{ compact: true }` for a clean mini-board preview on Today session rows.
 */
const HOLD_ID_TO_KEY = {
  '1000': {
    '1': 'deep-edge', '11': 'deep-edge',
    '2': 'front-two-pocket', '10': 'front-two-pocket',
    '3': 'large-edge', '14': 'large-edge',
    '4': 'middle-two-pocket', '13': 'middle-two-pocket',
    '5': 'three-finger-pocket', '12': 'three-finger-pocket',
    '6': 'center-top-edge',
    '7': 'small-edge', '17': 'small-edge',
    '8': 'shallow-two-pocket', '16': 'shallow-two-pocket',
    '9': 'three-finger-small', '15': 'three-finger-small',
    '18': 'jug', '22': 'jug',
    '19': 'sloper-35', '21': 'sloper-35',
    '20': 'sloper-22',
  },
  '2000': {
    '1': 'front-two-pocket', '12': 'front-two-pocket',
    '2': 'large-edge', '16': 'large-edge',
    '3': 'mono-pocket', '15': 'mono-pocket',
    '4': 'middle-two-pocket', '14': 'middle-two-pocket',
    '21': 'middle-two-pocket', '22': 'middle-two-pocket',
    '5': 'three-finger-pocket', '13': 'three-finger-pocket',
    '6': 'small-edge', '20': 'small-edge',
    '7': 'mono-pocket-small', '19': 'mono-pocket-small',
    '8': 'shallow-two-pocket', '18': 'shallow-two-pocket',
    '9': 'three-finger-small', '17': 'three-finger-small',
    '10': 'center-top-edge',
    '11': 'center-bottom-edge',
    '23': 'sloper-45', '27': 'sloper-45',
    '24': 'sloper-35', '26': 'sloper-35',
    '25': 'sloper-22',
  },
};

export function boardGuideSVG(model, holdKeyOrExerciseId = 'large-edge', { compact = false, interactive = false } = {}) {
  const spec = getBoardHoldSpec(model, holdKeyOrExerciseId);
  const is2000 = spec.model === '2000';
  const sw = is2000 ? (compact ? 4.5 : 3.5) : (compact ? 7.5 : 5.5);
  const idToKey = HOLD_ID_TO_KEY[spec.model];
  const body = (is2000 ? BM2000_BODY : BM1000_BODY)
    .replaceAll(/data-bm-hold="(\d+)"/g, (m, id) => {
      const holdKey = Object.hasOwn(idToKey, id) ? idToKey[id] : 'large-edge';
      const holdLabel = Object.hasOwn(BOARD_HOLD_MAP[spec.model], holdKey)
        ? BOARD_HOLD_MAP[spec.model][holdKey].label
        : holdKey;
      const hitAttrs = interactive
        ? ` class="bm-hold-hit" data-hold-id="${id}" data-hold-key="${holdKey}" role="button" tabindex="0" aria-label="Beastmaker ${spec.model}: ${holdLabel}"`
        : '';
      if (spec.primary.includes(id)) {
        return `${m}${hitAttrs} data-hold-role="primary" fill="#10b981" stroke="#064e3b" stroke-width="${sw}"`;
      }
      if (spec.assist.includes(id)) {
        return `${m}${hitAttrs} data-hold-role="assist" fill="#ff6b35" stroke="#7c2d12" stroke-width="${sw}"`;
      }
      return `${m}${hitAttrs}`;
    });

  // Render crisp L / R / 1 / W / A callout markers at verified hold centers on full-size guides.
  const centers = HOLD_CENTERS[spec.model];
  const r = is2000 ? 9.5 : 18;
  const fs = is2000 ? 11 : 21;
  let callouts = '';
  if (!compact) {
    const primaryBadges = spec.primary.map((id, i) => {
      const pt = typeof id === 'string' && Object.hasOwn(centers, id) ? centers[id] : undefined;
      if (!pt) return '';
      const txt = spec.assist.length ? 'W' : (spec.primary.length === 1 ? '1' : (i === 0 ? 'L' : 'R'));
      return `<g class="bm-callout" data-callout-role="primary" pointer-events="none"><circle cx="${pt[0]}" cy="${pt[1]}" r="${r}" fill="#064e3b" stroke="#ffffff" stroke-width="${is2000 ? 1.8 : 3}"/><text x="${pt[0]}" y="${pt[1]}" fill="#ffffff" font-family="ui-monospace,SFMono-Regular,monospace" font-size="${fs}" font-weight="800" text-anchor="middle" dominant-baseline="central">${txt}</text></g>`;
    }).join('');
    const assistBadges = spec.assist.map(id => {
      const pt = typeof id === 'string' && Object.hasOwn(centers, id) ? centers[id] : undefined;
      if (!pt) return '';
      return `<g class="bm-callout" data-callout-role="assist" pointer-events="none"><circle cx="${pt[0]}" cy="${pt[1]}" r="${r}" fill="#9a3412" stroke="#ffffff" stroke-width="${is2000 ? 1.8 : 3}"/><text x="${pt[0]}" y="${pt[1]}" fill="#ffffff" font-family="ui-monospace,SFMono-Regular,monospace" font-size="${fs}" font-weight="800" text-anchor="middle" dominant-baseline="central">A</text></g>`;
    }).join('');
    callouts = primaryBadges + assistBadges;
  }

  return `<svg class="bm-svg${compact ? ' bm-svg-compact' : ''}${interactive ? ' bm-svg-interactive' : ''}" viewBox="${is2000 ? '0 0 500 129' : '0 0 948 243'}" role="${interactive ? 'group' : 'img'}" aria-label="Beastmaker ${spec.model} — ${spec.label}. ${spec.instruction}" data-board-model="${spec.model}" data-hold-key="${spec.holdKey}" data-primary-holds="${spec.primary.join(',')}" data-assist-holds="${spec.assist.join(',')}" xmlns="http://www.w3.org/2000/svg" fill="none" fill-rule="evenodd">
    ${body}
    ${callouts}
  </svg>`;
}
