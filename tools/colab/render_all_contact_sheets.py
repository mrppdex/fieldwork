"""
Headless Blender 5.x GPU (OptiX/CUDA) Contact-Sheet & Turnaround Renderer for Fieldwork.
Designed to run on Google Colab (e.g. Tesla T4 GPU) with zero local RAM/CPU load.

Usage:
  blender -b --python tools/colab/render_all_contact_sheets.py -- \
    --repo /content/fieldwork \
    --out /content/out/renders \
    --mode p0|all|turnaround|custom \
    [--ids 90-to-90,ankle-rock] \
    [--samples 16] \
    [--tile-w 320 --tile-h 240]
"""

import argparse
import json
import math
import os
import re
import sys
import time
import bpy
import numpy as np
from mathutils import Vector, Matrix, Quaternion

try:
    from PIL import Image, ImageDraw, ImageFont
    HAS_PIL = True
except Exception:
    HAS_PIL = False

SCALE = 80.0

P0_IDS = [
    '90-to-90',
    'alternate-leg-bound',
    'ankle-rock',
    'archer-push-up',
    'band-external-rotation',
    'banded-glute-bridge',
    'banded-monster-walk',
]

MIXAMO_CHILD_MAP = {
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

ROTATED_MAT_IDS = {'archer-push-up', 'prone-w-pull', 'prone-t-raise', 'prone-y-raise', 'scorpions'}


def v2b(vx, vy, vz):
    """Convert Viewer3D units (+X right, +Y up, +Z front, 80 u/m) -> Blender meters (+X, -Y front, +Z up)."""
    return Vector((vx / SCALE, -vz / SCALE, vy / SCALE))


def v2b_dir(dx, dy, dz):
    v = Vector((dx, -dz, dy))
    return v.normalized() if v.length > 1e-8 else Vector((0.0, -1.0, 0.0))


def clamp(v, lo, hi):
    return lo if v < lo else (hi if v > hi else v)


def smoothstep(a, b, x):
    t = clamp((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def parse_mjs_export(filepath, const_name):
    """Extract a JSON object from `export const <const_name> = {...};`."""
    if not os.path.exists(filepath):
        return {}
    with open(filepath, 'r', encoding='utf-8') as f:
        text = f.read()
    m = re.search(rf'export\s+const\s+{re.escape(const_name)}\s*=\s*', text)
    if not m:
        return {}
    start = m.end()
    # Strip trailing semicolon/whitespace or find balanced JSON object
    decoder = json.JSONDecoder()
    obj, _ = decoder.raw_decode(text, start)
    return obj


def load_all_motions(repo_root):
    built_in = parse_mjs_export(os.path.join(repo_root, 'motions3d.mjs'), 'MOTIONS_3D')
    mocap = parse_mjs_export(os.path.join(repo_root, 'mocap-exercises.mjs'), 'MOCAP_MOTIONS_3D')
    merged = {}
    for k, v in built_in.items():
        v_copy = dict(v)
        v_copy['_source'] = 'built-in'
        merged[k] = v_copy
    for k, v in mocap.items():
        v_copy = dict(v)
        v_copy['_source'] = 'mocap'
        merged[k] = v_copy
    return merged


def configure_cycles_gpu(samples=12, backend_override=None, denoise=False):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.04
    scene.cycles.max_bounces = 2 if not denoise else 4
    scene.cycles.diffuse_bounces = 1 if not denoise else 2
    scene.cycles.glossy_bounces = 1 if not denoise else 2
    scene.cycles.transparent_max_bounces = 2
    scene.render.image_settings.file_format = 'PNG'
    vt_items = [i.identifier for i in scene.view_settings.bl_rna.properties['view_transform'].enum_items]
    scene.view_settings.view_transform = 'AgX' if 'AgX' in vt_items else 'Standard'
    scene.view_settings.exposure = -0.35
    try:
        scene.view_settings.look = 'AgX - Punchy' if 'AgX' in vt_items else 'None'
    except Exception:
        pass

    preferred = backend_override
    if not preferred and os.path.exists('/content/blender_backend.txt'):
        preferred = open('/content/blender_backend.txt').read().strip()

    prefs = bpy.context.preferences.addons['cycles'].preferences
    chosen = 'CPU'
    try_order = [preferred] if preferred in ('OPTIX', 'CUDA') else ['OPTIX', 'CUDA']
    for backend in try_order:
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == backend]
            if gpus:
                for d in prefs.devices:
                    d.use = (d.type == backend)
                scene.cycles.device = 'GPU'
                if denoise:
                    # Always use OPENIMAGEDENOISE (Colab containers lack /usr/share/nvidia/nvoptix.bin for OptiX denoiser)
                    try:
                        scene.cycles.use_denoising = True
                        scene.cycles.denoiser = 'OPENIMAGEDENOISE'
                    except Exception:
                        scene.cycles.use_denoising = False
                else:
                    scene.cycles.use_denoising = False
                chosen = backend
                break
        except Exception:
            continue

    if chosen == 'CPU':
        scene.cycles.device = 'CPU'
        scene.cycles.use_denoising = bool(denoise)
        if denoise:
            try:
                scene.cycles.denoiser = 'OPENIMAGEDENOISE'
            except Exception:
                scene.cycles.use_denoising = False

    print(f"[Render] Cycles configured: backend={chosen}, samples={samples}, denoise={scene.cycles.use_denoising}")
    return chosen


def make_material(name, rgba, roughness=0.55, metallic=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf:
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
    return mat


def make_grid_floor_material():
    """Warm studio floor with subtle 25cm metric grid lines so hover/ground contact is unmistakable."""
    mat = bpy.data.materials.new(name='StudioGridFloor')
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    nodes.clear()

    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.82

    tex_coord = nodes.new('ShaderNodeTexCoord')
    brick = nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.0
    brick.inputs['Scale'].default_value = 4.0  # 25cm grid
    brick.inputs['Mortar Size'].default_value = 0.03
    brick.inputs['Mortar Smooth'].default_value = 0.08
    brick.inputs['Brick Width'].default_value = 1.0
    brick.inputs['Row Height'].default_value = 1.0
    brick.inputs['Color1'].default_value = (0.56, 0.53, 0.49, 1.0)
    brick.inputs['Color2'].default_value = (0.52, 0.49, 0.45, 1.0)
    brick.inputs['Mortar'].default_value = (0.28, 0.26, 0.24, 1.0)

    links.new(tex_coord.outputs['Object'], brick.inputs['Vector'])
    links.new(brick.outputs['Color'], bsdf.inputs['Base Color'])
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def setup_studio_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    # Balanced studio world (warm neutral backdrop so both light & dark character materials have crisp contrast)
    world = bpy.data.worlds.new('WarmStudioWorld')
    scene.world = world
    world.use_nodes = True
    bg = next((n for n in world.node_tree.nodes if n.type == 'BACKGROUND'), None)
    if bg:
        bg.inputs['Color'].default_value = (0.66, 0.68, 0.71, 1.0)
        bg.inputs['Strength'].default_value = 0.30

    # Floor plane at Z = 0.0
    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = 'StudioFloor'
    floor.data.materials.append(make_grid_floor_material())

    # Key Sun light (crisp directional shadows to reveal any hovering foot/hip/hand + clear anatomical shading)
    key_data = bpy.data.lights.new('KeySun', type='SUN')
    key_data.energy = 2.1
    key_data.angle = math.radians(4.5)
    key_data.color = (1.0, 0.96, 0.91)
    key_obj = bpy.data.objects.new('KeySun', key_data)
    scene.collection.objects.link(key_obj)
    key_obj.rotation_euler = (math.radians(46), math.radians(-18), math.radians(34))

    # Cool Soft Fill Area light
    fill_data = bpy.data.lights.new('FillArea', type='AREA')
    fill_data.energy = 38.0
    fill_data.size = 3.5
    fill_data.color = (0.86, 0.92, 1.0)
    fill_obj = bpy.data.objects.new('FillArea', fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.location = (-2.6, -3.2, 2.2)
    fill_obj.rotation_euler = (Vector((0, 0, 0.85)) - fill_obj.location).to_track_quat('-Z', 'Y').to_euler()

    # Soft Back Rim Area light
    rim_data = bpy.data.lights.new('RimArea', type='AREA')
    rim_data.energy = 32.0
    rim_data.size = 2.2
    rim_data.color = (1.0, 0.90, 0.78)
    rim_obj = bpy.data.objects.new('RimArea', rim_data)
    scene.collection.objects.link(rim_obj)
    rim_obj.location = (2.2, 2.8, 2.2)
    rim_obj.rotation_euler = (Vector((0, 0, 0.95)) - rim_obj.location).to_track_quat('-Z', 'Y').to_euler()

    # Camera
    cam_data = bpy.data.cameras.new('StudioCam')
    cam_data.lens = 45.0
    cam_obj = bpy.data.objects.new('StudioCam', cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def import_human_rig(glb_path):
    """Import assets/human_rig.glb and capture Mixamo rest-pose data."""
    bpy.ops.import_scene.gltf(filepath=glb_path)
    arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    if arm is None:
        raise RuntimeError(f"No armature found in {glb_path}")
    meshes = [o for o in bpy.data.objects if o.type == 'MESH' and (o.parent == arm or any(m.type == 'ARMATURE' and m.object == arm for m in o.modifiers))]

    # Apply any root transforms cleanly to armature & children so armature space == world space
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()

    # Normalize bone lookup (support with or without colon)
    bone_map = {}
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
        bone_map[pb.name] = pb.name
        if pb.name.startswith('mixamorig') and not pb.name.startswith('mixamorig:'):
            bone_map['mixamorig:' + pb.name[len('mixamorig'):]] = pb.name

    bpy.context.view_layer.update()

    rest = {}
    for canon, child_canon in MIXAMO_CHILD_MAP.items():
        bname = bone_map.get(canon)
        cname = bone_map.get(child_canon)
        if not bname or not cname:
            continue
        b = arm.data.bones[bname]
        c = arm.data.bones[cname]
        p0 = b.head_local.copy()
        p1 = c.head_local.copy()
        vec = p1 - p0
        blen = vec.length
        bdir = vec.normalized() if blen > 1e-6 else Vector((0.0, 0.0, 1.0))
        # Match viewer3d.mjs: default front is -Y (Blender front), fallback +Z if bone points along Y
        front = Vector((0.0, 0.0, 1.0)) if abs(bdir.y) > 0.9 else Vector((0.0, -1.0, 0.0))
        rest[canon] = {
            'name': bname,
            'head': p0,
            'dir': bdir,
            'len': blen,
            'R_rest': b.matrix_local.to_3x3().copy(),
            'front': front,
        }

    hips_b = arm.data.bones[bone_map['mixamorig:Hips']]
    arm_b = arm.data.bones[bone_map['mixamorig:LeftArm']]
    upleg_b = arm.data.bones[bone_map['mixamorig:LeftUpLeg']]
    foot_b = arm.data.bones[bone_map['mixamorig:LeftFoot']]

    metrics = {
        'armL1': rest.get('mixamorig:LeftArm', {}).get('len', 0.2616),
        'armL2': rest.get('mixamorig:LeftForeArm', {}).get('len', 0.2662),
        'legL1': rest.get('mixamorig:LeftUpLeg', {}).get('len', 0.4169),
        'legL2': rest.get('mixamorig:LeftLeg', {}).get('len', 0.4184),
        'hips_to_shoulder': arm_b.head_local.z - hips_b.head_local.z,
        'hips_to_upleg': upleg_b.head_local.z - hips_b.head_local.z,
        'ankle_to_sole': foot_b.head_local.z,
    }
    return {
        'arm': arm,
        'meshes': meshes,
        'bone_map': bone_map,
        'rest': rest,
        'metrics': metrics,
    }


def _rot_diff_safe(v_from, v_to, fallback_axis=None):
    a = v_from.normalized()
    b = v_to.normalized()
    d = clamp(a.dot(b), -1.0, 1.0)
    if d < -0.9995:
        if fallback_axis is not None and fallback_axis.length > 1e-6:
            ax = fallback_axis.normalized()
        else:
            ref = Vector((0.0, -1.0, 0.0)) if abs(a.y) < 0.9 else Vector((1.0, 0.0, 0.0))
            ax = a.cross(ref).normalized()
        return Quaternion(ax, math.pi)
    return a.rotation_difference(b)


def aim_mixamo_bone(rig, canon_name, target_dir, pole_hint=None):
    r = rig['rest'].get(canon_name)
    if not r or target_dir.length < 1e-6:
        return
    arm = rig['arm']
    bname = r['name']
    pb = arm.pose.bones[bname]
    db = arm.data.bones[bname]

    tgt = target_dir.normalized()
    q_swing = _rot_diff_safe(r['dir'], tgt)
    R_des = q_swing.to_matrix() @ r['R_rest']

    if pole_hint is not None and pole_hint.length > 1e-6:
        cur_f = q_swing @ r['front']
        cur_f = cur_f - tgt * cur_f.dot(tgt)
        des_p = pole_hint - tgt * pole_hint.dot(tgt)
        if cur_f.length > 1e-5 and des_p.length > 1e-5:
            q_twist = _rot_diff_safe(cur_f, des_p, fallback_axis=tgt)
            R_des = q_twist.to_matrix() @ R_des

    if db.parent:
        par_pb = arm.pose.bones[db.parent.name]
        par_db = db.parent
        R_par_posed = par_pb.matrix.to_3x3()
        R_par_rest = par_db.matrix_local.to_3x3()
        R_base = R_par_posed @ R_par_rest.inverted() @ r['R_rest']
    else:
        R_base = r['R_rest']

    R_delta = R_base.inverted() @ R_des
    pb.rotation_quaternion = R_delta.to_quaternion()
    bpy.context.view_layer.update()


def solve_two_bone_ik(root_pos, target_pos, pole_pos, l1, l2, fallback_pole, is_leg=False):
    to_t = target_pos - root_pos
    raw_dist = to_t.length
    min_d = abs(l1 - l2) + 1e-4
    max_d = l1 + l2 - 1e-4
    dir_t = to_t.normalized() if raw_dist > 1e-6 else fallback_pole.normalized()
    dist = clamp(raw_dist, min_d, max_d)

    cos_a = clamp((l1 * l1 + dist * dist - l2 * l2) / (2.0 * l1 * dist), -1.0, 1.0)
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))

    pole_vec = pole_pos - root_pos
    pole_scale = max(pole_vec.length, l1 + l2)
    bend_proj = pole_vec - dir_t * pole_vec.dot(dir_t)
    fb_proj = fallback_pole - dir_t * fallback_pole.dot(dir_t)
    if fb_proj.length < 1e-5:
        ref = Vector((1.0, 0.0, 0.0)) if abs(dir_t.x) < 0.9 else Vector((0.0, -1.0, 0.0))
        fb_proj = ref - dir_t * ref.dot(dir_t)
    fb_proj.normalize()

    bend_dir = fb_proj.copy()
    perp_len = bend_proj.length
    lo = (0.004 if is_leg else 0.02) * pole_scale
    thresh = (0.03 if is_leg else 0.14) * pole_scale
    if perp_len > 1e-5:
        w = smoothstep(lo, thresh, perp_len)
        blended = fb_proj.lerp(bend_proj.normalized(), w)
        if blended.length > 1e-5:
            bend_dir = blended.normalized()

    mid_pos = root_pos + dir_t * (l1 * cos_a) + bend_dir * (l1 * sin_a)
    end_pos = root_pos + dir_t * dist
    return (mid_pos - root_pos).normalized(), (end_pos - mid_pos).normalized(), bend_dir


def reset_rig_pose(rig):
    for pb in rig['arm'].pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def pose_human_from_frame(rig, frame, ex_id='', surface='none'):
    """Pose Mixamo HumanRig directly from a Fieldwork frame {j: [17x3], cf: [3]}."""
    reset_rig_pose(rig)
    j_raw = frame['j']
    j = [v2b(*pt) for pt in j_raw]
    cf = v2b_dir(*frame.get('cf', [0.0, 0.0, 1.0]))

    hips = j[14]
    chest = j[15]
    head = j[16]
    spine_up = (chest - hips).normalized() if (chest - hips).length > 1e-6 else Vector((0.0, 0.0, 1.0))

    # j[6] = hipL (viewer -X = character Right), j[10] = hipR (viewer +X = character Left)
    pelvis_across = j[10] - j[6]
    pelvis_fwd = pelvis_across.cross(spine_up)
    pelvis_fwd = pelvis_fwd.normalized() if pelvis_fwd.length > 1e-5 else cf.copy()

    # Position mixamorig:Hips
    arm = rig['arm']
    hips_name = rig['bone_map']['mixamorig:Hips']
    hips_db = arm.data.bones[hips_name]
    hips_pb = arm.pose.bones[hips_name]
    delta_arm = hips - hips_db.head_local
    hips_pb.location = hips_db.matrix_local.to_3x3().inverted() @ delta_arm
    bpy.context.view_layer.update()

    # Progressive spine twist
    aim_mixamo_bone(rig, 'mixamorig:Hips', spine_up, pelvis_fwd)
    aim_mixamo_bone(rig, 'mixamorig:Spine', spine_up, pelvis_fwd.lerp(cf, 0.35).normalized())
    aim_mixamo_bone(rig, 'mixamorig:Spine1', spine_up, pelvis_fwd.lerp(cf, 0.70).normalized())
    aim_mixamo_bone(rig, 'mixamorig:Spine2', spine_up, cf)

    head_up = head - chest
    if head_up.length < 1e-5:
        head_up = spine_up.copy()
    aim_mixamo_bone(rig, 'mixamorig:Neck', head_up, cf)
    aim_mixamo_bone(rig, 'mixamorig:Head', head_up, cf)

    # Arms: anatomical Right is j[0,1,2] (-X), anatomical Left is j[3,4,5] (+X)
    arm_l1 = rig['metrics']['armL1']
    arm_l2 = rig['metrics']['armL2']
    arm_scale = (arm_l1 + arm_l2) / (48.0 / SCALE)
    for side, sh_i, el_i, wr_i in (('Right', 0, 1, 2), ('Left', 3, 4, 5)):
        arm_bname = rig['bone_map'].get(f'mixamorig:{side}Arm')
        if not arm_bname:
            continue
        actual_sh = arm.pose.bones[arm_bname].head.copy()
        wr_tgt = actual_sh + (j[wr_i] - j[sh_i]) * arm_scale
        el_pole = actual_sh + (j[el_i] - j[sh_i]) * arm_scale
        d1, d2, bend = solve_two_bone_ik(actual_sh, wr_tgt, el_pole, arm_l1, arm_l2, -cf, is_leg=False)
        aim_mixamo_bone(rig, f'mixamorig:{side}Arm', d1, -bend)
        aim_mixamo_bone(rig, f'mixamorig:{side}ForeArm', d2, -bend)
        aim_mixamo_bone(rig, f'mixamorig:{side}Hand', d2, -bend)

    # Legs: anatomical Right is j[6,7,8,9] (-X), anatomical Left is j[10,11,12,13] (+X)
    leg_l1 = rig['metrics']['legL1']
    leg_l2 = rig['metrics']['legL2']
    for side, hi, ki, ai, ti in (('Right', 6, 7, 8, 9), ('Left', 10, 11, 12, 13)):
        up_bname = rig['bone_map'].get(f'mixamorig:{side}UpLeg')
        if not up_bname:
            continue
        actual_hip = arm.pose.bones[up_bname].head.copy()
        d1, d2, bend = solve_two_bone_ik(actual_hip, j[ai], j[ki], leg_l1, leg_l2, pelvis_fwd, is_leg=True)
        aim_mixamo_bone(rig, f'mixamorig:{side}UpLeg', d1, bend)
        aim_mixamo_bone(rig, f'mixamorig:{side}Leg', d2, bend)

        foot_dir = j[ti] - j[ai]
        if foot_dir.length < 1e-5:
            foot_dir = pelvis_fwd.copy()
        # Account for Mixamo Foot->ToeBase rest pitch (-39.2 deg) vs horizontal recipe footDir:
        # When ankle & toe are both near floor (flat planted foot), align rest foot pitch horizontally along foot yaw!
        foot_horiz = Vector((foot_dir.x, foot_dir.y, 0.0))
        foot_rest = rig['rest'].get(f'mixamorig:{side}Foot')
        rest_pitch_z = foot_rest['dir'].z if foot_rest else -0.632
        rest_pitch_xy = math.sqrt(max(1e-6, 1.0 - rest_pitch_z * rest_pitch_z))
        # Flat-foot grounding blend (mirrors viewer3d.mjs neutral-sole compensation while preserving lifted/tilted toes)
        w_flat = min(smoothstep(0.16, 0.08, j[ai].z), smoothstep(0.14, 0.07, j[ti].z), smoothstep(0.05, 0.02, abs(j[ai].z - j[ti].z - 0.01)))
        if w_flat > 1e-4 and foot_horiz.length > 1e-4:
            fh_u = foot_horiz.normalized()
            flat_target = Vector((fh_u.x * rest_pitch_xy, fh_u.y * rest_pitch_xy, rest_pitch_z)).normalized()
            aim_foot_dir = foot_dir.normalized().lerp(flat_target, w_flat).normalized()
        else:
            aim_foot_dir = foot_dir.normalized()

        foot_up = Vector((0.0, 0.0, 1.0))
        if abs(aim_foot_dir.dot(foot_up)) > 0.9:
            foot_up = bend
        aim_mixamo_bone(rig, f'mixamorig:{side}Foot', aim_foot_dir, foot_up)
        toe_dir = foot_horiz.normalized() if (w_flat > 0.2 and foot_horiz.length > 1e-4) else foot_dir
        aim_mixamo_bone(rig, f'mixamorig:{side}ToeBase', toe_dir, foot_up)

    bpy.context.view_layer.update()

    # Align hanging/dip hands onto bar/board/parallel-bar holds (mirrors viewer3d.mjs:1816 hand anchor shift
    # because Mixamo hips_to_shoulder=30u vs rig_builder spine=43.2u otherwise puts shoulders/head 13u too low!)
    if ex_id == 'bar-dip' or surface in ('bar', 'board'):
        r_hb = rig['bone_map'].get('mixamorig:RightHand')
        l_hb = rig['bone_map'].get('mixamorig:LeftHand')
        if r_hb and l_hb:
            active_pairs = []
            # For one-arm hangs, only anchor the high gripping hand
            if ex_id in ('bm-one-arm-hang', 'alternating-one-arm-hang'):
                if j[2].z >= j[5].z:
                    active_pairs.append((arm.pose.bones[r_hb].head.copy(), j[2]))
                else:
                    active_pairs.append((arm.pose.bones[l_hb].head.copy(), j[5]))
            else:
                active_pairs.append((arm.pose.bones[r_hb].head.copy(), j[2]))
                active_pairs.append((arm.pose.bones[l_hb].head.copy(), j[5]))
            actual_avg = sum((a for a, _ in active_pairs), Vector()) / len(active_pairs)
            target_avg = sum((t for _, t in active_pairs), Vector()) / len(active_pairs)
            shift = target_avg - actual_avg
            hips_pb.location += hips_db.matrix_local.to_3x3().inverted() @ shift
            bpy.context.view_layer.update()
            j = [pt + shift for pt in j]

    return j


def build_props_collection():
    """Create reusable studio props (mat, rotated mat, wall, bar, board, box, bench, bands)."""
    props = {}
    mat_mat = make_material('Prop_Mat', (0.28, 0.44, 0.39, 1.0), 0.85)
    mat_wood = make_material('Prop_Wood', (0.72, 0.56, 0.38, 1.0), 0.65)
    mat_metal = make_material('Prop_Metal', (0.22, 0.25, 0.28, 1.0), 0.38, 0.6)
    mat_wall = make_material('Prop_Wall', (0.86, 0.83, 0.78, 1.0), 0.85)
    mat_band = make_material('Prop_Band', (0.88, 0.34, 0.18, 1.0), 0.50)

    def make_box(name, dims, loc, mat):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
        obj = bpy.context.active_object
        obj.name = name
        obj.scale = dims
        obj.data.materials.append(mat)
        obj.hide_render = True
        return obj

    # Standard exercise mat (long along X) & rotated mat (long along X vs Y for wide archer push-ups)
    props['mat'] = make_box('Prop_Mat_Std', (1.85, 0.72, 0.016), (0.0, 0.0, 0.008), mat_mat)
    props['mat_rot'] = make_box('Prop_Mat_Rot', (0.72, 1.85, 0.016), (0.0, 0.0, 0.008), mat_mat)

    # Pull-up bar at viewer y=145, z=9 -> Blender z=1.8125, y=-0.1125
    bpy.ops.mesh.primitive_cylinder_add(radius=0.022, depth=1.35, location=(0.0, -9.0 / SCALE, 145.0 / SCALE), rotation=(0.0, math.pi / 2.0, 0.0))
    bar = bpy.context.active_object
    bar.name = 'Prop_PullupBar'
    bar.data.materials.append(mat_metal)
    bar.hide_render = True
    props['bar'] = bar

    # Beastmaker hangboard at viewer z=14.2 -> Blender y=-0.1775
    props['board'] = make_box('Prop_Board', (0.78, 0.08, 0.24), (0.0, -14.2 / SCALE - 0.04, 152.0 / SCALE), mat_wood)

    # Wall slab (behind athlete on -X side for side wall drills like tibialis-raise)
    props['wall'] = make_box('Prop_Wall', (0.08, 1.8, 2.2), (-59.0 / SCALE - 0.04, 0.0, 1.1), mat_wall)

    # Parallel bars for bar-dip (at X=+-22u, Y=100u)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.02, depth=1.1, location=(-22.0 / SCALE, 0.0, 100.0 / SCALE), rotation=(math.pi / 2.0, 0.0, 0.0))
    pbar_l = bpy.context.active_object
    pbar_l.name = 'Prop_DipBar_L'
    pbar_l.data.materials.append(mat_metal)
    pbar_l.hide_render = True
    props['dip_l'] = pbar_l
    bpy.ops.mesh.primitive_cylinder_add(radius=0.02, depth=1.1, location=(22.0 / SCALE, 0.0, 100.0 / SCALE), rotation=(math.pi / 2.0, 0.0, 0.0))
    pbar_r = bpy.context.active_object
    pbar_r.name = 'Prop_DipBar_R'
    pbar_r.data.materials.append(mat_metal)
    pbar_r.hide_render = True
    props['dip_r'] = pbar_r

    # Flat weight bench (top at 37.5u = 0.46875m)
    props['bench'] = make_box('Prop_Bench', (1.28, 0.34, 0.468), (0.0, 0.0, 0.234), make_material('Prop_BenchMat', (0.20, 0.22, 0.25, 1.0), 0.55))

    # Plyo box (40cm default height)
    props['box'] = make_box('Prop_Box', (0.50, 0.50, 0.40), (-0.45, 0.0, 0.20), mat_wood)

    # Anchor post for unilateral band drills (at viewer +43.5, z=+18)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.022, depth=1.8, location=(43.5 / SCALE, -18.0 / SCALE, 0.9))
    post = bpy.context.active_object
    post.name = 'Prop_BandPost'
    post.data.materials.append(mat_metal)
    post.hide_render = True
    props['band_post'] = post

    # Dynamic resistance band (repositioned per frame)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.18, minor_radius=0.014, location=(0.0, 0.0, 0.4))
    thigh_band = bpy.context.active_object
    thigh_band.name = 'Prop_ThighBand'
    thigh_band.data.materials.append(mat_band)
    thigh_band.hide_render = True
    props['thigh_band'] = thigh_band

    bpy.ops.mesh.primitive_cylinder_add(radius=0.012, depth=1.0, location=(0.0, 0.0, 1.0))
    line_band = bpy.context.active_object
    line_band.name = 'Prop_LineBand'
    line_band.data.materials.append(mat_band)
    line_band.hide_render = True
    props['line_band'] = line_band

    # Kettlebell (body sphere + handle torus hanging straight down along -Z)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.10, location=(0.0, 0.0, 0.4))
    kb_body = bpy.context.active_object
    kb_body.name = 'Prop_KB_Body'
    kb_body.data.materials.append(mat_metal)
    kb_body.hide_render = True
    props['kb_body'] = kb_body

    bpy.ops.mesh.primitive_torus_add(major_radius=0.075, minor_radius=0.016, location=(0.0, 0.0, 0.55), rotation=(math.pi / 2.0, 0.0, math.pi / 2.0))
    kb_handle = bpy.context.active_object
    kb_handle.name = 'Prop_KB_Handle'
    kb_handle.data.materials.append(mat_metal)
    kb_handle.hide_render = True
    props['kb_handle'] = kb_handle

    return props


def update_props_for_exercise(props, ex_id, surface, j):
    for obj in props.values():
        obj.hide_render = True

    if ex_id == 'bar-dip':
        props['dip_l'].hide_render = False
        props['dip_r'].hide_render = False
    elif ex_id in ROTATED_MAT_IDS:
        props['mat_rot'].hide_render = False
    elif surface == 'mat' and ex_id != 'pulley-lat-pulldown':
        props['mat'].hide_render = False
    elif surface == 'bar':
        props['bar'].hide_render = False
    elif surface == 'board':
        props['board'].hide_render = False
    elif surface == 'wall':
        if ex_id == 'wall-lat-stretch':
            props['wall'].location = (-46.0 / SCALE, 0.0, 79.0 / SCALE)
            props['wall'].scale = (6.0 / SCALE, 86.0 / SCALE, 158.0 / SCALE)
        else:
            props['wall'].location = (-59.0 / SCALE - 0.04, 0.0, 1.1)
            props['wall'].scale = (0.08, 1.8, 2.2)
        props['wall'].hide_render = False
    elif surface == 'bench' or ex_id.startswith('bench-') or ex_id in ('db-bench-press', 'db-incline-press', 'db-chest-supported-row', 'decline-bench-crunch'):
        props['bench'].hide_render = False
    elif surface == 'box' or ex_id.startswith('box-') or ex_id in ('bulgarian-split-squat', 'high-step-up', 'copenhagen-plank'):
        props['box'].hide_render = False

    # Position thigh mini-band between left & right mid-thighs
    if ex_id in ('banded-glute-bridge', 'banded-monster-walk') and j:
        mid_l = j[6].lerp(j[7], 0.72)
        mid_r = j[10].lerp(j[11], 0.72)
        ctr = mid_l.lerp(mid_r, 0.5)
        span = max(0.18, (mid_r - mid_l).length + 0.14)
        band = props['thigh_band']
        band.location = ctr
        band.scale = (span * 0.55 / 0.18, 0.11 / 0.18, 1.6)
        ax_x = (mid_r - mid_l)
        if ax_x.length > 1e-4:
            ax_x.normalize()
            thigh_dir = ((j[7] - j[6]) + (j[11] - j[10])).normalized()
            ax_z = thigh_dir if thigh_dir.length > 1e-4 else Vector((0, 0, 1))
            ax_y = ax_z.cross(ax_x).normalized()
            ax_z = ax_x.cross(ax_y).normalized()
            rot_m = Matrix((ax_x, ax_y, ax_z)).transposed()
            band.rotation_euler = rot_m.to_euler()
        band.hide_render = False
    elif ex_id == 'band-external-rotation' and j:
        # Unilateral right working hand (j[2]) pulled horizontally from +X anchor post (43.5u, y=wr.z, z=18u)
        wr = j[2]
        anchor = Vector((43.5 / SCALE, -18.0 / SCALE, wr.z))
        props['band_post'].location = (anchor.x, anchor.y, 0.9)
        props['band_post'].hide_render = False
        vec = wr - anchor
        if vec.length > 0.05:
            lb = props['line_band']
            lb.location = anchor.lerp(wr, 0.5)
            lb.scale = (1.0, 1.0, vec.length)
            lb.rotation_euler = vec.to_track_quat('Z', 'Y').to_euler()
            lb.hide_render = False
    elif ex_id == 'kb-rdl' and j:
        grip_mid = j[2].lerp(j[5], 0.5)
        props['kb_handle'].location = grip_mid - Vector((0.0, 0.0, 0.065))
        props['kb_body'].location = grip_mid - Vector((0.0, 0.0, 0.21))
        props['kb_handle'].hide_render = False
        props['kb_body'].hide_render = False
    elif ex_id == 'pallof-press' and j:
        wr_mid = j[2].lerp(j[5], 0.5)
        anchor = Vector((43.5 / SCALE, wr_mid.y, wr_mid.z))
        props['band_post'].location = (anchor.x, anchor.y, 0.9)
        props['band_post'].hide_render = False
        vec = wr_mid - anchor
        if vec.length > 0.05:
            lb = props['line_band']
            lb.location = anchor.lerp(wr_mid, 0.5)
            lb.scale = (1.0, 1.0, vec.length)
            lb.rotation_euler = vec.to_track_quat('Z', 'Y').to_euler()
            lb.hide_render = False


def aim_camera(cam_obj, target, yaw_rad, pitch_rad, dist, lens=45.0):
    cam_obj.data.lens = lens
    cx = math.sin(yaw_rad) * math.cos(pitch_rad) * dist
    cy = -math.cos(yaw_rad) * math.cos(pitch_rad) * dist
    cz = math.sin(pitch_rad) * dist
    cam_pos = target + Vector((cx, cy, cz))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (target - cam_pos).to_track_quat('-Z', 'Y').to_euler()


def frame_index_for_t(motion, t_target):
    times = motion.get('times', [])
    frames = motion.get('frames', [])
    if not frames:
        return 0
    if not times or len(times) != len(frames):
        return min(len(frames) - 1, max(0, int(round(t_target * (len(frames) - 1)))))
    return min(range(len(times)), key=lambda i: abs(times[i] - t_target))


def compute_body_target_and_dist(j):
    xs = [p.x for p in j]
    ys = [p.y for p in j]
    zs = [p.z for p in j]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    cz = max(0.32, 0.5 * (min(zs) + max(zs)))
    span = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs), 0.9)
    dist = clamp(span * 1.95, 2.3, 4.1)
    return Vector((cx, cy, cz)), dist


def compose_labeled_grid(tile_items, cols, rows, out_path, tile_w, tile_h, title=None):
    """Compose labeled contact sheet PNG via Pillow (or numpy fallback)."""
    header_h = 36 if title else 0
    label_h = 22
    cell_h = tile_h + label_h

    if HAS_PIL:
        sheet = Image.new('RGB', (cols * tile_w, header_h + rows * cell_h), (28, 31, 34))
        draw = ImageDraw.Draw(sheet)
        try:
            font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 13)
            title_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 17)
        except Exception:
            font = ImageFont.load_default()
            title_font = font

        if title:
            draw.rectangle([0, 0, cols * tile_w, header_h], fill=(22, 26, 30))
            draw.text((12, 9), title, fill=(245, 240, 230), font=title_font)

        for idx, (img_path, label) in enumerate(tile_items):
            r = idx // cols
            c = idx % cols
            if r >= rows:
                break
            x0 = c * tile_w
            y0 = header_h + r * cell_h
            draw.rectangle([x0, y0, x0 + tile_w - 1, y0 + label_h - 1], fill=(38, 43, 48))
            draw.text((x0 + 6, y0 + 4), label[:46], fill=(240, 240, 235), font=font)
            if os.path.exists(img_path):
                im = Image.open(img_path).convert('RGB').resize((tile_w, tile_h))
                sheet.paste(im, (x0, y0 + label_h))
        sheet.save(out_path)
    else:
        # Fallback using Blender image API
        arr_full = np.zeros((rows * tile_h, cols * tile_w, 4), dtype=np.float32)
        for idx, (img_path, _) in enumerate(tile_items):
            r = idx // cols
            c = idx % cols
            if r >= rows or not os.path.exists(img_path):
                continue
            img = bpy.data.images.load(img_path, check_existing=True)
            px = np.array(img.pixels[:], dtype=np.float32).reshape((tile_h, tile_w, 4))
            bpy.data.images.remove(img)
            y0 = (rows - 1 - r) * tile_h
            arr_full[y0:y0 + tile_h, c * tile_w:(c + 1) * tile_w, :] = px
        out_img = bpy.data.images.new('Sheet', width=cols * tile_w, height=rows * tile_h, alpha=True)
        out_img.pixels.foreach_set(arr_full.ravel())
        out_img.filepath_raw = out_path
        out_img.file_format = 'PNG'
        out_img.save()
        bpy.data.images.remove(out_img)
    print(f"[Sheet] Saved {out_path}")
    return out_path


