"""
Build 10/10 Sculptural Studio Athletic GNM Body v4 humanoid GLBs and articulated
2-hand closeup GLB using headless Blender 5.x (designed to run on Google Colab GPU):
  - assets/human_rig.glb         (GNM Athletic Male — sculpted V-taper, 67-bone Mixamo HumanRig,
                                  baked Normal + 2K Cavity AO/Edgeflow maps, Shredded & Lean morphs)
  - assets/human_rig_female.glb  (GNM Athletic Female — sculpted lean athlete, sleek racerback sports bra,
                                  67-bone Mixamo HumanRig, baked Normal + 2K Cavity AO/Edgeflow maps, morphs)
  - assets/hand_rig.glb          (GNM Articulated Left + Right Forearm & Hand Closeup Rig with baked AO/Normal)

Usage (inside headless Blender 5.x on Colab):
  /content/blender/blender -b --python /content/fieldwork/tools/blender/build_gnm_rigs.py -- \
      --payload-dir /content --out-dir /content/fieldwork/assets --preview-dir /content/out
"""

import argparse
import math
import os
import sys
import bpy
import bmesh
import bmesh.utils
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SRC_GLB = os.path.join(SCRIPT_DIR, "assets", "Xbot_source.glb")


# ---------------------------------------------------------------------------
# Color & Material Helpers (10/10 Sculptural Studio Palette)
# ---------------------------------------------------------------------------

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_str, a=1.0):
    h = hex_str.lstrip("#")
    return (
        srgb_to_linear(int(h[0:2], 16) / 255.0),
        srgb_to_linear(int(h[2:4], 16) / 255.0),
        srgb_to_linear(int(h[4:6], 16) / 255.0),
        a,
    )


def smoothstep(e0, e1, x):
    if abs(e1 - e0) < 1e-8:
        return 1.0 if x >= e1 else 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def make_material(name, hex_color, roughness=0.52, metallic=0.0, specular=0.44, coat=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if coat > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    return mat


def create_character_materials(sex="male"):
    # Satin-matte warm sculptural bronze-sandstone skin + deep obsidian-pine compression wear
    # (No washed-out white tank top! Zero Play-Doh hair/brows!)
    skin_hex = "#d2a17e" if sex == "male" else "#d8aa8b"
    iris_hex = "#2d4354" if sex == "male" else "#314c42"
    return {
        "FW_Skin":          make_material("FW_Skin",          skin_hex,  roughness=0.52, metallic=0.0, specular=0.44, coat=0.02),
        "FW_Top":           make_material("FW_Top",           "#1d372f", roughness=0.74, metallic=0.0, specular=0.26),
        "FW_Shorts":        make_material("FW_Shorts",        "#1b342c", roughness=0.74, metallic=0.0, specular=0.26),
        "FW_EyeWhite":      make_material("FW_EyeWhite",      "#f8f7f3", roughness=0.12, metallic=0.0, specular=0.68, coat=0.45),
        "FW_Iris":          make_material("FW_Iris",          iris_hex,  roughness=0.07, metallic=0.0, specular=0.76, coat=0.80),
        "FW_EyePupil":      make_material("FW_EyePupil",      "#0b0c0e", roughness=0.04, metallic=0.0, specular=0.85, coat=0.92),
        "FW_Accent":        make_material("FW_Accent",        "#e35a38", roughness=0.48, metallic=0.02, specular=0.40),
        "FW_Shoes":         make_material("FW_Shoes",         "#21362f", roughness=0.68, metallic=0.02, specular=0.30),
        "FW_ShoeSole":      make_material("FW_ShoeSole",      "#ece8df", roughness=0.56, metallic=0.0, specular=0.34),
        "FW_Hat_Fleece":    make_material("FW_Hat_Fleece",    "#96613b", roughness=0.92, metallic=0.0, specular=0.14),
        "FW_Hat_Cuff":      make_material("FW_Hat_Cuff",      "#784b2c", roughness=0.94, metallic=0.0, specular=0.12),
        "FW_Hat_EarInner":  make_material("FW_Hat_EarInner",  "#eccbb0", roughness=0.88, metallic=0.0, specular=0.16),
    }


def get_or_create_gltf_output_group():
    """Create Blender's standard glTF Material Output node group exposing Occlusion for glTF 2.0 aoMap export."""
    grp = bpy.data.node_groups.get("glTF Material Output")
    if grp is None:
        grp = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        if hasattr(grp, "interface"):
            grp.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketColor")
        else:
            grp.inputs.new("NodeSocketColor", "Occlusion")
    return grp


def attach_baked_maps_to_material(mat, norm_img, detail_img, normal_strength=0.85):
    """Wire baked tangent-space NormalMap and packed RGB DetailMap (R=AO, G=Ridge, B=Edgeflow) into material."""
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")

    if norm_img is not None:
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.name = "FW_NormalTex"
        tex_n.image = norm_img
        tex_n.image.colorspace_settings.name = "Non-Color"
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if detail_img is not None:
        tex_d = nt.nodes.new("ShaderNodeTexImage")
        tex_d.name = "FW_DetailTex"
        tex_d.image = detail_img
        tex_d.image.colorspace_settings.name = "Non-Color"
        # Connect to Blender's official glTF Material Output Occlusion socket so glTF exports occlusionTexture -> Three.js aoMap!
        gltf_node = nt.nodes.new("ShaderNodeGroup")
        gltf_node.node_tree = get_or_create_gltf_output_group()
        nt.links.new(tex_d.outputs["Color"], gltf_node.inputs["Occlusion"])


# ---------------------------------------------------------------------------
# Normalized 67-Bone Mixamo HumanRig Loader (Heroic Athletic Shoulder Width!)
# ---------------------------------------------------------------------------

def load_normalized_human_rig(src_glb=SRC_GLB, sex="male"):
    bpy.ops.import_scene.gltf(filepath=src_glb)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    arm.name = "HumanRig"
    arm.animation_data_clear()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.ops.object.mode_set(mode="OBJECT")

    for o in list(bpy.data.objects):
        if o.type == "MESH" and o.parent != arm:
            bpy.data.objects.remove(o, do_unlink=True)
    xbot_meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.parent == arm]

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

    toe = arm.pose.bones.get("mixamorig:LeftToeBase") or arm.pose.bones.get("mixamorigLeftToeBase")
    toe_y = (arm.matrix_world @ toe.head).y if toe else 0.0
    if toe_y > 0:
        arm.rotation_euler.z = math.pi
        bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for m in xbot_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()

    for m in xbot_meshes:
        bpy.data.objects.remove(m, do_unlink=True)

    # Keep Xbot's exact tested armature coordinates 100% unmodified (so every kinematic invariant —
    # handstand-step, box-dip, pseudo-planche-push-up, benches & walls — matches Xbot to the millimeter!),
    # while preserving GNM's broad athletic deltoid silhouette cleanly via lateral mesh-alignment damping below.
    return arm


# ---------------------------------------------------------------------------
# Exact 64-Joint GNM -> 67-Bone Mixamo Mapping
# ---------------------------------------------------------------------------

def gnm_to_mixamo_name(gnm_name):
    direct = {
        "hips": "mixamorig:Hips",
        "spine_1": "mixamorig:Spine",
        "spine_2": "mixamorig:Spine1",
        "spine_3": "mixamorig:Spine2",
        "neck": "mixamorig:Neck",
        "head": "mixamorig:Head",
        "left_eye": "mixamorig:Head",
        "right_eye": "mixamorig:Head",
    }
    if gnm_name in direct:
        return direct[gnm_name]
    for side, Side in (("left", "Left"), ("right", "Right")):
        pref = f"{side}_"
        if not gnm_name.startswith(pref):
            continue
        rest = gnm_name[len(pref):]
        limb = {
            "shoulder": f"mixamorig:{Side}Shoulder",
            "arm": f"mixamorig:{Side}Arm",
            "elbow": f"mixamorig:{Side}ForeArm",
            "hand": f"mixamorig:{Side}Hand",
            "leg": f"mixamorig:{Side}UpLeg",
            "knee": f"mixamorig:{Side}Leg",
            "foot": f"mixamorig:{Side}Foot",
            "toe_base": f"mixamorig:{Side}ToeBase",
        }
        if rest in limb:
            return limb[rest]
        if rest.startswith("hand_"):
            parts = rest[len("hand_"):].split("_")
            if len(parts) == 2:
                fname, seg = parts[0].capitalize(), parts[1]
                return f"mixamorig:{Side}Hand{fname}{seg}"
    return "mixamorig:Hips"


def gnm_to_blender_pts(pts):
    """Convert GNM Y-up +Z-front (N, 3) -> Blender Z-up -Y-front (N, 3) with det=+1."""
    arr = np.asarray(pts, dtype=np.float64)
    return np.stack([arr[:, 0], -arr[:, 2], arr[:, 1]], axis=1)


# ---------------------------------------------------------------------------
# Vectorized Pure-NumPy GNM Quad Edgeflow Rasterizer (Zero Diagonal Lines!)
# ---------------------------------------------------------------------------

def rasterize_quad_edgeflow_mask(quad_uvs, res=2048):
    """
    Rasterize crisp anti-aliased quad-only topology wireframe directly from GNM's
    native UDIM 1001 quad_uvs (Q, 4, 2) into a float32 (res, res) mask [0..1].
    """
    canvas = np.zeros((res, res), dtype=np.float32)
    if quad_uvs is None or len(quad_uvs) == 0:
        return canvas
    # Build all 4 quad edges: (Q*4, 2) start & end
    p0 = quad_uvs[:, [0, 1, 2, 3], :].reshape(-1, 2)
    p1 = quad_uvs[:, [1, 2, 3, 0], :].reshape(-1, 2)
    # Skip UV-seam wrap edges (long jumps > 0.15 in UV space)
    elen = np.linalg.norm(p1 - p0, axis=1)
    valid = (elen > 1e-6) & (elen < 0.12)
    p0, p1 = p0[valid], p1[valid]

    # Sample 18 points along each UV edge (vectorized -> ~0.2s for 120k edges!)
    ts = np.linspace(0.0, 1.0, 18, dtype=np.float32)[None, :, None]  # (1, 18, 1)
    pts = p0[:, None, :] * (1.0 - ts) + p1[:, None, :] * ts           # (E, 18, 2)
    xs = pts[:, :, 0].ravel() * (res - 1)
    ys = pts[:, :, 1].ravel() * (res - 1)
    ix = np.clip(np.round(xs).astype(np.int32), 0, res - 1)
    iy = np.clip(np.round(ys).astype(np.int32), 0, res - 1)
    canvas[iy, ix] = 1.0

    # Gentle 3x3 cross soft-dilation for crisp anti-aliased 1.6px edge lines
    dil = np.maximum.reduce([
        canvas,
        0.55 * np.roll(canvas, 1, axis=0),
        0.55 * np.roll(canvas, -1, axis=0),
        0.55 * np.roll(canvas, 1, axis=1),
        0.55 * np.roll(canvas, -1, axis=1),
    ])
    return np.clip(dil, 0.0, 1.0)


# ---------------------------------------------------------------------------
# Build Conformed GNM Body & Eye Meshes with UVs, Weights, and Morph Targets
# ---------------------------------------------------------------------------

