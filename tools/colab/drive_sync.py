#!/usr/bin/env python3
"""
Local Workspace <-> Google Drive Sync helper for Fieldwork Colab compute.
Uses the authorized `gdrive` CLI to push minimal workspace bundles and pull Colab outputs.

Usage:
  python3 tools/colab/drive_sync.py init
  python3 tools/colab/drive_sync.py push [--include-blender-assets]
  python3 tools/colab/drive_sync.py pull [--tag latest] [--dest tools/colab/out] [--copy-artifacts <dir>]
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SYNC_FOLDER_NAME = "Fieldwork-Colab-Sync"
BUNDLE_NAME = "fieldwork_bundle.tar.gz"
STATE_PATH = os.path.join(SCRIPT_DIR, ".drive_state.json")


def run_gdrive(args, retries=4):
    cmd = ["gdrive"] + args
    for attempt in range(retries):
        proc = subprocess.run(cmd, text=True, capture_output=True)
        if proc.returncode == 0:
            return proc.stdout
        combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
        if ("RATE_LIMIT_EXCEEDED" in combined or "rateLimitExceeded" in combined or "429" in combined) and attempt + 1 < retries:
            wait_s = 6 * (attempt + 1)
            print(f"[Sync] Drive rate limit hit; retrying in {wait_s}s...", file=sys.stderr)
            import time
            time.sleep(wait_s)
            continue
        raise RuntimeError(f"Command failed: {' '.join(cmd)}\nSTDOUT: {proc.stdout}\nSTDERR: {proc.stderr}")


def parse_json_safe(raw):
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


def load_state():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_state(st):
    with open(STATE_PATH, "w", encoding="utf-8") as f:
        json.dump(st, f, indent=2)


def find_or_create_folder(name, parent_id=None):
    if parent_id:
        raw = run_gdrive(["readonly", "ls", parent_id, "--max", "200", "--json"])
    else:
        raw = run_gdrive(["readonly", "search", "--name-contains", name, "--json"])
    items = parse_json_safe(raw) or []
    for it in items:
        if it.get("name") == name and it.get("mimeType") == "application/vnd.google-apps.folder":
            return it["id"]
    mkdir_args = ["mutate", "mkdir", name, "--json"]
    if parent_id:
        mkdir_args += ["--parent", parent_id]
    created = parse_json_safe(run_gdrive(mkdir_args))
    if isinstance(created, dict) and created.get("id"):
        return created["id"]
    # Fallback: re-list/search to get the created folder ID
    if parent_id:
        raw2 = run_gdrive(["readonly", "ls", parent_id, "--max", "200", "--json"])
    else:
        raw2 = run_gdrive(["readonly", "search", "--name-contains", name, "--json"])
    items2 = parse_json_safe(raw2) or []
    for it in items2:
        if it.get("name") == name and it.get("mimeType") == "application/vnd.google-apps.folder":
            return it["id"]
    raise RuntimeError(f"Could not resolve folder ID for {name}")


def ensure_sync_folder():
    st = load_state()
    if st.get("sync_folder_id"):
        return st["sync_folder_id"]
    fid = find_or_create_folder(SYNC_FOLDER_NAME)
    st["sync_folder_id"] = fid
    save_state(st)
    return fid


def build_bundle(tar_path, include_blender_assets=True):
    include_paths = [
        "motion-ids.txt",
        "motions3d.mjs",
        "mocap-exercises.mjs",
        "assets/human_rig.glb",
        "tools/colab/render_all_contact_sheets.py",
        "tools/colab/colab_runner.py",
        "tools/colab/gnm_explore.py",
        "tools/blender/rig_builder.py",
        "tools/blender/motion_recipes.py",
        "tools/blender/export_motions.py",
        "tools/blender/humanoid_retarget.py",
        "tools/blender/build_human_rig.py",
    ]
    if include_blender_assets and os.path.isdir(os.path.join(REPO_ROOT, "tools/blender/assets")):
        for root, _, files in os.walk(os.path.join(REPO_ROOT, "tools/blender/assets")):
            for fn in sorted(files):
                rel = os.path.relpath(os.path.join(root, fn), REPO_ROOT)
                include_paths.append(rel)

    with tarfile.open(tar_path, "w:gz") as tf:
        for rel in include_paths:
            full = os.path.join(REPO_ROOT, rel)
            if os.path.exists(full):
                tf.add(full, arcname=rel)
    sz = os.path.getsize(tar_path)
    print(f"[Sync] Packaged {len(include_paths)} paths -> {tar_path} ({sz / 1e6:.2f} MB)")


def cmd_push(include_blender_assets=True):
    folder_id = ensure_sync_folder()
    with tempfile.TemporaryDirectory() as td:
        tar_path = os.path.join(td, BUNDLE_NAME)
        build_bundle(tar_path, include_blender_assets=include_blender_assets)

        # Reuse cached bundle_id first to minimize API calls
        st = load_state()
        bundle_id = st.get("bundle_id")
        if not bundle_id:
            existing = parse_json_safe(run_gdrive(["readonly", "ls", folder_id, "--max", "200", "--json"])) or []
            bundle_id = next((it["id"] for it in existing if it.get("name") == BUNDLE_NAME), None)

        if bundle_id:
            run_gdrive(["mutate", "update", bundle_id, tar_path, "--json"])
            print(f"[Sync] Updated existing Drive bundle {BUNDLE_NAME} (id={bundle_id})")
        else:
            up = parse_json_safe(run_gdrive(["mutate", "upload", tar_path, "--parent", folder_id, "--json"]))
            bundle_id = up.get("id") if isinstance(up, dict) else None
            if not bundle_id:
                existing2 = parse_json_safe(run_gdrive(["readonly", "ls", folder_id, "--max", "200", "--json"])) or []
                bundle_id = next((it["id"] for it in existing2 if it.get("name") == BUNDLE_NAME), None)
            print(f"[Sync] Uploaded new Drive bundle {BUNDLE_NAME} (id={bundle_id})")

        if bundle_id:
            st["bundle_id"] = bundle_id
            save_state(st)


def cmd_pull(tag="latest", dest=None, copy_artifacts=None, extract_tar=True):
    folder_id = ensure_sync_folder()
    st = load_state()
    out_folder_id = st.get("out_folder_id")
    if not out_folder_id:
        top_items = parse_json_safe(run_gdrive(["readonly", "ls", folder_id, "--max", "200", "--json"])) or []
        out_folder = next((it for it in top_items if it.get("name") == "out" and it.get("mimeType") == "application/vnd.google-apps.folder"), None)
        if not out_folder:
            raise RuntimeError("No 'out' folder found on Drive yet. Run Colab task first.")
        out_folder_id = out_folder["id"]
        st["out_folder_id"] = out_folder_id
        save_state(st)

    out_items = parse_json_safe(run_gdrive(["readonly", "ls", out_folder_id, "--max", "200", "--json"])) or []
    tag_folder = next((it for it in out_items if it.get("name") == tag and it.get("mimeType") == "application/vnd.google-apps.folder"), None)
    if not tag_folder:
        avail = [it["name"] for it in out_items]
        raise RuntimeError(f"Tag folder '{tag}' not found under out/. Available: {avail}")

    tag_files = parse_json_safe(run_gdrive(["readonly", "ls", tag_folder["id"], "--max", "200", "--json"])) or []
    dest_dir = os.path.abspath(dest or os.path.join(SCRIPT_DIR, "out", tag))
    os.makedirs(dest_dir, exist_ok=True)

    downloaded = []
    # Prefer pulling tar.gz archives + manifest + GLB/MJS (avoids downloading redundant individual PNGs if tar exists)
    tar_names = {it["name"] for it in tag_files if it["name"].endswith(".tar.gz")}
    for it in tag_files:
        name = it["name"]
        if it.get("mimeType") == "application/vnd.google-apps.folder":
            continue
        if tar_names and name.endswith(".png"):
            # Individual PNGs are already inside renders_*.tar.gz
            continue
        out_path = os.path.join(dest_dir, name)
        run_gdrive(["readonly", "download", it["id"], "--out", out_path])
        downloaded.append(out_path)
        print(f"[Sync] Downloaded {name} ({os.path.getsize(out_path) / 1e3:.1f} KB)")
        if extract_tar and name.endswith(".tar.gz"):
            with tarfile.open(out_path, "r:gz") as tf:
                try:
                    tf.extractall(dest_dir, filter="data")
                except TypeError:
                    tf.extractall(dest_dir)
                print(f"[Sync] Extracted {len(tf.getnames())} files from {name} -> {dest_dir}")

    if copy_artifacts:
        os.makedirs(copy_artifacts, exist_ok=True)
        for fn in sorted(os.listdir(dest_dir)):
            if fn.endswith(".png"):
                shutil.copy2(os.path.join(dest_dir, fn), os.path.join(copy_artifacts, fn))
        print(f"[Sync] Copied PNGs -> {copy_artifacts}")

    print(f"[Sync] Pull complete -> {dest_dir}")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init")
    p_push = sub.add_parser("push")
    p_push.add_argument("--no-blender-assets", action="store_true")
    p_pull = sub.add_parser("pull")
    p_pull.add_argument("--tag", default="latest")
    p_pull.add_argument("--dest", default=None)
    p_pull.add_argument("--copy-artifacts", default=None)
    args = ap.parse_args()

    if args.cmd == "init":
        fid = ensure_sync_folder()
        print(f"[Sync] Ready: {SYNC_FOLDER_NAME} (id={fid})")
    elif args.cmd == "push":
        cmd_push(include_blender_assets=not args.no_blender_assets)
    elif args.cmd == "pull":
        cmd_pull(tag=args.tag, dest=args.dest, copy_artifacts=args.copy_artifacts)


if __name__ == "__main__":
    main()
