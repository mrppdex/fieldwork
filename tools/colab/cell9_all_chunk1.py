# Colab Job: Full 159-Exercise Catalog Contact Sheets - Chunk 1/2 (Sheets 1-5, ~40s on Tesla T4 OPTIX)
import subprocess, sys, tarfile, os

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
os.makedirs("/content/fieldwork", exist_ok=True)
with tarfile.open(f"{SYNC_DIR}/fieldwork_bundle.tar.gz", "r:gz") as tf:
    tf.extractall("/content/fieldwork")

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "all-sheets",
     "--tag", "final_all_159",
     "--chunk", "1/2",
     "--samples", "12",
     "--tile-w", "320",
     "--tile-h", "240",
     "--no-unpack"],
    check=True,
)