def build_gnm_body_and_eyes(npz_path, target_arm, mats, sex="male"):
    data = np.load(npz_path, allow_pickle=True)
    verts_b = gnm_to_blender_pts(data["vertices"])
    verts_shr_b = gnm_to_blender_pts(data["vertices_shredded"]) if "vertices_shredded" in data else verts_b.copy()
    verts_lea_b = gnm_to_blender_pts(data["vertices_lean"]) if "vertices_lean" in data else verts_b.copy()
    quads = np.asarray(data["quads"], dtype=np.int32)
    quad_uvs = np.asarray(data["quad_uvs"], dtype=np.float32) if "quad_uvs" in data else None
    W64 = np.asarray(data["weights_64"], dtype=np.float64)
    jnames = [str(x) for x in data["joint_names"].tolist()]
    J_gnm = gnm_to_blender_pts(data["joint_positions"])

    vg_scleras = data["vg_scleras"].astype(bool)
    vg_irises = data["vg_irises"].astype(bool)
    vg_pupils = data["vg_pupils"].astype(bool)
    vg_eyes = data["vg_eye_interiors"].astype(bool)

    # Uniformly scale around Z=0 so crown lands cleanly at 1.685m
    z_min_raw = float(verts_b[:, 2].min())
    for arr in (verts_b, verts_shr_b, verts_lea_b, J_gnm):
        arr[:, 2] -= z_min_raw
    raw_h = float(verts_b[:, 2].max())
    u_scale = 1.685 / max(raw_h, 1.0)
    verts_b *= u_scale
    verts_shr_b *= u_scale
    verts_lea_b *= u_scale
    J_gnm *= u_scale

    # Keep morph deltas strictly surface-relative BEFORE alignment
    delta_shr_raw = verts_shr_b - verts_b
    delta_lea_raw = verts_lea_b - verts_b

    mw = target_arm.matrix_world
    hr_pos = {}
    for pb in target_arm.pose.bones:
        nm = pb.name
        if nm.startswith("mixamorig") and not nm.startswith("mixamorig:"):
            nm = "mixamorig:" + nm[len("mixamorig"):]
        hr_pos[nm] = np.array(mw @ pb.head, dtype=np.float64)

    # 1. Compute smooth per-joint residual translation delta[64, 3] aligning GNM onto widened HumanRig!
    jidx = {n: i for i, n in enumerate(jnames)}
    deltas = np.zeros((len(jnames), 3), dtype=np.float64)
    for i, gn in enumerate(jnames):
        mn = gnm_to_mixamo_name(gn)
        if mn in hr_pos:
            deltas[i] = hr_pos[mn] - J_gnm[i]

    # Damp lateral thigh pinch (Xbot UpLeg.x=0.077 is narrower than GNM leg.x=0.095 -> full pull pinches waist/hip!)
    deltas[jidx["left_leg"], 0] *= 0.35
    deltas[jidx["right_leg"], 0] *= 0.35
    d_hip_avg = 0.5 * (deltas[jidx["left_leg"]] + deltas[jidx["right_leg"]])
    deltas[jidx["hips"]] = d_hip_avg
    d_neck = deltas[jidx["neck"]]
    deltas[jidx["spine_1"]] = 0.72 * d_hip_avg + 0.28 * d_neck
    deltas[jidx["spine_2"]] = 0.44 * d_hip_avg + 0.56 * d_neck
    deltas[jidx["spine_3"]] = 0.16 * d_hip_avg + 0.84 * d_neck

    # Keep heroic athletic shoulder width without moving Xbot's tested shoulder bones!
    # Damping lateral inward pull on left/right_arm preserves GNM's broad V-taper deltoids visually
    # while elbow & wrist align accurately to Xbot's limb segments.
    sh_damp = 0.45 if sex == "male" else 0.60
    for side in ("left", "right"):
        i_sh = jidx[f"{side}_shoulder"]
        i_ar = jidx[f"{side}_arm"]
        deltas[i_ar, 0] *= sh_damp
        deltas[i_sh] = 0.55 * d_neck + 0.45 * deltas[i_ar]
        # Center GNM's talocrural ankle shaft cleanly onto Xbot's LeftFoot/RightFoot rotation pivot (-Y = forward)
        # so the heel counter stays compact behind the pivot (clears angled box-dip heel pivots with zero skin poke!)
        deltas[jidx[f"{side}_foot"], 1] -= 0.020
        deltas[jidx[f"{side}_toe_base"], 1] -= 0.012

    d_head = deltas[jidx["head"]].copy()
    d_head[1] -= 0.008
    head_mask = W64[:, jidx["head"]] > 0.6
    est_crown = (verts_b[head_mask, 2] + d_head[2]).max() if head_mask.any() else 1.685
    if est_crown > 1.688:
        d_head[2] -= (est_crown - 1.688)
    deltas[jidx["head"]] = d_head
    deltas[jidx["left_eye"]] = d_head
    deltas[jidx["right_eye"]] = d_head

    verts_aligned = verts_b + (W64 @ deltas)

    # Smoothly align ONLY the posterior pelvis/upper-thigh surface (+Y = back in Blender) flush with Xbot's
    # bench & wall clearance plane (+0.107m), leaving the anterior hip/core untouched for prone floor poses!
    post_band = (verts_aligned[:, 2] > 0.56) & (verts_aligned[:, 2] < 1.04) & (np.abs(verts_aligned[:, 0]) < 0.22)
    if post_band.any():
        back_y_max = float(verts_aligned[post_band, 1].max())
        if back_y_max > 0.108:
            trim_back = back_y_max - 0.107
            t0 = np.clip((verts_aligned[:, 2] - 0.48) / (0.64 - 0.48), 0.0, 1.0)
            t1 = np.clip((verts_aligned[:, 2] - 1.00) / (1.18 - 1.00), 0.0, 1.0)
            tb = np.clip((verts_aligned[:, 1] - 0.015) / (0.085 - 0.015), 0.0, 1.0)
            w_post = (t0 * t0 * (3.0 - 2.0 * t0)) * (1.0 - t1 * t1 * (3.0 - 2.0 * t1)) * (tb * tb * (3.0 - 2.0 * tb))
            verts_aligned[:, 1] -= trim_back * w_post

    # Gentle fingertip compression + palm Z-centerline tighten (matches Mixamo hand thickness for flush contacts)
    hr_wr = hr_pos["mixamorig:LeftHand"]
    hr_m4 = hr_pos["mixamorig:LeftHandMiddle4"]
    max_ax = float(np.abs(verts_aligned[:, 0]).max())
    target_tip_x = abs(hr_m4[0]) - 0.002
    compress = (target_tip_x - abs(hr_wr[0])) / max(max_ax - abs(hr_wr[0]), 1e-4) if max_ax > target_tip_x else 1.0
    for vi in range(len(verts_aligned)):
        ax = abs(verts_aligned[vi, 0])
        if ax > abs(hr_wr[0]) - 0.015 and verts_aligned[vi, 2] > 1.15:
            t_h = smoothstep(abs(hr_wr[0]) - 0.015, abs(hr_wr[0]) + 0.035, ax)
            if ax > abs(hr_wr[0]) and compress < 1.0:
                sx = 1.0 if verts_aligned[vi, 0] >= 0 else -1.0
                verts_aligned[vi, 0] = sx * (abs(hr_wr[0]) + (ax - abs(hr_wr[0])) * compress)
            verts_aligned[vi, 2] = hr_wr[2] + (verts_aligned[vi, 2] - hr_wr[2]) * (1.0 - 0.22 * t_h)

    # Zero out morph deltas on hands, feet, and head so grip/floor/wall clearances stay exact across builds!
    morph_fade = np.ones(len(verts_aligned), dtype=np.float64)
    for vi in range(len(verts_aligned)):
        p = verts_aligned[vi]
        f_hand = 1.0 - smoothstep(abs(hr_wr[0]) - 0.05, abs(hr_wr[0]) - 0.01, abs(p[0]))
        f_foot = smoothstep(0.11, 0.20, p[2])
        f_head = 1.0 - smoothstep(1.42, 1.50, p[2])
        morph_fade[vi] = f_hand * f_foot * f_head
    delta_shr_aligned = delta_shr_raw * morph_fade[:, None]
    delta_lea_aligned = delta_lea_raw * morph_fade[:, None]

    # 2. Separate skin mesh vs eyeball meshes cleanly using vg_eyes
    eye_face_mask = vg_eyes[quads].all(axis=1)
    skin_quads = quads[~eye_face_mask]
    skin_quad_uvs = quad_uvs[~eye_face_mask] if quad_uvs is not None else None
    eye_quads = quads[eye_face_mask]

    def make_submesh(name, face_arr, keep_v_mask, face_uvs=None):
        v_indices = np.where(keep_v_mask)[0]
        v_map = np.full(len(verts_aligned), -1, dtype=np.int32)
        v_map[v_indices] = np.arange(len(v_indices), dtype=np.int32)
        sub_verts = [tuple(verts_aligned[i]) for i in v_indices]
        sub_faces = []
        sub_uvs = []
        for qi, q in enumerate(face_arr):
            if (v_map[q] >= 0).all():
                sub_faces.append(tuple(int(v_map[vi]) for vi in q))
                if face_uvs is not None:
                    sub_uvs.append(face_uvs[qi])
        me = bpy.data.meshes.new(name + "Mesh")
        me.from_pydata(sub_verts, [], sub_faces)
        me.validate(verbose=False)
        if face_uvs is not None and len(me.polygons) == len(sub_uvs):
            uv_layer = me.uv_layers.new(name="UVMap")
            uv_flat = np.asarray(sub_uvs, dtype=np.float32).reshape(-1)
            if len(uv_flat) == len(uv_layer.data) * 2:
                uv_layer.data.foreach_set("uv", uv_flat)
            else:
                for pi, poly in enumerate(me.polygons):
                    quv = sub_uvs[pi]
                    for li, loop_idx in enumerate(poly.loop_indices):
                        uv_layer.data[loop_idx].uv = (float(quv[li, 0]), float(quv[li, 1]))
        for p in me.polygons:
            p.use_smooth = True
        me.update()
        obj = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(obj)
        return obj, v_indices, v_map

    skin_v_used = np.zeros(len(verts_aligned), dtype=bool)
    skin_v_used[skin_quads.ravel()] = True
    body_obj, skin_v_idx, _ = make_submesh("GNM_Body", skin_quads, skin_v_used, face_uvs=skin_quad_uvs)

    # Save reference surface + morph deltas BEFORE apparel bisection so we can transfer exact shape keys afterward!
    ref_morph_data = {
        "verts": verts_aligned[skin_v_idx].copy(),
        "quads": np.array([[int(vi) for vi in p.vertices] for p in body_obj.data.polygons], dtype=np.int32),
        "delta_shredded": delta_shr_aligned[skin_v_idx].copy(),
        "delta_lean": delta_lea_aligned[skin_v_idx].copy(),
        "skin_quad_uvs": skin_quad_uvs,
    }

    # Assign exact GNM 64->67 Mixamo weights directly onto body_obj!
    valid_bones = {b.name for b in target_arm.data.bones}
    vg_cache = {}
    j_to_mix = [gnm_to_mixamo_name(gn) for gn in jnames]
    for local_vi, orig_vi in enumerate(skin_v_idx):
        row = W64[orig_vi]
        accum = {}
        for ji in np.where(row > 1e-4)[0]:
            bn = j_to_mix[ji]
            if bn in valid_bones:
                accum[bn] = accum.get(bn, 0.0) + float(row[ji])
        items = sorted(accum.items(), key=lambda x: -x[1])[:4]
        tot = sum(w for _, w in items)
        if tot < 1e-6:
            items = [("mixamorig:Hips", 1.0)]
            tot = 1.0
        for bn, w in items:
            vg = vg_cache.get(bn)
            if vg is None:
                vg = body_obj.vertex_groups.new(name=bn)
                vg_cache[bn] = vg
            vg.add([local_vi], w / tot, "REPLACE")

    # Build lifelike high-contrast glossy eyes (Google GNM signature!) + subtle corneal catchlights
    eye_v_used = np.zeros(len(verts_aligned), dtype=bool)
    eye_v_used[eye_quads.ravel()] = True
    eyes_obj, eye_v_idx, _ = make_submesh("GNM_Eyes", eye_quads, eye_v_used)
    eye_me = eyes_obj.data
    eye_me.materials.append(mats["FW_EyeWhite"])  # 0
    eye_me.materials.append(mats["FW_Iris"])      # 1
    eye_me.materials.append(mats["FW_EyePupil"])  # 2

    is_iris_local = vg_irises[eye_v_idx]
    is_pupil_local = vg_pupils[eye_v_idx]
    for p in eye_me.polygons:
        vs = list(p.vertices)
        if any(is_pupil_local[vi] for vi in vs):
            p.material_index = 2
        elif any(is_iris_local[vi] for vi in vs):
            p.material_index = 1
        else:
            p.material_index = 0
        p.use_smooth = True
    eye_me.update()

    # Crisp corneal catchlights on each eyeball
    bm_e = bmesh.new()
    bm_e.from_mesh(eye_me)
    for sx_eye in (1.0, -1.0):
        e_pts = [v.co for v in bm_e.verts if v.co.x * sx_eye > 0.005]
        if not e_pts:
            continue
        ecx = sum(p.x for p in e_pts) / len(e_pts)
        ecy = min(p.y for p in e_pts)
        ecz = sum(p.z for p in e_pts) / len(e_pts)
        for dx_c, dz_c, rad_c in ((+0.0032, +0.0030, 0.0017), (-0.0022, -0.0020, 0.0009)):
            m_cl = Matrix.Translation((ecx + dx_c, ecy - 0.0003, ecz + dz_c)) @ Matrix.Diagonal((rad_c, rad_c * 0.5, rad_c, 1.0))
            res_cl = bmesh.ops.create_icosphere(bm_e, subdivisions=2, radius=1.0, matrix=m_cl)
            for v in res_cl["verts"]:
                for f in v.link_faces:
                    f.material_index = 0
                    f.smooth = True
    bmesh.ops.recalc_face_normals(bm_e, faces=bm_e.faces)
    bm_e.to_mesh(eye_me)
    bm_e.free()
    eye_me.update()

    vg_head = eyes_obj.vertex_groups.new(name="mixamorig:Head")
    vg_head.add(list(range(len(eye_me.vertices))), 1.0, "REPLACE")

    return body_obj, eyes_obj, ref_morph_data


# ---------------------------------------------------------------------------
# Trim Bare Feet & Build Sleek Minimalist Athletic Trainers (Z = 0.0005m)
# ---------------------------------------------------------------------------

