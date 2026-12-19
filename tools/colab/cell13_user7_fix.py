# Colab Job: Round-2 User-Flagged 7 Exercises 4-Phase Dual-Angle Diagnostic Strips (~45s on Tesla T4 OPTIX)
import subprocess, sys, tarfile, os

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
os.makedirs("/content/fieldwork", exist_ok=True)
with tarfile.open(f"{SYNC_DIR}/fieldwork_bundle.tar.gz", "r:gz") as tf:
    tf.extractall("/content/fieldwork")

USER7_IDS = "kb-rdl,plank-shoulder-tap,open-book,pike-shoulder-tap,scorpions,wall-lat-stretch,worlds-greatest-stretch"

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "custom",
     "--ids", USER7_IDS,
     "--tag", "user7_fix",
     "--samples", "12",
     "--tile-w", "360",
     "--tile-h", "270",
     "--no-unpack"],
    check=True,
)
