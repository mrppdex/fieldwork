"""
Retarget Fieldwork 17-joint + chestForward + gripDetail motion frames onto
the Mixamo humanoid rig (assets/human_rig.glb) in Blender 5.3.0 and render
verification frames.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python tools/blender/humanoid_retarget.py
"""
import json
import math
import os
import sys
import bpy
from mathutils import Vector, Matrix, Quaternion

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..'))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import rig_builder

RIG_GLB = os.path.join(REPO_ROOT, 'assets', 'human_rig.glb')
MOTIONS_MJS = os.path.join(REPO_ROOT, 'motions3d.mjs')
RENDERS_DIR = os.path.join(SCRIPT_DIR, 'renders')
SCALE = 80.0


def load_motions():
    with open(MOTIONS_MJS, 'r', encoding='utf-8') as f:
        txt = f.read()
    marker = 'export const MOTIONS_3D = '
    idx = txt.index(marker) + len(marker)
    raw = txt[idx:].strip()
    if raw.endswith(';'):
        raw = raw[:-1]
    return json.loads(raw)


def v2b(pt):
    return Vector((pt[0] / SCALE, -pt[2] / SCALE, pt[1] / SCALE))


def v2b_dir(d):
    return Vector((d[0], -d[2], d[1])).normalized()


def basis_from_up_front(up, front):
    u = up.normalized()
    f = (front - u * front.dot(u))
    if f.length < 1e-4:
        f = Vector((0, -1, 0)) - u * (-u.y)
    f.normalize()
    right = u.cross(f).normalized()
    # Blender bone local Y = up, local -Z = front, local X = right? Wait:
    # Let's build rotation matrix from world basis [X, Y, Z]
    # In Mixamo rest pose (facing -Y, standing +Z):
    #   +X = left (-X right), wait: Mixamo LeftArm is at +X!
    #   So +X = character's left, -Y = character's front, +Z = character's up.
    left = (-right).normalized()
    # Columns: [left, -front, up] -> det = +1
    m = Matrix((
        (left.x, -f.x, u.x),
        (left.y, -f.y, u.y),
        (left.z, -f.z, u.z),
    ))
    return m.to_quaternion()


def capture_rest_state(arm):
    """Capture each bone's bind-pose world quaternion, length, and world direction to its primary child."""
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
    bpy.context.view_layer.update()

    rest = {}
    mw = arm.matrix_world
    child_map = {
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
    }
    for bname, cname in child_map.items():
        pb = arm.pose.bones.get(bname)
        cb = arm.pose.bones.get(cname)
        if not pb or not cb:
            continue
        p0 = mw @ pb.head
        p1 = mw @ cb.head
        d = (p1 - p0)
        length = d.length
        dir_v = d.normalized() if length > 1e-6 else Vector((0.0, 0.0, 1.0))
        front_v = Vector((0.0, 0.0, 1.0)) if abs(dir_v.y) > 0.9 else Vector((0.0, -1.0, 0.0))
        rest[bname] = {
            'dir': dir_v,
            'len': length,
            'world_q': (mw @ pb.matrix).to_quaternion().normalized(),
            'front': front_v,
            'head_world': p0.copy(),
        }
    l_foot_dir = rest.get('mixamorig:LeftFoot', {}).get('dir', Vector((0.0, -0.775, -0.632)))
    r_foot_dir = rest.get('mixamorig:RightFoot', {}).get('dir', Vector((0.0, -0.775, -0.632)))
    l_foot_h = math.hypot(l_foot_dir.x, l_foot_dir.y)
    r_foot_h = math.hypot(r_foot_dir.x, r_foot_dir.y)
    rest['_metrics'] = {
        'armL1': rest.get('mixamorig:LeftArm', {}).get('len', 0.2616),
        'armL2': rest.get('mixamorig:LeftForeArm', {}).get('len', 0.2662),
        'legL1': rest.get('mixamorig:LeftUpLeg', {}).get('len', 0.4169),
        'legL2': rest.get('mixamorig:LeftLeg', {}).get('len', 0.4184),
        'palm_offset': rest.get('mixamorig:LeftHand', {}).get('len', 0.0896),
        'foot_bone_len': rest.get('mixamorig:LeftFoot', {}).get('len', 0.130),
        'toe_base_rest_z': rest.get('mixamorig:LeftToeBase', {}).get('head_world', Vector((0, 0, 0.0005))).z,
        'rest_foot_pitch_L': math.atan2(l_foot_dir.z, max(l_foot_h, 1e-5)),
        'rest_foot_pitch_R': math.atan2(r_foot_dir.z, max(r_foot_h, 1e-5)),
        'hips_to_shoulder': (
            rest['mixamorig:LeftArm']['head_world'].z - rest['mixamorig:Hips']['head_world'].z
            if 'mixamorig:LeftArm' in rest and 'mixamorig:Hips' in rest else 0.3739
        ),
        'hips_to_upleg': (
            rest['mixamorig:LeftUpLeg']['head_world'].z - rest['mixamorig:Hips']['head_world'].z
            if 'mixamorig:LeftUpLeg' in rest and 'mixamorig:Hips' in rest else -0.0634
        ),
    }
    return rest