def remove_bare_feet_and_build_sneakers(body_obj, target_arm, mats):
    """
    Trim GNM bare feet cleanly inside the sneaker collar (Z=0.078m, with hidden bottom skirt tapered
    inward) and build anatomically aligned low-profile trainers whose heel counter wraps cleanly behind
    the true Achilles/heel and whose collar weights match body_obj's exact Leg/Foot skinning!
    """
    me = body_obj.data
    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Measure TRUE ankle shaft cross-section ABOVE the flaring instep (Z in [0.088, 0.106])!
    ank_ring = [v.co.copy() for v in bm.verts if v.co.x > 0.01 and 0.088 <= v.co.z <= 0.106]
    if ank_ring:
        x_med = min(p.x for p in ank_ring)
        x_lat = max(p.x for p in ank_ring)
        y_front = min(p.y for p in ank_ring)  # Blender -Y = front (+Z in Three.js)
        y_back = max(p.y for p in ank_ring)   # Blender +Y = back (-Z in Three.js)
        ank_cx = 0.5 * (x_med + x_lat)
        ank_cy = 0.5 * (y_front + y_back)
        ank_rx = max(0.026, 0.5 * (x_lat - x_med))
        ank_ry = max(0.036, 0.5 * (y_back - y_front))
    else:
        ank_cx, ank_cy, ank_rx, ank_ry = 0.075, 0.025, 0.030, 0.047
        y_back = ank_cy + ank_ry

    z_cut = 0.078
    foot_geom = (
        [v for v in bm.verts if v.co.z < 0.13]
        + [e for e in bm.edges if 0.5 * (e.verts[0].co.z + e.verts[1].co.z) < 0.13]
        + [f for f in bm.faces if f.calc_center_median().z < 0.13]
    )
    if foot_geom:
        bmesh.ops.bisect_plane(
            bm, geom=foot_geom, dist=0.0002,
            plane_co=(0.0, 0.0, z_cut), plane_no=(0.0, 0.0, 1.0),
            clear_inner=True, clear_outer=False,
        )
    bm.verts.ensure_lookup_table()

    # Smoothly tuck ONLY the hidden inside-shoe bottom skirt (z in [0.078, 0.090]) 5mm inward toward
    # the ankle centerline so ZERO bare-foot/instep edge can ever poke through the sneaker upper or collar!
    for v in bm.verts:
        if v.co.z < 0.091:
            t_in = 1.0 - smoothstep(z_cut, 0.091, v.co.z)
            sx_v = 1.0 if v.co.x >= 0.0 else -1.0
            cx_v = sx_v * ank_cx
            v.co.x = cx_v + (v.co.x - cx_v) * (1.0 - 0.16 * t_in)
            v.co.y = ank_cy + (v.co.y - ank_cy) * (1.0 - 0.22 * t_in)

    bmesh.update_edit_mesh(me)
    bpy.ops.object.mode_set(mode="OBJECT")
    me.update()

    # Sample body_obj's actual lower-leg/ankle Leg vs Foot vertex weights so the sneaker collar deforms
    # in 100% lockstep with the shin/ankle skin at all dorsiflexion/plantarflexion angles!
    from mathutils.bvhtree import BVHTree

    mw = target_arm.matrix_world
    def b_head(nm):
        pb = target_arm.pose.bones.get(nm) or target_arm.pose.bones.get(nm.replace(":", ""))
        return mw @ pb.head if pb else Vector((0, 0, 0))

    hr_toe_end = b_head("mixamorig:LeftToe_End")
    cx0 = ank_cx
    # Wrap snug athletic heel counter cleanly behind true back of Achilles (+Y in Blender)
    # while preserving exact Mixamo toe length (hr_toe_end.y + 0.025) for box-decline-push-up clearance!
    y_heel = y_back + 0.007
    y_toe = hr_toe_end.y + 0.025

    def build_one_sneaker(side):
        sx = 1.0 if side == "Left" else -1.0
        bm_s = bmesh.new()
        n_u, n_theta = 28, 24

        # Relative normalized coordinate u_ank where ankle centerline sits along [y_heel .. y_toe]
        u_ank = (ank_cy - y_heel) / (y_toe - y_heel)
        u_ank_front = ((ank_cy - ank_ry) - y_heel) / (y_toe - y_heel)

        def foot_profile(u):
            y = y_heel + (y_toe - y_heel) * u
            if u < 0.08:
                t = u / 0.08
                r_end = math.sqrt(max(0.02, 1.0 - (1.0 - t) ** 2))
                w_med = (ank_rx + 0.008) * r_end
                w_lat = (ank_rx + 0.010) * r_end
            elif u > 0.84:
                t = (u - 0.84) / 0.16
                r_end = math.sqrt(max(0.02, 1.0 - t ** 2))
                w_med, w_lat = 0.040 * r_end, 0.043 * r_end
            else:
                base_m = ank_rx + 0.008
                base_l = ank_rx + 0.010
                w_med = base_m + 0.006 * smoothstep(0.32, 0.70, u) - 0.003 * math.exp(-((u - 0.42) / 0.12) ** 2)
                w_lat = base_l + 0.007 * smoothstep(0.28, 0.68, u)

            z_sole = 0.019 - 0.005 * smoothstep(0.22, 0.78, u)
            # Heel cup rises cleanly to cover Achilles; tongue/instep arches to 0.091m covering ankle front!
            if u < u_ank:
                z_top = 0.080 + 0.006 * smoothstep(0.0, u_ank, u)
            elif u < u_ank_front + 0.06:
                z_top = 0.086 + 0.006 * smoothstep(u_ank, u_ank_front + 0.03, u)
            elif u < 0.74:
                z_top = 0.092 - 0.046 * smoothstep(u_ank_front + 0.06, 0.74, u)
            else:
                t_toe = (u - 0.74) / 0.26
                z_top = 0.046 * (1.0 - 0.42 * (t_toe ** 1.35))
            return y, w_med, w_lat, z_sole, z_top

        rings = []
        for iu in range(n_u):
            u = iu / (n_u - 1)
            y, w_med, w_lat, z_sole, z_top = foot_profile(0.012 + u * 0.976)
            # Athletic trainer sole: flat midfoot/heel contact + smooth rear heel rocker bevel (u < 0.22)
            # + forefoot toe spring (u > 0.74) — matches real running shoes & clears angled heel pivots (box-dip)!
            heel_rocker = 0.020 * (((0.20 - u) / 0.20) ** 1.50) if u < 0.20 else 0.0
            toe_spring = 0.0145 * (((u - 0.74) / 0.26) ** 1.75) if u > 0.74 else 0.0
            z_bot = 0.0005 + heel_rocker + toe_spring
            z_sole = max(z_sole, z_bot + 0.007)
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
                    x = sx * (cx0 + (1.0 if sn >= 0 else -1.0) * hw * (1.01 - 0.04 * t_wall))
                    z = z_bot + (z_sole - z_bot) * t_wall
                else:
                    phi = ((-0.08 - cs) / 0.92) * (math.pi * 0.5)
                    hw = w_lat if sn >= 0 else w_med
                    x = sx * (cx0 + (1.0 if sn >= 0 else -1.0) * hw * 0.96 * (math.cos(phi) ** 0.85))
                    z = z_sole + (z_top - z_sole) * (math.sin(phi) ** 0.82)
                ring.append(bm_s.verts.new((x, y, z)))
            rings.append((u, z_sole, ring))

        for iu in range(n_u - 1):
            _, zs0, r0 = rings[iu]
            _, zs1, r1 = rings[iu + 1]
            zs_mid = 0.5 * (zs0 + zs1)
            for it in range(n_theta):
                it2 = (it + 1) % n_theta
                vf = [r0[it], r0[it2], r1[it2], r1[it]] if sx > 0 else [r0[it], r1[it], r1[it2], r0[it2]]
                f = bm_s.faces.new(vf)
                f.material_index = 1 if f.calc_center_median().z <= zs_mid + 0.0020 else 0

        for end_idx, reverse in ((0, sx > 0), (n_u - 1, sx < 0)):
            _, zs_e, r_e = rings[end_idx]
            vc = bm_s.verts.new(sum((v.co for v in r_e), Vector()) / len(r_e))
            for it in range(n_theta):
                it2 = (it + 1) % n_theta
                f = bm_s.faces.new([vc, r_e[it2], r_e[it]] if reverse else [vc, r_e[it], r_e[it2]])
                f.material_index = 1 if f.calc_center_median().z <= zs_e + 0.003 else 0

        # Snug sock-knit trainer collar enclosing the TRUE ankle shaft cleanly (Z = 0.072 -> 0.094m!)
        col_rings = []
        n_col = 24
        for z_c, rx_pad, ry_pad in ((0.070, 0.0075, 0.0075), (0.082, 0.0055, 0.0055), (0.094, 0.0028, 0.0032)):
            cr = []
            for it in range(n_col):
                th = (it / n_col) * 2.0 * math.pi
                dz_dip = 0.0025 * (math.sin(th) ** 2) - 0.0012
                y_col = min(ank_cy + math.sin(th) * (ank_ry + ry_pad), y_heel - 0.002)
                cr.append(bm_s.verts.new((
                    sx * (ank_cx + math.cos(th) * (ank_rx + rx_pad)),
                    y_col,
                    z_c + dz_dip,
                )))
            col_rings.append(cr)
        for ic in range(len(col_rings) - 1):
            r0, r1 = col_rings[ic], col_rings[ic + 1]
            for it in range(n_col):
                it2 = (it + 1) % n_col
                vf = [r0[it], r0[it2], r1[it2], r1[it]] if sx > 0 else [r0[it], r1[it], r1[it2], r0[it2]]
                f = bm_s.faces.new(vf)
                f.material_index = 0
        # Tuck top collar lip slightly inward onto the ankle so no gap ever shows from above!
        top_inner = []
        for it in range(n_col):
            th = (it / n_col) * 2.0 * math.pi
            top_inner.append(bm_s.verts.new((
                sx * (ank_cx + math.cos(th) * (ank_rx - 0.003)),
                ank_cy + math.sin(th) * (ank_ry - 0.003),
                0.088,
            )))
        r_top = col_rings[-1]
        for it in range(n_col):
            it2 = (it + 1) % n_col
            vf = [r_top[it], r_top[it2], top_inner[it2], top_inner[it]] if sx > 0 else [r_top[it], top_inner[it], top_inner[it2], r_top[it2]]
            f = bm_s.faces.new(vf)
            f.material_index = 0

        # Sleek minimal coral heel accent stripe
        for side_dir in (1.0, -1.0):
            stripe_pts = []
            for k in range(7):
                t = k / 6.0
                y_s, wm, wl, zs_s, zt_s = foot_profile(0.22 + t * 0.36)
                hw = wl if side_dir > 0 else wm
                z_s = zs_s + 0.008 + 0.020 * (t ** 1.15)
                phi = math.asin(max(0.0, min(0.95, (z_s - zs_s) / max(zt_s - zs_s, 1e-4))))
                x_surf = sx * (cx0 + side_dir * hw * 0.96 * (math.cos(phi) ** 0.85) + side_dir * 0.0018)
                stripe_pts.append(Vector((x_surf, y_s, z_s)))
            s_rings = []
            for k, sp in enumerate(stripe_pts):
                t = k / (len(stripe_pts) - 1)
                w_rib = 0.0034 * (0.45 + 0.55 * math.sin(max(0.06, min(0.94, t)) * math.pi))
                nx_s = sx * side_dir
                s_rings.append([
                    bm_s.verts.new(sp + Vector((nx_s * 0.0016, 0.0, +w_rib))),
                    bm_s.verts.new(sp + Vector((nx_s * 0.0016, 0.0, -w_rib))),
                    bm_s.verts.new(sp + Vector((-nx_s * 0.0016, 0.0, -w_rib))),
                    bm_s.verts.new(sp + Vector((-nx_s * 0.0016, 0.0, +w_rib))),
                ])
            for k in range(len(s_rings) - 1):
                r0, r1 = s_rings[k], s_rings[k + 1]
                for m in range(4):
                    m2 = (m + 1) % 4
                    f = bm_s.faces.new((r0[m], r0[m2], r1[m2], r1[m]))
                    f.material_index = 2

        for v in bm_s.verts:
            if v.co.z < 0.0005:
                v.co.z = 0.0005

        bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
        shoe_me = bpy.data.meshes.new(f"Sneaker_{side}Mesh")
        bm_s.to_mesh(shoe_me)
        bm_s.free()
        shoe_me.validate(verbose=False)
        for p in shoe_me.polygons:
            p.use_smooth = True
        shoe_me.materials.append(mats["FW_Shoes"])
        shoe_me.materials.append(mats["FW_ShoeSole"])
        shoe_me.materials.append(mats["FW_Accent"])
        shoe_me.update()

        shoe_obj = bpy.data.objects.new(f"Sneaker_{side}", shoe_me)
        bpy.context.scene.collection.objects.link(shoe_obj)

        # Build BVH over body_obj's lower leg on this side to match exact Leg/Foot collar weights!
        vg_body_leg = body_obj.vertex_groups.get(f"mixamorig:{side}Leg")
        body_leg_idx = vg_body_leg.index if vg_body_leg else -1
        b_vs = []
        b_wleg = []
        v_remap = {}
        for bv in body_obj.data.vertices:
            if bv.co.z < 0.16 and bv.co.x * sx > 0.0:
                v_remap[bv.index] = len(b_vs)
                b_vs.append(bv.co.copy())
                wl = 0.0
                for g in bv.groups:
                    if g.group == body_leg_idx:
                        wl = g.weight
                        break
                b_wleg.append(wl)
        b_tris = []
        for bp in body_obj.data.polygons:
            vis = [v_remap.get(vi, -1) for vi in bp.vertices]
            if all(i >= 0 for i in vis):
                for ti in range(1, len(vis) - 1):
                    b_tris.append((vis[0], vis[ti], vis[ti + 1]))
        ank_bvh = BVHTree.FromPolygons(b_vs, b_tris) if b_tris else None

        vg_leg = shoe_obj.vertex_groups.new(name=f"mixamorig:{side}Leg")
        vg_ft = shoe_obj.vertex_groups.new(name=f"mixamorig:{side}Foot")
        vg_toe = shoe_obj.vertex_groups.new(name=f"mixamorig:{side}ToeBase")
        for v in shoe_me.vertices:
            y, z = v.co.y, v.co.z
            # Collar vertices match body_obj's exact Leg/Foot skinning weight so shoe cuff NEVER splits from ankle!
            w_collar_blend = smoothstep(0.060, 0.088, z) * smoothstep(ank_cy - ank_ry - 0.025, ank_cy - ank_ry + 0.010, y)
            w_leg_near = smoothstep(0.068, 0.112, z) * 0.50
            if ank_bvh is not None and w_collar_blend > 1e-4:
                _, _, fidx, _ = ank_bvh.find_nearest(v.co)
                if fidx is not None:
                    i0, i1, i2 = b_tris[fidx]
                    w_leg_near = (b_wleg[i0] + b_wleg[i1] + b_wleg[i2]) / 3.0
            w_leg = w_leg_near * w_collar_blend
            w_toe = smoothstep(-0.068, -0.108, y) * (1.0 - w_leg)
            w_ft = max(0.0, 1.0 - w_leg - w_toe)
            if w_leg > 1e-4:
                vg_leg.add([v.index], w_leg, "REPLACE")
            if w_ft > 1e-4:
                vg_ft.add([v.index], w_ft, "REPLACE")
            if w_toe > 1e-4:
                vg_toe.add([v.index], w_toe, "REPLACE")
        return shoe_obj

    return build_one_sneaker("Left"), build_one_sneaker("Right")


