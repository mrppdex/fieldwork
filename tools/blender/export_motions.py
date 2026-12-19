"""
Headless Blender 5.3.0 Motion Exporter, GLB Exporter & Cycles CPU Verifier.

Run via:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python tools/blender/export_motions.py

Outputs:
  - motions3d.mjs (at repository root)
  - tools/blender/exports/*.glb (representative animated GLB exports)
  - tools/blender/renders/*.png (Cycles CPU verification frames & contact sheets)
"""

import json
import math
import os
import sys
import time
import numpy as np
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..'))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import rig_builder
import motion_recipes

EXPORTS_DIR = os.path.join(SCRIPT_DIR, 'exports')
RENDERS_DIR = os.path.join(SCRIPT_DIR, 'renders')
MOTIONS_OUT = os.path.join(REPO_ROOT, 'motions3d.mjs')
MOCAP_OUT = os.path.join(REPO_ROOT, 'mocap-exercises.mjs')
MOTION_IDS_PATH = os.path.join(REPO_ROOT, 'motion-ids.txt')

GLB_SHOWCASE_IDS = [
    'bm-max-hang',
    'bm-density-hang',
    'bm-sloper-hang',
    'bm-offset-hang',
    'bm-one-arm-hang',
    'strict-pull-up',
    'bar-dip',
    'pinch-lift',
    'bulgarian-split-squat',
    'copenhagen-plank',
    'open-book',
    'burpee',
    'wall-hspu',
    'forearm-release',
]

RENDER_SHEET_1 = [
    ('bm-max-hang', 'front', -0.85, 3.9),
    ('bm-sloper-hang', 'front', -0.85, 3.9),
    ('bm-offset-hang', 'front', -0.85, 3.9),
    ('bm-one-arm-hang', 'front', -0.85, 3.9),
    ('board-hang', 'front', -0.85, 3.9),
    ('pinch-lift', 'front', -0.30, 3.5),
    ('strict-pull-up', 'oblique', -0.55, 3.9),
    ('bar-dip', 'oblique', -0.65, 3.8),
]

RENDER_SHEET_2 = [
    ('bulgarian-split-squat', 'side', -0.46, 3.6),
    ('copenhagen-plank', 'front', -0.20, 3.6),
    ('nordic-hamstring', 'side', -0.46, 3.5),
    ('skater-bound', 'front', -0.20, 3.7),
    ('burpee', 'side', -0.46, 3.7),
    ('wall-hspu', 'side', -0.55, 3.8),
    ('open-book', 'oblique', -0.65, 3.4),
    ('forearm-release', 'hand', 0.0, 2.5),
]

RENDER_SHEET_3 = [
    ('bm-ramp-hang', 'front', -0.85, 3.9),
    ('bm-density-hang', 'front', -0.85, 3.9),
    ('bm-min-edge', 'front', -0.85, 3.9),
    ('bm-pocket', 'front', -0.85, 3.9),
    ('bm-center-edge', 'front', -0.85, 3.9),
    ('scapular-pull-up', 'oblique', -0.55, 3.9),
    ('hanging-knee-to-bar', 'oblique', -0.85, 3.8),
    ('archer-pull-up', 'front', -0.35, 3.9),
]

RENDER_SHEET_4 = [
    ('scapular-push-up', 'side', -0.46, 3.6),
    ('push-up', 'side', -0.46, 3.6),
    ('prone-w-pull', 'back', 0.28, 3.6),
    ('wall-handstand-shift', 'back', 0.55, 3.8),
    ('pike-push-up', 'side', -0.46, 3.6),
    ('side-plank', 'front', -0.20, 3.6),
    ('v-up', 'side', -0.46, 3.6),
    ('l-sit-hold', 'side', -0.46, 3.6),
]


def load_motion_ids():
    with open(MOTION_IDS_PATH, 'r', encoding='utf-8') as f:
        lines = [ln.strip() for ln in f if ln.strip()]
    return [ln.split(' — ')[0] for ln in lines]


def build_sample_times(sample_count, key_times):
    grid = [i / (sample_count - 1) for i in range(sample_count)]
    merged = sorted(grid + list(key_times))
    out = []
    for t in merged:
        if not out or abs(t - out[-1]) > 1e-4:
            out.append(t)
    out[0] = 0.0
    out[-1] = 1.0
    return out


