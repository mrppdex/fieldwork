# Colab Cell: Run GNM Body v4 Exploration Spike (installs google/GNM, inspects gnm_body.npz, renders contact sheets)
import os, subprocess, sys, tarfile

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
if not os.path.isdir("/content/drive/MyDrive"):
    from google.colab import drive
    drive.mount("/content/drive", force_remount=False)

os.makedirs("/content/fieldwork", exist_ok=True)
bundle = os.path.join(SYNC_DIR, "fieldwork_bundle.tar.gz")
if os.path.exists(bundle):
    with tarfile.open(bundle, "r:gz") as tf:
        tf.extractall("/content/fieldwork")
    print("[Spike] Unpacked fieldwork_bundle.tar.gz")

subprocess.run(
    [
        sys.executable,
        "/content/fieldwork/tools/colab/gnm_explore.py",
        "--out-dir", os.path.join(SYNC_DIR, "out", "gnm_spike"),
        "--repo-dir", "/content/fieldwork",
    ],
    check=True,
)