# ---------------------------------------------------------------------------
# Razor-Smooth Athletic Compression Tailoring (No Blown-Out White Marshmallow!)
# ---------------------------------------------------------------------------

def tailor_gnm_athletic_outfit(body_obj, mats, sex="male"):
    """
    Tailor sleek, high-contrast athletic compression apparel directly onto GNM's mesh
    while keeping all UV coordinates smoothly interpolated across bisected edges:
      - Male: Bare sculpted muscular torso + matte obsidian-pine compression training shorts
        with thin coral waistband & side stripe!
      - Female: Sleek matte obsidian-pine racerback athletic sports bra (exposes clavicles,
        deltoids, upper back & toned midriff) + matching compression shorts with thin coral trim!
    """
    me = body_obj.data
    me.materials.clear()
    me.materials.append(mats["FW_Skin"])      # 0
    me.materials.append(mats["FW_Top"])       # 1 (Female racerback sports bra)
    me.materials.append(mats["FW_Shorts"])    # 2 (Obsidian-pine compression shorts)
    me.materials.append(mats["FW_Accent"])    # 3 (Crisp thin coral trim)

    for p in me.polygons:
        p.material_index = 0

    is_fem = (sex == "female")
    z_waist = 0.968 if is_fem else 0.948
    z_wb_mid = z_waist - 0.013
    z_wb_bot = z_waist - 0.028
    z_sh_cuff = 0.728 if is_fem else 0.695
    z_sh_hem = z_sh_cuff - 0.012

    z_bra_bot = 1.158
    z_bra_band = 1.174

    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    def bisect_region(plane_co, plane_no, pred_pt):
        geom = (
            [v for v in bm.verts if pred_pt(v.co)]
            + [e for e in bm.edges if pred_pt(0.5 * (e.verts[0].co + e.verts[1].co))]
            + [f for f in bm.faces if pred_pt(f.calc_center_median())]
        )
        if geom:
            bmesh.ops.bisect_plane(
                bm, geom=geom, dist=0.0002,
                plane_co=plane_co, plane_no=plane_no,
                clear_inner=False, clear_outer=False,
            )

    # 1. Razor-clean horizontal cuts for compression shorts waistband & hem
    horiz_cuts = [
        (z_waist,   0.25),
        (z_wb_mid,  0.25),
        (z_wb_bot,  0.25),
        (z_sh_cuff, 0.24),
        (z_sh_hem,  0.24),
    ]
    if is_fem:
        horiz_cuts.extend([(z_bra_bot, 0.22), (z_bra_band, 0.22)])

    for z_cut, max_ax in horiz_cuts:
        bisect_region(
            (0.0, 0.0, z_cut), (0.0, 0.0, 1.0),
            lambda p, zc=z_cut, mx=max_ax: abs(p.z - zc) < 0.055 and abs(p.x) < mx,
        )

    # 2. Thin sleek outer-thigh coral accent piping
    for y_cut in (-0.008, 0.004):
        bisect_region(
            (0.0, y_cut, 0.80), (0.0, 1.0, 0.0),
            lambda p, yc=y_cut: z_sh_hem - 0.01 <= p.z <= z_wb_bot + 0.01 and abs(p.x) > 0.072 and abs(p.y - yc) < 0.045,
        )

    # 3. Female sleek curved racerback sports bra contour cuts (zero jagged zig-zags!)
    def cut_smooth_contour(fn, pred_edge):
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()
        vals = {v.index: fn(v.co) for v in bm.verts}
        cross_edges = []
        edge_t = {}
        for e in list(bm.edges):
            v0, v1 = e.verts[0], e.verts[1]
            if not pred_edge(0.5 * (v0.co + v1.co)):
                continue
            f0, f1 = vals[v0.index], vals[v1.index]
            if (f0 < -1e-6 and f1 > 1e-6) or (f0 > 1e-6 and f1 < -1e-6):
                cross_edges.append(e)
                edge_t[e] = abs(f0) / (abs(f0) + abs(f1))
        if not cross_edges:
            return
        cut_verts = set()
        for e in cross_edges:
            v0, v1 = e.verts[0], e.verts[1]
            t = edge_t[e]
            p_target = v0.co.lerp(v1.co, t)
            _, new_v = bmesh.utils.edge_split(e, v0, t)
            new_v.co = p_target
            cut_verts.add(new_v)
        bm.faces.ensure_lookup_table()
        for f in list(bm.faces):
            f_cvs = [v for v in f.verts if v in cut_verts]
            if len(f_cvs) == 2:
                try:
                    bmesh.ops.connect_vert_pair(bm, verts=f_cvs)
                except Exception:
                    pass

    def bra_neck_sdf(p):
        rx = 0.088
        w_back = smoothstep(-0.03, +0.04, p.y)
        z_base = 1.298 * (1.0 - w_back) + 1.376 * w_back
        u = min(1.35, abs(p.x) / rx)
        z_rim = z_base + 0.105 * (u * u)
        return p.z - z_rim

    def bra_armhole_sdf(p):
        ax = abs(p.x)
        w_back = smoothstep(-0.02, +0.05, p.y)
        racer_in = 0.036 * w_back * smoothstep(1.19, 1.32, p.z) * (1.0 - smoothstep(1.38, 1.44, p.z))
        t_up = smoothstep(1.19, 1.41, p.z)
        x_lim = (0.188 - 0.072 * (t_up ** 0.78)) - racer_in
        return ax - x_lim

    if is_fem:
        cut_smooth_contour(bra_neck_sdf, lambda p: p.z > 1.24 and abs(p.x) < 0.16)
        cut_smooth_contour(bra_armhole_sdf, lambda p: p.z > z_bra_bot - 0.01 and abs(p.x) > 0.06 and abs(p.x) < 0.23)

    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    for f in bm.faces:
        c = f.calc_center_median()
        ax, y, z = abs(c.x), c.y, c.z
        if z_sh_hem <= z <= z_waist and ax < 0.25:
            if z >= z_wb_mid:
                f.material_index = 3
            elif z_sh_cuff <= z <= z_wb_bot and ax > 0.095 and (-0.008 <= y <= 0.004):
                f.material_index = 3
            else:
                f.material_index = 2
        elif is_fem and z_bra_bot <= z <= 1.46 and ax < 0.22:
            if bra_neck_sdf(c) <= 0.0 and bra_armhole_sdf(c) <= 0.0:
                f.material_index = 3 if z <= z_bra_band else 1
            else:
                f.material_index = 0
        else:
            f.material_index = 0

    # Smooth curved bra neckline/armhole edges slightly for crisp second-skin seams
    bm.normal_update()
    vert_mats = {v.index: set() for v in bm.verts}
    for f in bm.faces:
        for v in f.verts:
            vert_mats[v.index].add(f.material_index)

    if is_fem:
        bra_border = [v for v in bm.verts if 0 in vert_mats[v.index] and 1 in vert_mats[v.index] and v.co.z > z_bra_band]
        if bra_border:
            for _ in range(3):
                bmesh.ops.smooth_vert(bm, verts=bra_border, factor=0.35, use_axis_x=True, use_axis_y=True, use_axis_z=True)

    # Ultra-sleek second-skin compression relief (+1.2 mm — hugs muscle contours, ZERO marshmallow bloat!)
    bm.normal_update()
    for v in bm.verts:
        ms = vert_mats[v.index]
        n = v.normal
        z = v.co.z
        if ms <= {2, 3} and z_sh_hem <= z <= z_waist:
            offset = 0.0018 if (z >= z_wb_bot or z <= z_sh_cuff) else 0.0012
            # Fade inward lateral normal extrusion to 0 near the crotch midline so facing inner-thigh
            # walls never cross x=0 and self-intersect into a Z-fold crease.
            inward_x = (v.co.x * n.x < 0.0) and (abs(v.co.x) < 0.032) and (z < 0.87)
            nx_fac = smoothstep(0.006, 0.032, abs(v.co.x)) if inward_x else 1.0
            v.co += Vector((n.x * nx_fac, n.y, max(0.0, n.z))) * offset
        elif is_fem and ms <= {1, 3} and z >= z_bra_bot:
            v.co += n * 0.0014

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.update_edit_mesh(me)
    bpy.ops.object.mode_set(mode="OBJECT")
    for p in me.polygons:
        p.use_smooth = True
    me.update()


# ---------------------------------------------------------------------------
# Condition Crotch / Perineum Gusset Geometry & Topological Skin Weights
# (Eliminates Squat Between-Legs Spike & Rest-Pose Inner-Thigh Z-Fold!)
# ---------------------------------------------------------------------------

