# Colab Job: Stylized Athlete v3 Studio Turnaround (6 panels @ 512x512, 24 samples + OIDN, Tesla T4 OPTIX)
import subprocess, sys, tarfile, os

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
os.makedirs("/content/fieldwork", exist_ok=True)
with tarfile.open(f"{SYNC_DIR}/fieldwork_bundle.tar.gz", "r:gz") as tf:
    tf.extractall("/content/fieldwork")

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "turnaround",
     "--tag", "char_v3",
     "--samples", "24",
     "--no-unpack"],
    check=True,
)
