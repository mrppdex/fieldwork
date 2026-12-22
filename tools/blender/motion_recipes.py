"""
Biomechanical 3D keyframe motion recipes for ALL 149 exercises in motion-ids.txt.

All coordinates in recipes are expressed in viewer3d world units (80 u/m):
  +X right, +Y up (floor Y=0), +Z front toward camera
and converted cleanly to Blender meters via rig_builder.v2b().
"""

import math
from mathutils import Vector
from rig_builder import v2b


def _v_dir(dx, dy, dz):
    """Convert viewer3d direction (dx, dy_up, dz_front) to Blender direction (dx, -dz, dy)."""
    v = Vector((dx, -dz, dy))
    return v.normalized() if v.length > 1e-6 else Vector((0.0, -1.0, 0.0))


def pose(
    pelvis,
    chest,
    handL,
    poleL,
    handR,
    poleR,
    footL,
    poleLegL,
    footR,
    poleLegR,
    front=(0, 0, 1),
    pelvis_front=None,
    pelvis_up=None,
    head_dir=None,
    head_front=None,
    clav_L=None,
    clav_R=None,
    toeL=None,
    toeR=None,
    toeL_dir=None,
    toeR_dir=None,
    prop=None,
    propRot=None,
):
    spec = {
        'pelvis': v2b(*pelvis),
        'chest': v2b(*chest),
        'front': _v_dir(*front),
        'handL': v2b(*handL),
        'poleL': v2b(*poleL),
        'handR': v2b(*handR),
        'poleR': v2b(*poleR),
        'footL': v2b(*footL),
        'poleLegL': v2b(*poleLegL),
        'footR': v2b(*footR),
        'poleLegR': v2b(*poleLegR),
    }
    if pelvis_front is not None:
        spec['pelvis_front'] = _v_dir(*pelvis_front)
    if pelvis_up is not None:
        spec['pelvis_up'] = _v_dir(*pelvis_up)
    if head_dir is not None:
        spec['head_dir'] = _v_dir(*head_dir)
    if head_front is not None:
        spec['head_front'] = _v_dir(*head_front)
    if clav_L is not None:
        spec['clav_L_dir'] = _v_dir(*clav_L)
    if clav_R is not None:
        spec['clav_R_dir'] = _v_dir(*clav_R)
    if toeL is not None:
        spec['toeL'] = v2b(*toeL)
    if toeR is not None:
        spec['toeR'] = v2b(*toeR)
    if toeL_dir is not None:
        spec['toeL_dir'] = _v_dir(*toeL_dir)
    if toeR_dir is not None:
        spec['toeR_dir'] = _v_dir(*toeR_dir)
    if prop is not None:
        spec['prop'] = prop
    if propRot is not None:
        spec['propRot'] = propRot
    return spec


def _rep(a, b, mid=None):
    return [a, mid, b, mid, a] if mid is not None else [a, b, a]


def _pose_changed(a, b):
    for k in ('pelvis', 'chest', 'poleL', 'poleR', 'handL', 'handR', 'footL', 'footR'):
        if (a[k] - b[k]).length > 1e-4:
            return True
    return False


def _lerp_pose_spec(a, b, alpha):
    out = {}
    dir_keys = {
        'front', 'pelvis_front', 'pelvis_up', 'head_dir', 'head_front',
        'clav_L_dir', 'clav_R_dir', 'toeL_dir', 'toeR_dir',
    }
    def _default_dir(spec, k):
        if k == 'head_dir':
            d = spec['chest'] - spec['pelvis']
            return d.normalized() if d.length > 1e-6 else Vector((0.0, 1.0, 0.0))
        if k == 'head_front':
            f = spec['front']
            return f.normalized() if f.length > 1e-6 else Vector((0.0, 0.0, 1.0))
        return None

    for k, va in a.items():
        if k in ('prop', 'propRot'):
            vb = b.get(k, va)
            out[k] = tuple(va[i] + (vb[i] - va[i]) * alpha for i in range(len(va)))
        elif isinstance(va, Vector):
            vb = b.get(k)
            if vb is None:
                vb = _default_dir(b, k)
                if vb is None:
                    vb = va
            v = va.lerp(vb, alpha)
            if k in dir_keys and v.length > 1e-6:
                v = v.normalized()
            out[k] = v
        else:
            out[k] = va
    for k, vb in b.items():
        if k not in a and k in ('head_dir', 'head_front') and isinstance(vb, Vector):
            va = _default_dir(a, k)
            if va is not None:
                v = va.lerp(vb, alpha)
                out[k] = v.normalized() if v.length > 1e-6 else vb
    return out


def _pin_pose_sequence(specs, times=None, still=0, substeps=6):
    """Subdivide moving transitions with IK-solved keyframes so pinned hands stay on the bar."""
    n = len(specs)
    ts = list(times) if times is not None else [i / (n - 1) for i in range(n)]
    out_specs = []
    out_times = []
    out_still = 0
    for i in range(n):
        if i == still:
            out_still = len(out_specs)
        out_specs.append(specs[i])
        out_times.append(ts[i])
        if i + 1 < n and _pose_changed(specs[i], specs[i + 1]):
            for k in range(1, substeps):
                alpha = k / substeps
                out_specs.append(_lerp_pose_spec(specs[i], specs[i + 1], alpha))
                out_times.append(ts[i] + (ts[i + 1] - ts[i]) * alpha)
    return out_specs, out_times, out_still


def _mirror_x_spec(p):
    """Mirror a Blender pose spec across X=0 (swapping L and R limbs)."""
    def mx(v):
        return Vector((-v.x, v.y, v.z))
    out = {
        'pelvis': mx(p['pelvis']),
        'chest': mx(p['chest']),
        'front': mx(p['front']),
        'handL': mx(p['handR']),
        'poleL': mx(p['poleR']),
        'handR': mx(p['handL']),
        'poleR': mx(p['poleL']),
        'footL': mx(p['footR']),
        'poleLegL': mx(p['poleLegR']),
        'footR': mx(p['footL']),
        'poleLegR': mx(p['poleLegL']),
    }
    if 'pelvis_front' in p:
        out['pelvis_front'] = mx(p['pelvis_front'])
    if 'pelvis_up' in p:
        out['pelvis_up'] = mx(p['pelvis_up'])
    if 'head_dir' in p:
        out['head_dir'] = mx(p['head_dir'])
    if 'head_front' in p:
        out['head_front'] = mx(p['head_front'])
    if 'clav_L_dir' in p:
        out['clav_R_dir'] = mx(p['clav_L_dir'])
    if 'clav_R_dir' in p:
        out['clav_L_dir'] = mx(p['clav_R_dir'])
    if 'toeL' in p:
        out['toeR'] = mx(p['toeL'])
    if 'toeR' in p:
        out['toeL'] = mx(p['toeR'])
    if 'toeL_dir' in p:
        out['toeR_dir'] = mx(p['toeL_dir'])
    if 'toeR_dir' in p:
        out['toeL_dir'] = mx(p['toeR_dir'])
    if 'prop' in p:
        px, py, pz = p['prop']
        out['prop'] = (-px, py, pz)
    if 'propRot' in p:
        rx, ry, rz = p['propRot']
        out['propRot'] = (rx, -ry, -rz)
    return out


def _swap_sides_sideview(p):
    """Swap near (L) and far (R) limbs in side view (mirroring Z depth around body)."""
    out = dict(p)
    def mz(v):
        return Vector((v.x, -v.y, v.z))
    out['handL'], out['handR'] = mz(p['handR']), mz(p['handL'])
    out['poleL'], out['poleR'] = mz(p['poleR']), mz(p['poleL'])
    out['footL'], out['footR'] = mz(p['footR']), mz(p['footL'])
    out['poleLegL'], out['poleLegR'] = mz(p['poleLegR']), mz(p['poleLegL'])
    out['front'] = mz(p['front'])
    for k in ('pelvis_front', 'pelvis_up', 'head_dir', 'head_front'):
        if k in p:
            out[k] = mz(p[k])
    for kL, kR in (('toeL', 'toeR'), ('toeL_dir', 'toeR_dir'), ('clav_L_dir', 'clav_R_dir')):
        out.pop(kL, None)
        out.pop(kR, None)
        if kR in p:
            out[kL] = mz(p[kR])
        if kL in p:
            out[kR] = mz(p[kL])
    return out


# ---------------------------------------------------------------------------
# Reusable Biomechanical Pose Builders (viewer3d units: +X right, +Y up, +Z front)
# ---------------------------------------------------------------------------

def stand_front(
    px=0, py=71.5, pz=0, lean_z=0, lean_x=0,
    handL=(-17, 68, 4), poleL=(-24, 92, -6),
    handR=(17, 68, 4), poleR=(24, 92, -6),
    footL=(-10, 4.8, 0), poleLegL=(-12, 38, 22),
    footR=(10, 4.8, 0), poleLegR=(12, 38, 22),
    toeL=None, toeR=None,
    prop=None, propRot=None,
    front=None,
):
    cx = px + lean_x
    cy = py + 43.2
    cz = pz + lean_z
    front_dir = front if front is not None else (0, -lean_z / 43.2, 1)
    return pose(
        (px, py, pz), (cx, cy, cz),
        handL, poleL, handR, poleR,
        footL, poleLegL, footR, poleLegR,
        front=front_dir,
        toeL=toeL or (footL[0], 4.0, footL[2] + 14.4),
        toeR=toeR or (footR[0], 4.0, footR[2] + 14.4),
        prop=prop, propRot=propRot,
    )


def stand_side(
    px=0, py=71.5, pz=0, lean_x=0,
    handL=(3, 68, 15), poleL=(-6, 92, 17),
    handR=(3, 68, -15), poleR=(-6, 92, -17),
    footL=(0, 4.8, 9), poleLegL=(24, 38, 9),
    footR=(0, 4.8, -9), poleLegR=(24, 38, -9),
    toeL=None, toeR=None,
    toeL_dir=(1, -0.05, 0), toeR_dir=(1, -0.05, 0),
    pelvis_front=(1, 0, 0),
):
    cx = px + lean_x
    cy = py + 43.2
    return pose(
        (px, py, pz), (cx, cy, pz),
        handL, poleL, handR, poleR,
        footL, poleLegL, footR, poleLegR,
        front=(1, -lean_x / 60.0, 0),
        pelvis_front=pelvis_front,
        toeL=toeL, toeR=toeR,
        toeL_dir=toeL_dir, toeR_dir=toeR_dir,
    )


def plank_side(
    hip_x=-14, hip_y=42, sh_x=29, sh_y=50,
    handL=(29, 4.5, 14), poleL=(22, 28, 18),
    handR=(29, 4.5, -14), poleR=(22, 28, -18),
    footL=(-76.4, 17.5, 9), poleLegL=(-45, 24, 9),
    footR=(-76.4, 17.5, -9), poleLegR=(-45, 24, -9),
    toeL=(-70.4, 4.2, 9), toeR=(-70.4, 4.2, -9),
    clav_L=None, clav_R=None,
):
    # Ensure exact chest direction from pelvis; front points downward toward floor (-Y) + slight forward
    dx, dy = sh_x - hip_x, sh_y - hip_y
    return pose(
        (hip_x, hip_y, 0), (sh_x, sh_y, 0),
        handL, poleL, handR, poleR,
        footL, poleLegL, footR, poleLegR,
        front=(dy, -dx, 0),
        head_dir=(dx + 12, dy + 8, 0),
        clav_L=clav_L, clav_R=clav_R,
        toeL=toeL, toeR=toeR,
    )


def supine_side(
    hip_x=-8, hip_y=12, sh_x=-51, sh_y=16,
    handL=(-46, 54, 14), poleL=(-48, 34, 16),
    handR=(-46, 54, -14), poleR=(-48, 34, -16),
    footL=(42, 4.8, 9), poleLegL=(20, 42, 10),
    footR=(42, 4.8, -9), poleLegR=(20, 42, -10),
    toeL=(56, 4.0, 9), toeR=(56, 4.0, -9),
):
    dx, dy = sh_x - hip_x, sh_y - hip_y
    return pose(
        (hip_x, hip_y, 0), (sh_x, sh_y, 0),
        handL, poleL, handR, poleR,
        footL, poleLegL, footR, poleLegR,
        front=(dy, -dx, 0),
        head_dir=(dx - 6, dy + 14, 0),
        toeL=toeL, toeR=toeR,
    )


def hang_front(
    handL=(-26, 138, 13), handR=(26, 138, 13),
    sh_y=94, sh_x=0, engage=0.0,
    poleL=(-32, 114, 24), poleR=(32, 114, 24),
    off_floor=True, knee_tuck=0.0,
    pelvis_x=None,
    clav_shrug=0.0,
    clav_shrug_R=None,
    body_z=0.0,
    front_z=1.0,
    ankle_y=4.8,
    foot_z=None,
    toe_z=None,
    head_dir=None,
):
    """
    Beastmaker / pull-up bar hanging posture.
    When front_z < 0 (Beastmaker front-side), anatomical L is +X and R is -X.
    off_floor=True tucks knees back 85-95 deg so ankles/toes stay >= 16 u off floor.
    """
    px = sh_x if pelvis_x is None else pelvis_x
    pelvis_y = sh_y - 43.2 + engage
    chest_y = sh_y + engage
    sx = 1.0 if front_z >= 0 else -1.0  # L side X sign (-1 facing +Z, +1 facing -Z)
    shrug_R = clav_shrug if clav_shrug_R is None else clav_shrug_R
    clav_L = (-15.0 * sx, clav_shrug, 0.0)
    clav_R = (15.0 * sx, shrug_R, 0.0)
    fz_sign = 1.0 if front_z >= 0 else -1.0
    if off_floor:
        ky = pelvis_y - 29.0 + knee_tuck * 10.0
        kz = body_z + fz_sign * (12.0 + knee_tuck * 12.0)
        ay = ky - 3.0 + knee_tuck * 6.0
        az = kz - fz_sign * 28.0
        return pose(
            (px, pelvis_y, body_z), (sh_x, chest_y, body_z),
            handL, poleL, handR, poleR,
            (px - 10 * sx, ay, az), (px - 11 * sx, ky + 6, kz + fz_sign * 20),
            (px + 10 * sx, ay, az), (px + 11 * sx, ky + 6, kz + fz_sign * 20),
            front=(0, 0.05 if fz_sign < 0 else 0.1, fz_sign),
            head_dir=head_dir,
            clav_L=clav_L, clav_R=clav_R,
            toeL=(px - 10 * sx, ay - 8, az - fz_sign * 11),
            toeR=(px + 10 * sx, ay - 8, az - fz_sign * 11),
        )
    else:
        # Feet-assisted hang (board-hang, bm-ramp-hang): toes/ankles softly on floor y=4..5 u
        fz = body_z if foot_z is None else foot_z
        tz = body_z + fz_sign * 14.4 if toe_z is None else toe_z
        return pose(
            (px, pelvis_y, body_z), (sh_x, chest_y, body_z),
            handL, poleL, handR, poleR,
            (px - 10 * sx, ankle_y, fz), (px - 12 * sx, 34, body_z + fz_sign * 26),
            (px + 10 * sx, ankle_y, fz), (px + 12 * sx, 34, body_z + fz_sign * 26),
            front=(0, 0.05, fz_sign),
            head_dir=head_dir,
            clav_L=clav_L, clav_R=clav_R,
            toeL=(px - 10 * sx, 4.0, tz),
            toeR=(px + 10 * sx, 4.0, tz),
        )


def bar_hang(
    handL=(-28, 145, 9), handR=(28, 145, 9),
    sh_y=101.0, sh_x=0.0, engage=0.0, body_z=-4.0,
    poleL=(-32, 122, 22), poleR=(32, 122, 22),
    off_floor=True, knee_tuck=0.0,
    pelvis_x=None,
    clav_shrug=0.0,
    footL=None, footR=None,
    poleLegL=None, poleLegR=None,
    toeL=None, toeR=None,
):
    """Pull-up bar hanging posture facing +Z (front=(0, 0.05, 1))."""
    px = sh_x if pelvis_x is None else pelvis_x
    pelvis_y = sh_y - 43.2 + engage
    chest_y = sh_y + engage
    clav_L = (-15.0, clav_shrug, 0.0)
    clav_R = (15.0, clav_shrug, 0.0)
    if footL is not None and footR is not None:
        return pose(
            (px, pelvis_y, body_z), (sh_x, chest_y, body_z),
            handL, poleL, handR, poleR,
            footL, poleLegL or (px - 10.5, 42.0, body_z + 24.0),
            footR, poleLegR or (px + 10.5, 42.0, body_z + 24.0),
            front=(0, 0.05, 1),
            clav_L=clav_L, clav_R=clav_R,
            toeL=toeL or (footL[0], footL[1] - 3.0, footL[2] + 14.1),
            toeR=toeR or (footR[0], footR[1] - 3.0, footR[2] + 14.1),
        )
    if off_floor:
        ky = pelvis_y - 29.0 + knee_tuck * 12.0
        kz = body_z + 16.0 + knee_tuck * 16.0
        ay = ky - 3.0 + knee_tuck * 6.0
        az = kz - 32.0
        return pose(
            (px, pelvis_y, body_z), (sh_x, chest_y, body_z),
            handL, poleL, handR, poleR,
            (px - 10, ay, az), (px - 11, ky + 6, kz + 20),
            (px + 10, ay, az), (px + 11, ky + 6, kz + 20),
            front=(0, 0.05, 1),
            clav_L=clav_L, clav_R=clav_R,
            toeL=(px - 10, ay - 8, az - 11),
            toeR=(px + 10, ay - 8, az - 11),
        )
    return pose(
        (px, pelvis_y, body_z), (sh_x, chest_y, body_z),
        handL, poleL, handR, poleR,
        (px - 10, 4.8, body_z), (px - 12, 34, body_z + 26),
        (px + 10, 4.8, body_z), (px + 12, 34, body_z + 26),
        front=(0, 0.05, 1),
        clav_L=clav_L, clav_R=clav_R,
        toeL=(px - 10, 4.0, body_z + 14.4),
        toeR=(px + 10, 4.0, body_z + 14.4),
    )