def aim_bone_world(arm, rest, bone_name, target_dir, pole_hint=None):
    """Exact swing-twist world solver matching Three.js bone.quaternion = parentWorldQ^-1 * desiredWorldQ."""
    pb = arm.pose.bones.get(bone_name)
    r = rest.get(bone_name)
    if not pb or not r or target_dir.length < 1e-5:
        return
    tgt = target_dir.normalized()
    q_swing = r['dir'].rotation_difference(tgt)
    desired_q = q_swing @ r['world_q']

    if pole_hint is not None and pole_hint.length > 1e-5:
        cur_front = q_swing @ r['front']
        proj_cur = cur_front - tgt * cur_front.dot(tgt)
        proj_pole = pole_hint - tgt * pole_hint.dot(tgt)
        if proj_cur.length > 1e-4 and proj_pole.length > 1e-4:
            q_twist = proj_cur.normalized().rotation_difference(proj_pole.normalized())
            desired_q = q_twist @ desired_q

    if pb.parent:
        parent_w = (arm.matrix_world @ pb.parent.matrix).to_quaternion()
        rest_local_q = (pb.parent.bone.matrix_local.inverted() @ pb.bone.matrix_local).to_quaternion()
        base_w = parent_w @ rest_local_q
    else:
        base_w = (arm.matrix_world @ pb.bone.matrix_local).to_quaternion()

    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = base_w.inverted() @ desired_q
    bpy.context.view_layer.update()


def _smoothstep_b(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a))) if abs(b - a) > 1e-8 else (1.0 if x >= b else 0.0)
    return t * t * (3.0 - 2.0 * t)


def solve_two_bone_ik_b(root_pos, target_pos, bend_pole_pos, l1, l2, fallback_pole, is_leg=False):
    to_t = target_pos - root_pos
    raw_d = to_t.length
    min_d = abs(l1 - l2) + 1e-4
    max_d = l1 + l2 - 1e-4
    dir_t = to_t.normalized() if raw_d > 1e-6 else fallback_pole.normalized()
    dist = max(min_d, min(max_d, raw_d))

    cos_a = max(-1.0, min(1.0, (l1 * l1 + dist * dist - l2 * l2) / (2.0 * l1 * dist)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))

    pole_vec = bend_pole_pos - root_pos
    pole_scale = max(pole_vec.length, l1 + l2)
    bend_proj = pole_vec - dir_t * pole_vec.dot(dir_t)
    fb_proj = fallback_pole - dir_t * fallback_pole.dot(dir_t)
    if fb_proj.length < 1e-4:
        fb = Vector((1.0, 0.0, 0.0)) if abs(dir_t.x) < 0.9 else Vector((0.0, 0.0, 1.0))
        fb_proj = fb - dir_t * fb.dot(dir_t)
    fb_proj.normalize()

    perp_len = bend_proj.length
    lo = (0.004 if is_leg else 0.02) * pole_scale
    thresh = (0.03 if is_leg else 0.14) * pole_scale
    bend_dir = fb_proj.copy()
    if perp_len > 1e-6:
        bend_proj /= perp_len
        w = _smoothstep_b(lo, thresh, perp_len)
        blended = fb_proj.lerp(bend_proj, w)
        if blended.length > 1e-6:
            bend_dir = blended.normalized()

    mid_pos = root_pos + dir_t * (l1 * cos_a) + bend_dir * (l1 * sin_a)
    end_pos = root_pos + dir_t * dist
    return {
        'dir1': (mid_pos - root_pos).normalized(),
        'dir2': (end_pos - mid_pos).normalized(),
        'bend_dir': bend_dir,
        'mid_pos': mid_pos,
        'end_pos': end_pos,
    }


