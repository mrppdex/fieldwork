"""
Unified Google Colab Blender 5.x GPU Runner for Fieldwork.

Runs on Colab (with Blender 5.1.0 at /content/blender/blender and Tesla T4 OptiX/CUDA GPU).
Syncs cleanly with /content/drive/MyDrive/Fieldwork-Colab-Sync/.

Usage on Colab:
  python3 /content/fieldwork/tools/colab/colab_runner.py \
    --drive-dir /content/drive/MyDrive/Fieldwork-Colab-Sync \
    --task turnaround|p0|all-sheets|export|rig|custom \
    [--ids 90-to-90,ankle-rock] \
    [--skip-export-renders] \
    [--samples 16] \
    [--two-phase]
"""

import argparse
import os
import shutil
import subprocess
import sys
import tarfile
import time

BLENDER_BIN = "/content/blender/blender"
WORK_REPO = "/content/fieldwork"

GPU_PRELOAD_PY = r"""
import bpy, os

backend = open('/content/blender_backend.txt').read().strip() if os.path.exists('/content/blender_backend.txt') else 'OPTIX'
if backend in ('OPTIX', 'CUDA'):
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type == backend]
        if gpus:
            for d in prefs.devices:
                d.use = (d.type == backend)
            bpy.context.scene.cycles.device = 'GPU'
            print(f'[ColabGPU] Enabled Cycles {backend} GPU: {[d.name for d in gpus]}')
    except Exception as e:
        print(f'[ColabGPU] Warning enabling {backend}: {e}')
"""


def unpack_bundle(drive_dir, repo_dir=WORK_REPO):
    bundle_path = os.path.join(drive_dir, "fieldwork_bundle.tar.gz")
    if not os.path.exists(bundle_path):
        raise FileNotFoundError(f"Bundle not found at {bundle_path}. Push bundle from workspace first.")
    os.makedirs(repo_dir, exist_ok=True)
    with tarfile.open(bundle_path, "r:gz") as tf:
        tf.extractall(repo_dir)
    print(f"[Runner] Unpacked {bundle_path} ({os.path.getsize(bundle_path) / 1e6:.2f} MB) -> {repo_dir}")


def run_blender_cmd(args, cwd=WORK_REPO):
    cmd = [BLENDER_BIN, "-b"] + args
    print(f"[Runner] Exec: {' '.join(cmd)}")
    t0 = time.time()
    proc = subprocess.run(cmd, cwd=cwd, text=True, capture_output=True)
    dt = time.time() - t0
    if proc.stdout:
        print(proc.stdout[-3500:])
    if proc.returncode != 0:
        if proc.stderr:
            print("STDERR:", proc.stderr[-2500:], file=sys.stderr)
        raise RuntimeError(f"Blender exited {proc.returncode} after {dt:.1f}s")
    print(f"[Runner] Blender completed in {dt:.1f}s")


def run_rig(repo_dir, out_dir):
    """Run tools/blender/build_human_rig.py with T4 GPU Cycles override."""
    wrapper = "/content/_run_build_rig.py"
    with open(wrapper, "w") as f:
        f.write(
            "import runpy, bpy, os\n"
            + GPU_PRELOAD_PY
            + f"\nrunpy.run_path({os.path.join(repo_dir, 'tools/blender/build_human_rig.py')!r}, run_name='__main__')\n"
        )
    run_blender_cmd(["--python", wrapper], cwd=repo_dir)
    src_glb = os.path.join(repo_dir, "assets", "human_rig.glb")
    dst_glb = os.path.join(out_dir, "human_rig.glb")
    shutil.copy2(src_glb, dst_glb)
    print(f"[Runner] Copied {src_glb} -> {dst_glb} ({os.path.getsize(dst_glb)} bytes)")
    tpose_png = os.path.join(repo_dir, "tools", "blender", "renders", "human_rig_tpose.png")
    if os.path.exists(tpose_png):
        shutil.copy2(tpose_png, os.path.join(out_dir, "human_rig_tpose.png"))


def run_export(repo_dir, out_dir, skip_export_renders=True):
    """Run tools/blender/export_motions.py on Colab (regenerates motions3d.mjs + GLBs)."""
    wrapper = "/content/_run_export_motions.py"
    with open(wrapper, "w") as f:
        f.write(
            f"import sys, os, bpy\n"
            f"sys.path.insert(0, {os.path.join(repo_dir, 'tools/blender')!r})\n"
            f"import export_motions, rig_builder\n"
            f"_orig_setup = rig_builder.setup_render_studio\n"
            f"def _gpu_setup():\n"
            f"    cam = _orig_setup()\n"
            f"    backend = open('/content/blender_backend.txt').read().strip() if os.path.exists('/content/blender_backend.txt') else 'OPTIX'\n"
            f"    if backend in ('OPTIX', 'CUDA'):\n"
            f"        prefs = bpy.context.preferences.addons['cycles'].preferences\n"
            f"        prefs.compute_device_type = backend\n"
            f"        prefs.get_devices()\n"
            f"        for d in prefs.devices: d.use = (d.type == backend)\n"
            f"        bpy.context.scene.cycles.device = 'GPU'\n"
            f"    return cam\n"
            f"rig_builder.setup_render_studio = _gpu_setup\n"
            f"export_motions.run_export(render_cycles={not skip_export_renders!r})\n"
        )
    run_blender_cmd(["--python", wrapper], cwd=repo_dir)
    src_mjs = os.path.join(repo_dir, "motions3d.mjs")
    dst_mjs = os.path.join(out_dir, "motions3d.mjs")
    shutil.copy2(src_mjs, dst_mjs)
    print(f"[Runner] Copied {src_mjs} -> {dst_mjs} ({os.path.getsize(dst_mjs)} bytes)")
    # Copy built-in contact sheets if rendered
    if not skip_export_renders:
        rdir = os.path.join(repo_dir, "tools", "blender", "renders")
        for fn in os.listdir(rdir):
            if fn.startswith("contact_sheet_") and fn.endswith(".png"):
                shutil.copy2(os.path.join(rdir, fn), os.path.join(out_dir, fn))