def _smoothstep_np(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def condition_crotch_manifold_np(Pw, adj_list, wH, wL, wR, w_other_sum, wH_floor=0.20):
    """
    Pure-NumPy manifold conditioning in Y-up +Z-front coordinates (X=left, Y=up, Z=front):
      1. Un-crosses any inner-thigh crease vertices pulled across x=0 during lateral hip alignment,
         and applies localized Laplacian relaxation inside the deep crotch crease to unfold
         sub-millimeter Z-folds into a smooth compression-shorts gusset.
      2. Caps the rigid Hips pendulum weight (originally 0.75-0.998 at y≈0.82, 16cm below Hips!)
         down to wH_floor=0.20 along the under-crotch/perineum midline and transfers freed weight
         cleanly to LeftUpLeg/RightUpLeg.
      3. Runs 24 iterations of pure topological 3-channel (Hips, LeftUpLeg, RightUpLeg) graph
         diffusion strictly below the waistband cut (y<=0.908) and above separated inner thighs
         (y>=y_crotch-0.032) so every weight cliff melts away with zero cross-leg bleed.
    Returns (Pw_new, wH_out, wL_out, wR_out, geom_moved_mask, changed_w_mask).
    """
    Pw = Pw.copy()
    P_orig = Pw.copy()
    w_avail = np.clip(1.0 - w_other_sum, 0.0, 1.0)

    c_mask = (
        (np.abs(Pw[:, 0]) < 0.012)
        & (Pw[:, 1] > 0.78)
        & (Pw[:, 1] < 0.86)
        & (Pw[:, 2] > -0.02)
        & (Pw[:, 2] < 0.04)
    )
    y_crotch = float(np.percentile(Pw[c_mask, 1], 80)) if c_mask.any() else 0.825

    # Part A: Un-cross inner-thigh vertices & relax deep crotch Z-fold into clean gusset
    x0, y0, z0 = Pw[:, 0], Pw[:, 1], Pw[:, 2]
    crotch_box = (np.abs(x0) < 0.030) & (y0 > 0.76) & (y0 < 0.87) & (z0 > -0.055) & (z0 < 0.080)
    left_crossed = crotch_box & (wL > wR + 0.08) & (x0 < 0.0020)
    right_crossed = crotch_box & (wR > wL + 0.08) & (x0 > -0.0020)
    Pw[left_crossed, 0] = 0.0020 + 0.35 * np.maximum(0.0, 0.0020 - x0[left_crossed])
    Pw[right_crossed, 0] = -0.0020 - 0.35 * np.maximum(0.0, 0.0020 + x0[right_crossed])

    m_gx = 1.0 - _smoothstep_np(0.014, 0.040, np.abs(P_orig[:, 0]))
    m_gy = _smoothstep_np(0.765, 0.796, P_orig[:, 1]) * (
        1.0 - _smoothstep_np(y_crotch + 0.018, y_crotch + 0.048, P_orig[:, 1])
    )
    m_gz = _smoothstep_np(-0.066, -0.036, P_orig[:, 2]) * (
        1.0 - _smoothstep_np(0.060, 0.088, P_orig[:, 2])
    )
    m_geom = m_gx * m_gy * m_gz
    geom_idx = np.where(m_geom > 1e-4)[0]

    for _ in range(18):
        P_new = Pw.copy()
        for wi in geom_idx:
            nbs = adj_list[wi]
            if not nbs:
                continue
            avg = Pw[nbs].mean(axis=0)
            fac = 0.50 * m_geom[wi]
            P_new[wi] = Pw[wi] * (1.0 - fac) + avg * fac
            if abs(wL[wi] - wR[wi]) < 0.04 and abs(P_orig[wi, 0]) < 0.002:
                P_new[wi, 0] *= 0.15
            elif wL[wi] > wR[wi] + 0.12 and P_new[wi, 0] < 0.0015:
                P_new[wi, 0] = 0.0015
            elif wR[wi] > wL[wi] + 0.12 and P_new[wi, 0] > -0.0015:
                P_new[wi, 0] = -0.0015
        Pw = P_new

    geom_moved = (np.linalg.norm(Pw - P_orig, axis=1) > 1e-6) | (m_geom > 1e-3)

    # Part B: Perineum Hips cap + pure topological 3-channel (Hips, LeftUpLeg, RightUpLeg) diffusion
    x, y, z = Pw[:, 0], Pw[:, 1], Pw[:, 2]
    t_cx = 1.0 - _smoothstep_np(0.018, 0.072, np.abs(x))
    t_cy = 1.0 - _smoothstep_np(y_crotch + 0.012, y_crotch + 0.066, y)
    t_cz_back = _smoothstep_np(-0.072, -0.025, z)
    t_cz_front = 1.0 - _smoothstep_np(0.068, 0.105, z)
    m_perineum = t_cx * t_cy * t_cz_back * t_cz_front

    wH_cap = w_avail * (1.0 - m_perineum * (1.0 - wH_floor))
    wH_new = np.minimum(wH, wH_cap)
    delta_h = np.maximum(0.0, wH - wH_new)

    s_mid = _smoothstep_np(-0.016, +0.016, x)
    w_leg_orig = wL + wR
    s_orig = np.where(w_leg_orig > 1e-4, wL / np.maximum(w_leg_orig, 1e-4), s_mid)
    on_mid = 1.0 - _smoothstep_np(0.008, 0.022, np.abs(x))
    s_xfer = s_orig * (1.0 - on_mid) + s_mid * on_mid

    wL_new = wL + delta_h * s_xfer
    wR_new = wR + delta_h * (1.0 - s_xfer)

    m_sy = _smoothstep_np(y_crotch - 0.032, y_crotch - 0.004, y) * (
        1.0 - _smoothstep_np(0.872, 0.908, y)
    )
    m_sx = 1.0 - _smoothstep_np(0.068, 0.135, np.abs(x))
    m_sz = 0.35 + 0.65 * _smoothstep_np(-0.082, -0.035, z)
    m_smooth = m_sy * m_sx * m_sz
    smooth_idx = np.where(m_smooth > 1e-4)[0]

    W3 = np.stack([wH_new, wL_new, wR_new], axis=1)
    for _ in range(24):
        W3_next = W3.copy()
        for wi in smooth_idx:
            nbs = adj_list[wi]
            if not nbs:
                continue
            avg3 = W3[nbs].mean(axis=0)
            avg_sum = avg3.sum()
            if avg_sum > 1e-6:
                avg3 = avg3 * (w_avail[wi] / avg_sum)
            fac = 0.50 * m_smooth[wi]
            W3_next[wi] = W3[wi] * (1.0 - fac) + avg3 * fac

        soft_cap = w_avail * (1.0 - m_perineum * (1.0 - (wH_floor + 0.03)))
        excess = np.maximum(0.0, W3_next[:, 0] - soft_cap)
        if excess.any():
            W3_next[:, 0] -= excess
            leg_cur = W3_next[:, 1] + W3_next[:, 2]
            frac_l = np.where(leg_cur > 1e-5, W3_next[:, 1] / np.maximum(leg_cur, 1e-5), s_mid)
            W3_next[:, 1] += excess * frac_l
            W3_next[:, 2] += excess * (1.0 - frac_l)

        W3_next = np.maximum(0.0, W3_next)
        s3 = W3_next.sum(axis=1, keepdims=True)
        W3 = np.where(s3 > 1e-8, W3_next * (w_avail[:, None] / np.maximum(s3, 1e-8)), W3_next)

    wH_out, wL_out, wR_out = W3[:, 0], W3[:, 1], W3[:, 2]
    changed_w = (
        (np.abs(wH_out - wH) > 1e-5)
        | (np.abs(wL_out - wL) > 1e-5)
        | (np.abs(wR_out - wR) > 1e-5)
    )
    return Pw, wH_out, wL_out, wR_out, geom_moved, changed_w


def condition_crotch_geometry_and_weights(body_obj, wH_floor=0.20):
    """
    Apply crotch gusset unfolding & topological pelvis-to-thigh skin-weight smoothing directly
    onto Blender's body_obj (converting Blender Z-up -Y-front <-> GLB Y-up +Z-front seamlessly).
    """
    me = body_obj.data
    n_v = len(me.vertices)
    if n_v == 0:
        return

    vg_hips = body_obj.vertex_groups.get("mixamorig:Hips") or body_obj.vertex_groups.new(name="mixamorig:Hips")
    vg_l = body_obj.vertex_groups.get("mixamorig:LeftUpLeg") or body_obj.vertex_groups.new(name="mixamorig:LeftUpLeg")
    vg_r = body_obj.vertex_groups.get("mixamorig:RightUpLeg") or body_obj.vertex_groups.new(name="mixamorig:RightUpLeg")
    gi_h, gi_l, gi_r = vg_hips.index, vg_l.index, vg_r.index

    # Convert Blender (x, y_back, z_up) -> Y-up +Z-front (x, z_up, -y_back)
    Pw = np.empty((n_v, 3), dtype=np.float64)
    wH = np.zeros(n_v, dtype=np.float64)
    wL = np.zeros(n_v, dtype=np.float64)
    wR = np.zeros(n_v, dtype=np.float64)
    w_other_maps = [None] * n_v
    for vi, v in enumerate(me.vertices):
        Pw[vi] = (v.co.x, v.co.z, -v.co.y)
        acc = {}
        for g in v.groups:
            if g.weight > 1e-6:
                acc[g.group] = float(g.weight)
        tot = sum(acc.values())
        if tot > 1e-8:
            for gi in acc:
                acc[gi] /= tot
        wH[vi] = acc.pop(gi_h, 0.0)
        wL[vi] = acc.pop(gi_l, 0.0)
        wR[vi] = acc.pop(gi_r, 0.0)
        w_other_maps[vi] = acc
    w_other_sum = np.array([sum(m.values()) for m in w_other_maps], dtype=np.float64)

    adj = [set() for _ in range(n_v)]
    for poly in me.polygons:
        vs = list(poly.vertices)
        k = len(vs)
        for i in range(k):
            a, b = vs[i], vs[(i + 1) % k]
            if a != b:
                adj[a].add(b)
                adj[b].add(a)
    adj_list = [list(s) for s in adj]

    Pw_new, wH_out, wL_out, wR_out, geom_moved, changed_w = condition_crotch_manifold_np(
        Pw, adj_list, wH, wL, wR, w_other_sum, wH_floor=wH_floor
    )

    # Write back relaxed crotch positions (Y-up +Z-front -> Blender Z-up -Y-front)
    for vi in np.where(geom_moved)[0]:
        me.vertices[int(vi)].co = Vector((float(Pw_new[vi, 0]), float(-Pw_new[vi, 2]), float(Pw_new[vi, 1])))

    # Write back conditioned skin weights (preserving top-4 influences & non-hip/thigh groups)
    vgroups_by_idx = {vg.index: vg for vg in body_obj.vertex_groups}
    for vi in np.where(changed_w)[0]:
        vi_int = int(vi)
        items = list(w_other_maps[vi_int].items())
        if wH_out[vi_int] > 1e-5:
            items.append((gi_h, float(wH_out[vi_int])))
        if wL_out[vi_int] > 1e-5:
            items.append((gi_l, float(wL_out[vi_int])))
        if wR_out[vi_int] > 1e-5:
            items.append((gi_r, float(wR_out[vi_int])))
        items.sort(key=lambda kv: -kv[1])
        items = items[:4]
        tot = sum(wt for _, wt in items)
        if tot < 1e-8:
            items, tot = [(gi_h, 1.0)], 1.0
        keep_gis = {gi for gi, _ in items}
        for gi in (gi_h, gi_l, gi_r):
            if gi not in keep_gis:
                vgroups_by_idx[gi].remove([vi_int])
        for gi, wt in items:
            vgroups_by_idx[gi].add([vi_int], wt / tot, "REPLACE")

    for p in me.polygons:
        p.use_smooth = True
    me.update()
    print(f"  [CrotchFix] Relaxed {int(geom_moved.sum())} verts, conditioned weights on {int(changed_w.sum())} verts")


# ---------------------------------------------------------------------------
# Transfer Smooth GPU Morph Targets (Shredded & Lean) onto Bisected Body Mesh
# ---------------------------------------------------------------------------

def attach_morph_targets(body_obj, ref_morph_data):
    """
    Transfer exact Shredded & Lean vertex deltas from the un-bisected GNM mesh
    onto the bisected body_obj using BVHTree closest-point barycentric interpolation!
    """
    ref_v = ref_morph_data["verts"]
    ref_q = ref_morph_data["quads"]
    d_shr = ref_morph_data["delta_shredded"]
    d_lea = ref_morph_data["delta_lean"]

    # Triangulate reference quads for exact barycentric BVHTree interpolation
    tri_list = []
    for q in ref_q:
        tri_list.append((int(q[0]), int(q[1]), int(q[2])))
        if len(q) == 4:
            tri_list.append((int(q[0]), int(q[2]), int(q[3])))
    ref_v_list = [Vector(p) for p in ref_v]
    bvh = BVHTree.FromPolygons(ref_v_list, tri_list)

    def barycentric(p, a, b, c):
        v0 = b - a
        v1 = c - a
        v2 = p - a
        d00 = v0.dot(v0)
        d01 = v0.dot(v1)
        d11 = v1.dot(v1)
        d20 = v2.dot(v0)
        d21 = v2.dot(v1)
        denom = d00 * d11 - d01 * d01
        if abs(denom) < 1e-12:
            return 1.0, 0.0, 0.0
        v = (d11 * d20 - d01 * d21) / denom
        w = (d00 * d21 - d01 * d20) / denom
        u = 1.0 - v - w
        u = max(0.0, min(1.0, u))
        v = max(0.0, min(1.0, v))
        w = max(0.0, min(1.0, w))
        tot = u + v + w
        return (u / tot, v / tot, w / tot) if tot > 1e-8 else (1.0, 0.0, 0.0)

    me = body_obj.data
    sk_basis = body_obj.shape_key_add(name="Basis", from_mix=False)
    sk_shr = body_obj.shape_key_add(name="Shredded", from_mix=False)
    sk_lea = body_obj.shape_key_add(name="Lean", from_mix=False)

    for vi, v in enumerate(me.vertices):
        loc, _, fidx, _ = bvh.find_nearest(v.co)
        if fidx is not None:
            i0, i1, i2 = tri_list[fidx]
            bu, bv, bw = barycentric(loc, ref_v_list[i0], ref_v_list[i1], ref_v_list[i2])
            ds = bu * d_shr[i0] + bv * d_shr[i1] + bw * d_shr[i2]
            dl = bu * d_lea[i0] + bv * d_lea[i1] + bw * d_lea[i2]
            sk_shr.data[vi].co = v.co + Vector(ds)
            sk_lea.data[vi].co = v.co + Vector(dl)
        else:
            sk_shr.data[vi].co = v.co
            sk_lea.data[vi].co = v.co
    sk_shr.value = 0.0
    sk_lea.value = 0.0
    print(f"  [Morphs] Attached Shredded & Lean GPU shape keys ({len(me.vertices)} verts)")


# ---------------------------------------------------------------------------
# Cozy Sherpa-Fleece Teddy Bear Beanie Hat with Fluffy Teddy Bear Ears!
# ---------------------------------------------------------------------------

def build_teddy_bear_hat(body_obj, eyes_obj, target_arm, mats):
    """
    Build a cozy tailored sherpa-fleece beanie hat with ribbed fold-up cuff, Fieldwork accent tag,
    and plush cloud-tuft fluffy teddy bear ears with soft cream inner cushions!
    Weighted 100% to mixamorig:Head and classified as 'native' via '_Hat_' so muscle highlights
    never tint the hat. Verified 0 hits across all 159 exercises (benches, walls, boards, floor).
    """
    from mathutils.bvhtree import BVHTree

    eye_zs = [v.co.z for v in eyes_obj.data.vertices]
    z_eye = sum(eye_zs) / len(eye_zs) if eye_zs else 1.574

    # Build BVHTree over upper head polygons so the beanie shrinkwraps cleanly with zero clipping
    h_verts = []
    v_map = {}
    for v in body_obj.data.vertices:
        if v.co.z > z_eye - 0.08:
            v_map[v.index] = len(h_verts)
            h_verts.append(v.co.copy())
    h_tris = []
    for p in body_obj.data.polygons:
        vis = [v_map.get(vi, -1) for vi in p.vertices]
        if all(i >= 0 for i in vis):
            for ti in range(1, len(vis) - 1):
                h_tris.append((vis[0], vis[ti], vis[ti + 1]))
    head_bvh = BVHTree.FromPolygons(h_verts, h_tris)

    z_crown = max(p.z for p in h_verts)
    upper_pts = [p for p in h_verts if p.z > z_eye + 0.015]
    y_front = min(p.y for p in upper_pts)  # Blender -Y = front
    y_back = max(p.y for p in upper_pts)   # Blender +Y = back
    y_hc = 0.5 * (y_front + y_back)
    z_hc = z_eye + 0.016
    head_origin = Vector((0.0, y_hc, z_hc))

    def skull_point_along(direction):
        d = direction.normalized()
        loc, _, _, dist = head_bvh.ray_cast(head_origin, d, 0.30)
        if loc is not None and dist > 0.03:
            return loc, dist
        # Fallback smooth ellipsoid if a grazing ray misses
        return head_origin + d * 0.095, 0.095

    def sherpa_fluff(th, ph):
        return (
            0.0017 * math.sin(13.0 * th + 9.0 * ph) * math.cos(17.0 * ph - 7.0 * th)
            + 0.0011 * math.cos(23.0 * th - 15.0 * ph)
            + 0.0007 * math.sin(31.0 * th + 21.0 * ph)
        )

    bm = bmesh.new()

    # 1. Tailored Sherpa-Fleece Beanie Dome (mat 0 = FW_Hat_Fleece)
    # Brim sits high & friendly above brows in front (-Y), dipping cozily over occiput in back (+Y)
    n_th = 44
    n_ph = 16
    dome_rings = []
    crown_loc, crown_d = skull_point_along(Vector((0.0, 0.0, 1.0)))
    crown_v = bm.verts.new(head_origin + Vector((0.0, 0.0, crown_d + 0.0115)))

    for ip in range(1, n_ph + 1):
        u = ip / n_ph
        ring = []
        for it in range(n_th):
            th = (it / n_th) * 2.0 * math.pi
            # sin(th) = -1 at front (-Y forehead), +1 at back (+Y occiput), 0 at sides (temples)
            sn_back = math.sin(th)
            # Maximum polar angle from +Z crown: smaller in front (leaves forehead/brows open!), deeper in back!
            phi_max = (
                1.38
                - 0.24 * max(0.0, -sn_back) ** 1.15   # front forehead: ~65 deg from top -> cleanly above brows!
                + 0.32 * max(0.0, sn_back) ** 1.25    # back occiput: ~97 deg -> wraps snugly over back of head!
                + 0.05 * (math.cos(th) ** 2)          # sides dip gently just above human ears
            )
            ph = u * phi_max
            dir_v = Vector((math.cos(th) * math.sin(ph), math.sin(th) * math.sin(ph), math.cos(ph)))
            _, r_sk = skull_point_along(dir_v)
            # Plush beanie padding (thicker cozy loft at crown, snugger at brim) + sherpa texture
            pad = 0.0085 + 0.0032 * ((1.0 - u) ** 1.4) + sherpa_fluff(th, ph) * (0.45 + 0.55 * math.sin(u * math.pi))
            ring.append(bm.verts.new(head_origin + dir_v * (r_sk + pad)))
        dome_rings.append(ring)

    # Crown fan
    r_first = dome_rings[0]
    for it in range(n_th):
        it2 = (it + 1) % n_th
        f = bm.faces.new((crown_v, r_first[it], r_first[it2]))
        f.material_index = 0
        f.smooth = True

    # Dome quads
    for ir in range(len(dome_rings) - 1):
        r0, r1 = dome_rings[ir], dome_rings[ir + 1]
        for it in range(n_th):
            it2 = (it + 1) % n_th
            f = bm.faces.new((r0[it], r1[it], r1[it2], r0[it2]))
            f.material_index = 0
            f.smooth = True

    # 2. Chunky Ribbed Knit Fold-Up Cuff Band around the lower brim (mat 1 = FW_Hat_Cuff)
    # 88 circumferential segments cleanly resolve 44 crisp 3D vertical knit ribs!
    n_cth = 88
    cuff_profile = [
        # (u_along_dome, extra_radial_out) — tucked inner bottom -> plump rounded ribbed cuff -> tucked top fold!
        (1.015, -0.0030),
        (1.018, +0.0022),
        (0.995, +0.0068),
        (0.940, +0.0082),
        (0.865, +0.0080),
        (0.805, +0.0062),
        (0.778, +0.0018),
        (0.775, -0.0015),
    ]
    cuff_rings = []
    for u_c, r_extra in cuff_profile:
        ring = []
        is_outer = r_extra > 0.0035
        for it in range(n_cth):
            th = (it / n_cth) * 2.0 * math.pi
            sn_back = math.sin(th)
            phi_max = (
                1.38
                - 0.24 * max(0.0, -sn_back) ** 1.15
                + 0.32 * max(0.0, sn_back) ** 1.25
                + 0.05 * (math.cos(th) ** 2)
            )
            ph = u_c * phi_max
            dir_v = Vector((math.cos(th) * math.sin(ph), math.sin(th) * math.sin(ph), math.cos(ph)))
            _, r_sk = skull_point_along(dir_v)
            rib = 0.0020 * math.cos(44.0 * th) if is_outer else 0.0
            base_pad = 0.0085 + 0.0032 * (max(0.0, 1.0 - u_c) ** 1.4)
            ring.append(bm.verts.new(head_origin + dir_v * (r_sk + base_pad + r_extra + rib)))
        cuff_rings.append(ring)

    for ir in range(len(cuff_rings) - 1):
        r0, r1 = cuff_rings[ir], cuff_rings[ir + 1]
        for it in range(n_cth):
            it2 = (it + 1) % n_cth
            f = bm.faces.new((r0[it], r0[it2], r1[it2], r1[it]))
            f.material_index = 1
            f.smooth = True

    # Cute tiny Fieldwork coral woven patch sewn onto the front-left cuff (mat 3 = FW_Accent)
    th_tag = -math.radians(62.0)  # front-left temple (-Y, +X)
    sn_t = math.sin(th_tag)
    phi_tag_max = 1.38 - 0.24 * max(0.0, -sn_t) ** 1.15 + 0.05 * (math.cos(th_tag) ** 2)
    dir_tag = Vector((math.cos(th_tag) * math.sin(0.90 * phi_tag_max), math.sin(th_tag) * math.sin(0.90 * phi_tag_max), math.cos(0.90 * phi_tag_max)))
    _, r_tag = skull_point_along(dir_tag)
    p_tag = head_origin + dir_tag * (r_tag + 0.0185)
    n_tag = dir_tag.normalized()
    t_u = Vector((-math.sin(th_tag), math.cos(th_tag), 0.0)).normalized()
    t_v = n_tag.cross(t_u).normalized()
    m_tag = Matrix((
        (t_u.x * 0.011, t_v.x * 0.0065, n_tag.x * 0.0022, p_tag.x),
        (t_u.y * 0.011, t_v.y * 0.0065, n_tag.y * 0.0022, p_tag.y),
        (t_u.z * 0.011, t_v.z * 0.0065, n_tag.z * 0.0022, p_tag.z),
        (0.0, 0.0, 0.0, 1.0),
    ))
    res_tag = bmesh.ops.create_cube(bm, size=2.0, matrix=m_tag)
    for v in res_tag["verts"]:
        for f in v.link_faces:
            f.material_index = 3
            f.smooth = False

    # 3. SUPER CUTE FLUFFY TEDDY BEAR EARS (Left & Right!)
    # Each ear = plush sherpa rounded cushion + concave cream inner scoop + 18 overlapping cloud-fluff puffs!
    for sx in (1.0, -1.0):
        # Position ear cleanly on upper-side crown (nested into beanie dome, tops around Z=1.716m -> 0 clearance hits!)
        ear_dir_anchor = Vector((sx * 0.62, 0.05, 0.78)).normalized()
        _, r_ear_base = skull_point_along(ear_dir_anchor)
        ear_center = head_origin + ear_dir_anchor * (r_ear_base + 0.023)
        ear_center.y = y_hc + 0.008  # centered neatly front-to-back on crown

        # Local ear frame: tilted outward +-26 deg, pitched gently 8 deg forward so cute inner ears face viewer!
        rot_ear = (
            Matrix.Rotation(sx * math.radians(-26.0), 4, "Y")
            @ Matrix.Rotation(math.radians(-8.0), 4, "X")
            @ Matrix.Rotation(sx * math.radians(-10.0), 4, "Z")
        )
        ear_mat = Matrix.Translation(ear_center) @ rot_ear

        # 3a. Plush rounded outer teddy ear cushion with soft front hollow & sherpa dimpling (mat 0 = FW_Hat_Fleece)
        res_outer = bmesh.ops.create_uvsphere(bm, u_segments=26, v_segments=16, radius=1.0)
        for v in res_outer["verts"]:
            lx, ly, lz = v.co.x, v.co.y, v.co.z
            # Round plump bear-ear proportions (slightly wider at lower-mid, gently flattened front-to-back)
            rx = 0.0325 * (1.0 + 0.06 * max(0.0, -lz))
            rz = 0.0310
            ry = 0.0175
            # Soft sherpa-fluff surface ripples across outer/back shell
            ang_a = math.atan2(lz, lx)
            ang_b = math.asin(max(-1.0, min(1.0, ly)))
            fluff_e = 1.0 + 0.075 * math.sin(9.0 * ang_a + 5.0 * ang_b) * math.cos(7.0 * ang_a - 8.0 * ang_b)
            px = lx * rx * fluff_e
            pz = lz * rz * fluff_e
            py = ly * ry * fluff_e
            # Gently cup the front face (-Y in Blender) so the cream inner ear sits in a cozy recessed pocket!
            r_face = math.hypot(lx, lz - 0.04)
            if ly < 0.0 and r_face < 0.78:
                scoop = (1.0 - (r_face / 0.78) ** 2) ** 1.4
                py += 0.0085 * scoop * abs(ly)
            v.co = ear_mat @ Vector((px, py, pz))
            for f in v.link_faces:
                f.material_index = 0
                f.smooth = True

        # 3b. Fluffy overlapping sherpa cloud-tufts hugging the entire outer rim & back of the ear!
        # Gives an unmistakable fluffy, plush teddy-bear silhouette from every camera angle!
        n_rim_puffs = 15
        for ip in range(n_rim_puffs):
            t_arc = ip / (n_rim_puffs - 1)
            # Sweep around the rounded ear arch from -40 deg to +220 deg
            ang = math.radians(-38.0 + t_arc * 256.0)
            ca, sa = math.cos(ang), math.sin(ang)
            # Subtle organic puff size variation so it looks hand-fluffed, never mechanical!
            p_rad = 0.0102 + 0.0018 * math.sin(ip * 2.3 + sx)
            p_y = 0.0015 * math.cos(ip * 1.9)
            p_loc = Vector((ca * 0.0275, p_y, sa * 0.0265))
            m_puff = (
                ear_mat
                @ Matrix.Translation(p_loc)
                @ Matrix.Diagonal((p_rad * 1.08, p_rad * 0.92, p_rad * 1.04, 1.0))
            )
            res_p = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=m_puff)
            for v in res_p["verts"]:
                for f in v.link_faces:
                    f.material_index = 0
                    f.smooth = True

        # Add 6 soft fluffy back-crown puffs so the back of each teddy ear looks just as plush!
        for ib in range(6):
            ang_b = (ib / 6.0) * 2.0 * math.pi + 0.35
            p_loc = Vector((math.cos(ang_b) * 0.014, +0.0115, math.sin(ang_b) * 0.013))
            p_rad = 0.0105 + 0.0012 * math.sin(ib * 2.7)
            m_puff = ear_mat @ Matrix.Translation(p_loc) @ Matrix.Diagonal((p_rad, p_rad * 0.78, p_rad, 1.0))
            res_p = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=m_puff)
            for v in res_p["verts"]:
                for f in v.link_faces:
                    f.material_index = 0
                    f.smooth = True

        # 3c. Soft Velvet Biscuit-Cream Inner Ear Cushion (mat 2 = FW_Hat_EarInner)
        m_inner = (
            ear_mat
            @ Matrix.Translation(Vector((0.0, -0.0105, 0.0005)))
            @ Matrix.Diagonal((0.0200, 0.0068, 0.0185, 1.0))
        )
        res_in = bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=12, radius=1.0, matrix=m_inner)
        for v in res_in["verts"]:
            for f in v.link_faces:
                f.material_index = 2
                f.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    hat_me = bpy.data.meshes.new("TeddyBear_HatMesh")
    bm.to_mesh(hat_me)
    bm.free()
    hat_me.validate(verbose=False)
    hat_me.materials.append(mats["FW_Hat_Fleece"])    # 0
    hat_me.materials.append(mats["FW_Hat_Cuff"])      # 1
    hat_me.materials.append(mats["FW_Hat_EarInner"])  # 2
    hat_me.materials.append(mats["FW_Accent"])        # 3
    hat_me.update()

    hat_obj = bpy.data.objects.new("TeddyBear_Hat", hat_me)
    bpy.context.scene.collection.objects.link(hat_obj)

    vg_head = hat_obj.vertex_groups.new(name="mixamorig:Head")
    vg_head.add(list(range(len(hat_me.vertices))), 1.0, "REPLACE")
    print(f"  [BearHat] Built TeddyBear_Hat ({len(hat_me.vertices)} verts, z_max={max(v.co.z for v in hat_me.vertices):.4f}m)")
    return hat_obj


