import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { demoSVG, getDemoMotion } from './demos.mjs';
import { MOTIONS_3D, MOTIONS_3D_VERSION } from './motions3d.mjs';
import { demoMotion3D, mountDemo3D } from './viewer3d.mjs';

const progressions = ['strict-pull-up', 'tempo-push-up', 'split-squat', 'hardstyle-plank'];
const ids = readFileSync(new URL('./motion-ids.txt', import.meta.url), 'utf8')
  .trim().split('\n').map(line => line.split(' — ')[0]);

test('all demos have moving, finite, non-planar joints, including the hand closeup', () => {
  for (const id of new Set([...ids, ...progressions])) {
    const motion = demoMotion3D(id);
    const start = motion.at(0);
    const base = (motion.fingers ? start.flat(2) : start.flat()).map((p, _, pts) => p.map((v, i) => v - pts[0][i]));
    const [, a] = base;
    const volume = (b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    assert.ok(base.some(b => base.some(c => Math.abs(volume(b, c)) > 1)), id);
    const poses = Array.from({ length: 11 }, (_, i) => motion.at(motion.seconds * i / 10));
    assert.ok(poses.flat(Infinity).every(Number.isFinite), id);
    assert.ok(new Set(poses.map(p => JSON.stringify(p))).size > 1, id);
  }
});

test('progressions retain SVG stills and exercise-specific timing and contact points', () => {
  for (const id of progressions) {
    const svg = demoSVG(id);
    assert.match(svg, /data-demo-still/);
    assert.match(svg, /<animate\b/);
  }
  const pull = demoMotion3D('strict-pull-up');
  assert.deepEqual(pull.at(0)[0][2], pull.still[0][2], 'the grip stays on the bar');
  assert.ok(pull.still[0][0][1] > pull.at(0)[0][0][1], 'the body rises');
  const push = demoMotion3D('tempo-push-up');
  assert.deepEqual(push.at(3), push.at(4), 'hold the bottom after a three-second descent');
  assert.deepEqual(push.at(0)[0][2], push.still[0][2], 'the hand stays planted');
  const squat = demoMotion3D('split-squat');
  for (const limb of [1, 3]) assert.deepEqual(squat.at(0)[limb].slice(2), squat.still[limb].slice(2));
  assert.ok(squat.still[3][1][1] < squat.at(0)[3][1][1], 'the back knee descends');
  const plank = demoMotion3D('hardstyle-plank');
  assert.deepEqual(plank.still[0].slice(1), plank.at(0)[0].slice(1), 'the forearm stays planted');
  assert.notDeepEqual(plank.still[1][0], plank.at(0)[1][0], 'the pelvis braces');
});

test('one-shot sequences stop at their last pose, and alternating stretches switch sides', () => {
  const handstand = demoMotion3D('wall-handstand');
  assert.notDeepEqual(handstand.at(0), handstand.at(handstand.seconds));
  assert.deepEqual(handstand.at(handstand.seconds * 3), handstand.at(handstand.seconds));
  const stretch = demoMotion3D('hip-flexor-stretch');
  assert.notDeepEqual(stretch.at(0), stretch.at(stretch.seconds));
  assert.deepEqual(stretch.at(0), stretch.at(stretch.seconds * 2));
});

function harness({ webgl = true, reduce = false } = {}) {
  const draws = [], pending = new Map();
  let camera, center, radii, color, raf = 0;
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true, isContextLost: () => false,
    getError: () => 0, NO_ERROR: 0,
    getUniformLocation: (_, name) => name,
    uniform4f: (_, ...values) => { camera = values; },
    uniform3fv: (name, values) => {
      if (name === 'uCenter') center = values;
      if (name === 'uScale') radii = values;
      if (name === 'uColor') color = values;
    },
    drawArrays: (_, __, vertexCount) => draws.push({ camera, center, radii, color, vertexCount }),
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const preference = new EventTarget();
  preference.matches = reduce;
  const doc = {
    defaultView: {
      matchMedia: () => preference,
      requestAnimationFrame: fn => { pending.set(++raf, fn); return raf; },
      cancelAnimationFrame: id => pending.delete(id),
    },
    createElement: function (tag) {
      const node = Object.assign(new EventTarget(), { ownerDocument: this, tag, childNodes: [], style: {}, attributes: {} });
      node.setAttribute = (name, value) => { node.attributes[name] = value; };
      node.append = (...children) => children.forEach(child => { child.parentNode = node; node.childNodes.push(child); });
      node.replaceChildren = (...children) => {
        for (const child of node.childNodes) child.parentNode = null;
        node.childNodes = [];
        node.append(...children);
      };
      node.getContext = () => webgl ? gl : null;
      return node;
    },
  };
  const container = doc.createElement('div'), svg = doc.createElement('svg');
  container.append(svg);
  const event = (node, type, props = {}) => node.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
  return { container, svg, draws, pending, event, preference, tick(stamp) {
    const callbacks = [...pending.values()];
    pending.clear();
    callbacks.forEach(fn => fn(stamp));
  } };
}

test('unknown IDs and unsupported browsers preserve the existing fallback', () => {
  const { container, svg, pending } = harness({ webgl: false });
  assert.equal(mountDemo3D(container, 'strict-pull-up'), null);
  assert.equal(mountDemo3D(container, 'unknown'), null);
  assert.equal(mountDemo3D(null, 'push-up'), null);
  assert.deepEqual(container.childNodes, [svg]);
  assert.equal(pending.size, 0);
});

test('demoMotion3D and mountDemo3D handle prototype-property keys and nullish/empty IDs safely', () => {
  const { container, svg } = harness({ webgl: true });
  const badKeys = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', null, undefined, ''];
  for (const key of badKeys) {
    assert.equal(demoMotion3D(key), undefined, `expected undefined for ${String(key)}`);
    assert.equal(mountDemo3D(container, key), null, `expected null mount for ${String(key)}`);
  }
  assert.equal(mountDemo3D({}, 'push-up'), null);
  assert.deepEqual(container.childNodes, [svg]);
  assert.equal(({}).polluted, undefined);
});

test('mount draws spatial gear; reduced motion, keyboard, drag, playback and cleanup work', () => {
  const { container, draws, pending, event, preference, tick } = harness({ reduce: true });
  const cleanup = mountDemo3D(container, 'strict-pull-up');
  const [canvas, controls] = container.childNodes[0].childNodes;
  const [orbit, reset, playback] = controls.childNodes;
  assert.match(canvas.attributes['aria-label'], /strict pull up/i);
  assert.equal(orbit.childNodes[0].attributes['aria-label'], 'Orbit left');
  assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) => x === 57 && y > 0 && z !== 0 && radii[1] > 50 && vertexCount === 36));
  assert.equal(playback.textContent, 'Play');
  assert.equal(pending.size, 0);
  const initial = draws.at(-1).camera;
  assert.equal(event(canvas, 'keydown', { key: 'ArrowLeft' }), false);
  assert.notDeepEqual(draws.at(-1).camera, initial);
  event(reset, 'click');
  assert.deepEqual(draws.at(-1).camera, initial);
  event(canvas, 'pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
  event(canvas, 'pointermove', { pointerId: 1, clientX: 45, clientY: 20 });
  assert.notDeepEqual(draws.at(-1).camera, initial);
  event(canvas, 'pointercancel', { pointerId: 1 });
  const lastDraw = draws.length;
  event(canvas, 'pointermove', { pointerId: 1, clientX: 80, clientY: 20 });
  assert.equal(draws.length, lastDraw);
  event(playback, 'click');
  assert.equal(pending.size, 1);
  tick(100);
  tick(150);
  assert.ok(draws.length > lastDraw);
  event(preference, 'change', { matches: true });
  assert.equal(pending.size, 0);
  assert.equal(playback.textContent, 'Play');
  event(preference, 'change', { matches: false });
  assert.equal(pending.size, 0, 'removing the preference must not start motion without a Play click');
  event(playback, 'click');
  assert.equal(pending.size, 1);
  cleanup();
  cleanup();
  assert.equal(pending.size, 0);
  assert.equal(event(canvas, 'keydown', { key: 'ArrowLeft' }), true);
  event(playback, 'click');
  assert.equal(pending.size, 0);
});

test('lost WebGL replaces the viewer with its preserved SVG fallback and respects prefers-reduced-motion', () => {
  for (const reduce of [false, true]) {
    const { container, svg, event, pending } = harness({ reduce });
    const stillNode = { style: {} };
    const animNode = { style: {} };
    svg.querySelector = sel => sel === '[data-demo-still]' ? stillNode : sel === '[data-demo-motion]' ? animNode : null;
    let contextLostSignaled = false;
    container.addEventListener('demo3d-contextlost', () => { contextLostSignaled = true; });
    mountDemo3D(container, 'push-up');
    assert.equal(pending.size, reduce ? 0 : 1);
    event(container.childNodes[0].childNodes[0], 'webglcontextlost');
    assert.equal(pending.size, 0);
    assert.deepEqual(container.childNodes, [svg]);
    assert.equal(contextLostSignaled, true, `demo3d-contextlost event missing for reduce=${reduce}`);
    assert.equal(stillNode.style.display, reduce ? 'inline' : 'none', `still display mismatch for reduce=${reduce}`);
    assert.equal(animNode.style.display, reduce ? 'none' : 'inline', `animated display mismatch for reduce=${reduce}`);
  }
});

test('every motion-ids.txt exercise mounts a valid 3D scene and all Beastmaker hangs draw the 3D board, highlights, and gripDetail', () => {
  const bmIds = [
    'board-hang', 'bm-ramp-hang', 'bm-max-hang', 'bm-density-hang', 'bm-repeaters',
    'bm-min-edge', 'bm-pocket', 'bm-3f-drag', 'bm-sloper-hang', 'bm-front2-pocket',
    'bm-shallow-pocket', 'bm-offset-hang', 'bm-one-arm-hang', 'bm-mono-hang',
    'bm-back2-pocket', 'bm-center-edge',
  ];
  assert.equal(ids.length, 127, 'expected all 127 exercises in motion-ids.txt');
  for (const id of ids) {
    const { container, draws } = harness({ reduce: true });
    const cleanup = mountDemo3D(container, id);
    assert.equal(typeof cleanup, 'function', `mountDemo3D failed for ${id}`);
    assert.ok(draws.length > 0, `no WebGL draw calls for ${id}`);
    if (bmIds.includes(id)) {
      const hasBoard = draws.some(({ radii, vertexCount }) => vertexCount === 36 && radii[0] === 49 && radii[1] === 11);
      assert.ok(hasBoard, `3D Beastmaker board missing for ${id}`);
      const hasOrangeHold = draws.some(({ color, vertexCount }) =>
        vertexCount === 36 && color && color[0] > 0.7 && color[1] < 0.4);
      assert.ok(hasOrangeHold, `Beastmaker hold highlight missing for ${id}`);
      const motion = demoMotion3D(id);
      assert.ok(motion.gripDetail, `gripDetail missing for ${id}`);
      assert.equal(typeof motion.gripDetail.holdType, 'string', id);
      assert.equal(motion.gripDetail.fingerCurl.length, 4, id);
      assert.ok(motion.gripDetail.fingerCurl.every(c => c >= 0 && c <= 1), id);
      assert.equal(typeof motion.gripDetail.thumbPos, 'string', id);
      assert.equal(typeof motion.gripDetail.wristAngle, 'number', id);
      const curlIndicators = draws.filter(({ center, vertexCount }) =>
        vertexCount === 960 && center[2] > 13.5 && center[1] > 125);
      assert.ok(curlIndicators.length >= 4, `finger-curl indicator spheres missing for ${id}`);
    }
    cleanup();
  }
});