def render_turnaround(rig, cam_obj, out_dir, samples=24):
    """Render 6-view studio turnaround + head/feet close-ups of assets/human_rig.glb."""
    reset_rig_pose(rig)
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512

    tmp_dir = os.path.join(out_dir, '_tmp_turnaround')
    os.makedirs(tmp_dir, exist_ok=True)
    views = [
        ('front',      Vector((0.0, 0.0, 0.88)), 0.0,             0.06, 2.75, 50.0, 'Front (T-pose)'),
        ('three_qtr',  Vector((0.0, 0.0, 0.88)), math.radians(34), 0.10, 2.70, 50.0, '3/4 Hero'),
        ('side',       Vector((0.0, 0.0, 0.88)), math.radians(90), 0.05, 2.75, 50.0, 'Side Profile'),
        ('back',       Vector((0.0, 0.0, 0.88)), math.radians(180),0.08, 2.75, 50.0, 'Back View'),
        ('head_close', Vector((0.0, 0.0, 1.54)), math.radians(20), 0.04, 0.85, 70.0, 'Head & Expression Close-up'),
        ('feet_close', Vector((0.0, 0.0, 0.12)), math.radians(65), 0.06, 0.95, 60.0, 'Feet & Floor Contact (Z=0)'),
    ]
    tiles = []
    for key, tgt, yaw, pitch, dist, lens, label in views:
        aim_camera(cam_obj, tgt, yaw, pitch, dist, lens=lens)
        png = os.path.join(tmp_dir, f'{key}.png')
        scene.render.filepath = png
        bpy.ops.render.render(write_still=True)
        tiles.append((png, label))

    out_path = os.path.join(out_dir, 'character_turnaround.png')
    compose_labeled_grid(tiles, cols=3, rows=2, out_path=out_path, tile_w=512, tile_h=512, title='Fieldwork Character Turnaround - assets/human_rig.glb')
    return out_path