# ---------------------------------------------------------------------------
# Cycles CUDA GPU Texture Baking (1K Tangent Normal + 2K AO/Ridge/Edgeflow!)
# ---------------------------------------------------------------------------

def configure_cycles_gpu(samples=24):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.max_bounces = 4
    scene.render.image_settings.file_format = "PNG"
    vt_items = [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items]
    scene.view_settings.view_transform = "AgX" if "AgX" in vt_items else "Standard"
    scene.view_settings.exposure = -0.35

    prefs = bpy.context.preferences.addons["cycles"].preferences
    for b in ("CUDA", "OPTIX"):
        try:
            prefs.compute_device_type = b
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == b]
            if gpus:
                for d in prefs.devices:
                    d.use = (d.type == b)
                scene.cycles.device = "GPU"
                scene.cycles.use_denoising = True
                return
        except Exception:
            pass
    scene.cycles.device = "CPU"


def bake_body_detail_and_normal_maps(body_obj, skin_quad_uvs, bake_dir, prefix, norm_res=1024, detail_res=2048):
    """
    Bake studio-grade tangent-space NormalMap (from Subsurf level 2 smooth high-poly copy)
    and packed RGB DetailMap (R=Cycles Cavity AO, G=Curvature Ridge, B=GNM Quad Edgeflow)
    directly onto GNM's native UDIM 1001 UV map using Cycles CUDA GPU!
    """
    os.makedirs(bake_dir, exist_ok=True)
    configure_cycles_gpu(samples=24)
    scene = bpy.context.scene

    # Hide ALL existing objects (INCLUDING body_obj!) so ZERO coincident geometry overlaps obj_low/obj_high!
    hidden = []
    for o in bpy.data.objects:
        if not o.hide_render:
            o.hide_render = True
            hidden.append(o)

    # Create temporary single-material bake clone + Subsurf level 1 smooth high-poly source
    me_low = body_obj.data.copy()
    obj_low = bpy.data.objects.new(f"{prefix}_BakeLow", me_low)
    scene.collection.objects.link(obj_low)

    me_high = body_obj.data.copy()
    obj_high = bpy.data.objects.new(f"{prefix}_BakeHigh", me_high)
    scene.collection.objects.link(obj_high)
    sub = obj_high.modifiers.new("HighSub", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1

    # 1. Bake 1024x1024 Tangent-Space Normal Map (High -> Low)
    norm_img = bpy.data.images.new(f"{prefix}_Normal", width=norm_res, height=norm_res, alpha=False)
    norm_img.colorspace_settings.name = "Non-Color"

    bake_mat = bpy.data.materials.new(f"{prefix}_BakeMat")
    bake_mat.use_nodes = True
    nt = bake_mat.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf_n = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf_n.outputs["BSDF"], out_n.inputs["Surface"])
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = norm_img
    nt.nodes.active = tex_node
    me_low.materials.clear()
    me_low.materials.append(bake_mat)

    bpy.ops.object.select_all(action="DESELECT")
    obj_high.select_set(True)
    obj_low.select_set(True)
    bpy.context.view_layer.objects.active = obj_low

    scene.cycles.bake_type = "NORMAL"
    scene.render.bake.normal_space = "TANGENT"
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.use_clear = True
    scene.render.bake.cage_extrusion = 0.0018
    scene.render.bake.max_ray_distance = 0.005
    scene.render.bake.margin = 16
    bpy.ops.object.bake(type="NORMAL")

    # Sanitize any tight-crease ray-miss backface hits (behind ears / between fingers) back to flat tangent normal!
    nbuf = np.empty(norm_res * norm_res * 4, dtype=np.float32)
    norm_img.pixels.foreach_get(nbuf)
    n_rgb = nbuf.reshape(norm_res, norm_res, 4)
    bad = n_rgb[:, :, 2] < 0.70
    if bad.any():
        n_rgb[bad, 0] = 0.5
        n_rgb[bad, 1] = 0.5
        n_rgb[bad, 2] = 1.0
        norm_img.pixels.foreach_set(n_rgb.ravel())

    norm_path = os.path.join(bake_dir, f"{prefix}_normal.png")
    norm_img.filepath_raw = norm_path
    norm_img.file_format = "PNG"
    norm_img.save()

    # 2. Bake clean local-radius Cavity AO directly via ShaderNodeAmbientOcclusion -> Emission (EMIT)
    # Hide obj_high completely so obj_low is the SOLE render-visible mesh in the entire scene (ZERO Z-fighting!)
    obj_high.hide_render = True
    ao_img = bpy.data.images.new(f"{prefix}_AO_Raw", width=detail_res, height=detail_res, alpha=False)
    ao_img.colorspace_settings.name = "Non-Color"

    ao_node = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao_node.samples = 16
    ao_node.only_local = True
    ao_node.inputs["Distance"].default_value = 0.14
    emit_node = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(ao_node.outputs["AO"], emit_node.inputs["Color"])
    nt.links.new(emit_node.outputs["Emission"], out_n.inputs["Surface"])

    tex_node.image = ao_img
    nt.nodes.active = tex_node

    bpy.ops.object.select_all(action="DESELECT")
    obj_low.select_set(True)
    bpy.context.view_layer.objects.active = obj_low
    scene.cycles.samples = 16
    scene.cycles.bake_type = "EMIT"
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.use_clear = True
    scene.render.bake.margin = 16
    bpy.ops.object.bake(type="EMIT")

    # Read AO into NumPy, apply gentle 3x3 porcelain smooth (eliminates Monte Carlo grain + shrinks PNG 5x!),
    # then pack R=Cavity AO, G=Curvature Ridge, B=Razor-Sharp GNM Quad Edgeflow!
    ao_buf = np.empty(detail_res * detail_res * 4, dtype=np.float32)
    ao_img.pixels.foreach_get(ao_buf)
    ao_r = ao_buf[0::4].reshape(detail_res, detail_res)
    for _ in range(2):
        p = np.pad(ao_r, 1, mode="edge")
        ao_r = (
            p[:-2, :-2] + 2.0 * p[:-2, 1:-1] + p[:-2, 2:]
            + 2.0 * p[1:-1, :-2] + 4.0 * p[1:-1, 1:-1] + 2.0 * p[1:-1, 2:]
            + p[2:, :-2] + 2.0 * p[2:, 1:-1] + p[2:, 2:]
        ) * (1.0 / 16.0)
    # Sculptural cavity contrast: clean porcelain highlight (1.0) down to rich muscle-groove shadow (0.48)
    t_ao = np.clip((ao_r - 0.18) / (0.97 - 0.18), 0.0, 1.0)
    ao_sculpt = 0.48 + 0.52 * (t_ao * t_ao * (3.0 - 2.0 * t_ao))
    ridge = np.clip((ao_r - 0.55) / 0.42, 0.0, 1.0)
    edgeflow = rasterize_quad_edgeflow_mask(skin_quad_uvs, res=detail_res)

    detail_buf = np.ones(detail_res * detail_res * 4, dtype=np.float32)
    detail_buf[0::4] = ao_sculpt.ravel()
    detail_buf[1::4] = ridge.ravel()
    detail_buf[2::4] = edgeflow.ravel()

    detail_img = bpy.data.images.new(f"{prefix}_Detail", width=detail_res, height=detail_res, alpha=False)
    detail_img.colorspace_settings.name = "Non-Color"
    detail_img.pixels.foreach_set(detail_buf)
    detail_path = os.path.join(bake_dir, f"{prefix}_detail.png")
    detail_img.filepath_raw = detail_path
    detail_img.file_format = "PNG"
    detail_img.save()

    # Clean up temporary bake objects & raw image
    bpy.data.objects.remove(obj_low, do_unlink=True)
    bpy.data.objects.remove(obj_high, do_unlink=True)
    bpy.data.meshes.remove(me_low, do_unlink=True)
    bpy.data.meshes.remove(me_high, do_unlink=True)
    bpy.data.materials.remove(bake_mat, do_unlink=True)
    bpy.data.images.remove(ao_img, do_unlink=True)

    for o in hidden:
        o.hide_render = False

    # Re-load cleanly from saved PNGs so glTF embeds compressed PNG bytes directly!
    bpy.data.images.remove(norm_img, do_unlink=True)
    bpy.data.images.remove(detail_img, do_unlink=True)
    norm_loaded = bpy.data.images.load(norm_path)
    norm_loaded.colorspace_settings.name = "Non-Color"
    norm_loaded.pack()
    detail_loaded = bpy.data.images.load(detail_path)
    detail_loaded.colorspace_settings.name = "Non-Color"
    detail_loaded.pack()
    print(f"  [Bake {prefix}] Normal={os.path.getsize(norm_path)/1024:.0f}KB, Detail(AO+Edgeflow)={os.path.getsize(detail_path)/1024:.0f}KB")
    return norm_loaded, detail_loaded