def _build_prop_action(pinch_obj, action_name, frames_total, key_times, specs):
    if not any('prop' in s for s in specs):
        return None, None
    act = bpy.data.actions.new(name=action_name)
    slot = act.slots.new(id_type='OBJECT', name=pinch_obj.name)
    layer = act.layers.new(name='Layer')
    strip = layer.strips.new(type='KEYFRAME')
    cb = strip.channelbag(slot, ensure=True)

    n_keys = len(key_times)
    frame_nums = [1.0 + t * (frames_total - 1.0) for t in key_times]
    locs = [rig_builder.v2b(*s.get('prop', (0, 17, 16))) for s in specs]
    rots = []
    for s in specs:
        rx, ry, rz = s.get('propRot', (0.0, 0.0, 0.0))
        rots.append((rx, -rz, ry))

    for data_path, arr in [('location', locs), ('rotation_euler', rots)]:
        for idx in range(3):
            fc = cb.fcurves.new(data_path, index=idx)
            fc.keyframe_points.add(n_keys)
            vals = [a[idx] for a in arr]
            for k in range(n_keys):
                kp = fc.keyframe_points[k]
                kp.co = (frame_nums[k], vals[k])
                if (k + 1 < n_keys and abs(vals[k + 1] - vals[k]) < 1e-6) or (k > 0 and abs(vals[k] - vals[k - 1]) < 1e-6):
                    kp.interpolation = 'LINEAR'
                else:
                    kp.interpolation = 'BEZIER'
                    kp.handle_left_type = 'AUTO_CLAMPED'
                    kp.handle_right_type = 'AUTO_CLAMPED'
            fc.update()
    return act, slot


def sample_track(arm_obj, pinch_obj, recipe, specs, is_fingers=False):
    scene = bpy.context.scene
    frames_total = max(120, int(round(recipe['seconds'] * 30)))
    scene.frame_start = 1
    scene.frame_end = frames_total

    n_keys = len(specs)
    key_times = recipe['times'] if recipe['times'] else [i / (n_keys - 1) for i in range(n_keys)]
    sample_times = build_sample_times(recipe['sample_count'], key_times)

    if is_fingers:
        act, slot = rig_builder.build_hands_action(
            arm_obj, f"Act_{recipe['id']}", frames_total, key_times, specs
        )
        prop_act, prop_slot = None, None
    else:
        act, slot = rig_builder.build_body_action(
            arm_obj, f"Act_{recipe['id']}", frames_total, key_times, specs
        )
        prop_act, prop_slot = _build_prop_action(
            pinch_obj, f"ActProp_{recipe['id']}", frames_total, key_times, specs
        )

    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    arm_obj.animation_data.action = act
    arm_obj.animation_data.action_slot = slot

    has_prop = prop_act is not None
    if has_prop:
        for col in pinch_obj.users_collection:
            col.hide_viewport = False
        pinch_obj.hide_set(False)
        if pinch_obj.animation_data is None:
            pinch_obj.animation_data_create()
        pinch_obj.animation_data.action = prop_act
        pinch_obj.animation_data.action_slot = prop_slot

    exported_frames = []
    for t in sample_times:
        f_float = 1.0 + t * (frames_total - 1.0)
        f_int = int(math.floor(f_float))
        f_sub = f_float - f_int
        scene.frame_set(f_int, subframe=f_sub)
        dg = bpy.context.evaluated_depsgraph_get()
        ev = arm_obj.evaluated_get(dg)
        if is_fingers:
            exported_frames.append(rig_builder.extract_hands_frame(ev))
        else:
            extra = None
            if has_prop:
                ev_p = pinch_obj.evaluated_get(dg)
                loc = ev_p.matrix_world.to_translation()
                eul = ev_p.matrix_world.to_euler('XYZ')
                extra = {
                    'prop': rig_builder.b2v(loc),
                    'propRot': [eul.x, eul.z, -eul.y],
                }
            exported_frames.append(rig_builder.extract_body_frame(ev, extra=extra))

    # Map still keyframe index into sample_times index
    still_t = key_times[min(recipe['still'], len(key_times) - 1)]
    still_idx = min(range(len(sample_times)), key=lambda i: abs(sample_times[i] - still_t))

    return {
        'times': [round(t, 12) for t in sample_times],
        'frames': exported_frames,
        'still': still_idx,
        'action': act,
        'slot': slot,
        'prop_action': prop_act,
        'prop_slot': prop_slot,
        'frames_total': frames_total,
    }


