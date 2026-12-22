#!/usr/bin/env python3
"""
Google Colab Exploration Spike for Google's GNM Body (google/GNM, v4).

Runs entirely on Google Colab (zero local RAM/CPU load) to:
  1. Install google/GNM and download/inspect gnm_body.npz (file size, array keys/shapes,
     64 control joints + 24 swing-twist helpers, UDIM vertex groups, identity/expression dims,
     and skinning weight sparsity).
  2. Inspect coordinate frame, height, and joint-by-joint alignment against Fieldwork's
     current 67-bone Mixamo rig (assets/human_rig.glb).
  3. Pose GNM natively from A-pose -> T-pose and evaluate top body_*, skel_*, and facial
     expression modes.
  4. Render crisp shaded contact sheets (overview/UDIM/hand/face, top body identity PCA modes,
     top skeletal PCA modes, and Mixamo-vs-GNM skeleton overlay) using fast NumPy/PIL
     Lambertian Z-buffer rendering (works on both CPU and GPU runtimes, no Blender required)
     plus optional Blender Cycles studio turnaround if /content/blender/blender is present.
  5. Save gnm_body_report.json, contact sheets, and gnm_spike.tar.gz to Drive sync output dir.

Usage on Colab:
  python3 /content/fieldwork/tools/colab/gnm_explore.py \
      --out-dir /content/drive/MyDrive/Fieldwork-Colab-Sync/out/gnm_spike \
      --repo-dir /content/fieldwork
"""

import argparse
import glob
import importlib
import inspect
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tarfile
import time
import urllib.request

import numpy as np


# ---------------------------------------------------------------------------
# 1. Dependency bootstrap (Colab-safe)
# ---------------------------------------------------------------------------

def ensure_deps(gnm_dir="/content/GNM"):
    """Install google/GNM + lightweight mesh/imaging deps on Colab."""
    pkgs = ["pillow", "trimesh", "scipy"]
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "-q", *pkgs],
        check=False,
    )
    if not os.path.isdir(gnm_dir):
        print(f"[Setup] Cloning https://github.com/google/GNM.git -> {gnm_dir}")
        subprocess.run(
            ["git", "clone", "--depth", "1", "https://github.com/google/GNM.git", gnm_dir],
            check=True,
        )
    # Show top-level repo structure for debugging/report
    top = sorted(os.listdir(gnm_dir))
    print("[Setup] google/GNM top-level:", top)

    # Install editable WITH dependencies so jaxtyping/etc. are installed cleanly
    if os.path.exists(os.path.join(gnm_dir, "pyproject.toml")) or os.path.exists(os.path.join(gnm_dir, "setup.py")):
        res = subprocess.run(
            [sys.executable, "-m", "pip", "install", "-q", "-e", gnm_dir],
            capture_output=True, text=True,
        )
        if res.returncode != 0:
            print("[Setup] pip install -e warning:", res.stderr[-800:])
            subprocess.run([sys.executable, "-m", "pip", "install", "-q", "jaxtyping", "huggingface_hub", "requests", "tqdm"], check=False)
            subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-deps", "-e", gnm_dir], check=False)

    # Ensure repo root and any src/ subdir are on sys.path
    for cand in [gnm_dir, os.path.join(gnm_dir, "src"), os.path.join(gnm_dir, "python")]:
        if os.path.isdir(cand) and cand not in sys.path:
            sys.path.insert(0, cand)
    return top


def discover_and_load_gnm(gnm_dir="/content/GNM"):
    """Dynamically locate gnm_numpy module and load GNM Body v4."""
    # Find all python files mentioning GNMVariant or gnm_numpy
    py_files = sorted(glob.glob(os.path.join(gnm_dir, "**", "*.py"), recursive=True))
    rel_py = [os.path.relpath(p, gnm_dir) for p in py_files]
    print(f"[GNM] Found {len(rel_py)} python files:", rel_py[:30])

    mod = None
    tried = []
    candidates = [
        "gnm.shape.gnm_numpy",
        "gnm.gnm_numpy",
        "gnm_numpy",
        "gnm.body.gnm_numpy",
    ]
    # Also derive module names from any file ending in gnm_numpy.py
    for rel in rel_py:
        if os.path.basename(rel) == "gnm_numpy.py":
            mod_name = rel[:-3].replace(os.sep, ".")
            if mod_name.startswith("src."):
                mod_name = mod_name[4:]
            if mod_name not in candidates:
                candidates.insert(0, mod_name)

    for name in candidates:
        tried.append(name)
        try:
            mod = importlib.import_module(name)
            print(f"[GNM] Imported module: {name}")
            break
        except Exception as e:
            print(f"[GNM] Candidate {name} failed: {type(e).__name__}: {e}")

    if mod is None:
        raise RuntimeError(f"Could not import gnm_numpy (tried: {tried}, files: {rel_py[:30]})")

    GNM = getattr(mod, "GNM")
    gnm = None
    npz_path = None

    # Try official from_remote API first
    try:
        GNMMajorVersion = getattr(mod, "GNMMajorVersion", None)
        GNMVariant = getattr(mod, "GNMVariant", None)
        kwargs = {}
        if GNMMajorVersion is not None and hasattr(GNMMajorVersion, "V4"):
            kwargs["version"] = GNMMajorVersion.V4
        if GNMVariant is not None and hasattr(GNMVariant, "BODY"):
            kwargs["variant"] = GNMVariant.BODY
        print(f"[GNM] Calling GNM.from_remote({kwargs}) ...")
        gnm = GNM.from_remote(**kwargs)
    except Exception as e:
        print(f"[GNM] from_remote failed ({type(e).__name__}: {e}); falling back to direct HuggingFace download")
        npz_path = "/content/gnm_body.npz"
        if not os.path.exists(npz_path):
            url = "https://huggingface.co/google/gnm-v4/resolve/main/gnm_body.npz"
            print(f"[GNM] Downloading {url} -> {npz_path} ...")
            urllib.request.urlretrieve(url, npz_path)
        gnm = GNM.from_custom_file(npz_path)

    # Locate cached .npz file for exact size & raw-key inspection
    if npz_path is None:
        cache_hits = glob.glob(os.path.expanduser("~/.cache/gnm/**/*body*.npz"), recursive=True)
        cache_hits += glob.glob("/content/**/*body*.npz", recursive=True)
        if cache_hits:
            npz_path = cache_hits[0]
            print(f"[GNM] Located cached weights: {npz_path}")

    return mod, gnm, npz_path, rel_py


# ---------------------------------------------------------------------------
# 2. Raw .npz + API Introspection
# ---------------------------------------------------------------------------

def safe_tolist(arr, max_items=None):
    a = np.asarray(arr)
    if max_items is not None and a.size > max_items:
        a = a.flat[:max_items]
    return a.tolist()


