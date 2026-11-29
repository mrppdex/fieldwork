import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { demoSVG, boardGuideSVG, getBoardHoldSpec, getDemoMotion } from './demos.mjs';
import { MOTIONS_3D } from './motions3d.mjs';

const ids = readFileSync(new URL('./motion-ids.txt', import.meta.url), 'utf8')
  .trim().split('\n').map(line => line.split(' — ')[0]);

test('all session exercises have distinct animation tracks and an illustrated still pose', () => {
  const tracks = new Set();
  for (const id of ids) {
    const svg = demoSVG(id);
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 \d+ \d+"[^>]*role="img"/, id);
    assert.match(svg, new RegExp(`data-exercise-demo="${id}"`), id);
    assert.match(svg, /prefers-reduced-motion: no-preference/, id);
    const [, still, motion] = svg.match(/<g data-demo-still="">([\s\S]+)<\/g>\s*<g data-demo-motion="">([\s\S]+)<\/g>/) ?? [];
    assert.match(still ?? '', /<polyline\b/, id);
    assert.doesNotMatch(still, /<animate\b|<animateTransform\b/, id);
    const values = [...(motion ?? '').matchAll(/<animate(?:Transform)?\b[^>]*\bvalues="([^"]+)"/g)].map(match => match[1]);
    assert.ok(values.some(track => new Set(track.split(';')).size > 1), id);
    assert.ok(!tracks.has(values.join('|')), `Repeated motion tracks for ${id}`);
    tracks.add(values.join('|'));
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/, id);
  }
});

// Read the joint tracks back from the SVG, in athlete draw order.
function jointTracks(id) {
  const motion = demoSVG(id).split('<g data-demo-motion="">')[1];
  return [...motion.matchAll(/<polyline\b[^>]*\bpoints="([^"]+)"[^>]*>(.*?)<\/polyline>/gs)].map(([, points, tween]) =>
    (tween.match(/values="([^"]+)"/)?.[1] ?? points).split(';').map(frame => frame.split(' ').at(-1).split(',').map(Number)));
}

test('the step jack keeps a foot down while the jumping jack and pogo hop leave the floor', () => {
  for (const [id, airborne] of [['step-jack', false], ['jumping-jack', true], ['pogo-hop', true]]) {
    const [, farFoot, , , nearFoot] = jointTracks(id);
    assert.equal(nearFoot.some(([, y], i) => y < 169 && farFoot[i][1] < 169), airborne, id);
  }
});

test('the step-back burpee keeps its hands planted and steps one foot at a time', () => {
  const [, farFoot, farHand, , nearFoot, , , , nearHand] = jointTracks('step-back-burpee');
  const floorFrames = nearHand.map(([, y], i) => y === 169 ? i : -1).filter(i => i >= 0);
  assert.ok(floorFrames.length > 3);
  for (const i of floorFrames) {
    assert.deepEqual(nearHand[i], [200, 169]);
    assert.deepEqual(farHand[i], [191, 169]);
    assert.ok(nearFoot[i][1] >= 169 || farFoot[i][1] >= 169);
  }
  assert.ok(floorFrames.some(i => nearFoot[i][0] < 100 && farFoot[i][0] > 150));
  assert.ok(floorFrames.some(i => nearFoot[i][0] < 100 && farFoot[i][0] < 100));
});

test('2D scapular-pull-up rests both feet on top of the step box', () => {
  const [, farLeg, , , nearLeg] = jointTracks('scapular-pull-up');
  for (const foot of [...farLeg, ...nearLeg]) {
    assert.ok(foot[0] >= 126 && foot[0] <= 194, `scapular-pull-up 2D foot x=${foot[0]} outside step`);
    assert.ok(foot[1] >= 152 && foot[1] <= 156, `scapular-pull-up 2D foot y=${foot[1]} not resting on step y=155`);
  }
});

test('unknown ids do not show a different exercise or inject markup', () => {
  for (const id of [undefined, null, '', 'unknown', '__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', '<svg onload="alert(1)">']) {
    assert.equal(demoSVG(id), '');
  }
});

test('getBoardHoldSpec and boardGuideSVG handle prototype-property keys and nullish/empty inputs safely', () => {
  const badKeys = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', null, undefined, ''];
  for (const model of ['1000', '2000']) {
    for (const key of badKeys) {
      const spec = getBoardHoldSpec(model, key);
      assert.equal(spec.model, model);
      assert.equal(spec.holdKey, 'large-edge');
      assert.ok(Array.isArray(spec.primary) && spec.primary.length >= 1);
      assert.equal(typeof spec.label, 'string');
      assert.equal(typeof spec.instruction, 'string');

      const svg = boardGuideSVG(model, key);
      assert.match(svg, /^<svg\b/);
      assert.match(svg, /data-hold-key="large-edge"/);
      assert.match(svg, /data-hold-role="primary"/);
      assert.doesNotMatch(svg, /NaN|undefined/);
    }
  }
  assert.equal(({}).polluted, undefined);
});