def export_glb(arm_obj, hands_obj, props, pinch_obj, recipe, sampled):
    ex_id = recipe['id']
    is_fingers = recipe['fingers']
    active_rig = hands_obj if is_fingers else arm_obj
    other_rig = arm_obj if is_fingers else hands_obj

    other_rig.hide_set(True)
    active_rig.hide_set(False)
    rig_builder.set_props_visibility(props, ex_id, recipe['surface'])

    # Select active rig + visible prop meshes
    bpy.ops.object.select_all(action='DESELECT')
    active_rig.select_set(True)
    for child in active_rig.children:
        child.select_set(True)
    for col in bpy.data.collections:
        if col.name.startswith('Prop_') and not col.hide_viewport:
            for obj in col.objects:
                obj.select_set(True)

    bpy.context.view_layer.objects.active = active_rig
    glb_path = os.path.join(EXPORTS_DIR, f'{ex_id}.glb')
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        use_selection=True,
        export_animations=True,
        export_frame_range=True,
        export_frame_step=1,
    )
    other_rig.hide_set(False)
    return glb_path


def _set_rig_render_hidden(rig_obj, hidden):
    rig_obj.hide_render = hidden
    for ch in rig_obj.children:
        ch.hide_render = hidden


def render_verification_frames(arm_obj, hands_obj, props, pinch_obj, cam_obj, recipes, sampled_map):
    scene = bpy.context.scene
    all_render_specs = RENDER_SHEET_1 + RENDER_SHEET_2 + RENDER_SHEET_3 + RENDER_SHEET_4
    paths = []

    for ex_id, view_ovr, yaw_ovr, dist_ovr in all_render_specs:
        recipe = recipes[ex_id]
        sampled = sampled_map[ex_id]
        is_fingers = recipe['fingers']

        _set_rig_render_hidden(arm_obj, is_fingers)
        _set_rig_render_hidden(hands_obj, not is_fingers)

        active_rig = hands_obj if is_fingers else arm_obj
        if active_rig.animation_data is None:
            active_rig.animation_data_create()
        active_rig.animation_data.action = sampled['action']
        active_rig.animation_data.action_slot = sampled['slot']

        if sampled['prop_action'] is not None:
            if pinch_obj.animation_data is None:
                pinch_obj.animation_data_create()
            pinch_obj.animation_data.action = sampled['prop_action']
            pinch_obj.animation_data.action_slot = sampled['prop_slot']

        still_t = sampled['times'][sampled['still']]
        frames_total = sampled['frames_total']
        scene.frame_end = frames_total
        f_float = 1.0 + still_t * (frames_total - 1.0)
        scene.frame_set(int(round(f_float)), subframe=f_float - int(round(f_float)))

        # Compute target center from sampled frame
        frame_data = sampled['frames'][sampled['still']]
        if is_fingers:
            target_v = (0.0, 72.0, 0.0)
        else:
            pts = frame_data['j']
            ys = [p[1] for p in pts]
            xs = [p[0] for p in pts]
            mid_y = (min(ys) + max(ys)) * 0.5
            if recipe['surface'] in ('bar', 'board'):
                mid_y = max(mid_y, 82.0)
            tz = 14.0 if recipe['surface'] == 'board' else 0.0
            target_v = ((min(xs) + max(xs)) * 0.5, mid_y, tz)

        rig_builder.set_props_visibility(props, ex_id, recipe['surface'])
        rig_builder.aim_camera_for_exercise(cam_obj, target_v, view=view_ovr, yaw_override=yaw_ovr, dist_override=dist_ovr)

        out_png = os.path.join(RENDERS_DIR, f'{ex_id}.png')
        scene.render.filepath = out_png
        bpy.ops.render.render(write_still=True)
        paths.append(out_png)

    _set_rig_render_hidden(arm_obj, False)
    _set_rig_render_hidden(hands_obj, False)
    return paths


def compose_contact_sheet(image_specs, out_filename):
    """Compose a 4x2 contact sheet PNG from rendered 320x240 PNGs using Blender image + numpy."""
    cols, rows = 4, 2
    tile_w, tile_h = 320, 240
    sheet = np.zeros((rows * tile_h, cols * tile_w, 4), dtype=np.float32)

    for idx, (ex_id, _, _, _) in enumerate(image_specs):
        png_path = os.path.join(RENDERS_DIR, f'{ex_id}.png')
        img = bpy.data.images.load(png_path, check_existing=True)
        arr = np.array(img.pixels[:], dtype=np.float32).reshape((tile_h, tile_w, 4))
        bpy.data.images.remove(img)
        r = idx // cols
        c = idx % cols
        # Blender image pixels are bottom-to-top; top row is row = rows - 1
        y0 = (rows - 1 - r) * tile_h
        x0 = c * tile_w
        sheet[y0:y0 + tile_h, x0:x0 + tile_w, :] = arr

    out_img = bpy.data.images.new('ContactSheet', width=cols * tile_w, height=rows * tile_h, alpha=True)
    out_img.pixels.foreach_set(sheet.ravel())
    out_path = os.path.join(RENDERS_DIR, out_filename)
    out_img.filepath_raw = out_path
    out_img.file_format = 'PNG'
    out_img.save()
    bpy.data.images.remove(out_img)
    return out_path