def inspect_gnm_and_npz(gnm, npz_path):
    """Extract exhaustive technical metadata from both the GNM object and raw .npz."""
    report = {
        "npz_path": npz_path,
        "npz_bytes": os.path.getsize(npz_path) if (npz_path and os.path.exists(npz_path)) else None,
        "npz_mb": round(os.path.getsize(npz_path) / (1024 * 1024), 2) if (npz_path and os.path.exists(npz_path)) else None,
        "npz_arrays": {},
        "gnm_public_attrs": {},
        "gnm_call_signature": str(inspect.signature(gnm.__call__)) if hasattr(gnm, "__call__") else None,
        "gnm_methods": [],
    }

    # Raw .npz inspection
    npz_data = {}
    if npz_path and os.path.exists(npz_path):
        z = np.load(npz_path, allow_pickle=True)
        for k in sorted(z.files):
            arr = z[k]
            npz_data[k] = arr
            entry = {
                "shape": list(arr.shape),
                "dtype": str(arr.dtype),
                "nbytes": int(arr.nbytes),
                "mb": round(arr.nbytes / (1024 * 1024), 3),
            }
            # Include small string/1D metadata lists verbatim
            if arr.ndim == 1 and arr.size <= 120 and (arr.dtype.kind in ("U", "S", "O") or arr.size <= 90):
                try:
                    entry["values"] = [
                        v.decode("utf-8") if isinstance(v, (bytes, bytearray)) else (int(v) if isinstance(v, np.integer) else (round(float(v), 5) if isinstance(v, np.floating) else str(v)))
                        for v in arr.tolist()
                    ]
                except Exception:
                    pass
            elif arr.ndim == 1 and arr.dtype.kind in ("U", "S", "O") and arr.size <= 500:
                try:
                    vals = [v.decode("utf-8") if isinstance(v, (bytes, bytearray)) else str(v) for v in arr.tolist()]
                    entry["sample_first_40"] = vals[:40]
                    entry["sample_last_20"] = vals[-20:]
                    entry["count"] = len(vals)
                except Exception:
                    pass
            report["npz_arrays"][k] = entry
        report["npz_uncompressed_total_mb"] = round(sum(v["nbytes"] for v in report["npz_arrays"].values()) / (1024 * 1024), 2)

    # GNM object attributes & methods
    for attr in sorted(dir(gnm)):
        if attr.startswith("_"):
            continue
        try:
            val = getattr(gnm, attr)
        except Exception as e:
            report["gnm_public_attrs"][attr] = f"<error: {e}>"
            continue
        if callable(val):
            try:
                sig = str(inspect.signature(val))
            except Exception:
                sig = "(...)"
            report["gnm_methods"].append(f"{attr}{sig}")
        elif isinstance(val, (int, float, str, bool)):
            report["gnm_public_attrs"][attr] = val
        elif isinstance(val, np.ndarray):
            info = {"shape": list(val.shape), "dtype": str(val.dtype)}
            if val.ndim == 1 and val.size <= 100 and val.dtype.kind in ("U", "S", "O", "i", "u"):
                info["values"] = [v.decode("utf-8") if isinstance(v, (bytes, bytearray)) else v for v in val.tolist()]
            report["gnm_public_attrs"][attr] = info
        elif isinstance(val, (list, tuple)):
            info = {"type": type(val).__name__, "len": len(val)}
            if len(val) <= 100:
                info["values"] = [str(x) if not isinstance(x, (int, float, str, bool)) else x for x in val]
            else:
                info["first_30"] = [str(x) for x in val[:30]]
            report["gnm_public_attrs"][attr] = info
        elif isinstance(val, dict):
            info = {"type": "dict", "len": len(val), "keys": list(val.keys())[:60]}
            # If values are vertex index arrays/lists, record counts!
            vg_counts = {}
            for dk, dv in val.items():
                try:
                    vg_counts[str(dk)] = len(dv)
                except Exception:
                    vg_counts[str(dk)] = str(type(dv).__name__)
            info["item_lens"] = vg_counts
            report["gnm_public_attrs"][attr] = info
        else:
            report["gnm_public_attrs"][attr] = str(type(val).__name__)

    return report, npz_data


def eval_gnm(gnm, identity=None, expression=None, rotations=None, translation=None, **extra):
    """Call gnm(...) flexibly across API variants, returning (verts, extras_dict)."""
    id_dim = int(getattr(gnm, "identity_dim", getattr(gnm, "num_identity_components", 352)))
    ex_dim = int(getattr(gnm, "expression_dim", getattr(gnm, "num_expression_components", 383)))
    n_j = int(getattr(gnm, "num_joints", 64))

    sig = inspect.signature(gnm.__call__)
    params = set(sig.parameters.keys())
    kwargs = {}
    if "identity" in params:
        kwargs["identity"] = np.zeros(id_dim, dtype=np.float32) if identity is None else np.asarray(identity, dtype=np.float32)
    if "expression" in params:
        kwargs["expression"] = np.zeros(ex_dim, dtype=np.float32) if expression is None else np.asarray(expression, dtype=np.float32)
    if "rotations" in params:
        kwargs["rotations"] = np.zeros((n_j, 3), dtype=np.float32) if rotations is None else np.asarray(rotations, dtype=np.float32)
    elif "pose" in params:
        kwargs["pose"] = np.zeros((n_j, 3), dtype=np.float32) if rotations is None else np.asarray(rotations, dtype=np.float32)
    if "translation" in params:
        kwargs["translation"] = np.zeros(3, dtype=np.float32) if translation is None else np.asarray(translation, dtype=np.float32)
    for k, v in extra.items():
        if k in params:
            kwargs[k] = v

    out = gnm(**kwargs)
    if isinstance(out, np.ndarray):
        return out.astype(np.float32), {}
    if isinstance(out, dict):
        verts = out.get("vertices", out.get("verts"))
        return np.asarray(verts, dtype=np.float32), out
    if hasattr(out, "vertices"):
        return np.asarray(out.vertices, dtype=np.float32), {k: getattr(out, k) for k in dir(out) if not k.startswith("_") and not callable(getattr(out, k))}
    if isinstance(out, (tuple, list)):
        return np.asarray(out[0], dtype=np.float32), {"tuple_len": len(out)}
    raise RuntimeError(f"Unexpected gnm() return type: {type(out)}")


def extract_triangles(gnm, npz_data):
    """Extract (F, 3) int32 triangle array."""
    for attr in ("triangles", "faces", "tri_faces"):
        v = getattr(gnm, attr, None)
        if v is not None:
            arr = np.asarray(v, dtype=np.int32)
            if arr.ndim == 2 and arr.shape[1] == 3:
                return arr
    for k in ("triangles", "faces", "quads"):
        if k in npz_data:
            arr = np.asarray(npz_data[k], dtype=np.int32)
            if arr.ndim == 2 and arr.shape[1] == 3:
                return arr
            if arr.ndim == 2 and arr.shape[1] == 4:
                t1 = arr[:, [0, 1, 2]]
                t2 = arr[:, [0, 2, 3]]
                return np.concatenate([t1, t2], axis=0)
    raise RuntimeError("Could not find triangles/faces in GNM object or npz")