test('boardGuideSVG highlights distinct holds across Beastmaker 1000 and 2000', () => {
  const keys = [
    'deep-edge',
    'large-edge',
    'small-edge',
    'three-finger-pocket',
    'three-finger-small',
    'sloper',
    'sloper-steep',
    'front-two-pocket',
    'middle-two-pocket',
    'shallow-two-pocket',
    'offset-pair',
    'center-edge',
    'mono-pocket',
  ];
  for (const model of ['1000', '2000']) {
    const highlightedSets = new Set();
    for (const key of keys) {
      const spec = getBoardHoldSpec(model, key);
      assert.equal(spec.model, model);
      assert.ok(spec.primary.length >= 1, `${model}:${key}`);
      const svg = boardGuideSVG(model, key);
      assert.match(svg, new RegExp(`data-board-model="${model}"`));
      assert.match(svg, new RegExp(`data-hold-key="${key}"`));
      assert.match(svg, /data-hold-role="primary"/);
      assert.doesNotMatch(svg, /NaN|undefined/);
      highlightedSets.add(`${spec.primary.join(',')}|${spec.assist.join(',')}`);
    }
    // Must highlight many genuinely different holds across the board (not just one pocket pair).
    assert.ok(highlightedSets.size >= 10, `Expected >=10 distinct hold highlights on BM${model}, got ${highlightedSets.size}`);
    const offsetSvg = boardGuideSVG(model, 'offset-pair');
    assert.match(offsetSvg, /data-hold-role="primary"/);
    assert.match(offsetSvg, /data-hold-role="assist"/);
    assert.match(offsetSvg, /data-callout-role="primary"/);
    assert.match(offsetSvg, /data-callout-role="assist"/);
    const compactSvg = boardGuideSVG(model, 'sloper-45', { compact: true });
    assert.match(compactSvg, /bm-svg-compact/);
    assert.doesNotMatch(compactSvg, /data-callout-role/);
    assert.doesNotMatch(compactSvg, /<style\b/, 'must not emit global <style> tags that bleed across inline SVGs');
    assert.doesNotMatch(offsetSvg, /<style\b/, 'must not emit global <style> tags that bleed across inline SVGs');
    const interactiveSvg = boardGuideSVG(model, 'large-edge', { interactive: true });
    assert.match(interactiveSvg, /bm-svg-interactive/);
    assert.match(interactiveSvg, /class="bm-hold-hit"/);
    assert.match(interactiveSvg, /data-hold-id="\d+"/);
    assert.match(interactiveSvg, /tabindex="0"/);
    assert.doesNotMatch(interactiveSvg, /<style\b/);
  }
});

test('all Beastmaker and board-hang exercise IDs resolve in getBoardHoldSpec and boardGuideSVG', () => {
  const bmExerciseIds = ids.filter(id => id === 'board-hang' || id.startsWith('bm-'));
  assert.equal(bmExerciseIds.length, 16, 'expected 16 Beastmaker / board-hang IDs');
  assert.ok(bmExerciseIds.includes('bm-density-hang'));

  const expectedKeys = {
    'board-hang': 'large-edge',
    'bm-ramp-hang': 'deep-edge',
    'bm-density-hang': 'deep-edge',
    'bm-max-hang': 'large-edge',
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

  for (const model of ['1000', '2000']) {
    const resolvedKeys = new Set();
    for (const id of bmExerciseIds) {
      const spec = getBoardHoldSpec(model, id);
      assert.equal(spec.model, model);
      assert.equal(spec.holdKey, expectedKeys[id], `${model}:${id}`);
      assert.ok(spec.primary.length >= 1, `${model}:${id} primary`);
      if (id === 'bm-offset-hang') assert.ok(spec.assist.length >= 1, `${model}:${id} assist`);
      resolvedKeys.add(spec.holdKey);

      const svg = boardGuideSVG(model, id);
      assert.match(svg, new RegExp(`data-board-model="${model}"`));
      assert.match(svg, new RegExp(`data-hold-key="${spec.holdKey}"`));
      assert.match(svg, /data-hold-role="primary"/);
      assert.doesNotMatch(svg, /NaN|undefined/);
    }
    assert.ok(resolvedKeys.size >= 11, `Expected >=11 distinct hold keys across BM${model} exercises, got ${resolvedKeys.size}`);
  }
});

test('all 114 2D demos match 3D alternate parity (incl. lateral-lunge) and maintain proportional segment lengths <= 1.65x within viewBox', () => {
  for (const id of ids) {
    const m2 = getDemoMotion(id);
    assert.ok(m2, `getDemoMotion missing ${id}`);
    assert.equal(Boolean(m2.alternate), Boolean(MOTIONS_3D[id].alternate), `2D/3D alternate parity mismatch for ${id}`);
    if (m2.fingers) continue;
    const allFrames = [...m2.frames, ...(m2.alternate || [])];
    const segs = { upperArm: [], forearm: [], thigh: [], shin: [], foot: [] };
    for (const p of allFrames) {
      for (const [x, y] of p.slice(0, 4).flat()) {
        assert.ok(x >= 0 && x <= 320 && y >= 0 && y <= 192, `${id} 2D point out of viewBox: [${x}, ${y}]`);
      }
      for (const ai of [0, 2]) {
        segs.upperArm.push(Math.hypot(p[ai][1][0] - p[ai][0][0], p[ai][1][1] - p[ai][0][1]));
        segs.forearm.push(Math.hypot(p[ai][2][0] - p[ai][1][0], p[ai][2][1] - p[ai][1][1]));
      }
      for (const li of [1, 3]) {
        segs.thigh.push(Math.hypot(p[li][1][0] - p[li][0][0], p[li][1][1] - p[li][0][1]));
        segs.shin.push(Math.hypot(p[li][2][0] - p[li][1][0], p[li][2][1] - p[li][1][1]));
        segs.foot.push(Math.hypot(p[li][3][0] - p[li][2][0], p[li][3][1] - p[li][2][1]));
      }
    }
    for (const [segName, lens] of Object.entries(segs)) {
      const minL = Math.min(...lens), maxL = Math.max(...lens);
      assert.ok(minL > 2, `${id} ${segName} collapsed to ${minL.toFixed(2)}px`);
      assert.ok(maxL / minL <= 1.65, `${id} ${segName} stretch ${(maxL / minL).toFixed(2)}x (${minL.toFixed(1)}..${maxL.toFixed(1)}) > 1.65x`);
    }
  }
});
