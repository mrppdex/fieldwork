"""
Build charismatic, positive, stylized athletic Mixamo humanoid GLB (assets/human_rig.glb)
using headless Blender 5.x.

Architecture:
- Preserves the exact 67-bone normalized Mixamo armature (HumanRig) from
  tools/blender/assets/Xbot_source.glb (height 1.70m, facing -Y in Blender / +Z in glTF)
  so all 159 motions, IK solvers, and biomechanical tests remain 100% compatible.
- Uses Blender Studio's CC0 1.0 Stylized Male base mesh & eyeballs
  (tools/blender/assets/blender_stylized_male.blend) with heroic athletic proportions,
  warm confident smile, lively glossy eyes with catchlights, full sculpted modern
  athletic hair and friendly uplifted brows, razor-smooth tailored sleeveless athletic
  tank & Fieldwork pine shorts with coral accents, snug ankle socks, and flat-soled
  cross-training sneakers sitting dead-flat at Z = 0.0005m.
- Exports clean multi-material PBR slots matching viewer3d.mjs:
  - Muscle-overlay targets: FW_Skin, FW_Top, FW_Shorts
  - Native character PBR (zero muscle overlay): FW_Hair, FW_Brows, FW_EyeWhite,
    FW_Iris, FW_EyePupil, FW_Accent, FW_Shoes, FW_ShoeSole
"""
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Quaternion
from mathutils.bvhtree import BVHTree

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..'))
ASSETS_DIR = os.path.join(SCRIPT_DIR, 'assets')

SRC_GLB = os.path.join(ASSETS_DIR, 'Xbot_source.glb')
STYLIZED_BLEND = os.path.join(ASSETS_DIR, 'blender_stylized_male.blend')

OUT_GLB = os.path.join(REPO_ROOT, 'assets', 'human_rig.glb')
OUT_PNG = os.path.join(SCRIPT_DIR, 'renders', 'human_rig_tpose.png')

# Face-set IDs inside Blender Studio GEO-body_male_stylized
FS_NECK = 6
FS_ORBIT = 27
FS_EYELID = 28
FS_EAR = 29
FS_EYE_INNER = 37
FS_HEAD = 44
FS_NOSE = 45
FS_CHIN = 46
FS_LIP_UP = 47
FS_LIP_LO = 48
FS_MOUTH_IN = 49
FS_THIGH = 256
FS_SHIN = 257
FS_PELVIS = 258
FS_TORSO = 259
FS_SHOULDER = 260
FS_FOREARM = 262
FS_UPPERARM = 263
FS_PALM = 273
FS_ANKLE = 288
FS_FOOT_SET = {316, 317, 318, 319, 320, 321, 322}

FS_FINGERS = {
    'Thumb':  (359, 285, 284),
    'Index':  (278, 283, 282),
    'Middle': (277, 279, 272),
    'Ring':   (280, 274, 275),
    'Pinky':  (281, 286, 276),
}
ALL_FINGER_FS = {fs for triple in FS_FINGERS.values() for fs in triple}
ARM_HAND_FS = {FS_SHOULDER, FS_UPPERARM, FS_FOREARM, FS_PALM} | ALL_FINGER_FS
HEAD_ALL_FS = {FS_HEAD, FS_ORBIT, FS_EYELID, FS_EAR, FS_EYE_INNER, FS_NOSE, FS_CHIN, FS_LIP_UP, FS_LIP_LO, FS_MOUTH_IN}


def srgb_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def srgb(r, g, b, a=1.0):
    """Convert 0..1 sRGB tuple to Blender linear RGBA."""
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), a)


def hex_rgba(hex_str, a=1.0):
    h = hex_str.lstrip('#')
    return srgb(int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0, a)