def extract_skeleton_info(gnm, npz_data):
    """Inspect joint names, parent indices, rest positions, and skinning weights."""
    info = {}

    # Try collapsed 64-joint variant too if available
    gnm_no_helpers = None
    if hasattr(gnm, "without_helper_joints"):
        try:
            gnm_no_helpers = gnm.without_helper_joints()
            info["has_without_helper_joints"] = True
        except Exception as e:
            info["without_helper_joints_error"] = str(e)

    def find_attr(obj, names):
        for n in names:
            v = getattr(obj, n, None)
            if v is not None:
                return n, v
        return None, None

    # Joint names
    k_jn, jnames = find_attr(gnm, ["joint_names", "control_joint_names", "bone_names", "lbs_joint_names"])
    if jnames is None:
        for k in npz_data:
            if "joint_name" in k or "bone_name" in k:
                k_jn, jnames = k, npz_data[k]
                break
    if jnames is not None:
        jnames_list = [v.decode("utf-8") if isinstance(v, (bytes, bytearray)) else str(v) for v in list(jnames)]
        info["joint_names_source"] = k_jn
        info["joint_names_count"] = len(jnames_list)
        info["joint_names"] = jnames_list

    # Also check all name-like arrays in npz
    for k, arr in npz_data.items():
        if arr.ndim == 1 and arr.dtype.kind in ("U", "S", "O") and arr.size <= 120:
            info[f"npz_{k}"] = [v.decode("utf-8") if isinstance(v, (bytes, bytearray)) else str(v) for v in arr.tolist()]

    # Parent indices
    k_par, parents = find_attr(gnm, ["parents", "joint_parents", "parent_indices", "kintree_table"])
    if parents is None:
        for k in ("parents", "joint_parents", "parent_indices", "lbs_parents"):
            if k in npz_data:
                k_par, parents = k, npz_data[k]
                break
    if parents is not None:
        info["parents_source"] = k_par
        info["parents"] = np.asarray(parents).tolist()

    # Rest joint positions
    k_jp, jpos = find_attr(gnm, ["joint_positions", "rest_joint_positions", "joints", "t_joints", "j_rest"])
    if jpos is None:
        for k in npz_data:
            arr = npz_data[k]
            if arr.ndim == 2 and arr.shape[1] == 3 and arr.shape[0] in (64, 65, 88, 89) and ("joint" in k or "bone" in k or "rest" in k or "pos" in k):
                k_jp, jpos = k, arr
                break
    if jpos is not None:
        jpos_arr = np.asarray(jpos, dtype=np.float32)
        info["rest_joint_positions_source"] = k_jp
        info["rest_joint_positions_shape"] = list(jpos_arr.shape)
        info["rest_joint_positions"] = np.round(jpos_arr, 5).tolist()

    # Skinning weight sparsity check (for glTF 4-bone-per-vertex limit!)
    for label, obj in [("full", gnm), ("no_helpers", gnm_no_helpers)]:
        if obj is None:
            continue
        k_w, w = find_attr(obj, ["lbs_weights", "skinning_weights", "weights", "blend_weights"])
        if w is None and label == "full":
            for k in npz_data:
                arr = npz_data[k]
                if arr.ndim == 2 and arr.shape[0] > 10000 and arr.shape[1] in (64, 88):
                    k_w, w = k, arr
                    break
        if w is not None:
            W = np.asarray(w, dtype=np.float32)
            nnz = (W > 1e-4).sum(axis=1)
            top4_mass = np.sort(W, axis=1)[:, -4:].sum(axis=1)
            info[f"weights_{label}"] = {
                "source": k_w,
                "shape": list(W.shape),
                "max_influences_gt_1e4": int(nnz.max()),
                "mean_influences_gt_1e4": round(float(nnz.mean()), 2),
                "pct_verts_gt_4_influences": round(float((nnz > 4).mean() * 100), 2),
                "min_top4_weight_sum": round(float(top4_mass.min()), 4),
                "p01_top4_weight_sum": round(float(np.percentile(top4_mass, 1)), 4),
            }

    return info, gnm_no_helpers


# ---------------------------------------------------------------------------
# 3. Parse Fieldwork's current assets/human_rig.glb joint positions (pure Python)
# ---------------------------------------------------------------------------

def parse_mixamo_glb_joints(glb_path):
    """Extract 67 Mixamo bone world rest positions directly from assets/human_rig.glb."""
    if not glb_path or not os.path.exists(glb_path):
        return None
    with open(glb_path, "rb") as f:
        data = f.read()
    magic, version, total_len = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF":
        return None
    json_len, json_type = struct.unpack_from("<II", data, 12)
    gltf = json.loads(data[20:20 + json_len].decode("utf-8"))
    nodes = gltf.get("nodes", [])

    # Build parent map
    parent_of = {}
    for pi, n in enumerate(nodes):
        for ci in n.get("children", []):
            parent_of[ci] = pi

    def quat_to_mat(q):
        x, y, z, w = q
        return np.array([
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0],
            [0, 0, 0, 1],
        ], dtype=np.float64)

    def local_mat(node):
        if "matrix" in node:
            return np.array(node["matrix"], dtype=np.float64).reshape((4, 4), order="F")
        t = node.get("translation", [0.0, 0.0, 0.0])
        r = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
        s = node.get("scale", [1.0, 1.0, 1.0])
        M = quat_to_mat(r) @ np.diag([s[0], s[1], s[2], 1.0])
        M[:3, 3] = t
        return M

    world_cache = {}

    def world_mat(i):
        if i in world_cache:
            return world_cache[i]
        M = local_mat(nodes[i])
        if i in parent_of:
            M = world_mat(parent_of[i]) @ M
        world_cache[i] = M
        return M

    joints = {}
    for skin in gltf.get("skins", []):
        for ji in skin.get("joints", []):
            name = nodes[ji].get("name", f"node_{ji}")
            pos = world_mat(ji)[:3, 3]
            joints[name] = [round(float(x), 5) for x in pos]
    return joints


# ---------------------------------------------------------------------------
# 4. Native GNM A-pose -> T-pose solver
# ---------------------------------------------------------------------------

