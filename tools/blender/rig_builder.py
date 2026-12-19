"""
Headless Blender 5.3.0 Rig, Hand Rig, Prop Builder & 2-Bone Analytic IK Solver
for Fieldwork Training Studio.

World conventions:
- Blender world (meters): +X right, +Z up (floor Z=0), -Y front toward viewer.
- Viewer3D world (80 u/m): +X right, +Y up (floor Y=0), +Z front toward viewer.
- Bridge: (vx, vy, vz) = (bx * 80, bz * 80, -by * 80).
"""

import math
import bpy
from mathutils import Vector, Matrix, Quaternion

SCALE = 80.0

# Body rest geometry (meters)
PELVIS_Z = 0.90          # 72.0 u
SPINE_LEN = 0.54         # 43.2 u (chest at 1.44 m = 115.2 u)
NECK_HEAD_LEN = 0.20     # 16.0 u (head at 1.64 m = 131.2 u)
HIP_X = 0.1125           # 9.0 u
SHOULDER_X = 0.1875      # 15.0 u
UPPER_ARM_LEN = 0.32     # 25.6 u
FOREARM_LEN = 0.28       # 22.4 u
THIGH_LEN = 0.43         # 34.4 u
SHIN_LEN = 0.41          # 32.8 u (ankle at 0.06 m = 4.8 u)
FOOT_LEN = 0.18          # 14.4 u
FOOT_DROP_Z = -0.01      # toe at 0.05 m = 4.0 u when flat

JOINT_NAMES = [
    'shoulderL', 'elbowL', 'wristL',
    'shoulderR', 'elbowR', 'wristR',
    'hipL', 'kneeL', 'ankleL', 'toeL',
    'hipR', 'kneeR', 'ankleR', 'toeR',
    'pelvis', 'chest', 'head',
]

# Hand closeup rest geometry (meters, 80 u/m -> matches viewer3d hand closeup scale)
# Relative to wrist: palm tip is (0, 0, +0.175) -> 14 u up; fingers extend in Z with slight X spread.
HAND_FOREARM_OFFSET = Vector((-0.125, 0.075, -0.7125))  # (-10, -6, -57) u
HAND_WRIST_L = Vector((-0.325, 0.0, 0.75))             # (-26, 0, 60) u
HAND_WRIST_R = Vector((0.325, 0.0, 0.75))              # (+26, 0, 60) u
HAND_PALM_LEN = 0.175                                  # 14 u

# Finger local points relative to wrist (in viewer units -> divided by SCALE)
# Matches demos.mjs/viewer3d.mjs rest proportions: [mcp, pip, tip]
FINGER_SPECS_U = [
    ('thumb',  [(-10.0, -4.0, 13.0), (-18.0, -4.0, 21.0), (-20.0, -4.0, 31.0)]),
    ('index',  [(-6.0,  -1.0, 21.0), (-10.0, -1.0, 33.0), (-10.0, -1.0, 47.0)]),
    ('middle', [(-1.0,  -1.0, 22.0), (-2.0,  -1.0, 36.0), (-2.0,  -1.0, 52.0)]),
    ('ring',   [(4.0,   -1.0, 21.0), (6.0,   -1.0, 34.0), (6.0,   -1.0, 48.0)]),
    ('pinky',  [(9.0,   -1.0, 19.0), (13.0,  -1.0, 30.0), (14.0,  -1.0, 41.0)]),
]


def v2b(vx, vy, vz):
    """Convert viewer3d units (x, y_up, z_front) to Blender meters (x, -z, y_up)."""
    return Vector((vx / SCALE, -vz / SCALE, vy / SCALE))


def b2v(vec):
    """Convert Blender meters Vector to quantized viewer3d [x, y_up, z_front]."""
    return [round(vec.x * SCALE, 1), round(vec.z * SCALE, 1), round(-vec.y * SCALE, 1)]


def b2v_dir(vec):
    """Convert Blender unit direction Vector to quantized viewer3d [dx, dy_up, dz_front]."""
    v = vec.normalized()
    return [round(v.x, 3), round(v.z, 3), round(-v.y, 3)]