def verify_exported_data(motion_ids, motions_out):
    """Run integrity checks on exported tracks before writing motions3d.mjs."""
    assert len(motions_out) == len(motion_ids), f'Count mismatch: {len(motions_out)} vs {len(motion_ids)}'
    for ex_id in motion_ids:
        assert ex_id in motions_out, f'Missing {ex_id}'
        m = motions_out[ex_id]
        assert len(m['times']) == len(m['frames']), f'times/frames length mismatch on {ex_id}'
        assert 0 <= m['still'] < len(m['frames']), f'still out of bounds on {ex_id}'
        if not m.get('fingers'):
            # Check bone length invariance across all frames
            seg_pairs = [
                (0, 1), (1, 2), (3, 4), (4, 5),
                (6, 7), (7, 8), (8, 9), (10, 11), (11, 12), (12, 13),
                (14, 15), (15, 16),
            ]
            tracks = [m['frames']] + ([m['alternate']] if 'alternate' in m else [])
            for tr in tracks:
                for a, b in seg_pairs:
                    lens = [math.dist(f['j'][a], f['j'][b]) for f in tr]
                    ratio = max(lens) / max(1e-6, min(lens))
                    assert ratio < 1.06, f'{ex_id} bone ({a},{b}) length ratio {ratio:.3f} >= 1.06'
        if ex_id in ('pinch-lift', 'pinch-hold', 'plate-pinch', 'plate-sit-up', 'dumbbell-crunch'):
            props_y = [f['prop'][1] for f in m['frames'] if 'prop' in f]
            assert len(props_y) == len(m['frames']) and max(props_y) > 25.0, f'{ex_id} prop invalid: {props_y[:4]}'
        if ex_id == 'chin-up':
            for fi, f in enumerate(m['frames']):
                dL = math.dist(f['j'][2], (-16, 145, 9))
                dR = math.dist(f['j'][5], (16, 145, 9))
                assert dL <= 1.5 and dR <= 1.5, f'chin-up frame {fi} wrist detached: dL={dL:.2f}, dR={dR:.2f}'
        if ex_id == 'alternating-one-arm-hang':
            for fi, f in enumerate(m['frames']):
                dL = math.dist(f['j'][2], (-22, 145, 9))
                dR = math.dist(f['j'][5], (22, 145, 9))
                assert min(dL, dR) <= 1.5, f'alternating-one-arm-hang frame {fi} no hand on bar: dL={dL:.2f}, dR={dR:.2f}'
        if ex_id == 'wall-lat-stretch':
            for ti, tr in enumerate([m['frames'], m['alternate']]):
                for fi, f in enumerate(tr):
                    for pt in f['j']:
                        assert (pt[0] >= -42.5 if ti == 0 else pt[0] <= 42.5), f'wall-lat-stretch track={ti} frame={fi} penetrates wall: {pt}'
        if ex_id == 'board-hang' or ex_id.startswith('bm-'):
            tracks = [m['frames']] + ([m['alternate']] if 'alternate' in m else [])
            for tr in tracks:
                for fi, f in enumerate(tr):
                    assert f['j'][14][2] > 14.2, f'{ex_id} frame {fi} pelvisZ={f["j"][14][2]} <= 14.2'
                    assert f['j'][15][2] > 14.2, f'{ex_id} frame {fi} chestZ={f["j"][15][2]} <= 14.2'
                    assert f['j'][16][2] > 14.2, f'{ex_id} frame {fi} headZ={f["j"][16][2]} <= 14.2'
                    assert f['cf'][2] < -0.5, f'{ex_id} frame {fi} cf[2]={f["cf"][2]} >= -0.5'
        if ex_id == 'bar-dip':
            for fi, f in enumerate(m['frames']):
                assert abs(f['j'][14][0]) <= 6.0 and abs(f['j'][15][0]) <= 6.0, f'bar-dip frame {fi} pelvis/chest X off-center'
                assert math.dist(f['j'][2], (-22, 100, 0)) <= 1.5 and math.dist(f['j'][5], (22, 100, 0)) <= 1.5, f'bar-dip frame {fi} wrists off parallel bars'
            dip_bot = m['frames'][m['still']]['j']
            assert dip_bot[0][1] < dip_bot[1][1] and dip_bot[3][1] < dip_bot[4][1], 'bar-dip bottom shoulders not below elbows'
        if ex_id == 'hanging-knee-to-bar':
            hkt_bot = m['frames'][m['still']]['j']
            assert max(hkt_bot[7][1], hkt_bot[11][1]) >= 128.0, f'hanging-knee-to-bar kneeY={max(hkt_bot[7][1], hkt_bot[11][1])} < 128'
        if not m.get('fingers'):
            tracks = [m['frames']] + ([m['alternate']] if 'alternate' in m else [])
            for ti, tr in enumerate(tracks):
                for fi, f in enumerate(tr):
                    j = f['j']
                    min_jy = min(pt[1] for pt in j)
                    assert min_jy >= 0.0, f'{ex_id} track={ti} frame={fi} minY={min_jy:.2f} < 0'
                    hip_lat = (Vector(j[10]) - Vector(j[6])).normalized()
                    for side_name, h_i, k_i, a_i in (('L', 6, 7, 8), ('R', 10, 11, 12)):
                        t_vec = (Vector(j[k_i]) - Vector(j[h_i])).normalized()
                        s_vec = (Vector(j[a_i]) - Vector(j[k_i])).normalized()
                        flex_deg = math.degrees(math.acos(max(-1.0, min(1.0, t_vec.dot(s_vec)))))
                        if flex_deg >= 12.0:
                            sin_v = t_vec.cross(s_vec).dot(hip_lat)
                            assert sin_v >= -0.12, f'{ex_id} track={ti} frame={fi} {side_name} hyperext sin={sin_v:.3f} flex={flex_deg:.1f}'
        if ex_id in ('pike-push-up', 'pike-shoulder-tap'):
            min_hy = min(min(f['j'][2][1], f['j'][5][1]) for f in m['frames'])
            min_fy = min(min(f['j'][8][1], f['j'][12][1]) for f in m['frames'])
            assert min_hy <= 8.0 and min_fy <= 8.0, f'{ex_id} not grounded: minHandY={min_hy:.2f}, minFootY={min_fy:.2f}'
        if ex_id == 'wall-hspu':
            min_head_y = min(f['j'][16][1] for f in m['frames'])
            assert min_head_y >= 12.0, f'wall-hspu minHeadY={min_head_y:.2f} < 12.0'
        if ex_id == 'l-sit-hold':
            min_foot_y = min(min(f['j'][8][1], f['j'][12][1]) for f in m['frames'])
            max_min_wr_y = max(min(f['j'][2][1], f['j'][5][1]) for f in m['frames'])
            assert min_foot_y >= 8.0, f'l-sit-hold minFootY={min_foot_y:.2f} < 8.0'
            assert max_min_wr_y <= 6.0, f'l-sit-hold lifted hands off floor: maxMinWristY={max_min_wr_y:.2f}'
        if ex_id == 'open-book':
            for fi, f in enumerate(m['frames']):
                j = f['j']
                for side_name, h_i, k_i, a_i in (('L', 6, 7, 8), ('R', 10, 11, 12)):
                    assert j[k_i][2] - j[h_i][2] >= 4.0, f'open-book frame={fi} {side_name} kneeZ-hipZ={j[k_i][2] - j[h_i][2]:.2f} < 4.0'
                    assert j[a_i][2] - j[k_i][2] <= -2.0, f'open-book frame={fi} {side_name} ankleZ-kneeZ={j[a_i][2] - j[k_i][2]:.2f} > -2.0'
        if ex_id == 'copenhagen-plank':
            def _seg_box_dist(a, b, bmin, bmax):
                best = float('inf')
                best_t = 0.0
                for step in range(41):
                    t = step / 40.0
                    p = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)
                    cx = max(bmin[0], min(bmax[0], p[0]))
                    cy = max(bmin[1], min(bmax[1], p[1]))
                    cz = max(bmin[2], min(bmax[2], p[2]))
                    d = math.sqrt((p[0] - cx) ** 2 + (p[1] - cy) ** 2 + (p[2] - cz) ** 2)
                    if d < best:
                        best, best_t = d, t
                lo = max(0.0, best_t - 1.0 / 40.0)
                hi = min(1.0, best_t + 1.0 / 40.0)
                for _ in range(30):
                    m1 = lo + (hi - lo) / 3.0
                    m2 = hi - (hi - lo) / 3.0
                    p1 = (a[0] + (b[0] - a[0]) * m1, a[1] + (b[1] - a[1]) * m1, a[2] + (b[2] - a[2]) * m1)
                    p2 = (a[0] + (b[0] - a[0]) * m2, a[1] + (b[1] - a[1]) * m2, a[2] + (b[2] - a[2]) * m2)
                    d1 = math.sqrt((p1[0] - max(bmin[0], min(bmax[0], p1[0]))) ** 2 + (p1[1] - max(bmin[1], min(bmax[1], p1[1]))) ** 2 + (p1[2] - max(bmin[2], min(bmax[2], p1[2]))) ** 2)
                    d2 = math.sqrt((p2[0] - max(bmin[0], min(bmax[0], p2[0]))) ** 2 + (p2[1] - max(bmin[1], min(bmax[1], p2[1]))) ** 2 + (p2[2] - max(bmin[2], min(bmax[2], p2[2]))) ** 2)
                    if d1 < d2:
                        hi = m2
                    else:
                        lo = m1
                tm = 0.5 * (lo + hi)
                pm = (a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm, a[2] + (b[2] - a[2]) * tm)
                return math.sqrt((pm[0] - max(bmin[0], min(bmax[0], pm[0]))) ** 2 + (pm[1] - max(bmin[1], min(bmax[1], pm[1]))) ** 2 + (pm[2] - max(bmin[2], min(bmax[2], pm[2]))) ** 2)

            tracks = [m['frames']] + ([m['alternate']] if 'alternate' in m else [])
            for ti, tr in enumerate(tracks):
                bx = -66.0 if ti == 0 else 66.0
                bmin = (bx - 16.0, 0.0, -18.0)
                bmax = (bx + 16.0, 29.0, 18.0)
                k_i, a_i, t_i = (11, 12, 13) if ti == 0 else (7, 8, 9)
                samples = [(float(fi), tr[fi]['j']) for fi in range(len(tr))]
                for fi in range(len(tr) - 1):
                    j0, j1 = tr[fi]['j'], tr[fi + 1]['j']
                    samples.append((fi + 0.5, [[j0[idx][c] + 0.5 * (j1[idx][c] - j0[idx][c]) for c in range(3)] for idx in range(len(j0))]))
                for fi_label, j in samples:
                    for ji in (7, 8, 9, 11, 12, 13):
                        p = j[ji]
                        in_box = (bx - 16.0 <= p[0] <= bx + 16.0) and (p[1] <= 29.0) and (abs(p[2]) <= 18.0)
                        assert not in_box, f'copenhagen-plank track={ti} frame={fi_label} j[{ji}]={p} penetrates step box bx={bx}'
                    shin_d = _seg_box_dist(j[k_i], j[a_i], bmin, bmax)
                    foot_d = _seg_box_dist(j[a_i], j[t_i], bmin, bmax)
                    assert shin_d >= 5.6, f'copenhagen-plank track={ti} frame={fi_label} bottom shin capsule dist={shin_d:.2f} < 5.6'
                    assert foot_d >= 4.6, f'copenhagen-plank track={ti} frame={fi_label} bottom foot capsule dist={foot_d:.2f} < 4.6'
                    assert min(j[1][1], j[4][1]) >= 4.0, f'copenhagen-plank track={ti} frame={fi_label} elbowY={min(j[1][1], j[4][1]):.2f} < 4.0'
        if ex_id == 'side-plank':
            for fi, f in enumerate(m['frames']):
                j = f['j']
                assert min(j[1][1], j[4][1]) >= 4.0, f'side-plank frame={fi} elbowY={min(j[1][1], j[4][1]):.2f} < 4.0'
        if ex_id in ('wall-hspu', 'pike-push-up', 'pike-shoulder-tap', 'bird-dog', 'wall-handstand', 'handstand-step'):
            for fi, f in enumerate(m['frames']):
                j = f['j']
                min_w = min(j[2][1], j[5][1])
                assert min_w >= 3.5, f'{ex_id} frame={fi} minWristY={min_w:.2f} < 3.5'
        if ex_id == 'bird-dog':
            max_min_hy = max(min(f['j'][2][1], f['j'][5][1]) for f in m['frames'])
            assert max_min_hy <= 5.5, f'bird-dog supporting palm hover maxMinHandY={max_min_hy:.2f} > 5.5'
        if ex_id == 'hamstring-walkout':
            for fi, f in enumerate(m['frames']):
                j = f['j']
                min_a = min(j[8][1], j[12][1])
                assert min_a >= 3.5, f'hamstring-walkout frame={fi} minAnkleY={min_a:.2f} < 3.5'