def orient_hand_world(arm, rest, side, finger_dir, palm_normal):
    bname = f'mixamorig:{side}Hand'
    pb = arm.pose.bones.get(bname)
    r = rest.get(bname)
    if not pb or not r or finger_dir.length < 1e-5:
        return
    f = finger_dir.normalized()
    p = palm_normal - f * palm_normal.dot(f)
    if p.length < 1e-4:
        fb = Vector((0.0, 0.0, -1.0)) if abs(f.z) < 0.9 else Vector((0.0, -1.0, 0.0))
        p = fb - f * fb.dot(f)
    p.normalize()

    # In viewer3d/GLB: colX = ±f (GLB +X = Left), colY = -p (GLB +Y = back of hand), colZ = colX x colY.
    # In Blender: (vx, vy, vz)_GLB -> (vx, -vz, vy)_B
    # Rest bone axes in Blender: local X = +X_B, local Y = +Z_B (+Y_GLB), local Z = -Y_B (+Z_GLB)
    # Wait: desired_world_q maps rest bone local axes to desired world axes!
    # In Mixamo GLB, rest bone matrix is identity, so in Blender the imported armature object
    # has 90-deg X rotation; r['world_q'] * (rest bone basis) already encodes world orientation!
    # Simpler & exact: use swing-twist with aim_bone_world:
    # rest['dir'] = (±1, 0, 0), rest['front'] = (0, -1, 0) [GLB +Z = thumb],
    # Wait: back of hand in GLB is +Y (= +Z_B), so palm_normal = -back_of_hand!
    # Using two perpendicular axes: swing r['dir'] -> f, then twist (-back_of_hand) to -p:
    aim_bone_world(arm, rest, bname, f, pole_hint=None)
    # Now align palm normal (-Z in Blender? Let's measure rest palm normal from world_q):
    cur_world_q = (arm.matrix_world @ pb.matrix).to_quaternion()
    # In GLB, palm outward normal is (0, -1, 0)_GLB = (0, 0, -1)_B.
    # Since rest bone world_q transforms rest local axes, invert r['world_q'] from cur_world_q:
    cur_glb_rot = cur_world_q @ r['world_q'].inverted()
    cur_palm_b = cur_glb_rot @ Vector((0.0, 0.0, -1.0))
    proj_cur = cur_palm_b - f * cur_palm_b.dot(f)
    if proj_cur.length > 1e-4:
        q_tw = proj_cur.normalized().rotation_difference(p)
        desired_q = q_tw @ cur_world_q
        if pb.parent:
            parent_w = (arm.matrix_world @ pb.parent.matrix).to_quaternion()
            rest_local_q = (pb.parent.bone.matrix_local.inverted() @ pb.bone.matrix_local).to_quaternion()
            base_w = parent_w @ rest_local_q
        else:
            base_w = (arm.matrix_world @ pb.bone.matrix_local).to_quaternion()
        pb.rotation_quaternion = base_w.inverted() @ desired_q
        bpy.context.view_layer.update()