test('MOTIONS_3D metadata covers all 114 exercises with distinct frames and mid-cycle fidelity in demoMotion3D', () => {
  assert.equal(typeof MOTIONS_3D_VERSION, 'string');
  assert.ok(MOTIONS_3D_VERSION.length > 0);
  assert.equal(Object.keys(MOTIONS_3D).length, ids.length);

  const unpack = frame => {
    const j = frame.j;
    return [[j[0], j[1], j[2]], [j[6], j[7], j[8], j[9]], [j[3], j[4], j[5]], [j[10], j[11], j[12], j[13]]];
  };
  const closePoints = (a, b, tol = 1e-4) => {
    if (typeof a[0] === 'number') {
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < tol, `expected ${b}, got ${a}`);
    } else {
      assert.equal(a.length, b.length);
      a.forEach((item, i) => closePoints(item, b[i], tol));
    }
  };

  for (const id of ids) {
    const raw = MOTIONS_3D[id];
    assert.ok(raw, `MOTIONS_3D missing ${id}`);
    assert.ok(Array.isArray(raw.times) && raw.times.length >= 2, id);
    assert.ok(Array.isArray(raw.frames) && raw.frames.length === raw.times.length, id);
    assert.equal(raw.times[0], 0, id);
    assert.equal(raw.times.at(-1), 1, id);
    for (let i = 1; i < raw.times.length; i++) {
      assert.ok(raw.times[i] >= raw.times[i - 1], `${id} non-monotonic times`);
    }
    assert.ok(raw.still >= 0 && raw.still < raw.frames.length, id);
    assert.ok(new Set(raw.frames.map(f => JSON.stringify(f))).size > 1, `${id} has no distinct motion frames`);

    const motion = demoMotion3D(id);
    const midIdx = Math.floor(raw.times.length / 2);
    const expectedAtKey = raw.fingers ? raw.frames[midIdx] : unpack(raw.frames[midIdx]);
    closePoints(motion.at(raw.times[midIdx] * raw.seconds), expectedAtKey);

    if (midIdx + 1 < raw.times.length) {
      const t0 = raw.times[midIdx], t1 = raw.times[midIdx + 1];
      const tMid = (t0 + t1) / 2;
      const p0 = raw.fingers ? raw.frames[midIdx] : unpack(raw.frames[midIdx]);
      const p1 = raw.fingers ? raw.frames[midIdx + 1] : unpack(raw.frames[midIdx + 1]);
      const blend = (a, b) => typeof a[0] === 'number'
        ? a.map((v, i) => (v + b[i]) / 2)
        : a.map((v, i) => blend(v, b[i]));
      closePoints(motion.at(tMid * raw.seconds), blend(p0, p1));
    }
  }
});

test('anatomical bone lengths, floor clearance, off-floor Beastmaker hangs, and forearm-release finger drift hold across dense samples and span midpoints for all 114 exercises', () => {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const segPairs = [
    [0, 0, 0, 1], [0, 1, 0, 2],
    [2, 0, 2, 1], [2, 1, 2, 2],
    [1, 0, 1, 1], [1, 1, 1, 2], [1, 2, 1, 3],
    [3, 0, 3, 1], [3, 1, 3, 2], [3, 2, 3, 3],
  ];

  for (const id of ids) {
    const raw = MOTIONS_3D[id];
    const motion = demoMotion3D(id);
    const halfCount = raw.alternate ? 2 : 1;

    if (id === 'forearm-release') {
      const ts = Array.from({ length: 161 }, (_, i) => motion.seconds * i / 160);
      for (let i = 0; i < raw.times.length - 1; i++) {
        ts.push(motion.seconds * (raw.times[i] + raw.times[i + 1]) / 2);
      }
      const samples = ts.map(t => motion.at(t));
      for (let h = 0; h < 2; h++) {
        for (let f = 2; f < 7; f++) {
          for (let j = 0; j < 2; j++) {
            const lens = samples.map(p => dist(p[h][f][j], p[h][f][j + 1]));
            const mean = lens.reduce((s, v) => s + v, 0) / lens.length;
            const drift = (Math.max(...lens) - Math.min(...lens)) / mean;
            assert.ok(drift < 0.08, `forearm-release hand=${h} finger=${f} seg=${j} drift=${drift.toFixed(4)} >= 0.08`);
          }
        }
      }
      continue;
    }

    for (let h = 0; h < halfCount; h++) {
      const offset = h * motion.seconds;
      const ts = Array.from({ length: 120 }, (_, i) => offset + motion.seconds * i / 120);
      if (!raw.alternate) ts.push(motion.seconds);
      for (let i = 0; i < raw.times.length - 1; i++) {
        ts.push(offset + motion.seconds * (raw.times[i] + raw.times[i + 1]) / 2);
      }
      const samples = ts.map(t => motion.at(t));

      for (const [l1, j1, l2, j2] of segPairs) {
        const lens = samples.map(p => dist(p[l1][j1], p[l2][j2]));
        const minLen = Math.min(...lens), maxLen = Math.max(...lens);
        assert.ok(minLen > 1, `${id} collapsed bone [${l1},${j1}]->[${l2},${j2}] minLen=${minLen}`);
        assert.ok(maxLen / minLen < 1.08, `${id} half=${h} bone ratio ${(maxLen / minLen).toFixed(4)} >= 1.08`);
      }

      const minY = Math.min(...samples.flat(2).map(p => p[1]));
      assert.ok(minY >= 0, `${id} half=${h} penetrates floor: minY=${minY.toFixed(2)}`);

      if (id.startsWith('bm-') || id === 'board-hang') {
        const minFootY = Math.min(...samples.flatMap(p => [p[1][2][1], p[1][3][1], p[3][2][1], p[3][3][1]]));
        if (id === 'board-hang' || id === 'bm-ramp-hang') {
          assert.ok(minFootY <= 5, `${id} should remain feet-assisted, got minFootY=${minFootY.toFixed(2)}`);
        } else {
          assert.ok(minFootY > 5, `${id} hanging drill must keep feet off floor, got minFootY=${minFootY.toFixed(2)}`);
        }
      }
    }
  }
});

test('no spine twists, crossed limbs, elbow-in-torso clipping, loop-wrap teleports, or prop/wall penetrations', () => {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const ptSegDist = (p, a, b) => {
    const ab = sub(b, a), ap = sub(p, a);
    const t = Math.max(0, Math.min(1, dot(ap, ab) / (dot(ab, ab) || 1)));
    return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
  };

  for (const id of ids) {
    const raw = MOTIONS_3D[id];
    if (raw.fingers) continue;

    // 1. Loop-wrap continuity for cyclic non-alternating tracks
    if (!raw.once && !raw.alternate) {
      const f0 = raw.frames[0].j, fEnd = raw.frames.at(-1).j;
      let maxDiff = 0;
      for (let i = 0; i < 17; i++) maxDiff = Math.max(maxDiff, dist(f0[i], fEnd[i]));
      assert.ok(maxDiff <= 1.0, `${id} loop-wrap teleport ${maxDiff.toFixed(2)} > 1.0`);
    }

    const tracks = [raw.frames, ...(raw.alternate ? [raw.alternate] : [])];
    for (const tr of tracks) {
      // 2. Torso pelvis-chest length stability and no sudden chestForward flip
      const torsoLens = tr.map(f => dist(f.j[14], f.j[15]));
      const torsoRatio = Math.max(...torsoLens) / Math.min(...torsoLens);
      assert.ok(torsoRatio < 1.08, `${id} pelvis-chest torso ratio ${torsoRatio.toFixed(4)} >= 1.08`);
      for (let i = 1; i < tr.length; i++) {
        const cfDot = dot(tr[i - 1].cf, tr[i].cf);
        assert.ok(cfDot > 0.5, `${id} chestForward sudden flip at frame ${i}: dot=${cfDot.toFixed(3)}`);
      }

      // 3. No unintended crossed legs or crossed arms, and elbows stay clear of torso spine
      for (let i = 0; i < tr.length; i++) {
        const j = tr[i].j;
        const hipVec = sub(j[10], j[6]), ankleVec = sub(j[12], j[8]);
        assert.ok(dot(hipVec, ankleVec) >= -15, `${id} crossed legs at frame ${i}: dot=${dot(hipVec, ankleVec).toFixed(1)}`);
        if (id !== 'pike-shoulder-tap') {
          const shVec = sub(j[3], j[0]), wrVec = sub(j[5], j[2]);
          assert.ok(dot(shVec, wrVec) >= -20, `${id} crossed arms at frame ${i}: dot=${dot(shVec, wrVec).toFixed(1)}`);
        }
        const elbowLDist = ptSegDist(j[1], j[14], j[15]);
        const elbowRDist = ptSegDist(j[4], j[14], j[15]);
        assert.ok(Math.min(elbowLDist, elbowRDist) >= 10.0,
          `${id} elbow clips torso at frame ${i}: minDist=${Math.min(elbowLDist, elbowRDist).toFixed(2)}`);
      }
    }
  }

  // Sagittal pike-push-up keeps chestForward in XY plane (no Z twist)
  for (const f of MOTIONS_3D['pike-push-up'].frames) {
    assert.ok(Math.abs(f.cf[2]) < 0.2, `pike-push-up chestForward Z twist: ${f.cf[2]}`);
  }

  // Prop & wall clearances across dense + midpoint samples
  const sampleDense = id => {
    const raw = MOTIONS_3D[id], m = demoMotion3D(id);
    const halfCount = raw.alternate ? 2 : 1;
    const out = [];
    for (let h = 0; h < halfCount; h++) {
      const off = h * m.seconds;
      const ts = Array.from({ length: 100 }, (_, i) => off + m.seconds * i / 100);
      if (!raw.alternate) ts.push(m.seconds);
      for (let i = 0; i < raw.times.length - 1; i++) ts.push(off + m.seconds * (raw.times[i] + raw.times[i + 1]) / 2);
      out.push(ts.map(t => m.at(t)));
    }
    return out;
  };

  const bssHalves = sampleDense('bulgarian-split-squat');
  bssHalves.forEach((samples, h) => {
    const rearLimb = h === 0 ? 3 : 1;
    const minRearY = Math.min(...samples.map(p => Math.min(p[rearLimb][2][1], p[rearLimb][3][1])));
    assert.ok(minRearY >= 28.5, `bulgarian-split-squat half=${h} rear foot penetrates step box: ${minRearY.toFixed(2)}`);
  });

  for (const wallId of ['wall-handstand', 'wall-hspu']) {
    const raw = MOTIONS_3D[wallId];
    for (let i = 0; i < raw.frames.length; i++) {
      const maxRawX = Math.max(...raw.frames[i].j.map(pt => pt[0]));
      assert.ok(maxRawX <= 48.5, `${wallId} frame ${i} joint penetrates wall x>=49: maxRawX=${maxRawX.toFixed(2)}`);
    }
    const [samples] = sampleDense(wallId);
    const maxLimbX = Math.max(...samples.flat(2).map(pt => pt[0]));
    assert.ok(maxLimbX <= 48.5, `${wallId} limb joint penetrates wall x>=49: maxLimbX=${maxLimbX.toFixed(2)}`);
  }

  {
    const hsRaw = MOTIONS_3D['handstand-step'];
    const hsMotion = demoMotion3D('handstand-step');
    for (let i = 0; i < hsRaw.frames.length; i++) {
      if (hsRaw.times[i] >= 0.75) {
        const ankleLY = hsRaw.frames[i].j[8][1];
        assert.ok(ankleLY <= 45, `handstand-step frame ${i} (t=${hsRaw.times[i]}) ankleL.y=${ankleLY.toFixed(2)} > 45`);
      }
      if (i > 0) {
        const maxStep = Math.max(...hsRaw.frames[i].j.map((pt, ji) => dist(pt, hsRaw.frames[i - 1].j[ji])));
        assert.ok(maxStep < 20, `handstand-step frame ${i} step displacement=${maxStep.toFixed(2)} >= 20`);
      }
    }
    const hsTs = Array.from({ length: 201 }, (_, i) => hsMotion.seconds * i / 200);
    for (let i = 0; i < hsRaw.times.length - 1; i++) {
      hsTs.push(hsMotion.seconds * (hsRaw.times[i] + hsRaw.times[i + 1]) / 2);
    }
    hsTs.sort((a, b) => a - b);
    let prevSample = null;
    for (const t of hsTs) {
      const p = hsMotion.at(t);
      if (t >= 0.75 * hsMotion.seconds) {
        assert.ok(p[1][2][1] <= 45, `handstand-step t=${t.toFixed(3)} ankleL.y=${p[1][2][1].toFixed(2)} > 45`);
      }
      if (prevSample) {
        const maxDenseStep = Math.max(...p.flat(1).map((pt, idx) => dist(pt, prevSample.flat(1)[idx])));
        assert.ok(maxDenseStep < 20, `handstand-step dense step at t=${t.toFixed(3)}=${maxDenseStep.toFixed(2)} >= 20`);
      }
      prevSample = p;
    }
  }

  {
    const [samples] = sampleDense('wall-handstand-shift');
    const minFootZ = Math.min(...samples.flatMap(p => [p[1][2][2], p[1][3][2], p[3][2][2], p[3][3][2]]));
    assert.ok(minFootZ >= -25.5, `wall-handstand-shift foot/toe penetrates back wall z<=-26: minFootZ=${minFootZ.toFixed(2)}`);
  }
});