def write_motions_mjs(motions_out):
    header = (
        "// Auto-generated by tools/blender/export_motions.py via headless Blender 5.3.0.\n"
        "// Zero external dependencies. Coordinates in viewer3d world units (80 u/m).\n"
        "export const MOTIONS_3D_VERSION = '2.0.0';\n"
        "export const MOTIONS_3D = "
    )
    body = json.dumps(motions_out, separators=(',', ':'))
    with open(MOTIONS_OUT, 'w', encoding='utf-8') as f:
        f.write(header + body + ';\n')
    return os.path.getsize(MOTIONS_OUT)


def verify_mocap_tracks(mocap_motions):
    """Run core anatomical bone-length, floor-clearance, and knee-hyperextension checks on mocap tracks."""
    seg_pairs = [
        (0, 1), (1, 2), (3, 4), (4, 5),
        (6, 7), (7, 8), (8, 9), (10, 11), (11, 12), (12, 13),
        (14, 15), (15, 16),
    ]
    for ex_id, m in mocap_motions.items():
        assert len(m['times']) == len(m['frames']), f'mocap times/frames mismatch on {ex_id}'
        assert 0 <= m['still'] < len(m['frames']), f'mocap still out of bounds on {ex_id}'
        if m.get('fingers'):
            continue
        tracks = [m['frames']] + ([m['alternate']] if 'alternate' in m else [])
        for ti, tr in enumerate(tracks):
            for a, b in seg_pairs:
                lens = [math.dist(f['j'][a], f['j'][b]) for f in tr]
                ratio = max(lens) / max(1e-6, min(lens))
                assert ratio < 1.06, f'mocap {ex_id} track={ti} bone ({a},{b}) ratio {ratio:.3f} >= 1.06'
            for fi, f in enumerate(tr):
                j = f['j']
                min_jy = min(pt[1] for pt in j)
                assert min_jy >= 0.0, f'mocap {ex_id} track={ti} frame={fi} minY={min_jy:.2f} < 0'
                hip_lat = (Vector(j[10]) - Vector(j[6])).normalized()
                for side_name, h_i, k_i, a_i in (('L', 6, 7, 8), ('R', 10, 11, 12)):
                    t_vec = (Vector(j[k_i]) - Vector(j[h_i])).normalized()
                    s_vec = (Vector(j[a_i]) - Vector(j[k_i])).normalized()
                    flex_deg = math.degrees(math.acos(max(-1.0, min(1.0, t_vec.dot(s_vec)))))
                    if flex_deg >= 12.0:
                        sin_v = t_vec.cross(s_vec).dot(hip_lat)
                        assert sin_v >= -0.12, f'mocap {ex_id} track={ti} frame={fi} {side_name} hyperext sin={sin_v:.3f} flex={flex_deg:.1f}'


