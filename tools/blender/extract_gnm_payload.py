#!/usr/bin/env python3
"""
Stage 1 (Colab Python): Extract 10/10 sculpted athletic GNM Body v4 geometry,
flat-sole T-pose, native UDIM-1001 quad UVs, exact 64-joint skinning weights,
GPU morph targets (Shredded & Lean), and built-in vertex groups for:
  - Athletic Male  (/content/gnm_payload_male.npz)
  - Athletic Female (/content/gnm_payload_female.npz)
  - Articulated 2-Hand Closeup (/content/gnm_payload_hands.npz)

Runs in ~8 seconds on Colab CPU or GPU using google/GNM (Apache 2.0).
"""

import argparse
import math
import os
import sys
import time
import numpy as np
from scipy.spatial.transform import Rotation

if "/content/GNM" not in sys.path:
    sys.path.insert(0, "/content/GNM")


def rotvec_between(v_from, v_to):
    a = np.asarray(v_from, dtype=np.float64)
    b = np.asarray(v_to, dtype=np.float64)
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na < 1e-8 or nb < 1e-8:
        return np.zeros(3, dtype=np.float64)
    a /= na
    b /= nb
    c = np.cross(a, b)
    d = float(np.clip(np.dot(a, b), -1.0, 1.0))
    nc = np.linalg.norm(c)
    if nc < 1e-8:
        return np.zeros(3, dtype=np.float64)
    return (c / nc) * math.acos(d)


def gaussian(x, mu, sig):
    return np.exp(-0.5 * ((x - mu) / sig) ** 2)