def curl_fingers_b(arm, grip_detail=None):
    curls = (grip_detail or {}).get('fingerCurl', [0.18, 0.20, 0.22, 0.22])
    thumb_pos = (grip_detail or {}).get('thumbPos', 'relaxed')
    groups = ['Index', 'Middle', 'Ring', 'Pinky']
    for side in ('Left', 'Right'):
        s = 1.0 if side == 'Left' else -1.0
        # In Mixamo GLB: Left finger curl axis (0, 0, -1), Right (0, 0, +1).
        # Since Mixamo GLB bones have identity local orientation in GLB, in Blender local space
        # (which matches GLB local space before armature 90° X root rotation):
        curl_axis = Vector((0.0, 0.0, -s))
        for fi, fg in enumerate(groups):
            c = curls[fi] if fi < len(curls) else 0.2
            ang = c * 1.15
            for seg in ('1', '2', '3'):
                pb = arm.pose.bones.get(f'mixamorig:{side}Hand{fg}{seg}')
                if pb:
                    w = 0.85 if seg == '1' else 1.0
                    pb.rotation_quaternion = Quaternion(curl_axis, ang * w)
        t_axis = Vector((0.536, 0.775 * s, -0.155 * s)).normalized()
        t_angles = (
            (0.55, 0.45, 0.35) if thumb_pos in ('wrap', 'tucked')
            else (-0.25, 0.15, 0.15) if thumb_pos == 'pinch'
            else (0.38, 0.32, 0.25) if thumb_pos == 'opposed'
            else (0.06, 0.05, 0.04) if thumb_pos == 'open'
            else (0.12, 0.10, 0.08)
        )
        for idx, seg in enumerate(('1', '2', '3')):
            pb = arm.pose.bones.get(f'mixamorig:{side}HandThumb{seg}')
            if pb:
                pb.rotation_quaternion = Quaternion(t_axis, t_angles[idx])
    bpy.context.view_layer.update()