def try_compute_tpose_rotations(gnm, skel_info):
    """
    Attempt to compute GNM control-joint axis-angle rotations to pose A-pose -> T-pose.
    Because GNM control joints are bone-aligned, we probe how small rotations on upper-arm
    joints move the elbow/wrist vertices to find the exact abduction axis & sign automatically!
    """
    n_j = int(getattr(gnm, "num_joints", 64))
    jnames = skel_info.get("joint_names") or []
    if not jnames:
        return np.zeros((n_j, 3), dtype=np.float32), {"status": "no_joint_names"}

    # Identify left & right shoulder/upper-arm control joints by name heuristics
    def find_joint_idx(side_tokens, part_tokens, exclude_tokens=("twist", "helper", "clav", "collar", "scap", "fore", "elbow", "hand", "wrist")):
        for i, raw in enumerate(jnames[:n_j]):
            lo = raw.lower()
            if any(ex in lo for ex in exclude_tokens):
                continue
            if any(st in lo for st in side_tokens) and any(pt in lo for pt in part_tokens):
                return i, raw
        return None, None

    l_arm_i, l_arm_name = find_joint_idx(("left", "l_", "_l", ".l"), ("shoulder", "upperarm", "upper_arm", "arm", "humerus"))
    r_arm_i, r_arm_name = find_joint_idx(("right", "r_", "_r", ".r"), ("shoulder", "upperarm", "upper_arm", "arm", "humerus"))
    # Fallback: if 'shoulder' is actually clavicle, look for elbow parent!
    parents = skel_info.get("parents")
    l_elb_i, l_elb_name = find_joint_idx(("left", "l_", "_l", ".l"), ("elbow", "forearm", "lower_arm", "lowerarm"), exclude_tokens=("twist", "helper"))
    r_elb_i, r_elb_name = find_joint_idx(("right", "r_", "_r", ".r"), ("elbow", "forearm", "lower_arm", "lowerarm"), exclude_tokens=("twist", "helper"))

    if parents is not None and l_elb_i is not None and l_elb_i < len(parents):
        p = int(parents[l_elb_i])
        if 0 <= p < n_j and "twist" not in jnames[p].lower():
            l_arm_i, l_arm_name = p, jnames[p]
    if parents is not None and r_elb_i is not None and r_elb_i < len(parents):
        p = int(parents[r_elb_i])
        if 0 <= p < n_j and "twist" not in jnames[p].lower():
            r_arm_i, r_arm_name = p, jnames[p]

    diag = {
        "left_upper_arm": [l_arm_i, l_arm_name],
        "right_upper_arm": [r_arm_i, r_arm_name],
        "left_elbow": [l_elb_i, l_elb_name],
        "right_elbow": [r_elb_i, r_elb_name],
    }

    if l_arm_i is None or r_arm_i is None:
        return np.zeros((n_j, 3), dtype=np.float32), {"status": "joints_not_found", **diag}

    # Probe which axis (0, 1, 2) and sign (+1/-1) raises the far-out arm vertices upward (toward T-pose)
    v0, _ = eval_gnm(gnm)
    # Determine up axis (largest span) and lateral axis (2nd largest span)
    spans = v0.max(axis=0) - v0.min(axis=0)
    up_ax = int(np.argmax(spans))
    other_axes = [a for a in range(3) if a != up_ax]
    lat_ax = max(other_axes, key=lambda a: spans[a])
    diag["detected_up_axis"] = up_ax
    diag["detected_lat_axis"] = lat_ax

    # Find extreme left/right hand vertices in A-pose
    mid_lat = 0.5 * (v0[:, lat_ax].min() + v0[:, lat_ax].max())
    l_side_sign = 1.0 if v0[:, lat_ax].max() > mid_lat else -1.0
    # Identify which side l_arm_i moves by perturbing it
    rot_test = np.zeros((n_j, 3), dtype=np.float32)
    rot_test[l_arm_i, 0] = 0.3
    v_probe, _ = eval_gnm(gnm, rotations=rot_test)
    moved_mask = np.linalg.norm(v_probe - v0, axis=1) > 0.01
    if moved_mask.sum() < 20:
        rot_test[:] = 0.0
        rot_test[l_arm_i, 2] = 0.3
        v_probe, _ = eval_gnm(gnm, rotations=rot_test)
        moved_mask = np.linalg.norm(v_probe - v0, axis=1) > 0.01

    rots = np.zeros((n_j, 3), dtype=np.float32)
    for label, ji in [("left", l_arm_i), ("right", r_arm_i)]:
        # Find distal vertices moved by this joint (outermost 5% along lateral axis on this side)
        r_tmp = np.zeros((n_j, 3), dtype=np.float32)
        best_disp_verts = None
        for ax in range(3):
            r_tmp[:] = 0.0
            r_tmp[ji, ax] = 0.25
            vp, _ = eval_gnm(gnm, rotations=r_tmp)
            d = np.linalg.norm(vp - v0, axis=1)
            if best_disp_verts is None or d.max() > best_disp_verts[0]:
                best_disp_verts = (d.max(), d > d.max() * 0.65)
        tip_mask = best_disp_verts[1]
        # Approximate shoulder pivot as vertices with small-but-nonzero motion
        r_tmp[:] = 0.0
        r_tmp[ji, 0] = 0.25
        vp0, _ = eval_gnm(gnm, rotations=r_tmp)
        d0 = np.linalg.norm(vp0 - v0, axis=1)
        sh_mask = (d0 > d0.max() * 0.03) & (d0 < d0.max() * 0.14)
        sh_y = float(v0[sh_mask, up_ax].mean()) if sh_mask.sum() > 5 else float(v0[:, up_ax].min() + 0.80 * spans[up_ax])

        # Grid-search axis & angle in [-1.2, +1.2] rad so arm tip aligns with shoulder height sh_y and maximizes lateral reach!
        best_score = -1e9
        best_cfg = (0, 0.0)
        for ax in range(3):
            for deg in range(-75, 76, 5):
                ang = math.radians(deg)
                r_tmp[:] = 0.0
                r_tmp[ji, ax] = ang
                vp, _ = eval_gnm(gnm, rotations=r_tmp)
                tip_pts = vp[tip_mask]
                dy = abs(float(tip_pts[:, up_ax].mean()) - sh_y)
                lat_reach = abs(float(tip_pts[:, lat_ax].mean()) - mid_lat)
                # Penalize forward/backward drift
                fwd_ax = [a for a in range(3) if a not in (up_ax, lat_ax)][0]
                fwd_drift = abs(float(tip_pts[:, fwd_ax].mean()) - float(v0[tip_mask, fwd_ax].mean()))
                score = lat_reach - 2.5 * dy - 1.5 * fwd_drift
                if score > best_score:
                    best_score = score
                    best_cfg = (ax, ang)
        # Refine ±5 deg at 1 deg resolution
        best_ax, best_ang = best_cfg
        for ddeg in range(-5, 6):
            ang = best_ang + math.radians(ddeg)
            r_tmp[:] = 0.0
            r_tmp[ji, best_ax] = ang
            vp, _ = eval_gnm(gnm, rotations=r_tmp)
            tip_pts = vp[tip_mask]
            dy = abs(float(tip_pts[:, up_ax].mean()) - sh_y)
            lat_reach = abs(float(tip_pts[:, lat_ax].mean()) - mid_lat)
            fwd_ax = [a for a in range(3) if a not in (up_ax, lat_ax)][0]
            fwd_drift = abs(float(tip_pts[:, fwd_ax].mean()) - float(v0[tip_mask, fwd_ax].mean()))
            score = lat_reach - 2.5 * dy - 1.5 * fwd_drift
            if score > best_score:
                best_score = score
                best_cfg = (best_ax, ang)

        rots[ji, best_cfg[0]] = best_cfg[1]
        diag[f"{label}_tpose_rot"] = {"joint": ji, "axis": best_cfg[0], "deg": round(math.degrees(best_cfg[1]), 1)}

    return rots, {"status": "ok", **diag}