def bind_and_limit_weights(objs, arm):
    for obj in objs:
        obj.parent = arm
        obj.matrix_parent_inverse = Matrix.Identity(4)
        mod = obj.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm
        mod.use_deform_preserve_volume = True

        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)


# ---------------------------------------------------------------------------
# Build Full-Body GLB (Male or Female)
# ---------------------------------------------------------------------------

def build_body_glb(npz_path, out_glb, sex="male", preview_png=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    arm = load_normalized_human_rig(SRC_GLB, sex=sex)
    mats = create_character_materials(sex=sex)

    body_obj, eyes_obj, ref_morph_data = build_gnm_body_and_eyes(npz_path, arm, mats, sex=sex)
    shoe_l, shoe_r = remove_bare_feet_and_build_sneakers(body_obj, arm, mats)
    tailor_gnm_athletic_outfit(body_obj, mats, sex=sex)
    condition_crotch_geometry_and_weights(body_obj, wH_floor=0.20)

    # Bake 1K Tangent Normal + 2K AO/Ridge/Edgeflow PNGs straight into out_dir (loaded in parallel by Three.js browser
    # renderer while keeping GLBs 100% Node.js GLTFLoader-compatible without embedded image DOM dependencies!)
    import time as _t
    _tb = _t.time()
    bake_dir = os.path.dirname(out_glb)
    norm_img, detail_img = bake_body_detail_and_normal_maps(
        body_obj, ref_morph_data["skin_quad_uvs"], bake_dir, f"gnm_{sex}",
        norm_res=1024, detail_res=2048,
    )
    print(f"  [Timing {sex}] bake={_t.time()-_tb:.1f}s", flush=True)

    # Attach Shredded & Lean GPU morph targets cleanly onto the bisected body mesh!
    attach_morph_targets(body_obj, ref_morph_data)

    # Add cozy sherpa-fleece teddy bear beanie hat with fluffy ears (weighted 100% to mixamorig:Head!)
    hat_obj = build_teddy_bear_hat(body_obj, eyes_obj, arm, mats)

    all_meshes = [body_obj, eyes_obj, hat_obj, shoe_l, shoe_r]
    bind_and_limit_weights(all_meshes, arm)

    all_pts = [v.co for o in all_meshes for v in o.data.vertices]
    xs, ys, zs = [p.x for p in all_pts], [p.y for p in all_pts], [p.z for p in all_pts]
    tot_v = sum(len(o.data.vertices) for o in all_meshes)
    tot_f = sum(len(o.data.polygons) for o in all_meshes)
    print(f"[GNM {sex}] verts={tot_v} polys={tot_f} X=[{min(xs):.3f},{max(xs):.3f}] Y=[{min(ys):.3f},{max(ys):.3f}] Z=[{min(zs):.4f},{max(zs):.4f}]")

    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for o in all_meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm

    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=True,
        export_animations=False,
        export_skins=True,
        export_texcoords=True,
        export_morph=True,
        export_morph_normal=False,
        export_materials="EXPORT",
    )
    sz = os.path.getsize(out_glb)
    print(f"[GNM {sex}] Exported {out_glb} ({sz} bytes / {sz / 1e6:.2f} MB)")

    if preview_png:
        # Wire baked maps into Cycles materials for accurate studio turnaround preview!
        attach_baked_maps_to_material(mats["FW_Skin"], norm_img, detail_img, normal_strength=0.90)
        # Also multiply DetailMap.R (AO) onto FW_Skin Base Color in Cycles preview so preview matches Three.js shader!
        nt = mats["FW_Skin"].node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        tex_d = nt.nodes.get("FW_DetailTex")
        if tex_d:
            sep = nt.nodes.new("ShaderNodeSeparateColor")
            mix_ao = nt.nodes.new("ShaderNodeMix")
            mix_ao.data_type = "RGBA"
            mix_ao.blend_type = "MULTIPLY"
            mix_ao.inputs["Factor"].default_value = 0.85
            mix_ao.inputs["A"].default_value = bsdf.inputs["Base Color"].default_value[:]
            nt.links.new(tex_d.outputs["Color"], sep.inputs["Color"])
            nt.links.new(sep.outputs["Red"], mix_ao.inputs["B"])
            nt.links.new(mix_ao.outputs["Result"], bsdf.inputs["Base Color"])
        render_turnaround_tiles(preview_png, target_z=0.92, label=f"GNM {sex.capitalize()}")