def pose_humanoid_from_frame(arm, rest, frame, grip_detail=None):
    j = [v2b(pt) for pt in frame['j']]
    cf = v2b_dir(frame['cf'])
    m = rest['_metrics']

    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
    bpy.context.view_layer.update()

    pelvis = j[14]
    chest = j[15]
    head = j[16]
    spine_up = (chest - pelvis).normalized()

    # Pelvis vs chest twist
    hip_across = j[10] - j[6]
    pelvis_fwd = hip_across.cross(spine_up)
    if pelvis_fwd.length < 1e-4:
        pelvis_fwd = cf.copy()
    else:
        pelvis_fwd.normalize()
        if pelvis_fwd.dot(cf) < 0.0:
            pelvis_fwd = -pelvis_fwd

    # 2-constraint (hips, shoulders) torso relaxation
    sh_ctr = chest.copy()
    hp_ctr = sh_ctr - spine_up * m['hips_to_shoulder']
    max_arm = (m['armL1'] + m['armL2']) * 0.99
    max_leg = (m['legL1'] + m['legL2']) * 0.99
    for _ in range(6):
        for sh_idx, wr_idx in ((3, 5), (0, 2)):
            sh_off = j[sh_idx] - chest
            sh_p = sh_ctr + sh_off
            d = (j[wr_idx] - sh_p).length
            if d > max_arm and d > 1e-5:
                sh_ctr += (j[wr_idx] - sh_p) * ((d - max_arm) / d)
        hp_ctr = sh_ctr - spine_up * m['hips_to_shoulder']
        for hip_idx, an_idx in ((10, 12), (6, 8)):
            hp_off = j[hip_idx] - pelvis
            up_p = hp_ctr + spine_up * m['hips_to_upleg'] + hp_off
            d = (j[an_idx] - up_p).length
            if d > max_leg and d > 1e-5:
                hp_ctr += (j[an_idx] - up_p) * ((d - max_leg) / d)
        sh_ctr = hp_ctr + spine_up * m['hips_to_shoulder']

    hips_pb = arm.pose.bones['mixamorig:Hips']
    hips_rest_world = arm.matrix_world @ hips_pb.bone.matrix_local.translation
    hips_pb.location = (hips_pb.bone.matrix_local.to_3x3().inverted()) @ (hp_ctr - hips_rest_world)
    bpy.context.view_layer.update()

    aim_bone_world(arm, rest, 'mixamorig:Hips', spine_up, pole_hint=pelvis_fwd)
    aim_bone_world(arm, rest, 'mixamorig:Spine', spine_up, pole_hint=pelvis_fwd.lerp(cf, 0.35).normalized())
    aim_bone_world(arm, rest, 'mixamorig:Spine1', spine_up, pole_hint=pelvis_fwd.lerp(cf, 0.70).normalized())
    aim_bone_world(arm, rest, 'mixamorig:Spine2', spine_up, pole_hint=cf)

    head_up = (head - chest).normalized() if (head - chest).length > 1e-4 else spine_up
    mw = arm.matrix_world
    spine2_pb = arm.pose.bones.get('mixamorig:Spine2')
    if spine2_pb:
        spine_left = ((mw @ spine2_pb.matrix).to_quaternion() @ Vector((1.0, 0.0, 0.0))).normalized()
    else:
        spine_left = spine_up.cross(cf).normalized() if spine_up.cross(cf).length > 1e-4 else Vector((1.0, 0.0, 0.0))
    sag_pole = spine_left.cross(head_up)
    sag_len = sag_pole.length
    fb_head = pelvis_fwd - head_up * pelvis_fwd.dot(head_up)
    if fb_head.length < 1e-3:
        fb_head = Vector((0.0, -1.0, 0.0)) - head_up * (-head_up.y)
    if fb_head.length < 1e-3:
        fb_head = Vector((1.0, 0.0, 0.0))
    fb_head.normalize()
    w_sag = _smoothstep_b(0.15, 0.45, sag_len)
    head_pole = fb_head.lerp(sag_pole / sag_len, w_sag).normalized() if sag_len > 1e-4 else fb_head
    aim_bone_world(arm, rest, 'mixamorig:Neck', head_up, pole_hint=head_pole)
    aim_bone_world(arm, rest, 'mixamorig:Head', head_up, pole_hint=head_pole)
    # Clavicles & 2-bone IK arms + forearm pronation/supination parity (j[0..2] = Mixamo Right, j[3..5] = Mixamo Left)
    for side, sh_idx, el_idx, wr_idx in (('Right', 0, 1, 2), ('Left', 3, 4, 5)):
        side_sign = 1.0 if side == 'Left' else -1.0
        clav_pb = arm.pose.bones.get(f'mixamorig:{side}Shoulder')
        arm_pb = arm.pose.bones.get(f'mixamorig:{side}Arm')
        if clav_pb and arm_pb:
            clav_head = mw @ clav_pb.head
            base_arm = mw @ arm_pb.head
            to_wr = j[wr_idx] - base_arm
            shrug = max(0.0, to_wr.normalized().dot(spine_up)) if to_wr.length > 1e-4 else 0.0
            base_dir = (base_arm - clav_head).normalized()
            blend_w = _smoothstep_b(0.10, 0.35, shrug)
            if blend_w > 1e-4:
                shrug_w = blend_w * min(0.32, shrug * 0.32)
                clav_tgt = base_dir.lerp((j[wr_idx] - clav_head).normalized(), shrug_w).normalized()
                aim_bone_world(arm, rest, f'mixamorig:{side}Shoulder', clav_tgt, pole_hint=cf)
                if blend_w < 1.0 - 1e-4:
                    clav_pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(clav_pb.rotation_quaternion, blend_w)
                    bpy.context.view_layer.update()
        arm_pos = mw @ arm_pb.head
        ik = solve_two_bone_ik_b(arm_pos, j[wr_idx], j[el_idx], m['armL1'], m['armL2'], -cf, is_leg=False)
        arm_front = -ik['bend_dir']

        # Hand orientation + anatomical wrist flexion/extension clamp (<= 85 deg)
        f_orth = ik['dir2'].normalized()
        p_raw = cf if (j[wr_idx] - arm_pos).z < 0.2 else Vector((0.0, 0.0, -1.0))
        p_orth = p_raw - f_orth * p_raw.dot(f_orth)
        if p_orth.length < 1e-4:
            fb_p = Vector((0.0, 0.0, -1.0)) if abs(f_orth.z) < 0.9 else Vector((0.0, -1.0, 0.0))
            p_orth = fb_p - f_orth * fb_p.dot(f_orth)
        p_orth.normalize()
        min_wrist_dot = 0.08
        c_wrist = f_orth.dot(ik['dir2'])
        if c_wrist < min_wrist_dot:
            f_perp = f_orth - ik['dir2'] * c_wrist
            if f_perp.length < 1e-3:
                f_perp = p_orth - ik['dir2'] * p_orth.dot(ik['dir2'])
            if f_perp.length < 1e-3:
                fb = Vector((1.0, 0.0, 0.0)) if abs(ik['dir2'].x) < 0.9 else Vector((0.0, 0.0, 1.0))
                f_perp = fb - ik['dir2'] * fb.dot(ik['dir2'])
            f_perp.normalize()
            sin_max = math.sqrt(1.0 - min_wrist_dot * min_wrist_dot)
            f_clamped = (ik['dir2'] * min_wrist_dot + f_perp * sin_max).normalized()
            q_clamp = f_orth.rotation_difference(f_clamped)
            p_orth = (q_clamp @ p_orth)
            p_orth = (p_orth - f_clamped * p_orth.dot(f_clamped)).normalized()
            f_orth = f_clamped

        hand_col_z = (f_orth if side == 'Left' else -f_orth).cross(-p_orth).normalized()
        hand_pole1 = hand_col_z - ik['dir1'] * hand_col_z.dot(ik['dir1'])
        hand_pole2 = hand_col_z - ik['dir2'] * hand_col_z.dot(ik['dir2'])
        cos_elbow = max(-1.0, min(1.0, ik['dir1'].dot(ik['dir2'])))
        sin_elbow = math.sqrt(max(0.0, 1.0 - cos_elbow * cos_elbow))
        arm_front_ortho = arm_front - ik['dir1'] * arm_front.dot(ik['dir1'])
        arm_front_ortho = arm_front_ortho.normalized() if arm_front_ortho.length > 1e-3 else arm_front
        arm_pole = arm_front_ortho.copy()
        if hand_pole1.length > 1e-4:
            hand_pole1.normalize()
            dot_p1 = max(-1.0, min(1.0, arm_front_ortho.dot(hand_pole1)))
            ang1 = math.acos(dot_p1)
            straight_w = _smoothstep_b(0.45, 0.96, cos_elbow)
            max_arm_roll = math.pi if sin_elbow <= 0.32 else math.asin(0.32 / sin_elbow)
            is_full_straight = straight_w >= 0.99 and max_arm_roll >= math.pi - 0.05
            anti_flip = 1.0 if is_full_straight else _smoothstep_b(-0.98, -0.82, dot_p1)
            arm_roll = min(ang1 * straight_w * anti_flip, max_arm_roll)
            if arm_roll > 1e-4:
                rot_ax = arm_front_ortho.cross(hand_pole1)
                rot_ax = (ik['dir1'] * side_sign) if rot_ax.length < 1e-4 else rot_ax.normalized()
                ax_sign = 1.0 if rot_ax.dot(ik['dir1']) >= 0.0 else -1.0
                arm_pole = Quaternion(ik['dir1'], arm_roll * ax_sign) @ arm_front_ortho
        aim_bone_world(arm, rest, f'mixamorig:{side}Arm', ik['dir1'], pole_hint=arm_pole)

        fore_pole = arm_pole.copy()
        if arm_pb and hand_pole2.length > 1e-4:
            hand_pole2.normalize()
            q_arm_w = (mw @ arm_pb.matrix).to_quaternion()
            actual_arm_y = q_arm_w @ Vector((0.0, 0.0, 1.0))  # GLB +Y is Blender +Z
            perp_len = math.sqrt(max(0.0, 1.0 - actual_arm_y.dot(ik['dir2']) ** 2))
            arm_side_ax = ik['dir2'].cross(actual_arm_y)
            base_fore_pole = arm_side_ax if side == 'Left' else -arm_side_ax
            if base_fore_pole.length > 1e-4:
                base_fore_pole.normalize()
                cos_ang_f = max(-1.0, min(1.0, base_fore_pole.dot(hand_pole2)))
                ang_f = math.acos(cos_ang_f)
                max_roll_f = math.acos(max(-1.0, min(1.0, 0.725 / max(perp_len, 0.725))))
                anti_flip_f = 1.0 if max_roll_f >= math.pi - 0.05 else _smoothstep_b(-0.99, -0.92, cos_ang_f)
                roll_f = min(ang_f * 0.96 * anti_flip_f, max_roll_f)
                rot_f = base_fore_pole.cross(hand_pole2)
                rot_f = (ik['dir2'] * side_sign) if rot_f.length < 1e-4 else rot_f.normalized()
                fore_pole = Quaternion(rot_f, roll_f) @ base_fore_pole
        aim_bone_world(arm, rest, f'mixamorig:{side}ForeArm', ik['dir2'], pole_hint=fore_pole)
        orient_hand_world(arm, rest, side, f_orth, p_orth)

    # 2-bone IK legs + shin-anterior foot pole + smooth ToeBase
    for side, hip_idx, kn_idx, an_idx, to_idx in (('Right', 6, 7, 8, 9), ('Left', 10, 11, 12, 13)):
        up_pb = arm.pose.bones.get(f'mixamorig:{side}UpLeg')
        up_pos = mw @ up_pb.head
        ik = solve_two_bone_ik_b(up_pos, j[an_idx], j[kn_idx], m['legL1'], m['legL2'], pelvis_fwd, is_leg=True)
        aim_bone_world(arm, rest, f'mixamorig:{side}UpLeg', ik['dir1'], pole_hint=ik['bend_dir'])
        aim_bone_world(arm, rest, f'mixamorig:{side}Leg', ik['dir2'], pole_hint=ik['bend_dir'])

        leg_pb = arm.pose.bones.get(f'mixamorig:{side}Leg')
        leg_q = (mw @ leg_pb.matrix).to_quaternion()
        leg_x = leg_q @ Vector((1.0, 0.0, 0.0))
        leg_y = leg_q @ Vector((0.0, 1.0, 0.0))
        leg_z = leg_q @ Vector((0.0, 0.0, 1.0))
        up_world = Vector((0.0, 0.0, 1.0))
        foot_dir = j[to_idx] - j[an_idx]
        if foot_dir.length < 1e-6:
            foot_dir = pelvis_fwd.copy()
        foot_horiz = Vector((foot_dir.x, foot_dir.y, 0.0))
        horiz_len = foot_horiz.length
        rest_foot_pitch = m['rest_foot_pitch_L'] if side == 'Left' else m['rest_foot_pitch_R']
        gw = min(_smoothstep_b(14.0 / SCALE, 6.5 / SCALE, j[an_idx].z), _smoothstep_b(14.5 / SCALE, 7.0 / SCALE, j[to_idx].z))
        upright_shin_w = _smoothstep_b(-0.22, -0.52, ik['dir2'].z)
        sole_pitch_w = gw * upright_shin_w

        aimed_foot_dir = foot_dir
        sole_pitch_rel_flat = 0.0
        if sole_pitch_w > 1e-4 and horiz_len > 1e-4:
            h_dir = foot_horiz / horiz_len
            rec_pitch = math.atan2(foot_dir.z, horiz_len)
            sole_pitch_rel_flat = rec_pitch + 0.048
            if sole_pitch_rel_flat > 0.0:
                target_bone_pitch = max(-1.24, min(0.35, rest_foot_pitch + sole_pitch_rel_flat))
            else:
                foot_pb = arm.pose.bones.get(f'mixamorig:{side}Foot')
                foot_wz = (mw @ foot_pb.head).z if foot_pb else j[an_idx].z
                h_above = foot_wz - m['toe_base_rest_z']
                exact_ball_pitch = -math.asin(max(0.15, min(0.96, h_above / max(m['foot_bone_len'], 0.06))))
                target_bone_pitch = max(-1.26, min(rest_foot_pitch, exact_ball_pitch))
            grounded_dir = (h_dir * math.cos(target_bone_pitch) + up_world * math.sin(target_bone_pitch)).normalized()
            aimed_foot_dir = grounded_dir if sole_pitch_w >= 1.0 - 1e-4 else foot_dir.normalized().lerp(grounded_dir, sole_pitch_w).normalized()

        foot_unit = aimed_foot_dir.normalized()
        foot_pole = foot_unit.cross(leg_x)
        if foot_pole.length < 0.22:
            foot_pole = leg_y if abs(foot_unit.dot(leg_y)) < 0.8 else leg_z
        else:
            foot_pole.normalize()
        if sole_pitch_w > 1e-4 and horiz_len > 1e-4:
            h_dir = foot_horiz / horiz_len
            side_horiz = up_world.cross(h_dir).normalized()
            align_w = _smoothstep_b(0.42, 0.70, abs(leg_x.dot(side_horiz)))
            level_w = sole_pitch_w * align_w
            if level_w > 1e-4:
                up_proj = up_world - foot_unit * up_world.dot(foot_unit)
                if up_proj.length > 1e-4:
                    foot_pole = foot_pole.lerp(up_proj.normalized(), level_w).normalized()
        aim_bone_world(arm, rest, f'mixamorig:{side}Foot', aimed_foot_dir, pole_hint=foot_pole)

        toe_pb = arm.pose.bones.get(f'mixamorig:{side}ToeBase')
        toe_flat_w = sole_pitch_w * _smoothstep_b(0.18, 0.04, sole_pitch_rel_flat)
        if toe_pb and toe_flat_w > 1e-4 and horiz_len > 1e-4:
            aim_bone_world(arm, rest, f'mixamorig:{side}ToeBase', foot_dir, pole_hint=foot_pole)
            q_free = toe_pb.rotation_quaternion.copy()
            aim_bone_world(arm, rest, f'mixamorig:{side}ToeBase', (foot_horiz / horiz_len), pole_hint=foot_pole)
            if toe_flat_w < 1.0 - 1e-4:
                toe_pb.rotation_quaternion = q_free.slerp(toe_pb.rotation_quaternion, toe_flat_w)
                bpy.context.view_layer.update()
        else:
            aim_bone_world(arm, rest, f'mixamorig:{side}ToeBase', foot_dir, pole_hint=foot_pole)

    curl_fingers_b(arm, grip_detail)


