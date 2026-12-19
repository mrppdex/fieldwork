# Colab Job: Key Batch 2/3/4 Spot-Check Strips (8 high-impact fixes on Stylized Athlete v3, ~50s on T4 OPTIX)
import subprocess, sys

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
SPOT_IDS = "bar-dip,bench-dip,box-squat,db-bench-press,cobra-stretch,hamstring-walkout,wall-slides,pulley-lat-pulldown"

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "custom",
     "--ids", SPOT_IDS,
     "--tag", "final_spotcheck",
     "--samples", "12",
     "--tile-w", "360",
     "--tile-h", "270",
     "--no-unpack"],
    check=True,
)