def run_contact_sheets(repo_dir, out_dir, mode, ids="", samples=12, tile_w=320, tile_h=240, two_phase=False, chunk=None):
    script = os.path.join(repo_dir, "tools", "colab", "render_all_contact_sheets.py")
    chunk_tag = f"_c{chunk.replace('/', 'of')}" if chunk else ""
    local_render_out = f"/content/renders_{mode}{chunk_tag}"
    if os.path.exists(local_render_out):
        shutil.rmtree(local_render_out)
    os.makedirs(local_render_out, exist_ok=True)

    extra = [
        "--python", script, "--",
        "--repo", repo_dir,
        "--out", local_render_out,
        "--mode", mode,
        "--samples", str(samples),
        "--tile-w", str(tile_w),
        "--tile-h", str(tile_h),
    ]
    if ids:
        extra += ["--ids", ids]
    if two_phase:
        extra += ["--two-phase"]
    if chunk:
        extra += ["--chunk", chunk]
    run_blender_cmd(extra, cwd=repo_dir)

    # Copy final sheet PNGs (not _tmp_*) to Drive out_dir AND pack a single tar.gz for fast 1-command pull!
    sheet_pngs = sorted([f for f in os.listdir(local_render_out) if f.endswith(".png")])
    copied = []
    for fn in sheet_pngs:
        src = os.path.join(local_render_out, fn)
        dst = os.path.join(out_dir, fn)
        shutil.copy2(src, dst)
        copied.append(dst)

    tar_out = os.path.join(out_dir, f"renders_{mode}{chunk_tag}.tar.gz")
    with tarfile.open(tar_out, "w:gz") as tf:
        for fn in sheet_pngs:
            tf.add(os.path.join(local_render_out, fn), arcname=fn)
    print(f"[Runner] Synced {len(copied)} sheet PNGs + {tar_out} ({os.path.getsize(tar_out) / 1e6:.2f} MB)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--drive-dir", default="/content/drive/MyDrive/Fieldwork-Colab-Sync")
    ap.add_argument("--repo", default=WORK_REPO)
    ap.add_argument("--task", required=True, choices=["rig", "export", "turnaround", "p0", "all-sheets", "custom", "export-and-p0", "export-and-all"])
    ap.add_argument("--ids", default="")
    ap.add_argument("--samples", type=int, default=12)
    ap.add_argument("--tile-w", type=int, default=320)
    ap.add_argument("--tile-h", type=int, default=240)
    ap.add_argument("--two-phase", action="store_true")
    ap.add_argument("--chunk", default=None)
    ap.add_argument("--skip-export-renders", action="store_true", default=True)
    ap.add_argument("--no-unpack", action="store_true")
    ap.add_argument("--tag", default="latest")
    args = ap.parse_args()

    out_dir = os.path.join(args.drive_dir, "out", args.tag)
    os.makedirs(out_dir, exist_ok=True)

    if not args.no_unpack:
        unpack_bundle(args.drive_dir, args.repo)

    t0 = time.time()
    if args.task == "rig":
        run_rig(args.repo, out_dir)
        run_contact_sheets(args.repo, out_dir, mode="turnaround", samples=max(args.samples, 24))
    elif args.task == "export":
        run_export(args.repo, out_dir, skip_export_renders=args.skip_export_renders)
    elif args.task == "turnaround":
        run_contact_sheets(args.repo, out_dir, mode="turnaround", samples=max(args.samples, 24))
    elif args.task == "p0":
        run_contact_sheets(args.repo, out_dir, mode="p0", samples=args.samples, tile_w=max(args.tile_w, 360), tile_h=max(args.tile_h, 270))
    elif args.task == "custom":
        run_contact_sheets(args.repo, out_dir, mode="custom", ids=args.ids, samples=args.samples, tile_w=max(args.tile_w, 360), tile_h=max(args.tile_h, 270))
    elif args.task == "all-sheets":
        run_contact_sheets(args.repo, out_dir, mode="all", samples=args.samples, tile_w=args.tile_w, tile_h=args.tile_h, two_phase=args.two_phase, chunk=args.chunk)
    elif args.task == "export-and-p0":
        run_export(args.repo, out_dir, skip_export_renders=True)
        run_contact_sheets(args.repo, out_dir, mode="p0", samples=args.samples, tile_w=max(args.tile_w, 360), tile_h=max(args.tile_h, 270))
    elif args.task == "export-and-all":
        run_export(args.repo, out_dir, skip_export_renders=True)
        run_contact_sheets(args.repo, out_dir, mode="p0", samples=args.samples, tile_w=max(args.tile_w, 360), tile_h=max(args.tile_h, 270))
        run_contact_sheets(args.repo, out_dir, mode="all", samples=args.samples, tile_w=args.tile_w, tile_h=args.tile_h, two_phase=args.two_phase, chunk=args.chunk)

    # Write manifest so local pull script knows exactly when & what finished
    manifest = {
        "task": args.task,
        "tag": args.tag,
        "finished_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsed_sec": round(time.time() - t0, 1),
        "files": sorted(os.listdir(out_dir)),
    }
    with open(os.path.join(out_dir, "manifest.json"), "w") as f:
        import json
        json.dump(manifest, f, indent=2)
    print(f"[Runner] ALL DONE in {manifest['elapsed_sec']}s -> {out_dir}")
    print("[Runner] Output files:", manifest["files"])


if __name__ == "__main__":
    main()