# ---------------------------------------------------------------------------
# 5. Fast Pure-NumPy + PIL Shaded Software Renderer (Zero GPU/OpenGL deps!)
# ---------------------------------------------------------------------------

def render_mesh_tile(
    verts,
    tris,
    width=360,
    height=480,
    yaw_deg=0.0,
    pitch_deg=6.0,
    up_axis=1,
    vert_colors=None,
    crop_bbox=None,
    title="",
    subtitle="",
    bg_rgb=(245, 240, 232),
):
    """
    Fast vectorized triangle painter/Lambertian-Hemisphere shaded renderer using NumPy + PIL.
    Sorts back-to-front triangles and rasterizes crisp studio-lit clay / UDIM renders at ~0.15s/tile.
    """
    from PIL import Image, ImageDraw

    # Normalize to Y-up, +Z front viewing frame
    V = np.asarray(verts, dtype=np.float32).copy()
    if up_axis == 2:
        # Z-up -> Y-up: (x, y, z) -> (x, z, -y)
        V = np.stack([V[:, 0], V[:, 2], -V[:, 1]], axis=1)

    # Center & scale to fit tile
    if crop_bbox is not None:
        bmin, bmax = np.asarray(crop_bbox[0], dtype=np.float32), np.asarray(crop_bbox[1], dtype=np.float32)
    else:
        bmin, bmax = V.min(axis=0), V.max(axis=0)
    center = 0.5 * (bmin + bmax)
    span_y = max(float(bmax[1] - bmin[1]), 1e-4)
    span_x = max(float(bmax[0] - bmin[0]), 1e-4)

    V = V - center

    # Apply yaw (around Y) then pitch (around X)
    ry = math.radians(yaw_deg)
    rx = math.radians(pitch_deg)
    cy, sy = math.cos(ry), math.sin(ry)
    cx, sx = math.cos(rx), math.sin(rx)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], dtype=np.float32)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]], dtype=np.float32)
    R = Rx @ Ry
    Vr = V @ R.T

    # Mild perspective projection
    fov_scale = min((height * 0.80) / span_y, (width * 0.84) / max(span_x, span_y * 0.55))
    cam_dist = max(span_y * 3.0, 2.5)
    z_cam = cam_dist - Vr[:, 2]
    persp = cam_dist / np.clip(z_cam, 0.2, 1e6)
    px = width * 0.5 + Vr[:, 0] * fov_scale * persp
    py = height * 0.52 - Vr[:, 1] * fov_scale * persp

    # Triangle geometry & face normals
    p0 = Vr[tris[:, 0]]
    p1 = Vr[tris[:, 1]]
    p2 = Vr[tris[:, 2]]
    e1 = p1 - p0
    e2 = p2 - p0
    fn = np.cross(e1, e2)
    fn_len = np.linalg.norm(fn, axis=1, keepdims=True)
    fn = fn / np.clip(fn_len, 1e-8, None)

    # Backface cull (facing camera +Z)
    visible = fn[:, 2] > -0.05
    t_vis = tris[visible]
    fn_vis = fn[visible]
    z_avg = (Vr[t_vis[:, 0], 2] + Vr[t_vis[:, 1], 2] + Vr[t_vis[:, 2], 2]) / 3.0

    # Studio 3-point + hemisphere shading
    l_key = np.array([0.42, 0.62, 0.66], dtype=np.float32)
    l_key /= np.linalg.norm(l_key)
    l_fill = np.array([-0.55, 0.25, 0.45], dtype=np.float32)
    l_fill /= np.linalg.norm(l_fill)
    l_rim = np.array([-0.30, 0.55, -0.78], dtype=np.float32)
    l_rim /= np.linalg.norm(l_rim)

    nd_key = np.clip(fn_vis @ l_key, 0.0, 1.0)
    nd_fill = np.clip(fn_vis @ l_fill, 0.0, 1.0)
    nd_rim = np.clip(fn_vis @ l_rim, 0.0, 1.0)
    hemi = 0.5 + 0.5 * fn_vis[:, 1]
    # Subtle Blinn-Phong specular highlight for anatomical contour readability
    h_vec = l_key + np.array([0.0, 0.0, 1.0], dtype=np.float32)
    h_vec /= np.linalg.norm(h_vec)
    spec = np.clip(fn_vis @ h_vec, 0.0, 1.0) ** 18

    if vert_colors is not None:
        base_col = (vert_colors[t_vis[:, 0]] + vert_colors[t_vis[:, 1]] + vert_colors[t_vis[:, 2]]) / 3.0
    else:
        # Warm athletic studio clay matching Fieldwork palette
        base_col = np.full((len(t_vis), 3), [0.86, 0.72, 0.61], dtype=np.float32)

    light = (
        0.24 * (0.75 + 0.25 * hemi[:, None])
        + 0.64 * nd_key[:, None] * np.array([[1.0, 0.97, 0.92]], dtype=np.float32)
        + 0.20 * nd_fill[:, None] * np.array([[0.88, 0.94, 1.0]], dtype=np.float32)
        + 0.18 * nd_rim[:, None] * np.array([[1.0, 0.98, 0.95]], dtype=np.float32)
    )
    rgb = np.clip(base_col * light + 0.10 * spec[:, None], 0.0, 1.0)
    rgb_u8 = (rgb * 255.0).astype(np.uint8)

    # Sort back-to-front by Z
    order = np.argsort(z_avg)
    img = Image.new("RGB", (width, height), bg_rgb)
    draw = ImageDraw.Draw(img)

    # Draw subtle ground shadow ellipse if full body
    if crop_bbox is None:
        gy = int(height * 0.92)
        draw.ellipse([width * 0.24, gy - 12, width * 0.76, gy + 12], fill=(224, 217, 206))

    pts_x = px[t_vis]
    pts_y = py[t_vis]
    for idx in order:
        x0, x1, x2 = pts_x[idx]
        y0, y1, y2 = pts_y[idx]
        if max(x0, x1, x2) < 0 or min(x0, x1, x2) >= width or max(y0, y1, y2) < 0 or min(y0, y1, y2) >= height:
            continue
        c = (int(rgb_u8[idx, 0]), int(rgb_u8[idx, 1]), int(rgb_u8[idx, 2]))
        draw.polygon([(x0, y0), (x1, y1), (x2, y2)], fill=c)

    # Top title banner
    if title or subtitle:
        draw.rectangle([0, 0, width, 40 if subtitle else 24], fill=(35, 58, 49))
        if title:
            draw.text((10, 5), title, fill=(248, 244, 236))
        if subtitle:
            draw.text((10, 22), subtitle, fill=(196, 220, 208))

    return img