def build_all_recipes():
    """Return dict mapping all 94 exercise IDs to recipe dicts."""
    R = {}

    def add(
        ex_id, *rest,
        seconds=2.8, times=None, key_times=None, once=False,
        view='side', surface='none', still=0, alternate=None,
        sample_count=33, gripDetail=None, fingers=False,
    ):
        if len(rest) == 2:
            label, frames = rest
        elif len(rest) == 1:
            frames = rest[0]
            label = 'Child’s pose' if ex_id == 'childs-pose' else ex_id.replace('-', ' ')
        else:
            raise TypeError(f'add({ex_id}) expected (frames) or (label, frames)')
        R[ex_id] = {
            'id': ex_id,
            'label': label,
            'frames': frames,
            'alternate': alternate,
            'seconds': seconds,
            'times': times,
            'key_times': key_times,
            'once': once,
            'view': view,
            'surface': surface,
            'still': still,
            'sample_count': sample_count,
            'gripDetail': gripDetail,
            'fingers': fingers,
        }

    # =========================================================================
    # GROUP 1: BEASTMAKER & BOARD HANGS (16 exercises)
    # =========================================================================

    # 1. board-hang (feet-assisted large-edge)
    bh_a = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=102, engage=0.0, poleL=(32, 120, 22), poleR=(-32, 120, 22), off_floor=False, clav_shrug=1.2, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    bh_b = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=105, engage=1.8, poleL=(32, 120, 22), poleR=(-32, 120, 22), off_floor=False, clav_shrug=-1.5, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('board-hang', 'board hang', _rep(bh_a, bh_b),
        seconds=4.5, view='front', surface='board', still=1,
        gripDetail={'holdType': 'large-edge', 'fingerCurl': [0.65, 0.70, 0.70, 0.55], 'thumbPos': 'side', 'wristAngle': 0})

    # 2. bm-ramp-hang (feet-assisted progressive 40->60->80%, closed loop, toes planted flat on floor as heels rise lightly)
    rmp0 = hang_front((28, 149, 14.8), (-28, 149, 14.8), sh_y=113.5, engage=0.0, poleL=(34, 128, 21), poleR=(-34, 128, 21), off_floor=False, ankle_y=4.8, foot_z=22.5, toe_z=8.1, clav_shrug=1.5, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rmp1 = hang_front((28, 149, 14.8), (-28, 149, 14.8), sh_y=109.5, engage=0.8, poleL=(34, 126, 21), poleR=(-34, 126, 21), off_floor=False, ankle_y=6.6, foot_z=23.0, toe_z=8.8, clav_shrug=0.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rmp2 = hang_front((28, 149, 14.8), (-28, 149, 14.8), sh_y=107.0, engage=1.5, poleL=(34, 124, 21), poleR=(-34, 124, 21), off_floor=False, ankle_y=8.4, foot_z=23.5, toe_z=9.8, clav_shrug=-0.8, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rmp3 = hang_front((28, 149, 14.8), (-28, 149, 14.8), sh_y=105.5, engage=2.2, poleL=(34, 123, 21), poleR=(-34, 123, 21), off_floor=False, ankle_y=9.6, foot_z=23.8, toe_z=10.6, clav_shrug=-1.5, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rmp_seq, rmp_times, rmp_still = _pin_pose_sequence(
        [rmp0, rmp1, rmp2, rmp3, rmp3, rmp2, rmp1, rmp0],
        times=[0.0, 0.22, 0.44, 0.66, 0.76, 0.84, 0.92, 1.0],
        still=3,
        substeps=4,
    )
    add('bm-ramp-hang', 'bm ramp hang', rmp_seq,
        seconds=4.6, times=rmp_times, key_times=rmp_times, view='front', surface='board', still=rmp_still, sample_count=41,
        gripDetail={'holdType': 'deep-edge', 'fingerCurl': [0.60, 0.65, 0.65, 0.50], 'thumbPos': 'side', 'wristAngle': 0})

    # 3. bm-max-hang (off-floor, half-crimp, strong scapular pack)
    mh0 = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=96.5, engage=0.0, poleL=(32, 118, 22), poleR=(-32, 118, 22), off_floor=True, knee_tuck=0.2, clav_shrug=1.5, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    mh1 = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=100.5, engage=2.4, poleL=(32, 118, 22), poleR=(-32, 118, 22), off_floor=True, knee_tuck=0.3, clav_shrug=-2.2, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-max-hang', 'bm max hang', [mh0, mh1, mh1, mh0],
        seconds=3.8, times=[0.0, 0.25, 0.75, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'large-edge', 'fingerCurl': [0.78, 0.82, 0.82, 0.68], 'thumbPos': 'tucked', 'wristAngle': -5})

    # 3b. bm-rfd-pull (NEW: relaxed dead hang -> explosive fast RFD snap pull -> 3s peak-force hold -> crisp de-load)
    rfd_lo = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=95.5, engage=0.0, poleL=(31, 118, 22), poleR=(-31, 118, 22), off_floor=True, knee_tuck=0.08, clav_shrug=2.4, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rfd_hi = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=111.5, engage=2.6, poleL=(34, 118, 22), poleR=(-34, 118, 22), off_floor=True, knee_tuck=0.50, clav_shrug=-2.5, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rfd_seq, rfd_times, rfd_still = _pin_pose_sequence(
        [rfd_lo, rfd_lo, rfd_hi, rfd_hi, rfd_lo, rfd_lo],
        times=[0.0, 0.14, 0.22, 0.72, 0.84, 1.0],
        still=2,
        substeps=4,
    )
    add('bm-rfd-pull', 'bm rfd pull', rfd_seq,
        seconds=4.5, times=rfd_times, key_times=rfd_times, view='front', surface='board', still=rfd_still, sample_count=41,
        gripDetail={'holdType': 'large-edge', 'fingerCurl': [0.80, 0.85, 0.85, 0.70], 'thumbPos': 'tucked', 'wristAngle': -6})

    # 4. bm-density-hang (NEW: off-floor continuous submaximal deep-edge hang)
    dh0 = hang_front((28, 149, 14.8), (-28, 149, 14.8), sh_y=106, engage=0.4, poleL=(33, 124, 22), poleR=(-33, 124, 22), off_floor=True, knee_tuck=0.1, clav_shrug=0.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    dh1 = hang_front((28, 149, 14.8), (-28, 149, 14.8), sh_y=108, engage=1.8, poleL=(33, 124, 22), poleR=(-33, 124, 22), off_floor=True, knee_tuck=0.15, clav_shrug=-1.5, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-density-hang', 'bm density hang', [dh0, dh1, dh0],
        seconds=4.8, times=[0.0, 0.5, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'deep-edge', 'fingerCurl': [0.55, 0.60, 0.60, 0.48], 'thumbPos': 'relaxed', 'wristAngle': 0})

    # 5. bm-repeaters (7:3 on/off duty cycle: strong packed hang -> full relaxed de-load keeping feet >= 8u off floor)
    rp_hi = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=105.0, engage=2.4, poleL=(33, 118, 22), poleR=(-33, 118, 22), off_floor=True, knee_tuck=0.40, clav_shrug=-2.2, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rp_lo = hang_front((26, 142, 14.8), (-26, 142, 14.8), sh_y=95.5, engage=0.0, poleL=(31, 118, 22), poleR=(-31, 118, 22), off_floor=True, knee_tuck=0.08, clav_shrug=2.4, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    rp_seq, rp_times, rp_still = _pin_pose_sequence(
        [rp_lo, rp_hi, rp_hi, rp_lo, rp_lo],
        times=[0.0, 0.08, 0.68, 0.75, 1.0],
        still=1,
        substeps=4,
    )
    add('bm-repeaters', 'bm repeaters', rp_seq,
        seconds=5.0, times=rp_times, key_times=rp_times, view='front', surface='board', still=rp_still, sample_count=41,
        gripDetail={'holdType': 'large-edge', 'fingerCurl': [0.75, 0.80, 0.80, 0.65], 'thumbPos': 'tucked', 'wristAngle': -4})

    # 6. bm-min-edge (off-floor, small-edge, tighter knee tuck, strict half-crimp)
    me0 = hang_front((24, 136, 14.8), (-24, 136, 14.8), sh_y=92, engage=0.4, poleL=(30, 114, 22), poleR=(-30, 114, 22), off_floor=True, knee_tuck=0.45, clav_shrug=1.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    me1 = hang_front((24, 136, 14.8), (-24, 136, 14.8), sh_y=96, engage=2.5, poleL=(30, 114, 22), poleR=(-30, 114, 22), off_floor=True, knee_tuck=0.55, clav_shrug=-2.2, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-min-edge', 'bm min edge', [me0, me1, me1, me0],
        seconds=4.2, times=[0.0, 0.25, 0.75, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'small-edge', 'fingerCurl': [0.88, 0.90, 0.90, 0.78], 'thumbPos': 'tucked', 'wristAngle': -8})

    # 7. bm-pocket (off-floor, middle-two pocket)
    pk0 = hang_front((16, 142, 14.8), (-16, 142, 14.8), sh_y=97, engage=0.3, off_floor=True, knee_tuck=0.25, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    pk1 = hang_front((16, 142, 14.8), (-16, 142, 14.8), sh_y=101, engage=2.2, off_floor=True, knee_tuck=0.30, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-pocket', 'bm pocket', [pk0, pk1, pk1, pk0],
        seconds=4.4, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'middle-two-pocket', 'fingerCurl': [0.15, 0.78, 0.78, 0.15], 'thumbPos': 'tucked', 'wristAngle': -3})

    # 8. bm-3f-drag (off-floor, 3-finger open drag)
    d30 = hang_front((14, 142, 14.8), (-14, 142, 14.8), sh_y=97, engage=0.0, off_floor=True, knee_tuck=0.20, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    d31 = hang_front((14, 142, 14.8), (-14, 142, 14.8), sh_y=100.5, engage=2.0, off_floor=True, knee_tuck=0.25, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-3f-drag', 'bm 3f drag', [d30, d31, d31, d30],
        seconds=4.1, times=[0.0, 0.26, 0.74, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'three-finger-pocket', 'fingerCurl': [0.35, 0.38, 0.38, 0.10], 'thumbPos': 'relaxed', 'wristAngle': 5})

    # 9. bm-sloper-hang (off-floor, wide flared elbows, extended wrist)
    sl0 = hang_front((28, 154, 15.0), (-28, 154, 15.0), sh_y=112.5, engage=0.2, off_floor=True, knee_tuck=0.25, poleL=(46, 130, 20), poleR=(-46, 130, 20), body_z=23.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    sl1 = hang_front((28, 154, 15.0), (-28, 154, 15.0), sh_y=115.5, engage=2.4, off_floor=True, knee_tuck=0.35, poleL=(48, 132, 20), poleR=(-48, 132, 20), body_z=23.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-sloper-hang', 'bm sloper hang', [sl0, sl1, sl1, sl0],
        seconds=3.9, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'sloper', 'fingerCurl': [0.16, 0.16, 0.16, 0.16], 'thumbPos': 'open', 'wristAngle': -24})

    # 10. bm-front2-pocket (off-floor, index+middle, tucked elbows)
    f20 = hang_front((18, 149, 14.8), (-18, 149, 14.8), sh_y=104, engage=0.2, off_floor=True, knee_tuck=0.25, poleL=(26, 124, 22), poleR=(-26, 124, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    f21 = hang_front((18, 149, 14.8), (-18, 149, 14.8), sh_y=108, engage=2.2, off_floor=True, knee_tuck=0.30, poleL=(26, 124, 22), poleR=(-26, 124, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-front2-pocket', 'bm front2 pocket', [f20, f21, f21, f20],
        seconds=3.7, times=[0.0, 0.25, 0.75, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'front-two-pocket', 'fingerCurl': [0.74, 0.76, 0.12, 0.10], 'thumbPos': 'tucked', 'wristAngle': -4})

    # 11. bm-shallow-pocket (off-floor, shallow bottom pockets, high knee tuck)
    sp0 = hang_front((16, 136, 14.8), (-16, 136, 14.8), sh_y=92, engage=0.2, off_floor=True, knee_tuck=0.45, poleL=(24, 116, 22), poleR=(-24, 116, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    sp1 = hang_front((16, 136, 14.8), (-16, 136, 14.8), sh_y=96, engage=2.0, off_floor=True, knee_tuck=0.55, poleL=(24, 116, 22), poleR=(-24, 116, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-shallow-pocket', 'bm shallow pocket', [sp0, sp1, sp1, sp0],
        seconds=4.0, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'shallow-two-pocket', 'fingerCurl': [0.15, 0.72, 0.72, 0.15], 'thumbPos': 'tucked', 'wristAngle': -6})

    # 12. bm-offset-hang (off-floor, asymmetric high edge L + low edge R, near-straight active hang, alternate)
    of0 = hang_front((28, 145, 14.8), (-28, 136, 14.8), sh_y=100.5, sh_x=-2, pelvis_x=-2, engage=0.0, off_floor=True, knee_tuck=0.30, poleL=(34, 122, 22), poleR=(-32, 116, 22), clav_shrug=1.5, clav_shrug_R=-1.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    of1 = hang_front((28, 145, 14.8), (-28, 136, 14.8), sh_y=103.0, sh_x=-3, pelvis_x=-3, engage=1.8, off_floor=True, knee_tuck=0.35, poleL=(34, 124, 22), poleR=(-32, 118, 22), clav_shrug=0.5, clav_shrug_R=-2.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    of_seq = [of0, of1, of1, of0]
    add('bm-offset-hang', 'bm offset hang', of_seq, alternate=[_mirror_x_spec(p) for p in of_seq],
        seconds=4.3, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'offset-pair', 'fingerCurl': [0.80, 0.84, 0.84, 0.70], 'thumbPos': 'tucked', 'wristAngle': -5})

    # 13. bm-one-arm-hang (off-floor, active near-straight working arm + free arm relaxed at side, alternate)
    oa0 = hang_front((0, 142, 14.8), (-22, 58, 22.0), sh_y=99.0, sh_x=-2, pelvis_x=-1, engage=0.0, off_floor=True, knee_tuck=0.30, poleL=(14, 120, 22), poleR=(-26, 78, 24), clav_shrug=-1.0, clav_shrug_R=0.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    oa1 = hang_front((0, 142, 14.8), (-22, 61, 22.0), sh_y=102.0, sh_x=-2, pelvis_x=-1, engage=2.0, off_floor=True, knee_tuck=0.38, poleL=(14, 122, 22), poleR=(-26, 81, 24), clav_shrug=-2.0, clav_shrug_R=0.0, body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    oa_seq = [oa0, oa1, oa1, oa0]
    add('bm-one-arm-hang', 'bm one arm hang', oa_seq, alternate=[_mirror_x_spec(p) for p in oa_seq],
        seconds=4.5, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'center-edge', 'fingerCurl': [0.82, 0.85, 0.85, 0.72], 'thumbPos': 'tucked', 'wristAngle': -4})

    # 14. bm-mono-hang (off-floor, middle-finger mono, controlled load)
    mn0 = hang_front((16, 142, 14.8), (-16, 142, 14.8), sh_y=97, engage=0.2, off_floor=True, knee_tuck=0.3, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    mn1 = hang_front((16, 142, 14.8), (-16, 142, 14.8), sh_y=100.5, engage=1.8, off_floor=True, knee_tuck=0.35, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-mono-hang', 'bm mono hang', [mn0, mn1, mn1, mn0],
        seconds=4.8, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'mono-pocket', 'fingerCurl': [0.10, 0.42, 0.10, 0.10], 'thumbPos': 'relaxed', 'wristAngle': 3})

    # 15. bm-back2-pocket (off-floor, back-two ring+pinky/mid+ring open drag)
    b20 = hang_front((14, 142, 14.8), (-14, 142, 14.8), sh_y=97, engage=0.2, off_floor=True, knee_tuck=0.3, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    b21 = hang_front((14, 142, 14.8), (-14, 142, 14.8), sh_y=101, engage=2.1, off_floor=True, knee_tuck=0.35, poleL=(24, 120, 22), poleR=(-24, 120, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-back2-pocket', 'bm back2 pocket', [b20, b21, b21, b20],
        seconds=4.2, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'back-two-pocket', 'fingerCurl': [0.10, 0.45, 0.65, 0.65], 'thumbPos': 'relaxed', 'wristAngle': 2})

    # 16. bm-center-edge (off-floor, narrow two-hand center edge, elbows forward)
    ce0 = hang_front((9, 142, 14.8), (-9, 142, 14.8), sh_y=97, engage=0.2, off_floor=True, knee_tuck=0.3, poleL=(22, 122, 22), poleR=(-22, 122, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    ce1 = hang_front((9, 142, 14.8), (-9, 142, 14.8), sh_y=102, engage=2.4, off_floor=True, knee_tuck=0.35, poleL=(22, 124, 22), poleR=(-22, 124, 22), body_z=22.5, front_z=-1.0, head_dir=(0, 1, 0.14))
    add('bm-center-edge', 'bm center edge', [ce0, ce1, ce1, ce0],
        seconds=3.8, times=[0.0, 0.28, 0.72, 1.0], view='front', surface='board', still=1,
        gripDetail={'holdType': 'center-top-edge', 'fingerCurl': [0.74, 0.78, 0.78, 0.64], 'thumbPos': 'tucked', 'wristAngle': -2})

    # =========================================================================
    # GROUP 2: PULL-UP BAR & DIP BAR (9 exercises)
    # =========================================================================

    # 17. scapular-pull-up (step_box below at y<=19, straight arms <=12 deg bend, clav_shrug depression)
    spu0 = bar_hang(
        (-28, 145, 9), (28, 145, 9),
        sh_y=95.8, engage=0.0, body_z=6.0,
        poleL=(-32, 122, 20), poleR=(32, 122, 20),
        clav_shrug=3.2,
        footL=(-10, 26.5, 6.0), poleLegL=(-10.5, 44.0, 34.0),
        footR=(10, 26.5, 6.0), poleLegR=(10.5, 44.0, 34.0),
        toeL=(-10, 19.8, 18.7), toeR=(10, 19.8, 18.7),
    )
    spu1 = bar_hang(
        (-28, 145, 9), (28, 145, 9),
        sh_y=101.2, engage=0.0, body_z=6.0,
        poleL=(-32, 122, 20), poleR=(32, 122, 20),
        clav_shrug=-2.2,
        footL=(-10, 26.5, 6.0), poleLegL=(-10.5, 44.0, 34.0),
        footR=(10, 26.5, 6.0), poleLegR=(10.5, 44.0, 34.0),
        toeL=(-10, 19.8, 18.7), toeR=(10, 19.8, 18.7),
    )
    add('scapular-pull-up', 'scapular pull up', _rep(spu0, spu1),
        seconds=2.9, view='front', surface='bar', still=1)

    # 18. strict-pull-up (true straight dead hang -> chin clearly clears bar y=145 -> controlled lower, head safely behind bar)
    pu_lo = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=100.8, engage=0.0, body_z=-1.5, off_floor=True, knee_tuck=0.14, poleL=(-32, 122, 22), poleR=(32, 122, 22))
    pu_mid = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=121.0, engage=1.4, body_z=-4.0, off_floor=True, knee_tuck=0.25, poleL=(-34, 114, 24), poleR=(34, 114, 24))
    pu_hi = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=142.5, engage=2.4, body_z=-4.5, off_floor=True, knee_tuck=0.32, poleL=(-28, 110, 20), poleR=(28, 110, 20))
    pu_seq, pu_times, pu_still = _pin_pose_sequence(
        [pu_lo, pu_mid, pu_hi, pu_hi, pu_mid, pu_lo],
        times=[0.0, 0.18, 0.38, 0.50, 0.72, 1.0],
        still=2,
        substeps=4,
    )
    add('strict-pull-up', 'strict pull up', pu_seq,
        seconds=4.6, times=pu_times, key_times=pu_times,
        view='front', surface='bar', still=pu_still, sample_count=21)

    # 19. recruitment-pull (2s dead-stop straight hang -> explosive chest-to-bar -> 1s pause -> 3s eccentric, head clear of bar)
    rc_lo = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=101.4, engage=0.0, body_z=-1.5, off_floor=True, knee_tuck=0.14, poleL=(-32, 122, 22), poleR=(32, 122, 22))
    rc_hi = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=147.5, engage=2.8, body_z=-4.8, off_floor=True, knee_tuck=0.40, poleL=(-28, 110, 16), poleR=(28, 110, 16))
    rc_seq, rc_times, rc_still = _pin_pose_sequence(
        [rc_lo, rc_lo, rc_hi, rc_hi, rc_lo],
        times=[0.0, 0.25, 0.40, 0.55, 1.0],
        still=2,
        substeps=8,
    )
    add('recruitment-pull', 'recruitment pull', rc_seq,
        seconds=6.5, times=rc_times, key_times=rc_times,
        view='front', surface='bar', still=rc_still, sample_count=21)

    # 20. lock-off-pull-up (pull chin over bar -> strict 90 deg elbow lock-off plateau -> full dead hang)
    lk_90 = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=124.5, engage=1.8, body_z=-4.5, off_floor=True, knee_tuck=0.28, poleL=(-32, 114, 24), poleR=(32, 114, 24))
    lk_seq, lk_times, lk_still = _pin_pose_sequence(
        [pu_lo, pu_mid, pu_hi, lk_90, lk_90, pu_lo],
        times=[0.0, 0.12, 0.22, 0.38, 0.68, 1.0],
        still=3,
        substeps=8,
    )
    add('lock-off-pull-up', 'lock off pull up', lk_seq,
        seconds=5.6, times=lk_times, key_times=lk_times,
        view='front', surface='bar', still=lk_still, sample_count=21)

    # 21. frenchies (3-stop lock-off ladder: top chin-over-bar, 90 deg, 120 deg interior)
    fr_120 = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=114.5, engage=1.2, body_z=-4.0, off_floor=True, knee_tuck=0.20, poleL=(-33, 116, 22), poleR=(33, 116, 22))
    fr_seq, fr_times, fr_still = _pin_pose_sequence(
        [pu_lo, pu_mid, pu_hi, pu_hi, lk_90, lk_90, fr_120, fr_120, pu_lo],
        times=[0.0, 0.08, 0.15, 0.33, 0.43, 0.61, 0.71, 0.89, 1.0],
        still=4,
        substeps=6,
    )
    add('frenchies', 'frenchies', fr_seq,
        seconds=7.0, times=fr_times, key_times=fr_times,
        view='front', surface='bar', still=fr_still, sample_count=25)

    # 22. hanging-knee-to-bar (straight dead hang -> posterior pelvic curl raising knees/shins right up to bar y~140)
    hkt_lo = pose(
        (0, 56.5, 4.0), (0, 99.7, 4.0),
        (-26, 145, 9), (-30, 122, 18),
        (26, 145, 9), (30, 122, 18),
        (-10, 12.6, 2), (-10, 36, 24),
        (10, 12.6, 2), (10, 36, 24),
        front=(0.0, 0.0, 1.0),
        toeL=(-10, 8, 16), toeR=(10, 8, 16),
    )
    hkt_mid = pose(
        (0, 76.0, 21.0), (0, 105.0, -10.5),
        (-26, 145, 9), (-30, 124, 6),
        (26, 145, 9), (30, 124, 6),
        (-10, 60, 42), (-10, 98, 60),
        (10, 60, 42), (10, 98, 60),
        front=(0.0, 0.75, 0.66),
        pelvis_front=(0.0, 0.75, 0.66),
        toeL=(-10, 64, 55), toeR=(10, 64, 55),
    )
    hkt_hi = pose(
        (0, 110.0, 26.0), (0, 108.0, -17.0),
        (-26, 145, 9), (-30, 124, -4),
        (26, 145, 9), (30, 124, -4),
        (-10, 114, 38), (-10, 152, 8),
        (10, 114, 38), (10, 152, 8),
        front=(0.0, 0.99, 0.10),
        pelvis_front=(0.0, 0.99, 0.10),
        toeL=(-10, 118, 52), toeR=(10, 118, 52),
    )
    hkt_seq, hkt_times, hkt_still = _pin_pose_sequence(
        [hkt_lo, hkt_mid, hkt_hi, hkt_hi, hkt_mid, hkt_lo, hkt_lo],
        times=[0.0, 0.18, 0.40, 0.56, 0.78, 0.96, 1.0],
        still=2,
        substeps=10,
    )
    add('hanging-knee-to-bar', 'hanging knee to bar', hkt_seq,
        seconds=3.4, times=hkt_times, key_times=hkt_times,
        view='oblique', surface='bar', still=hkt_still, sample_count=61)

    # 23. bar-dip (parallel bars at x=±22, y=100, running along Z; centered torso, top lockout >=165 deg, bottom shoulders < elbows, elbows cleanly behind/over bars never inside ribcage)
    dip_hi = pose(
        (0, 104.5, 0.0), (0, 147.7, 0.0),
        (-22, 100, 0), (-26, 124, -14),
        (22, 100, 0), (26, 124, -14),
        (-10, 64, -12), (-10, 84, 8),
        (10, 64, -12), (10, 84, 8),
        front=(0, 0, 1),
        toeL=(-10, 54, -24), toeR=(10, 54, -24),
    )
    dip_lo = pose(
        (0, 75.5, 9.0), (0, 116.5, 22.5),
        (-22, 100, 0), (-24, 136, -8),
        (22, 100, 0), (24, 136, -8),
        (-10, 40, -10), (-10, 56, 18),
        (10, 40, -10), (10, 56, 18),
        front=(0, -0.30, 0.95),
        toeL=(-10, 30, -20), toeR=(10, 30, -20),
    )
    dip_seq, dip_times, dip_still = _pin_pose_sequence(_rep(dip_hi, dip_lo), still=1, substeps=8)
    add('bar-dip', 'bar dip', dip_seq,
        seconds=3.2, times=dip_times, key_times=dip_times,
        view='front', surface='bar', still=dip_still, sample_count=19)

    # 24. archer-pull-up (wide grip, circular arc keeps opposite arm >=166.5 deg straight and head behind bar)
    ap_lo = bar_hang((-40, 145, 9), (40, 145, 9), sh_y=106.36, sh_x=0.0, body_z=-4.0, off_floor=True, knee_tuck=0.25, poleL=(-44, 124, 22), poleR=(44, 130, 18))
    ap_q1 = bar_hang((-40, 145, 9), (40, 145, 9), sh_y=111.30, sh_x=-6.34, body_z=-4.0, off_floor=True, knee_tuck=0.28, poleL=(-42, 120, 22), poleR=(44, 130, 18))
    ap_q2 = bar_hang((-40, 145, 9), (40, 145, 9), sh_y=117.26, sh_x=-11.72, body_z=-4.0, off_floor=True, knee_tuck=0.31, poleL=(-40, 118, 22), poleR=(44, 130, 18))
    ap_q3 = bar_hang((-40, 145, 9), (40, 145, 9), sh_y=124.07, sh_x=-15.99, body_z=-4.0, off_floor=True, knee_tuck=0.33, poleL=(-39, 118, 22), poleR=(44, 130, 18))
    ap_hiL = bar_hang((-40, 145, 9), (40, 145, 9), sh_y=131.52, sh_x=-19.00, body_z=-4.0, off_floor=True, knee_tuck=0.35, poleL=(-38, 118, 22), poleR=(44, 130, 18))
    ap_keys = [ap_lo, ap_q1, ap_q2, ap_q3, ap_hiL, ap_hiL, ap_q3, ap_q2, ap_q1, ap_lo]
    ap_seq, ap_times, ap_still = _pin_pose_sequence(
        ap_keys,
        times=[0.0, 0.11, 0.22, 0.33, 0.44, 0.56, 0.67, 0.78, 0.89, 1.0],
        still=4,
        substeps=4,
    )
    add('archer-pull-up', 'archer pull up', ap_seq, alternate=[_mirror_x_spec(p) for p in ap_seq],
        seconds=3.6, times=ap_times, key_times=ap_times,
        view='front', surface='bar', still=ap_still, sample_count=33)

    # 25. explosive-pull-up (true straight dead hang -> hollow-snap explosive sternum-to-bar drive, head behind bar)
    ep_lo = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=101.4, engage=0.0, body_z=-1.5, off_floor=True, knee_tuck=0.14, poleL=(-32, 122, 22), poleR=(32, 122, 22))
    ep_mid = bar_hang((-28, 145, 9), (28, 145, 9), sh_y=124.0, engage=1.5, body_z=-4.2, off_floor=True, knee_tuck=0.28, poleL=(-32, 116, 20), poleR=(32, 116, 20))
    ep_snap = pose(
        (0, 104.5, -2.5), (0, 147.7, -4.5),
        (-28, 145, 9), (-34, 118, 6),
        (28, 145, 9), (34, 118, 6),
        (-10, 68, 6), (-10, 80, 24),
        (10, 68, 6), (10, 80, 24),
        front=(0, 0.15, 1),
        toeL=(-10, 58, -6), toeR=(10, 58, -6),
    )
    ep_seq, ep_times, ep_still = _pin_pose_sequence(
        [ep_lo, ep_mid, ep_snap, ep_mid, ep_lo],
        times=[0.0, 0.16, 0.32, 0.66, 1.0],
        still=2,
        substeps=8,
    )
    add('explosive-pull-up', 'explosive pull up', ep_seq,
        seconds=3.0, times=ep_times, key_times=ep_times,
        view='oblique', surface='bar', still=ep_still, sample_count=21)

    # =========================================================================
    # GROUP 3: PINCH BLOCK (3 exercises — prop + propRot locked to active hand)
    # =========================================================================

    def pinch_stand(active='L'):
        if active == 'L':
            handL, handR = (-22, 68.5, 5), (20, 72.5, 4)
            prop = (-22, 60.5, 5)
        else:
            handL, handR = (-20, 72.5, 4), (22, 68.5, 5)
            prop = (22, 60.5, 5)
        return stand_front(
            handL=handL, poleL=(-26, 94, -6),
            handR=handR, poleR=(26, 94, -6),
            footL=(-10, 5.2, 0), footR=(10, 5.2, 0),
            toeL=(-10, 4.8, 14.4), toeR=(10, 4.8, 14.4),
            prop=prop, propRot=(0.0, 0.0, 0.0),
        )

    def pinch_mid(active='L'):
        px, py, pz = (0, 54, -7)
        if active == 'L':
            handL, handR = (-14, 43.5, 11), (21, 49, 8)
            prop = (-12, 41.5, 11)
        else:
            handL, handR = (-21, 49, 8), (14, 43.5, 11)
            prop = (12, 41.5, 11)
        return pose(
            (px, py, pz), (px, py + 34, pz + 24),
            handL, (-24, 67, 0), handR, (24, 67, 0),
            (-10.5, 5.4, 0), (-13, 32, 21),
            (10.5, 5.4, 0), (13, 32, 21),
            front=(0, -0.55, 0.84),
            toeL=(-10.5, 5.0, 14.4), toeR=(10.5, 5.0, 14.4),
            prop=prop, propRot=(0.0, 0.0, 0.0),
        )

    def pinch_low(active='L'):
        # Hinge squat to floor block at (0, 17, 16)
        px, py, pz = (0, 38, -14)
        handL = (-4, 19, 16) if active == 'L' else (-22, 30, 12)
        handR = (4, 19, 16) if active == 'R' else (22, 30, 12)
        return pose(
            (px, py, pz), (px, py + 24, pz + 35.9),
            handL, (-22, 42, 4), handR, (22, 42, 4),
            (-11, 5.4, 0), (-14, 26, 20),
            (11, 5.4, 0), (14, 26, 20),
            front=(0, -0.78, 0.62),
            toeL=(-11, 5.2, 14.4), toeR=(11, 5.2, 14.4),
            prop=(0, 17, 16), propRot=(0.0, 0.0, 0.0),
        )

    def pinch_release():
        px, py, pz = (0, 38, -14)
        return pose(
            (px, py, pz), (px, py + 24, pz + 35.9),
            (-16, 26, 14), (-24, 42, 4), (16, 26, 14), (24, 42, 4),
            (-11, 5.4, 0), (-14, 26, 20),
            (11, 5.4, 0), (14, 26, 20),
            front=(0, -0.78, 0.62),
            toeL=(-11, 5.2, 14.4), toeR=(11, 5.2, 14.4),
            prop=(0, 17, 16), propRot=(0.0, 0.0, 0.0),
        )

    def pinch_pass(to='R'):
        # Center handoff in front of pelvis
        return stand_front(
            handL=(-4, 66, 17), poleL=(-24, 90, 4),
            handR=(4, 66, 17), poleR=(24, 90, 4),
            prop=(0, 64, 17), propRot=(0.0, 0.08 if to == 'R' else -0.08, 0.0),
        )

    pinch_gd = {'holdType': 'pinch-block', 'fingerCurl': [0.50, 0.52, 0.52, 0.45], 'thumbPos': 'opposed', 'wristAngle': 0}

    # 26. pinch-lift (BUGFIX: prop tracked from floor to standing & back, L then R, closed loop)
    pl_rel = pinch_release()
    pl_l_lo = pinch_low('L')
    pl_l_mid = pinch_mid('L')
    pl_l_hi = pinch_stand('L')
    pl_r_lo = pinch_low('R')
    pl_r_mid = pinch_mid('R')
    pl_r_hi = pinch_stand('R')
    add('pinch-lift', 'pinch lift',
        [pl_rel, pl_l_lo, pl_l_mid, pl_l_hi, pl_l_hi, pl_l_mid, pl_l_lo, pl_rel, pl_r_lo, pl_r_mid, pl_r_hi, pl_r_hi, pl_r_mid, pl_r_lo, pl_rel],
        seconds=5.4, times=[0.0, 0.05, 0.105, 0.16, 0.36, 0.405, 0.45, 0.50, 0.55, 0.605, 0.66, 0.86, 0.905, 0.95, 1.0],
        view='front', surface='none', still=3, sample_count=49, gripDetail=pinch_gd)

    # 27. pinch-hold (bothSides: false -> steady L-side straight-arm hold with subtle breathing/pack, no handoff)
    ph_l = pinch_stand('L')
    ph_l_settle = stand_front(
        py=70.5,
        handL=(-22, 67.3, 5), poleL=(-26, 93, -6),
        handR=(20.5, 71.5, 4), poleR=(26, 93, -6),
        footL=(-10, 5.2, 0), poleLegL=(-12, 38, 22),
        footR=(10, 5.2, 0), poleLegR=(12, 38, 22),
        toeL=(-10, 4.8, 14.4), toeR=(10, 4.8, 14.4),
        prop=(-22, 59.3, 5), propRot=(0.0, 0.0, 0.0),
    )
    add('pinch-hold', 'pinch hold', [ph_l, ph_l_settle, ph_l_settle, ph_l],
        seconds=6.0, times=[0.0, 0.30, 0.70, 1.0],
        view='front', surface='none', still=1, sample_count=21, gripDetail=pinch_gd)

    # 28. plate-pinch (stand tall -> set block down on floor before switching hands)
    pp_l = pinch_stand('L')
    pp_r = pinch_stand('R')
    add('plate-pinch', 'plate pinch',
        [pp_l, pp_l, pl_l_mid, pl_l_lo, pl_rel, pl_r_lo, pl_r_mid, pp_r, pp_r, pl_r_mid, pl_r_lo, pl_rel, pl_l_lo, pl_l_mid, pp_l],
        seconds=8.0,
        times=[0.0, 0.18, 0.25, 0.31, 0.35, 0.39, 0.45, 0.52, 0.72, 0.79, 0.85, 0.89, 0.92, 0.96, 1.0],
        view='front', surface='none', still=1, sample_count=49, gripDetail=pinch_gd)

    # =========================================================================
    # GROUP 4: CLEAR WALL (3 exercises)
    # =========================================================================

    def wall_hs_pose(sh_x, sh_y, hip_x, hip_y, hand_x, hand_y=5.2, elbow_x=None, elbow_z=15,
                     footL_xy=(37, 155), footR_xy=(37, 151), toe_x=45.5, toeL_x=None, toeR_x=None,
                     poleLegL=None, poleLegR=None, head_dir=(0, -1, 0)):
        # Facing +X inverted: L is -Z, R is +Z; consistent lat_leg=(0,0,+1) prevents mid-walk Z-twist
        ex = (sh_x + hand_x) * 0.5 if elbow_x is None else elbow_x
        pLL = poleLegL if poleLegL is not None else (hip_x + 6, (hip_y + footL_xy[1]) * 0.5, -9)
        pLR = poleLegR if poleLegR is not None else (hip_x + 6, (hip_y + footR_xy[1]) * 0.5, 9)
        txL = toe_x if toeL_x is None else toeL_x
        txR = toe_x if toeR_x is None else toeR_x
        return pose(
            (hip_x, hip_y, 0), (sh_x, sh_y, 0),
            (hand_x, hand_y, -14), (ex, (sh_y + hand_y) * 0.5, -elbow_z),
            (hand_x, hand_y, 14), (ex, (sh_y + hand_y) * 0.5, elbow_z),
            (footL_xy[0], footL_xy[1], -9), pLL,
            (footR_xy[0], footR_xy[1], 9), pLR,
            front=(1, 0, 0),
            head_dir=head_dir, head_front=(1, 0, 0),
            toeL=(txL, footL_xy[1] + 12, -9), toeR=(txR, footR_xy[1] + 12, 9),
        )

    # 29. wall-handstand (once: true, stacked straight-arm hold touching wall -> smooth walk-down to grounded kneel)
    whs_rel = wall_hs_pose(26, 48.0, 26, 91.2, 25, hand_y=4.2, footL_xy=(38.5, 156.8), footR_xy=(38.5, 156.7), toe_x=47.0,
                           poleLegL=(38, 124, -9), poleLegR=(38, 124, 9))
    whs_tall = wall_hs_pose(26, 51.0, 26, 94.2, 26, hand_y=4.2, footL_xy=(39.0, 160.2), footR_xy=(39.0, 160.2), toe_x=47.2,
                            poleLegL=(38, 127, -9), poleLegR=(38, 127, 9))
    whs_step1 = wall_hs_pose(10, 50, 10, 92, 8, hand_y=4.2, footL_xy=(34, 144), footR_xy=(24, 116), toeL_x=43.5, toeR_x=34.0,
                             poleLegL=(32, 113, -9), poleLegR=(20, 89, 9))
    whs_walk = wall_hs_pose(2, 48, 8, 87, -2, hand_y=4.2, footL_xy=(31, 100), footR_xy=(31, 74), toe_x=40.0,
                            poleLegL=(24, 79, -9), poleLegR=(14, 60, 9))
    whs_tuck = pose(
        (8, 70, 0), (-10, 46, 0),
        (-12, 4.2, -14), (-14, 26, -16), (-12, 4.2, 14), (-14, 26, 16),
        (31, 44, -9), (8, 42, -9), (31, 30, 9), (8, 32, 9),
        front=(1, 0.3, 0), head_dir=(-0.5, -0.8, 0),
        toeL=(37, 32, -9), toeR=(37, 19, 9),
    )
    whs_pre_kneel = pose(
        (9, 54, 0), (-20, 48, 0),
        (-22, 4.2, -14), (-24, 27, -15), (-22, 4.2, 14), (-24, 27, 15),
        (29, 16, -9), (6, 22, -9), (29, 14, 9), (6, 20, 9),
        front=(0.65, -0.76, 0), head_dir=(-0.7, -0.3, 0),
        toeL=(41, 10, -9), toeR=(41, 8, 9),
    )
    whs_kneel = pose(
        (10, 41, 0), (-26, 46, 0),
        (-26, 4.2, -14), (-27, 25, -15), (-26, 4.2, 14), (-27, 25, 15),
        (29, 5.2, -9), (8, 11, -9), (29, 5.2, 9), (8, 11, 9),
        front=(0.3, -0.95, 0), head_dir=(-0.8, 0.2, 0),
        toeL=(43, 4.4, -9), toeR=(43, 4.4, 9),
    )
    whs_seq, whs_t, whs_s = _pin_pose_sequence(
        [whs_rel, whs_tall, whs_tall, whs_step1, whs_walk, whs_tuck, whs_pre_kneel, whs_kneel],
        times=[0.0, 0.10, 0.50, 0.62, 0.72, 0.82, 0.91, 1.0],
        still=1, substeps=4,
    )
    add('wall-handstand', whs_seq,
        seconds=8.0, times=whs_t, key_times=whs_t,
        once=True, view='side', surface='wall', still=whs_s, sample_count=81)

    # 30. wall-handstand-shift (back view, wall at z=-29 / front face z=-26, toes lightly touching wall without Mixamo mesh penetration, straight locked arms)
    def whss(x, ly=4.2, ry=4.2):
        return pose(
            (x, 93.6, -15.5), (x, 50.4, -15.5),
            (-14, ly, -13.5), (x - 16, 27, -10.5),
            (14, ry, -13.5), (x + 16, 27, -10.5),
            (x - 9.5, 160.2, -18.0), (x - 9.5, 127, -19.0),
            (x + 9.5, 160.2, -18.0), (x + 9.5, 127, -19.0),
            front=(0, 0, -1), head_dir=(0, -1, 0), head_front=(0, 0, -1),
            toeL=(x - 9.5, 173.0, -22.2), toeR=(x + 9.5, 173.0, -22.2),
        )
    add('wall-handstand-shift', [whss(0), whss(-6, 4.2, 8.2), whss(0), whss(6, 8.2, 4.2), whss(0)],
        seconds=5.0, view='back', surface='wall', still=1, sample_count=21)

    # 31. wall-hspu (chest-to-wall inverted push-up: tall lockout -> deep controlled tripod descent with straight legs touching wall)
    hspu_hi = wall_hs_pose(26, 51.4, 26, 94.6, 25, hand_y=4.2, footL_xy=(39.0, 160.5), footR_xy=(39.0, 160.5), toe_x=47.2,
                           poleLegL=(38, 127, -9), poleLegR=(38, 127, 9))
    hspu_lo = wall_hs_pose(29, 27.5, 27, 70.6, 24, hand_y=4.2, elbow_x=22, elbow_z=27, footL_xy=(40.0, 136.5), footR_xy=(40.0, 136.5), toe_x=47.2,
                           poleLegL=(38, 103, -9), poleLegR=(38, 103, 9), head_dir=(0.35, -0.937, 0))
    hspu_seq, hspu_t, hspu_s = _pin_pose_sequence(_rep(hspu_hi, hspu_lo), still=1, substeps=6)
    add('wall-hspu', hspu_seq,
        seconds=3.6, times=hspu_t, key_times=hspu_t, view='side', surface='wall', still=hspu_s, sample_count=37)

    # =========================================================================
    # GROUP 5: STEP BOX (2 new exercises; scapular-pull-up already in Group 2)
    # =========================================================================

    # 32. bulgarian-split-squat (NEW: rear foot on box x=-44, top y=28; deep front-leg squat; alternate)
    bss_hi = pose(
        (2, 69, 0), (6, 111, 0),
        (6, 66, 16), (-2, 88, 18), (6, 66, -16), (-2, 88, -18),
        (22, 5.4, 9), (32, 38, 10),
        (-30, 35.5, -9), (-10, 38, -10),
        front=(1, -0.1, 0),
        toeL=(36, 5.2, 9), toeR=(-44, 33.0, -9),
    )
    bss_mid = pose(
        (1, 56, 0), (7, 98, 0),
        (7, 54, 16), (-3, 76, 18), (7, 54, -16), (-3, 76, -18),
        (22, 5.4, 9), (33, 36, 10),
        (-30, 35.5, -9), (-9, 30, -10),
        front=(1, -0.15, 0),
        toeL=(36, 5.2, 9), toeR=(-44, 33.0, -9),
    )
    bss_lo = pose(
        (0, 42, 0), (8, 84, 0),
        (8, 42, 16), (-4, 64, 18), (8, 42, -16), (-4, 64, -18),
        (22, 5.4, 9), (34, 34, 10),
        (-30, 35.5, -9), (-8, 22, -10),
        front=(1, -0.2, 0),
        toeL=(36, 5.2, 9), toeR=(-44, 33.0, -9),
    )
    bss_seq = _rep(bss_hi, bss_lo, bss_mid)
    add('bulgarian-split-squat', bss_seq, alternate=[_swap_sides_sideview(p) for p in bss_seq],
        seconds=3.8, view='side', surface='box', still=2, sample_count=33)

    # 33. copenhagen-plank (view='front', stacked forearm on mat elbow y~4.7..5.6, top inner ankle on box x=-66 y=29, straight legs <=12 deg, bottom leg hovering >=7u clear in front of box at z=+29.5; alternate)
    cp_hi = pose(
        (2.0, 36.0, 0), (44.0, 45.8, 0),
        (4, 50, 2), (26, 79, 2),
        (45.0, 5.2, 23.5), (45.0, -18.0, -18.0),
        (-65.5, 31.2, 0), (-32, 37, 4),
        (-58.0, 13.5, 29.5), (-28, 20, 24.0),
        front=(0, 0, 1),
        head_dir=(0.98, 0.18, 0),
        toeL=(-65.5, 31.2, 13.5), toeR=(-58.0, 13.5, 43.0),
    )
    cp_lo = pose(
        (2.8, 30.5, 0), (44.5, 44.8, 0),
        (4, 45, 2), (26, 75, 2),
        (45.5, 5.2, 23.5), (45.5, -18.0, -18.0),
        (-65.8, 31.2, 0), (-32, 34, 4),
        (-57.5, 11.5, 29.5), (-28, 16, 24.0),
        front=(0, 0, 1),
        head_dir=(0.98, 0.18, 0),
        toeL=(-65.8, 31.2, 13.5), toeR=(-57.5, 11.5, 43.0),
    )
    cp_seq = [cp_lo, cp_hi, cp_hi, cp_lo]
    add('copenhagen-plank', cp_seq, alternate=[_mirror_x_spec(p) for p in cp_seq],
        seconds=4.4, times=[0.0, 0.25, 0.75, 1.0], view='front', surface='box', still=1, sample_count=25)

    # =========================================================================
    # GROUP 6: RESISTANCE BAND (1 exercise)
    # =========================================================================

    # 34. band-row (seated grounded on mat, zero UpLeg floor-clamp lift, flat heels)
    br0 = pose(
        (-46, 11.6, 0), (-42, 54.6, 0),
        (0, 35.6, 14), (-22, 37.6, 17),
        (0, 35.6, -14), (-22, 37.6, -17),
        (26, 4.1, 9), (-8, 12.5, 10),
        (26, 4.1, -9), (-8, 12.5, -10),
        front=(1, 0, 0),
        toeL=(34, 15.0, 9), toeR=(34, 15.0, -9),
    )
    br1 = pose(
        (-46, 11.6, 0), (-48, 54.6, 0),
        (-34, 35.6, 16), (-64, 37.6, 18),
        (-34, 35.6, -16), (-64, 37.6, -18),
        (26, 4.1, 9), (-8, 12.5, 10),
        (26, 4.1, -9), (-8, 12.5, -10),
        front=(1, 0, 0),
        toeL=(34, 15.0, 9), toeR=(34, 15.0, -9),
    )
    add('band-row', _rep(br0, br1), seconds=2.8, view='side', surface='floor', still=1)

    # =========================================================================
    # GROUP 7: HAND CLOSEUP (1 exercise — FieldworkHandsRig, 29 dense samples)
    # =========================================================================

    # 35. forearm-release (rigid phalange curl -> open -> radial/ulnar tilt -> wrist circle)
    h_open = {'x': 0.0, 'y': 0.0, 'tilt': 0.0, 'curl': [0.0, 0.0, 0.0, 0.0, 0.0]}
    h_fist = {'x': 0.0, 'y': 0.0, 'tilt': 0.0, 'curl': [0.85, 1.0, 1.0, 1.0, 1.0]}
    h_tl = {'x': -4.0, 'y': 0.0, 'tilt': -17.0, 'curl': [0.05, 0.05, 0.05, 0.05, 0.05]}
    h_tr = {'x': 4.0, 'y': 0.0, 'tilt': 17.0, 'curl': [0.05, 0.05, 0.05, 0.05, 0.05]}
    h_c1 = {'x': 0.0, 'y': -5.0, 'tilt': 0.0, 'curl': [0.1, 0.1, 0.1, 0.1, 0.1]}
    h_c2 = {'x': 5.0, 'y': 0.0, 'tilt': 15.0, 'curl': [0.1, 0.1, 0.1, 0.1, 0.1]}
    h_c3 = {'x': 0.0, 'y': 5.0, 'tilt': 0.0, 'curl': [0.1, 0.1, 0.1, 0.1, 0.1]}
    h_c4 = {'x': -5.0, 'y': 0.0, 'tilt': -15.0, 'curl': [0.1, 0.1, 0.1, 0.1, 0.1]}
    add('forearm-release', [h_open, h_fist, h_fist, h_open, h_tl, h_tr, h_tl, h_c1, h_c2, h_c3, h_c4, h_open],
        seconds=4.6, times=[0.0, 0.14, 0.36, 0.44, 0.51, 0.58, 0.65, 0.72, 0.79, 0.86, 0.93, 1.0],
        view='hand', surface='none', still=1, sample_count=161, fingers=True)

    # =========================================================================
    # GROUP 8: UPGRADED EXISTING + 15 NEW FREELETICS/RUNNING + LEGACY FLOOR/STANDING
    # =========================================================================

    # 36. march-reach (contralateral: R arm up with L leg lifted, then L arm up with R leg lifted)
    mr_0 = stand_side()
    mr_1 = stand_side(
        handL=(-12, 72, 14), poleL=(-18, 94, 16),
        handR=(12, 158, -14), poleR=(10, 134, -18),
        footL=(26, 30, 9), poleLegL=(40, 68, 10),
        footR=(0, 4.8, -9), poleLegR=(14, 38, -10),
        toeL=(38, 26, 9),
    )
    mr_2 = _swap_sides_sideview(mr_1)
    add('march-reach', [mr_0, mr_1, mr_0, mr_2, mr_0], seconds=1.9, view='side', surface='none', still=1, sample_count=41)

    # 37. wrist-rock
    wr_a = pose((-20, 38, 0), (22, 42, 0), (22, 4.5, 14), (18, 26, 15), (22, 4.5, -14), (18, 26, -15),
                (-54, 7.0, 9), (-22, 7.0, 10), (-54, 7.0, -9), (-22, 7.0, -10),
                front=(0.15, -0.98, 0), toeL=(-68, 4.2, 9), toeR=(-68, 4.2, -9))
    wr_b = pose((-4, 39, 0), (38, 43, 0), (22, 4.5, 14), (28, 26, 15), (22, 4.5, -14), (28, 26, -15),
                (-54, 7.0, 9), (-20, 7.0, 10), (-54, 7.0, -9), (-20, 7.0, -10),
                front=(0.15, -0.98, 0), toeL=(-68, 4.2, 9), toeR=(-68, 4.2, -9))
    add('wrist-rock', _rep(wr_a, wr_b), seconds=2.8, view='side', surface='floor', still=1)

    # 38. scapular-push-up (locked straight elbows <=12 deg via clavicle protraction/retraction, straight knees <=12 deg, forward-tucked toes)
    spu_pro = plank_side(
        hip_x=-13.0, hip_y=45.5, sh_x=29.0, sh_y=55.6,
        handL=(29, 4.2, 14), poleL=(24, 28, 16),
        handR=(29, 4.2, -14), poleR=(24, 28, -16),
        footL=(-74.5, 17.5, 9), poleLegL=(-43.8, 25.5, 9),
        footR=(-74.5, 17.5, -9), poleLegR=(-43.8, 25.5, -9),
        toeL=(-68.5, 4.2, 9), toeR=(-68.5, 4.2, -9),
        clav_L=(0, -3.6, 15), clav_R=(0, -3.6, -15),
    )
    spu_ret = plank_side(
        hip_x=-13.8, hip_y=41.0, sh_x=29.0, sh_y=48.4,
        handL=(29, 4.2, 14), poleL=(24, 28, 16),
        handR=(29, 4.2, -14), poleR=(24, 28, -16),
        footL=(-77.0, 17.5, 9), poleLegL=(-45.5, 23.0, 9),
        footR=(-77.0, 17.5, -9), poleLegR=(-45.5, 23.0, -9),
        toeL=(-71.0, 4.2, 9), toeR=(-71.0, 4.2, -9),
        clav_L=(0, 3.6, 15), clav_R=(0, 3.6, -15),
    )
    spu_seq, spu_times, spu_still = _pin_pose_sequence(
        [spu_pro, spu_ret, spu_ret, spu_pro],
        times=[0.0, 0.35, 0.65, 1.0], still=1, substeps=4,
    )
    add('scapular-push-up', spu_seq,
        seconds=2.6, times=spu_times, key_times=spu_times, view='side', surface='floor', still=spu_still)

    # 39. ankle-rock (standing split-stance dorsiflexion rock; BOTH feet planted 100% flat on floor throughout, pinned substeps eliminate Bezier dip)
    ar_a = stand_side(
        px=-4, py=65.5, lean_x=4,
        handL=(-2, 72, 16), poleL=(-12, 92, 22),
        handR=(-2, 72, -16), poleR=(-12, 92, -22),
        footL=(16, 4.8, 9), poleLegL=(26, 36, 9),
        footR=(-16, 4.8, -9), poleLegR=(-2, 36, -9),
        toeL=(30.4, 4.0, 9), toeR=(-1.6, 4.0, -9),
    )
    ar_mid = stand_side(
        px=2, py=63.2, lean_x=6,
        handL=(4, 70, 16), poleL=(-6, 90, 22),
        handR=(4, 70, -16), poleR=(-6, 90, -22),
        footL=(16, 4.8, 9), poleLegL=(34, 34, 9),
        footR=(-16, 4.8, -9), poleLegR=(4, 35, -9),
        toeL=(30.4, 4.0, 9), toeR=(-1.6, 4.0, -9),
    )
    ar_b = stand_side(
        px=8, py=60.5, lean_x=8,
        handL=(10, 67, 16), poleL=(0, 87, 22),
        handR=(10, 67, -16), poleR=(0, 87, -22),
        footL=(16, 4.8, 9), poleLegL=(42, 31, 9),
        footR=(-16, 4.8, -9), poleLegR=(8, 34, -9),
        toeL=(30.4, 4.0, 9), toeR=(-1.6, 4.0, -9),
    )
    ar_seq, ar_t, ar_s = _pin_pose_sequence([ar_a, ar_mid, ar_b, ar_b, ar_mid, ar_a], times=[0.0, 0.22, 0.44, 0.56, 0.78, 1.0], still=2, substeps=4)
    add('ankle-rock', ar_seq, alternate=[_swap_sides_sideview(p) for p in ar_seq],
        seconds=3.0, times=ar_t, key_times=ar_t, view='side', surface='none', still=ar_s, sample_count=49)

    # 40. bodyweight-squat (forward torso lean over midfoot)
    sq_hi = stand_side()
    sq_mid = stand_side(px=-12, py=56, lean_x=28, handL=(28, 86, 14), poleL=(12, 82, 16), handR=(28, 86, -14), poleR=(12, 82, -16),
                        footL=(0, 4.8, 9), poleLegL=(24, 36, 10), footR=(0, 4.8, -9), poleLegR=(24, 36, -10))
    sq_lo = stand_side(px=-16, py=40, lean_x=40, handL=(36, 72, 14), poleL=(16, 68, 16), handR=(36, 72, -14), poleR=(16, 68, -16),
                       footL=(0, 4.8, 9), poleLegL=(24, 34, 10), footR=(0, 4.8, -9), poleLegR=(24, 34, -10))
    add('bodyweight-squat', _rep(sq_hi, sq_lo, sq_mid), seconds=3.0, view='side', surface='none', still=2)

    # 41. split-squat (PRESERVE CONTRACT: ankles/toes fixed across top/still, tall top extension, clean sagittal back knee alignment)
    ssq_hi = stand_side(px=-6, py=66.5, handL=(6, 70, 14), poleL=(-4, 92, 16), handR=(6, 70, -14), poleR=(-4, 92, -16),
                        footL=(18, 4.8, 9), poleLegL=(24, 38, 9), footR=(-36, 17.5, -9), poleLegR=(-16, 40, -9),
                        toeL=(32.4, 4.0, 9), toeR=(-29.0, 4.5, -9))
    ssq_mid = stand_side(px=-8, py=53, handL=(5, 60, 14), poleL=(-5, 80, 16), handR=(5, 60, -14), poleR=(-5, 80, -16),
                         footL=(18, 4.8, 9), poleLegL=(28, 36, 9), footR=(-36, 17.5, -9), poleLegR=(-16, 26, -9),
                         toeL=(32.4, 4.0, 9), toeR=(-29.0, 4.5, -9))
    ssq_lo = stand_side(px=-10, py=41, handL=(4, 52, 14), poleL=(-6, 72, 16), handR=(4, 52, -14), poleR=(-6, 72, -16),
                        footL=(18, 4.8, 9), poleLegL=(30, 34, 9), footR=(-36, 17.5, -9), poleLegR=(-14, 14, -9),
                        toeL=(32.4, 4.0, 9), toeR=(-29.0, 4.5, -9))
    ssq_seq = _rep(ssq_hi, ssq_lo, ssq_mid)
    add('split-squat', ssq_seq, alternate=[_swap_sides_sideview(p) for p in ssq_seq],
        seconds=3.8, view='side', surface='none', still=2)

    # 42. prone-w-pull (anterior knee poles below hip-ankle, level hovering forearms & elbows)
    def prone_pose(hand_x, hand_z, el_x, el_z, lift_y=10, el_dy=1.0):
        return pose(
            (0, 9.0, -14), (0, 12.0, 29),
            (-hand_x, lift_y, hand_z), (-el_x, lift_y + el_dy, el_z),
            (hand_x, lift_y, hand_z), (el_x, lift_y + el_dy, el_z),
            (-10, 7.2, -81.5), (-10, 5.0, -47.5),
            (10, 7.2, -81.5), (10, 5.0, -47.5),
            front=(0, -1, 0.1), head_dir=(0, 0.25, 0.96),
            toeL=(-10, 4.2, -95.5), toeR=(10, 4.2, -95.5),
        )
    add('prone-w-pull', _rep(prone_pose(18, 70, 17, 50, 10, 0.5), prone_pose(34, 24, 34, 12, 16, 0.5), prone_pose(30, 48, 30, 30, 13, 0.5)),
        seconds=3.0, view='back', surface='floor', still=2)

    # 43. reverse-lunge
    rl_0 = stand_side(toeL=(14.4, 4.08, 9), toeR=(14.4, 4.08, -9))
    rl_1 = stand_side(px=-14, py=56, lean_x=6, handL=(12, 74, 14), poleL=(-2, 86, 16), handR=(12, 74, -14), poleR=(-2, 86, -16),
                      footL=(6, 4.8, 9), poleLegL=(20, 36, 9), footR=(-42, 18.0, -9), poleLegR=(-14, 34, -9),
                      toeL=(20, 4.0, 9), toeR=(-34.0, 6.0, -9))
    rl_2 = stand_side(px=-16, py=41, lean_x=6, handL=(16, 66, 14), poleL=(-2, 74, 16), handR=(16, 66, -14), poleR=(-2, 74, -16),
                      footL=(6, 4.8, 9), poleLegL=(24, 34, 9), footR=(-46, 17.0, -9), poleLegR=(-20, 14, -9),
                      toeL=(20, 4.0, 9), toeR=(-39.0, 4.5, -9))
    rl_seq, rl_t, rl_s = _pin_pose_sequence(_rep(rl_0, rl_2, rl_1), still=2, substeps=4)
    add('reverse-lunge', rl_seq, alternate=[_swap_sides_sideview(p) for p in rl_seq],
        seconds=3.2, times=rl_t, key_times=rl_t, view='side', surface='none', still=rl_s, sample_count=33)

    # 44. single-leg-bridge (supine, straight extended free leg in line with torso/thigh, flat arms)
    slb_lo = supine_side(hip_x=-8, hip_y=8.2, sh_x=-51, sh_y=8.8,
                         handL=(-5.0, 3.2, 22.0), poleL=(-28.0, 9.0, 36.0), handR=(-5.0, 3.2, -22.0), poleR=(-28.0, 9.0, -36.0),
                         footL=(42, 4.8, 9), poleLegL=(18, 38, 10), footR=(50.0, 42.0, -9), poleLegR=(21.0, 26.5, -9),
                         toeL=(56.4, 4.0, 9), toeR=(58.0, 53.5, -9))
    slb_hi = supine_side(hip_x=-14, hip_y=36, sh_x=-51, sh_y=9.2,
                         handL=(-5.0, 3.2, 22.0), poleL=(-28.0, 9.0, 36.0), handR=(-5.0, 3.2, -22.0), poleR=(-28.0, 9.0, -36.0),
                         footL=(42, 4.8, 9), poleLegL=(18, 42, 10), footR=(44.0, 69.5, -9), poleLegR=(15.0, 54.0, -9),
                         toeL=(56.4, 4.0, 9), toeR=(52.0, 81.0, -9))
    slb_seq = _rep(slb_lo, slb_hi)
    add('single-leg-bridge', slb_seq, alternate=[_swap_sides_sideview(p) for p in slb_seq],
        seconds=2.8, view='side', surface='floor', still=1)

    # 45. calf-raise (straight knees >=165 deg at peak plantarflexion)
    cr_lo = stand_side()
    cr_hi = stand_side(px=2, py=80.7,
                       handL=(3, 77, 15), poleL=(-4, 101, 17), handR=(3, 77, -15), poleR=(-4, 101, -17),
                       footL=(2, 14, 9), poleLegL=(14, 47, 9), footR=(2, 14, -9), poleLegR=(14, 47, -9),
                       toeL=(14, 4.0, 9), toeR=(14, 4.0, -9))
    add('calf-raise', _rep(cr_lo, cr_hi), seconds=2.6, view='side', surface='none', still=1)

    # 46. side-plank (supporting elbow planted on mat y~4.7..5.6 directly under shoulder, 90 deg forearm forward +Z, straight legs <=12 deg, neutral stacked forward-pointing feet)
    sp_lo = pose((-13, 29.0, 0), (29, 44.8, 0), (2, 48, 4), (22, 76, 4), (30.0, 5.2, 23.5), (30.0, -18.0, -18.0),
                 (-78.8, 12.2, 0), (-46, 25, 5), (-78.8, 5.0, 0), (-46, 14, 5),
                 front=(0, 0, 1), head_dir=(0.95, 0.25, 0), toeL=(-78.8, 12.2, 13.5), toeR=(-78.8, 5.0, 13.5))
    sp_hi = pose((-14, 34.5, 0), (29, 45.8, 0), (2, 51, 4), (22, 78, 4), (30.0, 5.2, 23.5), (30.0, -18.0, -18.0),
                 (-78.0, 12.2, 0), (-46, 28, 5), (-78.0, 5.0, 0), (-46, 17, 5),
                 front=(0, 0, 1), head_dir=(0.95, 0.25, 0), toeL=(-78.0, 12.2, 13.5), toeR=(-78.0, 5.0, 13.5))
    sp_seq = [sp_lo, sp_hi, sp_hi, sp_lo]
    add('side-plank', sp_seq, alternate=[_mirror_x_spec(p) for p in sp_seq],
        seconds=4.4, times=[0.0, 0.25, 0.75, 1.0], view='front', surface='floor', still=1)

    # 47. push-up & 48. tempo-push-up (hands planted beside lower chest at bottom, elevated elbows angled ~45 deg back with near-vertical forearms, straight knees, PRESERVE tempo-push-up contract: at(3) === at(4) & at(0)[0][2] === still[0][2])
    pu_high = plank_side(hip_x=-14, hip_y=42, sh_x=29, sh_y=50, handL=(22, 4.5, 16), poleL=(16, 28, 20), handR=(22, 4.5, -16), poleR=(16, 28, -20),
                         footL=(-77.5, 17.5, 9), poleLegL=(-46.0, 24.5, 9), footR=(-77.5, 17.5, -9), poleLegR=(-46.0, 24.5, -9),
                         toeL=(-71.5, 4.2, 9), toeR=(-71.5, 4.2, -9))
    pu_midp = plank_side(hip_x=-10, hip_y=33, sh_x=33, sh_y=38, handL=(22, 4.5, 16), poleL=(12, 46, 26), handR=(22, 4.5, -16), poleR=(12, 46, -26),
                         footL=(-76.8, 17.6, 9), poleLegL=(-43.5, 21.0, 9), footR=(-76.8, 17.6, -9), poleLegR=(-43.5, 21.0, -9),
                         toeL=(-70.8, 4.2, 9), toeR=(-70.8, 4.2, -9))
    pu_lowp = plank_side(hip_x=-6, hip_y=22.0, sh_x=37, sh_y=23.5, handL=(22, 4.5, 16), poleL=(14, 68, 28), handR=(22, 4.5, -16), poleR=(14, 68, -28),
                         footL=(-75.5, 17.8, 9), poleLegL=(-41.0, 16.0, 9), footR=(-75.5, 17.8, -9), poleLegR=(-41.0, 16.0, -9),
                         toeL=(-69.5, 4.2, 9), toeR=(-69.5, 4.2, -9))
    pu_seq, pu_t, pu_s = _pin_pose_sequence(_rep(pu_high, pu_lowp, pu_midp), still=2, substeps=4)
    add('push-up', pu_seq, seconds=3.0, times=pu_t, key_times=pu_t, view='side', surface='floor', still=pu_s, sample_count=33)
    tpu_seq, tpu_t, tpu_s = _pin_pose_sequence(
        [pu_high, pu_midp, pu_lowp, pu_lowp, pu_midp, pu_high, pu_high],
        times=[0.0, 3 / 11, 6 / 11 - 0.005, 8 / 11 + 0.005, 9 / 11, 10 / 11, 1.0],
        still=2, substeps=6,
    )
    add('tempo-push-up', tpu_seq,
        seconds=5.5, times=tpu_t, key_times=tpu_t,
        view='side', surface='floor', still=tpu_s, sample_count=45)

    # 49. dead-bug (straight vertical arms & full straight overhead/leg extension, sacrum grounded on mat)
    db_r = supine_side(hip_x=-8, hip_y=9.2, sh_x=-51, sh_y=9.8,
                       handL=(-51, 57.2, 14), poleL=(-51, 33.5, 15), handR=(-51, 57.2, -14), poleR=(-51, 33.5, -15),
                       footL=(28, 49, 9), poleLegL=(-4, 41, 10), footR=(28, 49, -9), poleLegR=(-4, 41, -10),
                       toeL=(30, 62, 9), toeR=(30, 62, -9))
    db_1 = supine_side(hip_x=-8, hip_y=9.2, sh_x=-51, sh_y=9.8,
                       handL=(-98.0, 15.0, 14), poleL=(-75.0, 11.5, 15), handR=(-51, 57.2, -14), poleR=(-51, 33.5, -15),
                       footL=(28, 49, 9), poleLegL=(-4, 41, 10), footR=(59.0, 14.0, -9), poleLegR=(25.5, 12.5, -9),
                       toeL=(30, 62, 9), toeR=(68.0, 24.5, -9))
    db_2 = _swap_sides_sideview(db_1)
    add('dead-bug', [db_r, db_1, db_r, db_2, db_r], seconds=5.0, view='side', surface='floor', still=1)

    # 50. bear-weight-shift (tucked toes, knees hovering ~11u above mat, asymmetric opposite shifts at 0.35 & 0.70)
    def bear_pose(shift_z):
        return pose(
            (-36, 42, shift_z), (7, 45, shift_z),
            (10, 4.5, 14), (6, 25, 16),
            (10, 4.5, -14), (6, 25, -16),
            (-52, 16.8, 11), (-20, 11, 11),
            (-52, 16.8, -11), (-20, 11, -11),
            front=(0.07, -0.997, 0), toeL=(-45, 4.2, 11), toeR=(-45, 4.2, -11),
        )
    add('bear-weight-shift',
        [bear_pose(0), bear_pose(-10), bear_pose(-10), bear_pose(10), bear_pose(10), bear_pose(0)],
        times=[0.0, 0.22, 0.38, 0.62, 0.78, 1.0],
        seconds=2.8, view='oblique', surface='floor', still=1)

    # 51. pike-shoulder-tap (crisp inverted-V pike with straight legs & straight support arms, grounded palms & feet, tapping fingertips land cleanly on anterior opposite shoulder with zero back/side poke-through)
    def pike_tap(shift_z, tap='none'):
        hL = (17.5, 4.2, 14.0) if tap != 'L' else (13.0, 27.5, -3.5)
        pL = (12.0, 24.0, 16.0) if tap != 'L' else (7.0, 19.0, 14.0)
        hR = (17.5, 4.2, -14.0) if tap != 'R' else (13.0, 27.5, 3.5)
        pR = (12.0, 24.0, -16.0) if tap != 'R' else (7.0, 19.0, -14.0)
        return pose(
            (-9.0, 69.5, shift_z), (20.5, 39.5, shift_z),
            hL, pL, hR, pR,
            (-30.5, 4.8, 9.5), (-16.5, 38.5, 9.5 + shift_z * 0.4),
            (-30.5, 4.8, -9.5), (-16.5, 38.5, -9.5 + shift_z * 0.4),
            front=(-0.714, -0.700, 0), head_dir=(0.70, -0.71, 0),
            toeL=(-17.0, 4.0, 9.5), toeR=(-17.0, 4.0, -9.5),
        )
    def pike_tap_mid(shift_z, tap):
        hL = (17.5, 4.2, 14.0) if tap != 'L' else (15.0, 17.5, 5.0)
        pL = (12.0, 24.0, 16.0) if tap != 'L' else (10.0, 21.0, 16.0)
        hR = (17.5, 4.2, -14.0) if tap != 'R' else (15.0, 17.5, -5.0)
        pR = (12.0, 24.0, -16.0) if tap != 'R' else (10.0, 21.0, -16.0)
        return pose(
            (-9.0, 69.5, shift_z), (20.5, 39.5, shift_z),
            hL, pL, hR, pR,
            (-30.5, 4.8, 9.5), (-16.5, 38.5, 9.5 + shift_z * 0.4),
            (-30.5, 4.8, -9.5), (-16.5, 38.5, -9.5 + shift_z * 0.4),
            front=(-0.714, -0.700, 0), head_dir=(0.70, -0.71, 0),
            toeL=(-17.0, 4.0, 9.5), toeR=(-17.0, 4.0, -9.5),
        )
    pkt_0 = pike_tap(0.0, 'none')
    pkt_Lm = pike_tap_mid(-1.5, 'L')
    pkt_L = pike_tap(-3.0, 'L')
    pkt_Rm = pike_tap_mid(1.5, 'R')
    pkt_R = pike_tap(3.0, 'R')
    pkt_seq, pkt_t, pkt_s = _pin_pose_sequence(
        [pkt_0, pkt_Lm, pkt_L, pkt_L, pkt_Lm, pkt_0, pkt_Rm, pkt_R, pkt_R, pkt_Rm, pkt_0],
        times=[0.0, 0.11, 0.21, 0.29, 0.39, 0.50, 0.61, 0.71, 0.79, 0.89, 1.0],
        still=2, substeps=4,
    )
    add('pike-shoulder-tap', pkt_seq, times=pkt_t, key_times=pkt_t,
        seconds=4.5, view='oblique', surface='floor', still=pkt_s, sample_count=65)

    # 52. handstand-step (once: true, straight-arm freestanding hand steps + clean anterior-pole bail-out without leg flip)
    def hs_inv(x, lx, ly, rx, ry):
        # Inverted facing +X: L is -Z, R is +Z; lat_arm=(0,0,-1), lat_leg=(0,0,+1)
        return pose(
            (x, 94.0, 0), (x, 50.8, 0),
            (lx, ly, -14), (x + 2, 27, -14), (rx, ry, 14), (x + 2, 27, 14),
            (x, 161.2, -9), (x + 6, 127.6, -9), (x, 161.2, 9), (x + 6, 127.6, 9),
            front=(1, 0, 0), head_dir=(0, -1, 0),
            toeL=(x + 7, 174.2, -9), toeR=(x + 7, 174.2, 9),
        )
    hs_split = pose(
        (6, 91, 0), (-6, 49.5, 0),
        (-10, 4.8, -14), (-4, 26, -15), (-6, 4.8, 14), (0, 26, 15),
        (24, 34, -9), (8, 62, -9), (2, 156, 9), (10, 123, 9),
        front=(0.96, -0.28, 0), head_dir=(-0.28, -0.96, 0),
        toeL=(22, 24, -9), toeR=(10, 168, 9),
    )
    hs_push_off = pose(
        (16, 69, 0), (-24, 52, 0),
        (-18, 5.2, -14), (-24, 27, -15), (-16, 5.2, 14), (-22, 27, 15),
        (28, 7.0, -9), (14, 38, -9), (18, 96, 9), (26, 80, 9),
        front=(0.39, -0.92, 0), head_dir=(-0.92, -0.25, 0),
        toeL=(16, 4.5, -9), toeR=(26, 106, 9),
    )
    hs_mid_rise = pose(
        (16, 66.5, 0), (-23, 67, 0),
        (-19, 25, -14), (-17, 45, -15), (-18, 25, 14), (-16, 45, 15),
        (27, 6.0, -9), (14, 38, -9), (4, 78, 9), (18, 92, 9),
        front=(-0.02, -0.999, 0), head_dir=(-0.90, 0.25, 0),
        toeL=(15, 4.3, -9), toeR=(-8, 86, 9),
    )
    hs_rise1 = pose(
        (16, 64, 0), (-22, 82, 0),
        (-20, 44, -14), (-10, 62, -15), (-20, 44, 14), (-10, 62, 15),
        (26, 5.0, -9), (14, 38, -9), (-4, 52, 9), (-4, 76, 9),
        front=(-0.43, -0.90, 0), head_dir=(-0.73, 0.68, 0),
        toeL=(14, 4.2, -9), toeR=(-16, 54, 9),
    )
    hs_rise2 = pose(
        (16, 64, 0), (-8, 99, 0),
        (-14, 62, -14), (-4, 80, -15), (-14, 62, 14), (-4, 80, 15),
        (26, 4.8, -9), (14, 38, -9), (-6, 24, 9), (-16, 52, 9),
        front=(-0.82, -0.57, 0), head_dir=(-0.85, 0.52, 0),
        toeL=(14, 4.0, -9), toeR=(-18, 22, 9),
    )
    hs_stand_up = pose(
        (18, 64, 0), (4, 105, 0),
        (-6, 68, -14), (6, 82, -14), (-6, 68, 14), (6, 82, 14),
        (28, 4.8, -9), (14, 38, -9), (0, 16.0, 9), (-12, 48, 9),
        front=(-0.94, -0.34, 0),
        toeL=(14, 4.0, -9), toeR=(-14, 15.2, 9),
    )
    hs_land = pose(
        (16, 71.5, 0), (6, 113.5, 0),
        (-10, 74, -14), (6, 92, -14), (-10, 74, 14), (6, 92, 14),
        (24, 5.2, -9), (8, 38, -9), (-6, 5.2, 9), (-16, 38, 9),
        front=(-1, 0, 0),
        toeL=(10, 4.8, -9), toeR=(-20, 4.8, 9),
    )
    hs_mid_push = _lerp_pose_spec(hs_split, hs_push_off, 0.5)
    add('handstand-step', [hs_inv(-24, -26, 4.6, -22, 4.6), hs_inv(-18, -26, 4.6, -10, 11.5), hs_inv(-12, -26, 4.6, -4, 4.6),
                           hs_inv(-4, -14, 11.5, -4, 4.6), hs_inv(4, 2, 4.6, 10, 4.6), hs_split, hs_mid_push, hs_push_off, hs_mid_rise, hs_rise1, hs_rise2, hs_stand_up, hs_land],
        seconds=6.0, times=[0.0, 0.12, 0.24, 0.36, 0.48, 0.60, 0.66, 0.72, 0.78, 0.83, 0.88, 0.94, 1.0],
        once=True, view='oblique', surface='none', still=3, sample_count=161)

    # 53. childs-pose (hips seated all the way back onto heels, shins & knees flat on mat, palms flat ahead within Mixamo arm span so zero armPull drags hips forward)
    cp_0 = pose((-72.0, 17.5, 0), (-29, 16.0, 0), (-4, 4.2, 14), (-18, 10.5, 16), (-4, 4.2, -14), (-18, 10.5, -16),
                (-71.8, 5.6, 9), (-38, 12.0, 9), (-71.8, 5.6, -9), (-38, 12.0, -9),
                front=(0.04, -0.999, 0), head_dir=(0.98, -0.15, 0), toeL=(-85.8, 4.2, 9), toeR=(-85.8, 4.2, -9))
    cp_1 = pose((-72.0, 16.0, 0), (-29, 14.5, 0), (-3, 4.2, 14), (-18, 9.5, 16), (-3, 4.2, -14), (-18, 9.5, -16),
                (-71.8, 5.6, 9), (-38, 11.0, 9), (-71.8, 5.6, -9), (-38, 11.0, -9),
                front=(0.04, -0.999, 0), head_dir=(0.98, -0.15, 0), toeL=(-85.8, 4.2, 9), toeR=(-85.8, 4.2, -9))
    add('childs-pose', _rep(cp_0, cp_1), seconds=5.0, view='side', surface='floor', still=1)

    # 54. hip-flexor-stretch (half-kneeling back knee resting on/near mat <=12u, alternate sides)
    def hfs(shift_x):
        return pose(
            (shift_x, 40.5, 0), (shift_x + 2, 83.5, 0),
            (22 + shift_x * 0.4, 44, 12), (shift_x + 12, 64, 16),
            (20 + shift_x * 0.4, 44, -12), (shift_x + 10, 64, -16),
            (26, 4.8, 9), (28 + shift_x * 0.4, 38, 9),
            (-45, 5.5, -9), (-16, 10, -9),
            front=(1, 0, 0), toeL=(40, 4.0, 9), toeR=(-55, 4.0, -9),
        )
    hfs_seq = _rep(hfs(-4), hfs(4))
    add('hip-flexor-stretch', hfs_seq, alternate=[_swap_sides_sideview(p) for p in hfs_seq],
        seconds=5.0, view='side', surface='floor', still=1)

    # 55. arm-circles (extended soft-straight arms 155..170 deg out to sides)
    def ac_pose(dx, dy, dz):
        return stand_front(
            handL=(-61.0 + dx, 114.7 + dy, dz), poleL=(-38, 112 + dy * 0.4, dz * 0.4 - 2),
            handR=(61.0 - dx, 114.7 + dy, dz), poleR=(38, 112 + dy * 0.4, dz * 0.4 - 2),
        )
    add('arm-circles', [ac_pose(0, 10, 0), ac_pose(0, 0, 10), ac_pose(0, -10, 0), ac_pose(0, 0, -10),
                        ac_pose(0, 10, 0), ac_pose(0, 0, -10), ac_pose(0, -10, 0), ac_pose(0, 0, 10), ac_pose(0, 10, 0)],
        seconds=4.0, view='front', surface='none', still=1, sample_count=97)

    # 56. prone-t-raise (straight horizontal T >=155 deg, thumbs-up hover lift)
    add('prone-t-raise', _rep(prone_pose(62.5, 29, 38.5, 27, 8, 0.5), prone_pose(62.5, 29, 38.5, 27, 19, 0.5)),
        seconds=3.0, view='back', surface='floor', still=1)

    # 57. bird-dog (long straight reaching opposite arm & leg)
    bd_r = pose((-28, 49.0, 0), (15, 51.5, 0), (16, 4.5, 14), (12, 28, 16), (16, 4.5, -14), (12, 28, -16),
                (-58, 6.0, 9), (-20, 20, 9), (-58, 6.0, -9), (-20, 20, -9),
                front=(0.1, -0.98, 0), toeL=(-68, 4.5, 9), toeR=(-68, 4.5, -9))
    bd_1 = pose((-28, 49.0, 0), (15, 51.5, 0), (63, 52.5, 13), (39, 50.5, 14), (16, 4.5, -14), (12, 28, -16),
                (-58, 6.0, 9), (-20, 20, 9), (-95.2, 48.0, -9), (-61.6, 45.0, -9),
                front=(0.1, -0.98, 0), toeL=(-68, 4.5, 9), toeR=(-105, 40, -9))
    bd_2 = _swap_sides_sideview(bd_1)
    add('bird-dog', [bd_r, bd_1, bd_r, bd_2, bd_r], seconds=5.0, view='side', surface='floor', still=1)

    # 58. open-book (side-lying stacked knees, smooth physiological 5°->72° thoracic rotation without excessive lumbar shear)
    def ob_pose(sweep_deg):
        u = sweep_deg / 175.0
        chest_rad = math.radians(5.0 + 67.0 * u)
        fy = math.sin(chest_rad)
        fz = math.cos(chest_rad)
        py_pelv = 18.0 - 1.2 * u
        py_chest = 21.1 - 1.2 * u
        bot_z = 39.5 + 11.5 * u
        sh_top_y = py_chest + 15.0 * math.cos(chest_rad)
        sh_top_z = -15.0 * math.sin(chest_rad)
        s_rad = math.radians(-31.0 + 214.0 * u)
        arm_r = 48.0
        hy = max(10.4 if u < 0.2 else 7.0, sh_top_y + arm_r * math.sin(s_rad))
        hz = sh_top_z + arm_r * math.cos(s_rad)
        px = -39.0
        py = max(9.0, sh_top_y + 24.0 * math.sin(s_rad) + 1.2)
        pz = sh_top_z + 24.0 * math.cos(s_rad)
        h_front = (0.0, math.sin(chest_rad * 0.92), math.cos(chest_rad * 0.92))
        return pose(
            (6.0, py_pelv, 0.0), (-37.0, py_chest, 0.0),
            (-23.5, 4.4, bot_z), (-29.5, 9.5, bot_z * 0.52),
            (-36.5, hy, hz), (px, py, pz),
            (36.0, 5.2, 29.0), (6.0, 6.0, 40.0),
            (36.0, 12.2, 29.0), (6.0, 13.0, 40.0),
            front=(0.0, fy, fz),
            pelvis_front=(0.0, 0.0, 1.0),
            pelvis_up=(-1.0, 0.0, 0.0),
            head_dir=(-0.98, 0.10, 0.0),
            head_front=h_front,
            toeL=(36.0, 4.4, 43.0), toeR=(36.0, 11.4, 43.0),
        )
    ob_degs = [0, 22, 44, 66, 88, 110, 132, 154, 175, 175, 154, 132, 110, 88, 66, 44, 22, 0]
    ob_keys = [ob_pose(d) for d in ob_degs]
    ob_times = [0.0, 0.055, 0.11, 0.165, 0.22, 0.275, 0.33, 0.385, 0.44, 0.56, 0.615, 0.67, 0.725, 0.78, 0.835, 0.89, 0.945, 1.0]
    ob_seq, ob_t, ob_s = _pin_pose_sequence(
        ob_keys,
        times=ob_times,
        still=8, substeps=2,
    )
    add('open-book', ob_seq, alternate=[_mirror_x_spec(p) for p in ob_seq],
        times=ob_t, key_times=ob_t, seconds=5.0, view='oblique', surface='floor', still=ob_s, sample_count=65)

    # 59. standing-knee-hug
    skh_0 = stand_side()
    skh_1 = stand_side(handL=(28, 86, 12), poleL=(14, 82, 16), handR=(28, 86, 5), poleR=(14, 82, -10),
                       footL=(22, 54, 9), poleLegL=(34, 84, 10), toeL=(34, 50, 9))
    skh_2 = _swap_sides_sideview(skh_1)
    add('standing-knee-hug', [skh_0, skh_1, skh_0, skh_2, skh_0], seconds=5.0, view='side', surface='none', still=1)

    # 60. lateral-lunge (deep sit-back over stepping leg, truly straight long trailing leg with flat neutral forward foot; alternate)
    ll_0 = stand_front(footL=(-10, 4.8, 0), footR=(10, 4.8, 0), toeL=(-10, 4.0, 14.4), toeR=(10, 4.0, 14.4))
    ll_stepL = stand_front(
        px=-16, py=64, lean_z=4,
        handL=(-28, 80, 18), poleL=(-40, 82, 2),
        handR=(-4, 80, 18), poleR=(8, 82, 2),
        footL=(-44, 4.8, 6), poleLegL=(-44, 38, 22),
        footR=(18, 4.8, 0), poleLegR=(14, 38, 14),
        toeL=(-44, 4.0, 20.4), toeR=(18, 4.0, 14.4),
    )
    ll_L = stand_front(
        px=-36, py=46, lean_z=14,
        handL=(-47, 76, 38), poleL=(-49, 72, 16),
        handR=(-25, 76, 38), poleR=(-23, 72, 16),
        footL=(-46, 4.8, 8), poleLegL=(-48, 36, 28),
        footR=(26, 4.8, 0), poleLegR=(2, 28, 12),
        toeL=(-46, 4.0, 22.4), toeR=(26, 4.0, 14.4),
    )
    ll_seq, ll_times, ll_still = _pin_pose_sequence(
        [ll_0, ll_stepL, ll_L, ll_stepL, ll_0],
        times=[0.0, 0.25, 0.5, 0.75, 1.0], still=2, substeps=3,
    )
    add('lateral-lunge', ll_seq, alternate=[_mirror_x_spec(p) for p in ll_seq],
        seconds=4.0, times=ll_times, key_times=ll_times, view='front', surface='none', still=ll_still, sample_count=25)

    # 61. single-leg-deadlift (truly straight long rear leg >=168 deg, toe clearance >=2.0, alternate)
    sld_0 = stand_side()
    sld_lift = pose(
        (-10, 71, 0), (0, 113, 0),
        (6, 68, 14), (-2, 90, 16), (6, 68, -14), (-2, 90, -16),
        (-6, 4.8, 9), (4, 38, 9),
        (-28, 9.5, -9), (-16, 40, -9),
        front=(0.97, -0.23, 0), toeL=(8.4, 4.0, 9), toeR=(-15, 6.0, -9),
    )
    sld_mid = pose(
        (-10, 71, 0), (14, 106, 0),
        (16, 62, 14), (10, 84, 16), (16, 62, -14), (10, 84, -16),
        (-6, 4.8, 9), (4, 38, 9),
        (-65.5, 34.0, -9), (-37, 50, -9),
        front=(0.81, -0.58, 0), toeL=(8.4, 4.0, 9), toeR=(-68.0, 20.5, -9),
    )
    sld_1 = pose(
        (-10, 71, 0), (33, 73, 0),
        (30, 26, 14), (32, 48, 16), (30, 26, -14), (32, 48, -16),
        (-6, 4.8, 9), (4, 38, 9),
        (-77.0, 68.5, -9), (-43.5, 66.0, -9),
        front=(0.1, -0.98, 0), toeL=(8.4, 4.0, 9), toeR=(-81.5, 55.0, -9),
    )
    sld_seq = [sld_0, sld_lift, sld_mid, sld_1, sld_mid, sld_lift, sld_0]
    add('single-leg-deadlift', sld_seq, alternate=[_swap_sides_sideview(p) for p in sld_seq],
        seconds=4.0, times=[0.0, 0.12, 0.25, 0.50, 0.75, 0.88, 1.0], view='side', surface='none', still=3)

    # 62. bent-knee-calf-raise
    bkc_0 = stand_side(px=-6, py=62, lean_x=8, footL=(2, 4.8, 9), poleLegL=(20, 36, 10), footR=(2, 4.8, -9), poleLegR=(20, 36, -10), toeL=(16, 4.0, 9), toeR=(16, 4.0, -9))
    bkc_1 = stand_side(px=-4, py=70, lean_x=8, footL=(4, 13, 9), poleLegL=(22, 42, 10), footR=(4, 13, -9), poleLegR=(22, 42, -10), toeL=(16, 4.0, 9), toeR=(16, 4.0, -9))
    add('bent-knee-calf-raise', _rep(bkc_0, bkc_1), seconds=3.0, view='side', surface='none', still=1)

    # 63. side-lying-hip-abduction (grounded side/head, locked straight top leg with toes pointing forward +Z; alternate)
    sha_0 = pose((-4, 14.5, 0), (-47, 16.5, 0), (-72, 5.5, 4), (-60, 6.8, 10), (-4, 26.5, 2), (-24, 40.0, -4),
                 (44, 5.5, 8), (24, 6.2, 26), (63.2, 23.0, 0), (29.5, 23.0, 4),
                 front=(0, 0, 1), head_dir=(-0.98, 0.14, 0), toeL=(44, 5.5, 21.5), toeR=(63.2, 23.0, 13.5))
    sha_1 = pose((-4, 14.5, 0), (-47, 16.5, 0), (-72, 5.5, 4), (-60, 6.8, 10), (-4, 26.5, 2), (-24, 40.0, -4),
                 (44, 5.5, 8), (24, 6.2, 26), (59.5, 48.0, 0), (27.8, 35.5, 4),
                 front=(0, 0, 1), head_dir=(-0.98, 0.14, 0), toeL=(44, 5.5, 21.5), toeR=(59.5, 48.0, 13.5))
    sha_seq = _rep(sha_0, sha_1)
    add('side-lying-hip-abduction', sha_seq, alternate=[_mirror_x_spec(p) for p in sha_seq],
        seconds=3.4, view='front', surface='floor', still=1)

    # 64. supine-hamstring-stretch (both hands clasp behind raised thigh, raised foot neutral/dorsiflexed toward face; alternate)
    shs_0 = supine_side(handL=(-4, 34, 12), poleL=(-30, 18, 22), handR=(-4, 34, 6), poleR=(-30, 18, -22),
                        footL=(20, 44, 9), poleLegL=(-14, 46, 9), footR=(42, 4.8, -9), poleLegR=(18, 38, -10),
                        toeL=(13, 56, 9), toeR=(56, 4.0, -9))
    shs_1 = supine_side(handL=(-1, 37, 12), poleL=(-30, 19, 22), handR=(-1, 37, 6), poleR=(-30, 19, -22),
                        footL=(14, 76, 9), poleLegL=(-20, 46, 9), footR=(42, 4.8, -9), poleLegR=(18, 38, -10),
                        toeL=(1, 80, 9), toeR=(56, 4.0, -9))
    shs_seq = [shs_0, shs_1, shs_1, shs_0]
    add('supine-hamstring-stretch', shs_seq, alternate=[_swap_sides_sideview(p) for p in shs_seq],
        seconds=6.0, times=[0.0, 0.25, 0.80, 1.0], view='side', surface='floor', still=1)

    # 65. good-morning (hands folded at chest matching engine.mjs cue without crossing Z=0, clean flat-spine hip hinge)
    gm_0 = stand_side(
        handL=(14, 102, 3.5), poleL=(10, 88, 18),
        handR=(14, 100, -3.5), poleR=(10, 88, -18),
        footL=(0, 4.8, 9), poleLegL=(10, 38, 9),
        footR=(0, 4.8, -9), poleLegR=(10, 38, -9),
        toeL=(14.4, 4.0, 9), toeR=(14.4, 4.0, -9),
    )
    gm_1 = stand_side(
        px=-16, py=68, lean_x=38,
        handL=(34, 96, 3.5), poleL=(24, 82, 18),
        handR=(34, 94, -3.5), poleR=(24, 82, -18),
        footL=(0, 4.8, 9), poleLegL=(8, 38, 9),
        footR=(0, 4.8, -9), poleLegR=(8, 38, -9),
        toeL=(14.4, 4.0, 9), toeR=(14.4, 4.0, -9),
    )
    add('good-morning', _rep(gm_0, gm_1), seconds=3.4, view='side', surface='none', still=1)

    # 66. pike-push-up (straight legs throughout; full-ROM straight-arm to deep pike push-up; front perpendicular to spine_dir)
    pkp_0 = pose((-11.5, 64.6, 0), (23.7, 39.5, 0), (20, 4.5, 14), (8, 28, 17), (20, 4.5, -14), (8, 28, -17),
                 (-41.2, 4.8, 9), (-20.0, 38.0, 9), (-41.2, 4.8, -9), (-20.0, 38.0, -9),
                 front=(-0.581, -0.814, 0), head_dir=(0.82, -0.57, 0), toeL=(-28, 4.2, 9), toeR=(-28, 4.2, -9))
    pkp_mid = pose((-5.5, 61.5, 0), (26.5, 32.5, 0), (20, 4.5, 14), (8, 25, 20), (20, 4.5, -14), (8, 25, -20),
                   (-41.2, 4.8, 9), (-15.0, 36.0, 9), (-41.2, 4.8, -9), (-15.0, 36.0, -9),
                   front=(-0.671, -0.742, 0), head_dir=(0.88, -0.47, 0), toeL=(-28, 4.2, 9), toeR=(-28, 4.2, -9))
    pkp_1 = pose((2.5, 55.5, 0), (28.0, 20.6, 0), (20, 4.5, 14), (8, 22, 24), (20, 4.5, -14), (8, 22, -24),
                 (-41.2, 4.8, 9), (-10.0, 34.0, 9), (-41.2, 4.8, -9), (-10.0, 34.0, -9),
                 front=(-0.807, -0.590, 0), head_dir=(0.94, -0.34, 0), toeL=(-28, 4.2, 9), toeR=(-28, 4.2, -9))
    pkp_seq, pkp_t, pkp_s = _pin_pose_sequence(_rep(pkp_0, pkp_1, mid=pkp_mid), still=2, substeps=4)
    add('pike-push-up', pkp_seq, times=pkp_t, key_times=pkp_t, seconds=3.0, view='side', surface='floor', still=pkp_s, sample_count=49)

    # 67. tuck-hollow-hold (relaxed supine start, neutral/upward toes aligned with horizontal shins)
    th_0 = supine_side(hip_x=-8, hip_y=9.2, sh_x=-51, sh_y=9.8,
                       handL=(-5, 4.0, 20), poleL=(-28, 8.5, 32), handR=(-5, 4.0, -20), poleR=(-28, 8.5, -32),
                       footL=(42, 4.8, 9), poleLegL=(18, 38, 10), footR=(42, 4.8, -9), poleLegR=(18, 38, -10),
                       toeL=(56, 4.0, 9), toeR=(56, 4.0, -9))
    th_1 = supine_side(hip_x=-8, hip_y=11.0, sh_x=-48, sh_y=27.0,
                       handL=(0, 26, 14), poleL=(-26, 18, 16), handR=(0, 26, -14), poleR=(-26, 18, -16),
                       footL=(24, 42, 9), poleLegL=(-5, 44, 10), footR=(24, 42, -9), poleLegR=(-5, 44, -10),
                       toeL=(27, 55, 9), toeR=(27, 55, -9))
    add('tuck-hollow-hold', [th_0, th_1, th_1, th_0], seconds=5.0, times=[0.0, 0.2, 0.8, 1.0],
        view='side', surface='floor', still=1)

    # 68. hamstring-walkout (supine, arms relaxed flat at sides with outward-up elbow poles so ForeArm rests flat without dipping, glutes grounded at bottom, minAnkleY >= 3.5)
    hw_0 = supine_side(hip_x=-8, hip_y=8.2, sh_x=-51, sh_y=8.8,
                       handL=(-5.0, 3.2, 22.0), poleL=(-28.0, 9.0, 36.0), handR=(-5.0, 3.2, -22.0), poleR=(-28.0, 9.0, -36.0),
                       footL=(36, 4.8, 9), poleLegL=(14, 36, 10), footR=(36, 4.8, -9), poleLegR=(14, 36, -10),
                       toeL=(50.4, 4.0, 9), toeR=(50.4, 4.0, -9))
    hw_1 = supine_side(hip_x=-8, hip_y=28, sh_x=-51, sh_y=9.2,
                       handL=(-5.0, 3.2, 22.0), poleL=(-28.0, 9.0, 36.0), handR=(-5.0, 3.2, -22.0), poleR=(-28.0, 9.0, -36.0),
                       footL=(52, 4.8, 9), poleLegL=(26, 34, 10), footR=(40, 4.8, -9), poleLegR=(18, 36, -10),
                       toeL=(64, 12, 9), toeR=(54, 6, -9))
    hw_2 = supine_side(hip_x=-8, hip_y=22, sh_x=-51, sh_y=9.2,
                       handL=(-5.0, 3.2, 22.0), poleL=(-28.0, 9.0, 36.0), handR=(-5.0, 3.2, -22.0), poleR=(-28.0, 9.0, -36.0),
                       footL=(56.5, 5.0, 9), poleLegL=(26, 24, 9), footR=(54.0, 5.0, -9), poleLegR=(25, 24, -9),
                       toeL=(66.5, 15.0, 9), toeR=(64.0, 15.0, -9))
    hw_seq, hw_t, hw_s = _pin_pose_sequence([hw_0, hw_1, hw_2, hw_1, hw_0], still=2, substeps=4)
    add('hamstring-walkout', hw_seq, times=hw_t, key_times=hw_t, seconds=6.0, view='side', surface='floor', still=hw_s, sample_count=33)

    # 69. forearm-plank & 70. hardstyle-plank (strictly anterior knee poles below hip-ankle line, forward-tucked toes under balls of feet; PRESERVE CONTRACT: still[0].slice(1) === at(0)[0].slice(1), still[1][0] !== at(0)[1][0])
    fp_0 = plank_side(hip_x=-14, hip_y=23.5, sh_x=29, sh_y=29.0,
                      handL=(51.4, 4.8, 14), poleL=(29, 4.8, 14), handR=(51.4, 4.8, -14), poleR=(29, 4.8, -14),
                      footL=(-80.8, 17.5, 9), poleLegL=(-47.5, 11.0, 9), footR=(-80.8, 17.5, -9), poleLegR=(-47.5, 11.0, -9),
                      toeL=(-74.8, 4.2, 9), toeR=(-74.8, 4.2, -9))
    fp_1 = plank_side(hip_x=-14, hip_y=28.5, sh_x=29, sh_y=29.0,
                      handL=(51.4, 4.8, 14), poleL=(29, 4.8, 14), handR=(51.4, 4.8, -14), poleR=(29, 4.8, -14),
                      footL=(-80.2, 17.5, 9), poleLegL=(-47.5, 13.0, 9), footR=(-80.2, 17.5, -9), poleLegR=(-47.5, 13.0, -9),
                      toeL=(-74.2, 4.2, 9), toeR=(-74.2, 4.2, -9))
    add('forearm-plank', [fp_0, fp_1, fp_1, fp_0], seconds=5.0, times=[0.0, 0.15, 0.85, 1.0],
        view='side', surface='floor', still=1)

    hp_0 = plank_side(hip_x=-14, hip_y=22.5, sh_x=29, sh_y=29.0,
                      handL=(51.4, 4.8, 14), poleL=(29, 4.8, 14), handR=(51.4, 4.8, -14), poleR=(29, 4.8, -14),
                      footL=(-80.9, 17.5, 9), poleLegL=(-47.5, 10.5, 9), footR=(-80.9, 17.5, -9), poleLegR=(-47.5, 10.5, -9),
                      toeL=(-74.9, 4.2, 9), toeR=(-74.9, 4.2, -9))
    hp_1 = plank_side(hip_x=-14, hip_y=31.5, sh_x=29, sh_y=29.0,
                      handL=(51.4, 4.8, 14), poleL=(29, 4.8, 14), handR=(51.4, 4.8, -14), poleR=(29, 4.8, -14),
                      footL=(-79.6, 17.5, 9), poleLegL=(-47.5, 14.5, 9), footR=(-79.6, 17.5, -9), poleLegR=(-47.5, 14.5, -9),
                      toeL=(-73.6, 4.2, 9), toeR=(-73.6, 4.2, -9))
    add('hardstyle-plank', [hp_0, hp_1, hp_1, hp_0], seconds=5.0, times=[0.0, 0.13, 0.87, 1.0],
        key_times=[0.0, 0.13, 0.87, 1.0], view='side', surface='floor', still=1, sample_count=19)

    # 71. kneeling-lat-stretch (hands grounded on floor from start, hips stacked directly over knees, neutral laces-down feet)
    kls_0 = pose((-26, 45, 0), (14, 42, 0), (48, 4.2, 14), (31, 24, 15), (48, 4.2, -14), (31, 24, -15),
                 (-58, 6.2, 9), (-26, 10, 9), (-58, 6.2, -9), (-26, 10, -9),
                 front=(0.08, -0.99, 0), toeL=(-70, 4.2, 9), toeR=(-70, 4.2, -9))
    kls_1 = pose((-26, 45, 0), (10, 21, 0), (48, 4.2, 14), (30, 14, 15), (48, 4.2, -14), (30, 14, -15),
                 (-58, 6.2, 9), (-26, 10, 9), (-58, 6.2, -9), (-26, 10, -9),
                 front=(0.55, -0.83, 0), toeL=(-70, 4.2, 9), toeR=(-70, 4.2, -9))
    add('kneeling-lat-stretch', _rep(kls_0, kls_1), seconds=5.0, view='side', surface='floor', still=1)

    # 72. slow-mountain-climber & 73. mountain-climber-sprint (locked straight rear leg < 15 deg, forward-tucked toes, staggered alternating sprint switch with zero double-tuck)
    mc_0 = plank_side(footL=(-80.5, 17.5, 9), poleLegL=(-47.5, 25.5, 9), toeL=(-74.5, 4.2, 9),
                      footR=(-80.5, 17.5, -9), poleLegR=(-47.5, 25.5, -9), toeR=(-74.5, 4.2, -9))
    mc_1 = plank_side(footL=(-12, 22, 9), poleLegL=(10, 32, 9), toeL=(-14, 9.0, 9),
                      footR=(-80.5, 17.5, -9), poleLegR=(-47.5, 25.5, -9), toeR=(-74.5, 4.2, -9))
    mc_mid = plank_side(footL=(-34, 24, 9), poleLegL=(-8, 28, 9), toeL=(-36, 11.0, 9),
                        footR=(-80.5, 17.5, -9), poleLegR=(-47.5, 25.5, -9), toeR=(-74.5, 4.2, -9))
    mc_stride_LR = plank_side(footL=(-70, 18.5, 9), poleLegL=(-42, 22.0, 9), toeL=(-66, 5.5, 9),
                              footR=(-22, 22.5, -9), poleLegR=(0, 32.0, -9), toeR=(-24, 9.5, -9))
    mc_stride_RL = _swap_sides_sideview(mc_stride_LR)
    mc_2 = _swap_sides_sideview(mc_1)
    mc_mid2 = _swap_sides_sideview(mc_mid)
    smc_seq, smc_t, smc_s = _pin_pose_sequence(
        [mc_0, mc_mid, mc_1, mc_mid, mc_0, mc_mid2, mc_2, mc_mid2, mc_0],
        still=2, substeps=4,
    )
    add('slow-mountain-climber', smc_seq, seconds=3.6, times=smc_t, key_times=smc_t,
        view='side', surface='floor', still=smc_s, sample_count=81)
    mcs_seq, mcs_t, mcs_s = _pin_pose_sequence(
        [mc_1, mc_stride_LR, mc_2, mc_stride_RL, mc_1],
        still=0, substeps=4,
    )
    add('mountain-climber-sprint', mcs_seq, seconds=1.2, times=mcs_t, key_times=mcs_t,
        view='side', surface='floor', still=mcs_s, sample_count=65)

    # 74. skater-step & 75. skater-bound (neutral forward-angled trailing foot on skater-step, zero ankle flip)
    sk_0 = stand_front(px=0, py=64, lean_z=10)
    sk_stepL = stand_front(px=-19, py=62, lean_z=12,
                           handL=(-36, 65, 0), poleL=(-36, 90, -6), handR=(0, 68, 12), poleR=(-2, 90, 6),
                           footL=(-26, 4.8, 2), poleLegL=(-28, 36, 22), footR=(2, 20, -10), poleLegR=(-6, 44, 4),
                           toeL=(-26, 4.0, 16), toeR=(6, 12, 2))
    sk_L = stand_front(px=-38, py=56, lean_z=16, handL=(-56, 62, -6), poleL=(-50, 88, -10), handR=(-16, 66, 18), poleR=(-22, 86, 14),
                       footL=(-42, 4.8, 4), poleLegL=(-44, 34, 24), footR=(-4, 11.5, -22), poleLegR=(-16, 34, -4),
                       toeL=(-42, 4.0, 18), toeR=(-2, 4.2, -10))
    sk_stepR = _mirror_x_spec(sk_stepL)
    sk_R = _mirror_x_spec(sk_L)
    add('skater-step', [sk_0, sk_stepL, sk_L, sk_stepL, sk_0, sk_stepR, sk_R, sk_stepR, sk_0],
        seconds=4.0, view='front', surface='none', still=2, sample_count=49)

    skb_air = stand_front(px=0, py=76, lean_z=14, handL=(-28, 92, 16), poleL=(-32, 106, -4), handR=(28, 92, 16), poleR=(32, 106, -4),
                          footL=(-18, 22, 10), poleLegL=(-20, 52, 22), footR=(18, 22, -6), poleLegR=(20, 52, 12),
                          toeL=(-18, 16, 20), toeR=(18, 16, 6))
    skb_L = stand_front(px=-44, py=50, lean_z=18, handL=(-64, 58, -8), poleL=(-58, 84, -12), handR=(-16, 60, 22), poleR=(-26, 82, 16),
                        footL=(-48, 4.8, 4), poleLegL=(-50, 32, 26), footR=(-8, 22, -20), poleLegR=(-22, 34, -8),
                        toeL=(-48, 4.0, 18), toeR=(-4, 11, -14))
    skb_R = _mirror_x_spec(skb_L)
    add('skater-bound', [skb_L, skb_L, skb_air, skb_R, skb_R, skb_air, skb_L],
        seconds=2.8, times=[0.0, 0.22, 0.36, 0.50, 0.72, 0.86, 1.0],
        view='front', surface='none', still=3, sample_count=65)

    # 76. pogo-hop & 77. single-leg-pogo (stiff elastic ankle hops with tall soft-straight knees)
    pg_0 = stand_side(px=0, py=70.5, lean_x=2, handL=(12, 82, 14), poleL=(-4, 92, 16), handR=(12, 82, -14), poleR=(-4, 92, -16),
                      footL=(2, 4.8, 9), poleLegL=(10, 39, 9), footR=(2, 4.8, -9), poleLegR=(10, 39, -9))
    pg_air = stand_side(px=0, py=88.0, lean_x=2, handL=(14, 100, 14), poleL=(-4, 110, 16), handR=(14, 100, -14), poleR=(-4, 110, -16),
                        footL=(2, 19, 9), poleLegL=(8, 55, 9), footR=(2, 19, -9), poleLegR=(8, 55, -9),
                        toeL=(10, 9, 9), toeR=(10, 9, -9))
    add('pogo-hop', [pg_0, pg_air, pg_0], seconds=0.65, view='side', surface='none', still=1)

    slp_0 = stand_side(px=0, py=70.5, lean_x=2, handL=(14, 84, 14), poleL=(-4, 94, 16), handR=(14, 84, -14), poleR=(-4, 94, -16),
                       footL=(2, 4.8, 9), poleLegL=(10, 39, 9), footR=(-10, 34, -9), poleLegR=(18, 52, -9),
                       toeL=(16.4, 4.0, 9), toeR=(-20, 26, -9))
    slp_air = stand_side(px=0, py=86.5, lean_x=2, handL=(16, 100, 14), poleL=(-4, 110, 16), handR=(16, 100, -14), poleR=(-4, 110, -16),
                         footL=(2, 18, 9), poleLegL=(8, 54, 9), footR=(-10, 50, -9), poleLegR=(18, 68, -9),
                         toeL=(10, 9, 9), toeR=(10, 42, -9))
    slp_seq = [slp_0, slp_air, slp_0]
    add('single-leg-pogo', slp_seq, alternate=[_swap_sides_sideview(p) for p in slp_seq],
        seconds=0.65, view='side', surface='none', still=1)

    # 78. high-knee-sprint (rapid in-place sprint, knees to hip height, clean sagittal running pump in front of torso)
    hks_1 = stand_side(px=0, py=72, lean_x=8,
                       handL=(12, 90, 15), poleL=(-10, 90, 16),
                       handR=(28, 112, -15), poleR=(12, 90, -16),
                       footL=(22, 48, 9), poleLegL=(34, 80, 10),
                       footR=(0, 4.8, -9), poleLegR=(12, 40, -10),
                       toeL=(30, 38, 9), toeR=(14.4, 4.0, -9))
    hks_mid = stand_side(px=0, py=72, lean_x=8,
                         handL=(18, 96, 15), poleL=(2, 90, 16),
                         handR=(18, 96, -15), poleR=(2, 90, -16),
                         footL=(10, 26, 9), poleLegL=(22, 60, 10),
                         footR=(8, 22, -9), poleLegR=(20, 56, -10),
                         toeL=(20, 16, 9), toeR=(18, 12, -9))
    hks_2 = _swap_sides_sideview(hks_1)
    add('high-knee-sprint', [hks_1, hks_mid, hks_2, hks_mid, hks_1], seconds=0.75, view='side', surface='none', still=0, sample_count=21)

    # 79. step-jack & 80. jumping-jack (upright light side-step & tall overhead straight-arm sweep)
    sj_0 = stand_front(handL=(-17, 68, 4), poleL=(-26, 92, -2), handR=(17, 68, 4), poleR=(26, 92, -2),
                       footL=(-10, 4.8, 0), footR=(10, 4.8, 0))
    sj_midL = stand_front(py=71.0, handL=(-58, 114, 4), poleL=(-36, 114, -2), handR=(58, 114, 4), poleR=(36, 114, -2),
                          footL=(-20, 4.8, 0), poleLegL=(-18, 38, 14), footR=(10, 4.8, 0), poleLegR=(10, 38, 14))
    sj_L = stand_front(py=70.5, handL=(-12, 160, 4), poleL=(-22, 134, 0), handR=(12, 160, 4), poleR=(22, 134, 0),
                       footL=(-28, 4.8, 0), poleLegL=(-22, 38, 12), footR=(10, 4.8, 0), poleLegR=(10, 38, 12))
    sj_midR = _mirror_x_spec(sj_midL)
    sj_R = _mirror_x_spec(sj_L)
    add('step-jack', [sj_0, sj_midL, sj_L, sj_midL, sj_0, sj_midR, sj_R, sj_midR, sj_0],
        seconds=3.8, view='front', surface='none', still=2, sample_count=49)

    jj_air = stand_front(py=79, handL=(-61.5, 125, 4), poleL=(-38, 119, -2), handR=(61.5, 125, 4), poleR=(38, 119, -2),
                         footL=(-26, 14, 0), poleLegL=(-20, 46, 14), footR=(26, 14, 0), poleLegR=(20, 46, 14),
                         toeL=(-32, 8, 12), toeR=(32, 8, 12))
    jj_out = stand_front(py=69.5, handL=(-12, 160, 4), poleL=(-22, 134, 0), handR=(12, 160, 4), poleR=(22, 134, 0),
                         footL=(-30, 4.8, 0), poleLegL=(-24, 37, 14), footR=(30, 4.8, 0), poleLegR=(24, 37, 14))
    add('jumping-jack', [sj_0, jj_air, jj_out, jj_air, sj_0], seconds=1.5, view='front', surface='none', still=2, sample_count=49)

    # 81. step-back-burpee, 82. burpee, 83. sprawl-jump (clean push-up bottom with hands beside chest & straight legs, tall straight vertical jump)
    sbb_stand = stand_side()
    sbb_mid = stand_side(px=-8, py=56, lean_x=16, handL=(24, 62, 14), poleL=(10, 68, 16), handR=(24, 62, -14), poleR=(10, 68, -16),
                         footL=(0, 4.8, 9), poleLegL=(22, 36, 9), footR=(0, 4.8, -9), poleLegR=(22, 36, -9),
                         toeL=(14.4, 4.0, 9), toeR=(14.4, 4.0, -9))
    sbb_crouch = stand_side(px=-14, py=36, lean_x=28, handL=(28, 4.5, 14), poleL=(14, 26, 18), handR=(28, 4.5, -14), poleR=(14, 26, -18),
                            footL=(-2, 5.2, 9), poleLegL=(20, 34, 9), footR=(-2, 5.2, -9), poleLegR=(20, 34, -9),
                            toeL=(12, 4.0, 9), toeR=(12, 4.0, -9), pelvis_front=None)
    sbb_tuck = plank_side(hip_x=-14, hip_y=42, sh_x=29, sh_y=50,
                          footL=(-28, 31, 9), poleLegL=(0, 28, 9), toeL=(-28, 17, 9),
                          footR=(-28, 31, -9), poleLegR=(0, 28, -9), toeR=(-28, 17, -9))
    sbb_kick = plank_side(hip_x=-14, hip_y=42, sh_x=29, sh_y=50,
                          footL=(-60, 21.0, 9), poleLegL=(-32, 21, 9), toeL=(-60, 8.0, 9),
                          footR=(-60, 21.0, -9), poleLegR=(-32, 21, -9), toeR=(-60, 8.0, -9))
    sbb_stepR = plank_side(hip_x=-14, hip_y=40, sh_x=28, sh_y=49,
                           footL=(-2, 5.2, 9), poleLegL=(20, 34, 9), toeL=(12, 4.0, 9),
                           footR=(-40, 25.0, -9), poleLegR=(-14, 26, -9), toeR=(-42, 11.5, -9))
    sbb_split = plank_side(footL=(-2, 5.2, 9), poleLegL=(20, 34, 9), toeL=(12, 4.0, 9),
                           footR=(-76.4, 17.5, -9), poleLegR=(-45, 24, -9), toeR=(-70.4, 4.2, -9))
    sbb_stepL = plank_side(footL=(-46, 24.5, 9), poleLegL=(-22, 24, 9), toeL=(-48, 11.5, 9),
                           footR=(-76.4, 17.5, -9), poleLegR=(-45, 24, -9), toeR=(-70.4, 4.2, -9))
    sbb_stepL2 = plank_side(footL=(-62, 20.5, 9), poleLegL=(-35, 22, 9), toeL=(-60, 7.5, 9),
                            footR=(-76.4, 17.5, -9), poleLegR=(-45, 24, -9), toeR=(-70.4, 4.2, -9))
    sbb_plank = plank_side()
    sbb_seq, sbb_t, sbb_s = _pin_pose_sequence(
        [sbb_stand, sbb_mid, sbb_crouch, sbb_stepR, sbb_split, sbb_stepL, sbb_stepL2, sbb_plank, sbb_stepL2, sbb_stepL, sbb_split, sbb_stepR, sbb_crouch, sbb_mid, sbb_stand],
        still=7, substeps=4,
    )
    add('step-back-burpee', sbb_seq,
        seconds=4.8, times=sbb_t, key_times=sbb_t, view='side', surface='floor', still=sbb_s, sample_count=97)

    burp_reach = stand_side(px=-4, py=72, lean_x=8, handL=(18, 124, 14), poleL=(14, 108, 17), handR=(18, 124, -14), poleR=(14, 108, -17),
                            footL=(0, 6.0, 9), poleLegL=(16, 40, 9), footR=(0, 6.0, -9), poleLegR=(16, 40, -9))
    burp_lower = stand_side(px=-2, py=71.8, lean_x=4, handL=(10, 96, 14), poleL=(4, 96, 17), handR=(10, 96, -14), poleR=(4, 96, -17),
                            footL=(0, 4.8, 9), poleLegL=(12, 38, 9), footR=(0, 4.8, -9), poleLegR=(12, 38, -9))
    burp_jump = stand_side(px=0, py=92, handL=(4, 180, 14), poleL=(14, 156, 16), handR=(4, 180, -14), poleR=(14, 156, -16),
                           footL=(0, 22, 9), poleLegL=(6, 58, 9), footR=(0, 22, -9), poleLegR=(6, 58, -9),
                           toeL=(10, 14, 9), toeR=(10, 14, -9))
    burp_plank = plank_side(hip_x=-14, hip_y=40.5, sh_x=29, sh_y=47.5,
                            handL=(24, 4.5, 15.5), poleL=(17, 28, 19), handR=(24, 4.5, -15.5), poleR=(17, 28, -19),
                            footL=(-76.8, 17.5, 9), poleLegL=(-45.5, 22.0, 9),
                            footR=(-76.8, 17.5, -9), poleLegR=(-45.5, 22.0, -9),
                            toeL=(-70.8, 4.2, 9), toeR=(-70.8, 4.2, -9))
    burp_mid = plank_side(hip_x=-10, hip_y=30.0, sh_x=33, sh_y=34.0, handL=(23, 4.5, 16.0), poleL=(13, 48, 26), handR=(23, 4.5, -16.0), poleR=(13, 48, -26),
                          footL=(-76.2, 17.6, 9), poleLegL=(-43.0, 19.0, 9), footR=(-76.2, 17.6, -9), poleLegR=(-43.0, 19.0, -9),
                          toeL=(-70.2, 4.2, 9), toeR=(-70.2, 4.2, -9))
    burp_chest = plank_side(hip_x=-6, hip_y=18.5, sh_x=37, sh_y=20.0, handL=(22, 4.5, 16.0), poleL=(14, 68, 28), handR=(22, 4.5, -16.0), poleR=(14, 68, -28),
                            footL=(-75.5, 17.6, 9), poleLegL=(-41.0, 14.0, 9), footR=(-75.5, 17.6, -9), poleLegR=(-41.0, 14.0, -9),
                            toeL=(-69.5, 4.2, 9), toeR=(-69.5, 4.2, -9))
    burp_seq, burp_t, burp_s = _pin_pose_sequence(
        [sbb_stand, sbb_mid, sbb_crouch, sbb_tuck, sbb_kick, burp_plank, burp_mid, burp_chest, burp_mid, burp_plank, sbb_kick, sbb_tuck, sbb_crouch, sbb_mid, burp_reach, burp_jump, burp_reach, burp_lower, sbb_stand],
        still=7, substeps=4,
    )
    add('burpee', burp_seq,
        seconds=3.4, times=burp_t, key_times=burp_t, view='side', surface='floor', still=burp_s, sample_count=161)

    sprawl_seq, sprawl_t, sprawl_s = _pin_pose_sequence(
        [sbb_stand, sbb_mid, sbb_crouch, sbb_tuck, sbb_kick, sbb_plank, sbb_kick, sbb_tuck, sbb_crouch, sbb_mid, burp_reach, burp_jump, burp_reach, sbb_stand],
        still=5, substeps=4,
    )
    add('sprawl-jump', sprawl_seq,
        seconds=2.6, times=sprawl_t, key_times=sprawl_t, view='side', surface='floor', still=sprawl_s, sample_count=113)

    # 84. shadow-boxing (torso rotation + extended ~150 deg straight punches)
    sb_g = stand_front(px=0, py=68, lean_z=6, handL=(-10, 108, 22), poleL=(-20, 86, 8), handR=(12, 110, 20), poleR=(22, 86, 6),
                       footL=(-12, 4.8, 10), poleLegL=(-12, 38, 24), footR=(12, 4.8, -10), poleLegR=(12, 38, 6))
    sb_L = stand_front(px=0, py=68, lean_z=8, front=(0.30, -0.18, 0.94),
                       handL=(-4, 114, 57.2), poleL=(-16, 100, 32), handR=(14, 110, 16), poleR=(24, 86, 2),
                       footL=(-12, 4.8, 10), poleLegL=(-12, 38, 24), footR=(12, 4.8, -10), poleLegR=(12, 38, 6))
    sb_R = stand_front(px=0, py=68, lean_z=8, front=(-0.30, -0.18, 0.94),
                       handL=(-14, 108, 16), poleL=(-24, 86, 2), handR=(4, 114, 57.2), poleR=(16, 100, 32),
                       footL=(-12, 4.8, 10), poleLegL=(-12, 38, 24), footR=(12, 4.8, -10), poleLegR=(12, 38, 6))
    add('shadow-boxing', [sb_g, sb_L, sb_g, sb_R, sb_g], seconds=2.4, view='oblique', surface='none', still=1)

    # 85. standing-cross-crunch (hands stay lightly behind ears while torso genuinely rotates opposite elbow across to lifted knee)
    scc_0 = stand_front(handL=(-14, 126, 6), poleL=(-30, 110, 8), handR=(14, 126, 6), poleR=(30, 110, 8))
    scc_L = stand_front(px=0, py=70.5, lean_z=10, front=(-0.50, -0.16, 0.85),
                        handL=(-22, 120, -2), poleL=(-34, 108, -10),
                        handR=(6, 120, 16), poleR=(4, 94, 24),
                        footL=(-8, 52, 18), poleLegL=(-6, 86, 26), footR=(10, 4.8, 0), poleLegR=(12, 38, 16),
                        toeL=(-8, 44, 28))
    scc_R = _mirror_x_spec(scc_L)
    add('standing-cross-crunch', [scc_0, scc_L, scc_0, scc_R, scc_0], seconds=3.2, view='front', surface='none', still=1)

    # 86. nordic-hamstring (NEW: kneeling, heels anchored behind, rigid eccentric forward lean + mat catch, zero knee floor-clamp lift)
    nh_0 = pose((0, 43, 0), (0, 86, 0), (18, 72, 12), (8, 66, 16), (18, 72, -12), (8, 66, -16),
                (-31, 4.8, 9), (0, 10, 10), (-31, 4.8, -9), (0, 10, -10),
                front=(1, 0, 0), toeL=(-42, 4.0, 9), toeR=(-42, 4.0, -9))
    nh_mid = pose((16, 38, 0), (40, 74, 0), (44, 56, 14), (34, 56, 16), (44, 56, -14), (34, 56, -16),
                  (-31, 4.8, 9), (0, 11, 10), (-31, 4.8, -9), (0, 11, -10),
                  front=(0.8, -0.6, 0), toeL=(-42, 4.0, 9), toeR=(-42, 4.0, -9))
    nh_lo = pose((30, 26.5, 0), (67, 46.5, 0), (72, 4.2, 14), (58, 24, 18), (72, 4.2, -14), (58, 24, -18),
                 (-31, 4.8, 9), (0, 12.5, 10), (-31, 4.8, -9), (0, 12.5, -10),
                 front=(0.475, -0.88, 0), toeL=(-42, 4.0, 9), toeR=(-42, 4.0, -9))
    add('nordic-hamstring', _rep(nh_0, nh_lo, nh_mid), seconds=4.2, view='side', surface='floor', still=1, sample_count=23)

    # 87. jump-lunge (textbook contralateral ~90° arm swing: opposite arm drives forward as front leg lands, explosive switch)
    jl_L = stand_side(
        px=0, py=44, lean_x=6,
        handL=(2, 54, 15), poleL=(-20, 68, 18),
        handR=(26, 78, -14), poleR=(6, 62, -18),
        footL=(24, 4.8, 9), poleLegL=(30, 34, 9),
        footR=(-33, 16.5, -9), poleLegR=(-12, 14, -9),
        toeL=(38.4, 4.0, 9), toeR=(-26.0, 4.0, -9),
    )
    jl_air = stand_side(
        px=0, py=84, lean_x=4,
        handL=(22, 114, 15), poleL=(0, 98, 18),
        handR=(22, 114, -15), poleR=(0, 98, -18),
        footL=(6, 24, 9), poleLegL=(14, 56, 9),
        footR=(-6, 24, -9), poleLegR=(4, 56, -9),
        toeL=(16, 14, 9), toeR=(4, 14, -9),
    )
    jl_R = _swap_sides_sideview(jl_L)
    add('jump-lunge', [jl_L, jl_air, jl_R, jl_air, jl_L], seconds=2.0, view='side', surface='none', still=1, sample_count=25)

    # 88. jump-squat (NEW: parallel squat -> explosive vertical jump -> soft absorb, clean toe clearance >= 3.5u)
    add('jump-squat', [sq_lo, sq_mid, burp_jump, sq_mid, sq_lo], seconds=1.8, view='side', surface='none', still=2, sample_count=25)

    # 89. archer-push-up (straight-arm center lockout, strictly anterior knee poles below hip-ankle, forward-tucked toes >= 3.5u)
    ap_c = pose(
        (0, 34.5, -1.0), (0, 39.5, 41.8),
        (-32.5, 4.0, 25.5), (-35, 22, 22.0), (32.5, 4.0, 25.5), (35, 22, 22.0),
        (-10.0, 17.5, -69.5), (-9.5, 15.5, -35.3), (10.0, 17.5, -69.5), (9.5, 15.5, -35.3),
        front=(0, -0.98, 0.14), head_dir=(0, 0.25, 0.96),
        toeL=(-10.0, 4.4, -63.5), toeR=(10.0, 4.4, -63.5),
    )
    ap_mid = pose(
        (-7.5, 27.0, -1.5), (-12.5, 28.5, 41.0),
        (-32.5, 4.0, 25.5), (-39, 21, 19.0), (32.5, 4.0, 25.5), (15, 18, 27.5),
        (-10.0, 17.5, -69.5), (-13.5, 13.5, -35.3), (10.0, 17.5, -69.5), (5.5, 13.5, -35.3),
        front=(0, -0.98, 0.14), head_dir=(0, 0.25, 0.96),
        toeL=(-10.0, 4.4, -63.5), toeR=(10.0, 4.4, -63.5),
    )
    ap_L = pose(
        (-15.0, 20.5, -2.0), (-25.5, 18.0, 40.5),
        (-32.5, 4.0, 25.5), (-43, 22, 16.0), (32.5, 4.0, 25.5), (3, 15, 32.0),
        (-10.0, 17.5, -69.5), (-17.5, 11.5, -35.3), (10.0, 17.5, -69.5), (2.0, 11.5, -35.3),
        front=(0, -0.98, 0.14), head_dir=(0, 0.25, 0.96),
        toeL=(-10.0, 4.4, -63.5), toeR=(10.0, 4.4, -63.5),
    )
    ap_push_seq, ap_push_t, ap_push_s = _pin_pose_sequence([ap_c, ap_mid, ap_L, ap_mid, ap_c], still=2, substeps=6)
    add('archer-push-up', ap_push_seq, alternate=[_mirror_x_spec(p) for p in ap_push_seq],
        seconds=3.4, times=ap_push_t, key_times=ap_push_t, view='front', surface='floor', still=ap_push_s, sample_count=49)

    # 90. pseudo-planche-push-up (locked straight top lockout, forward shoulder lean, anterior knee poles & forward-tucked toes)
    pppu_hi = plank_side(hip_x=-11, hip_y=36.0, sh_x=31, sh_y=41.5,
                         handL=(4, 4.5, 15), poleL=(12, 23, 17), handR=(4, 4.5, -15), poleR=(12, 23, -17),
                         footL=(-77.0, 17.5, 9), poleLegL=(-44, 18.0, 9), footR=(-77.0, 17.5, -9), poleLegR=(-44, 18.0, -9),
                         toeL=(-71.0, 4.2, 9), toeR=(-71.0, 4.2, -9))
    pppu_mid = plank_side(hip_x=-9.5, hip_y=27.0, sh_x=33.0, sh_y=30.0,
                          handL=(4, 4.5, 15), poleL=(0, 21, 20), handR=(4, 4.5, -15), poleR=(0, 21, -20),
                          footL=(-76.4, 17.5, 9), poleLegL=(-43, 15.0, 9), footR=(-76.4, 17.5, -9), poleLegR=(-43, 15.0, -9),
                          toeL=(-70.4, 4.2, 9), toeR=(-70.4, 4.2, -9))
    pppu_lo = plank_side(hip_x=-8, hip_y=18.5, sh_x=35, sh_y=20.0,
                         handL=(4, 4.5, 15), poleL=(-6, 20, 20), handR=(4, 4.5, -15), poleR=(-6, 20, -20),
                         footL=(-74.9, 17.5, 9), poleLegL=(-41.5, 11.5, 9), footR=(-74.9, 17.5, -9), poleLegR=(-41.5, 11.5, -9),
                         toeL=(-68.9, 4.2, 9), toeR=(-68.9, 4.2, -9))
    pppu_seq, pppu_t, pppu_s = _pin_pose_sequence(_rep(pppu_hi, pppu_lo, pppu_mid), still=2, substeps=6)
    add('pseudo-planche-push-up', pppu_seq,
        seconds=3.2, times=pppu_t, key_times=pppu_t, view='side', surface='floor', still=pppu_s, sample_count=37)

    # 91. pistol-squat (straight extended forward counterbalance arms, locked extended free leg, deep single-leg squat; alternate)
    ps_hi = stand_side(px=0, py=71.5, handL=(44, 112, 14), poleL=(22, 110, 15), handR=(44, 112, -14), poleR=(22, 110, -15),
                       footL=(0, 4.8, 9), poleLegL=(16, 40, 9), footR=(46, 22.8, -9), poleLegR=(30, 54, -9),
                       toeL=(14.4, 4.0, 9), toeR=(54, 34, -9))
    ps_mid = stand_side(px=-8, py=51.0, lean_x=20, handL=(52, 88, 14), poleL=(30, 86, 15), handR=(52, 88, -14), poleR=(30, 86, -15),
                        footL=(0, 4.8, 9), poleLegL=(22, 32, 9), footR=(48.5, 16.8, -9), poleLegR=(26, 42, -9),
                        toeL=(14.4, 4.0, 9), toeR=(56, 28, -9))
    ps_lo = stand_side(px=-12, py=32.0, lean_x=36, handL=(60, 68, 14), poleL=(38, 66, 15), handR=(60, 68, -14), poleR=(38, 66, -15),
                       footL=(0, 4.8, 9), poleLegL=(24, 27, 9), footR=(51.0, 14.5, -9), poleLegR=(20, 30, -9),
                       toeL=(14.4, 4.0, 9), toeR=(58.5, 26, -9))
    ps_raw, ps_t, ps_s = _pin_pose_sequence(_rep(ps_hi, ps_lo, ps_mid), still=2, substeps=4)
    add('pistol-squat', ps_raw, alternate=[_swap_sides_sideview(p) for p in ps_raw],
        seconds=4.0, times=ps_t, key_times=ps_t, view='side', surface='none', still=ps_s, sample_count=41)

    # 92. v-up (straight hollow legs -> pinned pure-sagittal arm arc to V-pike toe touch -> controlled lower)
    vu_lo = supine_side(hip_x=-6, hip_y=9.4, sh_x=-49, sh_y=12.4,
                        handL=(-95, 22.4, 13.5), poleL=(-72, 18.0, 14.5), handR=(-95, 22.4, -13.5), poleR=(-72, 18.0, -14.5),
                        footL=(61.0, 13.0, 9), poleLegL=(27.5, 11.2, 9), footR=(61.0, 13.0, -9), poleLegR=(27.5, 11.2, -9),
                        toeL=(72, 22.0, 9), toeR=(72, 22.0, -9))
    # 92. v-up (true circular-arc straight legs <= 12 deg knee flex across all frames & subframes, arms sweep cleanly overhead to ankles)
    def vu_step(u):
        # u in [0, 1]: 0=hollow supine, 1=V-up peak
        px = -6.0 + 2.0 * u
        py = 9.4
        # Torso angle from -X (0=horizontal supine, 74 deg=V-up peak)
        t_rad = math.radians(6.0 + 68.0 * u)
        cx = px - 43.2 * math.cos(t_rad)
        cy = py + 43.2 * math.sin(t_rad)
        # Straight leg along exact circle R=67.15u around pelvis (leg angle from +X: 4 deg -> 71 deg)
        l_rad = math.radians(4.0 + 67.0 * u)
        fx = px + 67.15 * math.cos(l_rad)
        fy = py + 67.15 * math.sin(l_rad)
        # Anterior knee pole strictly 12u toward (-X, +Y) normal
        kx = px + 33.6 * math.cos(l_rad) - 12.0 * math.sin(l_rad)
        ky = py + 33.6 * math.sin(l_rad) + 12.0 * math.cos(l_rad)
        tx = fx + 14.0 * math.cos(l_rad + 0.45)
        ty = fy + 14.0 * math.sin(l_rad + 0.45)
        # Arm sweeps smoothly overhead from -X (170 deg) to reaching ankles (50 deg)
        a_rad = math.radians(172.0 - 124.0 * u)
        hx = cx + 46.8 * math.cos(a_rad)
        hy = cy + 46.8 * math.sin(a_rad)
        ex = cx + 23.4 * math.cos(a_rad) + 5.0 * math.sin(a_rad)
        ey = cy + 23.4 * math.sin(a_rad) - 5.0 * math.cos(a_rad)
        hz = 13.5 - 1.5 * u
        return pose(
            (px, py, 0), (cx, cy, 0),
            (hx, hy, hz), (ex, ey, hz + 1.5), (hx, hy, -hz), (ex, ey, -(hz + 1.5)),
            (fx, fy, 9), (kx, ky, 9), (fx, fy, -9), (kx, ky, -9),
            front=(math.sin(t_rad), math.cos(t_rad), 0),
            head_dir=(-math.cos(t_rad), math.sin(t_rad) + 0.15, 0),
            toeL=(tx, ty, 9), toeR=(tx, ty, -9),
        )
    vu_keys = [vu_step(k / 6.0) for k in range(7)] + [vu_step(k / 6.0) for k in range(5, -1, -1)]
    vu_seq, vu_t, vu_s = _pin_pose_sequence(vu_keys, still=6, substeps=2)
    add('v-up', vu_seq, times=vu_t, key_times=vu_t, seconds=2.8, view='side', surface='floor', still=vu_s, sample_count=49)

    # 93. l-sit-hold (seated palms grounded beside hips -> depressed shoulders & clear glute lift off mat, straight legs)
    ls_lo = pose((-8, 10.5, 0), (-8, 53.7, 0), (-8, 4.2, 16), (-16, 28, 18), (-8, 4.2, -16), (-16, 28, -18),
                 (59.0, 10.5, 9), (25, 11.5, 9), (59.0, 10.5, -9), (25, 11.5, -9),
                 front=(1, 0, 0), clav_L=(0, -2.0, 15), clav_R=(0, -2.0, -15),
                 toeL=(66, 22.5, 9), toeR=(66, 22.5, -9))
    ls_hi = pose((-8, 15.8, 0), (-6, 59.0, 0), (-8, 4.2, 16), (-13, 29, 17), (-8, 4.2, -16), (-13, 29, -17),
                 (58.5, 22.0, 9), (25, 21.0, 9), (58.5, 22.0, -9), (25, 21.0, -9),
                 front=(1, 0, 0), clav_L=(0, -8.5, 15), clav_R=(0, -8.5, -15),
                 toeL=(65.5, 34.0, 9), toeR=(65.5, 34.0, -9))
    ls_seq, ls_t, ls_s = _pin_pose_sequence([ls_lo, ls_hi, ls_hi, ls_lo], times=[0.0, 0.2, 0.8, 1.0], still=1, substeps=4)
    add('l-sit-hold', ls_seq, seconds=4.8, times=ls_t, key_times=ls_t,
        view='side', surface='floor', still=ls_s, sample_count=25)

    # 95. scorpions (prone T-arms grounded flat, bent leg lifts & extends BACK over straight leg in true scorpion-tail cross-over toward opposite palm, keeping lateral knee splay <= 10u and dot(hipVec, ankleVec) >= -15)
    sc_0 = pose(
        (0.0, 10.5, -14.0), (0.0, 10.8, 29.0),
        (-49.0, 4.2, 14.0), (-28.0, 6.0, 16.0), (49.0, 4.2, 14.0), (28.0, 6.0, 16.0),
        (-8.5, 7.5, -81.2), (-8.5, 6.5, -47.0), (8.5, 7.5, -81.2), (8.5, 6.5, -47.0),
        front=(0.0, -0.996, 0.08), head_dir=(0.0, 0.18, 0.98),
        toeL=(-8.5, 5.5, -94.2), toeR=(8.5, 5.5, -94.2),
    )
    sc_curl = pose(
        (-0.2, 11.2, -14.0), (0.0, 10.8, 29.0),
        (-49.0, 4.2, 14.0), (-28.0, 6.0, 16.0), (49.0, 4.2, 14.0), (28.0, 6.0, 16.0),
        (-8.0, 26.0, -73.0), (-8.5, 7.0, -47.5), (8.2, 7.5, -81.4), (8.2, 6.5, -47.0),
        front=(0.01, -0.996, 0.08), pelvis_front=(-0.22, -0.975, 0.0), pelvis_up=(0.0, 0.0, 1.0),
        head_dir=(0.0, 0.18, 0.98),
        toeL=(-8.0, 30.0, -85.0), toeR=(8.2, 5.5, -94.4),
    )
    sc_lift = pose(
        (-0.5, 12.2, -14.0), (0.0, 10.8, 29.0),
        (-49.0, 4.2, 14.0), (-28.0, 6.0, 16.0), (49.0, 4.2, 14.0), (28.0, 6.0, 16.0),
        (-3.0, 41.0, -56.0), (-8.0, 11.0, -52.0), (7.8, 7.5, -81.6), (7.8, 6.5, -47.0),
        front=(0.02, -0.996, 0.08), pelvis_front=(-0.45, -0.893, 0.0), pelvis_up=(0.0, 0.0, 1.0),
        head_dir=(0.0, 0.18, 0.98),
        toeL=(-2.0, 47.0, -66.0), toeR=(7.8, 5.5, -94.6),
    )
    sc_mid = pose(
        (-1.6, 13.5, -14.0), (0.0, 10.8, 29.0),
        (-49.0, 4.2, 14.0), (-28.0, 6.0, 16.0), (49.0, 4.2, 14.0), (28.0, 6.0, 16.0),
        (14.0, 35.0, -40.0), (2.0, 22.0, -56.0), (11.0, 7.5, -81.5), (9.5, 6.5, -47.0),
        front=(0.03, -0.996, 0.08), pelvis_front=(-0.78, -0.625, 0.0), pelvis_up=(0.0, 0.0, 1.0),
        head_dir=(0.0, 0.18, 0.98),
        toeL=(20.0, 35.0, -50.0), toeR=(12.0, 5.5, -94.5),
    )
    sc_cross = pose(
        (-2.4, 14.5, -14.0), (0.0, 10.8, 29.0),
        (-49.0, 4.2, 14.0), (-28.0, 6.0, 16.0), (49.0, 4.2, 14.0), (28.0, 6.0, 16.0),
        (28.0, 22.5, -17.0), (12.0, 27.0, -56.0), (13.5, 7.5, -81.2), (11.0, 6.5, -47.0),
        front=(0.04, -0.996, 0.08), pelvis_front=(-0.94, -0.34, 0.0), pelvis_up=(0.0, 0.0, 1.0),
        head_dir=(0.0, 0.18, 0.98),
        toeL=(35.0, 19.5, -25.0), toeR=(15.0, 5.5, -94.2),
    )
    sc_L = pose(
        (-3.0, 14.8, -14.0), (0.0, 10.8, 29.0),
        (-49.0, 4.2, 14.0), (-28.0, 6.0, 16.0), (49.0, 4.2, 14.0), (28.0, 6.0, 16.0),
        (36.5, 14.5, 0.0), (14.0, 27.0, -60.0), (15.0, 7.5, -81.0), (12.0, 6.5, -47.0),
        front=(0.05, -0.995, 0.08), pelvis_front=(-0.985, -0.17, 0.0), pelvis_up=(0.0, 0.0, 1.0),
        head_dir=(0.0, 0.18, 0.98),
        toeL=(44.0, 11.0, -8.0), toeR=(16.5, 5.5, -94.0),
    )
    sc_curlR = _mirror_x_spec(sc_curl)
    sc_liftR = _mirror_x_spec(sc_lift)
    sc_midR = _mirror_x_spec(sc_mid)
    sc_crossR = _mirror_x_spec(sc_cross)
    sc_R = _mirror_x_spec(sc_L)
    sc_seq, sc_t, sc_s = _pin_pose_sequence(
        [sc_0, sc_curl, sc_lift, sc_mid, sc_cross, sc_L, sc_cross, sc_mid, sc_lift, sc_curl, sc_0,
         sc_curlR, sc_liftR, sc_midR, sc_crossR, sc_R, sc_crossR, sc_midR, sc_liftR, sc_curlR, sc_0],
        times=[0.0, 0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45, 0.50,
               0.55, 0.60, 0.65, 0.70, 0.75, 0.80, 0.85, 0.90, 0.95, 1.0],
        still=5, substeps=2,
    )
    add('scorpions', sc_seq,
        times=sc_t, key_times=sc_t,
        seconds=4.8, view='oblique', surface='floor', still=sc_s, sample_count=81)

    # 96. inchworm-push-up (feet stay planted at x=-53.6; hip-hinge fold -> pike -> walk hands out to plank -> straight-leg push-up -> walk back -> stand)
    iw_stand = stand_side(
        px=-68, py=71.8,
        footL=(-68, 4.8, 9), poleLegL=(-58, 38, 9), footR=(-68, 4.8, -9), poleLegR=(-58, 38, -9),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_hinge = pose(
        (-55.5, 71.0, 0), (-25.0, 82.0, 0),
        (-16, 44, 14), (-26, 62, 16), (-16, 44, -14), (-26, 62, -16),
        (-68.0, 4.8, 9), (-53.0, 38.0, 9), (-68.0, 4.8, -9), (-53.0, 38.0, -9),
        front=(0.34, -0.94, 0), pelvis_front=(0.34, -0.94, 0), pelvis_up=(0.94, 0.34, 0),
        head_dir=(0.82, -0.57, 0),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_pike = pose(
        (-43.0, 66.8, 0), (-12.0, 36.0, 0),
        (-26, 5.2, 14), (-22, 22, 16), (-26, 5.2, -14), (-22, 22, -16),
        (-68.0, 4.8, 9), (-47.0, 38.0, 9), (-68.0, 4.8, -9), (-47.0, 38.0, -9),
        front=(0.71, -0.71, 0), pelvis_front=(0.71, -0.71, 0), pelvis_up=(0.71, 0.71, 0),
        head_dir=(0.90, -0.44, 0),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_walk1 = pose(
        (-29.0, 65.5, 0), (3.0, 37.5, 0),
        (-8, 5.2, 14), (-6, 22, 16), (-8, 5.2, -14), (-6, 22, -16),
        (-65.5, 9.2, 9), (-41.0, 39.0, 9), (-65.5, 9.2, -9), (-41.0, 39.0, -9),
        front=(0.64, -0.77, 0), pelvis_front=(0.64, -0.77, 0), pelvis_up=(0.77, 0.64, 0),
        head_dir=(0.92, -0.38, 0),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_walk2 = pose(
        (-18.0, 62.5, 0), (20.0, 39.5, 0),
        (12, 5.2, 14), (11, 23, 16), (12, 5.2, -14), (11, 23, -16),
        (-63.0, 12.8, 9), (-34.0, 39.0, 9), (-63.0, 12.8, -9), (-34.0, 39.0, -9),
        front=(0.51, -0.86, 0), pelvis_front=(0.51, -0.86, 0), pelvis_up=(0.86, 0.51, 0),
        head_dir=(0.94, -0.34, 0),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_walk3 = pose(
        (-6.3, 55.2, 0), (32.0, 41.0, 0),
        (25, 5.2, 14), (22, 24, 16), (25, 5.2, -14), (22, 24, -16),
        (-60.8, 16.0, 9), (-29.0, 36.0, 9), (-60.8, 16.0, -9), (-29.0, 36.0, -9),
        front=(0.35, -0.94, 0), pelvis_front=(0.35, -0.94, 0), pelvis_up=(0.94, 0.35, 0),
        head_dir=(0.95, -0.30, 0),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_walk4 = pose(
        (0.0, 48.0, 0), (41.5, 45.0, 0),
        (36, 5.2, 14), (31, 26, 16), (36, 5.2, -14), (31, 26, -16),
        (-59.6, 17.5, 9), (-28.0, 32.0, 9), (-59.6, 17.5, -9), (-28.0, 32.0, -9),
        front=(0.07, -0.997, 0), pelvis_front=(0.07, -0.997, 0), pelvis_up=(0.997, 0.07, 0),
        head_dir=(0.97, -0.22, 0),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_plank = plank_side(
        hip_x=4, hip_y=41.0, sh_x=47, sh_y=49.0,
        handL=(47, 5.2, 14), poleL=(38, 27, 18), handR=(47, 5.2, -14), poleR=(38, 27, -18),
        footL=(-58.8, 17.5, 9), poleLegL=(-27.5, 27.0, 9), footR=(-58.8, 17.5, -9), poleLegR=(-27.5, 27.0, -9),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_push_mid = plank_side(
        hip_x=5.2, hip_y=31.0, sh_x=48.2, sh_y=36.0,
        handL=(47, 5.2, 14), poleL=(31, 25, 20), handR=(47, 5.2, -14), poleR=(31, 25, -20),
        footL=(-60.5, 17.5, 9), poleLegL=(-27.5, 22.0, 9), footR=(-60.5, 17.5, -9), poleLegR=(-27.5, 22.0, -9),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_push = plank_side(
        hip_x=6, hip_y=21.0, sh_x=49, sh_y=23.0,
        handL=(47, 5.2, 14), poleL=(24, 24, 22), handR=(47, 5.2, -14), poleR=(24, 24, -22),
        footL=(-61.0, 17.5, 9), poleLegL=(-27.5, 17.0, 9), footR=(-61.0, 17.5, -9), poleLegR=(-27.5, 17.0, -9),
        toeL=(-53.6, 4.0, 9), toeR=(-53.6, 4.0, -9),
    )
    iw_seq, iw_t, iw_s = _pin_pose_sequence(
        [iw_stand, iw_hinge, iw_pike, iw_walk1, iw_walk2, iw_walk3, iw_walk4, iw_plank, iw_push_mid, iw_push, iw_push_mid, iw_plank, iw_walk4, iw_walk3, iw_walk2, iw_walk1, iw_pike, iw_hinge, iw_stand],
        still=9, substeps=3,
    )
    add('inchworm-push-up', iw_seq, seconds=5.4, times=iw_t, key_times=iw_t,
        view='side', surface='floor', still=iw_s, sample_count=85)

    # 97. assisted-stand-up (supine grounded on mat with straight arms overhead & straight legs -> swing -> sit -> squat -> stand tall)
    asu_lay = pose(
        (-8, 9.2, 0), (-51, 9.8, 0),
        (-95, 4.5, 14), (-73, 6.5, 18), (-95, 4.5, -14), (-73, 6.5, -18),
        (59.0, 5.2, 10), (26.0, 7.2, 10), (59.0, 5.2, -10), (26.0, 7.2, -10),
        front=(0, 1, 0), head_dir=(-0.98, 0.18, 0),
        toeL=(68, 15.0, 10), toeR=(68, 15.0, -10),
    )
    asu_swing = pose(
        (-8, 10.5, 0), (-34, 37.0, 0),
        (-10, 70, 14), (-24, 52, 22), (-10, 70, -14), (-24, 52, -22),
        (36, 4.8, 10), (24, 24, 10), (36, 4.8, -10), (24, 24, -10),
        front=(0.61, 0.79, 0),
        toeL=(50.4, 4.0, 10), toeR=(50.4, 4.0, -10),
    )
    asu_sit = pose(
        (-10, 10.5, 0), (-4, 50.0, 0),
        (24, 44, 14), (8, 38, 22), (24, 44, -14), (8, 38, -22),
        (16, 4.8, 10), (22, 36, 10), (16, 4.8, -10), (22, 36, -10),
        front=(0.71, 0.71, 0),
        toeL=(30.4, 4.0, 10), toeR=(30.4, 4.0, -10),
    )
    asu_sq = stand_side(
        px=-4, py=34, lean_x=22,
        handL=(28, 56, 14), poleL=(10, 50, 16), handR=(28, 56, -14), poleR=(10, 50, -16),
        footL=(14, 4.8, 10), poleLegL=(34, 34, 10), footR=(14, 4.8, -10), poleLegR=(34, 34, -10),
        toeL=(28.4, 4.0, 10), toeR=(28.4, 4.0, -10),
    )
    asu_hi = stand_side(
        px=14, py=71.5,
        footL=(14, 4.8, 10), poleLegL=(30, 38, 10), footR=(14, 4.8, -10), poleLegR=(30, 38, -10),
        toeL=(28.4, 4.0, 10), toeR=(28.4, 4.0, -10),
    )
    asu_seq, asu_t, asu_s = _pin_pose_sequence(
        [asu_lay, asu_swing, asu_sit, asu_sq, asu_hi, asu_sq, asu_sit, asu_swing, asu_lay],
        still=0, substeps=4,
    )
    add('assisted-stand-up', asu_seq, times=asu_t, key_times=asu_t,
        seconds=4.4, view='side', surface='floor', still=asu_s, sample_count=49)

    # 98. table-twist (straight-arm reverse tabletop -> lateral sweep -> straight overhead reach across chest)
    tt_0 = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-36, 4.2, 15), (-40, 23, 16), (-36, 4.2, -15), (-40, 23, -16),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.99, 0), pelvis_front=(0.14, 0.99, 0), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.6, 0.8, 0),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_liftL = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-34, 28, 36), (-37, 30, 26), (-36, 4.2, -15), (-40, 23, -16),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.96, -0.22), pelvis_front=(0.14, 0.98, -0.10), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.58, 0.78, -0.18),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_sweepL = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-32, 58, 44), (-34, 48, 28), (-36, 4.2, -15), (-40, 23, -16),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.90, -0.41), pelvis_front=(0.14, 0.97, -0.18), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.55, 0.75, -0.35),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_L = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-28, 88, -6), (-31, 66, 4), (-36, 4.2, -15), (-40, 23, -16),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.75, -0.65), pelvis_front=(0.14, 0.94, -0.30), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.5, 0.7, -0.5),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_liftR = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-36, 4.2, 15), (-40, 23, 16), (-34, 28, -36), (-37, 30, -26),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.96, 0.22), pelvis_front=(0.14, 0.98, 0.10), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.58, 0.78, 0.18),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_sweepR = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-36, 4.2, 15), (-40, 23, 16), (-32, 58, -44), (-34, 48, -28),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.90, 0.41), pelvis_front=(0.14, 0.97, 0.18), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.55, 0.75, 0.35),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_R = pose(
        (0, 36.0, 0), (-34, 42.0, 0),
        (-36, 4.2, 15), (-40, 23, 16), (-28, 88, 6), (-31, 66, -4),
        (34, 4.8, 10), (34, 36, 10), (34, 4.8, -10), (34, 36, -10),
        front=(0.14, 0.75, 0.65), pelvis_front=(0.14, 0.94, 0.30), pelvis_up=(-0.99, 0.14, 0),
        head_dir=(-0.5, 0.7, 0.5),
        toeL=(48.4, 4.0, 10), toeR=(48.4, 4.0, -10),
    )
    tt_seq, tt_t, tt_s = _pin_pose_sequence(
        [tt_0, tt_liftL, tt_sweepL, tt_L, tt_sweepL, tt_liftL, tt_0, tt_liftR, tt_sweepR, tt_R, tt_sweepR, tt_liftR, tt_0],
        still=3, substeps=4,
    )
    add('table-twist', tt_seq, seconds=4.6, times=tt_t, key_times=tt_t,
        view='oblique', surface='floor', still=tt_s, sample_count=65)

    # 99. ground-superman (strictly symmetric sagittal front, consistent outward elbow poles preventing collinear arm flip, anterior knee poles below hip-ankle line)
    gs_0 = pose(
        (-10, 9.5, 0), (33, 10.5, 0),
        (78.5, 7.5, 14), (56, 6.5, 22), (78.5, 7.5, -14), (56, 6.5, -22),
        (-77.5, 7.5, 9), (-44, 4.8, 9), (-77.5, 7.5, -9), (-44, 4.8, -9),
        front=(0.02, -0.9998, 0.0), head_dir=(0.98, 0.2, 0),
        toeL=(-91.5, 5.0, 9), toeR=(-91.5, 5.0, -9),
    )
    gs_1 = pose(
        (-10, 8.5, 0), (31, 20.5, 0),
        (74.0, 35.5, 14), (53, 25.0, 22), (74.0, 35.5, -14), (53, 25.0, -22),
        (-75.5, 24.0, 9), (-43, 12.0, 9), (-75.5, 24.0, -9), (-43, 12.0, -9),
        front=(0.28, -0.96, 0.0), head_dir=(0.88, 0.48, 0),
        toeL=(-89.5, 22.0, 9), toeR=(-89.5, 22.0, -9),
    )
    add('ground-superman', _rep(gs_0, gs_1), seconds=3.4, view='side', surface='floor', still=1, sample_count=33)

    # 100. supine-side-stretch (supine flat T-arms, straight bottom leg on mat, physiological <=68 deg pelvic twist & neutral crossed ankle)
    sss_0 = pose(
        (4, 10.2, 0), (-39, 10.2, 0),
        (-39, 8.2, 54.0), (-43, 8.8, 34), (-39, 8.2, -54.0), (-43, 8.8, -34),
        (71.0, 5.5, 10), (37.5, 8.2, 10), (71.0, 5.5, -10), (37.5, 8.2, -10),
        front=(0, 1, 0), pelvis_front=(0, 1, 0), pelvis_up=(-1, 0, 0), head_dir=(-0.98, 0.2, 0),
        toeL=(76, 16.2, 10), toeR=(76, 16.2, -10),
    )
    sss_lift = pose(
        (4, 10.2, 0), (-39, 10.2, 0),
        (-39, 8.2, 54.0), (-43, 8.8, 34), (-39, 8.2, -54.0), (-43, 8.8, -34),
        (40, 11.5, 10), (16, 39.0, 10), (71.0, 5.5, -10), (37.5, 8.2, -10),
        front=(0, 1, 0), pelvis_front=(0, 1, 0), pelvis_up=(-1, 0, 0), head_dir=(-0.98, 0.2, 0),
        toeL=(48, 13.0, 10), toeR=(76, 16.2, -10),
    )
    sss_mid = pose(
        (4, 11.2, 0), (-39, 10.2, 0),
        (-39, 8.2, 54.0), (-43, 8.8, 34), (-39, 8.2, -54.0), (-43, 8.8, -34),
        (42, 10.5, -6), (20, 25.0, -18), (71.0, 5.5, -12), (37.5, 8.2, -14),
        front=(0, 1, 0), pelvis_front=(0, 0.72, -0.69), pelvis_up=(-1, 0, 0),
        head_dir=(-0.98, 0.2, 0),
        toeL=(48, 12.0, -14), toeR=(76, 16.2, -12),
    )
    sss_1 = pose(
        (4, 11.5, 0), (-39, 10.2, 0),
        (-39, 8.2, 54.0), (-43, 8.8, 34), (-39, 8.2, -54.0), (-43, 8.8, -34),
        (42, 8.0, -14), (18, 10.5, -32), (71.0, 5.5, -13), (37.5, 8.2, -15),
        front=(0, 1, 0), pelvis_front=(0, 0.37, -0.929), pelvis_up=(-1, 0, 0),
        head_dir=(-0.98, 0.2, 0),
        toeL=(48, 9.5, -24), toeR=(76, 16.2, -13),
    )
    sss_seq, sss_t, sss_s = _pin_pose_sequence(
        [sss_0, sss_lift, sss_mid, sss_1, sss_1, sss_mid, sss_lift, sss_0],
        times=[0.0, 0.14, 0.28, 0.42, 0.62, 0.76, 0.88, 1.0],
        still=3, substeps=4,
    )
    add('supine-side-stretch', sss_seq, alternate=[_swap_sides_sideview(p) for p in sss_seq],
        seconds=5.0, times=sss_t, key_times=sss_t, view='oblique', surface='floor', still=sss_s, sample_count=41)

    # 101. cobra-stretch (pelvis grounded flush, straight legs with anterior poles, hands under shoulders pressing chest up)
    cob_0 = pose(
        (-12, 8.2, 0), (31, 9.8, 0),
        (24, 4.2, 15), (10, 18.0, 18), (24, 4.2, -15), (10, 18.0, -18),
        (-79.5, 7.0, 9), (-46, 5.2, 9), (-79.5, 7.0, -9), (-46, 5.2, -9),
        front=(0.04, -0.999, 0.0), head_dir=(0.95, 0.3, 0),
        toeL=(-93.5, 4.4, 9), toeR=(-93.5, 4.4, -9),
    )
    cob_1 = pose(
        (-12, 8.2, 0), (21, 36.2, 0),
        (24, 4.2, 15), (16, 21.0, 17), (24, 4.2, -15), (16, 21.0, -17),
        (-79.5, 7.0, 9), (-46, 5.2, 9), (-79.5, 7.0, -9), (-46, 5.2, -9),
        front=(0.65, -0.76, 0), head_dir=(0.55, 0.83, 0),
        toeL=(-93.5, 4.4, 9), toeR=(-93.5, 4.4, -9),
    )
    cob_seq, cob_t, cob_s = _pin_pose_sequence(_rep(cob_0, cob_1), still=1, substeps=5)
    add('cobra-stretch', cob_seq, seconds=4.4, times=cob_t, key_times=cob_t,
        view='side', surface='floor', still=cob_s, sample_count=33)

    # 102. worlds-greatest-stretch (forward-tucked rear toes, deeper elbow-to-instep dip, straighter support arm, physiological <=60 deg sky reach)
    wgs_0 = pose(
        (-8.0, 35.0, 0.0), (26.0, 44.5, 0.0),
        (21.0, 4.2, 9.5), (17.0, 24.0, 14.0), (21.0, 4.2, -12.0), (17.0, 24.0, -14.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 18.0, -10.0),
        front=(0.28, -0.96, 0.0), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.94, 0.22, 0.0),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_dip = pose(
        (-8.0, 32.0, 0.0), (25.5, 38.0, 0.0),
        (32.0, 6.2, 12.5), (22.0, 6.0, 17.5), (21.0, 4.2, -12.0), (16.0, 22.0, -15.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 17.0, -10.0),
        front=(0.18, -0.98, 0.0), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.94, 0.06, 0.0),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_out = pose(
        (-8.0, 34.5, 0.0), (25.5, 43.0, 0.0),
        (24.0, 38.0, 60.0), (22.0, 38.0, 36.0), (21.0, 4.2, -12.0), (17.0, 23.5, -14.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 18.0, -10.0),
        front=(0.24, -0.84, 0.48), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.68, 0.18, 0.71),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_mid = pose(
        (-8.0, 35.8, 0.0), (25.0, 48.0, 0.0),
        (22.0, 76.0, 52.0), (21.0, 64.0, 30.0), (21.0, 4.2, -12.0), (17.5, 25.0, -14.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 18.5, -10.0),
        front=(0.23, -0.68, 0.69), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.45, 0.30, 0.84),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_hi = pose(
        (-8.0, 36.5, 0.0), (24.5, 50.5, 0.0),
        (21.0, 105.0, 30.0), (20.5, 84.0, 20.0), (21.0, 4.2, -12.0), (18.0, 25.5, -14.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 18.8, -10.0),
        front=(0.22, -0.58, 0.78), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.36, 0.38, 0.85),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_open = pose(
        (-8.0, 36.8, 0.0), (24.0, 51.5, 0.0),
        (20.0, 118.0, 6.0), (20.0, 91.0, 10.0), (21.0, 4.2, -12.0), (18.0, 26.0, -14.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 19.0, -10.0),
        front=(0.22, -0.52, 0.825), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.30, 0.45, 0.84),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_low = pose(
        (-8.0, 35.0, 0.0), (26.0, 44.5, 0.0),
        (22.0, 14.0, 44.0), (20.0, 27.0, 28.0), (21.0, 4.2, -12.0), (17.0, 24.0, -14.0),
        (30.0, 4.8, 20.0), (30.0, 38.0, 23.0), (-75.0, 16.5, -10.0), (-41.0, 18.0, -10.0),
        front=(0.28, -0.93, 0.22), pelvis_front=(0.28, -0.96, 0.0), pelvis_up=(0.96, 0.28, 0.0),
        head_dir=(0.88, 0.20, 0.43),
        toeL=(44.4, 4.0, 20.0), toeR=(-69.0, 4.2, -10.0),
    )
    wgs_seq, wgs_t, wgs_s = _pin_pose_sequence(
        [wgs_0, wgs_dip, wgs_dip, wgs_out, wgs_mid, wgs_hi, wgs_open, wgs_open, wgs_hi, wgs_mid, wgs_out, wgs_low, wgs_0],
        times=[0.0, 0.14, 0.24, 0.31, 0.37, 0.43, 0.48, 0.64, 0.70, 0.77, 0.85, 0.92, 1.0],
        still=6, substeps=3,
    )
    add('worlds-greatest-stretch', wgs_seq, alternate=[_swap_sides_sideview(p) for p in wgs_seq],
        seconds=5.4, times=wgs_t, key_times=wgs_t, view='side', surface='floor', still=wgs_s, sample_count=65)

    # 103. forearm-stretch (kneeling quadruped, palms planted, shift hips back with straight elbows, knees resting cleanly on mat)
    fs_0 = pose(
        (-24, 44.5, 0), (18, 46.5, 0),
        (22, 4.2, 14), (20, 25, 16), (22, 4.2, -14), (20, 25, -16),
        (-58, 6.5, 9), (-24, 11.5, 9), (-58, 6.5, -9), (-24, 11.5, -9),
        front=(0.1, -0.98, 0), toeL=(-68, 4.2, 9), toeR=(-68, 4.2, -9),
    )
    fs_1 = pose(
        (-40, 41.2, 0), (2, 46.2, 0),
        (22, 4.2, 14), (12, 24, 16), (22, 4.2, -14), (12, 24, -16),
        (-58, 6.5, 9), (-24, 12.5, 9), (-58, 6.5, -9), (-24, 12.5, -9),
        front=(0.15, -0.98, 0), toeL=(-68, 4.2, 9), toeR=(-68, 4.2, -9),
    )
    fs_seq, fs_t, fs_s = _pin_pose_sequence(_rep(fs_0, fs_1), still=1, substeps=5)
    add('forearm-stretch', fs_seq, seconds=4.4, times=fs_t, key_times=fs_t,
        view='side', surface='floor', still=fs_s, sample_count=33)

    # 104. calf-roll (seated, palms planted flat behind hips with vertical forearms so palms rest cleanly on floor, rolling calf on foam roller x=34; unilateral)
    cr_0 = pose(
        (-18, 13.5, 0), (-26, 55.5, 0),
        (-34, 5.4, 16), (-36, 28, 18), (-34, 5.4, -16), (-36, 28, -18),
        (42, 13.0, 9), (12, 15.5, 9), (12, 5.2, -10), (6, 36, -10),
        front=(0.98, 0.18, 0), toeL=(46, 24.5, 9), toeR=(26.4, 6.0, -10),
    )
    cr_1 = pose(
        (-8, 14.0, 0), (-16, 56.0, 0),
        (-34, 5.4, 16), (-30, 28, 18), (-34, 5.4, -16), (-30, 28, -18),
        (52, 13.0, 9), (22, 15.5, 9), (12, 5.2, -10), (6, 36, -10),
        front=(0.98, 0.18, 0), toeL=(56, 24.5, 9), toeR=(26.4, 6.0, -10),
    )
    cr_seq, cr_t, cr_s = _pin_pose_sequence(_rep(cr_0, cr_1), still=1, substeps=5)
    add('calf-roll', cr_seq, alternate=[_swap_sides_sideview(p) for p in cr_seq],
        seconds=4.2, times=cr_t, key_times=cr_t, view='side', surface='floor', still=cr_s, sample_count=33)

    # 105. wall-lat-stretch (standing tall beside wall X=-43 front face, high overhead straight L arm at Y=135 flush at X=-40.8 pulling taut 162°->178° across all 20 phases during monotonic +10.5u lateral hip shift peaking at f=0.50; unilateral)
    wls_0 = stand_front(
        px=1.5, py=75.0, lean_x=2.5,
        handL=(-41.5, 141.0, 0.0), poleL=(-21.0, 124.0, -10.0),
        handR=(15.5, 76.0, 3.0), poleR=(23.5, 96.0, -3.0),
        footL=(-1.0, 4.8, 0.0), poleLegL=(-1.0, 39.0, 18.0),
        footR=(13.0, 4.8, 0.0), poleLegR=(13.0, 39.0, 18.0),
        toeL=(-1.0, 4.0, 14.4), toeR=(13.0, 4.0, 14.4),
    )
    wls_1 = stand_front(
        px=12.5, py=74.0, lean_x=-11.0,
        handL=(-41.5, 141.0, 0.0), poleL=(-23.0, 122.0, -10.0),
        handR=(23.5, 76.5, 4.0), poleR=(30.5, 93.0, -2.0),
        footL=(-1.0, 4.8, 0.0), poleLegL=(5.5, 39.0, 18.0),
        footR=(13.0, 4.8, 0.0), poleLegR=(17.5, 39.0, 18.0),
        toeL=(-1.0, 4.0, 14.4), toeR=(13.0, 4.0, 14.4),
    )
    wls_seq, wls_t, wls_s = _pin_pose_sequence(_rep(wls_0, wls_1), still=1, substeps=5)
    add('wall-lat-stretch', wls_seq, alternate=[_mirror_x_spec(p) for p in wls_seq],
        seconds=4.8, times=wls_t, key_times=wls_t, view='front', surface='wall', still=wls_s, sample_count=33)

    # 106. cat-cow (quadruped knees grounded flush on mat, pronounced cat round vs cow arch)
    cc_cat = pose(
        (-24, 41.5, 0), (17.5, 48.0, 0),
        (22, 4.2, 14), (20, 25, 16), (22, 4.2, -14), (20, 25, -16),
        (-58, 5.5, 9), (-24, 7.5, 9), (-58, 5.5, -9), (-24, 7.5, -9),
        front=(0.24, -0.97, 0), head_dir=(0.45, -0.89, 0),
        toeL=(-68, 4.4, 9), toeR=(-68, 4.4, -9),
    )
    cc_cow = pose(
        (-24, 40.5, 0), (19.0, 35.0, 0),
        (22, 4.2, 14), (20, 22, 16), (22, 4.2, -14), (20, 22, -16),
        (-58, 5.5, 9), (-24, 7.5, 9), (-58, 5.5, -9), (-24, 7.5, -9),
        front=(-0.10, -0.995, 0), head_dir=(0.76, 0.65, 0),
        toeL=(-68, 4.4, 9), toeR=(-68, 4.4, -9),
    )
    cc_seq, cc_t, cc_s = _pin_pose_sequence(_rep(cc_cat, cc_cow), still=0, substeps=4)
    add('cat-cow', cc_seq, seconds=4.2, times=cc_t, key_times=cc_t, view='side', surface='floor', still=cc_s, sample_count=33)

    # 107. down-dog-to-cobra (inverted-V down dog with forward-pointing feet & straight limbs -> plank with forward-tucked toes -> cobra with flat grounded laces)
    dd_dog = pose(
        (-20, 68, 0), (12, 41, 0),
        (42, 4.2, 14), (27, 23, 15), (42, 4.2, -14), (27, 23, -15),
        (-54, 10.5, 9), (-34, 38, 9), (-54, 10.5, -9), (-34, 38, -9),
        front=(0.62, -0.78, 0), head_dir=(0.74, -0.67, 0),
        toeL=(-42, 4.2, 9), toeR=(-42, 4.2, -9),
    )
    dd_plank = plank_side(
        hip_x=-14, hip_y=40, sh_x=29, sh_y=47,
        handL=(42, 4.2, 14), poleL=(35, 25, 16), handR=(42, 4.2, -14), poleR=(35, 25, -16),
        footL=(-74, 18.5, 9), poleLegL=(-44, 22, 9), footR=(-74, 18.5, -9), poleLegR=(-44, 22, -9),
        toeL=(-68, 4.6, 9), toeR=(-68, 4.6, -9),
    )
    dd_unroll = pose(
        (-11, 24.0, 0), (27, 41.0, 0),
        (42, 4.2, 14), (34, 22, 15), (42, 4.2, -14), (34, 22, -15),
        (-74.5, 19.5, 9), (-43, 16.0, 9), (-74.5, 19.5, -9), (-43, 16.0, -9),
        front=(0.35, -0.937, 0), head_dir=(0.82, 0.57, 0),
        toeL=(-85.5, 10.5, 9), toeR=(-85.5, 10.5, -9),
    )
    dd_cobra = pose(
        (-8, 12.5, 0), (25, 40.0, 0),
        (42, 4.2, 14), (32, 22, 15), (42, 4.2, -14), (32, 22, -15),
        (-75.0, 8.2, 9), (-42, 9.0, 9), (-75.0, 8.2, -9), (-42, 9.0, -9),
        front=(0.66, -0.75, 0), head_dir=(0.55, 0.83, 0),
        toeL=(-88.5, 5.0, 9), toeR=(-88.5, 5.0, -9),
    )
    dd_seq, dd_t, dd_s = _pin_pose_sequence([dd_dog, dd_plank, dd_unroll, dd_cobra, dd_unroll, dd_plank, dd_dog], still=3, substeps=5)
    add('down-dog-to-cobra', dd_seq, seconds=5.0, times=dd_t, key_times=dd_t,
        view='side', surface='floor', still=dd_s, sample_count=49)

    # 108. lunge-and-reach (runner's lunge with inside hand inside front foot, forward-tucked rear toes, smooth straight overhead reach arc; unilateral)
    lr_0 = pose(
        (-8, 33.5, 0), (27, 44.0, 0),
        (26, 4.2, 6.5), (19, 24, 12), (26, 4.2, -12.5), (19, 24, -15),
        (30, 4.8, 16), (33, 35, 17), (-64, 16.5, -10), (-36, 17.0, -10),
        front=(0.30, -0.95, 0), pelvis_front=(0.30, -0.95, 0.0), pelvis_up=(0.95, 0.30, 0.0),
        head_dir=(0.9, 0.1, 0),
        toeL=(44.4, 4.0, 16), toeR=(-58.0, 4.2, -10),
    )
    lr_mid = pose(
        (-8, 34.0, 0), (27, 45.0, 0),
        (28, 46, 54), (26, 45, 32), (26, 4.2, -12.5), (19, 24, -15),
        (30, 4.8, 16), (33, 35, 17), (-64, 16.5, -10), (-36, 17.5, -10),
        front=(0.32, -0.84, 0.44), pelvis_front=(0.30, -0.95, 0.0), pelvis_up=(0.95, 0.30, 0.0),
        head_dir=(0.70, 0.25, 0.45),
        toeL=(44.4, 4.0, 16), toeR=(-58.0, 4.2, -10),
    )
    lr_1 = pose(
        (-8, 34.5, 0), (26.5, 46.5, 0),
        (26, 102, 16), (26, 75, 16), (26, 4.2, -12.5), (19, 24.5, -15),
        (30, 4.8, 16), (33, 35, 17), (-64, 16.5, -10), (-36, 18.0, -10),
        front=(0.34, -0.68, 0.65), pelvis_front=(0.30, -0.95, 0.0), pelvis_up=(0.95, 0.30, 0.0),
        head_dir=(0.50, 0.45, 0.62),
        toeL=(44.4, 4.0, 16), toeR=(-58.0, 4.2, -10),
    )
    lr_seq, lr_t, lr_s = _pin_pose_sequence([lr_0, lr_mid, lr_1, lr_mid, lr_0], still=2, substeps=5)
    add('lunge-and-reach', lr_seq, alternate=[_swap_sides_sideview(p) for p in lr_seq],
        seconds=3.8, times=lr_t, key_times=lr_t, view='side', surface='floor', still=lr_s, sample_count=41)

    # 109. bicycle-crunch (curled upper back ~47 deg with natural chin tuck, ~54 deg thoracic rotation driving opposite shoulder & open-forward elbow cleanly toward tucked knee with horizontal shin, hands lightly behind ears wrX < headX - 4, long straight low opposite leg, and true staggered 4-phase bicycle-pedal oval)
    bc_L = pose(
        (-4.0, 9.5, 0.0), (-32.5, 42.0, 0.0),
        (-40.5, 48.0, 11.5), (-40.0, 28.0, 36.0),
        (-36.0, 56.0, -6.0), (-14.0, 74.0, -14.0),
        (16.0, 41.5, 8.0), (-15.0, 48.0, 7.5),
        (64.0, 15.0, -9.0), (30.0, 16.0, -9.0),
        front=(0.43, 0.39, 0.814), pelvis_front=(0.06, 0.998, 0.0), pelvis_up=(-0.998, 0.06, 0.0),
        head_dir=(0.14, 0.96, 0.24),
        toeL=(24.5, 52.5, 8.0), toeR=(73.0, 26.0, -9.0),
    )
    bc_pass_LR = pose(
        (-4.0, 9.5, 0.0), (-34.5, 40.0, 0.0),
        (-39.5, 52.0, 11.5), (-30.0, 52.0, 36.0),
        (-39.5, 52.0, -11.5), (-30.0, 52.0, -36.0),
        (46.0, 37.5, 9.0), (16.0, 49.5, 9.0),
        (32.0, 18.5, -9.0), (8.0, 36.5, -9.0),
        front=(0.71, 0.704, 0.0), pelvis_front=(0.06, 0.998, 0.0), pelvis_up=(-0.998, 0.06, 0.0),
        head_dir=(0.12, 0.993, 0.0),
        toeL=(54.5, 48.5, 9.0), toeR=(41.5, 29.5, -9.0),
    )
    bc_R = _swap_sides_sideview(bc_L)
    bc_pass_RL = _swap_sides_sideview(bc_pass_LR)
    bc_seq, bc_t, bc_s = _pin_pose_sequence(
        [bc_L, bc_pass_LR, bc_R, bc_pass_RL, bc_L],
        times=[0.0, 0.25, 0.50, 0.75, 1.0],
        still=0, substeps=4,
    )
    add('bicycle-crunch', bc_seq, seconds=2.8, times=bc_t, key_times=bc_t,
        view='side', surface='floor', still=bc_s, sample_count=65)

    # 110. chin-up (true straight dead hang -> shoulder-width supinated pull with chin clearly over bar y=145, head clear behind bar)
    cu_lo = bar_hang(handL=(-16, 145, 9), handR=(16, 145, 9), sh_y=99.2, body_z=-1.5,
                     poleL=(-16, 122, 28), poleR=(16, 122, 28), off_floor=True)
    cu_mid = bar_hang(handL=(-16, 145, 9), handR=(16, 145, 9), sh_y=121.0, body_z=-4.2,
                      poleL=(-16, 122, 34), poleR=(16, 122, 34), off_floor=True)
    cu_hi = bar_hang(handL=(-16, 145, 9), handR=(16, 145, 9), sh_y=143.5, engage=2.4, body_z=-4.5,
                     poleL=(-16, 122, 34), poleR=(16, 122, 34), off_floor=True)
    cu_seq, cu_t, cu_s = _pin_pose_sequence([cu_lo, cu_mid, cu_hi, cu_hi, cu_mid, cu_lo],
                                            times=[0.0, 0.22, 0.42, 0.56, 0.78, 1.0], still=2, substeps=6)
    add('chin-up', cu_seq, seconds=4.4, times=cu_t, key_times=cu_t, view='front', surface='bar', still=cu_s, sample_count=49)

    # 111. dumbbell-crunch (supine knees bent, holding dumbbell across chest, curl shoulder blades up)
    dc_0 = pose(
        (-6, 11.0, 0), (-48, 14.0, 0),
        (-30, 32.0, 5.5), (-44, 16.0, 14), (-30, 32.0, -5.5), (-44, 16.0, -14),
        (42, 4.8, 9), (20, 40.0, 9), (42, 4.8, -9), (20, 40.0, -9),
        front=(0.08, 0.99, 0), head_dir=(-0.92, 0.38, 0),
        toeL=(56.4, 4.0, 9), toeR=(56.4, 4.0, -9),
        prop=(-30, 32, 0), propRot=(0, 0, 0),
    )
    dc_1 = pose(
        (-6, 11.0, 0), (-34, 37.0, 0),
        (-12, 54.0, 5.5), (-28, 32.0, 14), (-12, 54.0, -5.5), (-28, 32.0, -14),
        (42, 4.8, 9), (20, 40.0, 9), (42, 4.8, -9), (20, 40.0, -9),
        front=(0.56, 0.83, 0), head_dir=(-0.55, 0.83, 0),
        toeL=(56.4, 4.0, 9), toeR=(56.4, 4.0, -9),
        prop=(-12, 54, 0), propRot=(0, 0, 0),
    )
    add('dumbbell-crunch', _rep(dc_0, dc_1), seconds=3.2, view='side', surface='floor', still=1, sample_count=33)

    # 112. alternating-one-arm-hang (two-hand hang -> release R arm -> re-grip -> release L arm -> re-grip)
    aoa_0 = bar_hang(handL=(-22, 145, 9), handR=(22, 145, 9), sh_y=101.0, sh_x=0.0, body_z=-4.0,
                     poleL=(-26, 122, 22), poleR=(26, 122, 22), off_floor=True)
    aoa_midL = bar_hang(handL=(-22, 145, 9), handR=(36, 112.0, 8.0), sh_y=101.0, sh_x=-4.0, pelvis_x=-3.0, body_z=-4.0,
                        poleL=(-24, 122, 22), poleR=(34, 108, -2), off_floor=True)
    aoa_midL2 = bar_hang(handL=(-22, 145, 9), handR=(30, 80.0, 4.0), sh_y=101.0, sh_x=-8.0, pelvis_x=-6.0, body_z=-4.0,
                         poleL=(-23, 122, 22), poleR=(28, 92, -4), off_floor=True)
    aoa_L = bar_hang(handL=(-22, 145, 9), handR=(14, 59.0, 2.0), sh_y=101.0, sh_x=-10.0, pelvis_x=-8.0, body_z=-4.0,
                     poleL=(-22, 122, 22), poleR=(18, 79, -6), off_floor=True)
    aoa_midR = _mirror_x_spec(aoa_midL)
    aoa_midR2 = _mirror_x_spec(aoa_midL2)
    aoa_R = _mirror_x_spec(aoa_L)
    aoa_seq, aoa_t, aoa_s = _pin_pose_sequence(
        [aoa_0, aoa_midL, aoa_midL2, aoa_L, aoa_L, aoa_midL2, aoa_midL, aoa_0, aoa_midR, aoa_midR2, aoa_R, aoa_R, aoa_midR2, aoa_midR, aoa_0],
        times=[0.0, 0.08, 0.14, 0.20, 0.32, 0.38, 0.44, 0.50, 0.58, 0.64, 0.70, 0.82, 0.88, 0.94, 1.0],
        still=3, substeps=6,
    )
    add('alternating-one-arm-hang', aoa_seq, seconds=5.2, times=aoa_t, key_times=aoa_t,
        view='front', surface='bar', still=aoa_s, sample_count=121)

    # 113. plate-sit-up (supine knees bent -> sit up pressing weight plate overhead)
    psu_0 = pose(
        (-6, 11.0, 0), (-48, 14.0, 0),
        (-66, 36.0, 12), (-46, 20.0, 22), (-66, 36.0, -12), (-46, 20.0, -22),
        (44, 4.8, 10), (22, 40.0, 10), (44, 4.8, -10), (22, 40.0, -10),
        front=(0.08, 0.99, 0), head_dir=(-0.92, 0.38, 0),
        toeL=(58.4, 4.0, 10), toeR=(58.4, 4.0, -10),
        prop=(-66, 36, 0), propRot=(0, 0, 0.4),
    )
    psu_mid = pose(
        (-6, 11.0, 0), (-30, 42.0, 0),
        (-16, 76.0, 12), (-14, 52.0, 22), (-16, 76.0, -12), (-14, 52.0, -22),
        (44, 4.8, 10), (22, 40.0, 10), (44, 4.8, -10), (22, 40.0, -10),
        front=(0.68, 0.73, 0), head_dir=(-0.45, 0.89, 0),
        toeL=(58.4, 4.0, 10), toeR=(58.4, 4.0, -10),
        prop=(-16, 76, 0), propRot=(0, 0, 0.15),
    )
    psu_hi = pose(
        (-6, 11.0, 0), (-6, 54.0, 0),
        (-2, 100.0, 12), (-3, 77.0, 17), (-2, 100.0, -12), (-3, 77.0, -17),
        (44, 4.8, 10), (22, 40.0, 10), (44, 4.8, -10), (22, 40.0, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(58.4, 4.0, 10), toeR=(58.4, 4.0, -10),
        prop=(-2, 100, 0), propRot=(0, 0, 0),
    )
    add('plate-sit-up', _rep(psu_0, psu_hi, psu_mid), seconds=3.8, view='side', surface='floor', still=2, sample_count=41)

    # 114. squat-reverse-lunge (squat with forward torso lean -> stand -> R reverse lunge -> stand -> squat -> L reverse lunge -> stand)
    srl_0 = stand_side(footL=(0, 4.8, 9), footR=(0, 4.8, -9), toeL=(14.4, 4.0, 9), toeR=(14.4, 4.0, -9))
    srl_sq = stand_side(
        px=-14, py=40, lean_x=36,
        handL=(34, 72, 14), poleL=(14, 68, 16), handR=(34, 72, -14), poleR=(14, 68, -16),
        footL=(0, 4.8, 9), poleLegL=(24, 34, 9), footR=(0, 4.8, -9), poleLegR=(24, 34, -9),
        toeL=(14.4, 4.0, 9), toeR=(14.4, 4.0, -9),
    )
    srl_lunge_midR = stand_side(
        px=-14, py=56, lean_x=10,
        handL=(12, 74, 14), poleL=(-2, 86, 16), handR=(12, 74, -14), poleR=(-2, 86, -16),
        footL=(6, 4.8, 9), poleLegL=(20, 36, 9), footR=(-42, 18.0, -9), poleLegR=(-14, 34, -9),
        toeL=(20.4, 4.0, 9), toeR=(-34.0, 6.0, -9),
    )
    srl_lunge_R = stand_side(
        px=-16, py=41, lean_x=12,
        handL=(18, 66, 14), poleL=(-2, 74, 16), handR=(18, 66, -14), poleR=(-2, 74, -16),
        footL=(6, 4.8, 9), poleLegL=(24, 34, 9), footR=(-46, 17.0, -9), poleLegR=(-20, 14, -9),
        toeL=(20.4, 4.0, 9), toeR=(-39.0, 4.5, -9),
    )
    srl_lunge_midL = _swap_sides_sideview(srl_lunge_midR)
    srl_lunge_L = _swap_sides_sideview(srl_lunge_R)
    srl_seq, srl_t, srl_s = _pin_pose_sequence(
        [srl_0, srl_sq, srl_0, srl_lunge_midR, srl_lunge_R, srl_lunge_midR, srl_0, srl_sq, srl_0, srl_lunge_midL, srl_lunge_L, srl_lunge_midL, srl_0],
        still=4, substeps=3,
    )
    add('squat-reverse-lunge', srl_seq,
        seconds=5.6, times=srl_t, key_times=srl_t, view='side', surface='none', still=srl_s, sample_count=65)

    # 115. diving-push-up (downward dog with forward-pointing feet & straight limbs -> smooth dive with forward-tucked toes -> cobra with flat grounded laces)
    dp_0 = pose(
        (-15.0, 65.5, 0), (16.0, 38.0, 0),
        (42, 4.2, 14), (29, 22, 15), (42, 4.2, -14), (29, 22, -15),
        (-56.5, 10.5, 9), (-34.0, 36.0, 9), (-56.5, 10.5, -9), (-34.0, 36.0, -9),
        front=(0.66, -0.75, 0), head_dir=(0.7, -0.7, 0),
        toeL=(-44.5, 4.2, 9), toeR=(-44.5, 4.2, -9),
    )
    dp_dive0 = pose(
        (-14.0, 58.0, 0), (19.0, 30.5, 0),
        (42, 4.2, 14.5), (24, 28, 18), (42, 4.2, -14.5), (24, 28, -18),
        (-64.5, 13.5, 9), (-38.0, 32.0, 9), (-64.5, 13.5, -9), (-38.0, 32.0, -9),
        front=(0.56, -0.83, 0), head_dir=(0.78, -0.62, 0),
        toeL=(-56.5, 4.2, 9), toeR=(-56.5, 4.2, -9),
    )
    dp_dive1 = pose(
        (-12.5, 49.5, 0), (22.5, 25.5, 0),
        (42, 4.2, 15), (21, 31, 19), (42, 4.2, -15), (21, 31, -19),
        (-70.5, 15.5, 9), (-41.0, 27.0, 9), (-70.5, 15.5, -9), (-41.0, 27.0, -9),
        front=(0.43, -0.90, 0), head_dir=(0.84, -0.54, 0),
        toeL=(-63.5, 4.2, 9), toeR=(-63.5, 4.2, -9),
    )
    dp_dive2 = pose(
        (-11.0, 38.0, 0), (26.0, 22.5, 0),
        (42, 4.2, 15), (19, 33, 21), (42, 4.2, -15), (19, 33, -21),
        (-75.5, 17.5, 9), (-43.0, 22.0, 9), (-75.5, 17.5, -9), (-43.0, 22.0, -9),
        front=(0.25, -0.97, 0), head_dir=(0.92, -0.38, 0),
        toeL=(-69.5, 4.2, 9), toeR=(-69.5, 4.2, -9),
    )
    dp_lo = pose(
        (-10.0, 26.0, 0), (28.0, 22.0, 0),
        (42, 4.2, 15), (18, 34.0, 22), (42, 4.2, -15), (18, 34.0, -22),
        (-77.2, 19.2, 9), (-43.5, 17.5, 9), (-77.2, 19.2, -9), (-43.5, 17.5, -9),
        front=(0.0, -1.0, 0), head_dir=(1.0, 0.0, 0),
        toeL=(-71.2, 5.2, 9), toeR=(-71.2, 5.2, -9),
    )
    dp_unroll = pose(
        (-3.5, 22.0, 0), (31.5, 36.5, 0),
        (42, 4.2, 14), (28, 25.0, 17), (42, 4.2, -14), (28, 25.0, -17),
        (-70.8, 19.5, 9), (-37.0, 18.0, 9), (-70.8, 19.5, -9), (-37.0, 18.0, -9),
        front=(0.35, -0.937, 0), head_dir=(0.82, 0.57, 0),
        toeL=(-82.0, 10.5, 9), toeR=(-82.0, 10.5, -9),
    )
    dp_up = pose(
        (3.0, 20.5, 0), (35.0, 49.0, 0),
        (42, 4.2, 14), (35, 24, 15), (42, 4.2, -14), (35, 24, -15),
        (-64.3, 17.5, 9), (-30.5, 17.5, 9), (-64.3, 17.5, -9), (-30.5, 17.5, -9),
        front=(0.68, -0.73, 0), head_dir=(0.45, 0.89, 0),
        toeL=(-76.5, 6.5, 9), toeR=(-76.5, 6.5, -9),
    )
    dp_seq, dp_t, dp_s = _pin_pose_sequence(
        [dp_0, dp_dive0, dp_dive1, dp_dive2, dp_lo, dp_unroll, dp_up, dp_unroll, dp_lo, dp_dive2, dp_dive1, dp_dive0, dp_0],
        still=4, substeps=3,
    )
    add('diving-push-up', dp_seq, seconds=4.2, times=dp_t, key_times=dp_t, view='side', surface='floor', still=dp_s, sample_count=49)

    # 116. 90-to-90 (tall upright seated pelvis turning ~90 deg L/R, knees drop to floor <= 10.5u, lateral knee splay <= 9.5u, neutral feet)
    n90_L = pose(
        (0, 10.5, -12), (-3.0, 53.6, -12),
        (-20, 44.0, -18), (-16, 40.0, -30), (-20, 44.0, 4), (-16, 40.0, 16),
        (-4.0, 4.5, 22.0), (-32.0, 9.0, -2.0), (27.0, 4.5, 34.0), (-4.0, 11.5, 30.0),
        front=(-0.98, 0.0, 0.20), pelvis_front=(-0.98, 0.0, 0.20), pelvis_up=(0.0, 1.0, 0.0),
        head_dir=(0.0, 1.0, 0),
        toeL=(6.0, 4.0, 28.0), toeR=(37.0, 4.0, 40.0),
    )
    n90_midL = pose(
        (0, 9.8, -12), (-1.8, 53.0, -12),
        (-22, 44.0, 2), (-24, 40.0, -16), (-8, 44.0, 16), (8, 40.0, 12),
        (-11.0, 4.6, 21.0), (-20.0, 34.0, 12.0), (22.0, 4.6, 27.0), (10.0, 32.0, 20.0),
        front=(-0.72, 0.0, 0.69), pelvis_front=(-0.72, 0.0, 0.69), pelvis_up=(0.0, 1.0, 0.0),
        head_dir=(0.0, 1.0, 0),
        toeL=(-5.0, 4.0, 32.0), toeR=(28.0, 4.0, 36.0),
    )
    n90_mid = pose(
        (0, 8.6, -12), (0, 51.8, -12),
        (-14, 44, 14), (-26, 40, 2), (14, 44, 14), (26, 40, 2),
        (-18, 4.8, 20), (-16, 38.0, 14), (18, 4.8, 20), (16, 38.0, 14),
        front=(0.0, 0.0, 1.0), pelvis_front=(0.0, 0.0, 1.0), pelvis_up=(0.0, 1.0, 0.0),
        head_dir=(0.0, 1.0, 0),
        toeL=(-18, 4.0, 34), toeR=(18, 4.0, 34),
    )
    n90_midR = _mirror_x_spec(n90_midL)
    n90_R = _mirror_x_spec(n90_L)
    n90_seq, n90_t, n90_s = _pin_pose_sequence(
        [n90_L, n90_midL, n90_mid, n90_midR, n90_R, n90_midR, n90_mid, n90_midL, n90_L],
        still=0, substeps=4,
    )
    add('90-to-90', n90_seq, seconds=4.6, times=n90_t, key_times=n90_t, view='front', surface='floor', still=n90_s, sample_count=49)

    # 117. kb-swing (athletic wide KB stance clearing bell >= 6.3u from thighs/calves, straight-arm hike -> circular mid-swing -> tall hip-locked standing float)
    kbs_0 = pose(
        (-24.0, 61.0, 0.0), (13.0, 83.5, 0.0),
        (-2.0, 36.5, 6.0), (6.0, 60.0, 13.5), (-2.0, 36.5, -6.0), (6.0, 60.0, -13.5),
        (0.0, 4.8, 17.5), (10.0, 37.0, 19.5), (0.0, 4.8, -17.5), (10.0, 37.0, -19.5),
        front=(0.52, -0.85, 0.0), pelvis_front=(0.52, -0.85, 0.0),
        head_dir=(0.86, 0.51, 0.0),
        toeL=(14.4, 4.0, 17.5), toeR=(14.4, 4.0, -17.5),
    )
    kbs_mid = pose(
        (-10.0, 68.0, 0.0), (8.0, 105.0, 0.0),
        (28.5, 65.0, 6.0), (17.0, 82.0, 14.0), (28.5, 65.0, -6.0), (17.0, 82.0, -14.0),
        (0.0, 4.8, 17.5), (8.0, 38.0, 19.5), (0.0, 4.8, -17.5), (8.0, 38.0, -19.5),
        front=(0.88, -0.47, 0.0), pelvis_front=(0.88, -0.47, 0.0),
        head_dir=(0.45, 0.89, 0.0),
        toeL=(14.4, 4.0, 17.5), toeR=(14.4, 4.0, -17.5),
    )
    kbs_1 = stand_side(
        px=0.0, py=72.0, lean_x=0.0,
        handL=(48.0, 108.0, 6.0), poleL=(24.0, 106.0, 13.0), handR=(48.0, 108.0, -6.0), poleR=(24.0, 106.0, -13.0),
        footL=(0.0, 4.8, 17.5), poleLegL=(6.0, 39.0, 19.5), footR=(0.0, 4.8, -17.5), poleLegR=(6.0, 39.0, -19.5),
        toeL=(14.4, 4.0, 17.5), toeR=(14.4, 4.0, -17.5),
    )
    kbs_seq, kbs_t, kbs_s = _pin_pose_sequence(_rep(kbs_0, kbs_1, kbs_mid), still=2, substeps=4)
    add('kb-swing', kbs_seq, times=kbs_t, key_times=kbs_t, seconds=2.8, view='side', surface='none', still=kbs_s, sample_count=37)

    # 118. kb-goblet-squat (forward torso lean over midfoot, horn grip cleanly separated, flat grounded feet)
    kbg_0 = stand_side(
        px=-4, py=70, lean_x=4,
        handL=(18, 102, 9.5), poleL=(8, 86, 17), handR=(18, 102, -9.5), poleR=(8, 86, -17),
        footL=(0, 4.8, 11), poleLegL=(12, 36, 11), footR=(0, 4.8, -11), poleLegR=(12, 36, -11),
        toeL=(14.4, 4.0, 11), toeR=(14.4, 4.0, -11),
    )
    kbg_1 = stand_side(
        px=-15, py=39, lean_x=34,
        handL=(25, 67, 9.5), poleL=(11, 52, 17), handR=(25, 67, -9.5), poleR=(11, 52, -17),
        footL=(0, 4.8, 11), poleLegL=(24, 34, 11), footR=(0, 4.8, -11), poleLegR=(24, 34, -11),
        toeL=(14.4, 4.0, 11), toeR=(14.4, 4.0, -11),
    )
    kbg_seq, kbg_t, kbg_s = _pin_pose_sequence(_rep(kbg_0, kbg_1), still=1, substeps=4)
    add('kb-goblet-squat', kbg_seq, seconds=3.4, times=kbg_t, key_times=kbg_t, view='side', surface='none', still=kbg_s, sample_count=37)

    # 119. kb-rdl (pinned 3-keyframe true 68° flat-spine hip hinge using exact 43.2u torso length, soft athletic knees, straight arms keeping KB bell >= 6.3u clear of thighs/shins)
    kbr_0 = pose(
        (0.0, 74.0, 0.0), (3.0, 117.1, 0.0),
        (21.5, 74.5, 5.6), (11.0, 96.0, 14.0), (21.5, 74.5, -5.6), (11.0, 96.0, -14.0),
        (0.0, 4.8, 12.0), (6.0, 39.0, 12.0), (0.0, 4.8, -12.0), (6.0, 39.0, -12.0),
        front=(0.998, -0.07, 0.0), pelvis_front=(1.0, 0.0, 0.0),
        toeL=(14.4, 4.0, 12.0), toeR=(14.4, 4.0, -12.0),
    )
    kbr_mid = pose(
        (-11.0, 71.0, 0.0), (14.4, 105.9, 0.0),
        (27.5, 61.5, 5.6), (18.0, 84.0, 14.0), (27.5, 61.5, -5.6), (18.0, 84.0, -14.0),
        (0.0, 4.8, 12.0), (5.0, 38.0, 12.0), (0.0, 4.8, -12.0), (5.0, 38.0, -12.0),
        front=(0.809, -0.588, 0.0), pelvis_front=(0.809, -0.588, 0.0),
        toeL=(14.4, 4.0, 12.0), toeR=(14.4, 4.0, -12.0),
    )
    kbr_1 = pose(
        (-19.5, 66.5, 0.0), (20.5, 82.7, 0.0),
        (29.5, 37.5, 5.6), (21.0, 60.0, 14.0), (29.5, 37.5, -5.6), (21.0, 60.0, -14.0),
        (0.0, 4.8, 12.0), (4.5, 37.0, 12.0), (0.0, 4.8, -12.0), (4.5, 37.0, -12.0),
        front=(0.375, -0.927, 0.0), pelvis_front=(0.375, -0.927, 0.0),
        head_dir=(0.93, 0.37, 0.0),
        toeL=(14.4, 4.0, 12.0), toeR=(14.4, 4.0, -12.0),
    )
    kbr_seq, kbr_t, kbr_s = _pin_pose_sequence(_rep(kbr_0, kbr_1, kbr_mid), still=2, substeps=4)
    add('kb-rdl', kbr_seq, times=kbr_t, key_times=kbr_t, seconds=3.6, view='side', surface='none', still=kbr_s, sample_count=49)

    # 120. kb-row (staggered hinge, front forearm resting on bent front thigh, working KB cleanly outside hip/thigh z=22.5 -> row back toward hip)
    kbrow_0 = pose(
        (-20.0, 62.0, 0.0), (16.0, 86.0, 0.0),
        (14.0, 39.0, 22.0), (15.0, 63.0, 22.5),
        (14.0, 43.0, -6.0), (6.0, 50.0, -12.0),
        (-34.0, 10.5, 8.0), (-26.0, 36.0, 8.0),
        (14.0, 4.8, -10.0), (24.0, 38.0, -10.0),
        front=(0.55, -0.83, 0.0), pelvis_front=(0.55, -0.83, 0.0),
        head_dir=(0.86, 0.51, 0.0),
        toeL=(-22.0, 4.2, 8.0), toeR=(28.4, 4.0, -10.0),
    )
    kbrow_1 = pose(
        (-20.0, 62.0, 0.0), (16.0, 86.0, 0.0),
        (-8.0, 62.0, 23.0), (-20.0, 82.0, 23.5),
        (14.0, 43.0, -6.0), (6.0, 50.0, -12.0),
        (-34.0, 10.5, 8.0), (-26.0, 36.0, 8.0),
        (14.0, 4.8, -10.0), (24.0, 38.0, -10.0),
        front=(0.55, -0.83, 0.0), pelvis_front=(0.55, -0.83, 0.0),
        head_dir=(0.86, 0.51, 0.0),
        toeL=(-22.0, 4.2, 8.0), toeR=(28.4, 4.0, -10.0),
    )
    add('kb-row', _rep(kbrow_0, kbrow_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # 121. db-split-squat (pinned grounded front foot + grounded rear foot on floor, taller top extension, full alternate track for bothSides)
    dbs_0 = stand_side(
        px=-10, py=70.0, lean_x=4,
        handL=(-4, 58, 25.0), poleL=(-10, 84, 23.5), handR=(-4, 58, -25.0), poleR=(-10, 84, -23.5),
        footL=(14, 4.8, 9), poleLegL=(22, 38, 9), footR=(-33, 17.5, -9), poleLegR=(-16, 40, -9),
        toeL=(28.4, 4.0, 9), toeR=(-26.0, 4.8, -9),
    )
    dbs_1 = stand_side(
        px=-14, py=43, lean_x=6,
        handL=(-6, 34, 25.0), poleL=(-12, 58, 23.5), handR=(-6, 34, -25.0), poleR=(-12, 58, -23.5),
        footL=(14, 4.8, 9), poleLegL=(26, 34, 9), footR=(-36, 17.5, -9), poleLegR=(-16, 16, -9),
        toeL=(28.4, 4.0, 9), toeR=(-29.0, 4.8, -9),
    )
    dbs_seq, dbs_t, dbs_s = _pin_pose_sequence(_rep(dbs_0, dbs_1), still=1, substeps=4)
    add('db-split-squat', dbs_seq, alternate=[_swap_sides_sideview(p) for p in dbs_seq],
        times=dbs_t, key_times=dbs_t, seconds=3.6, view='side', surface='none', still=dbs_s, sample_count=37)

    # 122. db-row (athletic ~45 deg hinge with soft knees, straight hanging arms outside thighs z=±24 -> row elbows back toward hips clearing DB plates)
    dbr_0 = pose(
        (-24.0, 65.0, 0.0), (11.4, 89.8, 0.0),
        (12.0, 41.5, 23.5), (11.0, 66.0, 23.5), (12.0, 41.5, -23.5), (11.0, 66.0, -23.5),
        (0.0, 4.8, 9.0), (10.0, 38.0, 9.0), (0.0, 4.8, -9.0), (10.0, 38.0, -9.0),
        front=(0.574, -0.819, 0.0), pelvis_front=(0.574, -0.819, 0.0),
        toeL=(14.4, 4.0, 9.0), toeR=(14.4, 4.0, -9.0),
    )
    dbr_1 = pose(
        (-24.0, 65.0, 0.0), (11.4, 89.8, 0.0),
        (-4.0, 65.0, 24.5), (-18.0, 84.0, 24.5), (-4.0, 65.0, -24.5), (-18.0, 84.0, -24.5),
        (0.0, 4.8, 9.0), (10.0, 38.0, 9.0), (0.0, 4.8, -9.0), (10.0, 38.0, -9.0),
        front=(0.574, -0.819, 0.0), pelvis_front=(0.574, -0.819, 0.0),
        toeL=(14.4, 4.0, 9.0), toeR=(14.4, 4.0, -9.0),
    )
    add('db-row', _rep(dbr_0, dbr_1), seconds=3.2, view='side', surface='none', still=1, sample_count=33)

    # 123. db-floor-press
    dbf_0 = pose(
        (-6, 10.5, 0), (-42, 11.5, 0),
        (-36, 30.0, 28), (-38, 9.0, 28), (-36, 30.0, -28), (-38, 9.0, -28),
        (44, 4.8, 10), (22, 40.0, 10), (44, 4.8, -10), (22, 40.0, -10),
        front=(0.0, 1.0, 0), head_dir=(-1.0, 0.0, 0),
        toeL=(58.4, 4.0, 10), toeR=(58.4, 4.0, -10),
    )
    dbf_1 = pose(
        (-6, 10.5, 0), (-42, 11.5, 0),
        (-36, 62.0, 14), (-38, 36.0, 20), (-36, 62.0, -14), (-38, 36.0, -20),
        (44, 4.8, 10), (22, 40.0, 10), (44, 4.8, -10), (22, 40.0, -10),
        front=(0.0, 1.0, 0), head_dir=(-1.0, 0.0, 0),
        toeL=(58.4, 4.0, 10), toeR=(58.4, 4.0, -10),
    )
    add('db-floor-press', _rep(dbf_0, dbf_1), seconds=3.2, view='side', surface='floor', still=1, sample_count=33)

    # 124. plate-goblet-squat (forward torso lean over midfoot)
    pgs_0 = stand_side(
        px=-4, py=70, lean_x=4,
        handL=(22, 104, 12.5), poleL=(10, 88, 17), handR=(22, 104, -12.5), poleR=(10, 88, -17),
        footL=(0, 6.5, 11), poleLegL=(12, 36, 11), footR=(0, 6.5, -11), poleLegR=(12, 36, -11),
        toeL=(14.4, 7.0, 11), toeR=(14.4, 7.0, -11),
    )
    pgs_1 = stand_side(
        px=-15, py=39, lean_x=34,
        handL=(26, 68, 12.5), poleL=(12, 54, 17), handR=(26, 68, -12.5), poleR=(12, 54, -17),
        footL=(0, 6.5, 11), poleLegL=(24, 34, 11), footR=(0, 6.5, -11), poleLegR=(24, 34, -11),
        toeL=(14.4, 7.0, 11), toeR=(14.4, 7.0, -11),
    )
    add('plate-goblet-squat', _rep(pgs_0, pgs_1), seconds=3.4, view='side', surface='none', still=1, sample_count=37)

    # 125. plate-halo (8-point circular 360° orbit clearing the head at every angle)
    def _halo_pose(handL, poleL, handR, poleR):
        return pose(
            (0, 70, 0), (0, 114, 0),
            handL, poleL, handR, poleR,
            (-10, 6.5, 0), (-10, 36, 14), (10, 6.5, 0), (10, 36, 14),
            front=(0.0, 0.0, 1.0), head_dir=(0.0, 1.0, 0),
            toeL=(-12, 7.0, 14.4), toeR=(12, 7.0, 14.4),
        )
    ph_front = _halo_pose((-10.8, 114.0, 24.0), (-26, 102, 12), (10.8, 114.0, 24.0), (26, 102, 12))
    ph_FL = _halo_pose((-23.5, 119.7, 16.3), (-30, 106, 10), (-4.5, 128.3, 21.7), (18, 116, 16))
    ph_L = _halo_pose((-27.6, 122.3, 0.0), (-30, 106, 8), (-12.4, 137.7, 0.0), (14, 118, 14))
    ph_BL = _halo_pose((-23.5, 131.2, -14.5), (-30, 116, -6), (-4.5, 138.8, -21.5), (18, 122, -6))
    ph_back = _halo_pose((-10.8, 138.0, -23.0), (-26, 122, -10), (10.8, 138.0, -23.0), (26, 122, -10))
    ph_BR = _mirror_x_spec(ph_BL)
    ph_R = _mirror_x_spec(ph_L)
    ph_FR = _mirror_x_spec(ph_FL)
    ph_seq, ph_t, ph_s = _pin_pose_sequence(
        [ph_front, ph_FL, ph_L, ph_BL, ph_back, ph_BR, ph_R, ph_FR, ph_front],
        still=2, substeps=3,
    )
    add('plate-halo', ph_seq, times=ph_t, key_times=ph_t, seconds=4.2, view='front', surface='none', still=ph_s, sample_count=49)

    # 126. pulley-lat-pulldown (true tall KNEELING lat pulldown on floor mat matching engine.mjs cue: knees grounded, shins back, bar pulled to upper chest)
    plp_0 = pose(
        (0, 44.5, 4), (0, 87.7, 4),
        (-24, 134.5, 8), (-25, 111.0, 12), (24, 134.5, 8), (25, 111.0, 12),
        (-10, 5.8, -28), (-10, 8.5, 4), (10, 5.8, -28), (10, 8.5, 4),
        front=(0.0, 0.0, 1.0), head_dir=(0.0, 1.0, 0),
        toeL=(-10, 4.2, -41.5), toeR=(10, 4.2, -41.5),
    )
    plp_1 = pose(
        (0, 44.5, 4), (0, 87.7, 2),
        (-24, 88.5, 11), (-32, 66.0, 3), (24, 88.5, 11), (32, 66.0, 3),
        (-10, 5.8, -28), (-10, 8.5, 4), (10, 5.8, -28), (10, 8.5, 4),
        front=(0.0, 0.0, 1.0), head_dir=(0.0, 1.0, 0),
        toeL=(-10, 4.2, -41.5), toeR=(10, 4.2, -41.5),
    )
    add('pulley-lat-pulldown', _rep(plp_0, plp_1), seconds=3.4, view='front', surface='floor', still=1, sample_count=37)

    # 127. pulley-cable-row (symmetric Z=0 torso fixing z=+4 lean typo, full straight forward reach, sneaker toes flush with x=52 footplate zero penetration)
    pcr_0 = pose(
        (-21.5, 11.2, 0), (-15.5, 53.7, 0),
        (31.5, 48.0, 10), (8.0, 48.0, 12), (31.5, 48.0, -10), (8.0, 48.0, -12),
        (39.0, 5.2, 10), (13.0, 23.0, 10), (39.0, 5.2, -10), (13.0, 23.0, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(46.5, 16.5, 10), toeR=(46.5, 16.5, -10),
    )
    pcr_1 = pose(
        (-21.5, 11.2, 0), (-23.5, 53.7, 0),
        (-3.5, 43.7, 14), (-35.5, 39.7, 16), (-3.5, 43.7, -14), (-35.5, 39.7, -16),
        (39.0, 5.2, 10), (13.0, 23.0, 10), (39.0, 5.2, -10), (13.0, 23.0, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(46.5, 16.5, 10), toeR=(46.5, 16.5, -10),
    )
    add('pulley-cable-row', _rep(pcr_0, pcr_1), seconds=3.2, view='side', surface='floor', still=1, sample_count=37)

    # 128. wall-slides (back, elbows & wrists flush in front of wall face X=-21 without mesh penetration, surface='wall')
    ws_0 = stand_side(
        px=-9.2, py=71.0, lean_x=-0.5,
        handL=(-13.8, 118, 28), poleL=(-13.5, 96, 35), handR=(-13.8, 118, -28), poleR=(-13.5, 96, -35),
        footL=(-1.5, 4.8, 10), poleLegL=(5.5, 38, 10), footR=(-1.5, 4.8, -10), poleLegR=(5.5, 38, -10),
        toeL=(12.9, 4.0, 10), toeR=(12.9, 4.0, -10),
    )
    ws_mid = stand_side(
        px=-9.2, py=71.0, lean_x=-0.5,
        handL=(-13.8, 134, 24), poleL=(-13.5, 112, 33), handR=(-13.8, 134, -24), poleR=(-13.5, 112, -33),
        footL=(-1.5, 4.8, 10), poleLegL=(5.5, 38, 10), footR=(-1.5, 4.8, -10), poleLegR=(5.5, 38, -10),
        toeL=(12.9, 4.0, 10), toeR=(12.9, 4.0, -10),
    )
    ws_1 = stand_side(
        px=-9.2, py=71.0, lean_x=-0.5,
        handL=(-13.8, 150, 19), poleL=(-13.5, 128, 28), handR=(-13.8, 150, -19), poleR=(-13.5, 128, -28),
        footL=(-1.5, 4.8, 10), poleLegL=(5.5, 38, 10), footR=(-1.5, 4.8, -10), poleLegR=(5.5, 38, -10),
        toeL=(12.9, 4.0, 10), toeR=(12.9, 4.0, -10),
    )
    add('wall-slides', _rep(ws_0, ws_1, ws_mid), seconds=3.0, view='side', surface='wall', still=2, sample_count=33)

    # 129. hollow-body-hold (locked straight extended legs, straight overhead arms, lower back pressed to mat)
    hbh_0 = pose(
        (2, 7.8, 0), (-39.5, 16.8, 0),
        (-85, 34.0, 12.5), (-62, 24.0, 14.5), (-85, 34.0, -12.5), (-62, 24.0, -14.5),
        (69.0, 16.5, 8.5), (35.5, 11.5, 8.5), (69.0, 16.5, -8.5), (35.5, 11.5, -8.5),
        front=(0.20, 0.98, 0), head_dir=(-0.92, 0.39, 0),
        toeL=(81.5, 20.5, 8.5), toeR=(81.5, 20.5, -8.5),
    )
    hbh_1 = pose(
        (2, 7.8, 0), (-38.0, 19.5, 0),
        (-83, 38.5, 12.5), (-60, 27.5, 14.5), (-83, 38.5, -12.5), (-60, 27.5, -14.5),
        (67.8, 21.5, 8.5), (34.8, 14.0, 8.5), (67.8, 21.5, -8.5), (34.8, 14.0, -8.5),
        front=(0.26, 0.96, 0), head_dir=(-0.88, 0.47, 0),
        toeL=(80.5, 25.5, 8.5), toeR=(80.5, 25.5, -8.5),
    )
    add('hollow-body-hold', _rep(hbh_0, hbh_1), seconds=3.0, view='side', surface='floor', still=1, sample_count=33)

    # 130. plank-shoulder-tap (rigid high plank with anterior knee poles & forward-tucked toes, clean anterior opposite shoulder tap)
    def pst_pose(shift_z=0.0, tap='none', mid=False):
        if tap == 'L':
            hL = (24.0, 19.0, 5.0) if mid else (26.0, 33.5, -4.0)
            pL = (16.0, 22.0, 17.0) if mid else (16.0, 19.0, 14.0)
        else:
            hL = (20.5, 4.2, 14.0)
            pL = (16.0, 24.0, 16.0)
        if tap == 'R':
            hR = (24.0, 19.0, -5.0) if mid else (26.0, 33.5, 4.0)
            pR = (16.0, 22.0, -17.0) if mid else (16.0, 19.0, -14.0)
        else:
            hR = (20.5, 4.2, -14.0)
            pR = (16.0, 24.0, -16.0)
        return pose(
            (-14.0, 35.0, shift_z), (28.0, 44.5, shift_z),
            hL, pL, hR, pR,
            (-79.5, 17.5, 11.0), (-46.5, 19.0, 11.0),
            (-79.5, 17.5, -11.0), (-46.5, 19.0, -11.0),
            front=(0.22, -0.975, 0.0), head_dir=(0.975, 0.22, 0.0),
            toeL=(-73.5, 4.2, 11.0), toeR=(-73.5, 4.2, -11.0),
        )
    pst_0 = pst_pose(0.0, 'none')
    pst_Lm = pst_pose(-1.2, 'L', mid=True)
    pst_L = pst_pose(-2.5, 'L', mid=False)
    pst_Rm = pst_pose(1.2, 'R', mid=True)
    pst_R = pst_pose(2.5, 'R', mid=False)
    pst_seq, pst_t, pst_s = _pin_pose_sequence(
        [pst_0, pst_Lm, pst_L, pst_L, pst_Lm, pst_0, pst_Rm, pst_R, pst_R, pst_Rm, pst_0],
        times=[0.0, 0.11, 0.21, 0.29, 0.39, 0.50, 0.61, 0.71, 0.79, 0.89, 1.0],
        still=2, substeps=4,
    )
    add('plank-shoulder-tap', pst_seq, times=pst_t, key_times=pst_t, seconds=3.6, view='oblique', surface='floor', still=pst_s, sample_count=65)

    # 131. bear-hover-switch (knees genuinely hovering ~12u above mat on tucked balls of feet, straight arms, slow step + alternating 3s foot hover lifts)
    def bhs_pose(dx=0.0, lift_foot='none', step_lh=0.0, step_rh=0.0, step_lf=0.0, step_rf=0.0):
        fyL = 25.0 if lift_foot == 'L' else 17.2
        tyL = 13.5 if lift_foot == 'L' else 4.2
        fyR = 25.0 if lift_foot == 'R' else 17.2
        tyR = 13.5 if lift_foot == 'R' else 4.2
        return pose(
            (-36.0 + dx, 43.0, 0.0), (7.0 + dx, 45.5, 0.0),
            (10.0 + dx + step_lh, 4.2, 14.0), (7.0 + dx + step_lh * 0.5, 25.0, 15.5),
            (10.0 + dx + step_rh, 4.2, -14.0), (7.0 + dx + step_rh * 0.5, 25.0, -15.5),
            (-52.0 + dx + step_lf, fyL, 11.0), (-21.0 + dx + step_lf * 0.5, 13.0 if lift_foot != 'L' else 18.0, 11.0),
            (-52.0 + dx + step_rf, fyR, -11.0), (-21.0 + dx + step_rf * 0.5, 13.0 if lift_foot != 'R' else 18.0, -11.0),
            front=(0.06, -0.998, 0.0), head_dir=(0.98, 0.15, 0.0),
            toeL=((-45.0 if lift_foot != 'L' else -52.0) + dx + step_lf, tyL, 11.0),
            toeR=((-45.0 if lift_foot != 'R' else -52.0) + dx + step_rf, tyR, -11.0),
        )
    bh_0 = bhs_pose(0.0)
    bh_step1 = bhs_pose(5.0, step_lh=3.0, step_rf=3.0)
    bh_fwd = bhs_pose(10.0)
    bh_L = bhs_pose(10.0, lift_foot='L')
    bh_R = bhs_pose(10.0, lift_foot='R')
    bh_back = bhs_pose(5.0, step_rh=-3.0, step_lf=-3.0)
    bhs_seq, bhs_t, bhs_s = _pin_pose_sequence(
        [bh_0, bh_step1, bh_fwd, bh_L, bh_L, bh_fwd, bh_R, bh_R, bh_fwd, bh_back, bh_0],
        times=[0.0, 0.10, 0.20, 0.30, 0.44, 0.52, 0.62, 0.76, 0.84, 0.92, 1.0],
        still=3, substeps=3,
    )
    add('bear-hover-switch', bhs_seq, times=bhs_t, key_times=bhs_t, seconds=4.8, view='side', surface='floor', still=bhs_s, sample_count=65)

    # 132. high-step-up (box top y=36, ankle y=42.6 -> tall standing lockout on box py=111.5)
    hsu_0 = stand_side(
        px=-12, py=71.0, lean_x=8,
        handL=(8, 94, 14), poleL=(-4, 88, 18), handR=(8, 94, -14), poleR=(-4, 88, -18),
        footL=(24, 42.6, 10), poleLegL=(34, 65, 10), footR=(-14, 4.8, -10), poleLegR=(-6, 38, -10),
        toeL=(38, 42.6, 10), toeR=(0.4, 4.0, -10),
    )
    hsu_mid = stand_side(
        px=6, py=93, lean_x=6,
        handL=(20, 112, 14), poleL=(8, 106, 18), handR=(20, 112, -14), poleR=(8, 106, -18),
        footL=(24, 42.6, 10), poleLegL=(34, 70, 10), footR=(0, 47.0, -10), poleLegR=(18, 72, -10),
        toeL=(38, 42.6, 10), toeR=(10, 44.0, -10),
    )
    hsu_1 = stand_side(
        px=22, py=111.5, lean_x=2,
        handL=(28, 118, 14), poleL=(18, 134, 17), handR=(28, 118, -14), poleR=(18, 134, -17),
        footL=(24, 42.6, 10), poleLegL=(28, 76, 10), footR=(18, 42.6, -10), poleLegR=(22, 76, -10),
        toeL=(38, 42.6, 10), toeR=(32, 42.6, -10),
    )
    hsu_seq = [hsu_0, hsu_mid, hsu_1, hsu_mid, hsu_0]
    add('high-step-up', hsu_seq, alternate=[_swap_sides_sideview(p) for p in hsu_seq], seconds=3.2, view='side', surface='none', still=2, sample_count=41)

    # 133. hip-compression (seated solidly on mat with bent foot planted flat and palms resting beside thighs, lifting straight working leg)
    hc_0 = pose(
        (-16, 10.5, 0), (-14, 53.7, 0),
        (4, 4.5, 17), (-11, 26.5, 20), (4, 4.5, -17), (-11, 26.5, -20),
        (54, 7.0, 10), (20, 9.5, 10), (24, 4.8, -14), (10, 32.0, -14),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(62, 16.0, 10), toeR=(38.4, 4.0, -14),
    )
    hc_1 = pose(
        (-16, 10.5, 0), (-12, 53.6, 0),
        (6, 4.5, 17), (-9, 26.5, 20), (6, 4.5, -17), (-9, 26.5, -20),
        (52, 23.0, 10), (19, 19.5, 10), (24, 4.8, -14), (10, 32.0, -14),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(60, 32.0, 10), toeR=(38.4, 4.0, -14),
    )
    hc_seq = _rep(hc_0, hc_1)
    add('hip-compression', hc_seq, alternate=[_swap_sides_sideview(p) for p in hc_seq], seconds=2.8, view='side', surface='floor', still=1, sample_count=33)

    # 134. db-bench-press (supine solidly on flat bench topY=37.5 -> thighs clear front edge x=34, full straight-arm top lockout)
    dbp_0 = pose(
        (10.5, 48.0, 0), (-32.7, 48.0, 0),
        (-25.5, 57.0, 25), (-25.5, 47.5, 25), (-25.5, 57.0, -25), (-25.5, 47.5, -25),
        (52, 4.8, 14.5), (52, 41.5, 14.5), (52, 4.8, -14.5), (52, 41.5, -14.5),
        front=(0.0, 1.0, 0), head_dir=(-1.0, 0.0, 0),
        toeL=(66.4, 4.0, 14.5), toeR=(66.4, 4.0, -14.5),
    )
    dbp_1 = pose(
        (10.5, 48.0, 0), (-32.7, 48.0, 0),
        (-30.5, 95.5, 13), (-31.5, 71.5, 17), (-30.5, 95.5, -13), (-31.5, 71.5, -17),
        (52, 4.8, 14.5), (52, 41.5, 14.5), (52, 4.8, -14.5), (52, 41.5, -14.5),
        front=(0.0, 1.0, 0), head_dir=(-1.0, 0.0, 0),
        toeL=(66.4, 4.0, 14.5), toeR=(66.4, 4.0, -14.5),
    )
    add('db-bench-press', _rep(dbp_0, dbp_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # 135. db-incline-press (-35 deg incline pad solid contact <= 4u gap while calves/knees clear horizontal seat pad front edge x=34; full straight-arm lockout)
    dip_0 = pose(
        (1.0, 44.1, 0), (-34.4, 68.9, 0),
        (-22.0, 71.6, 25), (-24.0, 58.6, 25), (-22.0, 71.6, -25), (-24.0, 58.6, -25),
        (48, 4.8, 16.5), (46, 42.0, 16.5), (48, 4.8, -16.5), (46, 42.0, -16.5),
        front=(0.574, 0.819, 0), head_dir=(-0.55, 0.83, 0),
        toeL=(62.4, 4.0, 16.5), toeR=(62.4, 4.0, -16.5),
    )
    dip_1 = pose(
        (1.0, 44.1, 0), (-34.4, 68.9, 0),
        (-29.0, 115.6, 13), (-31.0, 92.1, 17), (-29.0, 115.6, -13), (-31.0, 92.1, -17),
        (48, 4.8, 16.5), (46, 42.0, 16.5), (48, 4.8, -16.5), (46, 42.0, -16.5),
        front=(0.574, 0.819, 0), head_dir=(-0.55, 0.83, 0),
        toeL=(62.4, 4.0, 16.5), toeR=(62.4, 4.0, -16.5),
    )
    add('db-incline-press', _rep(dip_0, dip_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # 136. db-chest-supported-row (sternum solidly on -35 deg incline pad, slid up slope with wide straddle feet clearing both backrest & seat pad, dumbbells clear torso/thighs)
    dcr_0 = pose(
        (-13.8, 56.5, 0), (-49.2, 81.3, 0),
        (-48, 35.0, -25.0), (-48, 58.5, -25.0), (-48, 35.0, 25.0), (-48, 58.5, 25.0),
        (28, 15.0, -32.0), (10, 32.0, -24.0), (28, 15.0, 32.0), (10, 32.0, 24.0),
        front=(-0.574, -0.819, 0), head_dir=(-0.6, 0.8, 0),
        toeL=(20, 4.2, -32.0), toeR=(20, 4.2, 32.0),
    )
    dcr_1 = pose(
        (-13.8, 56.5, 0), (-49.2, 81.3, 0),
        (-28, 62.5, -29.5), (-22, 78.5, -30.0), (-28, 62.5, 29.5), (-22, 78.5, 30.0),
        (28, 15.0, -32.0), (10, 32.0, -24.0), (28, 15.0, 32.0), (10, 32.0, 24.0),
        front=(-0.574, -0.819, 0), head_dir=(-0.6, 0.8, 0),
        toeL=(20, 4.2, -32.0), toeR=(20, 4.2, 32.0),
    )
    add('db-chest-supported-row', _rep(dcr_0, dcr_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # 137. bench-dip (palms planted solidly on bench top y=37.5, straight-arm top lockout, clean 90 deg dip)
    bdp_0 = pose(
        (46, 44.5, 0), (43, 87.5, 0),
        (29, 39.2, 13), (32, 63.0, 14.5), (29, 39.2, -13), (32, 63.0, -14.5),
        (92, 4.0, 10), (70, 26.0, 10), (92, 4.0, -10), (70, 26.0, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(102, 13.5, 10), toeR=(102, 13.5, -10),
    )
    bdp_1 = pose(
        (46, 22.0, 0), (43, 65.0, 0),
        (29, 39.2, 13), (14, 56.0, 15.5), (29, 39.2, -13), (14, 56.0, -15.5),
        (92, 4.0, 10), (70, 21.0, 10), (92, 4.0, -10), (70, 21.0, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(102, 13.5, 10), toeR=(102, 13.5, -10),
    )
    add('bench-dip', _rep(bdp_0, bdp_1), seconds=2.8, view='side', surface='none', still=1, sample_count=33)

    # 138. bench-hip-thrust (upper back anchored cleanly above flat bench edge y=37.5, elbows continuously behind/above wrist level clearing pad with zero flip or penetration, full horizontal hip extension)
    bht_0 = pose(
        (57.5, 31.0, 0), (27.5, 62.0, 0),
        (31.0, 39.8, 13.0), (14.0, 59.0, 23.0), (31.0, 39.8, -13.0), (14.0, 59.0, -23.0),
        (88, 4.8, 12), (84, 38.0, 12), (88, 4.8, -12), (84, 38.0, -12),
        front=(0.71, 0.71, 0), head_dir=(-0.55, 0.83, 0),
        toeL=(102.4, 4.0, 12), toeR=(102.4, 4.0, -12),
    )
    bht_1 = pose(
        (64.0, 52.5, 0), (21.0, 53.5, 0),
        (20.0, 39.8, 13.0), (0.0, 52.0, 23.0), (20.0, 39.8, -13.0), (0.0, 52.0, -23.0),
        (88, 4.8, 12), (88, 50.0, 12), (88, 4.8, -12), (88, 50.0, -12),
        front=(0.0, 1.0, 0), head_dir=(-0.65, 0.76, 0),
        toeL=(102.4, 4.0, 12), toeR=(102.4, 4.0, -12),
    )
    add('bench-hip-thrust', _rep(bht_0, bht_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # 139. bench-dragon-flag (upper back solidly anchored on flat bench y=37.5, hands gripping edge behind head outside pad, rigid straight-body elevated flag at still=1)
    bdf_lo = pose(
        (5, 56.5, 0), (-36, 46.8, 0),
        (-56, 39.5, 15.5), (-46, 44.5, 19.0), (-56, 39.5, -15.5), (-46, 44.5, -19.0),
        (70.5, 72.0, 9), (38.0, 64.5, 9), (70.5, 72.0, -9), (38.0, 64.5, -9),
        front=(-0.22, 0.975, 0), head_dir=(-0.98, 0.18, 0),
        toeL=(81.0, 80.0, 9), toeR=(81.0, 80.0, -9),
    )
    bdf_hi = pose(
        (-10, 81.2, 0), (-36, 46.8, 0),
        (-56, 39.5, 15.5), (-46, 44.5, 19.0), (-56, 39.5, -15.5), (-46, 44.5, -19.0),
        (30.5, 134.8, 9), (10.5, 108.5, 9), (30.5, 134.8, -9), (10.5, 108.5, -9),
        front=(-0.80, 0.60, 0), head_dir=(-0.98, 0.18, 0),
        toeL=(38.5, 145.0, 9), toeR=(38.5, 145.0, -9),
    )
    add('bench-dragon-flag', _rep(bdf_lo, bdf_hi), seconds=3.4, view='side', surface='none', still=1, sample_count=37)

    # 140. bench-reverse-crunch (solidly on -35 deg incline backrest clearing seat pad with zero rootY lift, hands gripping top edges outside Z=±14, true pelvic curl toward ribs)
    brc_0 = pose(
        (-0.8, 48.2, 0), (-36.2, 73.0, 0),
        (-54.5, 76.8, 18.2), (-42.0, 79.5, 24.5), (-54.5, 76.8, -18.2), (-42.0, 79.5, -24.5),
        (50, 26.0, 10), (28, 50.0, 10), (50, 26.0, -10), (28, 50.0, -10),
        front=(0.574, 0.819, 0), head_dir=(-0.55, 0.83, 0),
        toeL=(60, 34.0, 10), toeR=(60, 34.0, -10),
    )
    brc_1 = pose(
        (1.5, 52.5, 0), (-36.2, 73.0, 0),
        (-54.5, 76.8, 18.2), (-42.0, 79.5, 24.5), (-54.5, 76.8, -18.2), (-42.0, 79.5, -24.5),
        (10, 80.5, 10), (-18, 82.5, 10), (10, 80.5, -10), (-18, 82.5, -10),
        front=(0.45, 0.893, 0), pelvis_front=(0.15, 0.988, 0), head_dir=(-0.55, 0.83, 0),
        toeL=(20, 88.5, 10), toeR=(20, 88.5, -10),
    )
    add('bench-reverse-crunch', _rep(brc_0, brc_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # 141. decline-bench-crunch (solidly on +18 deg decline bench without upper-back hover or hip clip)
    dbc_0 = pose(
        (-6, 47.6, 0), (-47.1, 34.2, 0),
        (-42, 52.0, 14), (-30, 42.0, 20), (-42, 52.0, -14), (-30, 42.0, -20),
        (30, 56.4, 12), (18, 76.0, 12), (30, 56.4, -12), (18, 76.0, -12),
        front=(-0.309, 0.951, 0), head_dir=(-0.95, -0.31, 0),
        toeL=(40, 65.4, 12), toeR=(40, 65.4, -12),
    )
    dbc_1 = pose(
        (-6, 48.5, 0), (-26.0, 72.5, 0),
        (-14, 87.0, 14), (-6, 69.0, 20), (-14, 87.0, -14), (-6, 69.0, -20),
        (30, 56.4, 12), (18, 76.0, 12), (30, 56.4, -12), (18, 76.0, -12),
        front=(0.57, 0.82, 0), head_dir=(-0.5, 0.85, 0),
        toeL=(40, 65.4, 12), toeR=(40, 65.4, -12),
    )
    add('decline-bench-crunch', _rep(dbc_0, dbc_1), seconds=3.0, view='side', surface='none', still=1, sample_count=33)

    # =========================================================================
    # GROUP 9: 40x50x60 cm PLYO BOX EXERCISES (9 exercises)
    # =========================================================================

    # 142. box-squat (40 cm = 32 u box at [-24, 16, 0], topY=32; soft glute touch without clipping box top)
    bsq_hi = stand_side(
        px=2, py=71.5,
        handL=(14, 68, 15), poleL=(4, 92, 17), handR=(14, 68, -15), poleR=(4, 92, -17),
        footL=(6, 4.8, 10), poleLegL=(18, 38, 10), footR=(6, 4.8, -10), poleLegR=(18, 38, -10),
        toeL=(20.4, 4.0, 10), toeR=(20.4, 4.0, -10),
    )
    bsq_mid = stand_side(
        px=-12, py=56, lean_x=26,
        handL=(28, 84, 14), poleL=(12, 80, 16), handR=(28, 84, -14), poleR=(12, 80, -16),
        footL=(6, 4.8, 10), poleLegL=(24, 36, 10), footR=(6, 4.8, -10), poleLegR=(24, 36, -10),
        toeL=(20.4, 4.0, 10), toeR=(20.4, 4.0, -10),
    )
    bsq_lo = stand_side(
        px=-18, py=43.2, lean_x=34,
        handL=(32, 74, 14), poleL=(14, 68, 16), handR=(32, 74, -14), poleR=(14, 68, -16),
        footL=(6, 4.8, 10), poleLegL=(24, 35, 11), footR=(6, 4.8, -10), poleLegR=(24, 35, -11),
        toeL=(20.4, 4.0, 10), toeR=(20.4, 4.0, -10),
    )
    add('box-squat', _rep(bsq_hi, bsq_lo, bsq_mid), seconds=3.0, view='side', surface='box', still=2, sample_count=37)

    # 143. box-step-up (50 cm = 40 u box at [28, 20, 0], topY=40; tall standing top py=115.5; alternate)
    bsu_0 = stand_side(
        px=-12, py=71.0, lean_x=8,
        handL=(8, 94, 14), poleL=(-4, 88, 18), handR=(8, 94, -14), poleR=(-4, 88, -18),
        footL=(24, 46.6, 10), poleLegL=(34, 68, 10), footR=(-14, 4.8, -10), poleLegR=(-6, 38, -10),
        toeL=(38, 46.6, 10), toeR=(0.4, 4.0, -10),
    )
    bsu_mid = stand_side(
        px=6, py=95, lean_x=6,
        handL=(20, 114, 14), poleL=(8, 108, 18), handR=(20, 114, -14), poleR=(8, 108, -18),
        footL=(24, 46.6, 10), poleLegL=(34, 72, 10), footR=(-3, 50.0, -10), poleLegR=(16, 74, -10),
        toeL=(38, 46.6, 10), toeR=(7, 47.0, -10),
    )
    bsu_1 = stand_side(
        px=22, py=115.5, lean_x=2,
        handL=(28, 122, 14), poleL=(18, 138, 17), handR=(28, 122, -14), poleR=(18, 138, -17),
        footL=(24, 46.6, 10), poleLegL=(28, 80, 10), footR=(18, 46.6, -10), poleLegR=(22, 80, -10),
        toeL=(38, 46.6, 10), toeR=(32, 46.6, -10),
    )
    bsu_seq = [bsu_0, bsu_mid, bsu_1, bsu_mid, bsu_0]
    add('box-step-up', bsu_seq, alternate=[_swap_sides_sideview(p) for p in bsu_seq],
        seconds=3.2, view='side', surface='box', still=2, sample_count=41)

    # 144. box-bulgarian-split-squat (40 cm = 32 u box at [-48, 16, 0], topY=32; alternate)
    bbss_hi = pose(
        (2, 69, 0), (6, 111, 0),
        (6, 66, 16), (-2, 88, 18), (6, 66, -16), (-2, 88, -18),
        (22, 5.4, 9), (32, 38, 10),
        (-30, 39.2, -9), (-8, 39, -10),
        front=(1, -0.1, 0),
        toeL=(36, 5.2, 9), toeR=(-44, 37.2, -9),
    )
    bbss_mid = pose(
        (1, 56, 0), (7, 98, 0),
        (7, 54, 16), (-3, 76, 18), (7, 54, -16), (-3, 76, -18),
        (22, 5.4, 9), (33, 36, 10),
        (-30, 39.2, -9), (-7, 32, -10),
        front=(1, -0.15, 0),
        toeL=(36, 5.2, 9), toeR=(-44, 37.2, -9),
    )
    bbss_lo = pose(
        (0, 42, 0), (8, 84, 0),
        (8, 42, 16), (-4, 64, 18), (8, 42, -16), (-4, 64, -18),
        (22, 5.4, 9), (34, 34, 10),
        (-30, 39.2, -9), (-6, 26, -10),
        front=(1, -0.2, 0),
        toeL=(36, 5.2, 9), toeR=(-44, 37.2, -9),
    )
    bbss_seq = _rep(bbss_hi, bbss_lo, bbss_mid)
    add('box-bulgarian-split-squat', bbss_seq, alternate=[_swap_sides_sideview(p) for p in bbss_seq],
        seconds=3.8, view='side', surface='box', still=2, sample_count=37)

    # 145. box-incline-push-up (60 cm = 48 u box at [40, 24, 0], topY=48; palms flush on top, straight legs <= 12 deg, forward-tucked toes)
    bip_hi = plank_side(
        hip_x=-23.0, hip_y=63.0, sh_x=8.6, sh_y=92.5,
        handL=(24.5, 49.6, 14), poleL=(8, 68, 18), handR=(24.5, 49.6, -14), poleR=(8, 68, -18),
        footL=(-73.0, 17.5, 9), poleLegL=(-48.0, 36.0, 9), footR=(-73.0, 17.5, -9), poleLegR=(-48.0, 36.0, -9),
        toeL=(-67.0, 4.2, 9), toeR=(-67.0, 4.2, -9),
    )
    bip_mid = plank_side(
        hip_x=-14.0, hip_y=53.5, sh_x=22.6, sh_y=76.4,
        handL=(24.5, 49.6, 14), poleL=(8, 65, 22), handR=(24.5, 49.6, -14), poleR=(8, 65, -22),
        footL=(-71.5, 17.7, 9), poleLegL=(-42.8, 32.0, 9), footR=(-71.5, 17.7, -9), poleLegR=(-42.8, 32.0, -9),
        toeL=(-65.5, 4.2, 9), toeR=(-65.5, 4.2, -9),
    )
    bip_lo = plank_side(
        hip_x=-9.5, hip_y=47.5, sh_x=29.7, sh_y=65.7,
        handL=(24.5, 49.6, 14), poleL=(6, 64, 24), handR=(24.5, 49.6, -14), poleR=(6, 64, -24),
        footL=(-70.4, 18.0, 9), poleLegL=(-40.0, 29.0, 9), footR=(-70.4, 18.0, -9), poleLegR=(-40.0, 29.0, -9),
        toeL=(-64.4, 4.2, 9), toeR=(-64.4, 4.2, -9),
    )
    bip_seq, bip_t, bip_s = _pin_pose_sequence(_rep(bip_hi, bip_lo, bip_mid), still=1, substeps=4)
    add('box-incline-push-up', bip_seq, seconds=3.0, times=bip_t, key_times=bip_t,
        view='side', surface='box', still=bip_s, sample_count=37)

    # 146. box-decline-push-up (40 cm = 32 u box at [-66, 16, 0], topY=32; straight legs <= 12 deg, forward-tucked toes on box top clearing SkinnedMesh, anterior knee poles)
    bdp_hi = plank_side(
        hip_x=12, hip_y=40.5, sh_x=55, sh_y=42.5,
        handL=(56, 4.2, 14), poleL=(48, 25, 16), handR=(56, 4.2, -14), poleR=(48, 25, -16),
        footL=(-54.8, 46.8, 9), poleLegL=(-21.4, 39.0, 9), footR=(-54.8, 46.8, -9), poleLegR=(-21.4, 39.0, -9),
        toeL=(-48.8, 35.8, 9), toeR=(-48.8, 35.8, -9),
    )
    bdp_mid = plank_side(
        hip_x=12, hip_y=33.5, sh_x=55, sh_y=30.5,
        handL=(56, 4.2, 14), poleL=(36, 22, 20), handR=(56, 4.2, -14), poleR=(36, 22, -20),
        footL=(-54.5, 46.8, 9), poleLegL=(-21.2, 35.5, 9), footR=(-54.5, 46.8, -9), poleLegR=(-21.2, 35.5, -9),
        toeL=(-48.5, 35.8, 9), toeR=(-48.5, 35.8, -9),
    )
    bdp_lo = plank_side(
        hip_x=12.5, hip_y=26.5, sh_x=55, sh_y=19.5,
        handL=(56, 4.2, 14), poleL=(30, 21, 22), handR=(56, 4.2, -14), poleR=(30, 21, -22),
        footL=(-52.8, 46.8, 9), poleLegL=(-20.2, 32.0, 9), footR=(-52.8, 46.8, -9), poleLegR=(-20.2, 32.0, -9),
        toeL=(-48.2, 34.5, 9), toeR=(-48.2, 34.5, -9),
    )
    bdp_seq, bdp_t, bdp_s = _pin_pose_sequence(_rep(bdp_hi, bdp_lo, bdp_mid), still=1, substeps=4)
    add('box-decline-push-up', bdp_seq, seconds=3.0, times=bdp_t, key_times=bdp_t,
        view='side', surface='box', still=bdp_s, sample_count=37)

    # 147. box-dip (50 cm = 40 u box at [0, 20, 0], topY=40; palms flush on top edge x=12.5, pelvis cleanly clear of x=16 edge >= 28u, straight-arm top lockout)
    bxd_0 = pose(
        (35.5, 49.5, 0), (32.5, 92.5, 0),
        (12.5, 41.5, 13), (15, 66, 13.5), (12.5, 41.5, -13), (15, 66, -13.5),
        (81, 4.0, 10), (58, 30, 10), (81, 4.0, -10), (58, 30, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(91, 13.5, 10), toeR=(91, 13.5, -10),
    )
    bxd_1 = pose(
        (35.5, 23.0, 0), (32.5, 66.0, 0),
        (12.5, 41.5, 13), (4, 62, 14.0), (12.5, 41.5, -13), (4, 62, -14.0),
        (81, 4.0, 10), (58, 23, 10), (81, 4.0, -10), (58, 23, -10),
        front=(1.0, 0.0, 0), head_dir=(0.0, 1.0, 0),
        toeL=(91, 13.5, 10), toeR=(91, 13.5, -10),
    )
    add('box-dip', _rep(bxd_0, bxd_1), seconds=2.8, view='side', surface='box', still=1, sample_count=33)

    # 148. box-jump (60 cm = 48 u box at [28, 24, 0], topY=48; grounded step-down: Right foot plants on floor BEFORE Left foot leaves box!)
    bj_0 = stand_side(
        px=-14, py=71.5,
        footL=(-14, 4.8, 9), poleLegL=(-4, 38, 9), footR=(-14, 4.8, -9), poleLegR=(-4, 38, -9),
        toeL=(0.4, 4.0, 9), toeR=(0.4, 4.0, -9),
    )
    bj_crouch = stand_side(
        px=-26, py=46, lean_x=18,
        handL=(-32, 62, 15), poleL=(-20, 74, 17), handR=(-32, 62, -15), poleR=(-20, 74, -17),
        footL=(-14, 4.8, 9), poleLegL=(6, 34, 9), footR=(-14, 4.8, -9), poleLegR=(6, 34, -9),
        toeL=(0.4, 4.0, 9), toeR=(0.4, 4.0, -9),
    )
    bj_takeoff = stand_side(
        px=-10, py=74, lean_x=14,
        handL=(26, 98, 15), poleL=(6, 92, 18), handR=(26, 98, -15), poleR=(6, 92, -18),
        footL=(-14, 10.0, 9), poleLegL=(4, 42, 9), footR=(-14, 10.0, -9), poleLegR=(4, 42, -9),
        toeL=(-2, 5.5, 9), toeR=(-2, 5.5, -9),
    )
    bj_air = stand_side(
        px=2, py=112, lean_x=8,
        handL=(38, 166, 15), poleL=(22, 148, 18), handR=(38, 166, -15), poleR=(22, 148, -18),
        footL=(-10, 60, 9), poleLegL=(22, 90, 9), footR=(-10, 60, -9), poleLegR=(22, 90, -9),
        toeL=(2, 54, 9), toeR=(2, 54, -9),
    )
    bj_land = stand_side(
        px=18, py=96, lean_x=14,
        handL=(42, 118, 14), poleL=(24, 108, 16), handR=(42, 118, -14), poleR=(24, 108, -16),
        footL=(24, 54.6, 9), poleLegL=(40, 78, 9), footR=(24, 54.6, -9), poleLegR=(40, 78, -9),
        toeL=(38, 52.8, 9), toeR=(38, 52.8, -9),
    )
    bj_top = stand_side(
        px=24, py=121.5,
        handL=(27, 118, 15), poleL=(18, 142, 17), handR=(27, 118, -15), poleR=(18, 142, -17),
        footL=(24, 54.6, 9), poleLegL=(30, 88, 9), footR=(24, 54.6, -9), poleLegR=(30, 88, -9),
        toeL=(38, 52.8, 9), toeR=(38, 52.8, -9),
    )
    bj_stepR1 = stand_side(
        px=10, py=108, lean_x=6,
        handL=(14, 108, 15), poleL=(4, 130, 17), handR=(14, 108, -15), poleR=(4, 130, -17),
        footL=(20, 54.6, 9), poleLegL=(30, 82, 9), footR=(-6, 54.5, -9), poleLegR=(10, 78, -9),
        toeL=(34, 52.8, 9), toeR=(6, 52.5, -9),
    )
    bj_stepR2 = stand_side(
        px=-6, py=72.0, lean_x=6,
        handL=(2, 82, 15), poleL=(-8, 104, 17), handR=(2, 82, -15), poleR=(-8, 104, -17),
        footL=(16, 54.6, 9), poleLegL=(14, 72, 9), footR=(-16, 4.8, -9), poleLegR=(-6, 38, -9),
        toeL=(30, 52.8, 9), toeR=(-1.6, 4.0, -9),
    )
    bj_stepL_clear = stand_side(
        px=-16, py=71.5, lean_x=4,
        handL=(-10, 78, 15), poleL=(-20, 100, 17), handR=(-10, 78, -15), poleR=(-20, 100, -17),
        footL=(-4, 54.0, 9), poleLegL=(0, 80, 9), footR=(-16, 4.8, -9), poleLegR=(-6, 38, -9),
        toeL=(8, 52.0, 9), toeR=(-1.6, 4.0, -9),
    )
    bj_stepL_drop = stand_side(
        px=-22, py=71.5, lean_x=3,
        handL=(-16, 75, 15), poleL=(-26, 97, 17), handR=(-16, 75, -15), poleR=(-26, 97, -17),
        footL=(-22, 26.0, 9), poleLegL=(-4, 48, 9), footR=(-18, 4.8, -9), poleLegR=(-8, 38, -9),
        toeL=(-10, 22.0, 9), toeR=(-3.6, 4.0, -9),
    )
    bj_stepL2 = stand_side(
        px=-16, py=71.5, lean_x=2,
        handL=(-12, 72, 15), poleL=(-20, 94, 17), handR=(-12, 72, -15), poleR=(-20, 94, -17),
        footL=(-16, 10.0, 9), poleLegL=(-6, 42, 9), footR=(-16, 4.8, -9), poleLegR=(-6, 38, -9),
        toeL=(-1.6, 7.5, 9), toeR=(-1.6, 4.0, -9),
    )
    bj_seq, bj_t, bj_s = _pin_pose_sequence(
        [bj_0, bj_crouch, bj_takeoff, bj_air, bj_land, bj_top, bj_stepR1, bj_stepR2, bj_stepL_clear, bj_stepL_drop, bj_stepL2, bj_0],
        times=[0.0, 0.14, 0.23, 0.34, 0.45, 0.55, 0.65, 0.74, 0.82, 0.89, 0.95, 1.0],
        still=5, substeps=6,
    )
    add('box-jump', bj_seq, seconds=3.4, times=bj_t, key_times=bj_t,
        view='side', surface='box', still=bj_s, sample_count=97)

    # 149. box-depth-drop (50 cm = 40 u box at [-28, 20, 0], topY=40; clean edge clearance on step-off & re-step, quiet absorb -> 2s motionless FREEZE, NO rebound jump!)
    bdd_top = stand_side(
        px=-26, py=114.5,
        handL=(-23, 110, 15), poleL=(-32, 134, 17), handR=(-23, 110, -15), poleR=(-32, 134, -17),
        footL=(-26, 46.6, 9), poleLegL=(-20, 80, 9), footR=(-26, 46.6, -9), poleLegR=(-20, 80, -9),
        toeL=(-12, 44.8, 9), toeR=(-12, 44.8, -9),
    )
    bdd_step = stand_side(
        px=-10, py=104, lean_x=6,
        handL=(-4, 104, 15), poleL=(-14, 126, 17), handR=(-4, 104, -15), poleR=(-14, 126, -17),
        footL=(6, 45.0, 9), poleLegL=(14, 74, 9), footR=(-22, 46.6, -9), poleLegR=(-14, 76, -9),
        toeL=(18, 43.0, 9), toeR=(-8, 44.8, -9),
    )
    bdd_clear0 = stand_side(
        px=-2, py=96, lean_x=8,
        handL=(6, 98, 15), poleL=(-4, 118, 17), handR=(6, 98, -15), poleR=(-4, 118, -17),
        footL=(10, 38.0, 9), poleLegL=(20, 66, 9), footR=(-4, 46.5, -9), poleLegR=(10, 74, -9),
        toeL=(22, 35.0, 9), toeR=(8, 44.5, -9),
    )
    bdd_clear = stand_side(
        px=4, py=84, lean_x=10,
        handL=(14, 88, 15), poleL=(2, 106, 17), handR=(14, 88, -15), poleR=(2, 106, -17),
        footL=(12, 26.0, 9), poleLegL=(22, 56, 9), footR=(6, 30.0, -9), poleLegR=(18, 58, -9),
        toeL=(24, 22.0, 9), toeR=(18, 26.0, -9),
    )
    bdd_absorb = stand_side(
        px=10, py=56, lean_x=16,
        handL=(34, 78, 14), poleL=(16, 74, 16), handR=(34, 78, -14), poleR=(16, 74, -16),
        footL=(16, 4.8, 9), poleLegL=(24, 37, 9), footR=(16, 4.8, -9), poleLegR=(24, 37, -9),
        toeL=(30.4, 4.0, 9), toeR=(30.4, 4.0, -9),
    )
    bdd_restep_lift = stand_side(
        px=-2, py=78, lean_x=6,
        handL=(6, 90, 15), poleL=(-4, 108, 17), handR=(6, 90, -15), poleR=(-4, 108, -17),
        footL=(-2, 55.0, 9), poleLegL=(14, 76, 9), footR=(12, 4.8, -9), poleLegR=(18, 40, -9),
        toeL=(10, 50.0, 9), toeR=(26.4, 4.0, -9),
    )
    bdd_restep0 = stand_side(
        px=-16, py=100, lean_x=6,
        handL=(-8, 104, 15), poleL=(-18, 124, 17), handR=(-8, 104, -15), poleR=(-18, 124, -17),
        footL=(-24, 46.6, 9), poleLegL=(-12, 74, 9), footR=(2, 12.0, -9), poleLegR=(12, 48, -9),
        toeL=(-10, 44.8, 9), toeR=(14, 6.0, -9),
    )
    bdd_restep1 = stand_side(
        px=-16, py=108, lean_x=6,
        handL=(-10, 108, 15), poleL=(-20, 130, 17), handR=(-10, 108, -15), poleR=(-20, 130, -17),
        footL=(-26, 46.6, 9), poleLegL=(-16, 78, 9), footR=(-4, 50.0, -9), poleLegR=(8, 76, -9),
        toeL=(-12, 44.8, 9), toeR=(8, 47.0, -9),
    )
    bdd_seq, bdd_t, bdd_s = _pin_pose_sequence(
        [bdd_top, bdd_step, bdd_clear0, bdd_clear, bdd_absorb, bdd_absorb, bdd_absorb, bdd_restep_lift, bdd_restep0, bdd_restep1, bdd_top],
        times=[0.0, 0.08, 0.14, 0.21, 0.28, 0.50, 0.72, 0.79, 0.86, 0.93, 1.0],
        still=5, substeps=4,
    )
    add('box-depth-drop', bdd_seq, seconds=4.2, times=bdd_t, key_times=bdd_t,
        view='side', surface='box', still=bdd_s, sample_count=81)

    # 150. box-lateral-step-over (40 cm = 32 u box at [0, 16, 0], topY=32; view='front')
    lso_L = stand_front(
        px=-35, py=71.5,
        handL=(-52, 68, 4), poleL=(-59, 92, -6), handR=(-18, 68, 4), poleR=(-11, 92, -6),
        footL=(-45, 4.8, 0), poleLegL=(-45, 38, 22), footR=(-25, 4.8, 0), poleLegR=(-25, 38, 22),
        toeL=(-45, 4.0, 14.4), toeR=(-25, 4.0, 14.4),
    )
    lso_liftR = stand_front(
        px=-26, py=72.5,
        handL=(-43, 70, 4), poleL=(-50, 94, -6), handR=(-9, 78, 8), poleR=(-4, 98, -4),
        footL=(-38, 9.0, 0), poleLegL=(-38, 42, 22), footR=(-25, 42, 4), poleLegR=(-24, 66, 16),
        toeL=(-38, 4.8, 14.4), toeR=(-25, 35, 15),
    )
    lso_onR = stand_front(
        px=-14, py=80.0,
        handL=(-31, 78, 4), poleL=(-38, 102, -6), handR=(3, 86, 8), poleR=(8, 106, -4),
        footL=(-30, 18.0, 0), poleLegL=(-28, 50, 18), footR=(0, 38.6, 0), poleLegR=(-2, 64, 18),
        toeL=(-30, 8.0, 14.4), toeR=(0, 37.8, 14.4),
    )
    lso_liftL = stand_front(
        px=-4, py=92,
        handL=(-21, 92, 6), poleL=(-28, 114, -4), handR=(13, 92, 6), poleR=(20, 114, -4),
        footL=(-26, 42, 4), poleLegL=(-20, 66, 24), footR=(0, 38.6, 0), poleLegR=(-2, 60, 26),
        toeL=(-26, 38, 16), toeR=(0, 37.8, 14.4),
    )
    lso_top = stand_front(
        px=0, py=103.5,
        handL=(-17, 100, 4), poleL=(-24, 124, -6), handR=(17, 100, 4), poleR=(24, 124, -6),
        footL=(-10, 38.6, 0), poleLegL=(-10, 70, 18), footR=(10, 38.6, 0), poleLegR=(10, 70, 18),
        toeL=(-10, 37.8, 14.4), toeR=(10, 37.8, 14.4),
    )
    lso_stepDownR = _mirror_x_spec(lso_liftL)
    lso_onL = _mirror_x_spec(lso_onR)
    lso_dropL = _mirror_x_spec(lso_liftR)
    lso_R = _mirror_x_spec(lso_L)
    add('box-lateral-step-over',
        [lso_L, lso_liftR, lso_onR, lso_liftL, lso_top, lso_stepDownR, lso_onL, lso_dropL, lso_R,
         lso_dropL, lso_onL, lso_stepDownR, lso_top, lso_liftL, lso_onR, lso_liftR, lso_L],
        seconds=4.4, view='front', surface='box', still=2, sample_count=65)

    return R


def build_mocap_recipes():
    """
    Clean, textbook-accurate biomechanical IK recipes for the 9 full-body exercises
    in mocap-exercises.mjs (preserving wrist-extensor-curl hand closeup separately).
    """
    M = {}

    def add_m(
        ex_id, label, frames, *,
        seconds=4.0, times=None, key_times=None, once=False,
        view='side', surface='none', still=0, alternate=None,
        sample_count=49, gripDetail=None, fingers=False,
    ):
        M[ex_id] = {
            'id': ex_id,
            'label': label,
            'frames': frames,
            'alternate': alternate,
            'seconds': seconds,
            'times': times,
            'key_times': key_times,
            'once': once,
            'view': view,
            'surface': surface,
            'still': still,
            'sample_count': sample_count,
            'gripDetail': gripDetail,
            'fingers': fingers,
        }

    # 1. alternate-leg-bound (textbook contralateral ~90° sprint-bounding arm swing, seamless L<->R loop)
    alb_0 = stand_side(
        px=0, py=70.0, lean_x=5,
        handL=(4, 78, 15), poleL=(-18, 92, 18),
        handR=(26, 102, -14), poleR=(4, 86, -18),
        footL=(2, 24.0, 9), poleLegL=(26, 46, 9),
        footR=(0, 4.8, -9), poleLegR=(16, 38, -9),
        toeL=(14, 16.0, 9), toeR=(14.4, 4.0, -9),
    )
    alb_load = stand_side(
        px=-2, py=57.0, lean_x=14,
        handL=(20, 82, 14), poleL=(0, 74, 18),
        handR=(8, 70, -15), poleR=(-14, 80, -18),
        footL=(-14, 20.0, 9), poleLegL=(10, 35, 9),
        footR=(0, 4.8, -9), poleLegR=(24, 34, -9),
        toeL=(-2, 12.0, 9), toeR=(14.4, 4.0, -9),
    )
    alb_takeoff = stand_side(
        px=2, py=75.0, lean_x=11,
        handL=(4, 84, 15), poleL=(-20, 98, 18),
        handR=(36, 118, -14), poleR=(16, 94, -17),
        footL=(18, 36.0, 9), poleLegL=(42, 64, 9),
        footR=(-12, 13.5, -9), poleLegR=(0, 46, -9),
        toeL=(30, 28.0, 9), toeR=(0.5, 6.5, -9),
    )
    alb_flight = stand_side(
        px=0, py=87.0, lean_x=11,
        handL=(2, 95, 15), poleL=(-22, 111, 18),
        handR=(40, 130, -14), poleR=(18, 104, -17),
        footL=(28, 36.0, 9), poleLegL=(42, 68, 9),
        footR=(-34, 34.0, -9), poleLegR=(-12, 58, -9),
        toeL=(40, 28.0, 9), toeR=(-24, 21.0, -9),
    )
    alb_land = stand_side(
        px=-1, py=59.0, lean_x=11,
        handL=(28, 94, 14), poleL=(6, 76, 18),
        handR=(6, 68, -15), poleR=(-16, 82, -18),
        footL=(0, 4.8, 9), poleLegL=(22, 34, 9),
        footR=(-10, 22.0, -9), poleLegR=(16, 36, -9),
        toeL=(14.4, 4.0, 9), toeR=(2, 14.0, -9),
    )
    alb_end = _swap_sides_sideview(alb_0)
    alb_seq, alb_t, alb_s = _pin_pose_sequence(
        [alb_0, alb_load, alb_takeoff, alb_flight, alb_land, alb_end],
        times=[0.0, 0.20, 0.36, 0.54, 0.74, 1.0],
        still=3, substeps=4,
    )
    add_m(
        'alternate-leg-bound', 'Alternate-leg bound', alb_seq,
        alternate=[_swap_sides_sideview(p) for p in alb_seq],
        seconds=3.0, times=alb_t, key_times=alb_t,
        view='side', surface='none', still=alb_s, sample_count=65,
    )

    # 2. band-external-rotation (elbow pinned cleanly to ribs, full alternate track for bothSides)
    def ber_pose(rot_deg):
        rad = math.radians(rot_deg)
        # Elbow pinned cleanly beside ribs at (-16.0, 90.0, 1.0); forearm length 22.4u horizontal
        hx = -16.0 - 22.4 * math.sin(rad)
        hz = 1.0 + 22.4 * math.cos(rad)
        return stand_front(
            px=0, py=71.5, pz=0,
            handL=(hx, 90.0, hz), poleL=(-17.0, 89.5, -2.0),
            handR=(19.0, 68.0, 3.0), poleR=(22.0, 91.0, -4.0),
            footL=(-12.0, 4.8, 0.0), poleLegL=(-12.0, 38.0, 18.0),
            footR=(12.0, 4.8, 0.0), poleLegR=(12.0, 38.0, 18.0),
            toeL=(-12.0, 4.0, 14.4), toeR=(12.0, 4.0, 14.4),
        )

    ber_seq, ber_t, ber_s = _pin_pose_sequence(
        [ber_pose(-25.0), ber_pose(0.0), ber_pose(26.0), ber_pose(50.0), ber_pose(50.0), ber_pose(26.0), ber_pose(0.0), ber_pose(-25.0)],
        times=[0.0, 0.14, 0.28, 0.42, 0.58, 0.72, 0.86, 1.0],
        still=3, substeps=3,
    )
    add_m(
        'band-external-rotation', 'Band external rotation (elbow at side)', ber_seq,
        alternate=[_mirror_x_spec(p) for p in ber_seq],
        seconds=4.6, times=ber_t, key_times=ber_t,
        view='front', surface='none', still=ber_s, sample_count=61,
    )

    # 3. banded-glute-bridge (supine, arms relaxed palms-down flush on floor at sides with outward-up elbow poles so ForeArm rests flat without dipping, grounded upper back & pelvis at bottom, flat feet)
    def bgb_pose(pel_x, pel_y, ch_y):
        return pose(
            (pel_x, pel_y, 0.0), (-43.2, ch_y, 0.0),
            (3.0, 3.2, 22.0), (-20.0, 9.0, 36.0),
            (3.0, 3.2, -22.0), (-20.0, 9.0, -36.0),
            (36.0, 4.8, 12.0), (26.0, 42.0, 14.5),
            (36.0, 4.8, -12.0), (26.0, 42.0, -14.5),
            front=(0.0, 1.0, 0.0),
            head_dir=(-0.985, 0.17, 0.0),
            toeL=(50.4, 4.0, 12.0), toeR=(50.4, 4.0, -12.0),
        )

    bgb_bot = bgb_pose(0.0, 7.6, 7.6)
    bgb_mid = bgb_pose(-1.6, 19.0, 8.2)
    bgb_top = bgb_pose(-4.5, 28.0, 8.8)
    bgb_seq, bgb_t, bgb_s = _pin_pose_sequence(
        [bgb_bot, bgb_mid, bgb_top, bgb_top, bgb_mid, bgb_bot],
        times=[0.0, 0.20, 0.38, 0.62, 0.80, 1.0],
        still=2, substeps=4,
    )
    add_m(
        'banded-glute-bridge', 'Banded glute bridge', bgb_seq,
        seconds=4.6, times=bgb_t, key_times=bgb_t,
        view='side', surface='floor', still=bgb_s, sample_count=57,
    )

    # 4. banded-monster-walk (athletic ~45 deg quarter-squat py=65.5, hands on hips, taut mini-band lateral steps)
    def bmw_pose(px, fxL, fyL, fxR, fyR, py=65.5):
        pz = -6.0
        tyL = max(4.0, fyL - 0.8)
        tyR = max(4.0, fyR - 0.8)
        return pose(
            (px, py, pz), (px, py + 41.5, pz + 11.8),
            (px - 17.5, py + 11.0, pz + 7.0), (px - 29.0, py + 23.0, pz - 4.0),
            (px + 17.5, py + 11.0, pz + 7.0), (px + 29.0, py + 23.0, pz - 4.0),
            (fxL, fyL, 0.0), (fxL - 1.5, 36.5 + (fyL - 4.8) * 0.4, 20.0),
            (fxR, fyR, 0.0), (fxR + 1.5, 36.5 + (fyR - 4.8) * 0.4, 20.0),
            front=(0.0, -0.27, 0.96),
            head_dir=(0.0, 0.96, 0.27),
            toeL=(fxL, tyL, 14.4), toeR=(fxR, tyR, 14.4),
        )

    bmw_c0   = bmw_pose(0.0,   -12.0, 4.8,  12.0, 4.8, 65.5)
    bmw_l_up = bmw_pose(-5.0,  -19.0, 10.5, 12.0, 4.8, 66.2)
    bmw_l_dn = bmw_pose(-10.0, -24.0, 4.8,  12.0, 4.8, 64.8)
    bmw_r_in = bmw_pose(-12.0, -24.0, 4.8,   6.0, 10.2, 65.8)
    bmw_left = bmw_pose(-12.0, -24.0, 4.8,   0.0, 4.8, 65.5)
    bmw_r_up = bmw_pose(-7.0,  -24.0, 4.8,   7.0, 10.5, 66.2)
    bmw_r_dn = bmw_pose(-2.0,  -24.0, 4.8,  12.0, 4.8, 64.8)
    bmw_l_in = bmw_pose(0.0,   -18.0, 10.2, 12.0, 4.8, 65.8)
    bmw_seq, bmw_t, bmw_s = _pin_pose_sequence(
        [bmw_c0, bmw_l_up, bmw_l_dn, bmw_r_in, bmw_left, bmw_r_up, bmw_r_dn, bmw_l_in, bmw_c0],
        times=[0.0, 0.125, 0.25, 0.375, 0.50, 0.625, 0.75, 0.875, 1.0],
        still=2, substeps=4,
    )
    add_m(
        'banded-monster-walk', 'Banded monster walk (lateral steps)', bmw_seq,
        seconds=5.2, times=bmw_t, key_times=bmw_t,
        view='front', surface='none', still=bmw_s, sample_count=65,
    )

    # 5. tibialis-raise (back & hips leaning solidly against wall front face X=-59, heels grounded, crisp bilateral toe lift)
    def tib_pose(toe_y, ank_y=4.8, ank_x=-19.0):
        dx = math.sqrt(max(1.0, 14.4 * 14.4 - (toe_y - ank_y) ** 2))
        return pose(
            (-48.0, 66.5, 0.0), (-48.8, 109.7, 0.0),
            (-44.0, 68.5, 17.0), (-46.5, 90.0, 21.0),
            (-44.0, 68.5, -17.0), (-46.5, 90.0, -21.0),
            (ank_x, ank_y, 11.0), (-32.0, 36.5, 11.0),
            (ank_x, ank_y, -11.0), (-32.0, 36.5, -11.0),
            front=(1.0, 0.0, 0.0),
            head_dir=(0.02, 1.0, 0.0),
            toeL=(ank_x + dx, toe_y, 11.0), toeR=(ank_x + dx, toe_y, -11.0),
        )

    tib_lo = tib_pose(4.0, 4.8, -19.0)
    tib_hi = tib_pose(11.6, 5.4, -20.2)
    tib_seq, tib_t, tib_s = _pin_pose_sequence(
        [tib_lo, tib_hi, tib_hi, tib_lo],
        times=[0.0, 0.34, 0.66, 1.0],
        still=1, substeps=4,
    )
    add_m(
        'tibialis-raise', 'Tibialis raise (wall)', tib_seq,
        seconds=4.4, times=tib_t, key_times=tib_t,
        view='side', surface='wall', still=tib_s, sample_count=49,
    )

    # 6. bent-knee-soleus-hold (wall sit solidly against wall front face X=-59, bilateral heel raise onto planted balls/toes)
    def bks_pose(heel_lift):
        py = 42.0 + heel_lift * 0.92
        ank_y = 4.8 + heel_lift
        toe_x = -1.8
        ank_x = toe_x - math.sqrt(max(1.0, 14.4 * 14.4 - (ank_y - 4.0) ** 2))
        return pose(
            (-48.0, py, 0.0), (-48.8, py + 43.2, 0.0),
            (-29.0, py + 10.0, 16.0), (-44.0, py + 23.0, 22.0),
            (-29.0, py + 10.0, -16.0), (-44.0, py + 23.0, -22.0),
            (ank_x, ank_y, 11.5), (-13.2, py - 2.0, 11.5),
            (ank_x, ank_y, -11.5), (-13.2, py - 2.0, -11.5),
            front=(1.0, 0.0, 0.0),
            head_dir=(0.02, 1.0, 0.0),
            toeL=(toe_x, 4.0, 11.5), toeR=(toe_x, 4.0, -11.5),
        )

    bks_lo = bks_pose(0.0)
    bks_hi = bks_pose(6.2)
    bks_seq, bks_t, bks_s = _pin_pose_sequence(
        [bks_lo, bks_hi, bks_hi, bks_lo],
        times=[0.0, 0.24, 0.76, 1.0],
        still=1, substeps=4,
    )
    add_m(
        'bent-knee-soleus-hold', 'Bent-knee soleus hold (wall sit)', bks_seq,
        seconds=5.4, times=bks_t, key_times=bks_t,
        view='side', surface='wall', still=bks_s, sample_count=57,
    )

    # 7. single-leg-calf-hold (tall straight-knee standing balance on Left leg rising onto forefoot, alternate via Z-swap)
    def slch_pose(heel_lift):
        py = 73.0 + heel_lift * 0.92
        ank_y = 4.8 + heel_lift
        toe_x = 12.4
        ank_x = toe_x - math.sqrt(max(1.0, 14.4 * 14.4 - (ank_y - 4.0) ** 2))
        return stand_side(
            px=0.0, py=py, pz=0.0, lean_x=1.5,
            handL=(2.0, py + 6.0, 16.5), poleL=(-10.0, py + 22.0, 23.0),
            handR=(2.0, py + 6.0, -16.5), poleR=(-10.0, py + 22.0, -23.0),
            footL=(ank_x, ank_y, 7.0), poleLegL=(5.0, py - 33.5, 7.0),
            footR=(-26.0, 28.0 + heel_lift * 0.9, -9.0), poleLegR=(6.0, py - 32.0, -9.0),
            toeL=(toe_x, 4.0, 7.0), toeR=(-22.0, 14.5 + heel_lift * 0.9, -9.0),
        )

    slch_lo = slch_pose(0.0)
    slch_hi = slch_pose(6.2)
    slch_seq, slch_t, slch_s = _pin_pose_sequence(
        [slch_lo, slch_hi, slch_hi, slch_lo],
        times=[0.0, 0.24, 0.76, 1.0],
        still=1, substeps=4,
    )
    add_m(
        'single-leg-calf-hold', 'Single-leg calf hold (mid-range)', slch_seq,
        alternate=[_swap_sides_sideview(p) for p in slch_seq],
        seconds=5.2, times=slch_t, key_times=slch_t,
        view='side', surface='none', still=slch_s, sample_count=57,
    )

    # 8. pallof-press (athletic tall stance facing +X, full straight-arm press straight out at sternum height)
    pal_in = stand_side(
        px=-10.0, py=70.5, lean_x=4.0,
        handL=(10.0, 104.0, 6.5), poleL=(-8.0, 94.0, 23.0),
        handR=(10.0, 101.0, -6.5), poleR=(-8.0, 94.0, -23.0),
        footL=(-4.0, 4.8, 14.0), poleLegL=(10.0, 38.0, 14.0),
        footR=(-4.0, 4.8, -14.0), poleLegR=(10.0, 38.0, -14.0),
        toeL=(10.4, 4.0, 14.0), toeR=(10.4, 4.0, -14.0),
    )
    pal_out = stand_side(
        px=-10.0, py=70.5, lean_x=4.0,
        handL=(44.0, 104.5, 5.5), poleL=(20.0, 102.0, 13.0),
        handR=(44.0, 101.5, -5.5), poleR=(20.0, 100.0, -13.0),
        footL=(-4.0, 4.8, 14.0), poleLegL=(10.0, 38.0, 14.0),
        footR=(-4.0, 4.8, -14.0), poleLegR=(10.0, 38.0, -14.0),
        toeL=(10.4, 4.0, 14.0), toeR=(10.4, 4.0, -14.0),
    )
    pal_seq, pal_t, pal_s = _pin_pose_sequence(
        [pal_in, pal_out, pal_out, pal_in],
        times=[0.0, 0.28, 0.72, 1.0],
        still=1, substeps=4,
    )
    add_m(
        'pallof-press', 'Pallof press (standing)', pal_seq,
        seconds=5.4, times=pal_t, key_times=pal_t,
        view='side', surface='none', still=pal_s, sample_count=57,
    )

    # 9. prone-y-raise (strictly anterior knee poles below hip-ankle line so kneecaps face floor, bold symmetric ~43 deg overhead Y arms clearly open from 3/4 view, neutral feet)
    def pyr_pose(hand_y, elb_y, ch_y):
        return pose(
            (0.0, 8.2, -8.0), (0.0, ch_y, 35.0),
            (-48.0, hand_y, 71.5), (-31.5, elb_y, 53.3),
            (48.0, hand_y, 71.5), (31.5, elb_y, 53.3),
            (-10.0, 6.8, -75.0), (-10.0, 4.5, -41.5),
            (10.0, 6.8, -75.0), (10.0, 4.5, -41.5),
            front=(0.0, -0.995, 0.08),
            head_dir=(0.0, 0.14, 0.99),
            toeL=(-10.0, 4.6, -88.0), toeR=(10.0, 4.6, -88.0),
        )

    pyr_lo = pyr_pose(7.8, 8.5, 9.2)
    pyr_hi = pyr_pose(26.0, 18.2, 11.2)
    pyr_seq, pyr_t, pyr_s = _pin_pose_sequence(
        [pyr_lo, pyr_hi, pyr_hi, pyr_lo],
        times=[0.0, 0.35, 0.65, 1.0],
        still=1, substeps=4,
    )
    add_m(
        'prone-y-raise', 'Prone Y raise', pyr_seq,
        seconds=4.8, times=pyr_t, key_times=pyr_t,
        view='back', surface='floor', still=pyr_s, sample_count=57,
    )

    return M