test('WebGL proxy renders props accurately for pinch blocks, bars, dip bar, walls, and step boxes', () => {
  const mountAndInspect = (id, reduce = true) => {
    const h = harness({ reduce });
    const cleanup = mountDemo3D(h.container, id);
    assert.equal(typeof cleanup, 'function', id);
    return { ...h, cleanup };
  };

  // Pinch block drills: orange box [6, 8.5, 3.4] moves with grip
  for (const id of ['pinch-lift', 'pinch-hold', 'plate-pinch']) {
    const { draws, pending, event, tick, container, cleanup } = mountAndInspect(id, false);
    const blockDraws = list => list.filter(({ radii, color, vertexCount }) =>
      vertexCount === 36 && radii[0] === 6 && radii[1] === 8.5 && radii[2] === 3.4 &&
      color && color[0] > 0.7 && color[1] < 0.4);
    const startBlocks = blockDraws(draws);
    assert.ok(startBlocks.length >= 1, `orange pinch block missing for ${id}`);
    if (id === 'pinch-lift') {
      const startY = startBlocks.at(-1).center[1];
      const before = draws.length;
      for (let stamp = 0; stamp <= 1000; stamp += 100) tick(stamp);
      const laterBlocks = blockDraws(draws.slice(before));
      assert.ok(laterBlocks.length >= 1);
      assert.ok(laterBlocks.at(-1).center[1] > startY + 20, 'pinch-lift should elevate block from floor to standing');
    }
    assert.ok(pending.size >= 0 && container.childNodes.length === 1 && typeof event === 'function');
    cleanup();
  }

  // Pull-up bar variants & bar-dip
  const barVariants = [
    'strict-pull-up', 'scapular-pull-up', 'recruitment-pull', 'lock-off-pull-up',
    'frenchies', 'hanging-knee-to-bar', 'archer-pull-up', 'explosive-pull-up',
    'chin-up', 'alternating-one-arm-hang',
  ];
  for (const id of barVariants) {
    const { draws, cleanup } = mountAndInspect(id);
    const hasUpright = draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && Math.abs(x) === 57 && y > 50 && z === 9 && radii[1] > 50);
    const hasCrossbar = draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && x === 0 && y === 145 && z === 9 && radii[1] >= 57);
    assert.ok(hasUpright && hasCrossbar, `pull-up bar missing for ${id}`);
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('bar-dip');
    const hasDipBar = draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && x === 0 && y === 100 && z === 9 && radii[1] >= 57);
    assert.ok(hasDipBar, 'dip bar crossbar at y=100 missing for bar-dip');
    cleanup();
  }

  // Wall drills
  for (const id of ['wall-handstand', 'wall-hspu']) {
    const { draws, cleanup } = mountAndInspect(id);
    assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && x === 52 && y === 79 && z === 0 && radii[0] === 3 && radii[1] === 79), `side wall missing for ${id}`);
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('wall-handstand-shift');
    assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && x === 0 && y === 81 && z === -29 && radii[0] === 70 && radii[2] === 3), 'back wall missing for wall-handstand-shift');
    cleanup();
  }

  {
    const { draws, cleanup } = mountAndInspect('wall-lat-stretch');
    assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && Math.abs(x) === 46 && y === 79 && z === 0 && radii[0] === 3 && radii[1] === 79), 'side wall missing for wall-lat-stretch');
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('calf-roll');
    assert.ok(draws.some(({ center: [x, y, z], radii, color, vertexCount }) =>
      vertexCount === 960 && x === 34 && y === 5.5 && z === 0 && radii[0] === 5.2 && color && color[0] > 0.7), 'foam roller missing for calf-roll');
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('plate-sit-up');
    assert.ok(draws.some(({ radii, vertexCount }) =>
      vertexCount === 960 && radii[0] === 11 && radii[1] === 2.4 && radii[2] === 11), 'weight plate missing for plate-sit-up');
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('dumbbell-crunch');
    assert.ok(draws.some(({ radii, vertexCount }) =>
      vertexCount === 36 && radii[0] === 4.8 && radii[1] === 4.8 && radii[2] === 3.2), 'dumbbell bells missing for dumbbell-crunch');
    cleanup();
  }

  // Step box drills
  {
    const { draws, cleanup } = mountAndInspect('bulgarian-split-squat');
    assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && x === -44 && y === 14 && z === 0 && radii[0] === 16 && radii[1] === 14), 'step box missing for bulgarian-split-squat');
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('copenhagen-plank');
    assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && Math.abs(x) === 66 && y === 14 && z === 0 && radii[0] === 16 && radii[1] === 14), 'step box missing for copenhagen-plank');
    cleanup();
  }
  {
    const { draws, cleanup } = mountAndInspect('scapular-pull-up');
    assert.ok(draws.some(({ center: [x, y, z], radii, vertexCount }) =>
      vertexCount === 36 && x === 0 && y === 9.5 && z === 8 && radii[0] === 34 && radii[1] === 9.5), 'step box missing for scapular-pull-up');
    cleanup();
  }
});

test('all pull-up bar and dip-bar exercises keep wrists attached <= 1.5u across all keyframes and midpoints', () => {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const barTargets = {
    'scapular-pull-up': [[-28, 145, 9], [28, 145, 9]],
    'strict-pull-up': [[-28, 145, 9], [28, 145, 9]],
    'recruitment-pull': [[-28, 145, 9], [28, 145, 9]],
    'lock-off-pull-up': [[-28, 145, 9], [28, 145, 9]],
    'frenchies': [[-28, 145, 9], [28, 145, 9]],
    'hanging-knee-to-bar': [[-26, 145, 9], [26, 145, 9]],
    'bar-dip': [[-22, 100, 9], [22, 100, 9]],
    'archer-pull-up': [[-40, 145, 9], [40, 145, 9]],
    'explosive-pull-up': [[-28, 145, 9], [28, 145, 9]],
    'chin-up': [[-16, 145, 9], [16, 145, 9]],
  };

  for (const [id, [tL, tR]] of Object.entries(barTargets)) {
    const raw = MOTIONS_3D[id];
    const motion = demoMotion3D(id);
    const halfCount = raw.alternate ? 2 : 1;
    for (let h = 0; h < halfCount; h++) {
      const off = h * motion.seconds;
      for (let i = 0; i <= 120; i++) {
        const p = motion.at(off + (motion.seconds * i) / 120);
        const dL = dist(p[0][2], tL);
        const dR = dist(p[2][2], tR);
        assert.ok(dL <= 1.5 && dR <= 1.5, `${id} half=${h} sample=${i} wrist detached from bar: dL=${dL.toFixed(2)}, dR=${dR.toFixed(2)}`);
      }
    }
  }

  for (const f of MOTIONS_3D['bar-dip'].frames) {
    assert.ok(f.j[14][2] <= -4 && f.j[15][2] <= -4, `bar-dip torso intersects bar z=9: pelvisZ=${f.j[14][2]}, chestZ=${f.j[15][2]}`);
  }

  {
    const aoa = demoMotion3D('alternating-one-arm-hang');
    let minFreeHandY = Infinity;
    for (let i = 0; i <= 120; i++) {
      const p = aoa.at((aoa.seconds * i) / 120);
      const dL = dist(p[0][2], [-22, 145, 9]);
      const dR = dist(p[2][2], [22, 145, 9]);
      assert.ok(Math.min(dL, dR) <= 1.5, `alternating-one-arm-hang sample=${i} no hand on bar: dL=${dL.toFixed(2)}, dR=${dR.toFixed(2)}`);
      minFreeHandY = Math.min(minFreeHandY, p[0][2][1], p[2][2][1]);
    }
    assert.ok(minFreeHandY < 70, `alternating-one-arm-hang free hand did not drop below shoulder height: minY=${minFreeHandY.toFixed(1)}`);
  }
});