def stitch_grid(tiles, cols, pad=8, bg=(232, 226, 215), header=""):
    from PIL import Image, ImageDraw
    if not tiles:
        return None
    tw, th = tiles[0].size
    rows = math.ceil(len(tiles) / cols)
    top_h = 36 if header else 0
    W = cols * tw + (cols + 1) * pad
    H = top_h + rows * th + (rows + 1) * pad
    canvas = Image.new("RGB", (W, H), bg)
    draw = ImageDraw.Draw(canvas)
    if header:
        draw.rectangle([0, 0, W, top_h], fill=(24, 42, 35))
        draw.text((14, 10), header, fill=(250, 246, 238))
    for i, tile in enumerate(tiles):
        r, c = divmod(i, cols)
        x = pad + c * (tw + pad)
        y = top_h + pad + r * (th + pad)
        canvas.paste(tile, (x, y))
    return canvas


def render_skeleton_overlay_png(gnm_joints, gnm_parents, mixamo_joints, out_path, up_axis=1):
    """Render side-by-side Front & Side orthographic comparison of GNM vs Fieldwork Mixamo joints."""
    from PIL import Image, ImageDraw

    W, H = 960, 620
    img = Image.new("RGB", (W, H), (248, 244, 236))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, W, 40], fill=(24, 42, 35))
    draw.text((14, 12), "Skeleton Alignment: GNM Body (teal) vs Fieldwork Mixamo human_rig.glb (coral)", fill=(250, 246, 238))

    gnm_pts = None
    if gnm_joints is not None:
        G = np.asarray(gnm_joints, dtype=np.float32)
        if up_axis == 2:
            G = np.stack([G[:, 0], G[:, 2], -G[:, 1]], axis=1)
        gnm_pts = G

    mix_pts = {}
    if mixamo_joints:
        for k, p in mixamo_joints.items():
            mix_pts[k] = np.array(p, dtype=np.float32)

    def draw_view(x0, w_box, mode, label):
        draw.rectangle([x0, 50, x0 + w_box, H - 18], outline=(200, 194, 182), width=2)
        draw.text((x0 + 12, 58), label, fill=(35, 58, 49))
        scale = 270.0
        cx = x0 + w_box * 0.5
        cy = H - 45

        def proj(p):
            u = p[0] if mode == "front" else p[2]
            v = p[1]
            return (cx + u * scale, cy - v * scale)

        # Floor line Y=0 and 1.70m line
        draw.line([(x0 + 20, cy), (x0 + w_box - 20, cy)], fill=(180, 175, 165), width=2)
        y170 = cy - 1.70 * scale
        draw.line([(x0 + 20, y170), (x0 + w_box - 20, y170)], fill=(210, 205, 195), width=1)
        draw.text((x0 + 24, y170 - 14), "1.70m", fill=(120, 115, 105))

        # Draw GNM skeleton
        if gnm_pts is not None:
            if gnm_parents is not None:
                for i, p_idx in enumerate(gnm_parents):
                    if isinstance(p_idx, (int, np.integer)) and 0 <= p_idx < len(gnm_pts) and i < len(gnm_pts):
                        draw.line([proj(gnm_pts[p_idx]), proj(gnm_pts[i])], fill=(45, 130, 115), width=2)
            for p in gnm_pts:
                ux, uy = proj(p)
                draw.ellipse([ux - 3, uy - 3, ux + 3, uy + 3], fill=(28, 105, 92))

        # Draw Mixamo skeleton
        if mix_pts:
            for name, p in mix_pts.items():
                ux, uy = proj(p)
                draw.ellipse([ux - 3, uy - 3, ux + 3, uy + 3], outline=(215, 72, 42), width=2)

    draw_view(20, 450, "front", "FRONT VIEW (X vs Y) — GNM A-pose vs Mixamo T-pose")
    draw_view(490, 450, "side", "SIDE VIEW (Z vs Y) — Height & Posture Alignment")
    img.save(out_path)