def reset_scene():
    """Clear scene safely: factory reset only in headless mode; dedicated scene in live Blender MCP."""
    if bpy.app.background:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        return
    if bpy.context.active_object is not None and bpy.context.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    scene_name = 'FieldworkStudio'
    sc = bpy.data.scenes.get(scene_name) or bpy.data.scenes.new(scene_name)
    if bpy.context.window:
        bpy.context.window.scene = sc
    for col in list(sc.collection.children):
        for obj in list(col.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(col)
    for obj in list(sc.collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for act in list(bpy.data.actions):
        if act.name.startswith(('Act_', 'ActProp_', 'Live_')) and act.users == 0:
            bpy.data.actions.remove(act)


def _get_or_create_material(name, rgba, roughness=0.55):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Roughness'].default_value = roughness
    return mat


def ensure_materials():
    return {
        'ink': _get_or_create_material('FW_Ink', (0.13, 0.26, 0.21, 1.0), 0.50),
        'pine': _get_or_create_material('FW_Pine', (0.23, 0.40, 0.32, 1.0), 0.55),
        'sage': _get_or_create_material('FW_Sage', (0.38, 0.53, 0.45, 1.0), 0.55),
        'orange': _get_or_create_material('FW_Orange', (0.75, 0.32, 0.15, 1.0), 0.40),
        'wood': _get_or_create_material('FW_Wood', (0.77, 0.60, 0.43, 1.0), 0.65),
        'rail': _get_or_create_material('FW_Rail', (0.49, 0.42, 0.34, 1.0), 0.45),
        'mat': _get_or_create_material('FW_Mat', (0.82, 0.70, 0.56, 1.0), 0.85),
        'floor': _get_or_create_material('FW_Floor', (0.93, 0.87, 0.78, 1.0), 0.90),
        'wall': _get_or_create_material('FW_Wall', (0.91, 0.84, 0.73, 1.0), 0.80),
    }


def _make_capsule_mesh(name, radius, length, mat):
    """Create a stretched UV sphere / capsule along local +Y centered at origin."""
    mesh = bpy.data.meshes.new(name)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0)
    obj = bpy.context.active_object
    obj.name = name
    obj.data = obj.data
    # Scale vertices directly into mesh so scale stays (1,1,1)
    half_y = max(radius * 0.5, length * 0.5 + radius * 0.55)
    for v in obj.data.vertices:
        v.co.x *= radius
        v.co.y *= half_y
        v.co.z *= radius
    obj.data.materials.append(mat)
    bpy.data.meshes.remove(mesh)
    return obj


def _make_sphere_mesh(name, rx, ry, rz, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0)
    obj = bpy.context.active_object
    obj.name = name
    for v in obj.data.vertices:
        v.co.x *= rx
        v.co.y *= ry
        v.co.z *= rz
    obj.data.materials.append(mat)
    return obj


def _make_box_mesh(name, hx, hy, hz, mat):
    bpy.ops.mesh.primitive_cube_add(size=2.0)
    obj = bpy.context.active_object
    obj.name = name
    for v in obj.data.vertices:
        v.co.x *= hx
        v.co.y *= hy
        v.co.z *= hz
    obj.data.materials.append(mat)
    return obj


def _attach_to_bone(mesh_obj, arm_obj, bone_name, local_offset):
    mesh_obj.parent = arm_obj
    mesh_obj.parent_type = 'BONE'
    mesh_obj.parent_bone = bone_name
    mesh_obj.location = local_offset


def build_fieldwork_rig(with_meshes=True):
    """Build FieldworkRig armature with fixed rest bone lengths and optional visual meshes."""
    mats = ensure_materials()
    arm_data = bpy.data.armatures.new('FieldworkRigData')
    arm_obj = bpy.data.objects.new('FieldworkRig', arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones

    def add_bone(name, head, tail, parent=None, connect=False):
        b = eb.new(name)
        b.head = head
        b.tail = tail
        if parent is not None:
            b.parent = parent
            b.use_connect = connect
        return b

    pelvis = add_bone('pelvis', (0.0, 0.0, PELVIS_Z), (0.0, 0.20, PELVIS_Z))
    spine = add_bone('spine', (0.0, 0.0, PELVIS_Z), (0.0, 0.0, PELVIS_Z + SPINE_LEN), pelvis, False)
    neck_head = add_bone('neck_head', spine.tail, (0.0, 0.0, PELVIS_Z + SPINE_LEN + NECK_HEAD_LEN), spine, True)

    # Left (near / primary slot) & Right (far / secondary slot)
    clav_L = add_bone('clavicle_L', spine.tail, (-SHOULDER_X, 0.0, PELVIS_Z + SPINE_LEN), spine, True)
    uarm_L = add_bone('upper_arm_L', clav_L.tail, (-SHOULDER_X, 0.0, PELVIS_Z + SPINE_LEN - UPPER_ARM_LEN), clav_L, True)
    farm_L = add_bone('forearm_L', uarm_L.tail, (-SHOULDER_X, 0.0, PELVIS_Z + SPINE_LEN - UPPER_ARM_LEN - FOREARM_LEN), uarm_L, True)

    clav_R = add_bone('clavicle_R', spine.tail, (SHOULDER_X, 0.0, PELVIS_Z + SPINE_LEN), spine, True)
    uarm_R = add_bone('upper_arm_R', clav_R.tail, (SHOULDER_X, 0.0, PELVIS_Z + SPINE_LEN - UPPER_ARM_LEN), clav_R, True)
    farm_R = add_bone('forearm_R', uarm_R.tail, (SHOULDER_X, 0.0, PELVIS_Z + SPINE_LEN - UPPER_ARM_LEN - FOREARM_LEN), uarm_R, True)

    hip_L = add_bone('hip_L', (0.0, 0.0, PELVIS_Z), (-HIP_X, 0.0, PELVIS_Z), pelvis, False)
    thigh_L = add_bone('thigh_L', hip_L.tail, (-HIP_X, 0.0, PELVIS_Z - THIGH_LEN), hip_L, True)
    shin_L = add_bone('shin_L', thigh_L.tail, (-HIP_X, 0.0, PELVIS_Z - THIGH_LEN - SHIN_LEN), thigh_L, True)
    foot_L = add_bone('foot_L', shin_L.tail, (-HIP_X, -FOOT_LEN, PELVIS_Z - THIGH_LEN - SHIN_LEN + FOOT_DROP_Z), shin_L, True)

    hip_R = add_bone('hip_R', (0.0, 0.0, PELVIS_Z), (HIP_X, 0.0, PELVIS_Z), pelvis, False)
    thigh_R = add_bone('thigh_R', hip_R.tail, (HIP_X, 0.0, PELVIS_Z - THIGH_LEN), hip_R, True)
    shin_R = add_bone('shin_R', thigh_R.tail, (HIP_X, 0.0, PELVIS_Z - THIGH_LEN - SHIN_LEN), thigh_R, True)
    foot_R = add_bone('foot_R', shin_R.tail, (HIP_X, -FOOT_LEN, PELVIS_Z - THIGH_LEN - SHIN_LEN + FOOT_DROP_Z), shin_R, True)

    bpy.ops.object.mode_set(mode='OBJECT')

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'QUATERNION'

    if with_meshes:
        # Torso & pelvis & head
        torso_m = _make_sphere_mesh('FW_Torso', 0.21, SPINE_LEN * 0.56, 0.12, mats['pine'])
        _attach_to_bone(torso_m, arm_obj, 'spine', Vector((0.0, -SPINE_LEN * 0.47, 0.0)))

        pelvis_m = _make_sphere_mesh('FW_Pelvis', 0.15, 0.11, 0.125, mats['pine'])
        _attach_to_bone(pelvis_m, arm_obj, 'pelvis', Vector((0.0, -0.20, 0.0)))

        neck_m = _make_capsule_mesh('FW_Neck', 0.065, NECK_HEAD_LEN, mats['pine'])
        _attach_to_bone(neck_m, arm_obj, 'neck_head', Vector((0.0, -NECK_HEAD_LEN * 0.5, 0.0)))

        head_m = _make_sphere_mesh('FW_Head', 0.108, 0.138, 0.114, mats['ink'])
        _attach_to_bone(head_m, arm_obj, 'neck_head', Vector((0.0, 0.0, 0.0)))

        # Nose / facing cue so renders clearly show chest/head front orientation
        nose_m = _make_sphere_mesh('FW_Nose', 0.035, 0.038, 0.04, mats['orange'])
        _attach_to_bone(nose_m, arm_obj, 'neck_head', Vector((0.0, -0.02, 0.11)))

        # Arms & Legs (include clavicles + shoulder socket spheres to bridge torso to upper arms)
        limb_defs = [
            ('clavicle_L', SHOULDER_X, 0.058, 'pine', True, 0.064),
            ('clavicle_R', SHOULDER_X, 0.058, 'pine', True, 0.064),
            ('upper_arm_L', UPPER_ARM_LEN, 0.068, 'ink', True, 0.056),
            ('forearm_L', FOREARM_LEN, 0.058, 'ink', True, 0.054),
            ('upper_arm_R', UPPER_ARM_LEN, 0.068, 'sage', True, 0.056),
            ('forearm_R', FOREARM_LEN, 0.058, 'sage', True, 0.054),
            ('thigh_L', THIGH_LEN, 0.092, 'ink', True, 0.068),
            ('shin_L', SHIN_LEN, 0.070, 'ink', False, 0.0),
            ('foot_L', FOOT_LEN, 0.056, 'ink', False, 0.0),
            ('thigh_R', THIGH_LEN, 0.092, 'sage', True, 0.068),
            ('shin_R', SHIN_LEN, 0.070, 'sage', False, 0.0),
            ('foot_R', FOOT_LEN, 0.056, 'sage', False, 0.0),
        ]
        for bname, blen, rad, mkey, has_ball, ball_r in limb_defs:
            seg = _make_capsule_mesh(f'FW_{bname}', rad, blen, mats[mkey])
            _attach_to_bone(seg, arm_obj, bname, Vector((0.0, -blen * 0.5, 0.0)))
            if has_ball:
                ball_mkey = 'ink' if bname == 'clavicle_L' else 'sage' if bname == 'clavicle_R' else mkey
                joint_s = _make_sphere_mesh(f'FW_{bname}_end', ball_r, ball_r, ball_r, mats[ball_mkey])
                _attach_to_bone(joint_s, arm_obj, bname, Vector((0.0, 0.0, 0.0)))

    return arm_obj


def build_hands_rig(with_meshes=True):
    """Build FieldworkHandsRig with dual symmetric articulated fingers for forearm-release."""
    mats = ensure_materials()
    arm_data = bpy.data.armatures.new('FieldworkHandsRigData')
    arm_obj = bpy.data.objects.new('FieldworkHandsRig', arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones

    def add_bone(name, head, tail, parent=None, connect=False):
        b = eb.new(name)
        b.head = head
        b.tail = tail
        if parent is not None:
            b.parent = parent
            b.use_connect = connect
        return b

    for side, direction, wrist_base in [('L', 1.0, HAND_WRIST_L), ('R', -1.0, HAND_WRIST_R)]:
        elbow = wrist_base + Vector((HAND_FOREARM_OFFSET.x * direction, HAND_FOREARM_OFFSET.y, HAND_FOREARM_OFFSET.z))
        farm = add_bone(f'forearm_{side}', elbow, wrist_base)
        palm = add_bone(f'palm_{side}', wrist_base, wrist_base + Vector((0.0, 0.0, HAND_PALM_LEN)), farm, True)
        for fname, pts_u in FINGER_SPECS_U:
            mcp = wrist_base + Vector((pts_u[0][0] * direction / SCALE, pts_u[0][1] / SCALE, pts_u[0][2] / SCALE))
            pip = wrist_base + Vector((pts_u[1][0] * direction / SCALE, pts_u[1][1] / SCALE, pts_u[1][2] / SCALE))
            tip = wrist_base + Vector((pts_u[2][0] * direction / SCALE, pts_u[2][1] / SCALE, pts_u[2][2] / SCALE))
            prox = add_bone(f'{fname}_prox_{side}', mcp, pip, palm, False)
            add_bone(f'{fname}_dist_{side}', pip, tip, prox, True)

    bpy.ops.object.mode_set(mode='OBJECT')

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'QUATERNION'

    if with_meshes:
        for side in ['L', 'R']:
            farm_len = arm_data.bones[f'forearm_{side}'].length
            m_farm = _make_capsule_mesh(f'FWH_forearm_{side}', 0.105, farm_len, mats['pine'])
            _attach_to_bone(m_farm, arm_obj, f'forearm_{side}', Vector((0.0, -farm_len * 0.5, 0.0)))

            m_palm = _make_sphere_mesh(f'FWH_palm_{side}', 0.135, 0.18, 0.065, mats['ink'])
            _attach_to_bone(m_palm, arm_obj, f'palm_{side}', Vector((0.0, -0.055, 0.0)))

            m_wrist = _make_sphere_mesh(f'FWH_wrist_{side}', 0.042, 0.042, 0.042, mats['orange'])
            _attach_to_bone(m_wrist, arm_obj, f'forearm_{side}', Vector((0.0, 0.0, 0.0)))

            for fname, _ in FINGER_SPECS_U:
                for seg in ['prox', 'dist']:
                    bname = f'{fname}_{seg}_{side}'
                    blen = arm_data.bones[bname].length
                    m_f = _make_capsule_mesh(f'FWH_{bname}', 0.032, blen, mats['ink'])
                    _attach_to_bone(m_f, arm_obj, bname, Vector((0.0, -blen * 0.5, 0.0)))

    return arm_obj


def build_props():
    """Build all 8 procedural props in Blender meters matching viewer3d.mjs coordinates."""
    mats = ensure_materials()
    props = {}

    def group(name):
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
        return col

    def link_only(obj, col):
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        col.objects.link(obj)
        return obj

    # 1 & 2: bm1000 & bm2000 (at viewer [0, 144, 9] -> Blender [0, -0.1125, 1.80])
    for key, board_mat in [('bm1000', mats['wood']), ('bm2000', mats['wood'])]:
        col = group(f'Prop_{key}')
        slab = link_only(_make_box_mesh(f'{key}_slab', 49 / SCALE, 5.2 / SCALE, 11 / SCALE, board_mat), col)
        slab.location = v2b(0, 144, 9)
        rail_ledge = link_only(_make_box_mesh(f'{key}_rail', 40 / SCALE, 4.5 / SCALE, 2 / SCALE, mats['rail']), col)
        rail_ledge.location = v2b(0, 137, 9)
        # Hold pocket accent strips for visual clarity in Cycles renders
        for side_x in [-28, 28]:
            sloper = link_only(_make_box_mesh(f'{key}_sloper_{side_x}', 11 / SCALE, 5.6 / SCALE, 2 / SCALE, mats['rail']), col)
            sloper.location = v2b(side_x, 154, 10)
        if key == 'bm2000':
            micro = link_only(_make_box_mesh('bm2000_micro', 10 / SCALE, 1.0 / SCALE, 1.4 / SCALE, mats['orange']), col)
            micro.location = v2b(0, 135, 14.5)
        props[key] = col

    # 3: pull_bar (uprights at x=±57 u, z=9 u, crossbar at y=145 u; plus dip bar variant)
    col_bar = group('Prop_pull_bar')
    for sx in [-57, 57]:
        up_l = link_only(_make_box_mesh(f'pull_upright_{sx}', 2.7 / SCALE, 2.7 / SCALE, 72.5 / SCALE, mats['rail']), col_bar)
        up_l.location = v2b(sx, 72.5, 9)
        ft_l = link_only(_make_box_mesh(f'pull_foot_{sx}', 4.0 / SCALE, 17.0 / SCALE, 2.0 / SCALE, mats['rail']), col_bar)
        ft_l.location = v2b(sx, 2.0, 9)
    crossbar = link_only(_make_box_mesh('pull_crossbar', 57 / SCALE, 2.8 / SCALE, 2.8 / SCALE, mats['ink']), col_bar)
    crossbar.location = v2b(0, 145, 9)
    props['pull_bar'] = col_bar

    # Dip bar variant (parallel bars at x=±22, y=100, running along Z)
    col_dip = group('Prop_dip_bar')
    for sx in [-22, 22]:
        dip_rail = link_only(_make_box_mesh(f'dip_rail_{sx}', 2.5 / SCALE, 28.0 / SCALE, 2.5 / SCALE, mats['ink']), col_dip)
        dip_rail.location = v2b(sx, 100.0, 0)
        up_d = link_only(_make_box_mesh(f'dip_upright_{sx}', 2.5 / SCALE, 2.5 / SCALE, 50.0 / SCALE, mats['rail']), col_dip)
        up_d.location = v2b(sx, 50.0, -26)
        ft_d = link_only(_make_box_mesh(f'dip_foot_{sx}', 3.5 / SCALE, 28.0 / SCALE, 2.0 / SCALE, mats['rail']), col_dip)
        ft_d.location = v2b(sx, 2.0, 0)
    dip_tie = link_only(_make_box_mesh('dip_rear_tie', 22.0 / SCALE, 2.5 / SCALE, 2.0 / SCALE, mats['rail']), col_dip)
    dip_tie.location = v2b(0, 2.0, -26)
    props['dip_bar'] = col_dip

    # 4: pinch_block (parent object so we can move & rotate it cleanly per frame)
    col_pinch = group('Prop_pinch_block')
    pinch_root = bpy.data.objects.new('pinch_block', None)
    col_pinch.objects.link(pinch_root)
    pinch_root.rotation_mode = 'XYZ'
    p_body = link_only(_make_box_mesh('pinch_block_body', 6 / SCALE, 3.4 / SCALE, 8.5 / SCALE, mats['orange']), col_pinch)
    p_body.parent = pinch_root
    p_body.location = Vector((0.0, 0.0, -8.5 / SCALE))
    p_stripe = link_only(_make_box_mesh('pinch_block_stripe', 3 / SCALE, 0.3 / SCALE, 0.65 / SCALE, mats['wood']), col_pinch)
    p_stripe.parent = pinch_root
    p_stripe.location = Vector((0.0, -3.45 / SCALE, -12.0 / SCALE))
    props['pinch_block'] = col_pinch
    props['pinch_root'] = pinch_root

    # 5: wall (right wall for wall-handstand / wall-hspu, back wall for wall-handstand-shift)
    col_wall_side = group('Prop_wall_side')
    w_side = link_only(_make_box_mesh('wall_side', 3 / SCALE, 43 / SCALE, 79 / SCALE, mats['wall']), col_wall_side)
    w_side.location = v2b(52, 79, 0)
    props['wall'] = col_wall_side

    col_wall_back = group('Prop_wall_back')
    w_back = link_only(_make_box_mesh('wall_back', 70 / SCALE, 3 / SCALE, 81 / SCALE, mats['wall']), col_wall_back)
    w_back.location = v2b(0, 81, -29)
    props['wall_back'] = col_wall_back

    # 6: mat
    col_mat = group('Prop_mat')
    m_obj = link_only(_make_box_mesh('exercise_mat', 1.0, 1.0, 0.75 / SCALE, mats['mat']), col_mat)
    m_obj.location = v2b(0, -0.8, 0)
    m_obj.scale = (106 / SCALE, 38 / SCALE, 1.0)
    props['mat'] = col_mat
    props['mat_obj'] = m_obj

    # 7: band (static placeholder rod for render; updated per frame in render/export)
    col_band = group('Prop_band')
    b_obj = link_only(_make_box_mesh('resistance_band', 24 / SCALE, 1.5 / SCALE, 1.5 / SCALE, mats['orange']), col_band)
    b_obj.location = v2b(0, 20, 0)
    props['band'] = col_band

    # 8: step_box (repositioned per exercise: scapular-pull-up, bulgarian-split-squat, copenhagen-plank)
    col_box = group('Prop_step_box')
    sb_obj = link_only(_make_box_mesh('step_box', 1.0, 1.0, 1.0, mats['wood']), col_box)
    sb_obj.location = v2b(0, 9.5, 8)
    sb_obj.scale = (34 / SCALE, 22 / SCALE, 9.5 / SCALE)
    props['step_box'] = col_box
    props['step_box_obj'] = sb_obj

    # 9: wall_lat (left wall at x=-46 for wall-lat-stretch)
    col_wall_lat = group('Prop_wall_lat')
    w_lat = link_only(_make_box_mesh('wall_lat', 3 / SCALE, 43 / SCALE, 79 / SCALE, mats['wall']), col_wall_lat)
    w_lat.location = v2b(-46, 79, 0)
    props['wall_lat'] = col_wall_lat

    # 10: foam_roller (for calf-roll at x=34, y=5.5, z in [-14..14])
    col_roller = group('Prop_foam_roller')
    roller_obj = link_only(_make_capsule_mesh('foam_roller', 5.2 / SCALE, 22 / SCALE, mats['orange']), col_roller)
    roller_obj.location = v2b(34, 5.5, 0)
    props['foam_roller'] = col_roller

    # 11: weight_plate (parented to pinch_root for plate-sit-up)
    col_plate = group('Prop_weight_plate')
    wp_disc = link_only(_make_sphere_mesh('weight_plate_disc', 11 / SCALE, 11 / SCALE, 2.4 / SCALE, mats['ink']), col_plate)
    wp_disc.parent = pinch_root
    wp_hub = link_only(_make_sphere_mesh('weight_plate_hub', 3.2 / SCALE, 3.2 / SCALE, 2.7 / SCALE, mats['orange']), col_plate)
    wp_hub.parent = pinch_root
    props['weight_plate'] = col_plate

    # 12: dumbbell (parented to pinch_root for dumbbell-crunch)
    col_db = group('Prop_dumbbell')
    db_bar = link_only(_make_box_mesh('dumbbell_handle', 2.2 / SCALE, 12 / SCALE, 2.2 / SCALE, mats['rail']), col_db)
    db_bar.parent = pinch_root
    db_l = link_only(_make_box_mesh('dumbbell_bell_L', 4.8 / SCALE, 3.2 / SCALE, 4.8 / SCALE, mats['ink']), col_db)
    db_l.parent = pinch_root
    db_l.location = Vector((0.0, -10 / SCALE, 0.0))
    db_r = link_only(_make_box_mesh('dumbbell_bell_R', 4.8 / SCALE, 3.2 / SCALE, 4.8 / SCALE, mats['ink']), col_db)
    db_r.parent = pinch_root
    db_r.location = Vector((0.0, 10 / SCALE, 0.0))
    props['dumbbell'] = col_db

    # 13: adjustable training bench (flat, incline 35 deg, decline -20 deg)
    col_bench_flat = group('Prop_bench_flat')
    bf_pad = link_only(_make_box_mesh('bench_flat_pad', 48 / SCALE, 14 / SCALE, 3.5 / SCALE, mats['ink']), col_bench_flat)
    bf_pad.location = v2b(-14, 34, 0)
    for lx in (-52, 24):
        leg = link_only(_make_box_mesh(f'bench_flat_leg_{lx}', 3 / SCALE, 12 / SCALE, 16 / SCALE, mats['rail']), col_bench_flat)
        leg.location = v2b(lx, 16, 0)
    props['bench_flat'] = col_bench_flat

    col_bench_inc = group('Prop_bench_incline')
    bi_seat = link_only(_make_box_mesh('bench_inc_seat', 18 / SCALE, 14 / SCALE, 3.5 / SCALE, mats['ink']), col_bench_inc)
    bi_seat.location = v2b(16, 32, 0)
    bi_back = link_only(_make_box_mesh('bench_inc_back', 32 / SCALE, 14 / SCALE, 3.5 / SCALE, mats['ink']), col_bench_inc)
    bi_back.location = v2b(-28, 50, 0)
    bi_back.rotation_euler = (0.0, math.radians(35.0), 0.0)
    for lx, ly, hy in ((-44, 29, 29), (24, 15, 15)):
        leg = link_only(_make_box_mesh(f'bench_inc_leg_{lx}', 3 / SCALE, 12 / SCALE, hy / SCALE, mats['rail']), col_bench_inc)
        leg.location = v2b(lx, ly, 0)
    props['bench_incline'] = col_bench_inc

    col_bench_dec = group('Prop_bench_decline')
    bd_pad = link_only(_make_box_mesh('bench_dec_pad', 48 / SCALE, 14 / SCALE, 3.5 / SCALE, mats['ink']), col_bench_dec)
    bd_pad.location = v2b(-12, 34, 0)
    bd_pad.rotation_euler = (0.0, math.radians(-18.0), 0.0)
    for lx, ly, hy in ((-48, 10, 10), (22, 21.5, 21.5)):
        leg = link_only(_make_box_mesh(f'bench_dec_leg_{lx}', 3 / SCALE, 12 / SCALE, hy / SCALE, mats['rail']), col_bench_dec)
        leg.location = v2b(lx, ly, 0)
    props['bench_decline'] = col_bench_dec

    # Studio floor disc (always visible under athlete)
    col_floor = group('Prop_floor')
    floor_obj = link_only(_make_sphere_mesh('floor_disc', 127 / SCALE, 70 / SCALE, 5 / SCALE, mats['floor']), col_floor)
    floor_obj.location = v2b(0, -5.5, 0)
    props['floor'] = col_floor

    return props


def set_props_visibility(props, exercise_id, surface, pose_extra=None):
    """Toggle prop collection visibility for clean Cycles renders and GLB exports."""
    bm_ids = {
        'board-hang', 'bm-ramp-hang', 'bm-max-hang', 'bm-density-hang', 'bm-repeaters',
        'bm-min-edge', 'bm-pocket', 'bm-3f-drag', 'bm-sloper-hang', 'bm-front2-pocket',
        'bm-shallow-pocket', 'bm-offset-hang', 'bm-one-arm-hang', 'bm-mono-hang',
        'bm-back2-pocket', 'bm-center-edge',
    }
    bar_ids = {
        'scapular-pull-up', 'strict-pull-up', 'recruitment-pull', 'lock-off-pull-up',
        'frenchies', 'hanging-knee-to-bar', 'archer-pull-up', 'explosive-pull-up',
        'chin-up', 'alternating-one-arm-hang',
    }
    show_bm1000 = exercise_id in bm_ids and exercise_id != 'bm-min-edge'
    show_bm2000 = exercise_id == 'bm-min-edge'
    show_bar = exercise_id in bar_ids or exercise_id in bm_ids
    show_dip = exercise_id == 'bar-dip'
    show_pinch = exercise_id in {'pinch-lift', 'pinch-hold', 'plate-pinch'}
    show_wall_side = exercise_id in {'wall-handstand', 'wall-hspu'}
    show_wall_back = exercise_id == 'wall-handstand-shift'
    show_wall_lat = exercise_id == 'wall-lat-stretch'
    show_roller = exercise_id == 'calf-roll'
    show_plate = exercise_id == 'plate-sit-up'
    show_dumbbell = exercise_id == 'dumbbell-crunch'
    show_mat = (surface == 'floor') and exercise_id != 'pulley-lat-pulldown'
    show_band = exercise_id == 'band-row'
    box_9_specs = {
        'box-squat': ((-24, 16, 0), (20, 16, 24)),
        'box-step-up': ((28, 20, 0), (16, 20, 24)),
        'box-bulgarian-split-squat': ((-48, 16, 0), (20, 16, 24)),
        'box-incline-push-up': ((40, 24, 0), (16, 24, 20)),
        'box-decline-push-up': ((-66, 16, 0), (20, 16, 24)),
        'box-dip': ((0, 20, 0), (16, 20, 24)),
        'box-jump': ((28, 24, 0), (16, 24, 20)),
        'box-depth-drop': ((-28, 20, 0), (16, 20, 24)),
        'box-lateral-step-over': ((0, 16, 0), (20, 16, 24)),
    }
    show_box = exercise_id in {'scapular-pull-up', 'bulgarian-split-squat', 'copenhagen-plank', 'high-step-up'} or exercise_id in box_9_specs
    show_bench_flat = exercise_id in {'db-bench-press', 'bench-dip', 'bench-hip-thrust', 'bench-dragon-flag'}
    show_bench_incline = exercise_id in {'db-incline-press', 'db-chest-supported-row', 'bench-reverse-crunch'}
    show_bench_decline = exercise_id == 'decline-bench-crunch'

    mapping = [
        ('bm1000', show_bm1000),
        ('bm2000', show_bm2000),
        ('pull_bar', show_bar),
        ('dip_bar', show_dip),
        ('pinch_block', show_pinch),
        ('wall', show_wall_side),
        ('wall_back', show_wall_back),
        ('wall_lat', show_wall_lat),
        ('foam_roller', show_roller),
        ('weight_plate', show_plate),
        ('dumbbell', show_dumbbell),
        ('mat', show_mat),
        ('band', show_band),
        ('step_box', show_box),
        ('bench_flat', show_bench_flat),
        ('bench_incline', show_bench_incline),
        ('bench_decline', show_bench_decline),
        ('floor', exercise_id != 'forearm-release'),
    ]
    for key, vis in mapping:
        col = props.get(key)
        if col is not None:
            col.hide_viewport = not vis
            col.hide_render = not vis

    if show_mat and 'mat_obj' in props:
        mo = props['mat_obj']
        if exercise_id in {'archer-push-up', 'prone-w-pull', 'prone-t-raise', 'prone-y-raise', 'scorpions'}:
            mo.location = v2b(0, -0.8, 0)
            mo.scale = (44 / SCALE, 106 / SCALE, 1.0)
        else:
            mo.location = v2b(0, -0.8, 0)
            mo.scale = (106 / SCALE, 38 / SCALE, 1.0)

    if show_box and 'step_box_obj' in props:
        sb = props['step_box_obj']
        if exercise_id == 'scapular-pull-up':
            sb.location = v2b(0, 9.5, 8)
            sb.scale = (34 / SCALE, 22 / SCALE, 9.5 / SCALE)
        elif exercise_id == 'bulgarian-split-squat':
            sb.location = v2b(-44, 14, 0)
            sb.scale = (16 / SCALE, 18 / SCALE, 14 / SCALE)
        elif exercise_id == 'copenhagen-plank':
            sb.location = v2b(-66, 14, 0)
            sb.scale = (16 / SCALE, 18 / SCALE, 14 / SCALE)
        elif exercise_id == 'high-step-up':
            sb.location = v2b(28, 18, 0)
            sb.scale = (16 / SCALE, 18 / SCALE, 18 / SCALE)
        elif exercise_id in box_9_specs:
            (cx, cy, cz), (rx, ry, rz) = box_9_specs[exercise_id]
            sb.location = v2b(cx, cy, cz)
            sb.scale = (rx / SCALE, rz / SCALE, ry / SCALE)

    if (show_pinch or show_plate or show_dumbbell) and pose_extra and 'prop' in pose_extra:
        pr = props['pinch_root']
        px, py, pz = pose_extra['prop']
        pr.location = v2b(px, py, pz)
        if 'propRot' in pose_extra:
            rx, ry, rz = pose_extra['propRot']
            pr.rotation_euler = (rx, -rz, ry)


def solve_two_bone_ik(root_pos, target_pos, pole_pos, l1, l2):
    """
    Analytic 2-bone Law-of-Cosines IK solver.
    Returns (dir1, dir2, mid_pos, end_pos) where |mid - root| = l1 and |end - mid| = l2.
    """
    to_target = target_pos - root_pos
    dist = to_target.length
    min_d = abs(l1 - l2) + 1e-4
    max_d = l1 + l2 - 1e-4
    if dist < 1e-6:
        dir_t = Vector((0.0, 0.0, -1.0))
        dist = min_d
    else:
        dir_t = to_target / dist
        dist = max(min_d, min(max_d, dist))

    cos_a = max(-1.0, min(1.0, (l1 * l1 + dist * dist - l2 * l2) / (2.0 * l1 * dist)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))

    # Pole plane perpendicular to dir_t
    pole_vec = pole_pos - root_pos
    bend_dir = pole_vec - dir_t * pole_vec.dot(dir_t)
    if bend_dir.length < 1e-5:
        fallback = Vector((0.0, -1.0, 0.0))
        if abs(dir_t.dot(fallback)) > 0.9:
            fallback = Vector((1.0, 0.0, 0.0))
        bend_dir = fallback - dir_t * fallback.dot(dir_t)
    bend_dir.normalize()

    mid_pos = root_pos + dir_t * (l1 * cos_a) + bend_dir * (l1 * sin_a)
    end_pos = root_pos + dir_t * dist
    dir1 = (mid_pos - root_pos).normalized()
    dir2 = (end_pos - mid_pos).normalized()
    return dir1, dir2, mid_pos, end_pos, bend_dir, dir_t


def _basis_from_xy(x_dir, y_dir):
    y = y_dir.normalized()
    x = (x_dir - y * x_dir.dot(y))
    if x.length < 1e-6:
        fb = Vector((1.0, 0.0, 0.0)) if abs(y.x) < 0.9 else Vector((0.0, 0.0, 1.0))
        x = fb - y * fb.dot(y)
    x.normalize()
    z = x.cross(y).normalized()
    return Matrix((x, y, z)).transposed()


def _basis_from_yz(y_dir, z_hint):
    y = y_dir.normalized()
    x = z_hint.cross(y)
    if x.length < 1e-6:
        fb = Vector((1.0, 0.0, 0.0)) if abs(y.x) < 0.9 else Vector((0.0, 0.0, 1.0))
        x = fb.cross(y)
    x.normalize()
    z = x.cross(y).normalized()
    return Matrix((x, y, z)).transposed()


def _basis_from_xz(x_dir, z_dir):
    z = z_dir.normalized()
    y = z.cross(x_dir)
    if y.length < 1e-6:
        fb = Vector((0.0, -1.0, 0.0)) if abs(z.y) < 0.9 else Vector((1.0, 0.0, 0.0))
        y = z.cross(fb)
    y.normalize()
    x = y.cross(z).normalized()
    return Matrix((x, y, z)).transposed()


def _continuous_quat(rot_mat, prev_q):
    q = rot_mat.to_quaternion()
    if prev_q is not None and q.dot(prev_q) < 0.0:
        q = -q
    return q


def _compute_body_pose_channels(arm_obj, spec, prev_quats=None):
    """
    Compute exact pelvis location and local quaternions for all bones in FieldworkRig
    without requiring per-bone view_layer updates.
    """
    if prev_quats is None:
        prev_quats = {}
    bones = arm_obj.data.bones
    rest_mats = {b.name: b.matrix_local.to_3x3() for b in bones}

    pelvis_pos = spec['pelvis']
    chest_target = spec['chest']
    spine_dir = (chest_target - pelvis_pos).normalized()
    front_dir = spec['front'].normalized()
    pelvis_front = spec.get('pelvis_front', front_dir).normalized()
    pelvis_up = spec.get('pelvis_up', spine_dir).normalized()

    # Pelvis world rotation: +Y is back (-pelvis_front), +Z is pelvis_up
    pelvis_y = (-pelvis_front).normalized()
    pelvis_x = pelvis_y.cross(pelvis_up)
    if pelvis_x.length < 1e-6:
        pelvis_x = Vector((1.0, 0.0, 0.0))
    pelvis_x.normalize()
    pelvis_z = pelvis_x.cross(pelvis_y).normalized()
    R_pelvis_world = Matrix((pelvis_x, pelvis_y, pelvis_z)).transposed()

    # Spine world rotation: +Y in bone rest space IS world +Z (up), +Z in bone rest is +Y (back)
    # Using _basis_from_yz(spine_dir, -front_dir): bone +Y -> spine_dir, bone +Z -> back (-front_dir), bone +X -> right
    R_spine_world = _basis_from_yz(spine_dir, (-front_dir))

    # Head rotation
    head_dir = spec.get('head_dir', spine_dir).normalized()
    head_front = spec.get('head_front', front_dir).normalized()
    R_head_world = _basis_from_yz(head_dir, (-head_front))

    # Clavicles (slight shrug / protraction if specified)
    chest_pos = pelvis_pos + spine_dir * SPINE_LEN
    clav_L_dir = spec.get('clav_L_dir', (-R_spine_world.col[0])).normalized()
    clav_R_dir = spec.get('clav_R_dir', R_spine_world.col[0]).normalized()
    R_clav_L_world = _basis_from_yz(clav_L_dir, R_spine_world.col[1])
    R_clav_R_world = _basis_from_yz(clav_R_dir, R_spine_world.col[1])

    shoulder_L_pos = chest_pos + clav_L_dir * SHOULDER_X
    shoulder_R_pos = chest_pos + clav_R_dir * SHOULDER_X

    # Hips (fixed offset from pelvis along pelvis X)
    hip_L_dir = (-R_pelvis_world.col[0]).normalized()
    hip_R_dir = R_pelvis_world.col[0].normalized()
    R_hip_L_world = _basis_from_yz(hip_L_dir, R_pelvis_world.col[2])
    R_hip_R_world = _basis_from_yz(hip_R_dir, R_pelvis_world.col[2])

    hip_L_pos = pelvis_pos + hip_L_dir * HIP_X
    hip_R_pos = pelvis_pos + hip_R_dir * HIP_X

    # 2-bone IK for arms (use constant lateral axis = bend_dir x dir_t to prevent 180-deg roll singularities)
    u_L_dir, f_L_dir, _, _, bend_arm_L, t_arm_L = solve_two_bone_ik(
        shoulder_L_pos, spec['handL'], spec['poleL'], UPPER_ARM_LEN, FOREARM_LEN)
    u_R_dir, f_R_dir, _, _, bend_arm_R, t_arm_R = solve_two_bone_ik(
        shoulder_R_pos, spec['handR'], spec['poleR'], UPPER_ARM_LEN, FOREARM_LEN)

    lat_arm_L = bend_arm_L.cross(t_arm_L).normalized()
    lat_arm_R = bend_arm_R.cross(t_arm_R).normalized()
    R_uarm_L_world = _basis_from_xy(lat_arm_L, u_L_dir)
    R_farm_L_world = _basis_from_xy(lat_arm_L, f_L_dir)
    R_uarm_R_world = _basis_from_xy(lat_arm_R, u_R_dir)
    R_farm_R_world = _basis_from_xy(lat_arm_R, f_R_dir)

    # 2-bone IK for legs
    t_L_dir, s_L_dir, _, ankle_L_pos, bend_leg_L, t_leg_L = solve_two_bone_ik(
        hip_L_pos, spec['footL'], spec['poleLegL'], THIGH_LEN, SHIN_LEN)
    t_R_dir, s_R_dir, _, ankle_R_pos, bend_leg_R, t_leg_R = solve_two_bone_ik(
        hip_R_pos, spec['footR'], spec['poleLegR'], THIGH_LEN, SHIN_LEN)

    lat_leg_L = bend_leg_L.cross(t_leg_L).normalized()
    lat_leg_R = bend_leg_R.cross(t_leg_R).normalized()
    R_thigh_L_world = _basis_from_xy(lat_leg_L, t_L_dir)
    R_shin_L_world = _basis_from_xy(lat_leg_L, s_L_dir)
    R_thigh_R_world = _basis_from_xy(lat_leg_R, t_R_dir)
    R_shin_R_world = _basis_from_xy(lat_leg_R, s_R_dir)

    # Feet
    if 'toeL' in spec:
        foot_L_dir = (spec['toeL'] - ankle_L_pos).normalized()
    else:
        foot_L_dir = spec.get('toeL_dir', Vector((pelvis_front.x, pelvis_front.y, -0.055))).normalized()
    if 'toeR' in spec:
        foot_R_dir = (spec['toeR'] - ankle_R_pos).normalized()
    else:
        foot_R_dir = spec.get('toeR_dir', Vector((pelvis_front.x, pelvis_front.y, -0.055))).normalized()

    R_foot_L_world = _basis_from_yz(foot_L_dir, Vector((0.0, 0.0, 1.0)))
    R_foot_R_world = _basis_from_yz(foot_R_dir, Vector((0.0, 0.0, 1.0)))

    world_rots = {
        'pelvis': R_pelvis_world,
        'spine': R_spine_world,
        'neck_head': R_head_world,
        'clavicle_L': R_clav_L_world,
        'upper_arm_L': R_uarm_L_world,
        'forearm_L': R_farm_L_world,
        'clavicle_R': R_clav_R_world,
        'upper_arm_R': R_uarm_R_world,
        'forearm_R': R_farm_R_world,
        'hip_L': R_hip_L_world,
        'thigh_L': R_thigh_L_world,
        'shin_L': R_shin_L_world,
        'foot_L': R_foot_L_world,
        'hip_R': R_hip_R_world,
        'thigh_R': R_thigh_R_world,
        'shin_R': R_shin_R_world,
        'foot_R': R_foot_R_world,
    }

    local_quats = {}
    for b in bones:
        R_rest = rest_mats[b.name]
        R_desired = world_rots[b.name]
        if b.parent:
            R_p_world = world_rots[b.parent.name]
            R_p_rest = rest_mats[b.parent.name]
            R_base = R_p_world @ R_p_rest.inverted() @ R_rest
        else:
            R_base = R_rest
        R_local = R_base.inverted() @ R_desired
        q = _continuous_quat(R_local, prev_quats.get(b.name))
        prev_quats[b.name] = q
        local_quats[b.name] = q

    pelvis_loc = pelvis_pos - Vector((0.0, 0.0, PELVIS_Z))
    return pelvis_loc, local_quats


def build_body_action(arm_obj, action_name, frames_total, key_times, specs, linear_plateaus=True):
    """
    Create a Blender 5.3.0 Action/Layer/Strip/Channelbag/Slot for FieldworkRig
    and populate all pelvis location + bone quaternion F-curves.
    """
    act = bpy.data.actions.new(name=action_name)
    slot = act.slots.new(id_type='OBJECT', name=arm_obj.name)
    layer = act.layers.new(name='Layer')
    strip = layer.strips.new(type='KEYFRAME')
    cb = strip.channelbag(slot, ensure=True)

    n_keys = len(key_times)
    frame_nums = [1.0 + t * (frames_total - 1.0) for t in key_times]

    prev_quats = {}
    locs = []
    quats_by_bone = {b.name: [] for b in arm_obj.data.bones}

    for spec in specs:
        loc, qmap = _compute_body_pose_channels(arm_obj, spec, prev_quats)
        locs.append(loc)
        for bname, q in qmap.items():
            quats_by_bone[bname].append(q)

    def write_curve(data_path, index, vals):
        fc = cb.fcurves.new(data_path, index=index)
        fc.keyframe_points.add(n_keys)
        for k in range(n_keys):
            kp = fc.keyframe_points[k]
            kp.co = (frame_nums[k], vals[k])
            if linear_plateaus and (
                (k + 1 < n_keys and abs(vals[k + 1] - vals[k]) < 1e-6)
                or (k > 0 and abs(vals[k] - vals[k - 1]) < 1e-6)
            ):
                kp.interpolation = 'LINEAR'
            else:
                kp.interpolation = 'BEZIER'
                kp.handle_left_type = 'AUTO_CLAMPED'
                kp.handle_right_type = 'AUTO_CLAMPED'
        fc.update()

    for idx in range(3):
        write_curve('pose.bones["pelvis"].location', idx, [l[idx] for l in locs])

    for bname, qlist in quats_by_bone.items():
        for idx in range(4):
            write_curve(f'pose.bones["{bname}"].rotation_quaternion', idx, [q[idx] for q in qlist])

    return act, slot


def build_hands_action(hands_obj, action_name, frames_total, key_times, hand_specs):
    """
    Create Blender 5.3.0 Action for FieldworkHandsRig with rigid phalange quaternion curls.
    hand_specs: list of { 'x': u, 'y': u, 'tilt': deg, 'curl': [thumb, idx, mid, ring, pink] (0..1) }
    """
    act = bpy.data.actions.new(name=action_name)
    slot = act.slots.new(id_type='OBJECT', name=hands_obj.name)
    layer = act.layers.new(name='Layer')
    strip = layer.strips.new(type='KEYFRAME')
    cb = strip.channelbag(slot, ensure=True)

    n_keys = len(key_times)
    frame_nums = [1.0 + t * (frames_total - 1.0) for t in key_times]

    bones = hands_obj.data.bones
    rest_mats = {b.name: b.matrix_local.to_3x3() for b in bones}
    prev_quats = {}

    forearm_locs = {'L': [], 'R': []}
    quats_by_bone = {b.name: [] for b in bones}

    for hs in hand_specs:
        dx_u = hs.get('x', 0.0)
        dy_u = hs.get('y', 0.0)
        tilt_deg = hs.get('tilt', 0.0)
        curls = hs.get('curl', [0.0, 0.0, 0.0, 0.0, 0.0])

        for side, direction in [('L', 1.0), ('R', -1.0)]:
            # Wrist shift in meters (viewer x = +u, viewer y = -v)
            shift = Vector((dx_u * direction / SCALE, 0.0, -dy_u / SCALE))
            farm_name = f'forearm_{side}'
            palm_name = f'palm_{side}'

            # Keep elbow anchor fixed; aim forearm to shifted wrist
            elbow_pos = bones[farm_name].head_local
            wrist_target = bones[farm_name].tail_local + shift
            farm_dir = (wrist_target - elbow_pos).normalized()
            R_farm_world = _basis_from_yz(farm_dir, Vector((0.0, -1.0, 0.0)))
            R_farm_local = rest_mats[farm_name].inverted() @ R_farm_world
            q_farm = _continuous_quat(R_farm_local, prev_quats.get(farm_name))
            prev_quats[farm_name] = q_farm
            forearm_locs[side].append(Vector((0.0, 0.0, 0.0)))
            quats_by_bone[farm_name].append(q_farm)

            # Palm tilt around camera -Y axis (in viewer plane XY)
            tilt_rad = math.radians(-tilt_deg * direction)
            R_tilt = Matrix.Rotation(tilt_rad, 3, 'Y')
            R_palm_world = R_tilt @ rest_mats[palm_name]
            R_palm_base = R_farm_world @ rest_mats[farm_name].inverted() @ rest_mats[palm_name]
            R_palm_local = R_palm_base.inverted() @ R_palm_world
            q_palm = _continuous_quat(R_palm_local, prev_quats.get(palm_name))
            prev_quats[palm_name] = q_palm
            quats_by_bone[palm_name].append(q_palm)

            # Fingers: curl toward palm front (-Y in Blender, +Z in viewer3d) via local rotation around X-ish axis
            for fi, (fname, _) in enumerate(FINGER_SPECS_U):
                c = curls[fi]
                prox_name = f'{fname}_prox_{side}'
                dist_name = f'{fname}_dist_{side}'

                if fname == 'thumb':
                    # Thumb opposes forward across front of palm (+Z viewer3d / -Y Blender)
                    mcp_angle = math.radians(c * 62.0)
                    pip_angle = math.radians(c * 68.0)
                    axis_prox = Vector((0.55, 0.72 * direction, -0.42 * direction)).normalized()
                    axis_dist = Vector((0.65, 0.62 * direction, -0.42 * direction)).normalized()
                else:
                    mcp_angle = math.radians(c * 82.0)
                    pip_angle = math.radians(c * 92.0)
                    axis_prox = Vector((1.0, 0.0, 0.0))
                    axis_dist = Vector((1.0, 0.0, 0.0))

                R_prox_world = Matrix.Rotation(mcp_angle, 3, axis_prox) @ R_palm_world @ rest_mats[palm_name].inverted() @ rest_mats[prox_name]
                R_prox_base = R_palm_world @ rest_mats[palm_name].inverted() @ rest_mats[prox_name]
                q_prox = _continuous_quat(R_prox_base.inverted() @ R_prox_world, prev_quats.get(prox_name))
                prev_quats[prox_name] = q_prox
                quats_by_bone[prox_name].append(q_prox)

                R_dist_world = Matrix.Rotation(pip_angle, 3, axis_dist) @ R_prox_world @ rest_mats[prox_name].inverted() @ rest_mats[dist_name]
                R_dist_base = R_prox_world @ rest_mats[prox_name].inverted() @ rest_mats[dist_name]
                q_dist = _continuous_quat(R_dist_base.inverted() @ R_dist_world, prev_quats.get(dist_name))
                prev_quats[dist_name] = q_dist
                quats_by_bone[dist_name].append(q_dist)

    def write_curve(data_path, index, vals):
        fc = cb.fcurves.new(data_path, index=index)
        fc.keyframe_points.add(n_keys)
        for k in range(n_keys):
            kp = fc.keyframe_points[k]
            kp.co = (frame_nums[k], vals[k])
            kp.interpolation = 'BEZIER'
            kp.handle_left_type = 'AUTO_CLAMPED'
            kp.handle_right_type = 'AUTO_CLAMPED'
        fc.update()

    for bname, qlist in quats_by_bone.items():
        for idx in range(4):
            write_curve(f'pose.bones["{bname}"].rotation_quaternion', idx, [q[idx] for q in qlist])

    return act, slot


def apply_pose_now(arm_obj, spec):
    """Apply a single body pose directly to pose_bones (used for Cycles still renders)."""
    loc, qmap = _compute_body_pose_channels(arm_obj, spec)
    arm_obj.pose.bones['pelvis'].location = loc
    for bname, q in qmap.items():
        arm_obj.pose.bones[bname].rotation_quaternion = q
    bpy.context.view_layer.update()


def extract_body_frame(ev_arm_obj, extra=None):
    """Extract the 17 world joints + chestForward from an evaluated FieldworkRig."""
    mw = ev_arm_obj.matrix_world
    epb = ev_arm_obj.pose.bones
    db = ev_arm_obj.data.bones

    def pt(bone_name, use_tail=False):
        b = epb[bone_name]
        return b2v(mw @ (b.tail if use_tail else b.head))

    # 17 joints in exact PROJECT.md Contract #3 order:
    # shoulderL, elbowL, wristL, shoulderR, elbowR, wristR,
    # hipL, kneeL, ankleL, toeL, hipR, kneeR, ankleR, toeR, pelvis, chest, head
    joints = [
        pt('upper_arm_L', False), pt('forearm_L', False), pt('forearm_L', True),
        pt('upper_arm_R', False), pt('forearm_R', False), pt('forearm_R', True),
        pt('thigh_L', False), pt('shin_L', False), pt('foot_L', False), pt('foot_L', True),
        pt('thigh_R', False), pt('shin_R', False), pt('foot_R', False), pt('foot_R', True),
        pt('spine', False), pt('spine', True), pt('neck_head', True),
    ]

    # True 3D chestForward vector from evaluated spine rotation
    R_spine = epb['spine'].matrix.to_3x3() @ db['spine'].matrix_local.to_3x3().inverted()
    cf_blender = R_spine @ Vector((0.0, -1.0, 0.0))
    frame = {
        'j': joints,
        'cf': b2v_dir(cf_blender),
    }
    if extra:
        if 'prop' in extra:
            frame['prop'] = [round(v, 1) for v in extra['prop']]
        if 'propRot' in extra:
            frame['propRot'] = [round(v, 3) for v in extra['propRot']]
    return frame


def extract_hands_frame(ev_hands_obj):
    """
    Extract dual articulated hands in viewer3d.mjs format:
    [leftHand, rightHand] where each hand = [forearm, palm, ...5 fingers]
    """
    mw = ev_hands_obj.matrix_world
    epb = ev_hands_obj.pose.bones
    out = []
    for side in ['L', 'R']:
        farm = epb[f'forearm_{side}']
        palm = epb[f'palm_{side}']
        hand = [
            [b2v(mw @ farm.head), b2v(mw @ farm.tail)],
            [b2v(mw @ palm.head), b2v(mw @ palm.tail)],
        ]
        for fname, _ in FINGER_SPECS_U:
            prox = epb[f'{fname}_prox_{side}']
            dist = epb[f'{fname}_dist_{side}']
            hand.append([
                b2v(mw @ prox.head),
                b2v(mw @ dist.head),
                b2v(mw @ dist.tail),
            ])
        out.append(hand)
    return out


def setup_render_studio():
    """Configure Blender Cycles CPU studio camera, lights, and warm Fieldwork background."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 320
    scene.render.resolution_y = 240
    scene.render.image_settings.file_format = 'PNG'

    # Warm cream Fieldwork world background
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('FW_World')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.974, 0.936, 0.871, 1.0)
        bg.inputs['Strength'].default_value = 0.95

    # Key light
    key_data = bpy.data.lights.new('FW_KeyLight', type='SUN')
    key_data.energy = 3.2
    key_data.angle = math.radians(15.0)
    key_obj = bpy.data.objects.new('FW_KeyLight', key_data)
    scene.collection.objects.link(key_obj)
    key_obj.rotation_euler = (math.radians(48.0), math.radians(-18.0), math.radians(32.0))

    # Fill light
    fill_data = bpy.data.lights.new('FW_FillLight', type='AREA')
    fill_data.energy = 120.0
    fill_data.size = 4.0
    fill_obj = bpy.data.objects.new('FW_FillLight', fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.location = (-2.8, -3.5, 2.5)
    direction = Vector((0.0, 0.0, 0.9)) - fill_obj.location
    fill_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()

    # Camera
    cam_data = bpy.data.cameras.new('FW_Camera')
    cam_data.lens = 42.0
    cam_obj = bpy.data.objects.new('FW_Camera', cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def aim_camera_for_exercise(cam_obj, target_v, view='side', yaw_override=None, dist_override=None):
    """Position studio camera looking at target_v (in viewer3d units)."""
    target_b = v2b(*target_v)
    if view == 'hand':
        cam_pos = v2b(0.0, 74.0, 125.0)
        target_b = v2b(0.0, 72.0, 0.0)
    else:
        if yaw_override is not None:
            yaw = yaw_override
        elif view == 'front':
            yaw = -0.26
        elif view == 'back':
            yaw = 0.55
        elif view == 'oblique':
            yaw = -0.85
        else:
            yaw = -0.46
        pitch = 0.18
        dist = dist_override if dist_override is not None else 3.9
        cx = math.sin(yaw) * math.cos(pitch) * dist
        cy = -math.cos(yaw) * math.cos(pitch) * dist
        cz = math.sin(pitch) * dist
        cam_pos = target_b + Vector((cx, cy, cz))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (target_b - cam_pos).to_track_quat('-Z', 'Y').to_euler()