def write_mocap_mjs(updated_motions):
    """Update MOCAP_MOTIONS_3D inside mocap-exercises.mjs while preserving header & MOCAP_EXERCISES metadata."""
    with open(MOCAP_OUT, 'r', encoding='utf-8') as f:
        txt = f.read()
    m_start = txt.index('export const MOCAP_MOTIONS_3D = ')
    ex_start = txt.index('export const MOCAP_EXERCISES = ')
    raw_json = txt[m_start + len('export const MOCAP_MOTIONS_3D = '):ex_start].strip()
    if raw_json.endswith(';'):
        raw_json = raw_json[:-1]
    existing = json.loads(raw_json)
    merged = {}
    for k, v in existing.items():
        merged[k] = updated_motions[k] if k in updated_motions else v
    for k, v in updated_motions.items():
        if k not in merged:
            merged[k] = v
    verify_mocap_tracks(merged)
    prefix = txt[:m_start]
    suffix = txt[ex_start:]
    body = json.dumps(merged, separators=(',', ':'))
    out_txt = prefix + 'export const MOCAP_MOTIONS_3D = ' + body + ';\n' + suffix
    with open(MOCAP_OUT, 'w', encoding='utf-8') as f:
        f.write(out_txt)
    return os.path.getsize(MOCAP_OUT), len(merged)