# ---------------------------------------------------------------------------
# 6. Main Exploration Pipeline
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", default="/content/drive/MyDrive/Fieldwork-Colab-Sync/out/gnm_spike")
    ap.add_argument("--repo-dir", default="/content/fieldwork")
    ap.add_argument("--gnm-dir", default="/content/GNM")
    ap.add_argument("--n-body-modes", type=int, default=8)
    ap.add_argument("--n-skel-modes", type=int, default=4)
    args = ap.parse_args()

    t0 = time.time()
    os.makedirs(args.out_dir, exist_ok=True)
    local_out = "/content/gnm_spike_out"
    os.makedirs(local_out, exist_ok=True)

    # 1. Install & load GNM Body
    gnm_repo_top = ensure_deps(args.gnm_dir)
    mod, gnm, npz_path, rel_py = discover_and_load_gnm(args.gnm_dir)

    # 2. Exhaustive introspection
    report, npz_data = inspect_gnm_and_npz(gnm, npz_path)
    report["gnm_repo_top"] = gnm_repo_top
    report["gnm_python_files"] = rel_py

    skel_info, gnm_no_helpers = extract_skeleton_info(gnm, npz_data)
    report["skeleton"] = skel_info

    tris = extract_triangles(gnm, npz_data)
    v_neutral, eval_extras = eval_gnm(gnm)
    spans = v_neutral.max(axis=0) - v_neutral.min(axis=0)
    up_ax = int(np.argmax(spans))
    report["mesh"] = {
        "num_vertices": int(v_neutral.shape[0]),
        "num_triangles": int(tris.shape[0]),
        "bbox_min": [round(float(x), 5) for x in v_neutral.min(axis=0)],
        "bbox_max": [round(float(x), 5) for x in v_neutral.max(axis=0)],
        "bbox_span": [round(float(x), 5) for x in spans],
        "detected_up_axis": up_ax,
        "height_m": round(float(spans[up_ax]), 4),
        "eval_extras_keys": sorted(list(eval_extras.keys())),
    }

    # Check UDIM / vertex group breakdown if present
    vgroup_report = {}
    vgroups_raw = getattr(gnm, "vertex_groups", None)
    if isinstance(vgroups_raw, dict):
        for k, idxs in vgroups_raw.items():
            vgroup_report[str(k)] = int(len(idxs))
    # Also check any vertex_group / udim / part arrays in npz
    for k, arr in npz_data.items():
        if any(tok in k.lower() for tok in ("udim", "group", "part", "mask", "eye", "teeth", "tongue", "uv")):
            vgroup_report[f"npz:{k}"] = {"shape": list(arr.shape), "dtype": str(arr.dtype)}
            if arr.ndim == 1 and arr.shape[0] == v_neutral.shape[0] and arr.dtype.kind in ("i", "u", "b"):
                uniq, cnts = np.unique(arr, return_counts=True)
                if len(uniq) <= 32:
                    vgroup_report[f"npz:{k}"]["value_counts"] = {str(int(u)): int(c) for u, c in zip(uniq, cnts)}
    report["vertex_groups_and_udims"] = vgroup_report

    # Check identity & expression component naming / slicing
    id_dim = int(getattr(gnm, "identity_dim", 352))
    ex_dim = int(getattr(gnm, "expression_dim", 383))
    id_names = None
    for cand in ("identity_names", "identity_component_names", "shape_names"):
        v = getattr(gnm, cand, None)
        if v is not None:
            id_names = [x.decode("utf-8") if isinstance(x, (bytes, bytearray)) else str(x) for x in list(v)]
            break
    if id_names is None:
        for k, arr in npz_data.items():
            if arr.ndim == 1 and arr.shape[0] == id_dim and arr.dtype.kind in ("U", "S", "O"):
                id_names = [x.decode("utf-8") if isinstance(x, (bytes, bytearray)) else str(x) for x in arr.tolist()]
                break

    ex_names = None
    for cand in ("expression_names", "expression_component_names", "blendshape_names"):
        v = getattr(gnm, cand, None)
        if v is not None:
            ex_names = [x.decode("utf-8") if isinstance(x, (bytes, bytearray)) else str(x) for x in list(v)]
            break
    if ex_names is None:
        for k, arr in npz_data.items():
            if arr.ndim == 1 and arr.shape[0] == ex_dim and arr.dtype.kind in ("U", "S", "O"):
                ex_names = [x.decode("utf-8") if isinstance(x, (bytes, bytearray)) else str(x) for x in arr.tolist()]
                break

    # Find slices of skel_*, body_*, face_*, hand_*, eyes_*, teeth_*
    subspaces = {}
    if id_names:
        for idx, nm in enumerate(id_names):
            prefix = nm.split("_")[0] if "_" in nm else nm
            if prefix not in subspaces:
                subspaces[prefix] = {"start": idx, "end": idx + 1, "count": 1, "first": nm, "last": nm}
            else:
                subspaces[prefix]["end"] = idx + 1
                subspaces[prefix]["count"] += 1
                subspaces[prefix]["last"] = nm
    report["identity_subspaces"] = subspaces
    report["identity_names_sample"] = id_names[:75] if id_names else None
    if ex_names:
        smile_matches = [(i, n) for i, n in enumerate(ex_names) if any(w in n.lower() for w in ("smile", "lip", "cheek", "mouth", "brow", "blink", "happy"))]
        report["expression_names_count"] = len(ex_names)
        report["expression_smile_candidates"] = smile_matches[:40]

    # 3. Parse Fieldwork Mixamo GLB joints for quantitative comparison
    glb_path = os.path.join(args.repo_dir, "assets", "human_rig.glb")
    mixamo_joints = parse_mixamo_glb_joints(glb_path)
    report["fieldwork_mixamo_joints_loaded"] = bool(mixamo_joints)
    if mixamo_joints:
        report["fieldwork_mixamo_joint_count"] = len(mixamo_joints)

    # 4. Native T-pose test
    tpose_rots, tpose_diag = try_compute_tpose_rotations(gnm, skel_info)
    v_tpose, _ = eval_gnm(gnm, rotations=tpose_rots)
    report["tpose_probe"] = tpose_diag

    # 5. Render Sheet 1: Overview (A-pose Front/Side/Back, T-pose Front/3-4, Face closeup, Hand closeup)
    print("[Render] Rendering Sheet 1: Overview (A-pose, T-pose, Face, Hand)...")
    V_norm = v_neutral if up_ax == 1 else np.stack([v_neutral[:, 0], v_neutral[:, 2], -v_neutral[:, 1]], axis=1)
    ymin, ymax = float(V_norm[:, 1].min()), float(V_norm[:, 1].max())
    H_body = ymax - ymin

    # Face bbox (top 16% of height)
    face_bbox = ([-0.14, ymax - 0.27, -0.15], [0.14, ymax + 0.02, 0.16])
    # Left hand bbox (outermost +X vertices)
    hand_mask = V_norm[:, 0] > (V_norm[:, 0].max() - 0.24)
    if hand_mask.sum() > 20:
        hp = V_norm[hand_mask]
        hand_bbox = (hp.min(axis=0) - 0.03, hp.max(axis=0) + 0.03)
    else:
        hand_bbox = ([0.45, ymin + 0.70, -0.15], [0.85, ymin + 1.05, 0.15])

    # Optional part color map if vertex_groups dict exists
    part_colors = None
    if isinstance(vgroups_raw, dict) and len(vgroups_raw) > 0:
        palette = [
            [0.86, 0.72, 0.61], [0.22, 0.52, 0.78], [0.85, 0.35, 0.25],
            [0.32, 0.68, 0.45], [0.75, 0.55, 0.82], [0.90, 0.75, 0.28],
            [0.35, 0.75, 0.78], [0.78, 0.42, 0.58],
        ]
        part_colors = np.full((v_neutral.shape[0], 3), [0.82, 0.74, 0.66], dtype=np.float32)
        for pi, (gk, idxs) in enumerate(sorted(vgroups_raw.items())):
            arr_i = np.asarray(idxs, dtype=np.int64)
            arr_i = arr_i[(arr_i >= 0) & (arr_i < v_neutral.shape[0])]
            part_colors[arr_i] = palette[pi % len(palette)]

    tiles_s1 = [
        render_mesh_tile(v_neutral, tris, yaw_deg=0, pitch_deg=4, up_axis=up_ax, title="Neutral A-Pose (Front)", subtitle=f"H={report['mesh']['height_m']}m | {v_neutral.shape[0]} verts"),
        render_mesh_tile(v_neutral, tris, yaw_deg=35, pitch_deg=6, up_axis=up_ax, title="Neutral A-Pose (3/4)", subtitle=f"{tris.shape[0]} tris"),
        render_mesh_tile(v_neutral, tris, yaw_deg=90, pitch_deg=4, up_axis=up_ax, title="Neutral A-Pose (Side)", subtitle="Ground-planted profile"),
        render_mesh_tile(v_neutral, tris, yaw_deg=180, pitch_deg=4, up_axis=up_ax, title="Neutral A-Pose (Back)", subtitle="Scapula / glutes / calves"),
        render_mesh_tile(v_tpose, tris, yaw_deg=0, pitch_deg=4, up_axis=up_ax, title="Native GNM T-Pose (Front)", subtitle="Ready for Mixamo/muscle shader"),
        render_mesh_tile(v_tpose, tris, yaw_deg=35, pitch_deg=8, up_axis=up_ax, title="Native GNM T-Pose (3/4)", subtitle="Pure LBS (no correctives)"),
        render_mesh_tile(v_neutral, tris, yaw_deg=14, pitch_deg=4, up_axis=up_ax, crop_bbox=face_bbox, title="Head / Face Close-up", subtitle="Neutral expression (383 dims avail)"),
        render_mesh_tile(v_neutral, tris, yaw_deg=-15, pitch_deg=18, up_axis=up_ax, crop_bbox=hand_bbox, vert_colors=part_colors, title="Hand / Forearm Detail", subtitle="Articulated fingers (24 arm/hand dims)"),
    ]
    sheet1 = stitch_grid(tiles_s1, cols=4, header="GNM Body v4 — Geometry, Native T-Pose, Face & Hand Detail")
    sheet1.save(os.path.join(local_out, "sheet_1_overview.png"))

    # 6. Render Sheet 2: Top body_* residual identity modes (-2.5σ vs +2.5σ)
    body_start = subspaces.get("body", {}).get("start", 61)
    body_count = subspaces.get("body", {}).get("count", 100)
    n_bm = min(args.n_body_modes, body_count)
    print(f"[Render] Rendering Sheet 2: Top {n_bm} body identity modes (start idx={body_start})...")
    tiles_s2 = []
    for m in range(n_bm):
        idx = body_start + m
        nm = id_names[idx] if (id_names and idx < len(id_names)) else f"body_{m:03d}"
        for sign, tag in [(-2.5, "-2.5σ"), (+2.5, "+2.5σ")]:
            vec = np.zeros(id_dim, dtype=np.float32)
            vec[idx] = sign
            vm, _ = eval_gnm(gnm, identity=vec)
            tiles_s2.append(
                render_mesh_tile(
                    vm, tris, width=300, height=420, yaw_deg=18, pitch_deg=5, up_axis=up_ax,
                    title=f"{nm} ({tag})", subtitle=f"idx={idx} fixed-skeleton",
                )
            )
    sheet2 = stitch_grid(tiles_s2, cols=4, header=f"GNM Body v4 — Top {n_bm} Fixed-Skeleton Body Identity Modes (±2.5σ)")
    sheet2.save(os.path.join(local_out, "sheet_2_body_pca.png"))

    # 7. Render Sheet 3: Top skeletal scale PCA modes (if skeletal_pca_mapping exists)
    skel_map = getattr(gnm, "skeletal_pca_mapping", None)
    if skel_map is None:
        for k in npz_data:
            if "skeletal_pca" in k or "skel_pca" in k:
                skel_map = npz_data[k]
                break
    if skel_map is not None:
        S = np.asarray(skel_map, dtype=np.float32)
        report["skeletal_pca_mapping_shape"] = list(S.shape)
        skel_start = subspaces.get("skel", {}).get("start", 0)
        n_sm = min(args.n_skel_modes, S.shape[1] if S.ndim == 2 else 4)
        print(f"[Render] Rendering Sheet 3: Top {n_sm} skeletal PCA modes (S shape={S.shape})...")
        tiles_s3 = []
        for m in range(n_sm):
            for sign, tag in [(-2.0, "-2.0σ"), (+2.0, "+2.0σ")]:
                z_s = np.zeros(S.shape[1], dtype=np.float32)
                z_s[m] = sign
                skel_delta = S @ z_s
                vec = np.zeros(id_dim, dtype=np.float32)
                vec[skel_start:skel_start + len(skel_delta)] = skel_delta
                vm, _ = eval_gnm(gnm, identity=vec)
                h_m = float((vm.max(axis=0) - vm.min(axis=0))[up_ax])
                tiles_s3.append(
                    render_mesh_tile(
                        vm, tris, width=300, height=420, yaw_deg=12, pitch_deg=4, up_axis=up_ax,
                        title=f"skel_pca[{m}] ({tag})", subtitle=f"H={h_m:.2f}m",
                    )
                )
        sheet3 = stitch_grid(tiles_s3, cols=4, header=f"GNM Body v4 — Top {n_sm} Correlated Skeletal Proportion Modes (±2.0σ)")
        sheet3.save(os.path.join(local_out, "sheet_3_skel_pca.png"))

    # 8. Render Sheet 4: Skeleton overlay (GNM vs Mixamo)
    if skel_info.get("rest_joint_positions") or mixamo_joints:
        render_skeleton_overlay_png(
            skel_info.get("rest_joint_positions"),
            skel_info.get("parents"),
            mixamo_joints,
            os.path.join(local_out, "sheet_4_skeleton_overlay.png"),
            up_axis=up_ax,
        )

    # 9. Save report JSON + copy/archive to Drive out_dir
    report["elapsed_sec"] = round(time.time() - t0, 1)
    report_path = os.path.join(local_out, "gnm_body_report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    out_files = sorted(os.listdir(local_out))
    for fn in out_files:
        shutil.copy2(os.path.join(local_out, fn), os.path.join(args.out_dir, fn))

    tar_path = os.path.join(args.out_dir, "gnm_spike_outputs.tar.gz")
    with tarfile.open(tar_path, "w:gz") as tf:
        for fn in out_files:
            tf.add(os.path.join(local_out, fn), arcname=fn)

    manifest = {
        "task": "gnm_spike",
        "tag": os.path.basename(args.out_dir),
        "finished_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsed_sec": report["elapsed_sec"],
        "files": sorted(os.listdir(args.out_dir)),
    }
    with open(os.path.join(args.out_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    # Concise stdout summary
    print("\n================ GNM BODY EXPLORATION SUMMARY ================")
    print(f"NPZ file:       {report['npz_path']} ({report['npz_mb']} MB on disk, {report.get('npz_uncompressed_total_mb')} MB uncompressed)")
    print(f"Mesh:           {report['mesh']['num_vertices']} verts, {report['mesh']['num_triangles']} tris, H={report['mesh']['height_m']}m, up_axis={up_ax}")
    print(f"Joints:         {skel_info.get('joint_names_count')} names | weights_full={skel_info.get('weights_full')} | weights_no_helpers={skel_info.get('weights_no_helpers')}")
    print(f"Subspaces:      {json.dumps(subspaces)}")
    print(f"Vertex groups:  {json.dumps(vgroup_report)}")
    print(f"T-pose probe:   {json.dumps(tpose_diag)}")
    print(f"Outputs saved:  {args.out_dir} -> {manifest['files']}")
    print(f"Done in {report['elapsed_sec']}s!")


if __name__ == "__main__":
    main()
