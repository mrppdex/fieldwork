# Colab Job: Batch 2 (7 severe built-in fixes) 4-Phase Dual-Angle Diagnostic Strips (Tesla T4 OPTIX)
import subprocess, sys

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
BATCH2_IDS = "good-morning,bar-dip,jump-lunge,hollow-body-hold,lateral-lunge,bicycle-crunch,lunge-and-reach"

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "custom",
     "--ids", BATCH2_IDS,
     "--tag", "batch2",
     "--samples", "12",
     "--tile-w", "360",
     "--tile-h", "270",
     "--no-unpack"],
    check=True,
)
