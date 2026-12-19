# Colab Job: Full 159-Exercise Catalog Contact Sheets - Chunk 2/2 (Sheets 6-10, ~40s on Tesla T4 OPTIX)
import subprocess, sys

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"

subprocess.run(
    [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
     "--drive-dir", SYNC_DIR,
     "--task", "all-sheets",
     "--tag", "final_all_159",
     "--chunk", "2/2",
     "--samples", "12",
     "--tile-w", "320",
     "--tile-h", "240",
     "--no-unpack"],
    check=True,
)