def smoothstep(e0, e1, x):
    if abs(e1 - e0) < 1e-8:
        return 1.0 if x >= e1 else 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def make_material(name, hex_color, roughness=0.55, metallic=0.0, specular=0.45, coat=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = hex_rgba(hex_color)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if 'Specular IOR Level' in bsdf.inputs:
        bsdf.inputs['Specular IOR Level'].default_value = specular
    if coat > 0.0 and 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.05
    return mat


def create_character_materials():
    """Create the agreed Fieldwork FW_* PBR material palette."""
    return {
        'FW_Skin':     make_material('FW_Skin',     '#e3b290', roughness=0.49, metallic=0.0, specular=0.40),
        'FW_Top':      make_material('FW_Top',      '#e7efe9', roughness=0.78, metallic=0.0, specular=0.22),
        'FW_Shorts':   make_material('FW_Shorts',   '#254b3d', roughness=0.76, metallic=0.0, specular=0.26),
        # Soft matte warm chestnut hair (avoids glossy plastic/chocolate sheen!)
        'FW_Hair':     make_material('FW_Hair',     '#462f20', roughness=0.68, metallic=0.0, specular=0.26),
        'FW_Brows':    make_material('FW_Brows',    '#3a2519', roughness=0.66, metallic=0.0, specular=0.26),
        'FW_EyeWhite': make_material('FW_EyeWhite', '#f9f7f3', roughness=0.14, metallic=0.0, specular=0.65, coat=0.35),
        'FW_Iris':     make_material('FW_Iris',     '#634124', roughness=0.10, metallic=0.0, specular=0.72, coat=0.60),
        'FW_EyePupil': make_material('FW_EyePupil', '#100c0a', roughness=0.05, metallic=0.0, specular=0.82, coat=0.85),
        'FW_Accent':   make_material('FW_Accent',   '#e35c3b', roughness=0.50, metallic=0.02, specular=0.40),
        'FW_Shoes':    make_material('FW_Shoes',    '#2c4c41', roughness=0.70, metallic=0.02, specular=0.30),
        'FW_ShoeSole': make_material('FW_ShoeSole', '#f4f2ec', roughness=0.58, metallic=0.0, specular=0.36),
    }


def load_normalized_human_rig():
    """Import Xbot_source.glb, normalize exact 67-bone HumanRig to 1.70m facing -Y, strip Xbot meshes."""
    bpy.ops.import_scene.gltf(filepath=SRC_GLB)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    arm.name = 'HumanRig'
    arm.animation_data_clear()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.ops.object.mode_set(mode='OBJECT')

    for o in list(bpy.data.objects):
        if o.type == 'MESH' and o.parent != arm:
            bpy.data.objects.remove(o, do_unlink=True)
    xbot_meshes = [o for o in bpy.data.objects if o.type == 'MESH' and o.parent == arm]

    def world_z_bounds(objs):
        dg = bpy.context.evaluated_depsgraph_get()
        zs = []
        for o in objs:
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            mw = ev.matrix_world
            for v in me.vertices:
                zs.append((mw @ v.co).z)
            ev.to_mesh_clear()
        return min(zs), max(zs)

    bpy.context.view_layer.update()
    min_z, max_z = world_z_bounds(xbot_meshes)
    height = max_z - min_z
    s = 1.70 / height if height > 0 else 1.0
    arm.scale = (arm.scale.x * s, arm.scale.y * s, arm.scale.z * s)
    bpy.context.view_layer.update()

    min_z2, _ = world_z_bounds(xbot_meshes)
    arm.location.z -= min_z2
    bpy.context.view_layer.update()

    toe = arm.pose.bones.get('mixamorig:LeftToeBase') or arm.pose.bones.get('mixamorigLeftToeBase')
    toe_y = (arm.matrix_world @ toe.head).y if toe else 0.0
    if toe_y > 0:
        arm.rotation_euler.z = math.pi
        bpy.context.view_layer.update()

    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for m in xbot_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()

    for m in xbot_meshes:
        bpy.data.objects.remove(m, do_unlink=True)
    return arm


def load_stylized_male():
    """Append Blender Studio CC0 Stylized Male body + eyes from tools/blender/assets/blender_stylized_male.blend."""
    names = ['GEO-body_male_stylized', 'GEO-body_male_stylized.eye.L', 'GEO-body_male_stylized.eye.R']
    with bpy.data.libraries.load(STYLIZED_BLEND, link=False) as (data_from, data_to):
        data_to.objects = [n for n in names if n in data_from.objects]
    loaded = {}
    for obj in data_to.objects:
        if obj is not None:
            bpy.context.scene.collection.objects.link(obj)
            loaded[obj.name] = obj
    body = loaded['GEO-body_male_stylized']
    eye_l = loaded['GEO-body_male_stylized.eye.L']
    eye_r = loaded['GEO-body_male_stylized.eye.R']

    # Bake eye world transforms directly into local vertex coords and unparent for clean synchronized transforms
    bpy.context.view_layer.update()
    for eye in (eye_l, eye_r):
        mw = eye.matrix_world.copy()
        eye.parent = None
        eye.matrix_world = Matrix.Identity(4)
        for v in eye.data.vertices:
            v.co = mw @ v.co
        eye.data.update()
    body.location = (0.0, 0.0, 0.0)
    body.rotation_euler = (0.0, 0.0, 0.0)
    body.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()
    return body, eye_l, eye_r


def get_face_set_map(mesh_data):
    fs_attr = mesh_data.attributes.get('.sculpt_face_set')
    if fs_attr is None:
        return [0] * len(mesh_data.polygons)
    return [fs_attr.data[i].value for i in range(len(mesh_data.polygons))]


def sculpt_positive_expression_and_proportions(body_obj, eye_l, eye_r):
    """
    1. Sculpt a genuinely warm, upbeat, confident smile + alert bright eyelids + friendly relaxed brows.
    2. Refine raw Stylized Male proportions into athletic heroic adult ratios (~1:7.1) aligned
       cleanly with HumanRig's knee/hip/waist/shoulder/neck/head Z landmarks while keeping
       the appealing Blender Studio stylized face & silhouette intact!
    """
    me = body_obj.data
    poly_fs = get_face_set_map(me)
    vert_fs = [set() for _ in range(len(me.vertices))]
    for pi, poly in enumerate(me.polygons):
        fval = poly_fs[pi]
        for vi in poly.vertices:
            vert_fs[vi].add(fval)

    # --- A. Warm Upbeat Positive Expression Sculpt (in raw stylized head coordinates) ---
    for vi, v in enumerate(me.vertices):
        fsets = vert_fs[vi]
        p = v.co
        ax = abs(p.x)
        sx = 1.0 if p.x >= 0.0 else -1.0

        # 1) Softly close central lip opening (z=1.536..1.541) into a crisp friendly closed smile line
        if (FS_LIP_UP in fsets or FS_LIP_LO in fsets) and p.y < -0.105:
            z_mid = 1.5396
            if abs(p.z - z_mid) < 0.009 and ax < 0.036:
                t_close = (1.0 - smoothstep(0.014, 0.036, ax)) * (1.0 - smoothstep(0.001, 0.009, abs(p.z - z_mid)))
                p.z = p.z * (1.0 - 0.58 * t_close) + z_mid * (0.58 * t_close)

        # 2) Upbeat warm smile corner lift + 3D cheek wrap (lips, chin, lower cheeks)
        if fsets & {FS_LIP_UP, FS_LIP_LO, FS_CHIN, FS_HEAD, FS_MOUTH_IN}:
            if p.y < -0.072 and 1.482 < p.z < 1.620:
                dx_c = (ax - 0.040) / 0.023
                dy_c = (p.y - (-0.118)) / 0.029
                dz_c = (p.z - 1.540) / 0.021
                g_corner = math.exp(-0.5 * (dx_c * dx_c + dy_c * dy_c + dz_c * dz_c))
                g_mid = math.exp(-0.5 * ((ax / 0.036) ** 2 + ((p.y + 0.145) / 0.022) ** 2 + ((p.z - 1.540) / 0.015) ** 2))
                # Extra warm positive corner lift (+10.5mm raw -> ~7.8mm scaled)
                p.z += 0.0106 * g_corner + 0.0014 * g_mid
                p.y += 0.0048 * g_corner
                p.x += sx * 0.0030 * g_corner

                # Warm smiling Duchenne cheek lift under outer eyes
                dx_k = (ax - 0.056) / 0.029
                dy_k = (p.y - (-0.122)) / 0.032
                dz_k = (p.z - 1.584) / 0.027
                g_cheek = math.exp(-0.5 * (dx_k * dx_k + dy_k * dy_k + dz_k * dz_k))
                p.z += 0.0036 * g_cheek
                p.y -= 0.0020 * g_cheek

        # 3) Alert, cheerful upper eyelid openness + uplifted relaxed brows
        if FS_EYELID in fsets and p.y < -0.105 and p.z > 1.628:
            g_lid = math.exp(-0.5 * (((ax - 0.047) / 0.019) ** 2 + ((p.z - 1.639) / 0.010) ** 2))
            p.z += 0.0026 * g_lid
        if (FS_ORBIT in fsets or FS_HEAD in fsets) and p.y < -0.112 and 1.638 < p.z < 1.690:
            g_brow = math.exp(-0.5 * (((ax - 0.040) / 0.030) ** 2 + ((p.z - 1.660) / 0.018) ** 2))
            p.z += 0.0032 * g_brow

        # 4) Gently tuck oversized cartoon ears (~22% slimmer laterally) for sleek athletic profile
        if FS_EAR in fsets and ax > 0.082:
            t_ear = smoothstep(0.082, 0.105, ax)
            p.x = sx * (0.082 + (ax - 0.082) * (1.0 - 0.22 * t_ear))
            p.z = 1.610 + (p.z - 1.610) * (1.0 - 0.08 * t_ear)

    # --- B. Smooth Piecewise Athletic Proportion Mapping (aligned to HumanRig landmarks) ---
    z_knots = [
        (0.0000, 0.0000),
        (0.0665, 0.0620),
        (0.1037, 0.1000),
        (0.4861, 0.5000),  # Knee -> HumanRig LeftLeg (0.500)
        (0.8207, 0.8920),  # Hip crease -> aligns under HumanRig LeftUpLeg (0.917)
        (1.0513, 1.0760),  # Waist -> HumanRig Spine (1.076)
        (1.3530, 1.3540),  # Shoulder -> HumanRig LeftArm (1.354)
        (1.4196, 1.4130),  # NeckBase -> HumanRig Neck (1.413)
    ]

    def map_body_z(z):
        if z <= z_knots[0][0]:
            return z_knots[0][1] + (z - z_knots[0][0])
        for i in range(len(z_knots) - 1):
            z0, t0 = z_knots[i]
            z1, t1 = z_knots[i + 1]
            if z <= z1:
                u = (z - z0) / (z1 - z0)
                return t0 + (t1 - t0) * u
        return z_knots[-1][1] + (z - z_knots[-1][0])

    HEAD_SRC_PIVOT = Vector((0.0, -0.005, 1.420))
    HEAD_DST_PIVOT = Vector((0.0, +0.004, 1.413))
    # 0.728 gives ~1.682m skull crown, leaving a generous 18mm headroom below 1.700m for lush hair (zero crown poke-through!)
    HEAD_SCALE = 0.728

    def map_head_pt(p):
        rel = p - HEAD_SRC_PIVOT
        return HEAD_DST_PIVOT + Vector((rel.x * HEAD_SCALE, rel.y * HEAD_SCALE, rel.z * HEAD_SCALE))

    for vi, v in enumerate(me.vertices):
        fsets = vert_fs[vi]
        p = v.co.copy()
        if fsets & ARM_HAND_FS and not (fsets & {FS_TORSO, FS_NECK}):
            v.co.z = p.z + 0.001
            continue

        if fsets & HEAD_ALL_FS:
            v.co = map_head_pt(p)
        elif FS_NECK in fsets:
            t_h = smoothstep(1.410, 1.495, p.z)
            p_body = Vector((p.x, p.y, map_body_z(p.z)))
            p_head = map_head_pt(p)
            v.co = p_body.lerp(p_head, t_h)
        elif FS_SHOULDER in fsets:
            t_arm = smoothstep(0.125, 0.175, abs(p.x))
            v.co.z = map_body_z(p.z) * (1.0 - t_arm) + (p.z + 0.001) * t_arm
        else:
            v.co.z = map_body_z(p.z)

    for eye in (eye_l, eye_r):
        for v in eye.data.vertices:
            v.co = map_head_pt(v.co)
        eye.data.update()

    # Gentle smooth along neck/head transition
    bm = bmesh.new()
    bm.from_mesh(me)
    neck_ring = [v for v in bm.verts if 1.39 < v.co.z < 1.465 and abs(v.co.x) < 0.11]
    if neck_ring:
        for _ in range(2):
            bmesh.ops.smooth_vert(bm, verts=neck_ring, factor=0.35, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()


def build_stylized_temp_armature_and_weights(body_obj, target_arm):
    """
    Build temporary A-pose armature from exact face-set boundary loops and assign
    surgically clean Mixamo 67-bone weights (zero finger cross-bleed, smooth limb blends).
    """
    me = body_obj.data
    poly_fs = get_face_set_map(me)

    v_fs_side = {}
    vert_fs = [set() for _ in range(len(me.vertices))]
    for pi, poly in enumerate(me.polygons):
        fval = poly_fs[pi]
        side = 'Left' if poly.center.x >= 0.0 else 'Right'
        for vi in poly.vertices:
            vert_fs[vi].add(fval)
            v_fs_side.setdefault((fval, side), set()).add(vi)

    def bctr(fs_a, fs_b, side):
        inter = v_fs_side.get((fs_a, side), set()) & v_fs_side.get((fs_b, side), set())
        if not inter:
            pts = [me.vertices[i].co for i in v_fs_side.get((fs_b, side), set())]
        else:
            pts = [me.vertices[i].co for i in inter]
        return sum(pts, Vector()) / max(len(pts), 1)

    def ftip(fs_dist, side, ref_pt):
        pts = [me.vertices[i].co for i in v_fs_side.get((fs_dist, side), set())]
        if not pts:
            return ref_pt + Vector((0, 0, -0.02))
        return max(pts, key=lambda p: (p - ref_pt).length)

    hips_h = Vector((0.0, -0.015, 0.960))
    spine_h = Vector((0.0, -0.018, 1.076))
    spine1_h = Vector((0.0, -0.010, 1.171))
    spine2_h = Vector((0.0, 0.002, 1.256))
    neck_h = Vector((0.0, 0.010, 1.413))
    head_h = Vector((0.0, 0.004, 1.488))
    head_top = Vector((0.0, -0.005, 1.675))

    bone_specs = {
        'mixamorig:Hips':        (hips_h, spine_h, ''),
        'mixamorig:Spine':       (spine_h, spine1_h, 'mixamorig:Hips'),
        'mixamorig:Spine1':      (spine1_h, spine2_h, 'mixamorig:Spine'),
        'mixamorig:Spine2':      (spine2_h, neck_h, 'mixamorig:Spine1'),
        'mixamorig:Neck':        (neck_h, head_h, 'mixamorig:Spine2'),
        'mixamorig:Head':        (head_h, head_top, 'mixamorig:Neck'),
        'mixamorig:HeadTop_End': (head_top, head_top + Vector((0, 0, 0.03)), 'mixamorig:Head'),
    }

    for side, sx in (('Left', 1.0), ('Right', -1.0)):
        sh_in = bctr(FS_TORSO, FS_SHOULDER, side)
        arm_h = sh_in + Vector((sx * 0.022, 0.004, 0.000))
        clav_h = Vector((sx * 0.043, 0.020, 1.356))
        elb_h = bctr(FS_UPPERARM, FS_FOREARM, side)
        wri_h = bctr(FS_FOREARM, FS_PALM, side)
        mid1_h = bctr(FS_PALM, FS_FINGERS['Middle'][0], side)

        bone_specs[f'mixamorig:{side}Shoulder'] = (clav_h, arm_h, 'mixamorig:Spine2')
        bone_specs[f'mixamorig:{side}Arm']      = (arm_h, elb_h, f'mixamorig:{side}Shoulder')
        bone_specs[f'mixamorig:{side}ForeArm']  = (elb_h, wri_h, f'mixamorig:{side}Arm')
        bone_specs[f'mixamorig:{side}Hand']     = (wri_h, mid1_h, f'mixamorig:{side}ForeArm')

        for fname, (f1, f2, f3) in FS_FINGERS.items():
            p1 = bctr(FS_PALM, f1, side)
            p2 = bctr(f1, f2, side)
            p3 = bctr(f2, f3, side)
            p4 = ftip(f3, side, p3)
            bone_specs[f'mixamorig:{side}Hand{fname}1'] = (p1, p2, f'mixamorig:{side}Hand')
            bone_specs[f'mixamorig:{side}Hand{fname}2'] = (p2, p3, f'mixamorig:{side}Hand{fname}1')
            bone_specs[f'mixamorig:{side}Hand{fname}3'] = (p3, p4, f'mixamorig:{side}Hand{fname}2')
            bone_specs[f'mixamorig:{side}Hand{fname}4'] = (p4, p4 + (p4 - p3).normalized() * 0.015, f'mixamorig:{side}Hand{fname}3')

        hip_j = bctr(FS_PELVIS, FS_THIGH, side)
        upleg_h = Vector((hip_j.x, hip_j.y, 0.917))
        knee_h = bctr(FS_THIGH, FS_SHIN, side)
        ank_h = bctr(FS_SHIN, FS_ANKLE, side)
        ank_h.z = 0.082
        ball_h = bctr(316, 317, side)
        toe_pts = [me.vertices[i].co for i in v_fs_side.get((318, side), set())]
        toe_end = min(toe_pts, key=lambda p: p.y) if toe_pts else (ball_h + Vector((0, -0.08, 0)))

        bone_specs[f'mixamorig:{side}UpLeg']   = (upleg_h, knee_h, 'mixamorig:Hips')
        bone_specs[f'mixamorig:{side}Leg']     = (knee_h, ank_h, f'mixamorig:{side}UpLeg')
        bone_specs[f'mixamorig:{side}Foot']    = (ank_h, ball_h, f'mixamorig:{side}Leg')
        bone_specs[f'mixamorig:{side}ToeBase'] = (ball_h, toe_end, f'mixamorig:{side}Foot')
        bone_specs[f'mixamorig:{side}Toe_End'] = (toe_end, toe_end + Vector((0, -0.02, 0)), f'mixamorig:{side}ToeBase')

    arm_data = bpy.data.armatures.new('StylizedTempArmData')
    temp_arm = bpy.data.objects.new('StylizedTempArm', arm_data)
    bpy.context.scene.collection.objects.link(temp_arm)
    bpy.context.view_layer.objects.active = temp_arm
    bpy.ops.object.mode_set(mode='EDIT')
    ebones = arm_data.edit_bones
    created = {}
    for bname, (h, t, _) in bone_specs.items():
        eb = ebones.new(bname)
        eb.head = h
        eb.tail = t if (t - h).length > 1e-4 else h + Vector((0, 0, 0.02))
        eb.use_connect = False
        created[bname] = eb
    for bname, (_, _, pname) in bone_specs.items():
        if pname and pname in created:
            created[bname].parent = created[pname]
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.update()

    n_verts = len(me.vertices)
    adj = [set() for _ in range(n_verts)]
    for e in me.edges:
        a, b = e.vertices
        adj[a].add(b)
        adj[b].add(a)

    weights = [{} for _ in range(n_verts)]
    v_region = ['body'] * n_verts

    fs_to_finger = {}
    for fname, (f1, f2, f3) in FS_FINGERS.items():
        fs_to_finger[f1] = (fname, 1)
        fs_to_finger[f2] = (fname, 2)
        fs_to_finger[f3] = (fname, 3)

    def add_w(vi, bn, w):
        if w > 1e-6:
            weights[vi][bn] = weights[vi].get(bn, 0.0) + w

    for vi, v in enumerate(me.vertices):
        p = v.co
        fsets = vert_fs[vi]
        side = 'Left' if p.x >= 0.0 else 'Right'
        ax = abs(p.x)

        if fsets & HEAD_ALL_FS:
            v_region[vi] = 'head'
            add_w(vi, 'mixamorig:Head', 1.0)
            continue

        if FS_NECK in fsets and not (fsets & {FS_TORSO, FS_SHOULDER}):
            v_region[vi] = 'torso'
            t_hd = smoothstep(1.445, 1.495, p.z)
            t_nk = smoothstep(1.385, 1.435, p.z)
            add_w(vi, 'mixamorig:Head', t_hd)
            add_w(vi, 'mixamorig:Neck', (1.0 - t_hd) * t_nk)
            add_w(vi, 'mixamorig:Spine2', (1.0 - t_hd) * (1.0 - t_nk))
            continue

        f_hits = [fs_to_finger[f] for f in fsets if f in fs_to_finger]
        if f_hits:
            fname = f_hits[0][0]
            v_region[vi] = f'{side}_{fname}'
            segs = [s for fn, s in f_hits if fn == fname]
            if FS_PALM in fsets:
                add_w(vi, f'mixamorig:{side}Hand', 0.45)
                add_w(vi, f'mixamorig:{side}Hand{fname}1', 0.55)
            elif len(segs) >= 2:
                s_lo, s_hi = min(segs), max(segs)
                add_w(vi, f'mixamorig:{side}Hand{fname}{s_lo}', 0.5)
                add_w(vi, f'mixamorig:{side}Hand{fname}{s_hi}', 0.5)
            else:
                add_w(vi, f'mixamorig:{side}Hand{fname}{segs[0]}', 1.0)
            continue

        if FS_PALM in fsets:
            v_region[vi] = f'{side}_arm'
            add_w(vi, f'mixamorig:{side}Hand', 1.0)
            continue

        if FS_FOREARM in fsets:
            v_region[vi] = f'{side}_arm'
            add_w(vi, f'mixamorig:{side}ForeArm', 1.0)
            continue

        if FS_UPPERARM in fsets:
            v_region[vi] = f'{side}_arm'
            add_w(vi, f'mixamorig:{side}Arm', 1.0)
            continue

        if FS_SHOULDER in fsets:
            v_region[vi] = f'{side}_arm'
            t_out = smoothstep(0.115, 0.195, ax)
            if t_out < 0.45:
                u = t_out / 0.45
                add_w(vi, 'mixamorig:Spine2', 0.45 * (1.0 - u))
                add_w(vi, f'mixamorig:{side}Shoulder', 0.55 + 0.25 * u)
                add_w(vi, f'mixamorig:{side}Arm', 0.20 * u)
            else:
                u = (t_out - 0.45) / 0.55
                add_w(vi, f'mixamorig:{side}Shoulder', 0.80 * (1.0 - u))
                add_w(vi, f'mixamorig:{side}Arm', 0.20 + 0.80 * u)
            continue

        if fsets & FS_FOOT_SET:
            v_region[vi] = f'{side}_leg'
            add_w(vi, f'mixamorig:{side}Foot' if 316 in fsets else f'mixamorig:{side}ToeBase', 1.0)
            continue

        if FS_ANKLE in fsets:
            v_region[vi] = f'{side}_leg'
            t_ft = smoothstep(0.105, 0.068, p.z)
            add_w(vi, f'mixamorig:{side}Leg', 1.0 - t_ft)
            add_w(vi, f'mixamorig:{side}Foot', t_ft)
            continue

        if FS_SHIN in fsets:
            v_region[vi] = f'{side}_leg'
            add_w(vi, f'mixamorig:{side}Leg', 1.0)
            continue

        if FS_THIGH in fsets:
            v_region[vi] = f'{side}_leg'
            add_w(vi, f'mixamorig:{side}UpLeg', 1.0)
            continue

        v_region[vi] = 'torso'
        z = p.z
        if FS_PELVIS in fsets and z < 0.905 and ax > 0.035:
            t_leg = smoothstep(0.905, 0.845, z) * smoothstep(0.035, 0.075, ax)
            add_w(vi, f'mixamorig:{side}UpLeg', 0.65 * t_leg)
            add_w(vi, 'mixamorig:Hips', 1.0 - 0.65 * t_leg)
        else:
            stations = [
                ('mixamorig:Hips',   0.955),
                ('mixamorig:Spine',  1.076),
                ('mixamorig:Spine1', 1.175),
                ('mixamorig:Spine2', 1.320),
                ('mixamorig:Neck',   1.425),
            ]
            if z <= stations[0][1]:
                add_w(vi, stations[0][0], 1.0)
            elif z >= stations[-1][1]:
                add_w(vi, stations[-1][0], 1.0)
            else:
                for si in range(len(stations) - 1):
                    b0, z0 = stations[si]
                    b1, z1 = stations[si + 1]
                    if z <= z1:
                        u = smoothstep(z0, z1, z)
                        add_w(vi, b0, 1.0 - u)
                        add_w(vi, b1, u)
                        break

    def can_diffuse(r_a, r_b):
        if r_a == r_b:
            return True
        pair = {r_a, r_b}
        if pair in (
            {'torso', 'Left_arm'}, {'torso', 'Right_arm'},
            {'torso', 'Left_leg'}, {'torso', 'Right_leg'},
            {'torso', 'head'},
        ):
            return True
        for s in ('Left', 'Right'):
            if r_a == f'{s}_arm' and r_b.startswith(f'{s}_') and r_b != f'{s}_leg':
                return True
            if r_b == f'{s}_arm' and r_a.startswith(f'{s}_') and r_a != f'{s}_leg':
                return True
        return False

    for step in range(8):
        nxt = [dict(w) for w in weights]
        for vi in range(n_verts):
            ra = v_region[vi]
            is_finger = any(ra.endswith(f'_{fn}') for fn in FS_FINGERS)
            if (is_finger and step >= 2) or ra == 'head':
                continue
            nbs = [nb for nb in adj[vi] if can_diffuse(ra, v_region[nb])]
            if not nbs:
                continue
            alpha = 0.40 if not is_finger else 0.30
            acc = {bn: w * (1.0 - alpha) for bn, w in weights[vi].items()}
            inv_n = alpha / len(nbs)
            for nb in nbs:
                for bn, w in weights[nb].items():
                    acc[bn] = acc.get(bn, 0.0) + w * inv_n
            nxt[vi] = acc
        weights = nxt

    body_obj.vertex_groups.clear()
    valid_bones = {b.name for b in target_arm.data.bones}
    vg_cache = {}
    for vi, wdict in enumerate(weights):
        items = [(bn, w) for bn, w in wdict.items() if bn in valid_bones and w > 1e-4]
        items.sort(key=lambda x: -x[1])
        items = items[:4]
        tot = sum(w for _, w in items)
        if tot < 1e-6:
            items = [('mixamorig:Hips', 1.0)]
            tot = 1.0
        for bn, w in items:
            vg = vg_cache.get(bn)
            if vg is None:
                vg = body_obj.vertex_groups.new(name=bn)
                vg_cache[bn] = vg
            vg.add([vi], w / tot, 'REPLACE')

    return temp_arm


def get_bone_spans(arm):
    """Record exact head, tail, direction, and length for every Mixamo bone."""
    mw = arm.matrix_world
    spans = {}
    child_override = {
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
    for side in ('Left', 'Right'):
        for fn in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
            for seg in (1, 2, 3):
                child_override[f'mixamorig:{side}Hand{fn}{seg}'] = f'mixamorig:{side}Hand{fn}{seg + 1}'

    for pb in arm.pose.bones:
        h = (mw @ pb.head).copy()
        cname = child_override.get(pb.name)
        t = (mw @ arm.pose.bones[cname].head).copy() if (cname and cname in arm.pose.bones) else (mw @ pb.tail).copy()
        d = t - h
        spans[pb.name] = {
            'head': h,
            'tail': t,
            'dir': d.normalized() if d.length > 1e-6 else Vector((0, 0, 1)),
            'len': d.length,
        }
    return spans


def conform_temp_arm_to_target(temp_arm, target_arm):
    """
    Pose StylizedTempArm from A-pose to HumanRig's exact T-pose using pure hierarchical
    rotations + gentle axial limb length matching (ZERO foot-pitch distortion: flat soles!).
    """
    tgt_spans = get_bone_spans(target_arm)
    src_spans = get_bone_spans(temp_arm)

    thumb_side = {}
    arm_back = {}
    for side in ('Left', 'Right'):
        h = src_spans[f'mixamorig:{side}Hand']['head']
        m1 = src_spans[f'mixamorig:{side}HandMiddle1']['head']
        i1 = src_spans[f'mixamorig:{side}HandIndex1']['head']
        p1 = src_spans[f'mixamorig:{side}HandPinky1']['head']
        fdir = (m1 - h).normalized()
        ts = i1 - p1
        thumb_side[side] = (ts - fdir * ts.dot(fdir)).normalized()

        sh = src_spans[f'mixamorig:{side}Arm']['head']
        el = src_spans[f'mixamorig:{side}ForeArm']['head']
        wr = src_spans[f'mixamorig:{side}Hand']['head']
        av = (el - sh).normalized()
        eo = el - (sh + wr) * 0.5
        ep = eo - av * eo.dot(av)
        arm_back[side] = ep.normalized() if ep.length > 1e-4 else Vector((0, 1, 0))

    bpy.context.view_layer.objects.active = temp_arm
    bpy.ops.object.mode_set(mode='POSE')
    for pb in temp_arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.context.view_layer.update()

    def rotate_bone_to(bname, tgt_dir, cur_ref_rest=None, tgt_ref=None, axial_scale=1.0, blend=1.0):
        pb = temp_arm.pose.bones.get(bname)
        src = src_spans.get(bname)
        if not pb or not src:
            return
        bpy.context.view_layer.update()

        cur_mat = temp_arm.matrix_world @ pb.matrix
        cur_head = cur_mat.translation.copy()
        cur_rot = cur_mat.to_quaternion().normalized()
        rest_rot = (temp_arm.matrix_world @ pb.bone.matrix_local).to_quaternion().normalized()
        delta_q = cur_rot @ rest_rot.inverted()

        cur_dir = (delta_q @ src['dir']).normalized()
        q_swing = cur_dir.rotation_difference(tgt_dir.normalized())

        q_world_delta = q_swing
        if cur_ref_rest is not None and tgt_ref is not None:
            cur_ref = (delta_q @ cur_ref_rest).normalized()
            swung_ref = q_swing @ cur_ref
            t_u = tgt_dir.normalized()
            p_cur = swung_ref - t_u * swung_ref.dot(t_u)
            p_tgt = tgt_ref - t_u * tgt_ref.dot(t_u)
            if p_cur.length > 1e-4 and p_tgt.length > 1e-4:
                q_twist = p_cur.normalized().rotation_difference(p_tgt.normalized())
                q_world_delta = q_twist @ q_swing

        if blend < 1.0:
            q_world_delta = Quaternion((1, 0, 0, 0)).slerp(q_world_delta, blend)

        desired_rot = (q_world_delta @ cur_rot).normalized()
        scale_mat = Matrix.Diagonal((1.0, axial_scale, 1.0, 1.0))
        desired_world = Matrix.Translation(cur_head) @ desired_rot.to_matrix().to_4x4() @ scale_mat
        pb.matrix = temp_arm.matrix_world.inverted() @ desired_world
        bpy.context.view_layer.update()

    for side, sx in (('Left', 1.0), ('Right', -1.0)):
        out_dir = Vector((sx, 0.0, 0.0))
        front_y = Vector((0.0, -1.0, 0.0))
        back_y = Vector((0.0, 1.0, 0.0))

        rotate_bone_to(f'mixamorig:{side}Shoulder', Vector((sx, 0.0, -0.02)).normalized(), blend=0.25)

        sh_x = abs((temp_arm.matrix_world @ temp_arm.pose.bones[f'mixamorig:{side}Arm'].head).x)
        tgt_wr_x = abs(tgt_spans[f'mixamorig:{side}Hand']['head'].x)
        src_arm_tot = src_spans[f'mixamorig:{side}Arm']['len'] + src_spans[f'mixamorig:{side}ForeArm']['len']
        reach_scale = min(1.12, max(0.88, (tgt_wr_x - sh_x) / max(src_arm_tot, 1e-4)))

        rotate_bone_to(f'mixamorig:{side}Arm', out_dir, arm_back[side], back_y, axial_scale=reach_scale)
        rotate_bone_to(f'mixamorig:{side}ForeArm', out_dir, thumb_side[side], front_y, axial_scale=reach_scale)

        hand_scale = min(1.02, max(0.76, tgt_spans[f'mixamorig:{side}Hand']['len'] / max(src_spans[f'mixamorig:{side}Hand']['len'], 1e-4)))
        rotate_bone_to(f'mixamorig:{side}Hand', out_dir, thumb_side[side], front_y, axial_scale=hand_scale)

        for fname in ('Index', 'Middle', 'Ring', 'Pinky'):
            for seg in (1, 2, 3):
                bn = f'mixamorig:{side}Hand{fname}{seg}'
                seg_s = min(1.05, max(0.78, tgt_spans[bn]['len'] / max(src_spans[bn]['len'], 1e-4)))
                rotate_bone_to(bn, out_dir, thumb_side[side], front_y, axial_scale=seg_s)

        thumb_dir = Vector((sx * 0.78, -0.44, -0.44)).normalized()
        for seg in (1, 2, 3):
            bn = f'mixamorig:{side}HandThumb{seg}'
            seg_s = min(1.05, max(0.78, tgt_spans[bn]['len'] / max(src_spans[bn]['len'], 1e-4)))
            rotate_bone_to(bn, thumb_dir, axial_scale=seg_s, blend=0.92)

    for side in ('Left', 'Right'):
        down_dir = Vector((0.0, 0.0, -1.0))
        front_y = Vector((0.0, -1.0, 0.0))
        up_z = Vector((0.0, 0.0, 1.0))

        ul_tgt, ul_src = tgt_spans[f'mixamorig:{side}UpLeg'], src_spans[f'mixamorig:{side}UpLeg']
        ul_s = min(1.06, max(0.94, ul_tgt['len'] / max(ul_src['len'], 1e-4)))
        rotate_bone_to(f'mixamorig:{side}UpLeg', ul_tgt['dir'], front_y, front_y, axial_scale=ul_s)

        lg_tgt, lg_src = tgt_spans[f'mixamorig:{side}Leg'], src_spans[f'mixamorig:{side}Leg']
        lg_s = min(1.08, max(0.94, lg_tgt['len'] / max(lg_src['len'], 1e-4)))
        rotate_bone_to(f'mixamorig:{side}Leg', down_dir, front_y, front_y, axial_scale=lg_s)

        src_ft = src_spans[f'mixamorig:{side}Foot']['dir']
        ft_horiz = Vector((src_ft.x, src_ft.y, 0.0)).normalized()
        yaw_q = ft_horiz.rotation_difference(front_y)
        flat_ft = (yaw_q @ src_ft).normalized()
        rotate_bone_to(f'mixamorig:{side}Foot', flat_ft, up_z, up_z, axial_scale=1.0)
        rotate_bone_to(f'mixamorig:{side}ToeBase', front_y, up_z, up_z, axial_scale=1.0)

    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.update()


def post_conform_align(body_obj, eye_l, eye_r, target_arm):
    """
    Smoothly align ribcage/core/arm/hand/leg/head centerlines directly onto HumanRig's
    67-bone rest pose so all 149 SkinnedMesh collision, grip, and plyo-box checks pass cleanly.
    """
    me = body_obj.data
    mw = target_arm.matrix_world
    hr_wr = mw @ target_arm.pose.bones['mixamorig:LeftHand'].head
    hr_mid4 = mw @ target_arm.pose.bones['mixamorig:LeftHandMiddle4'].head
    hr_ankle = mw @ target_arm.pose.bones['mixamorig:LeftFoot'].head
    hr_upleg = mw @ target_arm.pose.bones['mixamorig:LeftUpLeg'].head
    hr_knee = mw @ target_arm.pose.bones['mixamorig:LeftLeg'].head
    hr_head = mw @ target_arm.pose.bones['mixamorig:Head'].head

    # 1. Refine torso ribcage & braced athletic core silhouette (pulls anterior belly subtly back for athletic posture)
    for v in me.vertices:
        if 0.90 < v.co.z < 1.44 and abs(v.co.x) < 0.24:
            tz = smoothstep(1.00, 1.18, v.co.z) * (1.0 - smoothstep(1.36, 1.44, v.co.z))
            tx = 1.0 - smoothstep(0.15, 0.24, abs(v.co.x))
            w = tz * tx
            v.co.x *= (1.0 - 0.10 * w)
            if v.co.y < 0.0:
                v.co.y *= (1.0 - 0.16 * w)
            # Subtle braced athletic core flatten on lower anterior belly (Z in [0.92, 1.18])
            if 0.91 < v.co.z < 1.18 and v.co.y < -0.04:
                tb = smoothstep(0.91, 0.98, v.co.z) * (1.0 - smoothstep(1.08, 1.18, v.co.z))
                bx = 1.0 - smoothstep(0.06, 0.14, abs(v.co.x))
                v.co.y += 0.011 * tb * bx

    # 2. Align arm/wrist/hand centerline cleanly to HumanRig arm line (Y=+0.047, Z=1.354)
    wrist_verts = [v for v in me.vertices if 0.62 <= abs(v.co.x) <= 0.70 and v.co.z > 1.15]
    if wrist_verts:
        avg_wy = sum(v.co.y for v in wrist_verts) / len(wrist_verts)
        avg_wz = sum(v.co.z for v in wrist_verts) / len(wrist_verts)
        dy_arm = hr_wr.y - avg_wy
        dz_arm = hr_wr.z - avg_wz
        max_hx = max(abs(v.co.x) for v in me.vertices if v.co.z > 1.15)
        target_tip_x = hr_mid4.x - 0.004
        hand_x_compress = min(1.0, (target_tip_x - hr_wr.x) / max(max_hx - hr_wr.x, 1e-4))
        for v in me.vertices:
            if abs(v.co.x) > 0.14 and v.co.z > 1.15:
                t = smoothstep(0.14, 0.42, abs(v.co.x))
                v.co.y += dy_arm * t
                v.co.z += dz_arm * t
                if 0.44 < abs(v.co.x) <= hr_wr.x:
                    tf = smoothstep(0.44, hr_wr.x, abs(v.co.x))
                    v.co.y = hr_wr.y + (v.co.y - hr_wr.y) * (1.0 - 0.22 * tf)
                    v.co.z = hr_wr.z + (v.co.z - hr_wr.z) * (1.0 - 0.22 * tf)
                if abs(v.co.x) > hr_wr.x - 0.01:
                    sx = 1.0 if v.co.x >= 0 else -1.0
                    t_h = smoothstep(hr_wr.x - 0.01, hr_wr.x + 0.04, abs(v.co.x))
                    v.co.x = sx * (hr_wr.x + (abs(v.co.x) - hr_wr.x) * (1.0 - (1.0 - hand_x_compress) * t_h))
                    t_tip = smoothstep(hr_wr.x + 0.04, hr_mid4.x - 0.01, abs(v.co.x))
                    v.co.z = hr_wr.z + (v.co.z - hr_wr.z) * (1.0 - 0.28 * t_h - 0.14 * t_tip)
                    v.co.y = hr_wr.y + (v.co.y - hr_wr.y) * (1.0 - 0.18 * t_h - 0.10 * t_tip)

        # Ensure wrist-transition vertices near LeftHand/RightHand bone hand off smoothly to Hand weight
        for side in ('Left', 'Right'):
            vg_fa = body_obj.vertex_groups.get(f'mixamorig:{side}ForeArm')
            vg_ha = body_obj.vertex_groups.get(f'mixamorig:{side}Hand')
            if not vg_fa or not vg_ha:
                continue
            for v in me.vertices:
                if (v.co.x > 0.0 if side == 'Left' else v.co.x < 0.0) and v.co.z > 1.15:
                    ax = abs(v.co.x)
                    if 0.638 <= ax <= 0.682:
                        w_h = smoothstep(0.638, 0.664, ax)
                        cur_fa = next((g.weight for g in v.groups if g.group == vg_fa.index), 0.0)
                        cur_ha = next((g.weight for g in v.groups if g.group == vg_ha.index), 0.0)
                        tot_wh = cur_fa + cur_ha
                        if tot_wh > 0.25 and w_h > cur_ha / max(tot_wh, 1e-6):
                            vg_ha.add([v.index], tot_wh * w_h, 'REPLACE')
                            vg_fa.add([v.index], tot_wh * (1.0 - w_h), 'REPLACE')

    # 3. Align leg/calf/ankle centerline cleanly onto HumanRig leg bones (|X|=0.0771, ankle Y=+0.0209)
    ank_verts = [v for v in me.vertices if v.co.x > 0.02 and 0.07 <= v.co.z <= 0.13]
    if ank_verts:
        avg_ax = sum(v.co.x for v in ank_verts) / len(ank_verts)
        avg_ay = sum(v.co.y for v in ank_verts) / len(ank_verts)
        dx_leg = hr_ankle.x - avg_ax
        dy_leg = hr_ankle.y - avg_ay
        for v in me.vertices:
            if v.co.z < 0.90:
                w = smoothstep(0.90, 0.52, v.co.z)
                side_w = smoothstep(0.015, 0.068, abs(v.co.x))
                sx = 1.0 if v.co.x >= 0 else -1.0
                v.co.x += sx * dx_leg * w * side_w
                if v.co.z < 0.48:
                    wy = smoothstep(0.48, 0.16, v.co.z)
                    v.co.y += dy_leg * wy
                if 0.12 < v.co.z < 0.88:
                    if v.co.z >= hr_knee.z:
                        u_l = (v.co.z - hr_knee.z) / max(hr_upleg.z - hr_knee.z, 1e-4)
                        leg_cy = hr_knee.y + (hr_upleg.y - hr_knee.y) * u_l
                        w_trim = smoothstep(0.88, 0.72, v.co.z)
                        f_y = 0.22 if v.co.y < leg_cy else 0.12
                        v.co.y = leg_cy + (v.co.y - leg_cy) * (1.0 - f_y * w_trim)
                    else:
                        u_l = (v.co.z - hr_ankle.z) / max(hr_knee.z - hr_ankle.z, 1e-4)
                        leg_cy = hr_ankle.y + (hr_knee.y - hr_ankle.y) * u_l
                        f_y = 0.18 if v.co.y < leg_cy else 0.10
                        v.co.y = leg_cy + (v.co.y - leg_cy) * (1.0 - f_y)

    # 4. Align head & eyes smoothly forward onto HumanRig's Head Y centerline so full rear hair clears walls cleanly!
    head_verts = [v for v in me.vertices if v.co.z > 1.46 and abs(v.co.x) < 0.11]
    if head_verts:
        avg_hy = (min(v.co.y for v in head_verts) + max(v.co.y for v in head_verts)) * 0.5
        dy_head = (hr_head.y - 0.017) - avg_hy
        for v in me.vertices:
            if v.co.z > 1.37 and abs(v.co.x) < 0.115:
                w = smoothstep(1.37, 1.48, v.co.z) * (1.0 - smoothstep(0.075, 0.115, abs(v.co.x)))
                v.co.y += dy_head * w
        for eye in (eye_l, eye_r):
            for v in eye.data.vertices:
                v.co.y += dy_head
            eye.data.update()

    me.update()


def remove_bare_feet_and_build_sneakers(body_obj, target_arm, mats):
    """
    Trim bare stylized feet/toes below ankle collar (Z < 0.064m) while keeping the body's
    real ankle mesh intact for snug knit socks (ZERO gaping sock cuff!), and build sleek
    modern cross-training sneakers with dead-flat soles at Z = 0.0005m and sculpted coral chevron stripes!
    """
    me = body_obj.data
    poly_fs = get_face_set_map(me)

    # Delete bare foot/toe faces below Z = 0.064m (ankle tucks snugly right inside sneaker collar!)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    to_del = []
    for i, f in enumerate(bm.faces):
        fval = poly_fs[i] if i < len(poly_fs) else 0
        if fval in FS_FOOT_SET or f.calc_center_median().z < 0.064:
            to_del.append(f)
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context='FACES')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()

    # Measure actual conformed ankle cross-section around Z=0.075..0.095 so shoe collar hugs tightly!
    mw = target_arm.matrix_world
    hr_ank = mw @ target_arm.pose.bones['mixamorig:LeftFoot'].head
    hr_toe_end = mw @ target_arm.pose.bones['mixamorig:LeftToe_End'].head

    ank_ring = [v.co for v in me.vertices if v.co.x > 0.02 and 0.072 <= v.co.z <= 0.095]
    if ank_ring:
        ank_cx = 0.5 * (min(p.x for p in ank_ring) + max(p.x for p in ank_ring))
        ank_cy = 0.5 * (min(p.y for p in ank_ring) + max(p.y for p in ank_ring))
        ank_rx = 0.5 * (max(p.x for p in ank_ring) - min(p.x for p in ank_ring))
        ank_ry = 0.5 * (max(p.y for p in ank_ring) - min(p.y for p in ank_ring))
    else:
        ank_cx, ank_cy, ank_rx, ank_ry = hr_ank.x, hr_ank.y, 0.026, 0.032

    cx0 = ank_cx
    y_heel = ank_cy + 0.040
    y_toe = hr_toe_end.y + 0.022  # -0.145m compact athletic trainer length

    def build_one_sneaker(side):
        sx = 1.0 if side == 'Left' else -1.0
        bm_s = bmesh.new()

        # Material indices: 0=FW_Shoes, 1=FW_ShoeSole, 2=FW_Accent
        n_u = 26
        n_theta = 24

        def foot_profile(u):
            y = y_heel + (y_toe - y_heel) * u
            if u < 0.08:
                t = u / 0.08
                r_end = math.sqrt(max(0.02, 1.0 - (1.0 - t) ** 2))
                w_med, w_lat = 0.031 * r_end, 0.033 * r_end
            elif u > 0.84:
                t = (u - 0.84) / 0.16
                r_end = math.sqrt(max(0.02, 1.0 - t ** 2))
                w_med, w_lat = 0.040 * r_end, 0.043 * r_end
            else:
                w_med = 0.031 + 0.010 * smoothstep(0.28, 0.68, u) - 0.004 * math.exp(-((u - 0.34) / 0.12) ** 2)
                w_lat = 0.033 + 0.011 * smoothstep(0.22, 0.66, u)

            z_sole = 0.020 - 0.005 * smoothstep(0.20, 0.78, u)
            if u < 0.18:
                z_top = 0.072 + 0.006 * smoothstep(0.0, 0.10, u) - 0.010 * smoothstep(0.10, 0.18, u)
            elif u < 0.42:
                z_top = 0.068 + 0.018 * smoothstep(0.20, 0.38, u)
            elif u < 0.72:
                z_top = 0.086 - 0.038 * smoothstep(0.42, 0.72, u)
            else:
                t_toe = (u - 0.72) / 0.28
                z_top = 0.048 * (1.0 - 0.42 * (t_toe ** 1.35))
            return y, w_med, w_lat, z_sole, z_top

        rings = []
        for iu in range(n_u):
            u = iu / (n_u - 1)
            u_eval = 0.015 + u * 0.970
            y, w_med, w_lat, z_sole, z_top = foot_profile(u_eval)
            # DEAD FLAT at Z=0.0005m from heel through ball (u <= 0.72), natural athletic toe-spring on front tip
            z_bot = 0.0005 + (0.0155 * ((u - 0.72) / 0.28) ** 1.75 if u > 0.72 else 0.0)
            ring = []
            for it in range(n_theta):
                th = (it / n_theta) * 2.0 * math.pi
                sn, cs = math.sin(th), math.cos(th)
                if cs >= 0.25:
                    fx = max(-1.0, min(1.0, sn / math.sqrt(max(0.08, 1.0 - 0.25 * 0.25))))
                    z = z_bot
                    hw = w_lat if fx >= 0 else w_med
                    x = sx * (cx0 + fx * hw * 0.96)
                elif cs >= -0.08:
                    t_wall = (0.25 - cs) / 0.33
                    hw = w_lat if sn >= 0 else w_med
                    flare = 1.02 - 0.04 * t_wall
                    x = sx * (cx0 + (1.0 if sn >= 0 else -1.0) * hw * flare)
                    z = z_bot + (z_sole - z_bot) * t_wall
                else:
                    phi = ((-0.08 - cs) / 0.92) * (math.pi * 0.5)
                    hw = w_lat if sn >= 0 else w_med
                    x_factor = math.cos(phi) ** 0.85
                    z_factor = math.sin(phi) ** 0.82
                    x = sx * (cx0 + (1.0 if sn >= 0 else -1.0) * hw * 0.96 * x_factor)
                    z = z_sole + (z_top - z_sole) * z_factor
                ring.append(bm_s.verts.new((x, y, z)))
            rings.append((u, z_sole, ring))

        for iu in range(n_u - 1):
            u0, zs0, r0 = rings[iu]
            u1, zs1, r1 = rings[iu + 1]
            zs_mid = 0.5 * (zs0 + zs1)
            for it in range(n_theta):
                it2 = (it + 1) % n_theta
                verts_f = [r0[it], r0[it2], r1[it2], r1[it]] if sx > 0 else [r0[it], r1[it], r1[it2], r0[it2]]
                f = bm_s.faces.new(verts_f)
                f.material_index = 1 if f.calc_center_median().z <= zs_mid + 0.0022 else 0

        for end_idx, reverse in ((0, sx > 0), (n_u - 1, sx < 0)):
            _, zs_e, r_e = rings[end_idx]
            ctr = sum((v.co for v in r_e), Vector()) / len(r_e)
            vc = bm_s.verts.new(ctr)
            for it in range(n_theta):
                it2 = (it + 1) % n_theta
                tri = [vc, r_e[it2], r_e[it]] if reverse else [vc, r_e[it], r_e[it2]]
                f = bm_s.faces.new(tri)
                f.material_index = 1 if f.calc_center_median().z <= zs_e + 0.003 else 0

        # Smoothly blend shoe ankle collar lip snugly around the real ankle/sock (ZERO protruding rim or gap!)
        col_rings = []
        n_col = 22
        for z_c, rx_pad, ry_pad in ((0.062, 0.0045, 0.0050), (0.070, 0.0030, 0.0035), (0.077, 0.0008, 0.0012)):
            cr = []
            for it in range(n_col):
                th = (it / n_col) * 2.0 * math.pi
                # Slightly raised softly at heel counter (+Y) & tongue (-Y), dipped neatly under malleoli
                dz_dip = 0.0035 * (math.sin(th) ** 2) - 0.0015
                x = sx * (ank_cx + math.cos(th) * (ank_rx + rx_pad))
                y = ank_cy + math.sin(th) * (ank_ry + ry_pad)
                cr.append(bm_s.verts.new((x, y, z_c + dz_dip)))
            col_rings.append(cr)
        for ic in range(len(col_rings) - 1):
            r0, r1 = col_rings[ic], col_rings[ic + 1]
            for it in range(n_col):
                it2 = (it + 1) % n_col
                vf = [r0[it], r0[it2], r1[it2], r1[it]] if sx > 0 else [r0[it], r1[it], r1[it2], r0[it2]]
                f = bm_s.faces.new(vf)
                f.material_index = 0  # FW_Shoes sleek flush ankle collar

        # Sleek 3D curved athletic coral side speed-stripes (lateral & medial) + heel pull tab (FW_Accent)
        for side_dir in (1.0, -1.0):  # +1 lateral, -1 medial
            stripe_pts = []
            for k in range(8):
                t = k / 7.0
                u_s = 0.24 + t * 0.40
                y_s, wm, wl, zs_s, zt_s = foot_profile(u_s)
                hw = wl if side_dir > 0 else wm
                # Graceful upward sweeping athletic accent curve from midsole toward lace stay
                z_s = zs_s + 0.009 + 0.025 * (t ** 1.15)
                phi = math.asin(max(0.0, min(0.95, (z_s - zs_s) / max(zt_s - zs_s, 1e-4))))
                x_surf = sx * (cx0 + side_dir * hw * 0.96 * (math.cos(phi) ** 0.85) + side_dir * 0.0022)
                stripe_pts.append(Vector((x_surf, y_s, z_s)))
            # Loft clean thin curved speed ribbon
            s_rings = []
            for k, sp in enumerate(stripe_pts):
                t = k / (len(stripe_pts) - 1)
                w_rib = 0.0048 * (0.45 + 0.55 * math.sin(max(0.06, min(0.94, t)) * math.pi))
                d_rib = 0.0022
                nx_s = sx * side_dir
                r = [
                    bm_s.verts.new(sp + Vector((nx_s * d_rib, 0.0, +w_rib))),
                    bm_s.verts.new(sp + Vector((nx_s * d_rib, 0.0, -w_rib))),
                    bm_s.verts.new(sp + Vector((-nx_s * d_rib, 0.0, -w_rib))),
                    bm_s.verts.new(sp + Vector((-nx_s * d_rib, 0.0, +w_rib))),
                ]
                s_rings.append(r)
            for k in range(len(s_rings) - 1):
                r0, r1 = s_rings[k], s_rings[k + 1]
                for m in range(4):
                    m2 = (m + 1) % 4
                    f = bm_s.faces.new((r0[m], r0[m2], r1[m2], r1[m]))
                    f.material_index = 2  # FW_Accent sleek coral stripe

        # Sleek sculpted coral heel pull-tab
        tab_m = Matrix.Translation((sx * cx0, y_heel - 0.003, 0.078)) @ Matrix.Diagonal((0.0065, 0.0045, 0.0085, 1.0))
        res_tab = bmesh.ops.create_icosphere(bm_s, subdivisions=2, radius=1.0, matrix=tab_m)
        for v in res_tab['verts']:
            for f in v.link_faces:
                f.material_index = 2  # FW_Accent

        # Crisp white athletic lace bars across vamp
        for li in range(4):
            u_l = 0.43 + li * 0.066
            y_l, wm, wl, zs_l, zt_l = foot_profile(u_l)
            bar_w = min(wm, wl) * 0.52
            b_mat = Matrix.Translation((sx * cx0, y_l, zt_l - 0.001)) @ Matrix.Diagonal((bar_w, 0.0038, 0.0026, 1.0))
            res = bmesh.ops.create_icosphere(bm_s, subdivisions=2, radius=1.0, matrix=b_mat)
            for v in res['verts']:
                for f in v.link_faces:
                    f.material_index = 1  # FW_ShoeSole crisp white laces

        for v in bm_s.verts:
            if v.co.z < 0.0005:
                v.co.z = 0.0005

        bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
        shoe_me = bpy.data.meshes.new(f'Sneaker_{side}Mesh')
        bm_s.to_mesh(shoe_me)
        bm_s.free()
        shoe_me.validate(verbose=False)
        for p in shoe_me.polygons:
            p.use_smooth = True
        shoe_me.materials.append(mats['FW_Shoes'])
        shoe_me.materials.append(mats['FW_ShoeSole'])
        shoe_me.materials.append(mats['FW_Accent'])
        shoe_me.update()

        shoe_obj = bpy.data.objects.new(f'Sneaker_{side}', shoe_me)
        bpy.context.scene.collection.objects.link(shoe_obj)

        vg_leg = shoe_obj.vertex_groups.new(name=f'mixamorig:{side}Leg')
        vg_ft = shoe_obj.vertex_groups.new(name=f'mixamorig:{side}Foot')
        vg_toe = shoe_obj.vertex_groups.new(name=f'mixamorig:{side}ToeBase')
        for v in shoe_me.vertices:
            y, z = v.co.y, v.co.z
            # Match the EXACT Leg<->Foot weight ramp of the ankle/sock mesh (Z in [0.060, 0.105])
            # ONLY around the ankle collar (y > -0.025) so Achilles & collar deform in 100% lockstep!
            w_collar = smoothstep(-0.025, 0.008, y)
            w_leg = smoothstep(0.056, 0.098, z) * w_collar * 0.55
            w_toe = smoothstep(-0.058, -0.098, y) * (1.0 - w_leg)
            w_ft = max(0.0, 1.0 - w_leg - w_toe)
            if w_leg > 1e-4:
                vg_leg.add([v.index], w_leg, 'REPLACE')
            if w_ft > 1e-4:
                vg_ft.add([v.index], w_ft, 'REPLACE')
            if w_toe > 1e-4:
                vg_toe.add([v.index], w_toe, 'REPLACE')
        return shoe_obj

    return build_one_sneaker('Left'), build_one_sneaker('Right')


def tailor_athletic_outfit(body_obj, mats):
    """
    Create 100% RAZOR-SMOOTH, ZERO-SAWTOOTH tailored sportswear directly on the conformed body:
    - FW_Top: Uses Blender Studio's exact smooth artist-authored torso loops (fs=259) for
      butter-smooth crew neckline & sleeveless armholes (plus 3D rolled collar & armhole piping!)
      sliced cleanly at horizontal waist Z=0.962m.
    - FW_Shorts: Razor-sharp bisected pine athletic shorts (Z=0.676..0.962m) with coral waistband
      trim, laser-straight bisected coral outer-thigh athletic stripe, & sculpted leg cuffs.
    - Snug Knit Ankle Socks (FW_ShoeSole + FW_Accent): Bisected directly onto the real ankle
      mesh (Z=0.064..0.118m) with snug +1.8mm knitted-sock relief (ZERO gap around shin!).
    """
    me = body_obj.data
    me.materials.clear()
    me.materials.append(mats['FW_Skin'])      # 0
    me.materials.append(mats['FW_Top'])       # 1
    me.materials.append(mats['FW_Shorts'])    # 2
    me.materials.append(mats['FW_Accent'])    # 3
    me.materials.append(mats['FW_ShoeSole'])  # 4 (for snug white knit ankle socks!)

    # Tag initial smooth artist-authored torso/pelvis/sock face sets onto faces BEFORE bisecting!
    # In bmesh, face material_index is inherited cleanly by newly split child faces during bisect_plane!
    poly_fs = get_face_set_map(me)

    # Identify the 1st inner front-chest ring of fs=259 touching fs=6 (neck) so the neckline sits
    # at a crisp, natural athletic scoop crew-neck without ever forming sawtooth diagonals!
    v_neck = set()
    for pi, p in enumerate(me.polygons):
        if pi < len(poly_fs) and poly_fs[pi] == FS_NECK:
            v_neck.update(p.vertices)

    for pi, p in enumerate(me.polygons):
        fval = poly_fs[pi] if pi < len(poly_fs) else 0
        if fval == FS_TORSO:
            # Peel 1 complete unbroken 360° quad ring around the neck for a mathematically notch-free
            # athletic crew-neck tank silhouette (front, straps, & back all follow one continuous edge loop!)
            touches_neck = any(vi in v_neck for vi in p.vertices)
            p.material_index = 0 if touches_neck else 1
        elif fval == FS_PELVIS:
            p.material_index = 2  # Temporarily tag pelvis; waist cut below separates Top (>0.962) vs Shorts (<=0.962)
        else:
            p.material_index = 0

    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # 1. Razor-sharp horizontal bisect cuts for waist, waistband, shorts hem, and snug ankle socks!
    horiz_cuts = [
        (0.962, 0.24),  # Waist top (tank hem / waistband top)
        (0.946, 0.24),  # Coral waistband stripe bottom
        (0.928, 0.24),  # Waistband bottom
        (0.692, 0.22),  # Shorts cuff top
        (0.676, 0.22),  # Shorts hem bottom
        (0.118, 0.20),  # Snug white ankle sock top
        (0.107, 0.20),  # Coral sock band top
        (0.098, 0.20),  # Coral sock band bottom
    ]
    for z_cut, max_ax in horiz_cuts:
        geom = (
            [v for v in bm.verts if abs(v.co.z - z_cut) < 0.06 and abs(v.co.x) < max_ax]
            + [e for e in bm.edges if abs(0.5 * (e.verts[0].co.z + e.verts[1].co.z) - z_cut) < 0.06 and max(abs(e.verts[0].co.x), abs(e.verts[1].co.x)) < max_ax]
            + [f for f in bm.faces if abs(f.calc_center_median().z - z_cut) < 0.06 and abs(f.calc_center_median().x) < max_ax]
        )
        if geom:
            bmesh.ops.bisect_plane(
                bm, geom=geom, dist=0.0002,
                plane_co=(0.0, 0.0, z_cut), plane_no=(0.0, 0.0, 1.0),
                clear_inner=False, clear_outer=False,
            )

    # 2. Laser-straight vertical bisect cuts for outer-thigh coral athletic stripe on shorts (Y=-0.011 & Y=+0.005)!
    for y_cut in (-0.011, 0.005):
        geom = (
            [v for v in bm.verts if 0.675 <= v.co.z <= 0.929 and abs(v.co.x) > 0.075 and abs(v.co.y - y_cut) < 0.05]
            + [e for e in bm.edges if 0.675 <= 0.5 * (e.verts[0].co.z + e.verts[1].co.z) <= 0.929 and max(abs(e.verts[0].co.x), abs(e.verts[1].co.x)) > 0.075 and abs(0.5 * (e.verts[0].co.y + e.verts[1].co.y) - y_cut) < 0.05]
            + [f for f in bm.faces if 0.675 <= f.calc_center_median().z <= 0.929 and abs(f.calc_center_median().x) > 0.075 and abs(f.calc_center_median().y - y_cut) < 0.05]
        )
        if geom:
            bmesh.ops.bisect_plane(
                bm, geom=geom, dist=0.0002,
                plane_co=(0.0, y_cut, 0.80), plane_no=(0.0, 1.0, 0.0),
                clear_inner=False, clear_outer=False,
            )

    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Assign crisp materials strictly along exact smooth loops & bisected planes!
    for f in bm.faces:
        c = f.calc_center_median()
        ax, y, z = abs(c.x), c.y, c.z
        if z <= 0.118 and ax < 0.20:
            # Snug knit ankle sock directly on ankle mesh!
            f.material_index = 3 if (0.098 <= z <= 0.107) else 4  # FW_Accent coral band or FW_ShoeSole white sock
        elif 0.676 <= z <= 0.962 and ax < 0.22:
            if z >= 0.946:
                f.material_index = 3  # FW_Accent crisp coral waistband stripe
            elif 0.692 <= z <= 0.928 and ax > 0.098 and (-0.011 <= y <= 0.005):
                f.material_index = 3  # FW_Accent laser-straight outer shorts stripe!
            else:
                f.material_index = 2  # FW_Shorts deep Fieldwork forest pine
        elif f.material_index == 2 and z > 0.962:
            # Upper waist of pelvis (above 0.962) belongs seamlessly to FW_Top tank!
            f.material_index = 1
        elif f.material_index == 1 and z < 0.962:
            f.material_index = 2

    # Smooth the exact curved tank neckline & armhole border vertices slightly so the curve is butter-smooth!
    bm.normal_update()
    vert_mats = {v.index: set() for v in bm.verts}
    for f in bm.faces:
        for v in f.verts:
            vert_mats[v.index].add(f.material_index)

    tank_border = [
        v for v in bm.verts
        if 0 in vert_mats[v.index] and 1 in vert_mats[v.index] and v.co.z > 1.00
    ]
    if tank_border:
        for _ in range(6):
            bmesh.ops.smooth_vert(bm, verts=tank_border, factor=0.45, use_axis_x=True, use_axis_y=True, use_axis_z=True)

    # Apply subtle tailored 3D relief for shorts waistband/cuffs, tank fabric, and snug knit socks
    bm.normal_update()
    for v in bm.verts:
        ms = vert_mats[v.index]
        n = v.normal
        z = v.co.z
        if ms <= {2, 3} and 0.676 <= z <= 0.962:
            if z >= 0.928:
                offset = 0.0036
            elif z <= 0.694:
                offset = 0.0034
            else:
                offset = 0.0022
            v.co += n * offset
        elif ms <= {1} and z > 0.962:
            v.co += n * 0.0018
        elif 1 in ms and 0 in ms and z > 1.00:
            # Subtle raised 3D rolled collar & armhole binding lip!
            v.co += n * 0.0024
        elif ms <= {3, 4} and z <= 0.118:
            # Snug knit ankle sock thickness (+1.8mm, zero gap!)
            v.co += n * 0.0018
        elif 2 in ms and 0 in ms and abs(z - 0.676) < 0.003:
            v.co += n * 0.0018

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.update_edit_mesh(me)
    bpy.ops.object.mode_set(mode='OBJECT')
    for p in me.polygons:
        p.use_smooth = True
    me.update()


def style_eyes_and_catchlights(eye_l, eye_r, mats):
    """Assign FW_EyeWhite, FW_Iris, FW_EyePupil to Blender Studio eyes + add Pixar catchlights!"""
    out_eyes = []
    for side, eye in (('Left', eye_l), ('Right', eye_r)):
        me = eye.data
        poly_fs = get_face_set_map(me)
        me.materials.clear()
        me.materials.append(mats['FW_EyeWhite'])  # 0
        me.materials.append(mats['FW_Iris'])      # 1
        me.materials.append(mats['FW_EyePupil'])  # 2

        for pi, p in enumerate(me.polygons):
            fval = poly_fs[pi] if pi < len(poly_fs) else 358
            p.material_index = 2 if fval == 52 else (1 if fval == 53 else 0)
            p.use_smooth = True

        pts = [v.co for v in me.vertices]
        cx = sum(p.x for p in pts) / len(pts)
        cz = sum(p.z for p in pts) / len(pts)
        min_y = min(p.y for p in pts)

        bm = bmesh.new()
        bm.from_mesh(me)
        for dx, dz, rad in ((+0.0030, +0.0032, 0.0019), (-0.0025, -0.0023, 0.0009)):
            m_dot = Matrix.Translation((cx + dx, min_y + 0.0012, cz + dz)) @ Matrix.Diagonal((rad, 0.0008, rad, 1.0))
            res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=m_dot)
            for v in res['verts']:
                for f in v.link_faces:
                    f.material_index = 0
                    f.smooth = True
        bm.to_mesh(me)
        bm.free()
        me.update()

        eye.name = f'Eye_{side}'
        eye.vertex_groups.clear()
        vg = eye.vertex_groups.new(name='mixamorig:Head')
        vg.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
        out_eyes.append(eye)
    return out_eyes


def _add_sculpted_hair_lock(bm, ctrl_pts, radii, n_seg=14, n_ring=8):
    """Loft a smooth organic stylized hair strand along Catmull-Rom spline control points."""
    def eval_catmull(pts, t):
        n = len(pts) - 1
        u = max(0.0, min(float(n) - 1e-6, t * n))
        i = int(u)
        f = u - i
        p0 = pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[min(n, i + 1)]
        p3 = pts[min(n, i + 2)]
        f2, f3 = f * f, f * f * f
        return 0.5 * (
            (2.0 * p1)
            + (-p0 + p2) * f
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f3
        )

    samples = [eval_catmull(ctrl_pts, i / (n_seg - 1)) for i in range(n_seg)]
    rings = []
    prev_up = Vector((0.0, 0.0, 1.0))
    for i in range(n_seg):
        t = i / (n_seg - 1)
        p = samples[i]
        tang = (samples[min(n_seg - 1, i + 1)] - samples[max(0, i - 1)]).normalized()
        out = p - Vector((0.0, 0.002, 1.580))
        out = out - tang * out.dot(tang)
        if out.length < 1e-4:
            out = prev_up - tang * prev_up.dot(tang)
        out.normalize()
        side = tang.cross(out).normalized()
        prev_up = out

        rx, rz = radii[0], radii[1]
        taper = math.sin(max(0.04, min(0.96, t)) * math.pi) ** 0.55
        if t > 0.70:
            taper *= (1.0 - 0.68 * ((t - 0.70) / 0.30) ** 1.35)
        rw = rx * max(0.10, taper)
        rh = rz * max(0.10, taper)

        ring = []
        for k in range(n_ring):
            th = (k / n_ring) * 2.0 * math.pi
            cs, sn = math.cos(th), math.sin(th)
            ridge = 1.14 if sn > 0.5 else 1.0
            pt = p + side * (cs * rw) + out * (sn * rh * ridge)
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    for i in range(n_seg - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(n_ring):
            k2 = (k + 1) % n_ring
            f = bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
            f.smooth = True

    for end_idx, rev in ((0, True), (n_seg - 1, False)):
        r = rings[end_idx]
        c = sum((v.co for v in r), Vector()) / len(r)
        vc = bm.verts.new(c)
        for k in range(n_ring):
            k2 = (k + 1) % n_ring
            f = bm.faces.new((vc, r[k2], r[k]) if rev else (vc, r[k], r[k2]))
            f.smooth = True


def build_hair_and_brows(body_obj, eye_l, eye_r, mats):
    """
    Build full natural sculpted modern athletic hair (FW_Hair, 100% back/occiput/nape coverage
    with ZERO bald spot, feathered soft front hairline & layered swept Pixar hair flow!)
    and warm uplifted sculpted eyebrows (FW_Brows), bound 100% to mixamorig:Head.
    """
    epts_l = [v.co for v in eye_l.data.vertices]
    eye_cx = sum(p.x for p in epts_l) / len(epts_l)
    eye_cz = sum(p.z for p in epts_l) / len(epts_l)
    eye_fy = min(p.y for p in epts_l)

    head_pts = [v.co for v in body_obj.data.vertices if v.co.z > eye_cz - 0.12 and abs(v.co.x) < 0.11]
    crown_z = max(p.z for p in head_pts)
    back_y = max(p.y for p in head_pts)
    front_y = min(p.y for p in head_pts if p.z > eye_cz + 0.02)
    print(f"  Head metrics: crownZ={crown_z:.4f}, eye=({eye_cx:.4f},{eye_fy:.4f},{eye_cz:.4f}), Y=[{front_y:.4f},{back_y:.4f}]")

    # --- 1. Full Coverage Sculpted Hair Cap + 18 Layered Organic Athletic Hair Locks (FW_Hair) ---
    bm_cap = bmesh.new()
    bm_cap.from_mesh(body_obj.data)
    bm_cap.verts.ensure_lookup_table()
    bm_cap.faces.ensure_lookup_table()

    keep_faces = set()
    for f in bm_cap.faces:
        c = f.calc_center_median()
        ax, y, z = abs(c.x), c.y, c.z
        if z < eye_cz - 0.105 or ax > 0.095:
            continue
        # Exclude ears cleanly (protruding laterally around y in [-0.030, +0.032])
        if ax > 0.068 and -0.032 < y < 0.032 and z < eye_cz + 0.036:
            continue
        # Natural tapered athletic hairline covering forehead, temples/sideburns, sides, and full nape!
        if y < -0.038:
            # Slightly higher soft athletic forehead arch so fringe locks feather over naturally
            hl_z = eye_cz + 0.038 + 0.006 * math.cos(min(1.0, ax / 0.065) * math.pi * 0.5)
        elif y < -0.010:
            # Clean tapered athletic temple & sideburn in front of ear
            hl_z = eye_cz + 0.002 + 0.032 * smoothstep(-0.010, -0.038, y)
        elif y < 0.025:
            # Neatly arches right over top of ear
            hl_z = eye_cz + 0.020 - 0.014 * smoothstep(-0.010, 0.025, y)
        else:
            # Full clean tapered back nape covering entire occiput (ZERO bald spot!)
            hl_z = eye_cz - 0.062 + 0.068 * (1.0 - smoothstep(0.018, 0.058, y))
        if z >= hl_z:
            keep_faces.add(f)

    del_faces = [f for f in bm_cap.faces if f not in keep_faces]
    if del_faces:
        bmesh.ops.delete(bm_cap, geom=del_faces, context='FACES')

    bm_cap.normal_update()
    # Compute smooth distance-to-boundary (feathered hairline!) via 3-ring topological BFS
    b_verts = {v for v in bm_cap.verts if any(e.is_boundary for e in v.link_edges)}
    ring_dist = {v: 0 for v in b_verts}
    frontier = list(b_verts)
    for d in (1, 2, 3):
        nxt = []
        for v in frontier:
            for e in v.link_edges:
                nb = e.other_vert(v)
                if nb not in ring_dist:
                    ring_dist[nb] = d
                    nxt.append(nb)
        frontier = nxt

    if b_verts:
        for _ in range(7):
            bmesh.ops.smooth_vert(bm_cap, verts=list(b_verts), factor=0.52, use_axis_x=True, use_axis_y=True, use_axis_z=True)

    # Smooth feathered volume: hugs scalp tightly at hairline/temples (1.4mm), generous solid
    # hair dome everywhere on top/crown/occiput (+7.5mm .. +11.5mm) so ZERO scalp EVER pokes through!
    bm_cap.normal_update()
    for v in bm_cap.verts:
        d_b = ring_dist.get(v, 4)
        feather = min(1.0, (d_b + 0.25) / 2.6)
        t_top = smoothstep(eye_cz + 0.012, crown_z, v.co.z)
        t_back = smoothstep(0.01, 0.06, v.co.y)
        base_thick = 0.0068 + 0.0052 * t_top + 0.0020 * t_back
        thick = 0.0014 + (base_thick - 0.0014) * feather
        v.co += v.normal * thick

    # Gently tuck open hairline edge right into the skull surface (watertight & seamless!)
    b_edges = [e for e in bm_cap.edges if e.is_boundary]
    if b_edges:
        res_ext = bmesh.ops.extrude_edge_only(bm_cap, edges=b_edges)
        ext_verts = [g for g in res_ext['geom'] if isinstance(g, bmesh.types.BMVert)]
        head_ctr = Vector((0.0, 0.002, eye_cz + 0.015))
        for v in ext_verts:
            v.co = v.co.lerp(head_ctr, 0.06)

    cap_vert_count = len(bm_cap.verts)

    # Add 18 cohesive layered sculpted Pixar athletic hair waves framing front, temples, crown & back!
    cz = crown_z
    ey = eye_fy
    by = back_y
    hair_locks = [
        # Front-forehead feathered swept fringe locks (soft organic framing above brows!)
        ([Vector((-0.052, ey + 0.022, cz - 0.042)), Vector((-0.024, ey + 0.000, cz - 0.035)),
          Vector((+0.012, ey - 0.004, cz - 0.022)), Vector((+0.046, ey + 0.014, cz - 0.012))], (0.016, 0.0085)),
        ([Vector((-0.034, ey + 0.006, cz - 0.044)), Vector((-0.002, ey - 0.006, cz - 0.038)),
          Vector((+0.030, ey - 0.001, cz - 0.026)), Vector((+0.056, ey + 0.022, cz - 0.020))], (0.015, 0.0075)),
        ([Vector((-0.058, ey + 0.030, cz - 0.050)), Vector((-0.038, ey + 0.008, cz - 0.046)),
          Vector((-0.010, ey - 0.004, cz - 0.042))], (0.013, 0.0070)),
        ([Vector((+0.018, ey - 0.002, cz - 0.040)), Vector((+0.044, ey + 0.008, cz - 0.042)),
          Vector((+0.062, ey + 0.032, cz - 0.048))], (0.014, 0.0070)),
        # Energetic swept athletic quiff waves rising dynamically across upper front & top (capped safely <= 1.700m!)
        ([Vector((-0.046, ey + 0.020, cz - 0.028)), Vector((-0.020, ey + 0.000, cz - 0.001)),
          Vector((+0.016, ey + 0.026, cz + 0.010)), Vector((+0.048, +0.016, cz - 0.004))], (0.022, 0.010)),
        ([Vector((-0.020, ey + 0.008, cz - 0.024)), Vector((+0.006, ey - 0.002, cz + 0.004)),
          Vector((+0.038, ey + 0.028, cz + 0.009)), Vector((+0.060, +0.024, cz - 0.012))], (0.023, 0.010)),
        ([Vector((+0.010, ey + 0.010, cz - 0.022)), Vector((+0.034, ey + 0.006, cz + 0.001)),
          Vector((+0.056, ey + 0.038, cz + 0.001)), Vector((+0.066, +0.032, cz - 0.022))], (0.020, 0.010)),
        # Crown layered flow sweeping smoothly back over entire occiput!
        ([Vector((-0.034, ey + 0.036, cz - 0.003)), Vector((-0.012, +0.002, cz + 0.010)),
          Vector((+0.008, +0.048, cz + 0.004)), Vector((+0.012, by + 0.004, cz - 0.042))], (0.024, 0.009)),
        ([Vector((+0.006, ey + 0.034, cz - 0.001)), Vector((+0.026, +0.006, cz + 0.009)),
          Vector((+0.036, +0.052, cz + 0.001)), Vector((+0.032, by + 0.003, cz - 0.048))], (0.023, 0.009)),
        ([Vector((-0.052, ey + 0.042, cz - 0.014)), Vector((-0.042, +0.006, cz + 0.005)),
          Vector((-0.028, +0.052, cz + 0.001)), Vector((-0.024, by + 0.003, cz - 0.048))], (0.022, 0.009)),
        # Sleek temple & side sweeps tucking neatly above ears
        ([Vector((-0.060, ey + 0.044, cz - 0.040)), Vector((-0.068, +0.006, cz - 0.026)),
          Vector((-0.056, +0.048, cz - 0.032)), Vector((-0.034, by + 0.002, cz - 0.068))], (0.016, 0.008)),
        ([Vector((+0.060, ey + 0.044, cz - 0.040)), Vector((+0.068, +0.006, cz - 0.026)),
          Vector((+0.056, +0.048, cz - 0.032)), Vector((+0.034, by + 0.002, cz - 0.068))], (0.016, 0.008)),
        ([Vector((-0.056, ey + 0.032, cz - 0.054)), Vector((-0.066, -0.002, cz - 0.044)),
          Vector((-0.062, +0.034, cz - 0.052))], (0.013, 0.0065)),
        ([Vector((+0.056, ey + 0.032, cz - 0.054)), Vector((+0.066, -0.002, cz - 0.044)),
          Vector((+0.062, +0.034, cz - 0.052))], (0.013, 0.0065)),
        # Full rear crown & nape textured layers
        ([Vector((-0.018, +0.032, cz - 0.006)), Vector((-0.010, by + 0.004, cz - 0.040)),
          Vector((-0.004, by + 0.000, cz - 0.092))], (0.022, 0.008)),
        ([Vector((+0.018, +0.032, cz - 0.006)), Vector((+0.012, by + 0.004, cz - 0.040)),
          Vector((+0.006, by + 0.000, cz - 0.092))], (0.022, 0.008)),
        ([Vector((-0.044, +0.028, cz - 0.022)), Vector((-0.038, by + 0.002, cz - 0.052)),
          Vector((-0.024, by - 0.004, cz - 0.098))], (0.019, 0.0075)),
        ([Vector((+0.044, +0.028, cz - 0.022)), Vector((+0.038, by + 0.002, cz - 0.052)),
          Vector((+0.024, by - 0.004, cz - 0.098))], (0.019, 0.0075)),
    ]
    for ctrl, rads in hair_locks:
        _add_sculpted_hair_lock(bm_cap, ctrl, rads, n_seg=14, n_ring=8)

    # Cap ONLY protruding quiff lock tips softly to Z <= 1.700m — NEVER squash the underlying hair dome below crown_z!
    bm_cap.verts.ensure_lookup_table()
    lock_verts = list(bm_cap.verts)[cap_vert_count:]
    max_lock_z = max((v.co.z for v in lock_verts), default=crown_z)
    if max_lock_z > 1.700:
        z_base = crown_z - 0.020
        s_lock = (1.700 - z_base) / max(max_lock_z - z_base, 1e-4)
        for v in lock_verts:
            if v.co.z > z_base:
                v.co.z = z_base + (v.co.z - z_base) * s_lock
    # Verify cap dome strictly clears crown_z!
    cap_max_z = max(v.co.z for v in list(bm_cap.verts)[:cap_vert_count])
    print(f"  Hair dome crown clearance: cap_maxZ={cap_max_z:.4f} vs skull_crownZ={crown_z:.4f} (margin=+{(cap_max_z - crown_z)*1000:.1f}mm)")

    bmesh.ops.remove_doubles(bm_cap, verts=bm_cap.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
    hair_me = bpy.data.meshes.new('HairMesh')
    bm_cap.to_mesh(hair_me)
    bm_cap.free()
    hair_me.validate(verbose=False)
    for p in hair_me.polygons:
        p.use_smooth = True
    hair_me.materials.append(mats['FW_Hair'])
    hair_me.update()

    hair_obj = bpy.data.objects.new('Hair', hair_me)
    bpy.context.scene.collection.objects.link(hair_obj)
    vg_h = hair_obj.vertex_groups.new(name='mixamorig:Head')
    vg_h.add(list(range(len(hair_me.vertices))), 1.0, 'REPLACE')

    # --- 2. Warm Uplifted Friendly Sculpted Eyebrows (FW_Brows) ---
    bm_body = bmesh.new()
    bm_body.from_mesh(body_obj.data)
    bvh = BVHTree.FromBMesh(bm_body)
    bm_body.free()

    bm_br = bmesh.new()
    for side_sign in (1.0, -1.0):
        brow_pts = []
        # Raised cleanly onto brow ridge (+3mm above eyelid fold) with upbeat outer-arch lift!
        curve_specs = [
            (0.013, 0.0268),
            (0.026, 0.0302),
            (0.042, 0.0318),  # bright, friendly, upbeat arch!
            (0.056, 0.0288),
            (0.065, 0.0246),
        ]
        for bx, dz_eye in curve_specs:
            probe = Vector((side_sign * bx, eye_fy - 0.030, eye_cz + dz_eye))
            loc, norm, _, _ = bvh.ray_cast(probe, Vector((0.0, 1.0, 0.0)), 0.08)
            if loc is not None:
                brow_pts.append(loc + norm.normalized() * 0.0020)
            else:
                brow_pts.append(Vector((side_sign * bx, eye_fy - 0.010, eye_cz + dz_eye)))

        n_bseg = 12
        n_bring = 8
        rings = []
        for i in range(n_bseg):
            t = i / (n_bseg - 1)
            u = t * (len(brow_pts) - 1)
            idx = min(len(brow_pts) - 2, int(u))
            f = u - idx
            p = brow_pts[idx].lerp(brow_pts[idx + 1], f)
            tang = (brow_pts[min(len(brow_pts) - 1, idx + 1)] - brow_pts[max(0, idx)]).normalized()
            fwd = Vector((0.0, -1.0, 0.0))
            up = tang.cross(fwd).normalized()
            if up.z < 0:
                up = -up
            fwd = up.cross(tang).normalized()
            if fwd.y > 0:
                fwd = -fwd

            # Refined stylized brow thickness
            h_rad = 0.0036 * (0.58 + 0.42 * math.sin(max(0.08, min(0.95, t)) * math.pi)) * (1.0 - 0.45 * t)
            d_rad = 0.0024 * (0.65 + 0.35 * math.sin(max(0.08, min(0.95, t)) * math.pi))
            ring = []
            for k in range(n_bring):
                th = (k / n_bring) * 2.0 * math.pi
                pt = p + up * (math.sin(th) * h_rad) + fwd * (math.cos(th) * d_rad)
                ring.append(bm_br.verts.new(pt))
            rings.append(ring)

        for i in range(n_bseg - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(n_bring):
                k2 = (k + 1) % n_bring
                verts_f = (r0[k], r0[k2], r1[k2], r1[k]) if side_sign > 0 else (r0[k], r1[k], r1[k2], r0[k2])
                f = bm_br.faces.new(verts_f)
                f.smooth = True
        for end_idx, rev in ((0, side_sign > 0), (n_bseg - 1, side_sign < 0)):
            r = rings[end_idx]
            c = sum((v.co for v in r), Vector()) / len(r)
            vc = bm_br.verts.new(c)
            for k in range(n_bring):
                k2 = (k + 1) % n_bring
                f = bm_br.faces.new((vc, r[k2], r[k]) if rev else (vc, r[k], r[k2]))
                f.smooth = True

    bmesh.ops.recalc_face_normals(bm_br, faces=bm_br.faces)
    brow_me = bpy.data.meshes.new('BrowsMesh')
    bm_br.to_mesh(brow_me)
    bm_br.free()
    brow_me.validate(verbose=False)
    for p in brow_me.polygons:
        p.use_smooth = True
    brow_me.materials.append(mats['FW_Brows'])
    brow_me.update()

    brow_obj = bpy.data.objects.new('Brows', brow_me)
    bpy.context.scene.collection.objects.link(brow_obj)
    vg_b = brow_obj.vertex_groups.new(name='mixamorig:Head')
    vg_b.add(list(range(len(brow_me.vertices))), 1.0, 'REPLACE')
    return hair_obj, brow_obj


def bind_and_limit_weights(objs, arm):
    """Parent meshes cleanly to HumanRig, attach Armature modifier, limit to 4 weights & normalize."""
    for obj in objs:
        obj.parent = arm
        obj.matrix_parent_inverse = Matrix.Identity(4)
        mod = obj.modifiers.new(name='Armature', type='ARMATURE')
        mod.object = arm
        mod.use_deform_preserve_volume = True

        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)


def render_studio_preview(out_png):
    """Render warm daylight studio preview (used on Colab T4 GPU; skipped locally when FW_SKIP_RENDER=1)."""
    os.makedirs(os.path.dirname(out_png), exist_ok=True)
    cam_data = bpy.data.cameras.new('InspectCam')
    cam_data.lens = 58
    cam_obj = bpy.data.objects.new('InspectCam', cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    cam_obj.location = (0.95, -2.55, 1.05)
    cam_obj.rotation_euler = (Vector((0, 0, 0.90)) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.camera = cam_obj

    key_d = bpy.data.lights.new('KeySun', type='AREA')
    key_d.energy = 260
    key_d.size = 2.4
    key_d.color = (1.0, 0.96, 0.90)
    key_o = bpy.data.objects.new('KeySun', key_d)
    bpy.context.scene.collection.objects.link(key_o)
    key_o.location = (2.1, -2.4, 2.8)
    key_o.rotation_euler = (Vector((0, 0, 1.0)) - key_o.location).to_track_quat('-Z', 'Y').to_euler()

    fill_d = bpy.data.lights.new('FillSoft', type='AREA')
    fill_d.energy = 120
    fill_d.size = 3.0
    fill_d.color = (0.90, 0.95, 1.0)
    fill_o = bpy.data.objects.new('FillSoft', fill_d)
    bpy.context.scene.collection.objects.link(fill_o)
    fill_o.location = (-2.4, -1.8, 1.8)
    fill_o.rotation_euler = (Vector((0, 0, 1.0)) - fill_o.location).to_track_quat('-Z', 'Y').to_euler()

    rim_d = bpy.data.lights.new('RimWarm', type='AREA')
    rim_d.energy = 180
    rim_d.size = 2.2
    rim_d.color = (1.0, 0.97, 0.92)
    rim_o = bpy.data.objects.new('RimWarm', rim_d)
    bpy.context.scene.collection.objects.link(rim_o)
    rim_o.location = (-1.6, 2.2, 2.2)
    rim_o.rotation_euler = (Vector((0, 0, 1.0)) - rim_o.location).to_track_quat('-Z', 'Y').to_euler()

    scene = bpy.context.scene
    world = bpy.data.worlds.new('WarmDaylightStudio')
    world.use_nodes = True
    bg = next((n for n in world.node_tree.nodes if n.type == 'BACKGROUND'), None)
    if bg:
        bg.inputs['Color'].default_value = hex_rgba('#f6f3ec')
        bg.inputs['Strength'].default_value = 0.85
    scene.world = world
    scene.view_settings.view_transform = 'AgX'
    scene.render.resolution_x = 768
    scene.render.resolution_y = 768
    scene.render.filepath = out_png
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {out_png}")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    arm = load_normalized_human_rig()
    mats = create_character_materials()
    body_obj, eye_l, eye_r = load_stylized_male()
    body_obj.name = 'StylizedAthlete'

    # 1. Warm upbeat expression sculpt + athletic stylized proportions
    sculpt_positive_expression_and_proportions(body_obj, eye_l, eye_r)

    # 2. Exact face-set A-pose armature & Mixamo 67-bone skinning -> conform cleanly to HumanRig T-pose
    temp_arm = build_stylized_temp_armature_and_weights(body_obj, arm)
    mod_temp = body_obj.modifiers.new(name='TempConform', type='ARMATURE')
    mod_temp.object = temp_arm
    mod_temp.use_deform_preserve_volume = True

    conform_temp_arm_to_target(temp_arm, arm)

    bpy.ops.object.select_all(action='DESELECT')
    body_obj.select_set(True)
    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.modifier_apply(modifier=mod_temp.name)
    bpy.data.objects.remove(temp_arm, do_unlink=True)

    # 3. Post-conform centerline alignment to HumanRig bones (zero prop/floor penetrations!)
    post_conform_align(body_obj, eye_l, eye_r, arm)

    # 4. Replace bare feet with sleek flat-soled cross-training sneakers (keeping ankle for snug socks!)
    shoe_l, shoe_r = remove_bare_feet_and_build_sneakers(body_obj, arm, mats)

    # 5. Tailor razor-smooth athletic tank (FW_Top), Fieldwork pine shorts (FW_Shorts + FW_Accent), & snug socks
    tailor_athletic_outfit(body_obj, mats)

    # 6. Style lively eyes with Pixar catchlights + build full sculpted athletic hair & warm uplifted brows
    eye_objs = style_eyes_and_catchlights(eye_l, eye_r, mats)
    hair_obj, brow_obj = build_hair_and_brows(body_obj, eye_l, eye_r, mats)

    all_meshes = [body_obj, hair_obj, brow_obj, shoe_l, shoe_r, *eye_objs]
    bind_and_limit_weights(all_meshes, arm)

    all_pts = [v.co for o in all_meshes for v in o.data.vertices]
    xs, ys, zs = [p.x for p in all_pts], [p.y for p in all_pts], [p.z for p in all_pts]
    tot_v = sum(len(o.data.vertices) for o in all_meshes)
    tot_f = sum(len(o.data.polygons) for o in all_meshes)
    print(f"Final character v3: verts={tot_v} polys={tot_f} X=[{min(xs):.3f},{max(xs):.3f}] Y=[{min(ys):.3f},{max(ys):.3f}] Z=[{min(zs):.4f},{max(zs):.4f}]")

    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for o in all_meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        use_selection=True,
        export_animations=False,
        export_skins=True,
        export_materials='EXPORT',
    )
    sz = os.path.getsize(OUT_GLB)
    print(f"Exported {OUT_GLB} ({sz} bytes / {sz / 1e6:.2f} MB)")

    if os.environ.get('FW_SKIP_RENDER') != '1' and '--no-render' not in sys.argv:
        render_studio_preview(OUT_PNG)


if __name__ == '__main__':
    main()
