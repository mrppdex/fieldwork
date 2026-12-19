# Colab Job: P0 7-Exercise 4-Phase Dual-Angle Diagnostic Strips (Tesla T4 OPTIX, fast mode)
import subprocess, sys, tarfile, os

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
os.makedirs("/content/fieldwork", exist_ok=True)
with tarfile.open(f"{SYNC_DIR}/fieldwork_bundle.tar.gz", "r:gz") as tf:
    tf.extractall("/content/fieldwork")

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "p0",
     "--tag", "p0_batch1",
     "--samples", "12",
     "--tile-w", "360",
     "--tile-h", "270",
     "--no-unpack"],
    check=True,
)