def main():
    motions = load_motions()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=RIG_GLB)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    rest = capture_rest_state(arm)
    props = rig_builder.build_props()
    cam_obj = rig_builder.setup_render_studio()
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 16
    scene.render.resolution_x = 400
    scene.render.resolution_y = 300

    tests = [
        ('bm-max-hang', 'front', -0.85, 3.6),
        ('strict-pull-up', 'oblique', -0.55, 3.6),
        ('db-bench-press', 'side', -0.46, 3.4),
        ('db-incline-press', 'side', -0.46, 3.4),
        ('bench-dragon-flag', 'side', -0.46, 3.4),
        ('hollow-body-hold', 'side', -0.46, 3.2),
    ]
    for ex_id, view_ovr, yaw_ovr, dist_ovr in tests:
        m = motions[ex_id]
        frame = m['frames'][m['still']]
        pose_humanoid_from_frame(arm, rest, frame, m.get('gripDetail'))
        rig_builder.set_props_visibility(props, ex_id, m['surface'])
        pts = frame['j']
        ys = [p[1] for p in pts]
        xs = [p[0] for p in pts]
        mid_y = max(82.0, (min(ys) + max(ys)) * 0.5) if m['surface'] in ('bar', 'board') else (min(ys) + max(ys)) * 0.5
        tz = 14.0 if m['surface'] == 'board' else 0.0
        rig_builder.aim_camera_for_exercise(cam_obj, ((min(xs) + max(xs)) * 0.5, mid_y, tz), view=view_ovr, yaw_override=yaw_ovr, dist_override=dist_ovr)
        out = os.path.join(RENDERS_DIR, f'retarget_{ex_id}.png')
        scene.render.filepath = out
        bpy.ops.render.render(write_still=True)
        print('Rendered', out)


if __name__ == '__main__':
    main()