def render_diagnostic_strips(rig, props, cam_obj, motions, ex_ids, out_dir, tile_w=420, tile_h=315):
    """Render 4-phase (0.0, 0.25, 0.50, 0.75) x 2-angle (oblique + pure side) strip per exercise."""
    scene = bpy.context.scene
    scene.render.resolution_x = tile_w
    scene.render.resolution_y = tile_h
    tmp_dir = os.path.join(out_dir, '_tmp_diag')
    os.makedirs(tmp_dir, exist_ok=True)

    phases = [0.0, 0.25, 0.50, 0.75]
    overview_tiles = []
    sheet_paths = []

    for ex_id in ex_ids:
        m = motions.get(ex_id)
        if not m or m.get('fingers'):
            print(f"[Diag] Skipping {ex_id} (missing or fingers-only)")
            continue
        tiles = []
        angles = (('Front', 0, 8), ('Oblique', 34, 10)) if ex_id == 'wall-lat-stretch' else (('Oblique', -36, 12), ('Side', -88, 4))
        for angle_name, yaw_deg, pitch_deg in angles:
            for ph in phases:
                fi = frame_index_for_t(m, ph)
                fr = m['frames'][fi]
                j = pose_human_from_frame(rig, fr, ex_id=ex_id, surface=m.get('surface', 'none'))
                update_props_for_exercise(props, ex_id, m.get('surface', 'none'), j)
                tgt, dist = compute_body_target_and_dist(j)
                aim_camera(cam_obj, tgt, math.radians(yaw_deg), math.radians(pitch_deg), dist)
                png = os.path.join(tmp_dir, f'{ex_id}_{angle_name}_{int(ph * 100)}.png')
                scene.render.filepath = png
                bpy.ops.render.render(write_still=True)
                tiles.append((png, f'{angle_name} | t={ph:.2f} (f{fi})'))
                if ph == 0.50:
                    overview_tiles.append((png, f'{ex_id} [{m["_source"]}] {angle_name} t=0.50'))

        strip_path = os.path.join(out_dir, f'diag_{ex_id}.png')
        compose_labeled_grid(
            tiles, cols=4, rows=2, out_path=strip_path, tile_w=tile_w, tile_h=tile_h,
            title=f'{ex_id}  ({m.get("label", "")})  [{m["_source"]} | surface={m.get("surface", "none")}]',
        )
        sheet_paths.append(strip_path)

    if overview_tiles:
        cols = 4
        rows = math.ceil(len(overview_tiles) / cols)
        ov_path = os.path.join(out_dir, 'p0_overview.png')
        compose_labeled_grid(
            overview_tiles, cols=cols, rows=rows, out_path=ov_path, tile_w=tile_w, tile_h=tile_h,
            title='P0 Exercises Overview - Oblique & Side Profile at Mid-Motion (t=0.50)',
        )
        sheet_paths.insert(0, ov_path)
    return sheet_paths