def run_export(render_cycles=True, showcase_ids=None, export_mocap=False):
    t0 = time.time()
    os.makedirs(EXPORTS_DIR, exist_ok=True)
    os.makedirs(RENDERS_DIR, exist_ok=True)

    motion_ids = load_motion_ids()
    recipes = motion_recipes.build_all_recipes()

    missing = [mid for mid in motion_ids if mid not in recipes]
    if missing:
        raise RuntimeError(f'Missing recipes for {len(missing)} IDs: {missing}')

    active_showcase = set(GLB_SHOWCASE_IDS if showcase_ids is None else showcase_ids)
    need_meshes = bool(render_cycles or active_showcase)

    rig_builder.reset_scene()
    arm_obj = rig_builder.build_fieldwork_rig(with_meshes=need_meshes)
    hands_obj = rig_builder.build_hands_rig(with_meshes=need_meshes)
    if need_meshes:
        props = rig_builder.build_props()
        pinch_obj = props['pinch_root']
        cam_obj = rig_builder.setup_render_studio()
    else:
        props = {}
        pinch_obj = bpy.data.objects.new('pinch_block', None)
        bpy.context.scene.collection.objects.link(pinch_obj)
        pinch_obj.rotation_mode = 'XYZ'
        cam_obj = None

    motions_out = {}
    sampled_map = {}

    for ex_id in motion_ids:
        rec = recipes[ex_id]
        is_fingers = rec['fingers']
        active_rig = hands_obj if is_fingers else arm_obj

        s_main = sample_track(active_rig, pinch_obj, rec, rec['frames'], is_fingers=is_fingers)
        sampled_map[ex_id] = s_main

        entry = {
            'label': rec['label'],
            'seconds': rec['seconds'],
            'once': rec['once'],
            'view': rec['view'],
            'surface': rec['surface'],
            'still': s_main['still'],
            'times': s_main['times'],
            'frames': s_main['frames'],
        }
        if is_fingers:
            entry['fingers'] = True
        if rec['gripDetail'] is not None:
            entry['gripDetail'] = rec['gripDetail']

        if rec['alternate'] is not None:
            s_alt = sample_track(active_rig, pinch_obj, rec, rec['alternate'], is_fingers=is_fingers)
            entry['alternate'] = s_alt['frames']

        motions_out[ex_id] = entry

        if ex_id in active_showcase:
            export_glb(arm_obj, hands_obj, props, pinch_obj, rec, s_main)

    verify_exported_data(motion_ids, motions_out)
    size_bytes = write_motions_mjs(motions_out)
    t_export = time.time() - t0
    print(f'[BlenderExport] Exported {len(motions_out)} exercises -> motions3d.mjs ({size_bytes} bytes) in {t_export:.2f}s')
    if active_showcase:
        print(f'[BlenderExport] Exported {len(active_showcase)} GLBs -> {EXPORTS_DIR}')

    if export_mocap and hasattr(motion_recipes, 'build_mocap_recipes'):
        t_m0 = time.time()
        mocap_recipes = motion_recipes.build_mocap_recipes()
        mocap_out = {}
        for ex_id, rec in mocap_recipes.items():
            is_fingers = rec['fingers']
            active_rig = hands_obj if is_fingers else arm_obj
            s_main = sample_track(active_rig, pinch_obj, rec, rec['frames'], is_fingers=is_fingers)
            entry = {
                'label': rec['label'],
                'seconds': rec['seconds'],
                'once': rec['once'],
                'view': rec['view'],
                'surface': rec['surface'],
                'still': s_main['still'],
                'times': s_main['times'],
                'frames': s_main['frames'],
            }
            if is_fingers:
                entry['fingers'] = True
            if rec['gripDetail'] is not None:
                entry['gripDetail'] = rec['gripDetail']
            if rec['alternate'] is not None:
                s_alt = sample_track(active_rig, pinch_obj, rec, rec['alternate'], is_fingers=is_fingers)
                entry['alternate'] = s_alt['frames']
            mocap_out[ex_id] = entry
        m_bytes, m_count = write_mocap_mjs(mocap_out)
        print(f'[BlenderExport] Updated {len(mocap_out)}/{m_count} mocap exercises -> mocap-exercises.mjs ({m_bytes} bytes) in {time.time() - t_m0:.2f}s')

    if render_cycles:
        t_render0 = time.time()
        render_paths = render_verification_frames(arm_obj, hands_obj, props, pinch_obj, cam_obj, recipes, sampled_map)
        cs1 = compose_contact_sheet(RENDER_SHEET_1, 'contact_sheet_1_climbing_pinch.png')
        cs2 = compose_contact_sheet(RENDER_SHEET_2, 'contact_sheet_2_running_freeletics.png')
        cs3 = compose_contact_sheet(RENDER_SHEET_3, 'contact_sheet_3_m1_bar_hangs.png')
        cs4 = compose_contact_sheet(RENDER_SHEET_4, 'contact_sheet_4_m2_floor_wall.png')
        t_render = time.time() - t_render0
        print(f'[BlenderExport] Rendered {len(render_paths)} Cycles CPU PNGs + 4 contact sheets ({cs1}, {cs2}, {cs3}, {cs4}) in {t_render:.2f}s')

    return len(motions_out), size_bytes


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    skip_renders = '--skip-renders' in argv
    skip_glbs = '--skip-glbs' in argv
    export_mocap = '--export-mocap' in argv
    run_export(
        render_cycles=not skip_renders,
        showcase_ids=[] if skip_glbs else None,
        export_mocap=export_mocap,
    )


if __name__ == '__main__':
    main()