def smoothstep_np(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def compute_vertex_normals(verts, tris):
    v0 = verts[tris[:, 0]]
    v1 = verts[tris[:, 1]]
    v2 = verts[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    vn = np.zeros_like(verts, dtype=np.float64)
    np.add.at(vn, tris[:, 0], fn)
    np.add.at(vn, tris[:, 1], fn)
    np.add.at(vn, tris[:, 2], fn)
    nrm = np.linalg.norm(vn, axis=1, keepdims=True)
    return (vn / np.clip(nrm, 1e-8, None)).astype(np.float64)


def compute_tpose_bone_rotations(gnm, identity):
    """
    Compute exact bone-aligned GNM rotations for a clean flat-sole Mixamo-compatible T-pose:
      - Arms straight along +-X at shoulder height
      - Palms facing strictly -Y (down) with thumbs pointing +Z (front)
      - Legs vertical (removing A-pose lateral splay) with feet counter-rotated dead-flat
    """
    jnames = list(gnm.joint_names)
    jidx = {n: i for i, n in enumerate(jnames)}
    J0 = np.asarray(gnm.joint_positions_bind_pose(identity), dtype=np.float64)

    world_rots = np.zeros((gnm.num_joints, 3), dtype=np.float64)

    for side, sx in [("left", 1.0), ("right", -1.0)]:
        i_arm = jidx[f"{side}_arm"]
        i_elb = jidx[f"{side}_elbow"]
        i_hand = jidx[f"{side}_hand"]
        i_idx1 = jidx[f"{side}_hand_index_1"]
        i_mid1 = jidx[f"{side}_hand_middle_1"]
        i_pnk1 = jidx[f"{side}_hand_pinky_1"]

        # 1. Swing upper arm -> (+-1, 0, 0)
        u_dir = J0[i_elb] - J0[i_arm]
        r_arm = rotvec_between(u_dir, [sx, 0.0, 0.0])
        R_arm = Rotation.from_rotvec(r_arm)
        world_rots[i_arm] = r_arm

        # 2. Swing forearm -> (+-1, 0, 0) + axial pronation/supination so palm faces -Y and thumb faces +Z
        f_after = R_arm.apply(J0[i_hand] - J0[i_elb])
        r_elb_swing = rotvec_between(f_after, [sx, 0.0, 0.0])
        R_elb_w = Rotation.from_rotvec(r_elb_swing) * R_arm

        across_after = R_elb_w.apply(J0[i_idx1] - J0[i_pnk1])
        across_perp = np.array([0.0, across_after[1], across_after[2]], dtype=np.float64)
        r_fore_twist = rotvec_between(across_perp, [0.0, 0.0, 1.0]) if np.linalg.norm(across_perp) > 1e-6 else np.zeros(3)
        R_fore_target = Rotation.from_rotvec(r_fore_twist) * R_elb_w
        R_elb_local = R_arm.inv() * R_fore_target
        world_rots[i_elb] = R_elb_local.as_rotvec()

        # 3. Align hand axis -> (+-1, 0, 0) cleanly
        h_after = R_fore_target.apply(J0[i_mid1] - J0[i_hand])
        r_hand_swing = rotvec_between(h_after, [sx, 0.0, 0.0])
        R_hand_target = Rotation.from_rotvec(r_hand_swing) * R_fore_target
        R_hand_local = R_fore_target.inv() * R_hand_target
        world_rots[i_hand] = R_hand_local.as_rotvec()

        # 4. Straighten fingers gently along (+-1, 0, 0)
        for fname in ("index", "middle", "ring", "pinky"):
            R_par = R_hand_target
            for seg in (1, 2, 3):
                i_cur = jidx[f"{side}_hand_{fname}_{seg}"]
                i_nxt = jidx[f"{side}_hand_{fname}_{seg + 1}"]
                seg_after = R_par.apply(J0[i_nxt] - J0[i_cur])
                r_seg = rotvec_between(seg_after, [sx, 0.0, 0.0])
                R_seg_target = Rotation.from_rotvec(r_seg) * R_par
                world_rots[i_cur] = (R_par.inv() * R_seg_target).as_rotvec()
                R_par = R_seg_target

        # 5. Bring legs vertical and counter-rotate feet so soles stay dead-flat on Y=0
        i_leg = jidx[f"{side}_leg"]
        i_knee = jidx[f"{side}_knee"]
        i_foot = jidx[f"{side}_foot"]

        leg_dir = J0[i_knee] - J0[i_leg]
        r_leg = rotvec_between(leg_dir, [0.0, leg_dir[1], leg_dir[2]])
        R_leg = Rotation.from_rotvec(r_leg)
        world_rots[i_leg] = r_leg

        shin_after = R_leg.apply(J0[i_foot] - J0[i_knee])
        r_knee_delta = rotvec_between(shin_after, [0.0, shin_after[1], shin_after[2]])
        R_shin_target = Rotation.from_rotvec(r_knee_delta) * R_leg
        world_rots[i_knee] = (R_leg.inv() * R_shin_target).as_rotvec()
        world_rots[i_foot] = R_shin_target.inv().as_rotvec()

    bone_rots = np.asarray(
        gnm.world_aligned_to_bone_aligned_rotations(world_rots.astype(np.float32)),
        dtype=np.float32,
    )
    return bone_rots


def apply_anatomical_muscle_sculpt_tpose(verts, tris, J, jidx, sex="male", strength=1.0):
    """
    Precision sculptural athletic anatomy pass directly in GNM Y-up +Z-front T-pose space.
    Refined after visual review of gnm_10of10_proto.png:
      - Straight masculine V-taper (zero hourglass waist pinch on Male!)
      - Silky deltoid-to-bicep/tricep flow (no localized shoulder bump)
      - Organic real-athlete pectorals, 6-pack/obliques, serratus, lats, erectors, quads/VMO & calves
    """
    if abs(strength) < 1e-4:
        return verts.astype(np.float32).copy()

    v = verts.astype(np.float64).copy()
    vn = compute_vertex_normals(v, tris)

    y_hips = float(J[jidx["hips"], 1])
    y_s1 = float(J[jidx["spine_1"], 1])
    y_s2 = float(J[jidx["spine_2"], 1])
    y_s3 = float(J[jidx["spine_3"], 1])
    y_neck = float(J[jidx["neck"], 1])
    p_larm = J[jidx["left_arm"]].astype(np.float64)
    p_lelb = J[jidx["left_elbow"]].astype(np.float64)
    p_lwri = J[jidx["left_hand"]].astype(np.float64)
    p_rarm = J[jidx["right_arm"]].astype(np.float64)
    p_relb = J[jidx["right_elbow"]].astype(np.float64)
    p_rwri = J[jidx["right_hand"]].astype(np.float64)
    p_lleg = J[jidx["left_leg"]].astype(np.float64)
    p_lkne = J[jidx["left_knee"]].astype(np.float64)
    p_lfot = J[jidx["left_foot"]].astype(np.float64)

    x, y, z = v[:, 0], v[:, 1], v[:, 2]
    ax = np.abs(x)
    nx, ny, nz = vn[:, 0], vn[:, 1], vn[:, 2]
    is_male = (sex == "male")
    s = float(strength) * (1.0 if is_male else 0.56)

    disp = np.zeros(len(v), dtype=np.float64)
    y_clav = y_neck - 0.032
    y_pec_bot = y_s3 - 0.015
    y_waist = 0.5 * (y_s1 + y_s2)

    # 1. Clavicles & supraclavicular hollow
    clav_y = y_clav - 0.014 * smoothstep_np(0.02, 0.14, ax)
    clav_ridge = (
        gaussian(y, clav_y, 0.0085)
        * smoothstep_np(0.018, 0.045, ax) * (1.0 - smoothstep_np(0.145, 0.180, ax))
        * smoothstep_np(0.25, 0.72, nz)
    )
    clav_hollow = (
        gaussian(y, clav_y + 0.018, 0.010)
        * smoothstep_np(0.030, 0.060, ax) * (1.0 - smoothstep_np(0.130, 0.165, ax))
        * smoothstep_np(0.25, 0.72, nz)
    )
    disp += (0.0028 * clav_ridge - 0.0024 * clav_hollow) * strength

    # 2. Pectoralis major (organic sculpted athletic chest on Male)
    if is_male:
        pec_y_bot_curve = y_pec_bot + 0.020 * smoothstep_np(0.075, 0.175, ax)
        pec_mask = (
            smoothstep_np(0.014, 0.040, ax) * (1.0 - smoothstep_np(0.150, 0.200, ax))
            * smoothstep_np(pec_y_bot_curve - 0.012, pec_y_bot_curve + 0.024, y)
            * (1.0 - smoothstep_np(y_clav - 0.030, y_clav + 0.008, y))
            * smoothstep_np(0.20, 0.65, nz)
        )
        pec_crease = (
            gaussian(y, pec_y_bot_curve - 0.004, 0.010)
            * smoothstep_np(0.020, 0.045, ax) * (1.0 - smoothstep_np(0.145, 0.185, ax))
            * smoothstep_np(0.22, 0.65, nz)
        )
        sternal_cleft = (
            gaussian(ax, 0.0, 0.013)
            * smoothstep_np(y_pec_bot - 0.008, y_pec_bot + 0.022, y)
            * (1.0 - smoothstep_np(y_clav - 0.022, y_clav, y))
            * smoothstep_np(0.55, 0.88, nz)
        )
        disp += (0.0098 * pec_mask - 0.0036 * pec_crease - 0.0032 * sternal_cleft) * s

    # 3. Silky 3-head deltoids, biceps, horseshoe triceps & climber forearms (in T-pose arms along +-X!)
    for sx_s, sh_j, el_j, wr_j in ((1.0, p_larm, p_lelb, p_lwri), (-1.0, p_rarm, p_relb, p_rwri)):
        u_vec = el_j - sh_j
        u_len = np.linalg.norm(u_vec)
        u_dir = u_vec / max(u_len, 1e-6)
        rel = v - sh_j
        t_arm = np.dot(rel, u_dir) / max(u_len, 1e-6)
        perp = rel - np.outer(t_arm * u_len, u_dir)
        r_arm = np.linalg.norm(perp, axis=1)
        arm_near = (r_arm < 0.115) & (t_arm > -0.18) & (t_arm < 1.04) & (x * sx_s > 0.11)
        if arm_near.any():
            # Smooth athletic deltoid cap flowing naturally into upper arm
            delt_cap = (
                gaussian(t_arm, 0.10, 0.19)
                * smoothstep_np(-0.12, 0.04, t_arm) * (1.0 - smoothstep_np(0.28, 0.46, t_arm))
                * smoothstep_np(-0.20, 0.50, ny + 0.45 * np.abs(nz))
            )
            delt_v = gaussian(t_arm, 0.36, 0.055) * smoothstep_np(0.18, 0.65, ny + 0.35 * np.maximum(0.0, nz))
            # In T-pose (+-X, palm down -Y, thumb front +Z): biceps face +Z/+Y, triceps face -Z/-Y
            bicep = gaussian(t_arm, 0.62, 0.16) * smoothstep_np(0.22, 0.72, np.maximum(0.0, nz) * 0.85 + np.maximum(0.0, ny) * 0.45)
            tricep = gaussian(t_arm, 0.56, 0.17) * smoothstep_np(0.22, 0.72, np.maximum(0.0, -nz) * 0.85 + np.maximum(0.0, -ny) * 0.45)
            lat_groove = gaussian(t_arm, 0.60, 0.18) * gaussian(nz, -0.04, 0.25) * smoothstep_np(0.45, 0.85, np.abs(ny))
            disp += np.where(
                arm_near,
                (0.0094 * delt_cap - 0.0018 * delt_v + 0.0074 * bicep + 0.0068 * tricep - 0.0018 * lat_groove) * s,
                0.0,
            )

        # Climber forearm brachioradialis & flexor fullness (proximal 60% of forearm, tapers cleanly to wrist!)
        f_vec = wr_j - el_j
        f_len = np.linalg.norm(f_vec)
        f_dir = f_vec / max(f_len, 1e-6)
        rel_f = v - el_j
        t_for = np.dot(rel_f, f_dir) / max(f_len, 1e-6)
        r_for = np.linalg.norm(rel_f - np.outer(t_for * f_len, f_dir), axis=1)
        for_near = (r_for < 0.075) & (t_for > 0.02) & (t_for < 0.72) & (x * sx_s > 0.30)
        if for_near.any():
            brachio = gaussian(t_for, 0.26, 0.16) * smoothstep_np(0.10, 0.65, np.maximum(0.0, nz) + 0.4 * np.maximum(0.0, ny))
            ext_ridge = gaussian(t_for, 0.30, 0.16) * smoothstep_np(0.25, 0.75, ny)
            disp += np.where(for_near, (0.0052 * brachio + 0.0030 * ext_ridge) * s, 0.0)

    # Deltopectoral groove
    dp_x = 0.152 if is_male else 0.132
    dp_groove = (
        gaussian(ax, dp_x, 0.015)
        * smoothstep_np(y_pec_bot + 0.01, y_pec_bot + 0.04, y)
        * (1.0 - smoothstep_np(y_clav - 0.01, y_clav + 0.02, y))
        * smoothstep_np(0.25, 0.70, nz)
    )
    disp -= 0.0026 * dp_groove * s

    # 4. Athletic Core (organic 6-pack + solid athletic obliques for straight V-taper on Male!)
    ab_y_lo = y_hips + 0.018
    ab_y_hi = y_pec_bot - 0.018
    ab_band = smoothstep_np(ab_y_lo - 0.015, ab_y_lo + 0.022, y) * (1.0 - smoothstep_np(ab_y_hi - 0.022, ab_y_hi + 0.015, y))
    front_core = smoothstep_np(0.42, 0.82, nz)
    linea_alba = gaussian(ax, 0.0, 0.010) * ab_band * front_core
    semilunaris_x = 0.066 if is_male else 0.056
    semilunaris = gaussian(ax, semilunaris_x, 0.013) * ab_band * smoothstep_np(0.30, 0.75, nz)
    disp -= (0.0026 * linea_alba + 0.0028 * semilunaris) * s

    if is_male:
        ab_h = ab_y_hi - ab_y_lo
        ab_bellies = np.zeros(len(v), dtype=np.float64)
        for frac, sig_y, amp in ((0.78, 0.023, 0.0038), (0.52, 0.023, 0.0042), (0.26, 0.025, 0.0036)):
            ab_bellies += amp * gaussian(y, ab_y_lo + ab_h * frac, sig_y)
        ab_mask = smoothstep_np(0.008, 0.024, ax) * (1.0 - smoothstep_np(0.054, 0.070, ax)) * front_core
        disp += ab_bellies * ab_mask * s

        # Solid lateral obliques filling the waist-pinch gap for a crisp straight masculine V-taper!
        oblique_fill = (
            gaussian(y, y_waist - 0.010, 0.065)
            * smoothstep_np(0.080, 0.120, ax) * (1.0 - smoothstep_np(0.165, 0.210, ax))
            * smoothstep_np(0.35, 0.85, np.abs(nx))
        )
        oblique_v = (
            gaussian(y - (y_hips - 0.022 + 0.52 * (ax - 0.056)), 0.0, 0.013)
            * smoothstep_np(0.048, 0.078, ax) * (1.0 - smoothstep_np(0.118, 0.148, ax))
            * smoothstep_np(0.25, 0.70, nz)
        )
        disp += (0.0068 * oblique_fill - 0.0022 * oblique_v) * s
    else:
        waist_cinch = gaussian(y, y_waist, 0.055) * smoothstep_np(0.06, 0.115, ax) * (1.0 - smoothstep_np(0.155, 0.200, ax))
        disp -= 0.0024 * waist_cinch * strength

    # 5. Back: V-taper lats, upper traps, scapular tone & spinal erectors
    back_mask = smoothstep_np(-0.22, -0.68, nz)
    spine_furrow = (
        gaussian(ax, 0.0, 0.014)
        * smoothstep_np(y_hips + 0.02, y_s1 + 0.02, y)
        * (1.0 - smoothstep_np(y_neck - 0.06, y_neck, y))
        * smoothstep_np(-0.45, -0.85, nz)
    )
    erectors = (
        gaussian(ax, 0.036, 0.019)
        * smoothstep_np(y_hips + 0.02, y_s1 + 0.02, y)
        * (1.0 - smoothstep_np(y_s3, y_s3 + 0.04, y))
        * back_mask
    )
    lat_flare = (
        gaussian(y, y_s3 - 0.025, 0.072)
        * smoothstep_np(0.070, 0.125, ax) * (1.0 - smoothstep_np(0.190, 0.245, ax))
        * smoothstep_np(-0.10, -0.55, nz - 0.40 * np.abs(nx))
    )
    upper_trap = (
        gaussian(y, y_neck - 0.026, 0.032)
        * smoothstep_np(0.028, 0.058, ax) * (1.0 - smoothstep_np(0.125, 0.175, ax))
        * smoothstep_np(-0.15, -0.60, nz)
    )
    disp += (-0.0040 * spine_furrow + 0.0038 * erectors + 0.0088 * lat_flare + 0.0048 * upper_trap) * s

    # 6. Legs: Sweeping Quads + VMO teardrop, sculpted athletic Glutes & Diamond Calves
    y_hip_j = float(p_lleg[1])
    y_kne_j = float(p_lkne[1])
    y_ank_j = float(p_lfot[1])
    leg_len_u = y_hip_j - y_kne_j
    leg_len_l = y_kne_j - y_ank_j

    t_th = (y_hip_j - y) / max(leg_len_u, 0.1)
    in_thigh = (t_th > 0.05) & (t_th < 0.96) & (ax > 0.015) & (ax < 0.22)
    if in_thigh.any():
        hip_cx = float(abs(p_lleg[0]))
        dx_lat = ax - hip_cx
        quad_sweep = gaussian(t_th, 0.48, 0.22) * smoothstep_np(0.15, 0.70, nz + 0.45 * np.maximum(0.0, np.abs(nx))) * smoothstep_np(-0.02, 0.03, dx_lat)
        vmo_teardrop = gaussian(t_th, 0.78, 0.10) * smoothstep_np(0.25, 0.75, nz) * smoothstep_np(0.01, -0.025, dx_lat)
        quad_sep = gaussian(t_th, 0.56, 0.22) * gaussian(dx_lat, 0.024, 0.013) * smoothstep_np(0.45, 0.85, nz)
        hamstring = gaussian(t_th, 0.46, 0.22) * smoothstep_np(0.25, 0.75, -nz)
        disp += np.where(in_thigh, (0.0076 * quad_sweep + 0.0052 * vmo_teardrop - 0.0018 * quad_sep + 0.0040 * hamstring) * s, 0.0)

    # Glutes (keep posterior depth crisp & compact so supine benches & wall poses stay effortless!)
    g_amp = 0.0020 * strength if not is_male else 0.0034 * strength
    glute_lift = gaussian(y, y_hip_j + 0.018, 0.052) * smoothstep_np(0.025, 0.065, ax) * (1.0 - smoothstep_np(0.145, 0.195, ax)) * smoothstep_np(-0.25, -0.75, nz)
    glute_crease = gaussian(y, y_hip_j - 0.070, 0.012) * smoothstep_np(0.020, 0.055, ax) * (1.0 - smoothstep_np(0.13, 0.17, ax)) * smoothstep_np(-0.20, -0.65, nz)
    disp += (g_amp * glute_lift - 0.0028 * glute_crease * strength)

    # Calves (diamond gastrocnemius)
    t_sh = (y_kne_j - y) / max(leg_len_l, 0.1)
    in_shin = (t_sh > 0.08) & (t_sh < 0.72) & (ax > 0.015) & (ax < 0.20)
    if in_shin.any():
        ank_cx = float(abs(p_lfot[0]))
        dx_c = ax - ank_cx
        gastroc = gaussian(t_sh, 0.34, 0.14) * smoothstep_np(0.15, 0.70, -nz)
        gastroc_split = gaussian(t_sh, 0.32, 0.11) * gaussian(dx_c, 0.0, 0.009) * smoothstep_np(0.45, 0.85, -nz)
        disp += np.where(in_shin, (0.0065 * gastroc - 0.0020 * gastroc_split) * s, 0.0)

    v += vn * disp[:, None]
    return v.astype(np.float32)


def build_identity_vector(gnm, sex="male", build="athletic"):
    """
    Build empirically validated GNM Body v4 identity vector.
    All 3 build presets ('lean', 'athletic', 'shredded') share the EXACT SAME skeletal
    parameters per sex so GPU morph targets preserve exact joint alignment!
    """
    id_names = list(gnm.identity_names)
    in_idx = {n: i for i, n in enumerate(id_names)}
    v = np.zeros(gnm.identity_dim, dtype=np.float32)

    # Fixed athletic skeleton per sex (identical across lean/athletic/shredded morphs!)
    if sex == "male":
        v[in_idx["skel_left_arm"]] = +0.055
        v[in_idx["skel_right_arm"]] = +0.055
        v[in_idx["skel_left_shoulder"]] = +0.025
        v[in_idx["skel_right_shoulder"]] = +0.025
    else:
        v[in_idx["skel_left_arm"]] = +0.020
        v[in_idx["skel_right_arm"]] = +0.020

    for b, delta in [
        ("skel_left_foot", +0.025),
        ("skel_right_foot", +0.025),
        ("skel_left_hand", +0.020),
        ("skel_right_hand", +0.020),
    ]:
        if b in in_idx:
            v[in_idx[b]] = delta

    scale = {"lean": 0.65, "athletic": 1.0, "shredded": 1.35}[build]

    if sex == "male":
        v[61 + 0] = -1.25 * (1.25 if build == "lean" else 1.0)
        v[61 + 1] = -2.05              # Strong masculine narrow hips & broad athletic upper torso
        v[61 + 2] = -0.95 * scale      # Broad shoulders, straight masculine V-taper
        v[61 + 4] = +0.70 * scale      # Flat athletic core without hip flare!
        v[61 + 5] = +1.35 * scale      # Bicep/arm & athletic quad fullness
        v[61 + 6] = +1.50 * scale      # Broad delts & chest!
        v[61 + 10] = -1.10 * scale     # Chest pop
        v[61 + 15] = -0.95 * scale     # Flat shredded abdomen
        v[61 + 16] = +1.00 * scale     # Upper pec fullness
        v[61 + 21] = +0.65 * scale
    else:
        v[61 + 0] = -1.40 * (1.22 if build == "lean" else 1.0)
        v[61 + 1] = +0.92              # Sleek athletic sprinter/climber female silhouette (flush wall/bench clearance!)
        v[61 + 2] = -0.80 * scale      # Toned shoulders, natural athletic waist
        v[61 + 4] = +0.55 * scale      # Flat toned core, athletic thighs & glutes
        v[61 + 5] = +0.95 * scale      # Toned arms & legs
        v[61 + 6] = +0.85 * scale      # Crisp shoulders & clavicles
        v[61 + 15] = -0.80 * scale     # Flat athletic midriff
        v[61 + 21] = +0.55 * scale

    return v


def extract_body_payload(gnm, sex, out_npz, label):
    """
    Evaluate GNM Body v4 in clean sculptural T-pose with:
      - Basis = Athletic build + refined anatomical muscle sculpt
      - Morph 1 (vertices_shredded) = Shredded hypertrophy build + deeper sculpt
      - Morph 2 (vertices_lean) = Lean endurance climber build + light sculpt
      - Native GNM quad_uvs (UDIM 1001) preserved for 2K Normal & Cavity AO baking!
    """
    id_ath = build_identity_vector(gnm, sex=sex, build="athletic")
    id_shr = build_identity_vector(gnm, sex=sex, build="shredded")
    id_lea = build_identity_vector(gnm, sex=sex, build="lean")

    # Neutral noble sculptural expression (clean closed lips, Google GNM hero look!)
    expr = np.zeros(gnm.expression_dim, dtype=np.float32)

    bone_rots = compute_tpose_bone_rotations(gnm, id_ath)
    tris_full = np.asarray(gnm.triangles, dtype=np.int32)
    jidx = {n: i for i, n in enumerate(gnm.joint_names)}

    j_mats = np.asarray(
        gnm.get_posed_joint_transforms(
            identity=id_ath,
            rotations=bone_rots,
            translation=np.zeros(3, dtype=np.float32),
        ),
        dtype=np.float32,
    )
    J_tpose = j_mats[:, :3, 3]  # (64, 3)

    v_ath_raw = np.asarray(gnm(identity=id_ath, expression=expr, rotations=bone_rots), dtype=np.float32)
    v_shr_raw = np.asarray(gnm(identity=id_shr, expression=expr, rotations=bone_rots), dtype=np.float32)
    v_lea_raw = np.asarray(gnm(identity=id_lea, expression=expr, rotations=bone_rots), dtype=np.float32)

    v_ath = apply_anatomical_muscle_sculpt_tpose(v_ath_raw, tris_full, J_tpose, jidx, sex=sex, strength=0.92)
    v_shr = apply_anatomical_muscle_sculpt_tpose(v_shr_raw, tris_full, J_tpose, jidx, sex=sex, strength=1.42)
    v_lea = apply_anatomical_muscle_sculpt_tpose(v_lea_raw, tris_full, J_tpose, jidx, sex=sex, strength=0.35)

    # Prune unseen interior mouth geometry (keep skin_exterior + eye_interiors)
    keep_idx = np.sort(gnm.vertex_group_indices("skin_exterior", "eye_interiors")).astype(np.int32)
    keep_mask = np.zeros(gnm.num_vertices, dtype=bool)
    keep_mask[keep_idx] = True

    old_to_new = np.full(gnm.num_vertices, -1, dtype=np.int32)
    old_to_new[keep_idx] = np.arange(len(keep_idx), dtype=np.int32)

    tri_keep = keep_mask[tris_full].all(axis=1)
    tris_pruned = old_to_new[tris_full[tri_keep]]

    quads_full = np.asarray(gnm.quads, dtype=np.int32)
    quad_keep = keep_mask[quads_full].all(axis=1)
    quads_pruned = old_to_new[quads_full[quad_keep]]
    quad_uvs_pruned = np.asarray(gnm.quad_uvs, dtype=np.float32)[quad_keep]  # (Q_p, 4, 2)
    quad_udim_pruned = np.asarray(gnm.quad_udim_tiles, dtype=np.int32)[quad_keep] if hasattr(gnm, "quad_udim_tiles") else np.full(len(quads_pruned), 1001, dtype=np.int32)

    weights_64 = np.asarray(gnm.skinning_weights, dtype=np.float32)[:, keep_idx].T  # (V_p, 64)

    vg_names = [
        "scleras", "irises", "pupils", "left_eye", "right_eye", "eye_interiors",
        "left_brow_region", "right_brow_region", "forehead_region", "ears", "head",
        "feet_bases", "left_hand", "right_hand", "left_forearm", "right_forearm",
        "upper_lip", "lower_lip", "skin_exterior",
    ]
    vg_dict = {}
    for vg in vg_names:
        if vg in gnm.vertex_group_names:
            w = np.asarray(gnm.vertex_group(vg), dtype=np.float32)[keep_idx]
            vg_dict[f"vg_{vg}"] = (w > 0.5).astype(np.uint8)

    print(
        f"[{label}] verts={len(keep_idx)} quads={len(quads_pruned)} "
        f"L_arm_x={J_tpose[jidx['left_arm'],0]:.4f} "
        f"Y=[{v_ath[keep_idx,1].min():.4f},{v_ath[keep_idx,1].max():.4f}] "
        f"UDIM1001_quads={int((quad_udim_pruned == 1001).sum())}"
    )

    np.savez_compressed(
        out_npz,
        vertices=v_ath[keep_idx],
        vertices_shredded=v_shr[keep_idx],
        vertices_lean=v_lea[keep_idx],
        quads=quads_pruned,
        quad_uvs=quad_uvs_pruned,
        quad_udim=quad_udim_pruned,
        triangles=tris_pruned,
        weights_64=weights_64,
        joint_names=np.asarray(list(gnm.joint_names)),
        joint_parents=np.asarray(gnm.joint_parent_indices, dtype=np.int32),
        joint_positions=J_tpose,
        **vg_dict,
    )
    print(f"[{label}] Saved {out_npz} ({os.path.getsize(out_npz)/1e6:.2f} MB)")


def extract_hands_payload(gnm, out_npz):
    """
    Extract sculpted athletic Right & Left forearm + hand slices with native GNM quad UVs
    in canonical closeup frame:
      - Wrist at (0, 0, 0) in each hand's local frame
      - Forearm extends along -Y, fingers extend along +Y
      - Palm faces +Z (toward viewer), thumb points outward (-X Right, +X Left)
    """
    identity = build_identity_vector(gnm, sex="male", build="athletic")
    v_apose = np.asarray(gnm(identity=identity), dtype=np.float32)
    J0 = np.asarray(gnm.joint_positions_bind_pose(identity), dtype=np.float64)
    jnames = list(gnm.joint_names)
    jidx = {n: i for i, n in enumerate(jnames)}
    quads_full = np.asarray(gnm.quads, dtype=np.int32)
    quad_uvs_full = np.asarray(gnm.quad_uvs, dtype=np.float32)
    weights_full = np.asarray(gnm.skinning_weights, dtype=np.float32).T  # (V, 64)

    payload = {}
    for side, sx in [("right", -1.0), ("left", 1.0)]:
        keep_idx = np.sort(gnm.vertex_group_indices(f"{side}_forearm", f"{side}_hand")).astype(np.int32)
        keep_mask = np.zeros(gnm.num_vertices, dtype=bool)
        keep_mask[keep_idx] = True
        q_keep = keep_mask[quads_full].all(axis=1)
        old_to_new = np.full(gnm.num_vertices, -1, dtype=np.int32)
        old_to_new[keep_idx] = np.arange(len(keep_idx), dtype=np.int32)
        quads_s = old_to_new[quads_full[q_keep]]
        quad_uvs_s = quad_uvs_full[q_keep]

        p_wri = J0[jidx[f"{side}_hand"]]
        p_mid1 = J0[jidx[f"{side}_hand_middle_1"]]
        p_idx1 = J0[jidx[f"{side}_hand_index_1"]]
        p_pnk1 = J0[jidx[f"{side}_hand_pinky_1"]]

        y_axis = p_mid1 - p_wri
        y_axis /= np.linalg.norm(y_axis)
        x_raw = (p_idx1 - p_pnk1) * sx
        x_raw = x_raw - y_axis * np.dot(x_raw, y_axis)
        x_raw /= np.linalg.norm(x_raw)
        z_axis = np.cross(x_raw, y_axis)
        z_axis /= np.linalg.norm(z_axis)
        inward_hint = np.array([-sx, 0.0, 0.35], dtype=np.float64)
        if np.dot(z_axis, inward_hint) < 0:
            z_axis = -z_axis
            x_raw = -x_raw

        R = np.stack([x_raw, y_axis, z_axis], axis=0)
        verts_local = ((v_apose[keep_idx].astype(np.float64) - p_wri) @ R.T).astype(np.float32)

        side_joint_names = [f"{side}_elbow", f"{side}_hand"]
        for fn in ("thumb", "index", "middle", "ring", "pinky"):
            for seg in (1, 2, 3, 4):
                side_joint_names.append(f"{side}_hand_{fn}_{seg}")
        side_j_indices = [jidx[n] for n in side_joint_names]

        J_local = ((J0[side_j_indices] - p_wri) @ R.T).astype(np.float32)
        W_sub = weights_full[keep_idx][:, side_j_indices].copy()
        w_sum = W_sub.sum(axis=1, keepdims=True)
        W_sub[:, 0] += np.clip(1.0 - w_sum[:, 0], 0.0, 1.0)
        W_sub /= np.clip(W_sub.sum(axis=1, keepdims=True), 1e-6, None)

        is_forearm = (np.asarray(gnm.vertex_group(f"{side}_forearm"), dtype=np.float32)[keep_idx] > 0.5).astype(np.uint8)
        print(f"[Hand {side}] verts={len(verts_local)} quads={len(quads_s)} elbow={np.round(J_local[0], 3)}")

        payload[f"{side}_vertices"] = verts_local
        payload[f"{side}_quads"] = quads_s
        payload[f"{side}_quad_uvs"] = quad_uvs_s
        payload[f"{side}_weights"] = W_sub.astype(np.float32)
        payload[f"{side}_joint_names"] = np.asarray(side_joint_names)
        payload[f"{side}_joint_positions"] = J_local
        payload[f"{side}_is_forearm"] = is_forearm

    np.savez_compressed(out_npz, **payload)
    print(f"[Hands] Saved {out_npz} ({os.path.getsize(out_npz)/1e6:.2f} MB)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", default="/content")
    args = ap.parse_args()

    t0 = time.time()
    from gnm.shape import gnm_numpy
    gnm = gnm_numpy.GNM.from_remote(
        version=gnm_numpy.GNMMajorVersion.V4,
        variant=gnm_numpy.GNMVariant.BODY,
    )
    print(f"[GNM] Loaded GNM Body v4 in {time.time() - t0:.2f}s")

    os.makedirs(args.out_dir, exist_ok=True)
    extract_body_payload(gnm, "male", os.path.join(args.out_dir, "gnm_payload_male.npz"), "Male")
    extract_body_payload(gnm, "female", os.path.join(args.out_dir, "gnm_payload_female.npz"), "Female")
    extract_hands_payload(gnm, os.path.join(args.out_dir, "gnm_payload_hands.npz"))
    print(f"[GNM] Stage 1 extraction finished in {time.time() - t0:.1f}s!")


if __name__ == "__main__":
    main()