test('M1 guardrails: Beastmaker front-side orientation & rail/holds/ramp/camera, bar-dip, scapular-pull-up, hanging-knee-to-bar, and archer-pull-up', () => {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const angleDeg = (a, b, c) => {
    const u = sub(a, b), v = sub(c, b);
    const cos = dot(u, v) / (Math.hypot(...u) * Math.hypot(...v));
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  };

  // 1. All 16 Beastmaker exercises: front-side pelvis/chest/head (z > 14.2), facing -Z (cf[2] < -0.5),
  //    wrists on front side (z > 13.5), non-crossed arms, recessed rail (z <= 13.5), oblique initialYaw
  const bmIds = ids.filter(id => id === 'board-hang' || id.startsWith('bm-'));
  assert.equal(bmIds.length, 16);
  for (const id of bmIds) {
    const raw = MOTIONS_3D[id];
    for (const tr of [raw.frames, ...(raw.alternate ? [raw.alternate] : [])]) {
      for (let i = 0; i < tr.length; i++) {
        const f = tr[i];
        assert.ok(f.j[14][2] > 14.2, `${id} frame ${i} pelvis behind/in board: z=${f.j[14][2]}`);
        assert.ok(f.j[15][2] > 14.2, `${id} frame ${i} chest behind/in board: z=${f.j[15][2]}`);
        assert.ok(f.j[16][2] > 14.2, `${id} frame ${i} head behind/in board: z=${f.j[16][2]}`);
        assert.ok(f.cf[2] < -0.5, `${id} frame ${i} not facing -Z toward board: cf[2]=${f.cf[2]}`);
        assert.ok(f.j[2][2] > 13.5 && f.j[5][2] > 13.5, `${id} frame ${i} wrists behind board: z=${f.j[2][2]}, ${f.j[5][2]}`);
        const shVec = sub(f.j[3], f.j[0]), wrVec = sub(f.j[5], f.j[2]);
        assert.ok(dot(shVec, wrVec) >= -20, `${id} frame ${i} crossed arms: dot=${dot(shVec, wrVec).toFixed(1)}`);
      }
    }
    const { container, draws } = harness({ reduce: true });
    const cleanup = mountDemo3D(container, id);
    const railDraw = draws.find(({ radii, vertexCount }) => vertexCount === 36 && radii[0] === 40 && radii[1] === 2);
    assert.ok(railDraw, `${id} lower Beastmaker rail missing`);
    assert.ok(railDraw.center[2] + railDraw.radii[2] <= 13.5, `${id} rail protrudes past front face: ${railDraw.center[2] + railDraw.radii[2]}`);
    const cam = draws.at(-1).camera;
    assert.ok(Math.abs(Math.atan2(cam[0], cam[1])) >= 0.7, `${id} initialYaw not oblique: ${Math.atan2(cam[0], cam[1]).toFixed(2)}`);
    cleanup();
  }

  // Beastmaker alignment & ramp specifics
  for (const id of ['board-hang', 'bm-max-hang', 'bm-repeaters']) {
    const f = MOTIONS_3D[id].frames[MOTIONS_3D[id].still];
    assert.ok(Math.abs(f.j[2][1] - 142) <= 0.5 && Math.abs(f.j[5][1] - 142) <= 0.5, `${id} wrists not aligned to y=142`);
  }
  for (const f of MOTIONS_3D['bm-sloper-hang'].frames) {
    assert.ok(f.j[2][2] >= 14.2 && f.j[5][2] >= 14.2, `bm-sloper-hang hands inside slab: z=${f.j[2][2]}, ${f.j[5][2]}`);
    assert.ok(f.j[2][1] >= 153 && f.j[5][1] >= 153, `bm-sloper-hang hands below sloper: y=${f.j[2][1]}, ${f.j[5][1]}`);
  }
  {
    const rmp = MOTIONS_3D['bm-ramp-hang'];
    const f0 = rmp.frames[0], fStill = rmp.frames[rmp.still];
    assert.ok(fStill.j[14][1] < f0.j[14][1] - 3, 'bm-ramp-hang hips should lower as load transfers');
    assert.ok(fStill.j[8][1] > f0.j[8][1] + 4, 'bm-ramp-hang heels should lift onto toes');
  }

  // 2. bar-dip: top elbows straight (>=165 deg), bottom shoulders below elbow height
  {
    const dip = demoMotion3D('bar-dip');
    const top = dip.at(0);
    assert.ok(angleDeg(top[0][0], top[0][1], top[0][2]) >= 165, 'bar-dip top left elbow not straight');
    assert.ok(angleDeg(top[2][0], top[2][1], top[2][2]) >= 165, 'bar-dip top right elbow not straight');
    const bot = dip.still;
    assert.ok(bot[0][0][1] < bot[0][1][1] && bot[2][0][1] < bot[2][1][1],
      `bar-dip bottom shoulders (${bot[0][0][1]}) must be below elbows (${bot[0][1][1]})`);
  }

  // 3. scapular-pull-up: straight elbows (<=15 deg bend -> >=165 deg), toes on step box, scapular chest rise
  {
    const spu = demoMotion3D('scapular-pull-up');
    const spuRaw = MOTIONS_3D['scapular-pull-up'];
    for (let i = 0; i <= 120; i++) {
      const p = spu.at((spu.seconds * i) / 120);
      assert.ok(angleDeg(p[0][0], p[0][1], p[0][2]) >= 165, `scapular-pull-up sample ${i} left elbow bent > 15 deg`);
      assert.ok(angleDeg(p[2][0], p[2][1], p[2][2]) >= 165, `scapular-pull-up sample ${i} right elbow bent > 15 deg`);
      for (const legIdx of [1, 3]) {
        const toe = p[legIdx][3];
        assert.ok(toe[1] >= 18.5 && toe[1] <= 24.5, `scapular-pull-up toe Y=${toe[1]} off step box top (y=19)`);
        assert.ok(toe[2] >= -10 && toe[2] <= 26 && Math.abs(toe[0]) <= 30, `scapular-pull-up toe XZ=[${toe[0]},${toe[2]}] outside step box`);
      }
    }
    const chestYs = spuRaw.frames.map(f => f.j[15][1]);
    assert.ok(Math.max(...chestYs) - Math.min(...chestYs) >= 4.0, 'scapular-pull-up must show scapular chest travel');
  }

  // 4. hanging-knee-to-bar: knees rise cleanly near bar (y >= 128)
  {
    const hkt = demoMotion3D('hanging-knee-to-bar');
    const maxKneeY = Math.max(hkt.still[1][1][1], hkt.still[3][1][1]);
    assert.ok(maxKneeY >= 128, `hanging-knee-to-bar peak knee Y=${maxKneeY} < 128`);
  }

  // 5. archer-pull-up: opposite arm remains straight (>=165 deg) throughout both halves
  {
    const ap = demoMotion3D('archer-pull-up');
    for (let h = 0; h < 2; h++) {
      const off = h * ap.seconds;
      const straightLimb = h === 0 ? 2 : 0;
      for (let i = 0; i <= 120; i++) {
        const p = ap.at(off + (ap.seconds * i) / 120);
        const deg = angleDeg(p[straightLimb][0], p[straightLimb][1], p[straightLimb][2]);
        assert.ok(deg >= 165, `archer-pull-up half=${h} sample=${i} straight arm bent to ${deg.toFixed(1)} deg`);
      }
    }
  }

  // 6. M1 Iteration 2 guardrails:
  //    (a) All 16 Beastmaker exercises keep elbows on front side (z >= 14.2) with zero forearm-slab penetration
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const id of bmIds) {
    const raw = MOTIONS_3D[id];
    const m = demoMotion3D(id);
    const halfCount = raw.alternate ? 2 : 1;
    for (let h = 0; h < halfCount; h++) {
      const off = h * m.seconds;
      const w0L = m.at(off)[0][2];
      const w0R = m.at(off)[2][2];
      const steps = raw.alternate ? 119 : 120;
      for (let i = 0; i <= steps; i++) {
        const p = m.at(off + (m.seconds * i) / 120);
        assert.ok(p[0][1][2] >= 14.2 && p[2][1][2] >= 14.2,
          `${id} half=${h} sample=${i} elbow behind board front face z=14.2: elbZ=${p[0][1][2].toFixed(2)}, ${p[2][1][2].toFixed(2)}`);
        for (const armIdx of [0, 2]) {
          const elb = p[armIdx][1], wr = p[armIdx][2];
          for (let s = 0; s <= 20; s++) {
            const u = s / 20;
            const pt = [elb[0] * (1 - u) + wr[0] * u, elb[1] * (1 - u) + wr[1] * u, elb[2] * (1 - u) + wr[2] * u];
            const insideSlab = Math.abs(pt[0]) <= 49 && pt[1] >= 133 && pt[1] <= 155 && pt[2] >= 3.8 && pt[2] <= 14.2;
            assert.ok(!insideSlab, `${id} half=${h} sample=${i} forearm penetrates slab at [${pt.map(v => v.toFixed(2))}]`);
          }
        }
        if (id === 'bm-ramp-hang') {
          const drift = Math.max(dist(p[0][2], w0L), dist(p[2][2], w0R));
          assert.ok(drift <= 1.5, `bm-ramp-hang sample=${i} wrist drift=${drift.toFixed(2)} > 1.5`);
          assert.ok(p[1][3][1] >= 3.5 && p[3][3][1] >= 3.5, `bm-ramp-hang sample=${i} toeY < 3.5`);
        }
      }
    }
    // Curl indicators sit cleanly proud of z=14.2 board front face
    const { container, draws } = harness({ reduce: true });
    const cleanup = mountDemo3D(container, id);
    const curlIndicators = draws.filter(({ center, radii, vertexCount }) =>
      vertexCount === 960 && radii[0] === 0.9 && radii[2] === 0.9 && center[2] > 13.5 && center[1] > 125);
    assert.ok(curlIndicators.length >= 4, `${id} missing curl indicators`);
    for (const c of curlIndicators) {
      assert.ok(c.center[2] - c.radii[2] >= 14.15, `${id} curl indicator embeds in slab: zMin=${(c.center[2] - c.radii[2]).toFixed(2)}`);
    }
    cleanup();
  }

  //    (b) Pull-up bar exercises maintain head ellipsoid [8.6, 11.0, 9.1] clearance outside bar [y=145, z=9, r=2.8]
  const headClearIds = [
    'scapular-pull-up', 'strict-pull-up', 'recruitment-pull', 'lock-off-pull-up',
    'frenchies', 'hanging-knee-to-bar', 'archer-pull-up', 'explosive-pull-up',
    'chin-up', 'alternating-one-arm-hang',
  ];
  for (const id of headClearIds) {
    const raw = MOTIONS_3D[id];
    for (const tr of [raw.frames, ...(raw.alternate ? [raw.alternate] : [])]) {
      for (let i = 0; i <= 120; i++) {
        const t = i / 120;
        let k = raw.times.findIndex(x => x > t);
        if (k <= 0) k = k === 0 ? 1 : raw.times.length - 1;
        const span = raw.times[k] - raw.times[k - 1];
        const w = span > 0 ? Math.max(0, Math.min(1, (t - raw.times[k - 1]) / span)) : 0;
        const head = [0, 1, 2].map(a => tr[k - 1].j[16][a] * (1 - w) + tr[k].j[16][a] * w);
        const boxDy = Math.max(0, Math.abs(head[1] - 145) - 2.8);
        const boxDz = Math.max(0, Math.abs(head[2] - 9) - 2.8);
        const normE = Math.hypot(boxDy / 11.0, boxDz / 9.1);
        assert.ok(normE >= 1.0, `${id} sample=${i} head penetrates bar: head=${head.map(v => v.toFixed(1))}, normE=${normE.toFixed(3)}`);
      }
    }
  }

  //    (c) bm-offset-hang alternate half flips orange hold to x=+28, y=136 and sage hold to x=-28, y=145
  {
    const { container, draws, tick, cleanup } = (() => {
      const h = harness({ reduce: false });
      const c = mountDemo3D(h.container, 'bm-offset-hang');
      return { ...h, cleanup: c };
    })();
    const before = draws.length;
    for (let stamp = 0; stamp <= 5000; stamp += 100) tick(stamp);
    const altDraws = draws.slice(before);
    const orangeAlt = altDraws.filter(({ color, vertexCount }) =>
      vertexCount === 36 && color && color[0] > 0.7 && color[1] < 0.4).at(-1);
    const sageAlt = altDraws.filter(({ color, vertexCount }) =>
      vertexCount === 36 && color && Math.abs(color[0] - 0.38) < 0.05 && Math.abs(color[1] - 0.53) < 0.05).at(-1);
    assert.ok(orangeAlt && orangeAlt.center[0] === 28 && orangeAlt.center[1] === 136,
      `bm-offset-hang alternate orange hold not flipped: ${JSON.stringify(orangeAlt?.center)}`);
    assert.ok(sageAlt && sageAlt.center[0] === -28 && sageAlt.center[1] === 145,
      `bm-offset-hang alternate sage hold not flipped: ${JSON.stringify(sageAlt?.center)}`);
    const altCurls = altDraws.slice(-60).filter(({ center, radii, vertexCount }) =>
      vertexCount === 960 && radii[0] === 0.9 && radii[2] === 0.9 && center[2] > 13.5 && center[1] > 125);
    assert.ok(altCurls.length >= 4 && altCurls.every(c => c.center[0] > 20),
      'bm-offset-hang alternate curl indicators must move to +28 active hold');
    cleanup();
  }
});