def render_all_catalog_sheets(rig, props, cam_obj, motions, out_dir, tile_w=320, tile_h=240, two_phase=False, chunk=None):
    """Render ALL 159 exercises (or a chunk k/N of sheets) into crisp 4x4 labeled contact sheets."""
    scene = bpy.context.scene
    scene.render.resolution_x = tile_w
    scene.render.resolution_y = tile_h
    tmp_dir = os.path.join(out_dir, '_tmp_all')
    os.makedirs(tmp_dir, exist_ok=True)

    # Order: 10 mocap exercises FIRST (sheet 1), then 149 built-in sorted alphabetically
    mocap_ids = sorted([k for k, v in motions.items() if v.get('_source') == 'mocap' and not v.get('fingers')])
    builtin_ids = sorted([k for k, v in motions.items() if v.get('_source') != 'mocap' and not v.get('fingers')])
    ordered_ids = mocap_ids + builtin_ids

    # Build full tile plan first so --chunk k/N cleanly renders exact sheet ranges
    plan = []
    yaw_map = {'front': -18, 'back': 155, 'oblique': -42, 'side': -78}
    for ex_id in ordered_ids:
        m = motions[ex_id]
        still_idx = min(m.get('still', 0), len(m['frames']) - 1)
        yaw_deg = yaw_map.get(m.get('view', 'side'), -48)
        frame_list = [('start', 0), ('peak', still_idx)] if two_phase else [('peak', still_idx)]
        for phase_tag, fi in frame_list:
            plan.append((ex_id, phase_tag, fi, yaw_deg))

    per_sheet = 16  # 4x4
    total_sheets = math.ceil(len(plan) / per_sheet)
    sheet_indices = list(range(total_sheets))
    if chunk:
        c_idx, c_tot = [int(x) for x in chunk.split('/')]
        # Split sheet_indices cleanly across c_tot chunks
        per_c = math.ceil(total_sheets / c_tot)
        sheet_indices = sheet_indices[(c_idx - 1) * per_c:c_idx * per_c]
        print(f"[All] Chunk {c_idx}/{c_tot}: rendering sheets {[s + 1 for s in sheet_indices]} of {total_sheets}")

    t0 = time.time()
    sheets = []
    rendered_cnt = 0
    for si in sheet_indices:
        chunk_plan = plan[si * per_sheet:(si + 1) * per_sheet]
        sheet_tiles = []
        for ex_id, phase_tag, fi, yaw_deg in chunk_plan:
            m = motions[ex_id]
            fr = m['frames'][fi]
            j = pose_human_from_frame(rig, fr, ex_id=ex_id, surface=m.get('surface', 'none'))
            update_props_for_exercise(props, ex_id, m.get('surface', 'none'), j)
            tgt, dist = compute_body_target_and_dist(j)
            aim_camera(cam_obj, tgt, math.radians(yaw_deg), math.radians(11), dist)
            png = os.path.join(tmp_dir, f'{ex_id}_{phase_tag}.png')
            scene.render.filepath = png
            bpy.ops.render.render(write_still=True)
            tag = 'M' if m['_source'] == 'mocap' else 'B'
            sheet_tiles.append((png, f'[{tag}] {ex_id} ({phase_tag})'))
            rendered_cnt += 1
        out_path = os.path.join(out_dir, f'catalog_sheet_{si + 1:02d}_of_{total_sheets:02d}.png')
        compose_labeled_grid(
            sheet_tiles, cols=4, rows=4, out_path=out_path, tile_w=tile_w, tile_h=tile_h,
            title=f'Fieldwork Full Catalog Audit - Sheet {si + 1}/{total_sheets} ([M]=Mocap, [B]=Built-in)',
        )
        sheets.append(out_path)
        print(f"[All] Sheet {si + 1}/{total_sheets} done ({rendered_cnt} tiles in {time.time() - t0:.1f}s)")
    return sheets


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument('--repo', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--mode', choices=['p0', 'all', 'turnaround', 'custom'], default='p0')
    ap.add_argument('--ids', default='')
    ap.add_argument('--samples', type=int, default=12)
    ap.add_argument('--tile-w', type=int, default=320)
    ap.add_argument('--tile-h', type=int, default=240)
    ap.add_argument('--two-phase', action='store_true')
    ap.add_argument('--chunk', default=None, help='e.g. 1/2 or 2/2 for splitting --mode all under 120s')
    ap.add_argument('--denoise', action='store_true', help='Enable OIDN (default ON for turnaround, OFF for fast sheets)')
    ap.add_argument('--backend', default=None)
    args = ap.parse_args(argv)

    os.makedirs(args.out, exist_ok=True)
    cam_obj = setup_studio_scene()
    use_denoise = args.denoise or (args.mode == 'turnaround')
    configure_cycles_gpu(samples=args.samples, backend_override=args.backend, denoise=use_denoise)

    glb_path = os.path.join(args.repo, 'assets', 'human_rig.glb')
    rig = import_human_rig(glb_path)
    props = build_props_collection()
    motions = load_all_motions(args.repo)
    print(f"[Init] Loaded {len(motions)} total exercises (built-in + mocap) and {glb_path}")

    t0 = time.time()
    if args.mode == 'turnaround':
        render_turnaround(rig, cam_obj, args.out, samples=max(args.samples, 24))
    elif args.mode == 'p0':
        render_diagnostic_strips(rig, props, cam_obj, motions, P0_IDS, args.out, tile_w=max(args.tile_w, 360), tile_h=max(args.tile_h, 270))
    elif args.mode == 'custom':
        ids = [s.strip() for s in args.ids.split(',') if s.strip()]
        render_diagnostic_strips(rig, props, cam_obj, motions, ids, args.out, tile_w=max(args.tile_w, 360), tile_h=max(args.tile_h, 270))
    elif args.mode == 'all':
        render_all_catalog_sheets(rig, props, cam_obj, motions, args.out, tile_w=args.tile_w, tile_h=args.tile_h, two_phase=args.two_phase, chunk=args.chunk)

    print(f"[Done] mode={args.mode} finished in {time.time() - t0:.1f}s -> {args.out}")


if __name__ == '__main__':
    main()