# ---------------------------------------------------------------------------
# Build Articulated 2-Hand Closeup GLB (assets/hand_rig.glb) with Baked AO/Normal
# ---------------------------------------------------------------------------

def build_hands_glb(npz_path, out_glb, preview_png=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    data = np.load(npz_path, allow_pickle=True)

    mat_skin = make_material("FW_HandSkin", "#d2a17e", roughness=0.50, metallic=0.0, specular=0.44, coat=0.02)
    mat_fore = make_material("FW_ForearmMuscle", "#d2a17e", roughness=0.48, metallic=0.0, specular=0.44, coat=0.02)

    all_objs = []
    hand_objs = []
    all_hand_uvs = []
    for side, Side, offset_x in (("right", "Right", -0.14), ("left", "Left", +0.14)):
        verts_b = gnm_to_blender_pts(data[f"{side}_vertices"])
        quads = np.asarray(data[f"{side}_quads"], dtype=np.int32)
        quad_uvs = np.asarray(data[f"{side}_quad_uvs"], dtype=np.float32) if f"{side}_quad_uvs" in data else None
        W = np.asarray(data[f"{side}_weights"], dtype=np.float64)
        J_b = gnm_to_blender_pts(data[f"{side}_joint_positions"])
        is_fore = data[f"{side}_is_forearm"].astype(bool)

        bnames = [f"{Side}ForeArm", f"{Side}Hand"]
        for fn in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
            for seg in (1, 2, 3, 4):
                bnames.append(f"{Side}{fn}{seg}")

        arm_data = bpy.data.armatures.new(f"{Side}HandRigData")
        arm_obj = bpy.data.objects.new(f"{Side}HandRig", arm_data)
        bpy.context.scene.collection.objects.link(arm_obj)
        arm_obj.location = (offset_x, 0.0, 0.0)
        bpy.context.view_layer.objects.active = arm_obj

        bpy.ops.object.mode_set(mode="EDIT")
        eb = arm_data.edit_bones
        created = {}

        def make_b(idx, head_pt, tail_pt, parent_idx=None):
            b = eb.new(bnames[idx])
            b.head = Vector(head_pt)
            d = Vector(tail_pt) - Vector(head_pt)
            b.tail = Vector(tail_pt) if d.length > 1e-4 else Vector(head_pt) + Vector((0, 0, 0.02))
            b.use_connect = False
            if parent_idx is not None:
                b.parent = created[parent_idx]
            created[idx] = b

        make_b(0, J_b[0], J_b[1], None)
        make_b(1, J_b[1], J_b[10], 0)
        for fi in range(5):
            base = 2 + fi * 4
            make_b(base + 0, J_b[base + 0], J_b[base + 1], 1)
            make_b(base + 1, J_b[base + 1], J_b[base + 2], base + 0)
            make_b(base + 2, J_b[base + 2], J_b[base + 3], base + 1)
            tip_dir = J_b[base + 3] - J_b[base + 2]
            tip_dir = tip_dir / max(np.linalg.norm(tip_dir), 1e-5)
            make_b(base + 3, J_b[base + 3], J_b[base + 3] + tip_dir * 0.015, base + 2)
        bpy.ops.object.mode_set(mode="OBJECT")

        me = bpy.data.meshes.new(f"{Side}HandMesh")
        me.from_pydata([tuple(p) for p in verts_b], [], [tuple(int(i) for i in q) for q in quads])
        me.validate(verbose=False)
        if quad_uvs is not None and len(me.polygons) == len(quad_uvs):
            uv_layer = me.uv_layers.new(name="UVMap")
            for pi, poly in enumerate(me.polygons):
                quv = quad_uvs[pi]
                for li, loop_idx in enumerate(poly.loop_indices):
                    uv_layer.data[loop_idx].uv = (float(quv[li, 0]), float(quv[li, 1]))
            all_hand_uvs.append(quad_uvs)

        me.materials.append(mat_skin)
        me.materials.append(mat_fore)
        for p in me.polygons:
            p.material_index = 1 if sum(1 for vi in p.vertices if is_fore[vi]) >= 2 else 0
            p.use_smooth = True

        bm = bmesh.new()
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        orig_n = len(bm.verts)
        b_edges = [e for e in bm.edges if e.is_boundary and (e.verts[0].co.z < -0.05 and e.verts[1].co.z < -0.05)]
        if b_edges:
            b_vs = list({v for e in b_edges for v in e.verts})
            ctr = sum((v.co for v in b_vs), Vector()) / len(b_vs)
            res_ext = bmesh.ops.extrude_edge_only(bm, edges=b_edges)
            ext_vs = [g for g in res_ext["geom"] if isinstance(g, bmesh.types.BMVert)]
            for v in ext_vs:
                v.co = v.co.lerp(ctr + Vector((0.0, 0.0, -0.003)), 0.45)
            cap_v = bm.verts.new(ctr + Vector((0.0, 0.0, -0.004)))
            ext_edges = [g for g in res_ext["geom"] if isinstance(g, bmesh.types.BMEdge) and g.verts[0] in ext_vs and g.verts[1] in ext_vs]
            for e in ext_edges:
                try:
                    f = bm.faces.new((e.verts[0], e.verts[1], cap_v))
                    f.material_index = 1
                    f.smooth = True
                except ValueError:
                    pass
            for g in res_ext["geom"]:
                if isinstance(g, bmesh.types.BMFace):
                    g.material_index = 1
                    g.smooth = True
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        me.update()

        hand_obj = bpy.data.objects.new(f"{Side}HandGeo", me)
        bpy.context.scene.collection.objects.link(hand_obj)
        hand_obj.location = (offset_x, 0.0, 0.0)

        vg_cache = {}
        for vi in range(len(me.vertices)):
            if vi < orig_n:
                row = W[vi]
                items = [(bnames[ji], float(row[ji])) for ji in np.where(row > 1e-4)[0]]
                items.sort(key=lambda x: -x[1])
                items = items[:4]
                tot = sum(w for _, w in items)
                if tot < 1e-6:
                    items, tot = [(bnames[0], 1.0)], 1.0
            else:
                items, tot = [(bnames[0], 1.0)], 1.0
            for bn, w in items:
                vg = vg_cache.get(bn)
                if vg is None:
                    vg = hand_obj.vertex_groups.new(name=bn)
                    vg_cache[bn] = vg
                vg.add([vi], w / tot, "REPLACE")

        hand_obj.parent = arm_obj
        hand_obj.matrix_parent_inverse = arm_obj.matrix_world.inverted()
        mod = hand_obj.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm_obj
        mod.use_deform_preserve_volume = True
        bpy.ops.object.select_all(action="DESELECT")
        hand_obj.select_set(True)
        bpy.context.view_layer.objects.active = hand_obj
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)

        all_objs.extend([arm_obj, hand_obj])
        hand_objs.append(hand_obj)

    # Bake 1024x1024 shared Normal & Cavity AO map across both hands (GNM UVs are non-overlapping L/R!)
    if all_hand_uvs and len(hand_objs) == 2:
        comb_uvs = np.concatenate(all_hand_uvs, axis=0)
        # Bake AO & Normal on RightHandGeo (LeftHand shares symmetric UDIM space cleanly; join temp copy to bake both!)
        bpy.ops.object.select_all(action="DESELECT")
        t0 = hand_objs[0].copy(); t0.data = hand_objs[0].data.copy(); bpy.context.scene.collection.objects.link(t0)
        t1 = hand_objs[1].copy(); t1.data = hand_objs[1].data.copy(); bpy.context.scene.collection.objects.link(t1)
        for m in list(t0.modifiers): t0.modifiers.remove(m)
        for m in list(t1.modifiers): t1.modifiers.remove(m)
        t0.parent = None; t1.parent = None
        t0.location = (-0.14, 0, 0); t1.location = (0.14, 0, 0)
        t0.select_set(True); t1.select_set(True)
        bpy.context.view_layer.objects.active = t0
        bpy.ops.object.join()
        bake_body_detail_and_normal_maps(
            t0, comb_uvs, os.path.dirname(out_glb), "gnm_hands",
            norm_res=1024, detail_res=1024,
        )
        bpy.data.objects.remove(t0, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for o in all_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = all_objs[0]

    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=True,
        export_animations=False,
        export_skins=True,
        export_texcoords=True,
        export_materials="EXPORT",
    )
    sz = os.path.getsize(out_glb)
    print(f"[GNM Hands] Exported {out_glb} ({sz} bytes / {sz / 1024:.1f} KB)")


# ---------------------------------------------------------------------------
# Fast Colab GPU Cycles Tile Renders (Composed in Outer Python)
# ---------------------------------------------------------------------------

def render_turnaround_tiles(out_prefix, target_z=0.90, label=""):
    configure_cycles_gpu(samples=24)
    scene = bpy.context.scene
    look_items = [i.identifier for i in scene.view_settings.bl_rna.properties["look"].enum_items]
    for cand in ("AgX - Punchy", "Medium High Contrast", "High Contrast"):
        if cand in look_items:
            scene.view_settings.look = cand
            break
    scene.view_settings.exposure = -0.75

    for name, energy, size, col, loc in [
        ("Key",  300, 1.2, (1.0, 0.95, 0.88), (2.4, -2.0, 2.5)),
        ("Fill",  75, 2.4, (0.86, 0.92, 1.0), (-2.6, -1.8, 1.5)),
        ("Rim",  270, 1.3, (1.0, 0.98, 0.95), (-1.5, +2.5, 2.2)),
    ]:
        ld = bpy.data.lights.new(name, type="AREA")
        ld.energy, ld.size, ld.color = energy, size, col
        lo = bpy.data.objects.new(name, ld)
        bpy.context.scene.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, target_z)) - lo.location).to_track_quat("-Z", "Y").to_euler()

    world = bpy.data.worlds.new("Studio")
    world.use_nodes = True
    bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs["Color"].default_value = hex_rgba("#ece7de")
        bg.inputs["Strength"].default_value = 0.42
    scene.world = world

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 56
    cam_o = bpy.data.objects.new("Cam", cam_d)
    bpy.context.scene.collection.objects.link(cam_o)
    scene.camera = cam_o
    scene.render.resolution_x = 460
    scene.render.resolution_y = 580

    os.makedirs(os.path.dirname(out_prefix), exist_ok=True)
    shots = [
        ("front", (0.0, -3.20, 0.92), (0, 0, 0.88)),
        ("34",    (1.55, -2.75, 1.00), (0, 0, 0.88)),
        ("back",  (0.0, +3.20, 0.92), (0, 0, 0.88)),
        ("upper", (0.28, -0.95, 1.54), (0, 0, 1.52)),
    ]
    for sname, loc, look in shots:
        cam_o.location = loc
        cam_o.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        outp = f"{out_prefix}_{sname}.png"
        scene.render.filepath = outp
        bpy.ops.render.render(write_still=True)
        print(f"[Preview] Saved {outp}", flush=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--payload-dir", default="/content")
    ap.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "assets"))
    ap.add_argument("--preview-dir", default="")
    ap.add_argument("--only", default="all", choices=["all", "male", "female", "hands"])
    args = ap.parse_args(argv)

    if args.only in ("all", "male"):
        build_body_glb(
            os.path.join(args.payload_dir, "gnm_payload_male.npz"),
            os.path.join(args.out_dir, "human_rig.glb"),
            sex="male",
            preview_png=os.path.join(args.preview_dir, "male") if args.preview_dir else None,
        )
    if args.only in ("all", "female"):
        build_body_glb(
            os.path.join(args.payload_dir, "gnm_payload_female.npz"),
            os.path.join(args.out_dir, "human_rig_female.glb"),
            sex="female",
            preview_png=os.path.join(args.preview_dir, "female") if args.preview_dir else None,
        )
    if args.only in ("all", "hands"):
        build_hands_glb(
            os.path.join(args.payload_dir, "gnm_payload_hands.npz"),
            os.path.join(args.out_dir, "hand_rig.glb"),
        )


if __name__ == "__main__":
    main()