test('M2.1 guardrails: zero backward knee hyperextension, lateral splay bounds, toe clearance, and Named Defect 1 push-up/plank/climber invariants', () => {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = v => {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  };
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const ang = (a, b) => Math.acos(clamp(dot(a, b), -1, 1)) * 180 / Math.PI;

  const strictSagittalIds = new Set([
    'prone-w-pull', 'prone-t-raise', 'scapular-push-up', 'push-up', 'tempo-push-up',
    'pseudo-planche-push-up', 'forearm-plank', 'hardstyle-plank',
    'slow-mountain-climber', 'mountain-climber-sprint', 'bird-dog', 'pistol-squat',
  ]);
  const defect1Ids = new Set([
    'scapular-push-up', 'push-up', 'tempo-push-up', 'archer-push-up', 'pseudo-planche-push-up',
    'forearm-plank', 'hardstyle-plank', 'burpee', 'sprawl-jump', 'step-back-burpee',
    'slow-mountain-climber', 'mountain-climber-sprint',
  ]);
  const headClearIds = new Set([
    'push-up', 'tempo-push-up', 'archer-push-up', 'pseudo-planche-push-up', 'burpee',
  ]);

  const lerpJ = (j0, j1, w) => j0.map((p, idx) => [
    p[0] + (j1[idx][0] - p[0]) * w,
    p[1] + (j1[idx][1] - p[1]) * w,
    p[2] + (j1[idx][2] - p[2]) * w,
  ]);

  const evalTrackAt = (raw, tr, u) => {
    const times = raw.times;
    if (u <= times[0]) return tr[0].j;
    if (u >= times.at(-1)) return tr.at(-1).j;
    let k = times.findIndex(x => x > u);
    if (k <= 0) k = 1;
    const span = times[k] - times[k - 1];
    const w = span > 0 ? Math.max(0, Math.min(1, (u - times[k - 1]) / span)) : 0;
    return lerpJ(tr[k - 1].j, tr[k].j, w);
  };

  const sampleMotion = id => {
    const raw = MOTIONS_3D[id];
    const tracks = [raw.frames, ...(raw.alternate ? [raw.alternate] : [])];
    const out = [];
    for (let h = 0; h < tracks.length; h++) {
      const ts = Array.from({ length: 120 }, (_, i) => i / 120);
      if (!raw.alternate) ts.push(1);
      for (let i = 0; i < raw.times.length - 1; i++) ts.push((raw.times[i] + raw.times[i + 1]) / 2);
      for (const u of ts) out.push({ half: h, t: u, j: evalTrackAt(raw, tracks[h], u) });
    }
    return out;
  };

  for (const id of ids) {
    const raw = MOTIONS_3D[id];
    if (raw.fingers) continue;
    const samples = sampleMotion(id);
    let minToeY = Infinity;
    let minHandY = Infinity;
    let minWristY = Infinity;
    let minHeadY = Infinity;
    let maxSplay = 0;
    let maxStraightSplay = 0;
    let maxElbow = 0;
    let minChestY = Infinity, maxChestY = -Infinity;
    let minOffArmElbow = Infinity;

    for (const s of samples) {
      const j = s.j;
      const shL = j[0], elL = j[1], wrL = j[2];
      const shR = j[3], elR = j[4], wrR = j[5];
      const hipL = j[6], knL = j[7], anL = j[8], toeL = j[9];
      const hipR = j[10], knR = j[11], anR = j[12], toeR = j[13];
      const chest = j[15], head = j[16];

      const hipLat = unit(sub(hipR, hipL));
      const TL = unit(sub(knL, hipL)), SL = unit(sub(anL, knL));
      const TR = unit(sub(knR, hipR)), SR = unit(sub(anR, knR));
      const flexL = ang(TL, SL), flexR = ang(TR, SR);
      const sinL = dot(cross(TL, SL), hipLat), sinR = dot(cross(TR, SR), hipLat);

      if (flexL >= 12) assert.ok(sinL >= -0.12, `${id} half=${s.half} t=${s.t.toFixed(3)} L hyperextension sin=${sinL.toFixed(3)} flex=${flexL.toFixed(1)}`);
      if (flexR >= 12) assert.ok(sinR >= -0.12, `${id} half=${s.half} t=${s.t.toFixed(3)} R hyperextension sin=${sinR.toFixed(3)} flex=${flexR.toFixed(1)}`);

      const haL = unit(sub(anL, hipL)), khL = sub(knL, hipL);
      const splayL = Math.abs(dot(sub(khL, scale(haL, dot(khL, haL))), hipLat));
      const haR = unit(sub(anR, hipR)), khR = sub(knR, hipR);
      const splayR = Math.abs(dot(sub(khR, scale(haR, dot(khR, haR))), hipLat));
      maxSplay = Math.max(maxSplay, splayL, splayR);
      if (Math.max(flexL, flexR) <= 25) maxStraightSplay = Math.max(maxStraightSplay, splayL, splayR);

      minToeY = Math.min(minToeY, toeL[1], toeR[1]);
      const wy = Math.min(wrL[1], wrR[1]);
      minHandY = Math.min(minHandY, wy);
      minWristY = Math.min(minWristY, wrL[1], wrR[1]);
      minHeadY = Math.min(minHeadY, head[1]);
      minChestY = Math.min(minChestY, chest[1]);
      maxChestY = Math.max(maxChestY, chest[1]);

      const elbL = ang(unit(sub(elL, shL)), unit(sub(wrL, elL)));
      const elbR = ang(unit(sub(elR, shR)), unit(sub(wrR, elR)));
      maxElbow = Math.max(maxElbow, elbL, elbR);
      if (Math.max(elbL, elbR) >= 45) minOffArmElbow = Math.min(minOffArmElbow, Math.min(elbL, elbR));
    }

    assert.ok(maxSplay <= 10.0, `${id} lateral knee splay ${maxSplay.toFixed(2)} > 10.0`);
    if (strictSagittalIds.has(id)) {
      assert.ok(maxStraightSplay <= 6.0, `${id} straight-leg lateral splay ${maxStraightSplay.toFixed(2)} > 6.0`);
    }
    assert.ok(minToeY >= 2.0, `${id} toe clearance minToeY=${minToeY.toFixed(2)} < 2.0`);

    if (defect1Ids.has(id)) {
      assert.ok(minHandY <= 5.5, `${id} floor hand grounding minHandY=${minHandY.toFixed(2)} > 5.5`);
      assert.ok(minWristY >= 3.5, `${id} wrist floor clip minWristY=${minWristY.toFixed(2)} < 3.5`);
    }
    if (headClearIds.has(id)) {
      assert.ok(minHeadY >= 11.0, `${id} head floor clip minHeadY=${minHeadY.toFixed(2)} < 11.0`);
    }
    if (id === 'scapular-push-up') {
      assert.ok(maxElbow <= 15.0, `scapular-push-up elbow bent ${maxElbow.toFixed(1)}° > 15°`);
      assert.ok(maxChestY - minChestY >= 4.0, `scapular-push-up chest excursion ${(maxChestY - minChestY).toFixed(2)} < 4.0`);
    }
    if (id === 'archer-push-up') {
      assert.ok(minOffArmElbow <= 15.0, `archer-push-up off-arm elbow at peak ${minOffArmElbow.toFixed(1)}° > 15°`);
    }
  }

  // 2D SVG scapular-push-up knee alignment & straight elbows
  const spu2d = getDemoMotion('scapular-push-up');
  assert.ok(spu2d && spu2d.frames.length >= 4);
  for (let fi = 0; fi < spu2d.frames.length; fi++) {
    const [arm, leg] = spu2d.frames[fi];
    const [sh, el, wr] = arm;
    const [hip, knee, ankle] = leg;
    const yLine = hip[1] + (ankle[1] - hip[1]) * ((knee[0] - hip[0]) / (ankle[0] - hip[0]));
    assert.ok(knee[1] >= yLine - 0.5, `2D scapular-push-up frame ${fi} backward knee: kneeY=${knee[1]} < yLine=${yLine.toFixed(2)}`);
    const u1 = [el[0] - sh[0], el[1] - sh[1]], u2 = [wr[0] - el[0], wr[1] - el[1]];
    const elbDeg = Math.acos(clamp((u1[0] * u2[0] + u1[1] * u2[1]) / (Math.hypot(...u1) * Math.hypot(...u2)), -1, 1)) * 180 / Math.PI;
    assert.ok(elbDeg <= 15.0, `2D scapular-push-up frame ${fi} elbow=${elbDeg.toFixed(1)}° > 15°`);
  }
});

test('M2.2 guardrails: prone, wall/pike grounding, wall-hspu head clearance, plank/open-book/v-up/l-sit/pistol cues', () => {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = v => {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  };
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180 / Math.PI;
  const kneeFlexL = j => ang(unit(sub(j[7], j[6])), unit(sub(j[8], j[7])));
  const kneeFlexR = j => ang(unit(sub(j[11], j[10])), unit(sub(j[12], j[11])));

  const framesOf = id => {
    const raw = MOTIONS_3D[id];
    return raw.times.map((t, i) => ({ t, j: raw.frames[i].j }));
  };

  for (const id of ['prone-w-pull', 'prone-t-raise']) {
    const maxK = Math.max(...framesOf(id).flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    assert.ok(maxK <= 15.0, `${id} maxKneeFlex=${maxK.toFixed(1)}° > 15°`);
  }

  {
    const fs = framesOf('wall-hspu');
    const minHeadY = Math.min(...fs.map(f => f.j[16][1]));
    const maxX = Math.max(...fs.flatMap(f => f.j.map(p => p[0])));
    const maxInvK = Math.max(...fs.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    assert.ok(minHeadY >= 12.0, `wall-hspu minHeadY=${minHeadY.toFixed(2)} < 12.0`);
    assert.ok(maxX <= 48.5, `wall-hspu penetrates wall maxX=${maxX.toFixed(2)} > 48.5`);
    assert.ok(maxInvK <= 15.0, `wall-hspu maxInvKneeFlex=${maxInvK.toFixed(1)}° > 15°`);
    const stillJ = MOTIONS_3D['wall-hspu'].frames[MOTIONS_3D['wall-hspu'].still].j;
    assert.ok(stillJ[16][0] > stillJ[2][0], `wall-hspu still tripod head.x=${stillJ[16][0]} <= hand.x=${stillJ[2][0]}`);
  }

  {
    const whs = framesOf('wall-handstand').filter(f => f.t <= 0.51);
    const maxK = Math.max(...whs.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    assert.ok(maxK <= 15.0, `wall-handstand hold maxInvKneeFlex=${maxK.toFixed(1)}° > 15°`);
    const hs = framesOf('handstand-step').filter(f => f.t <= 0.485);
    const maxHK = Math.max(...hs.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    assert.ok(maxHK <= 15.0, `handstand-step walk maxInvKneeFlex=${maxHK.toFixed(1)}° > 15°`);
    const whss = framesOf('wall-handstand-shift');
    const maxSK = Math.max(...whss.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    const minZ = Math.min(...whss.flatMap(f => f.j.map(p => p[2])));
    assert.ok(maxSK <= 15.0, `wall-handstand-shift maxInvKneeFlex=${maxSK.toFixed(1)}° > 15°`);
    assert.ok(minZ >= -25.5, `wall-handstand-shift penetrates wall minZ=${minZ.toFixed(2)} < -25.5`);
  }

  for (const id of ['pike-push-up', 'pike-shoulder-tap']) {
    const fs = framesOf(id);
    const minHy = Math.min(...fs.map(f => Math.min(f.j[2][1], f.j[5][1])));
    const minFy = Math.min(...fs.map(f => Math.min(f.j[8][1], f.j[12][1])));
    const maxFy = Math.max(...fs.map(f => Math.max(f.j[8][1], f.j[12][1])));
    const minHeadY = Math.min(...fs.map(f => f.j[16][1]));
    assert.ok(minHy <= 8.0 && minFy <= 8.0 && maxFy <= 8.0, `${id} not grounded: minHy=${minHy.toFixed(2)} minFy=${minFy.toFixed(2)} maxFy=${maxFy.toFixed(2)}`);
    assert.ok(minHeadY >= 12.0, `${id} head clip minHeadY=${minHeadY.toFixed(2)} < 12.0`);
  }

  {
    const maxSP = Math.max(...framesOf('side-plank').flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    assert.ok(maxSP <= 20.0, `side-plank maxKneeFlex=${maxSP.toFixed(1)}° > 20°`);
    const cp = framesOf('copenhagen-plank');
    const maxCP = Math.max(...cp.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    const maxFy = Math.max(...cp.map(f => Math.max(f.j[8][1], f.j[12][1])));
    const minFy = Math.min(...cp.map(f => Math.min(f.j[8][1], f.j[12][1])));
    assert.ok(maxCP <= 25.0, `copenhagen-plank maxKneeFlex=${maxCP.toFixed(1)}° > 25°`);
    assert.ok(maxFy >= 27.5 && minFy >= 8.0, `copenhagen-plank foot heights invalid: maxFy=${maxFy.toFixed(2)}, minFy=${minFy.toFixed(2)}`);
  }

  {
    const ob = framesOf('open-book');
    for (const f of ob) {
      for (const [h, k, a] of [[6, 7, 8], [10, 11, 12]]) {
        assert.ok(f.j[k][2] - f.j[h][2] >= 4.0, `open-book kneeZ-hipZ=${(f.j[k][2] - f.j[h][2]).toFixed(2)} < 4.0`);
        assert.ok(f.j[a][2] - f.j[k][2] <= -2.0, `open-book ankleZ-kneeZ=${(f.j[a][2] - f.j[k][2]).toFixed(2)} > -2.0`);
      }
    }
    const minElbLY = Math.min(...ob.map(f => f.j[1][1]));
    assert.ok(minElbLY <= 10.0, `open-book bottom elbow floating minElbLY=${minElbLY.toFixed(2)} > 10.0`);
  }

  {
    const vu = framesOf('v-up');
    const maxVK = Math.max(...vu.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    const minReach = Math.min(...vu.map(f => Math.min(dist(f.j[2], f.j[9]), dist(f.j[5], f.j[13]))));
    assert.ok(maxVK <= 15.0, `v-up maxKneeFlex=${maxVK.toFixed(1)}° > 15°`);
    assert.ok(minReach <= 18.0, `v-up toe reach minDist=${minReach.toFixed(2)} > 18.0`);
  }

  {
    const ls = framesOf('l-sit-hold');
    const maxLK = Math.max(...ls.flatMap(f => [kneeFlexL(f.j), kneeFlexR(f.j)]));
    const minFy = Math.min(...ls.map(f => Math.min(f.j[8][1], f.j[12][1])));
    const maxMinWy = Math.max(...ls.map(f => Math.min(f.j[2][1], f.j[5][1])));
    assert.ok(maxLK <= 15.0, `l-sit-hold maxKneeFlex=${maxLK.toFixed(1)}° > 15°`);
    assert.ok(minFy >= 8.0, `l-sit-hold minFootY=${minFy.toFixed(2)} < 8.0`);
    assert.ok(maxMinWy <= 6.0, `l-sit-hold hands lifted maxMinWy=${maxMinWy.toFixed(2)} > 6.0`);
  }

  {
    const sha = framesOf('side-lying-hip-abduction');
    const maxTopK = Math.max(...sha.map(f => kneeFlexR(f.j)));
    assert.ok(maxTopK <= 15.0, `side-lying-hip-abduction top leg maxKneeFlex=${maxTopK.toFixed(1)}° > 15°`);
  }
});

test('M2 Iteration 2 guardrails: copenhagen step-box clearance, elbow/wrist/ankle mat contact, bird-dog palm contact, and 2D SVG knees', () => {
  const lerpJ = (j0, j1, w) => j0.map((p, idx) => [
    p[0] + (j1[idx][0] - p[0]) * w,
    p[1] + (j1[idx][1] - p[1]) * w,
    p[2] + (j1[idx][2] - p[2]) * w,
  ]);
  const evalTrackAt = (raw, tr, u) => {
    const times = raw.times;
    if (u <= times[0]) return tr[0].j;
    if (u >= times.at(-1)) return tr.at(-1).j;
    let k = times.findIndex(x => x > u);
    if (k <= 0) k = 1;
    const span = times[k] - times[k - 1];
    const w = span > 0 ? Math.max(0, Math.min(1, (u - times[k - 1]) / span)) : 0;
    return lerpJ(tr[k - 1].j, tr[k].j, w);
  };
  const denseSamples = id => {
    const raw = MOTIONS_3D[id];
    const tracks = [raw.frames, ...(raw.alternate ? [raw.alternate] : [])];
    const out = [];
    for (let h = 0; h < tracks.length; h++) {
      for (let i = 0; i <= 240; i++) {
        const u = i / 240;
        out.push({ half: h, t: u, j: evalTrackAt(raw, tracks[h], u) });
      }
      for (let fi = 0; fi < tracks[h].length; fi++) {
        out.push({ half: h, t: raw.times[fi], j: tracks[h][fi].j });
      }
    }
    return out;
  };

  const segBoxDist = (a, b, bmin, bmax) => {
    const ptDist = p => {
      const cx = Math.max(bmin[0], Math.min(bmax[0], p[0]));
      const cy = Math.max(bmin[1], Math.min(bmax[1], p[1]));
      const cz = Math.max(bmin[2], Math.min(bmax[2], p[2]));
      return Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz);
    };
    let best = Infinity, bestT = 0;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const d = ptDist([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      if (d < best) { best = d; bestT = t; }
    }
    let lo = Math.max(0, bestT - 1 / 40), hi = Math.min(1, bestT + 1 / 40);
    for (let i = 0; i < 30; i++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      const d1 = ptDist([a[0] + (b[0] - a[0]) * m1, a[1] + (b[1] - a[1]) * m1, a[2] + (b[2] - a[2]) * m1]);
      const d2 = ptDist([a[0] + (b[0] - a[0]) * m2, a[1] + (b[1] - a[1]) * m2, a[2] + (b[2] - a[2]) * m2]);
      if (d1 < d2) hi = m2; else lo = m1;
    }
    const tm = 0.5 * (lo + hi);
    return ptDist([a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm, a[2] + (b[2] - a[2]) * tm]);
  };

  // 1. copenhagen-plank step-box non-penetration, bottom shin/foot capsule clearance & bottom-elbow mat clearance (main + alternate)
  for (const s of denseSamples('copenhagen-plank')) {
    const bx = s.half === 0 ? -66 : 66;
    const bmin = [bx - 16, 0, -18], bmax = [bx + 16, 29, 18];
    const [ki, ai, ti] = s.half === 0 ? [11, 12, 13] : [7, 8, 9];
    for (const ji of [7, 8, 9, 11, 12, 13]) {
      const p = s.j[ji];
      const inBox = p[0] >= bx - 16 && p[0] <= bx + 16 && p[1] <= 29 && Math.abs(p[2]) <= 18;
      assert.equal(inBox, false, `copenhagen-plank half=${s.half} t=${s.t.toFixed(3)} j[${ji}]=[${p.map(n => n.toFixed(1))}] inside box bx=${bx}`);
    }
    const shinDist = segBoxDist(s.j[ki], s.j[ai], bmin, bmax);
    const footDist = segBoxDist(s.j[ai], s.j[ti], bmin, bmax);
    assert.ok(shinDist >= 5.6, `copenhagen-plank half=${s.half} t=${s.t.toFixed(3)} bottom shin capsule dist=${shinDist.toFixed(2)} < 5.6`);
    assert.ok(footDist >= 4.6, `copenhagen-plank half=${s.half} t=${s.t.toFixed(3)} bottom foot capsule dist=${footDist.toFixed(2)} < 4.6`);
    const minElbY = Math.min(s.j[1][1], s.j[4][1]);
    assert.ok(minElbY >= 4.0, `copenhagen-plank half=${s.half} t=${s.t.toFixed(3)} minElbY=${minElbY.toFixed(2)} < 4.0`);
  }

  // 2. side-plank bottom-elbow mat clearance
  for (const s of denseSamples('side-plank')) {
    const minElbY = Math.min(s.j[1][1], s.j[4][1]);
    assert.ok(minElbY >= 4.0, `side-plank t=${s.t.toFixed(3)} minElbY=${minElbY.toFixed(2)} < 4.0`);
  }

  // 3. Planted wrist floor clearance across mid-span quaternion arcs
  for (const id of ['wall-hspu', 'pike-push-up', 'pike-shoulder-tap', 'bird-dog', 'wall-handstand', 'handstand-step']) {
    for (const s of denseSamples(id)) {
      const minWrY = Math.min(s.j[2][1], s.j[5][1]);
      assert.ok(minWrY >= 3.5, `${id} t=${s.t.toFixed(3)} minWristY=${minWrY.toFixed(2)} < 3.5`);
    }
  }

  // 4. bird-dog supporting palm rests on mat
  for (const s of denseSamples('bird-dog')) {
    const minHandY = Math.min(s.j[2][1], s.j[5][1]);
    assert.ok(minHandY <= 5.5, `bird-dog t=${s.t.toFixed(3)} supporting palm minHandY=${minHandY.toFixed(2)} > 5.5`);
  }

  // 5. hamstring-walkout planted ankle floor clearance
  for (const s of denseSamples('hamstring-walkout')) {
    const minAnkY = Math.min(s.j[8][1], s.j[12][1]);
    assert.ok(minAnkY >= 3.5, `hamstring-walkout t=${s.t.toFixed(3)} minAnkleY=${minAnkY.toFixed(2)} < 3.5`);
  }

  // 6. 2D SVG knee-line assertions (zero backward-bending knees in demos.mjs)
  const check2dLeg = (id, fi, limbIdx, label) => {
    const d = getDemoMotion(id);
    assert.ok(d && d.frames[fi], `missing 2D demo ${id} frame ${fi}`);
    const [hip, knee, ankle] = d.frames[fi][limbIdx];
    const yLine = hip[1] + (ankle[1] - hip[1]) * ((knee[0] - hip[0]) / (ankle[0] - hip[0]));
    if (ankle[0] > hip[0]) {
      assert.ok(knee[1] <= yLine + 0.5, `2D ${id} frame ${fi} ${label} (dx>0): kneeY=${knee[1]} > yLine=${yLine.toFixed(2)}`);
    } else {
      assert.ok(knee[1] >= yLine - 0.5, `2D ${id} frame ${fi} ${label} (dx<0): kneeY=${knee[1]} < yLine=${yLine.toFixed(2)}`);
    }
  };

  for (const fi of [0, 1, 2, 3, 4]) {
    if (fi !== 1) check2dLeg('slow-mountain-climber', fi, 1, 'nearLeg');
    if (fi !== 3) check2dLeg('slow-mountain-climber', fi, 3, 'farLeg');
  }
  for (const fi of [0, 2, 4]) check2dLeg('mountain-climber-sprint', fi, 3, 'farLeg');
  for (const fi of [1, 3]) check2dLeg('mountain-climber-sprint', fi, 1, 'nearLeg');
  check2dLeg('step-back-burpee', 6, 1, 'plank nearLeg');
  check2dLeg('step-back-burpee', 6, 3, 'plank farLeg');
  check2dLeg('bird-dog', 1, 3, 'extended farLeg');
  check2dLeg('bird-dog', 3, 1, 'extended nearLeg');
  for (const fi of [0, 1, 2]) check2dLeg('pistol-squat', fi, 3, 'extended frontLeg');
  for (const id of ['pseudo-planche-push-up', 'burpee', 'sprawl-jump']) {
    const d = getDemoMotion(id);
    const fi = id === 'pseudo-planche-push-up' ? 0 : 2;
    check2dLeg(id, fi, 1, 'plank nearLeg');
    check2dLeg(id, fi, 3, 'plank farLeg');
  }
  for (const fi of [0, 1, 2, 3]) {
    check2dLeg('forearm-plank', fi, 1, 'nearLeg');
    check2dLeg('hardstyle-plank', fi, 1, 'nearLeg');
  }
});

test('M3.3 guardrails: contralateral march, pinch/plate-pinch, straight limbs, bail head clearance, hand fist/thumb, bothSides alternate, and 2D fixes', () => {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = v => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const flexDeg = (a, b, c) => Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(b, a)), unit(sub(c, b)))))) * 180 / Math.PI;
  const intDeg = (a, b, c) => 180 - flexDeg(a, b, c);
  const assertSideviewMirror = (p1, p2, label) => {
    for (const [lA, lB] of [[0, 2], [1, 3]]) {
      for (let k = 0; k < p1[lA].length; k++) {
        const mirB = [p2[lB][k][0], p2[lB][k][1], -p2[lB][k][2]];
        const mirA = [p2[lA][k][0], p2[lA][k][1], -p2[lA][k][2]];
        const d1 = dist(p1[lA][k], mirB);
        const d2 = dist(p1[lB][k], mirA);
        assert.ok(d1 < 0.5 && d2 < 0.5, `${label} phase 1<->2 Z-mirror mismatch limb (${lA},${lB}) j${k}: d1=${d1.toFixed(2)}, d2=${d2.toFixed(2)}`);
      }
    }
  };

  // 1. march-reach: contralateral (lifted foot corresponds to opposite raised wrist), flat standing toe, & L<->R symmetry
  {
    const mr = demoMotion3D('march-reach');
    const p1 = mr.at(0.25 * mr.seconds);
    const p2 = mr.at(0.75 * mr.seconds);
    assert.ok(p1[1][2][1] > p1[3][2][1] + 10 && p1[2][2][1] > p1[0][2][1] + 40, 'march-reach phase 1 must lift footL + handR');
    assert.ok(p2[3][2][1] > p2[1][2][1] + 10 && p2[0][2][1] > p2[2][2][1] + 40, 'march-reach phase 2 must lift footR + handL');
    assert.ok(p1[3][3][1] <= 5.5, `march-reach phase 1 standing toeR.y=${p1[3][3][1]} > 5.5`);
    assert.ok(p2[1][3][1] <= 5.5, `march-reach phase 2 standing toeL.y=${p2[1][3][1]} > 5.5`);
    assertSideviewMirror(p1, p2, 'march-reach');
  }

  // 2. pinch-hold (single-side L hold) & plate-pinch (floor set-down between L and R)
  {
    const ph = MOTIONS_3D['pinch-hold'];
    assert.ok(ph.frames.every(f => f.prop[0] < -10), 'pinch-hold must stay on one side without handoff');
    const pp = MOTIONS_3D['plate-pinch'];
    const iLeft = pp.frames.findIndex(f => f.prop[0] < -15 && f.prop[1] > 50);
    const iRight = pp.frames.findIndex((f, i) => i > iLeft && f.prop[0] > 15 && f.prop[1] > 50);
    assert.ok(iLeft >= 0 && iRight > iLeft, 'plate-pinch must show both L and R standing holds');
    const between = pp.frames.slice(iLeft, iRight + 1);
    assert.ok(between.some(f => f.prop[1] <= 20), 'plate-pinch must set block down on floor before switching hands');
  }

  // 3. calf-raise peak knees straight (>=160 deg)
  {
    const cr = MOTIONS_3D['calf-raise'];
    const stillJ = cr.frames[cr.still].j;
    assert.ok(intDeg(stillJ[6], stillJ[7], stillJ[8]) >= 160, 'calf-raise peak L knee must remain >=160 deg');
    assert.ok(intDeg(stillJ[10], stillJ[11], stillJ[12]) >= 160, 'calf-raise peak R knee must remain >=160 deg');
  }

  // 4. dead-bug reaching leg extension (>=155 deg), sagittal knee tracking (|kn.z - (±9)| <= 1.0), & L<->R symmetry
  {
    const db = MOTIONS_3D['dead-bug'];
    const stillJ = db.frames[db.still].j;
    assert.ok(intDeg(stillJ[10], stillJ[11], stillJ[12]) >= 155, 'dead-bug reaching leg must extend >=155 deg');
    const dbM = demoMotion3D('dead-bug');
    const dbP1 = dbM.at(0.25 * dbM.seconds);
    const dbP2 = dbM.at(0.75 * dbM.seconds);
    assert.ok(Math.abs(dbP1[3][1][2] - (-9)) <= 1.0, `dead-bug phase 1 reaching knR.z=${dbP1[3][1][2]} off -9`);
    assert.ok(Math.abs(dbP2[1][1][2] - 9) <= 1.0, `dead-bug phase 2 reaching knL.z=${dbP2[1][1][2]} off +9`);
    assertSideviewMirror(dbP1, dbP2, 'dead-bug');
    for (let i = 0; i <= 240; i++) {
      const u = i / 240;
      const p = dbM.at(u * dbM.seconds);
      const hipLat = unit(sub(p[3][0], p[1][0]));
      for (const li of [1, 3]) {
        const flex = flexDeg(p[li][0], p[li][1], p[li][2]);
        if (flex <= 25) {
          const ha = unit(sub(p[li][2], p[li][0]));
          const kh = sub(p[li][1], p[li][0]);
          const along = dot(kh, ha);
          const splay = Math.abs(dot([kh[0] - ha[0] * along, kh[1] - ha[1] * along, kh[2] - ha[2] * along], hipLat));
          assert.ok(splay <= 1.0, `dead-bug sample ${i}/240 straight-leg splay=${splay.toFixed(2)} > 1.0`);
        }
      }
    }
  }

  // 5. bear-weight-shift low hover & opposite Z shifts at 0.35 & 0.70
  {
    const bw = MOTIONS_3D['bear-weight-shift'];
    const maxKneeY = Math.max(...bw.frames.map(f => Math.max(f.j[7][1], f.j[11][1])));
    assert.ok(maxKneeY <= 16.0, `bear-weight-shift knees hover too high: maxKneeY=${maxKneeY.toFixed(1)}`);
    const fAt = u => {
      const k = bw.times.findIndex(t => t >= u);
      return bw.frames[Math.max(0, k)].j;
    };
    const z1 = fAt(0.35)[14][2], z2 = fAt(0.70)[14][2];
    assert.ok(z1 * z2 < 0 && Math.abs(z1 - z2) >= 12, `bear-weight-shift must shift opposite sides at 0.35/0.70 (got ${z1}, ${z2})`);
  }

  // 6. handstand-step head clearance during bail (headY >= 30) & chest rises above pelvis once hands push off
  {
    const hs = MOTIONS_3D['handstand-step'];
    const minHeadY = Math.min(...hs.frames.map(f => f.j[16][1]));
    assert.ok(minHeadY >= 30.0, `handstand-step head dips too low during bail: minHeadY=${minHeadY.toFixed(1)}`);
    for (const f of hs.frames) {
      if (Math.min(f.j[2][1], f.j[5][1]) > 30) {
        assert.ok(f.j[15][1] > f.j[14][1], `handstand-step chest (${f.j[15][1]}) below pelvis (${f.j[14][1]}) after push-off`);
      }
    }
  }

  // 7. childs-pose seated hips, hip-flexor-stretch grounded back knee
  {
    const cp = MOTIONS_3D['childs-pose'];
    const stillJ = cp.frames[cp.still].j;
    assert.ok(stillJ[14][0] <= -55 && stillJ[14][1] <= 32, `childs-pose hips not seated back/down: ${stillJ[14]}`);
    assert.ok(stillJ[16][1] >= 12, `childs-pose headY=${stillJ[16][1]} < 12`);
    const hfs = MOTIONS_3D['hip-flexor-stretch'];
    assert.ok(Math.max(...hfs.frames.map(f => f.j[11][1])) <= 12.0, 'hip-flexor-stretch primary back knee lifted off mat');
    assert.ok(Math.max(...hfs.alternate.map(f => f.j[7][1])) <= 12.0, 'hip-flexor-stretch alt back knee lifted off mat');
  }

  // 8. forearm-release thumb z > 4, fist at still/0.35, and no WebGL floor disc
  {
    const fr = MOTIONS_3D['forearm-release'];
    const frM = demoMotion3D('forearm-release');
    const fStill = fr.frames[fr.still];
    const f035 = frM.at(0.35 * frM.seconds);
    for (const hand of fStill) {
      for (let fIdx = 2; fIdx < 7; fIdx++) {
        assert.ok(hand[fIdx][2][2] > 4.0, `forearm-release finger ${fIdx} tip z=${hand[fIdx][2][2]} <= 4.0`);
      }
    }
    assert.ok(f035[0][2][2][2] > 4.0 && f035[0][3][2][2] > 4.0, 'forearm-release at t=0.35 must show closed fist in front of palm');
    const { container, draws } = harness({ reduce: true });
    const cleanup = mountDemo3D(container, 'forearm-release');
    assert.equal(draws.some(d => d.vertexCount === 960 && d.radii[0] === 127), false, 'forearm-release must suppress floor disc');
    cleanup();
  }

  // 9. arm-circles & prone-t-raise straight arms (>=145 deg), jumping-jack >=145 deg & lateral sweep
  for (const id of ['arm-circles', 'prone-t-raise']) {
    const m = MOTIONS_3D[id];
    const minElb = Math.min(...m.frames.map(f => Math.min(intDeg(f.j[0], f.j[1], f.j[2]), intDeg(f.j[3], f.j[4], f.j[5]))));
    assert.ok(minElb >= 145, `${id} min elbow angle=${minElb.toFixed(1)} < 145`);
  }
  {
    const jj = MOTIONS_3D['jumping-jack'];
    const sj = MOTIONS_3D['step-jack'];
    const airF = jj.frames[Math.floor(jj.frames.length / 4)].j;
    assert.ok(intDeg(airF[0], airF[1], airF[2]) >= 145, 'jumping-jack arms not extended laterally at air pose');
    assert.ok(Math.max(...jj.frames.map(f => Math.max(f.j[2][2], f.j[5][2]))) <= 20.0, 'jumping-jack wrist Z drift > 20');
    assert.ok(Math.max(...sj.frames.map(f => Math.max(f.j[2][2], f.j[5][2]))) <= 20.0, 'step-jack wrist Z drift > 20');
  }

  // 10. single-leg-deadlift straight rear leg, supine-hamstring-stretch dual hand clasp, skater-step grounded toe tap
  {
    const sld = MOTIONS_3D['single-leg-deadlift'];
    const stillJ = sld.frames[sld.still].j;
    assert.ok(intDeg(stillJ[10], stillJ[11], stillJ[12]) >= 158, 'single-leg-deadlift rear leg bent at peak');
    const shs = MOTIONS_3D['supine-hamstring-stretch'];
    const shsJ = shs.frames[shs.still].j;
    assert.ok(dist(shsJ[2], shsJ[5]) <= 12.0, `supine-hamstring-stretch hands apart (${dist(shsJ[2], shsJ[5]).toFixed(1)}u)`);
    const shsAltJ = shs.alternate[shs.still].j;
    assert.ok(shsAltJ[2][2] < 0 && shsAltJ[5][2] < 0, `supine-hamstring-stretch alternate hands must sit on -Z side (wrL.z=${shsAltJ[2][2]}, wrR.z=${shsAltJ[5][2]})`);
    assert.ok(shsAltJ[11][2] < 0 && dist(shsAltJ[2], shsAltJ[5]) <= 12.0, 'supine-hamstring-stretch alternate raised R thigh & clasped hands');
    const skh = MOTIONS_3D['standing-knee-hug'];
    const skhP2 = skh.frames[Math.round(0.75 * (skh.frames.length - 1))].j;
    assert.ok(skhP2[11][2] < 0 && skhP2[2][2] < 0 && skhP2[5][2] < 0,
      `standing-knee-hug phase 2 hands must wrap -Z knee (wrL.z=${skhP2[2][2]}, wrR.z=${skhP2[5][2]}, knR.z=${skhP2[11][2]})`);
    const skhM = demoMotion3D('standing-knee-hug');
    const skhM1 = skhM.at(0.25 * skhM.seconds);
    const skhM2 = skhM.at(0.75 * skhM.seconds);
    assert.ok(skhM1[3][3][1] <= 5.5, `standing-knee-hug phase 1 standing toeR.y=${skhM1[3][3][1]} > 5.5`);
    assert.ok(skhM2[1][3][1] <= 5.5, `standing-knee-hug phase 2 standing toeL.y=${skhM2[1][3][1]} > 5.5`);
    assertSideviewMirror(skhM1, skhM2, 'standing-knee-hug');
    const sk = MOTIONS_3D['skater-step'];
    const skJ = sk.frames[sk.still].j;
    assert.ok(Math.min(skJ[9][1], skJ[13][1]) <= 6.0 && skJ[13][1] <= 6.0, `skater-step trailing toe hovering: ${skJ[13][1]}`);
  }

  // 11. step-back-burpee planted foot, shadow-boxing yaw + punch, nordic-hamstring catch, wall-hspu elbowX, l-sit-hold lift
  {
    const sbb = MOTIONS_3D['step-back-burpee'];
    for (const f of sbb.frames) {
      assert.ok(Math.min(f.j[9][1], f.j[13][1]) <= 5.5, 'step-back-burpee raw frame both feet hovering off floor');
    }
    const sbbMotion = demoMotion3D('step-back-burpee');
    for (let i = 0; i <= 240; i++) {
      const p = sbbMotion.at((i / 240) * sbbMotion.seconds);
      const minToeY = Math.min(p[1][3][1], p[3][3][1]);
      assert.ok(minToeY >= 2.0 && minToeY <= 5.5, `step-back-burpee dense sample ${i}/240 minToeY=${minToeY.toFixed(2)} out of [2.0, 5.5]`);
    }
    const sb = MOTIONS_3D['shadow-boxing'];
    assert.ok(Math.max(...sb.frames.map(f => Math.abs(f.cf[0]))) >= 0.20, 'shadow-boxing missing torso yaw');
    const sbElb = intDeg(sb.frames[sb.still].j[0], sb.frames[sb.still].j[1], sb.frames[sb.still].j[2]);
    assert.ok(sbElb >= 138 && sbElb <= 165, `shadow-boxing punch elbow=${sbElb.toFixed(1)} out of [138, 165]`);
    const nh = MOTIONS_3D['nordic-hamstring'];
    assert.ok(Math.min(...nh.frames.map(f => Math.min(f.j[2][1], f.j[5][1]))) <= 6.0, 'nordic-hamstring hands fail to catch on mat');
    const wh = MOTIONS_3D['wall-hspu'];
    const whJ = wh.frames[wh.still].j;
    assert.ok(whJ[0][0] - whJ[1][0] <= 12.0, `wall-hspu elbow behind torso (${whJ[0][0] - whJ[1][0]})`);
    const ls = MOTIONS_3D['l-sit-hold'];
    const pelvYs = ls.frames.map(f => f.j[14][1]);
    assert.ok(Math.max(...pelvYs) - Math.min(...pelvYs) >= 5.0, 'l-sit-hold pelvis lift < 5u');
  }

  // 12. Unilateral bothSides 3D & 2D alternate coverage + 2D SVG fixes
  const altIds = [
    'ankle-rock', 'split-squat', 'reverse-lunge', 'single-leg-bridge', 'side-plank',
    'open-book', 'lateral-lunge', 'single-leg-deadlift', 'side-lying-hip-abduction',
    'supine-hamstring-stretch', 'hip-flexor-stretch', 'bulgarian-split-squat',
    'copenhagen-plank', 'single-leg-pogo', 'archer-push-up', 'archer-pull-up',
    'pistol-squat', 'bm-offset-hang', 'bm-one-arm-hang',
    'supine-side-stretch', 'worlds-greatest-stretch', 'calf-roll', 'wall-lat-stretch', 'lunge-and-reach',
  ];
  for (const id of altIds) {
    assert.ok(Array.isArray(MOTIONS_3D[id].alternate), `3D alternate missing for ${id}`);
    const d2 = getDemoMotion(id);
    assert.ok(Array.isArray(d2.alternate), `2D alternate missing for ${id}`);
    assert.notEqual(JSON.stringify(d2.alternate), JSON.stringify(d2.frames), `2D alternate identical to frames for ${id}`);
  }
  assert.equal(getDemoMotion('copenhagen-plank').surface, true, '2D copenhagen-plank surface must be true');
  const ls2d = getDemoMotion('l-sit-hold').frames;
  const armLens = ls2d.map(f => Math.hypot(f[0][1][0] - f[0][0][0], f[0][1][1] - f[0][0][1]) + Math.hypot(f[0][2][0] - f[0][1][0], f[0][2][1] - f[0][1][1]));
  assert.ok(Math.max(...armLens) - Math.min(...armLens) <= 2.0, `2D l-sit-hold arm stretch: ${armLens}`);
  const ph2d = getDemoMotion('pinch-hold').frames;
  assert.ok(ph2d.every(f => f[4][0] < 160), '2D pinch-hold must remain on one side');
  const skhOther = getDemoMotion('standing-knee-hug').frames[3][0];
  assert.ok(Math.hypot(skhOther[2][0] - skhOther[1][0], skhOther[2][1] - skhOther[1][1]) >= 16, '2D standing-knee-hug other forearm too stubby');
  for (const id of ['march-reach', 'shadow-boxing', 'supine-hamstring-stretch', 'hanging-knee-to-bar']) {
    const d = getDemoMotion(id);
    for (const [trackName, frames] of [['frames', d.frames], ['alternate', d.alternate]]) {
      if (!frames) continue;
      for (let fi = 0; fi < frames.length; fi++) {
        for (const li of [1, 3]) {
          const [hip, knee, ankle] = frames[fi][li];
          const cross2d = (knee[0] - hip[0]) * (ankle[1] - knee[1]) - (knee[1] - hip[1]) * (ankle[0] - knee[0]);
          assert.ok(cross2d >= -1.0, `2D ${id} (${trackName}) frame ${fi} leg ${li} backward knee cross=${cross2d.toFixed(1)}`);
        }
      }
    }
  }
});

test('Tier 5 adversarial guardrail: all 138 3D tracks maintain minAnkleDeg >= 38 deg across 1/240 dense samples', () => {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ankleDeg = (knee, ankle, toe) => {
    const u = sub(knee, ankle), v = sub(toe, ankle);
    const cos = dot(u, v) / ((Math.hypot(...u) * Math.hypot(...v)) || 1);
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  };
  let trackCount = 0;
  for (const id of ids) {
    const raw = MOTIONS_3D[id];
    const halves = raw.alternate ? 2 : 1;
    trackCount += halves;
    if (raw.fingers) continue;
    const motion = demoMotion3D(id);
    for (let h = 0; h < halves; h++) {
      for (let i = 0; i <= 240; i++) {
        const u = i / 240;
        const p = motion.at((h + u) * motion.seconds);
        for (const legIdx of [1, 3]) {
          const deg = ankleDeg(p[legIdx][1], p[legIdx][2], p[legIdx][3]);
          assert.ok(deg >= 38, `${id} half=${h} u=${u.toFixed(3)} leg=${legIdx} ankle collapsed: ${deg.toFixed(1)} deg < 38 deg`);
        }
      }
    }
  }
  assert.equal(trackCount, 151, `expected 151 total 3D tracks (127 primary + 24 alternate), got ${trackCount}`);
});
